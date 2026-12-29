//! Skjermtid fra iPhone og Mac, lest fra macOS sin Biome-database.
//!
//! macOS logger hvilken app som er i forgrunnen i Biome-strømmen `App.InFocus`:
//!
//! ```text
//! ~/Library/Biome/streams/restricted/App.InFocus/
//!   local/         denne Macen
//!   remote/<id>/   andre enheter, f.eks. iPhonen når «Del på tvers av enheter» er på
//! ```
//!
//! Mappa krever Full disktilgang. Helsegraf-appen leser den selv (gi appen tilgangen),
//! og kan kjøres i bakgrunnen av launchd med `--samle-skjermtid` (se app/src-tauri).
//!
//! Formatet (SEGB med protobuf-poster) er udokumentert, så det leses med et mønster:
//!
//! - felt 3 (varint): 1 = appen kom i forgrunnen, 0 = den forlot forgrunnen
//! - felt 4 (double): tidspunkt, sekunder siden 2001-01-01 UTC
//! - felt 6 (tekst):  app-id (bundle id)
//!
//! Bruksperiodene samles i `perioder.json`. macOS sletter iPhone-dataene etter rundt en
//! uke, så det er perioder.json som tar vare på historikken. Samme regler som
//! garmin_graf/skjermtid.py; testene i tests/spec/skjermtid.spec.ts er spesifikasjonen.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Lengre perioder er nesten alltid en manglende «slutt»-post.
const MAX_INTERVAL: f64 = 3.0 * 3600.0;

/// Skjermer som ikke er reell bruk: låseskjerm, skjermtid-sperre, hjemskjerm, Macens
/// innloggingsvindu og skjermsparer.
const IGNORE: &[&str] = &[
    "com.apple.sleeplockscreen",
    "com.apple.screentimeunlock",
    "com.apple.springboard",
    "com.apple.loginwindow",
    "com.apple.screensaver",
    "com.apple.screensaver.engine",
];

/// En bruksperiode: start og slutt i sekunder siden 2001-01-01 UTC, app og enhet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Period {
    pub s: f64,
    pub e: f64,
    pub app: String,
    #[serde(default = "iphone")]
    pub dev: String,
}

fn iphone() -> String {
    "iphone".into()
}

/// En post i strømmen: (tidspunkt, 1 = start / 0 = slutt, app-id).
#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    pub ts: f64,
    pub start: u8,
    pub app: String,
}

/// Resultatet av en innsamling.
#[derive(Debug, Clone, Serialize)]
pub struct Summary {
    pub added: usize,
    pub total: usize,
}

#[derive(Debug)]
pub enum Error {
    /// Appen har ikke Full disktilgang (eller strømmen finnes ikke).
    NoAccess(String),
    Io(io::Error),
    Json(serde_json::Error),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::NoAccess(p) => write!(f, "Ingen tilgang til {p}. Gi Helsegraf Full disktilgang."),
            Error::Io(e) => write!(f, "{e}"),
            Error::Json(e) => write!(f, "Ugyldig perioder.json: {e}"),
        }
    }
}

impl From<io::Error> for Error {
    fn from(e: io::Error) -> Self {
        Error::Io(e)
    }
}
impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        Error::Json(e)
    }
}

/// Standardplasseringen av strømmen for innlogget bruker.
pub fn default_stream() -> PathBuf {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    home.join("Library/Biome/streams/restricted/App.InFocus")
}

/// Finn postene i én SEGB-fil. Samme mønster som Python-versjonen:
/// `\x10[\x00\x01] \x18([\x00\x01]) ! <8 byte double> 2 <lengde> <app-id>`.
pub fn scan(b: &[u8], out: &mut Vec<Event>) {
    if !b.starts_with(b"SEGB") {
        return;
    }
    let mut i = 0;
    while i + 15 <= b.len() {
        let hit = b[i] == 0x10
            && b[i + 1] <= 1
            && b[i + 2] == 0x18
            && b[i + 3] <= 1
            && b[i + 4] == b'!'
            && b[i + 13] == b'2';
        if !hit {
            i += 1;
            continue;
        }
        let ts = f64::from_le_bytes(b[i + 5..i + 13].try_into().unwrap());
        let n = b[i + 14] as usize;
        let end = i + 15;
        if ts > 5e8 && ts < 9e8 {
            let name = &b[end..(end + n).min(b.len())];
            out.push(Event { ts, start: b[i + 3], app: String::from_utf8_lossy(name).into_owned() });
        }
        i = end;
    }
}

/// Alle poster i en enhetsmappe (filer med tall først i navnet), uten duplikater, sortert.
pub fn events(folder: &Path) -> io::Result<Vec<Event>> {
    let mut all = Vec::new();
    for entry in fs::read_dir(folder)? {
        let path = entry?.path();
        let numeric = path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(|c: char| c.is_ascii_digit()));
        if numeric && path.is_file() {
            if let Ok(bytes) = fs::read(&path) {
                scan(&bytes, &mut all);
            }
        }
    }
    // Som Pythons sorted(set(...)): på tid, så start/slutt, så app-id.
    let unique: BTreeSet<(u64, u8, String)> = all.into_iter().map(|e| (ordered(e.ts), e.start, e.app)).collect();
    Ok(unique.into_iter().map(|(t, start, app)| Event { ts: f64::from_bits(unordered(t)), start, app }).collect())
}

// Positive tall (alle tidspunkt her er > 5e8) sorteres riktig på bitmønsteret.
fn ordered(x: f64) -> u64 {
    x.to_bits()
}
fn unordered(x: u64) -> u64 {
    x
}

/// «mac» for denne Macen, «iphone» for iOS-enheter, None for andre Macer.
pub fn device(name: &str, events: &[Event]) -> Option<&'static str> {
    if name == "local" {
        return Some("mac");
    }
    let ios = events.iter().any(|e| {
        let a = e.app.to_lowercase();
        a.starts_with("com.apple.sleeplockscreen") || a.starts_with("com.apple.springboard")
    });
    ios.then_some("iphone")
}

/// Pythons round(x, 1): korrekt avrundet ut fra den eksakte binærverdien.
fn round1(x: f64) -> f64 {
    format!("{x:.1}").parse().unwrap()
}

/// Gjør start/slutt-poster om til perioder.
pub fn intervals(events: &[Event], dev: &str) -> Vec<Period> {
    let mut out = Vec::new();
    let mut open: HashMap<&str, f64> = HashMap::new();
    for e in events {
        if e.start == 1 {
            open.insert(&e.app, e.ts);
        } else if let Some(s) = open.remove(e.app.as_str()) {
            let lower = e.app.to_lowercase();
            if !IGNORE.iter().any(|p| lower.starts_with(p)) && e.ts - s > 0.0 && e.ts - s < MAX_INTERVAL {
                out.push(Period { s: round1(s), e: round1(e.ts), app: e.app.clone(), dev: dev.into() });
            }
        }
    }
    out
}

/// Enhetsmappene: macOS sin struktur (local/, remote/<id>/) eller en kopi (local/, <id>/).
fn device_dirs(stream: &Path) -> Result<Vec<PathBuf>, Error> {
    let read = |p: &Path| -> Result<Vec<PathBuf>, Error> {
        let mut dirs: Vec<PathBuf> = match fs::read_dir(p) {
            Ok(rd) => rd.filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.is_dir()).collect(),
            Err(e) if matches!(e.kind(), io::ErrorKind::PermissionDenied | io::ErrorKind::NotFound) => {
                return Err(Error::NoAccess(p.display().to_string()))
            }
            Err(e) => return Err(e.into()),
        };
        dirs.sort();
        Ok(dirs)
    };
    let mut out = Vec::new();
    for p in read(stream)? {
        if p.file_name().is_some_and(|n| n == "remote") {
            out.extend(read(&p).unwrap_or_default());
        } else {
            out.push(p);
        }
    }
    Ok(out)
}

/// Les alle bruksperioder i en Biome-strøm.
pub fn read_stream(stream: &Path) -> Result<Vec<Period>, Error> {
    let mut out = Vec::new();
    for dir in device_dirs(stream)? {
        let evs = match events(&dir) {
            Ok(e) => e,
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied => return Err(Error::NoAccess(dir.display().to_string())),
            Err(_) => continue,
        };
        if evs.is_empty() {
            continue;
        }
        let name = dir.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if let Some(dev) = device(name, &evs) {
            out.extend(intervals(&evs, dev));
        }
    }
    Ok(out)
}

/// Les perioder.json (tom liste hvis fila ikke finnes).
pub fn load(store: &Path) -> Result<Vec<Period>, Error> {
    match fs::read_to_string(store) {
        Ok(text) => Ok(serde_json::from_str(&text)?),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.into()),
    }
}

/// Slå nye perioder sammen med dem i `store` (samme start, app og enhet = samme periode),
/// sorter på start og skriv fila atomisk.
pub fn merge(store: &Path, fresh: Vec<Period>) -> Result<Summary, Error> {
    let mut known = load(store)?;
    let key = |p: &Period| (p.s.to_bits(), p.app.clone(), p.dev.clone());
    let mut seen: HashSet<_> = known.iter().map(key).collect();
    let mut added = 0;
    for p in fresh {
        if seen.insert(key(&p)) {
            known.push(p);
            added += 1;
        }
    }
    known.sort_by(|a, b| a.s.total_cmp(&b.s));
    if let Some(dir) = store.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = store.with_extension("tmp");
    fs::write(&tmp, serde_json::to_string(&known)?)?;
    fs::rename(&tmp, store)?;
    Ok(Summary { added, total: known.len() })
}

/// Les strømmen og lagre nye perioder i `store`.
pub fn collect(stream: &Path, store: &Path) -> Result<Summary, Error> {
    merge(store, read_stream(stream)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(start: u8, ts: f64, app: &str) -> Vec<u8> {
        let mut r = vec![0x10, 1, 0x18, start, b'!'];
        r.extend(ts.to_le_bytes());
        r.push(b'2');
        r.push(app.len() as u8);
        r.extend(app.as_bytes());
        r
    }

    #[test]
    fn leser_perioder_og_hopper_over_hjemskjerm_og_for_lange() {
        let mut b = b"SEGB\xff\xff".to_vec();
        for (start, ts, app) in [
            (1, 8e8, "com.apple.springboard"),
            (0, 8e8 + 5.0, "com.apple.springboard"),
            (1, 8e8 + 10.04, "com.example.app"),
            (0, 8e8 + 70.06, "com.example.app"),
            (1, 8e8 + 100.0, "com.example.lang"),
            (0, 8e8 + 100.0 + 4.0 * 3600.0, "com.example.lang"),
        ] {
            b.extend(record(start, ts, app));
            b.extend([0xff, 0xff, 0xff]);
        }
        let mut evs = Vec::new();
        scan(&b, &mut evs);
        assert_eq!(evs.len(), 6);
        assert_eq!(device("ABC", &evs), Some("iphone"));
        let p = intervals(&evs, "iphone");
        assert_eq!(p, vec![Period { s: 800000010.0, e: 800000070.1, app: "com.example.app".into(), dev: "iphone".into() }]);
    }

    #[test]
    fn filer_uten_segb_ignoreres() {
        let mut evs = Vec::new();
        scan(&record(1, 8e8, "x"), &mut evs);
        assert!(evs.is_empty());
    }
}
