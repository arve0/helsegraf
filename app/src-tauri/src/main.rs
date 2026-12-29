// Skjuler konsollvinduet på Windows i release-bygg.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Bakgrunnsjobben for skjermtid (launchd) starter appen med dette flagget: samle inn
    // og avslutt, uten vindu.
    if std::env::args().any(|a| a == "--samle-skjermtid") {
        std::process::exit(helsegraf_lib::screen::run_headless());
    }
    helsegraf_lib::run()
}
