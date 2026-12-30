//! Kjører biblioteket mot en virtuell klokke (en mappe på disken) via mtp-rs sin
//! virtuelle MTP-enhet, så hele MTP-stien testes uten klokke på USB.

use futures::executor::block_on;
use klokke::{Klokke, Target, APPS};
use std::fs;
use std::path::PathBuf;

fn watch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("klokke-test-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("GARMIN/Activity")).unwrap();
    fs::write(dir.join("GARMIN/Activity/2026-04-30.fit"), b"fit").unwrap();
    dir
}

#[test]
fn installerer_oppdaterer_og_avinstallerer() {
    let dir = watch("inst");
    block_on(async {
        let k = Klokke::open(&Target::Virtual(dir.clone())).await.unwrap();
        assert_eq!(k.model(), "Virtuell klokke");

        // APPS-mappa finnes ikke ennå: den lages.
        assert!(k.read("GARMIN/APPS/Dagbok.prg").await.unwrap().is_none());
        k.write(APPS, "Dagbok.prg", b"v1".to_vec()).await.unwrap();
        assert_eq!(fs::read(dir.join("GARMIN/APPS/Dagbok.prg")).unwrap(), b"v1");

        // Ny versjon erstatter den gamle (MTP kan ikke overskrive).
        k.write(APPS, "Dagbok.prg", b"versjon 2".to_vec()).await.unwrap();
        assert_eq!(k.read("garmin/apps/dagbok.prg").await.unwrap().unwrap(), b"versjon 2");
        let names: Vec<_> = k.list(APPS).await.unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, ["Dagbok.prg"]);

        // Rota og mapper listes, og andre filer på klokka røres ikke.
        let root = k.list("").await.unwrap();
        assert!(root.iter().any(|e| e.name == "GARMIN" && e.folder));
        assert_eq!(k.list("GARMIN/Activity").await.unwrap()[0].size, 3);

        assert!(k.delete("GARMIN/APPS/Dagbok.prg").await.unwrap());
        assert!(!k.delete("GARMIN/APPS/Dagbok.prg").await.unwrap());
        assert!(!dir.join("GARMIN/APPS/Dagbok.prg").exists());
        assert!(dir.join("GARMIN/Activity/2026-04-30.fit").exists());
        k.close().await;
    });
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn feilmeldinger() {
    let dir = watch("feil");
    block_on(async {
        let k = Klokke::open(&Target::Virtual(dir.clone())).await.unwrap();
        let e = k.list("GARMIN/FINNES_IKKE").await.err().unwrap();
        assert_eq!(e.to_string(), "Finnes ikke på klokka: GARMIN/FINNES_IKKE");
        k.close().await;
        let missing = Klokke::open(&Target::Virtual(dir.join("borte"))).await.err().unwrap();
        assert!(matches!(missing, klokke::Error::NoWatch));
    });
    fs::remove_dir_all(dir).unwrap();
}
