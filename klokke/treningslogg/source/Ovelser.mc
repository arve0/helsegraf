import Toybox.Activity;
import Toybox.Lang;

//! Øktyper og øvelser. Endre listene her og bygg appen på nytt.
//! Øvelsesnavn lagres i FIT-fila (maks 31 byte, æøå teller som 2).
module Ovelser {

    //! [navn, sport, undersport]
    function typer() as Array<Array> {
        return [
            ["Styrke", Activity.SPORT_TRAINING, Activity.SUB_SPORT_STRENGTH_TRAINING],
            ["Mobilitet", Activity.SPORT_TRAINING, Activity.SUB_SPORT_FLEXIBILITY_TRAINING],
            ["Kondisjon inne", Activity.SPORT_TRAINING, Activity.SUB_SPORT_CARDIO_TRAINING]
        ];
    }

    //! [gruppenavn, [øvelser]]
    function grupper() as Array<Array> {
        return [
            ["Oppvarming", ["Roing", "Sykling", "Mølle", "Ellipse", "Skimaskin"]],
            ["Stang", [
                "Knebøy", "Frontbøy", "Markløft", "Rumensk markløft", "Benkpress",
                "Skrå benkpress", "Militærpress", "Stangroing", "Hip thrust", "Bicepscurl stang"
            ]],
            ["Frivekt", [
                "Manualpress", "Skrå manualpress", "Skulderpress manual", "Enarms roing",
                "Goblet squat", "Utfall", "Bulgarsk utfall", "Kettlebell swing", "Bicepscurl",
                "Hammercurl", "Sidehev", "Fransk press", "Flyes"
            ]],
            ["Maskin", [
                "Beinpress", "Kneekstensjon", "Lårcurl", "Nedtrekk", "Sittende roing",
                "Brystpress", "Skulderpress maskin", "Triceps pushdown", "Face pull",
                "Kabelflyes", "Tåhev", "Rygghev"
            ]],
            ["Kroppsvekt", [
                "Pull-ups", "Chin-ups", "Push-ups", "Dips", "Planke", "Sideplanke",
                "Situps", "Hengende beinhev"
            ]],
            ["Mobilitet", ["Tøying", "Foam roller", "Hoftemobilitet", "Skuldermobilitet", "Yoga"]]
        ];
    }
}
