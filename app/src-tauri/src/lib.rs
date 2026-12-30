//! Tauri-skallet rundt Helsegraf. All logikk (henting, bygging, grafer) ligger i
//! TypeScript i app/src/. Rust-delen gjør bare det nettsiden ikke kan selv:
//!
//! - HTTP til Garmin uten CORS-sperre (tauri-plugin-http, avgrenset til Garmins domene
//!   i capabilities/default.json).
//! - Lagrer den personlige API-nøkkelen i operativsystemets nøkkelring, og kan hente den
//!   fra Garmin Connect i et eget vindu (garmin_key.rs).
//! - Samler inn skjermtid fra macOS (screen.rs), også i bakgrunnen.
//! - Installerer klokkeappene på Garmin-klokka over USB (watch.rs).

pub mod garmin_key;
pub mod screen;
pub mod watch;

use keyring::Entry;
use skjermtid::{Period, Summary};

const SERVICE: &str = screen::IDENTIFIER;
const ACCOUNT: &str = "garmin-personal-api-key";
/// Tjenestenavnet før prosjektet ble omdøpt (30.12.2026). Nøkkelen flyttes første gang
/// den leses. Kan fjernes når den ikke lenger finnes noe sted.
const OLD_SERVICE: &str = "no.garmingraf.helsegraf";

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
}

/// API-nøkkelen fra nøkkelringen, eller `None` hvis du ikke er logget inn.
#[tauri::command]
fn api_key_get() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => move_old_key(),
        Err(e) => Err(e.to_string()),
    }
}

fn move_old_key() -> Result<Option<String>, String> {
    let old = Entry::new(OLD_SERVICE, ACCOUNT).map_err(|e| e.to_string())?;
    match old.get_password() {
        Ok(key) => {
            entry()?.set_password(&key).map_err(|e| e.to_string())?;
            let _ = old.delete_credential();
            Ok(Some(key))
        }
        Err(_) => Ok(None),
    }
}

#[tauri::command]
fn api_key_set(key: String) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("Tom nøkkel".into());
    }
    entry()?.set_password(key).map_err(|e| e.to_string())
}

#[tauri::command]
fn api_key_delete() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn garmin_key_open(app: tauri::AppHandle) -> Result<(), String> {
    garmin_key::open(&app)
}

#[tauri::command]
fn garmin_key_close(app: tauri::AppHandle) {
    garmin_key::close(&app)
}

#[tauri::command]
fn screen_time_status() -> screen::Status {
    screen::status()
}

#[tauri::command]
async fn screen_time_collect() -> Result<Summary, String> {
    screen::collect("appen")
}

#[tauri::command]
async fn screen_time_periods() -> Result<Vec<Period>, String> {
    screen::periods()
}

#[tauri::command]
async fn screen_time_import(periods: Vec<Period>) -> Result<Summary, String> {
    screen::import(periods)
}

#[tauri::command]
fn screen_time_auto(enable: bool) -> Result<(), String> {
    screen::set_auto(enable)
}

#[tauri::command]
fn screen_time_open_settings() -> Result<(), String> {
    screen::open_settings()
}

#[tauri::command]
fn watch_status() -> watch::Status {
    watch::status()
}

#[tauri::command]
async fn watch_install(apps: Vec<String>) -> Result<String, String> {
    watch::install(apps).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            api_key_get,
            api_key_set,
            api_key_delete,
            garmin_key_open,
            garmin_key_close,
            screen_time_status,
            screen_time_collect,
            screen_time_periods,
            screen_time_import,
            screen_time_auto,
            screen_time_open_settings,
            watch_status,
            watch_install
        ])
        .run(tauri::generate_context!())
        .expect("kunne ikke starte Helsegraf");
}
