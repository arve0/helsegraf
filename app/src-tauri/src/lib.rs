//! Tauri-skallet rundt Helsegraf. All logikk (henting, bygging, grafer) ligger i
//! TypeScript i app/src/. Rust-delen gjør bare to ting nettsiden ikke kan selv:
//!
//! - HTTP til Garmin uten CORS-sperre (tauri-plugin-http, avgrenset til Garmins domene
//!   i capabilities/default.json).
//! - Lagrer den personlige API-nøkkelen i operativsystemets nøkkelring.

use keyring::Entry;

const SERVICE: &str = "no.garmingraf.helsegraf";
const ACCOUNT: &str = "garmin-personal-api-key";

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
}

/// API-nøkkelen fra nøkkelringen, eller `None` hvis du ikke er logget inn.
#[tauri::command]
fn api_key_get() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![api_key_get, api_key_set, api_key_delete])
        .run(tauri::generate_context!())
        .expect("kunne ikke starte Helsegraf");
}
