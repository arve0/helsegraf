import Toybox.Activity;
import Toybox.ActivityRecording;
import Toybox.Attention;
import Toybox.FitContributor;
import Toybox.Lang;

//! Én treningsøkt. Hvert sekund i FIT-fila (record) får utviklerfeltet «ovelse_nr»
//! med nummeret til øvelsen som pågår (1 = første øvelse i «ovelser», 0 = ingen).
//! Økta får den samlede lista i «ovelser». Runder (laps) brukes ikke, fordi klokka
//! vibrerer lenge ved hver ny runde.
//! garmin-graf leser disse feltene fra den originale FIT-fila via Personal API.
class Okt {

    const SESSION_BYTES = 200;

    var navn as String;
    var ovelse as String? = null;      // øvelsen som pågår nå
    var gjort as Array<String> = [];   // øvelser i økta, i rekkefølge, uten duplikater
    var lagret as Boolean = false;

    private var _session as ActivityRecording.Session;
    private var _nrFelt as FitContributor.Field;
    private var _oktFelt as FitContributor.Field;

    function initialize(type as Array) {
        navn = type[0] as String;
        _session = ActivityRecording.createSession({
            :name => navn,
            :sport => type[1] as Activity.Sport,
            :subSport => type[2] as Activity.SubSport
        });
        _nrFelt = _session.createField("ovelse_nr", 2, FitContributor.DATA_TYPE_UINT8,
            { :mesgType => FitContributor.MESG_TYPE_RECORD });
        _oktFelt = _session.createField("ovelser", 1, FitContributor.DATA_TYPE_STRING,
            { :mesgType => FitContributor.MESG_TYPE_SESSION, :count => SESSION_BYTES });
        _nrFelt.setData(0);
        _oktFelt.setData("");
        _session.start();
    }

    function kjorer() as Boolean {
        return _session.isRecording();
    }

    function pause() as Void {
        if (_session.isRecording()) { _session.stop(); }
    }

    function fortsett() as Void {
        if (!_session.isRecording()) { _session.start(); }
    }

    //! Millisekunder med aktiv tid (pauser trekkes fra).
    function tid() as Number {
        var info = Activity.getActivityInfo();
        return (info != null && info.timerTime != null) ? info.timerTime as Number : 0;
    }

    function puls() as Number? {
        var info = Activity.getActivityInfo();
        return info != null ? info.currentHeartRate : null;
    }

    //! Bytt øvelse. Sekundene fra nå merkes med øvelsens nummer.
    function velg(ny as String) as Void {
        if (ovelse != null && ovelse.equals(ny)) { return; }
        ovelse = ny;
        if (gjort.indexOf(ny) < 0) { gjort.add(ny); }
        _nrFelt.setData(gjort.indexOf(ny) + 1);
        blipp();
    }

    //! Et kort vibrasjonsblipp som kvittering.
    static function blipp() as Void {
        if (Attention has :vibrate) {
            Attention.vibrate([new Attention.VibeProfile(60, 40)]);
        }
    }

    function lagre() as Void {
        if (lagret) { return; }
        _oktFelt.setData(liste());
        if (_session.isRecording()) { _session.stop(); }
        _session.save();
        lagret = true;
    }

    function forkast() as Void {
        if (lagret) { return; }
        if (_session.isRecording()) { _session.stop(); }
        _session.discard();
        lagret = true;
    }

    //! Øvelsene som kommaseparert tekst, kuttet slik at den får plass i feltet.
    private function liste() as String {
        var s = "";
        for (var i = 0; i < gjort.size(); i++) {
            var neste = (i == 0) ? gjort[i] : s + "," + gjort[i];
            if (neste.toUtf8Array().size() > SESSION_BYTES - 1) { break; }
            s = neste;
        }
        return s;
    }
}
