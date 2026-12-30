//! Installerer klokkeappene (Connect IQ) på Garmin-klokka over USB, med app/klokke (MTP).
//!
//! De ferdig bygde .prg-filene ligger i klokkeapper/ og bygges inn i programmet, så
//! brukeren trenger verken Connect IQ SDK, Java eller OpenMTP. `mise run klokke:bygg`
//! oppdaterer dem.

use klokke::{Klokke, Target, APPS};
use serde::Serialize;
use tauri::async_runtime::Mutex;

struct WatchApp {
    id: &'static str,
    name: &'static str,
    file: &'static str,
    bytes: &'static [u8],
}

const APPS_BUILT_IN: &[WatchApp] = &[
    WatchApp {
        id: "treningslogg",
        name: "Treningslogg",
        file: "Treningslogg.prg",
        bytes: include_bytes!("../klokkeapper/Treningslogg.prg"),
    },
    WatchApp {
        id: "dagbok",
        name: "Dagbok",
        file: "Dagbok.prg",
        bytes: include_bytes!("../klokkeapper/Dagbok.prg"),
    },
];

/// Klokka kan bare ha én MTP-tilkobling om gangen.
static LOCK: Mutex<()> = Mutex::const_new(());

#[derive(Serialize)]
pub struct AppInfo {
    id: &'static str,
    name: &'static str,
    size: usize,
}

#[derive(Serialize)]
pub struct Status {
    /// Navnet på klokka som er koblet til, eller `None`.
    connected: Option<String>,
    apps: Vec<AppInfo>,
}

fn app(id: &str) -> Result<&'static WatchApp, String> {
    APPS_BUILT_IN.iter().find(|a| a.id == id).ok_or_else(|| format!("Ukjent klokkeapp: {id}"))
}

pub fn status() -> Status {
    Status {
        connected: klokke::connected(&Target::from_env()),
        apps: APPS_BUILT_IN.iter().map(|a| AppInfo { id: a.id, name: a.name, size: a.bytes.len() }).collect(),
    }
}

async fn with_watch<T>(f: impl AsyncFnOnce(&Klokke) -> klokke::Result<T>) -> Result<(String, T), String> {
    let _guard = LOCK.lock().await;
    let k = Klokke::open(&Target::from_env()).await.map_err(|e| e.to_string())?;
    let model = k.model().to_string();
    let result = f(&k).await;
    k.close().await;
    result.map(|r| (model, r)).map_err(|e| e.to_string())
}

pub async fn install(ids: Vec<String>) -> Result<String, String> {
    let apps = ids.iter().map(|id| app(id)).collect::<Result<Vec<_>, _>>()?;
    let (model, ()) = with_watch(async |k| {
        for a in &apps {
            k.write(APPS, a.file, a.bytes.to_vec()).await?;
        }
        Ok(())
    })
    .await?;
    let names: Vec<_> = apps.iter().map(|a| a.name).collect();
    let mut msg = format!(
        "{} er kopiert til {model}. Koble fra klokka, så dukker {} opp i aktivitetslista.",
        names.join(" og "),
        if names.len() > 1 { "de" } else { "den" }
    );
    if !model.contains("955") && !model.starts_with("Virtuell") {
        msg += " Merk: appene er bygget for Forerunner 955 og virker kanskje ikke på denne klokka.";
    }
    Ok(msg)
}

pub async fn uninstall(id: String) -> Result<String, String> {
    let a = app(&id)?;
    let (_, removed) = with_watch(async |k| k.delete(&format!("{APPS}/{}", a.file)).await).await?;
    Ok(if removed {
        format!("{} er slettet fra klokka.", a.name)
    } else {
        // Klokka flytter appene inn i sitt eget lager etter frakobling.
        format!(
            "Fant ikke {} i GARMIN/APPS. Klokka har trolig tatt den inn i sitt eget lager; \
             fjern den da på klokka eller i Connect IQ-appen på telefonen.",
            a.file
        )
    })
}
