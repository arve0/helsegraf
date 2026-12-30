//! Klokkekommandoene i appen mot en virtuell klokke (en mappe):
//!   cargo test --features virtuell-klokke --test watch
#![cfg(feature = "virtuell-klokke")]

use helsegraf_lib::watch;
use std::fs;

#[test]
fn installerer_de_innebygde_klokkeappene() {
    let dir = std::env::temp_dir().join(format!("helsegraf-klokke-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("GARMIN")).unwrap();
    std::env::set_var("GG_KLOKKE_VIRTUELL", &dir);

    let status = serde_json::to_value(watch::status()).unwrap();
    assert_eq!(status["connected"], "Virtuell klokke");
    assert_eq!(status["apps"][0]["id"], "treningslogg");

    tauri::async_runtime::block_on(async {
        let msg = watch::install(vec!["treningslogg".into(), "dagbok".into()]).await.unwrap();
        assert_eq!(msg, "Treningslogg og Dagbok er kopiert til Virtuell klokke. Koble fra klokka, så dukker de opp i aktivitetslista.");
        let built = include_bytes!("../klokkeapper/Dagbok.prg");
        assert_eq!(fs::read(dir.join("GARMIN/APPS/Dagbok.prg")).unwrap(), built);
        assert!(dir.join("GARMIN/APPS/Treningslogg.prg").exists());

        assert_eq!(watch::uninstall("dagbok".into()).await.unwrap(), "Dagbok er slettet fra klokka.");
        assert!(watch::uninstall("dagbok".into()).await.unwrap().starts_with("Fant ikke Dagbok.prg"));
        assert_eq!(watch::install(vec!["ukjent".into()]).await.unwrap_err(), "Ukjent klokkeapp: ukjent");
    });

    // Uten klokke: tydelig melding.
    std::env::set_var("GG_KLOKKE_VIRTUELL", dir.join("borte"));
    assert!(serde_json::to_value(watch::status()).unwrap()["connected"].is_null());
    let err = tauri::async_runtime::block_on(watch::install(vec!["dagbok".into()])).unwrap_err();
    assert!(err.starts_with("Fant ingen Garmin-klokke"), "{err}");
    fs::remove_dir_all(dir).unwrap();
}
