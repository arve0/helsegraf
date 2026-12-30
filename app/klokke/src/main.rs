//! Kommandolinje for filer på Garmin-klokka over USB (brukes av mise-oppgavene og testene).
//!
//!   klokke ls [STI]              list filer, f.eks. ls GARMIN/APPS
//!   klokke hent STI... MAPPE     last ned filer eller mapper
//!   klokke send FIL... STI       last opp filer til en mappe på klokka
//!   klokke slett STI...          slett filer på klokka
//!
//! Med GG_KLOKKE_VIRTUELL=<mappe> (og funksjonen `virtuell`) er klokka en mappe på disken.

use futures::executor::block_on;
use klokke::{Klokke, Result, Target};
use std::path::Path;
use std::process::ExitCode;

const USAGE: &str = "Bruk: klokke ls [STI] | hent STI... MAPPE | send FIL... STI | slett STI...";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some((cmd, rest)) = args.split_first() else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    let ok = match (cmd.as_str(), rest.len()) {
        ("ls", 0 | 1) | ("slett", 1..) => true,
        ("hent" | "send", 2..) => true,
        _ => false,
    };
    if !ok {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    }
    match block_on(run(cmd, rest)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

async fn run(cmd: &str, args: &[String]) -> Result<()> {
    let k = Klokke::open(&Target::from_env()).await?;
    eprintln!("Koblet til {}", k.model());
    let result = match cmd {
        "ls" => ls(&k, args.first().map_or("", |s| s)).await,
        "hent" => {
            let (src, dst) = args.split_at(args.len() - 1);
            for s in src {
                fetch(&k, s, Path::new(&dst[0])).await?;
            }
            println!("Lastet ned til {}", dst[0]);
            Ok(())
        }
        "send" => {
            let (src, dst) = args.split_at(args.len() - 1);
            for s in src {
                let p = Path::new(s);
                let data = std::fs::read(p).map_err(|e| klokke::Error::Mtp(format!("{s}: {e}")))?;
                let name = p.file_name().unwrap().to_string_lossy();
                k.write(&dst[0], &name, data).await?;
                println!("Lastet opp {name} til {}", dst[0]);
            }
            Ok(())
        }
        _ => {
            for s in args {
                if k.delete(s).await? {
                    println!("Slettet {s}");
                } else {
                    println!("Fantes ikke: {s}");
                }
            }
            Ok(())
        }
    };
    k.close().await;
    result
}

async fn ls(k: &Klokke, path: &str) -> Result<()> {
    for e in k.list(path).await? {
        println!("{} {:>10}  {}", if e.folder { 'd' } else { '-' }, e.size, e.name);
    }
    Ok(())
}

/// Laster ned en fil, eller en mappe med alt innhold, til `dst`.
async fn fetch(k: &Klokke, path: &str, dst: &Path) -> Result<()> {
    let io = |e: std::io::Error| klokke::Error::Mtp(format!("{}: {e}", dst.display()));
    std::fs::create_dir_all(dst).map_err(io)?;
    let name = path.trim_end_matches('/').rsplit('/').next().unwrap_or(path);
    if let Some(data) = k.read(path).await? {
        return std::fs::write(dst.join(name), data).map_err(io);
    }
    let entries = k.list(path).await?;
    let dir = dst.join(name);
    std::fs::create_dir_all(&dir).map_err(io)?;
    for e in entries {
        Box::pin(fetch(k, &format!("{}/{}", path.trim_end_matches('/'), e.name), &dir)).await?;
    }
    Ok(())
}
