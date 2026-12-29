import Toybox.Application;
import Toybox.Lang;

//! Hendelser som venter på å bli sendt. Hver hendelse sendes med en gang den er
//! registrert; køen tar bare vare på dem som ikke ble sendt (f.eks. hvis appen ble
//! avbrutt), så de sendes neste gang appen åpnes. Hver hendelse er [kode, verdi, unix-tid].
module Lager {

    const NOKKEL = "ventende";
    const MAKS_BYTES = 200;   // plass i FIT-feltet «hendelser»

    function hent() as Array<Array> {
        var v = Application.Storage.getValue(NOKKEL);
        return v != null ? v as Array<Array> : [];
    }

    function leggTil(kode as String, verdi as Number, tid as Number) as Void {
        var liste = hent();
        liste.add([kode, verdi, tid]);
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
    function kod(e as Array, start as Number) as String {
        var min = (start - (e[2] as Number)) / 60;
        if (min < 0) { min = 0; }
        return (e[0] as String) + (e[1] as Number).toString() + "-" + min.toString();
    }
}
