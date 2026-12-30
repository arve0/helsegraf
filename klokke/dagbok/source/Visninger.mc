import Toybox.Activity;
import Toybox.ActivityRecording;
import Toybox.FitContributor;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;
import Toybox.Timer;
import Toybox.WatchUi;

//! Tekst midt på skjermen.
function tegnTekst(dc as Graphics.Dc, tittel as String, farge as Number, linjer as Array<String>) as Void {
    var cx = dc.getWidth() / 2, h = dc.getHeight();
    dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
    dc.clear();
    dc.setColor(farge, Graphics.COLOR_TRANSPARENT);
    dc.drawText(cx, h * 0.28, Graphics.FONT_MEDIUM, tittel, Graphics.TEXT_JUSTIFY_CENTER);
    dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
    for (var i = 0; i < linjer.size(); i++) {
        dc.drawText(cx, h * (0.48 + 0.13 * i), Graphics.FONT_SMALL, linjer[i], Graphics.TEXT_JUSTIFY_CENTER);
    }
}

//! Sender ventende hendelser, én aktivitet på ca. 2 sekunder per hendelse (sport «annet»).
//! Aktiviteten får navn etter hendelsen («Hodepine lett»), så den er lett å finne og
//! slette i Garmin Connect. Hendelsen ligger i utviklerfeltet «hendelser» (se Lager.kod).
//! Garmin Connect synkroniserer aktiviteten, og garmin-graf leser feltet fra FIT-fila.
class SendeView extends WatchUi.View {

    private var _tilMeny as Boolean;    // true: vis menyen etterpå, false: lukk appen
    private var _session as ActivityRecording.Session?;
    private var _sendt as Number = 0;
    private var _navn as String = "";
    private var _ferdig as Boolean = false;
    private var _timer as Timer.Timer = new Timer.Timer();
    private var _felt as FitContributor.Field?;
    private var _versjon as FitContributor.Field?;
    private var _tekst as String = "";

    // Hvor lenge aktiviteten tar opp. Verdier satt før start() forkastes av klokka,
    // så feltene settes etter start og igjen rett før stopp.
    const VARIGHET_MS = 2000;
    const PAUSE_MS = 3000;

    function initialize(tilMeny as Boolean) {
        View.initialize();
        _tilMeny = tilMeny;
    }

    function onShow() as Void {
        if (_session == null && !_ferdig) { start(); }
    }

    private function start() as Void {
        var liste = Lager.hent();
        if (liste.size() == 0) { ferdig(); return; }
        var e = liste[0];
        _navn = Hendelser.navn(e[0] as String, e[1] as Number, e[2] as Number, Lager.fritekst(e));
        _tekst = Lager.kod(e, Time.now().value());
        var s = ActivityRecording.createSession({
            :name => _navn,
            :sport => Activity.SPORT_GENERIC,
            :subSport => Activity.SUB_SPORT_GENERIC
        });
        _felt = s.createField("hendelser", 0, FitContributor.DATA_TYPE_STRING,
            { :mesgType => FitContributor.MESG_TYPE_SESSION, :count => Lager.MAKS_BYTES });
        _versjon = s.createField("versjon", 1, FitContributor.DATA_TYPE_UINT8,
            { :mesgType => FitContributor.MESG_TYPE_SESSION });
        s.start();
        settFelt();
        _session = s;
        _timer.start(method(:lagre), VARIGHET_MS, false);
        WatchUi.requestUpdate();
    }

    function lagre() as Void {
        lagreOkt();
        // Ventet det flere (fra en avbrutt sending), sendes neste i en ny aktivitet.
        // Uten pause blir den neste aktiviteten ikke lagret (sett i simulatoren).
        if (Lager.hent().size() > 0) { _timer.start(method(:startNeste), PAUSE_MS, false); } else { ferdig(); }
    }

    function startNeste() as Void { start(); }

    private function settFelt() as Void {
        (_felt as FitContributor.Field).setData(_tekst);
        (_versjon as FitContributor.Field).setData(1);
    }

    private function lagreOkt() as Void {
        var s = _session as ActivityRecording.Session;
        settFelt();
        s.stop();
        s.save();
        _session = null;
        Lager.fjernForste();
        _sendt++;
    }

    private function ferdig() as Void {
        _ferdig = true;
        if (_sendt > 1) { blipp(); }
        WatchUi.requestUpdate();
        _timer.start(method(:videre), 1500, false);
    }

    function videre() as Void {
        if (_tilMeny) {
            WatchUi.switchToView(hovedmeny(), new HovedDelegate(), WatchUi.SLIDE_IMMEDIATE);
        } else {
            System.exit();
        }
    }

    //! Avbrytes appen midt i sendingen, lagres det som er tatt opp.
    function onHide() as Void {
        if (_session != null) { _timer.stop(); lagreOkt(); }
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        if (_ferdig) {
            tegnTekst(dc, "Sendt", Graphics.COLOR_GREEN,
                [_sendt == 1 ? _navn : _sendt + " hendelser", "Synkroniseres via", "Garmin Connect"]);
        } else {
            tegnTekst(dc, "Sender …", Graphics.COLOR_LT_GRAY, [_navn]);
        }
    }
}

//! Knappene gjør ingenting mens sendingen pågår (tar ca. 2 sekunder).
class SendeDelegate extends WatchUi.BehaviorDelegate {

    function initialize() {
        BehaviorDelegate.initialize();
    }

    function onBack() as Boolean { return true; }
    function onSelect() as Boolean { return true; }
}
