import Toybox.Lang;

//! Hendelsestypene. Koden (én bokstav) og verdien lagres i FIT-fila og leses av
//! app/src/core/fit.ts. Endrer du koder eller verdier, oppdater begge steder.
module Hendelser {

    //! [kode, navn, nivåer]. Hvert nivå er [tekst, verdi] eller [tekst, verdi, beskrivelse].
    //! Beskrivelsen vises når du blir stående på nivået. Uten nivåer: verdi 1.
    function typer() as Array<Array> {
        return [
            ["v", "Våknet", []],
            ["h", "Hodepine", [
                ["Lett", 1, "Merkes, men hindrer deg ikke"],
                ["Middels", 2, "Forstyrrer, vanskelig å konsentrere seg"],
                ["Sterk", 3, "Må stoppe, hvile eller ta smertestillende"]]],
            ["t", "Trøtthet", [
                ["Litt trøtt", 1, "Litt tung, men fungerer som vanlig"],
                ["Trøtt", 2, "Merkbart sliten og tregere enn vanlig"],
                ["Veldig trøtt", 3, "Sliter med å holde fokus, vil sove"],
                ["Utslitt", 4, "Klarer nesten ingenting, må hvile"]]],
            ["a", "Alkohol", [["1 enhet", 1], ["2 enheter", 2], ["3 enheter", 3], ["4 enheter", 4],
                              ["5 enheter", 5], ["6 enheter", 6], ["8 enheter", 8], ["10 enheter", 10]]],
            // Reise: verdien er kategori × 100 + antall dager, f.eks. 203 = familie i 3 dager.
            ["r", "Reise", [["Hytta", 1], ["Familie", 2], ["Hotell", 3]]]
        ];
    }

    const MAKS_DAGER = 14;

    //! Hvor lenge siden hendelsen var (reise: startet), i minutter.
    function tider(kode as String) as Array<Array> {
        if (kode.equals("r")) {
            return [["I dag", 0], ["I går", 1440], ["2 dager siden", 2880], ["3 dager siden", 4320]];
        }
        return [["Nå", 0], ["15 min siden", 15], ["30 min siden", 30], ["1 t siden", 60],
                ["2 t siden", 120], ["3 t siden", 180], ["6 t siden", 360], ["12 t siden", 720]];
    }

    function type(kode as String) as Array? {
        var t = typer();
        for (var i = 0; i < t.size(); i++) {
            if ((t[i][0] as String).equals(kode)) { return t[i]; }
        }
        return null;
    }

    //! Lesbar tekst for en hendelse, f.eks. «Hodepine: Sterk» eller «Reise: Hytta, 3 dager».
    function tekst(kode as String, verdi as Number) as String {
        var t = type(kode);
        if (t == null) { return kode + verdi; }
        if (kode.equals("r")) {
            var d = verdi % 100;
            return (t[1] as String) + ": " + nivanavn(t, verdi / 100) + ", " + d + (d == 1 ? " dag" : " dager");
        }
        var navn = nivanavn(t, verdi);
        return navn.length() > 0 ? (t[1] as String) + ": " + navn : t[1] as String;
    }

    //! Kort navn på aktiviteten i Garmin Connect, så den er lett å finne og slette:
    //! «Hodepine lett», «Veldig trøtt», «Alkohol 3 enh.», «Våknet 03:10», «Hytta 4 dager».
    //! Garmin anbefaler maks 15 tegn.
    function navn(kode as String, verdi as Number, tid as Number) as String {
        var t = type(kode);
        if (t == null) { return "Dagbok"; }
        if (kode.equals("h")) { return "Hodepine " + nivanavn(t, verdi).toLower(); }
        if (kode.equals("t")) { return nivanavn(t, verdi); }
        if (kode.equals("a")) { return "Alkohol " + verdi + " enh."; }
        if (kode.equals("v")) { return "Våknet " + klokkeslett(tid); }
        if (kode.equals("r")) {
            var d = verdi % 100;
            return nivanavn(t, verdi / 100) + " " + d + (d == 1 ? " dag" : " dager");
        }
        return t[1] as String;
    }

    function nivanavn(t as Array, verdi as Number) as String {
        var nivaer = t[2] as Array<Array>;
        for (var i = 0; i < nivaer.size(); i++) {
            if (nivaer[i][1] == verdi) { return nivaer[i][0] as String; }
        }
        return "";
    }
}
