import Toybox.Lang;

//! Hendelsestypene. Koden (én bokstav) og verdien lagres i FIT-fila og leses av
//! app/src/core/fit.ts. Endrer du koder eller verdier, oppdater begge steder.
module Hendelser {

    //! [kode, navn, nivåer]. Hvert nivå er [tekst, verdi] eller [tekst, verdi, beskrivelse].
    //! Beskrivelsen vises når du blir stående på nivået. Uten nivåer: verdi 1.
    //! Våknet, Reise og Hendelse har egen tekst: det siste nivået lar deg skrive den, og tekster du
    //! har brukt før (Lager.egne) vises rett over det.
    function typer() as Array<Array> {
        return [
            ["v", "Våknet", [["Uten årsak", 1], ["Ny årsak", NY_ARSAK, "Skriv inn årsaken selv, f.eks. støy eller barn"]]],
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
            // «Annet»: du skriver beskrivelsen selv (sendes etter kolon, se Lager.kod).
            ["r", "Reise", [["Hytta", 1], ["Familie", 2], ["Hotell", 3],
                            ["Annet", REISE_ANNET, "Skriv inn beskrivelsen selv, f.eks. jobbreise"]]],
            // Hendelse: hva som helst, du gir den navn selv. Uten tidligere navn går du
            // rett til tastaturet (se HovedDelegate).
            ["e", "Hendelse", [["Ny hendelse", NY_HENDELSE, "Skriv inn hva som skjedde, f.eks. flyttet eller ny jobb"]]]
        ];
    }

    const MAKS_DAGER = 14;
    const REISE_ANNET = 4;
    const NY_ARSAK = 2;      // bare menyvalget; oppvåkning lagres alltid med verdi 1
    const NY_HENDELSE = 1;   // hendelse lagres alltid med verdi 1 og navnet som tekst
    const EGEN_ID = 1000;    // menyvalg for tidligere tekster: EGEN_ID + plass i lista
    const MAKS_TEGN = 40;   // beskrivelsen må få plass i FIT-feltet (Lager.MAKS_BYTES, æøå tar 2 byte)

    //! Har typen egen tekst (siste nivå er «skriv selv»)?
    function harFritekst(kode as String) as Boolean {
        return kode.equals("r") || kode.equals("v") || kode.equals("e");
    }

    //! Nivåene i menyen, med tidligere tekster satt inn før «skriv selv».
    function menynivaer(kode as String) as Array<Array> {
        var nivaer = (type(kode) as Array)[2] as Array<Array>;
        if (!harFritekst(kode)) { return nivaer; }
        var egne = Lager.egne(kode);
        var ut = nivaer.slice(0, nivaer.size() - 1);
        for (var i = 0; i < egne.size(); i++) { ut.add([egne[i], EGEN_ID + i]); }
        ut.add(nivaer[nivaer.size() - 1]);
        return ut;
    }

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
    function tekst(kode as String, verdi as Number, fritekst as String?) as String {
        var t = type(kode);
        if (t == null) { return kode + verdi; }
        if (kode.equals("e")) { return fritekst != null ? "Hendelse: " + fritekst : "Hendelse"; }
        if (kode.equals("r")) {
            var d = verdi % 100;
            var hva = fritekst != null ? fritekst : nivanavn(t, verdi / 100);
            return (t[1] as String) + ": " + hva + ", " + d + (d == 1 ? " dag" : " dager");
        }
        var navn = nivanavn(t, verdi);
        return navn.length() > 0 ? (t[1] as String) + ": " + navn : t[1] as String;
    }

    //! Kort navn på aktiviteten i Garmin Connect, så den er lett å finne og slette:
    //! «Hodepine lett», «Veldig trøtt», «Alkohol 3 enh.», «Våknet 03:10», «Hytta 4 dager».
    //! Garmin anbefaler maks 15 tegn. Reise med egen beskrivelse: «Bryllup i Åle 2 d».
    //! Hendelse: navnet, forkortet til 15 tegn.
    function navn(kode as String, verdi as Number, tid as Number, fritekst as String?) as String {
        var t = type(kode);
        if (t == null) { return "Dagbok"; }
        if (kode.equals("h")) { return "Hodepine " + nivanavn(t, verdi).toLower(); }
        if (kode.equals("t")) { return nivanavn(t, verdi); }
        if (kode.equals("a")) { return "Alkohol " + verdi + " enh."; }
        if (kode.equals("v")) { return "Våknet " + klokkeslett(tid); }
        if (kode.equals("e") && fritekst != null) {
            return fritekst.length() > 15 ? fritekst.substring(0, 15) as String : fritekst;
        }
        if (kode.equals("r")) {
            var d = verdi % 100;
            if (fritekst != null) {
                var slutt = " " + d + " d";
                var maks = 15 - slutt.length();
                return (fritekst.length() > maks ? fritekst.substring(0, maks) : fritekst) + slutt;
            }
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
