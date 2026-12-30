import Toybox.Application;
import Toybox.Lang;

//! Hendelser som venter på å bli sendt. Hver hendelse sendes med en gang den er
//! registrert; køen tar bare vare på dem som ikke ble sendt (f.eks. hvis appen ble
//! avbrutt), så de sendes neste gang appen åpnes. Hver hendelse er [kode, verdi, unix-tid],
//! eller [kode, verdi, unix-tid, beskrivelse] for reise med egen beskrivelse.
module Lager {

    const NOKKEL = "ventende";
    const MAKS_BYTES = 200;   // plass i FIT-feltet «hendelser»
    const MAKS_EGNE = 8;      // tidligere tekster som huskes per type

    function hent() as Array<Array> {
        var v = Application.Storage.getValue(NOKKEL);
        return v != null ? v as Array<Array> : [];
    }

    function leggTil(kode as String, verdi as Number, tid as Number, fritekst as String?) as Void {
        var liste = hent();
        liste.add(fritekst != null ? [kode, verdi, tid, fritekst] : [kode, verdi, tid]);
        Application.Storage.setValue(NOKKEL, liste);
    }

    //! Fjern den første (den som nettopp ble sendt).
    function fjernForste() as Void {
        var liste = hent();
        Application.Storage.setValue(NOKKEL, liste.slice(1, null));
    }

    function maaSende() as Boolean {
        return hent().size() > 0;
    }

    //! Kod en hendelse: «h2-145» = hodepine 2 for 145 minutter siden, regnet fra start.
    //! Egen beskrivelse kommer etter kolon og går til slutten: «r402-0:Bryllup i Ålesund».
    function kod(e as Array, start as Number) as String {
        var min = (start - (e[2] as Number)) / 60;
        if (min < 0) { min = 0; }
        var s = (e[0] as String) + (e[1] as Number).toString() + "-" + min.toString();
        return e.size() > 3 ? s + ":" + (e[3] as String) : s;
    }

    //! Tekster du har brukt før for en type (reise, våknet), sist brukte først.
    function egne(kode as String) as Array<String> {
        var v = Application.Storage.getValue("egne_" + kode);
        return v != null ? v as Array<String> : [];
    }

    //! Flytt teksten øverst i lista (eller legg den til), og glem de eldste.
    function husk(kode as String, tekst as String) as Void {
        var gamle = egne(kode);
        var ny = [tekst] as Array<String>;
        for (var i = 0; i < gamle.size() && ny.size() < MAKS_EGNE; i++) {
            if (!gamle[i].equals(tekst)) { ny.add(gamle[i]); }
        }
        Application.Storage.setValue("egne_" + kode, ny);
    }

    function fritekst(e as Array) as String? {
        return e.size() > 3 ? e[3] as String : null;
    }
}
