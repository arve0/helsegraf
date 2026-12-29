//! Skjermtid i appen: innsamling fra macOS (Biome), lagring i appens datamappe og
//! automatisk innsamling i bakgrunnen med launchd.
//!
//! Selve lesingen ligger i biblioteket `skjermtid` (app/skjermtid). Periodene lagres i
//! `<appdata>/skjermtid/perioder.json`, f.eks.
//! ~/Library/Application Support/no.garmingraf.helsegraf/skjermtid/perioder.json.
//!
//! Full disktilgang gis til Helsegraf.app. Bakgrunnsjobben kjører samme program med
//! `--samle-skjermtid`, så den bruker samme tilgang.

use serde::Serialize;
use skjermtid::{Period, Summary};
use std::path::PathBuf;
use std::time::UNIX_EPOCH;

pub const IDENTIFIER: &str = "no.garmingraf.helsegraf";
const LABEL: &str = "no.garmingraf.helsegraf.skjermtid";
/// Hvor ofte bakgrunnsjobben samler inn (sekunder).
const INTERVAL: u32 = 6 * 3600;

/// Appens datamappe (samme som Tauri sin app_data_dir).
fn data_dir() -> PathBuf {
    dirs::data_dir().unwrap_or_default().join(IDENTIFIER).join("skjermtid")
}

pub fn store() -> PathBuf {
    data_dir().join("perioder.json")
}

fn plist() -> PathBuf {
    dirs::home_dir().unwrap_or_default().join("Library/LaunchAgents").join(format!("{LABEL}.plist"))
}

#[derive(Serialize)]
pub struct Status {
    /// Innsamling fra Biome finnes bare på macOS.
    supported: bool,
    /// Appen har Full disktilgang (kan lese strømmen).
    access: bool,
    /// Bakgrunnsjobben er installert.
    auto: bool,
    total: usize,
    /// Sist perioder.json ble skrevet (ms siden 1970).
    last: Option<u64>,
}

pub fn status() -> Status {
    let supported = cfg!(target_os = "macos");
    let access = supported && std::fs::read_dir(skjermtid::default_stream()).is_ok();
    let total = skjermtid::load(&store()).map(|p| p.len()).unwrap_or(0);
    let last = std::fs::metadata(store())
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64);
    Status { supported, access, auto: plist().exists(), total, last }
}

pub fn collect() -> Result<Summary, String> {
    if !cfg!(target_os = "macos") {
        return Err("Skjermtid kan bare samles inn på Mac.".into());
    }
    skjermtid::collect(&skjermtid::default_stream(), &store()).map_err(|e| e.to_string())
}

pub fn periods() -> Result<Vec<Period>, String> {
    skjermtid::load(&store()).map_err(|e| e.to_string())
}

pub fn import(periods: Vec<Period>) -> Result<Summary, String> {
    skjermtid::merge(&store(), periods).map_err(|e| e.to_string())
}

fn launchctl(args: &[&str]) -> Result<std::process::Output, String> {
    std::process::Command::new("launchctl").args(args).output().map_err(|e| e.to_string())
}

fn domain() -> Result<String, String> {
    let out = std::process::Command::new("id").arg("-u").output().map_err(|e| e.to_string())?;
    Ok(format!("gui/{}", String::from_utf8_lossy(&out.stdout).trim()))
}

/// Slå automatisk innsamling på eller av. Når den er på, skrives jobben på nytt med
/// programmets nåværende plassering (i tilfelle appen er flyttet eller oppdatert).
pub fn set_auto(enable: bool) -> Result<(), String> {
    if !cfg!(target_os = "macos") {
        return Err("Automatisk innsamling finnes bare på Mac.".into());
    }
    let domain = domain()?;
    let _ = launchctl(&["bootout", &format!("{domain}/{LABEL}")]);
    if !enable {
        let _ = std::fs::remove_file(plist());
        return Ok(());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(data_dir()).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(plist().parent().unwrap()).map_err(|e| e.to_string())?;
    let log = data_dir().join("samle.log");
    let esc = |p: &std::path::Path| p.display().to_string().replace('&', "&amp;").replace('<', "&lt;");
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>{LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>{exe}</string><string>--samle-skjermtid</string></array>
  <key>StartInterval</key><integer>{INTERVAL}</integer>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>{log}</string>
  <key>StandardErrorPath</key><string>{log}</string>
</dict>
</plist>
"#,
        exe = esc(&exe),
        log = esc(&log),
    );
    std::fs::write(plist(), xml).map_err(|e| e.to_string())?;
    let out = launchctl(&["bootstrap", &domain, &plist().display().to_string()])?;
    if !out.status.success() {
        return Err(format!("launchctl: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(())
}

/// Åpne Systeminnstillinger på Full disktilgang.
pub fn open_settings() -> Result<(), String> {
    std::process::Command::new("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Bakgrunnsjobben: samle inn, skriv én linje i loggen og avslutt.
pub fn run_headless() -> i32 {
    let now = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    match collect() {
        Ok(s) => {
            println!("{now} skjermtid: {} nye, totalt {}", s.added, s.total);
            0
        }
        Err(e) => {
            eprintln!("{now} skjermtid: {e}");
            1
        }
    }
}
