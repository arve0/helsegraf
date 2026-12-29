//! Kommandolinje for innsamling av skjermtid (brukes av testene og for feilsøking).
//!
//!   skjermtid [--biome <strøm>] --ut <perioder.json>
//!
//! Uten --biome leses ~/Library/Biome/streams/restricted/App.InFocus (krever at
//! programmet som kjører har Full disktilgang). Skriver {"added": n, "total": n}.

use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    let get = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).map(PathBuf::from);
    let Some(out) = get("--ut") else {
        eprintln!("Bruk: skjermtid [--biome <strøm>] --ut <perioder.json>");
        return ExitCode::from(2);
    };
    let stream = get("--biome").unwrap_or_else(skjermtid::default_stream);
    match skjermtid::collect(&stream, &out) {
        Ok(s) => {
            println!("{}", serde_json::to_string(&s).unwrap());
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
