import Toybox.Lang;
import Toybox.System;
import Toybox.Test;

//! Enhetstester for tastaturet (Run No Evil). De trykker på skjermen i piksler, som en finger,
//! gjennom samme kode som et ekte trykk (TastaturView.trykk), og sjekker teksten.
//! Kjør med `mise run klokke:test`. Tas ikke med i appen.

(:test)
class Mottaker {
    var tekst as String? = null;
    function initialize() {}
    function ferdig(t as String) as Void { tekst = t; }
}

//! Hjelpere (en klasse, siden alle (:test)-funksjoner regnes som tester).
(:test)
class T {
    static function likt(faktisk as String?, ventet as String, hva as String) as Void {
        Test.assertMessage(faktisk != null && faktisk.equals(ventet), hva + ": ventet «" + ventet + "», fikk «" + faktisk + "»");
    }

    //! Trykk på et punkt gitt som andel av skjermen.
    static function punkt(v as TastaturView, fx as Float, fy as Float) as Void {
        var s = System.getDeviceSettings();
        v.trykk((fx * s.screenWidth).toNumber(), (fy * s.screenHeight).toNumber());
    }

    //! Trykk midt på tast nr. 0–8 (rad for rad), `ganger` ganger på rad.
    static function tast(v as TastaturView, nr as Number, ganger as Number) as Void {
        var kx = [0.245, 0.503, 0.77], ky = [0.39, 0.567, 0.742];
        for (var i = 0; i < ganger; i++) { punkt(v, kx[nr % 3], ky[nr / 3]); }
    }

    static function tastatur(m as Mottaker) as TastaturView {
        return new TastaturView(40, m.method(:ferdig));
    }
}

(:test)
function tastaturGjentatteTrykkBlarGjennomBokstavene(logger as Test.Logger) as Boolean {
    var v = T.tastatur(new Mottaker());
    T.tast(v, 0, 2);   // ABC to ganger: B (stor forbokstav)
    T.tast(v, 1, 1);   // en annen tast velger B; DEF én gang: d
    v.tidUte();           // pause: d velges
    T.tast(v, 4, 4);   // MNO fire ganger: rundt til m
    v.tidUte();
    T.likt(v.tekst(), "Bdm", "tekst");
    return true;
}

(:test)
function tastaturHarEgenSideMedAEOEAA(logger as Test.Logger) as Boolean {
    var m = new Mottaker();
    var v = T.tastatur(m);
    T.punkt(v, 0.06, 0.5);      // prikkene til venstre: neste side
    Test.assertMessage(v.side() == 1, "side 1 (ÆØÅ)");
    T.tast(v, 0, 3);            // ÆØÅ tre ganger: Å
    T.tast(v, 1, 3);            // äöü tre ganger: ü (åpen)
    v.slett();                     // sletting fjerner den åpne bokstaven
    T.tast(v, 0, 2);            // æøå to ganger: ø
    v.tidUte();
    T.tast(v, 0, 1);            // æ
    T.punkt(v, 0.925, 0.495);   // ✓ velger æ og er ferdig
    T.likt(m.tekst, "Åøæ", "teksten som ble levert");
    return true;
}

(:test)
function tastaturMellomromShiftOgSlett(logger as Test.Logger) as Boolean {
    var v = T.tastatur(new Mottaker());
    T.tast(v, 6, 1);            // S
    T.punkt(v, 0.376, 0.905);   // mellomrom (velger S først)
    T.punkt(v, 0.64, 0.905);    // ⬆: neste bokstav stor
    T.tast(v, 3, 1);            // J
    v.tidUte();
    T.tast(v, 3, 1);            // j (⬆ gjelder én bokstav)
    v.tidUte();
    T.likt(v.tekst(), "S Jj", "før sletting");
    T.punkt(v, 0.80, 0.21);     // slettetasten øverst til høyre
    T.likt(v.tekst(), "S J", "etter sletting");
    return true;
}

(:test)
function tastaturTallOgTegn(logger as Test.Logger) as Boolean {
    var v = T.tastatur(new Mottaker());
    v.byttSide(2);                 // tall
    T.tast(v, 0, 1);            // 1 (én verdi: velges med en gang)
    T.punkt(v, 0.64, 0.905);    // 0 nederst
    v.byttSide(1);                 // tegn
    T.tast(v, 3, 1);            // -+= én gang: -
    v.byttSide(1);                 // rundt til bokstavene (velger -)
    Test.assertMessage(v.side() == 0, "tilbake på bokstavsiden");
    T.likt(v.tekst(), "10-", "tekst");
    return true;
}

(:test)
function tastaturTrykkUtenforTastaneLukkerIkke(logger as Test.Logger) as Boolean {
    // Første versjon lukket tastaturet ved trykk på skjermen. Trykk der det ikke er
    // noen tast skal ikke gjøre noe.
    var m = new Mottaker();
    var v = T.tastatur(m);
    T.punkt(v, 0.3, 0.2);       // tekstfeltet
    T.punkt(v, 0.5, 0.2);
    Test.assertMessage(m.tekst == null, "tastaturet ble lukket");
    T.likt(v.tekst(), "", "tekst");
    return true;
}

(:test)
function tastaturHarMaksLengde(logger as Test.Logger) as Boolean {
    var v = new TastaturView(3, (new Mottaker()).method(:ferdig));
    v.byttSide(2);
    T.tast(v, 0, 5);            // 1 fem ganger, men bare plass til tre
    T.likt(v.tekst(), "111", "tekst");
    return true;
}
