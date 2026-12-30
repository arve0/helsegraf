//! Garmin-klokka over USB. Klokka er en MTP-enhet (som en Android-telefon), ikke en
//! vanlig disk, så filene kopieres med MTP-protokollen. Det gjør mtp-rs, i ren Rust
//! oppå nusb, uten libmtp eller libusb. Dette erstatter OpenMTP sitt kalam-bibliotek
//! som klokke/mtp.py brukte.
//!
//! Stier skrives som på klokka, f.eks. `GARMIN/APPS/Dagbok.prg`. Navn sammenlignes uten
//! hensyn til store og små bokstaver, slik klokka selv gjør.

use bytes::Bytes;
use mtp_rs::mtp::{MtpDevice, NewObjectInfo, ObjectHandle, ObjectInfo, Storage};
use serde::Serialize;
use std::fmt;

/// Garmins USB-leverandørnummer.
pub const GARMIN_VENDOR: u16 = 0x091e;

/// Mappen Connect IQ-apper installeres i.
pub const APPS: &str = "GARMIN/APPS";

#[derive(Debug)]
pub enum Error {
    /// Ingen Garmin-klokke er koblet til (eller den står ikke i MTP-modus).
    NoWatch,
    /// Klokka er koblet til, men et annet program holder den.
    Busy,
    Disconnected,
    NotFound(String),
    Mtp(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Error::NoWatch => write!(
                f,
                "Fant ingen Garmin-klokke. Koble den til med USB-kabel og vent til den viser at den er tilkoblet."
            ),
            Error::Busy => write!(
                f,
                "Klokka er koblet til, men et annet program bruker den (f.eks. OpenMTP eller Garmin Express). \
                 Lukk programmet, eller koble klokka fra og til igjen."
            ),
            Error::Disconnected => write!(f, "Klokka ble koblet fra underveis. Koble den til og prøv igjen."),
            Error::NotFound(p) => write!(f, "Finnes ikke på klokka: {p}"),
            Error::Mtp(e) => write!(f, "Feil i kommunikasjonen med klokka: {e}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<mtp_rs::Error> for Error {
    fn from(e: mtp_rs::Error) -> Self {
        if e.is_exclusive_access() || matches!(e, mtp_rs::Error::Busy) {
            Error::Busy
        } else if e.is_disconnected() {
            Error::Disconnected
        } else if matches!(e, mtp_rs::Error::NoDevice) {
            Error::NoWatch
        } else {
            Error::Mtp(e.to_string())
        }
    }
}

impl From<mtp_rs::UploadError> for Error {
    fn from(e: mtp_rs::UploadError) -> Self {
        e.source.into()
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// Hvilken klokke vi snakker med.
#[derive(Debug, Clone)]
pub enum Target {
    /// Garmin-klokka på USB.
    Usb,
    /// En mappe på disken som later som den er klokka (testing).
    #[cfg(feature = "virtuell")]
    Virtual(std::path::PathBuf),
}

impl Target {
    /// `GG_KLOKKE_VIRTUELL=<mappe>` bytter klokka med en mappe (bare med funksjonen `virtuell`).
    pub fn from_env() -> Self {
        #[cfg(feature = "virtuell")]
        if let Some(dir) = std::env::var_os("GG_KLOKKE_VIRTUELL") {
            return Target::Virtual(dir.into());
        }
        Target::Usb
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Entry {
    pub name: String,
    pub size: u64,
    pub folder: bool,
}

/// Navnet på en tilkoblet Garmin-klokke, uten å åpne den (raskt, og stjeler den ikke
/// fra andre programmer). `None` når ingen er koblet til.
pub fn connected(target: &Target) -> Option<String> {
    match target {
        Target::Usb => garmin_devices().into_iter().next().map(|d| d.product.unwrap_or_else(|| "Garmin".into())),
        #[cfg(feature = "virtuell")]
        Target::Virtual(dir) => dir.is_dir().then(|| "Virtuell klokke".into()),
    }
}

fn garmin_devices() -> Vec<mtp_rs::MtpDeviceInfo> {
    MtpDevice::list_devices()
        .unwrap_or_default()
        .into_iter()
        .filter(|d| d.vendor_id == GARMIN_VENDOR)
        .collect()
}

pub struct Klokke {
    device: MtpDevice,
    storage: Storage,
}

impl Klokke {
    pub async fn open(target: &Target) -> Result<Self> {
        let device = match target {
            Target::Usb => {
                let info = garmin_devices().into_iter().next().ok_or(Error::NoWatch)?;
                MtpDevice::builder().open_by_location(info.location_id).await?
            }
            #[cfg(feature = "virtuell")]
            Target::Virtual(dir) => {
                use mtp_rs::virtual_device::{VirtualDeviceConfig, VirtualStorageConfig};
                if !dir.is_dir() {
                    return Err(Error::NoWatch);
                }
                MtpDevice::builder()
                    .open_virtual(VirtualDeviceConfig {
                        manufacturer: "Garmin".into(),
                        model: "Virtuell klokke".into(),
                        serial: "virtuell".into(),
                        storages: vec![VirtualStorageConfig {
                            description: "Primary".into(),
                            capacity: 64 << 20,
                            backing_dir: dir.clone(),
                            read_only: false,
                        }],
                        watch_backing_dirs: false,
                        ..Default::default()
                    })
                    .await?
            }
        };
        // Klokka har vanligvis ett lager. Har den flere, bruk det med GARMIN-mappa.
        let mut storages = device.storages().await?;
        let mut chosen = None;
        for (i, s) in storages.iter().enumerate() {
            if find(&s.list_objects(None).await?, "GARMIN").is_some() {
                chosen = Some(i);
                break;
            }
        }
        if storages.is_empty() {
            return Err(Error::Mtp("klokka viser ingen lagringsplass".into()));
        }
        let storage = storages.swap_remove(chosen.unwrap_or(0));
        Ok(Klokke { device, storage })
    }

    /// Modellnavnet klokka oppgir, f.eks. «Forerunner 955».
    pub fn model(&self) -> &str {
        &self.device.device_info().model
    }

    pub async fn close(self) {
        let _ = self.device.close().await;
    }

    /// Objektet på `path`, eller `None` hvis det (eller en mappe på veien) mangler.
    async fn resolve(&self, path: &str) -> Result<Option<ObjectInfo>> {
        let mut parent: Option<ObjectHandle> = None;
        let mut found = None;
        for part in parts(path) {
            let list = self.storage.list_objects(parent).await?;
            match find(&list, part) {
                Some(o) => {
                    parent = Some(o.handle);
                    found = Some(o.clone());
                }
                None => return Ok(None),
            }
        }
        Ok(found)
    }

    /// Mappa på `path`, laget hvis den mangler. `None` er rota.
    async fn folder(&self, path: &str) -> Result<Option<ObjectHandle>> {
        let mut parent: Option<ObjectHandle> = None;
        for part in parts(path) {
            let list = self.storage.list_objects(parent).await?;
            parent = Some(match find(&list, part) {
                Some(o) if o.is_folder() => o.handle,
                Some(_) => return Err(Error::Mtp(format!("{part} er en fil, ikke en mappe"))),
                None => self.storage.create_folder(parent, part).await?,
            });
        }
        Ok(parent)
    }

    /// Innholdet i en mappe, sortert på navn.
    pub async fn list(&self, path: &str) -> Result<Vec<Entry>> {
        let parent = if parts(path).next().is_none() {
            None
        } else {
            match self.resolve(path).await? {
                Some(o) if o.is_folder() => Some(o.handle),
                _ => return Err(Error::NotFound(path.into())),
            }
        };
        let mut out: Vec<Entry> = self
            .storage
            .list_objects(parent)
            .await?
            .into_iter()
            .map(|o| Entry { folder: o.is_folder(), size: o.size, name: o.filename })
            .collect();
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(out)
    }

    /// Hele fila på `path`, eller `None` hvis den ikke finnes.
    pub async fn read(&self, path: &str) -> Result<Option<Vec<u8>>> {
        match self.resolve(path).await? {
            Some(o) if !o.is_folder() => Ok(Some(self.storage.download_to_vec(o.handle).await?)),
            _ => Ok(None),
        }
    }

    /// Skriver `data` som `dir/name`. MTP kan ikke overskrive, så en gammel fil med
    /// samme navn slettes først. Mangler mappa, lages den.
    pub async fn write(&self, dir: &str, name: &str, data: Vec<u8>) -> Result<()> {
        let parent = self.folder(dir).await?;
        let list = self.storage.list_objects(parent).await?;
        if let Some(old) = find(&list, name) {
            self.storage.delete(old.handle).await?;
        }
        let info = NewObjectInfo::file(name, data.len() as u64);
        let stream = futures::stream::iter([Ok::<_, std::io::Error>(Bytes::from(data))]);
        self.storage.upload(parent, info, stream).await?;
        Ok(())
    }

    /// Sletter fila på `path`. Gir `false` hvis den ikke fantes.
    pub async fn delete(&self, path: &str) -> Result<bool> {
        match self.resolve(path).await? {
            Some(o) => {
                self.storage.delete(o.handle).await?;
                Ok(true)
            }
            None => Ok(false),
        }
    }
}

fn parts(path: &str) -> impl Iterator<Item = &str> {
    path.split(['/', '\\']).filter(|p| !p.is_empty())
}

fn find<'a>(list: &'a [ObjectInfo], name: &str) -> Option<&'a ObjectInfo> {
    list.iter().find(|o| o.filename.eq_ignore_ascii_case(name))
}
