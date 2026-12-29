import Toybox.Attention;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;
import Toybox.Time.Gregorian;
import Toybox.Timer;
import Toybox.WatchUi;

//! Hovedmenyen: hendelsestypene, og «Send nå» hvis noe ikke ble sendt sist.
function hovedmeny() as WatchUi.Menu2 {
    var meny = new WatchUi.Menu2({ :title => "Dagbok" });
    var typer = Hendelser.typer();
    for (var i = 0; i < typer.size(); i++) {
        meny.addItem(new WatchUi.MenuItem(typer[i][1] as String, null, typer[i][0], null));
    }
    var n = Lager.hent().size();
    if (n > 0) {
        meny.addItem(new WatchUi.MenuItem("Send nå", n + " venter", :send, null));
    }
    return meny;
}

function klokkeslett(tid as Number) as String {
    var g = Gregorian.info(new Time.Moment(tid), Time.FORMAT_SHORT);
    return g.hour.format("%02d") + ":" + g.min.format("%02d");
}

//! Kort vibrasjonsblipp som kvittering.
function blipp() as Void {
    if (Attention has :vibrate) {
        Attention.vibrate([new Attention.VibeProfile(60, 40)]);
    }
}

//! Lagre hendelsen og send den med en gang som en egen aktivitet.
function registrer(kode as String, verdi as Number, minSiden as Number) as Void {
    Lager.leggTil(kode, verdi, Time.now().value() - minSiden * 60);
    blipp();
    WatchUi.switchToView(new SendeView(false), new SendeDelegate(), WatchUi.SLIDE_IMMEDIATE);
}

class HovedDelegate extends WatchUi.Menu2InputDelegate {

    function initialize() {
        Menu2InputDelegate.initialize();
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId();
        if (id == :send) {
            WatchUi.switchToView(new SendeView(false), new SendeDelegate(), WatchUi.SLIDE_IMMEDIATE);
        } else {
            var t = Hendelser.type(id as String) as Array;
            var nivaer = t[2] as Array<Array>;
            if (nivaer.size() == 0) {
                registrer(t[0] as String, 1, 0);   // «Våknet» registreres med en gang
                return;
            }
            WatchUi.pushView(nivameny(t[1] as String, nivaer), new NivaDelegate(t[0] as String), WatchUi.SLIDE_LEFT);
        }
    }
}

//! Nivåmenyen tegnes selv (CustomMenu), slik at beskrivelsen kan vises under nivået
//! som har fokus når du blir stående på det (Menu2 sier ikke hvilket element som har fokus).
const BESKRIVELSE_ETTER_MS = 1500;

class Fokus {
    var id as Object? = null;
    var siden as Number = 0;
}

function nivameny(tittel as String, nivaer as Array<Array>) as WatchUi.CustomMenu {
    var fokus = new Fokus();
    var meny = new WatchUi.CustomMenu(56, Graphics.COLOR_BLACK, {
        :title => new Tittel(tittel),
        :focusItemHeight => 136
    });
    for (var i = 0; i < nivaer.size(); i++) {
        var n = nivaer[i];
        meny.addItem(new NivaItem(n[1] as Number, n[0] as String, n.size() > 2 ? n[2] as String : null, fokus));
    }
    return meny;
}

class Tittel extends WatchUi.Drawable {

    private var _tekst as String;

    function initialize(tekst as String) {
        Drawable.initialize({});
        _tekst = tekst;
    }

    function draw(dc as Graphics.Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(dc.getWidth() / 2, dc.getHeight() / 2, Graphics.FONT_SMALL, _tekst,
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }
}

class NivaItem extends WatchUi.CustomMenuItem {

    private var _tekst as String;
    private var _beskrivelse as String?;
    private var _fokus as Fokus;

    function initialize(id as Number, tekst as String, beskrivelse as String?, fokus as Fokus) {
        CustomMenuItem.initialize(id, {});
        _tekst = tekst;
        _beskrivelse = beskrivelse;
        _fokus = fokus;
    }

    function draw(dc as Graphics.Dc) as Void {
        var w = dc.getWidth(), h = dc.getHeight(), cx = w / 2;
        var midt = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;
        if (!isFocused()) {
            dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, h / 2, Graphics.FONT_SMALL, _tekst, midt);
            return;
        }
        // Nytt element i fokus: start klokka for beskrivelsen på nytt.
        if (_fokus.id != getId()) {
            _fokus.id = getId();
            _fokus.siden = System.getTimer();
        }
        var vis = _beskrivelse != null && System.getTimer() - _fokus.siden >= BESKRIVELSE_ETTER_MS;
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        if (!vis) {
            dc.drawText(cx, h / 2, Graphics.FONT_MEDIUM, _tekst, midt);
            return;
        }
        dc.drawText(cx, h * 0.2, Graphics.FONT_MEDIUM, _tekst, midt);
        var bredde = (w * 0.86).toNumber(), hoyde = (h * 0.62).toNumber();
        var tekst = Graphics.fitTextToArea(_beskrivelse as String, Graphics.FONT_XTINY, bredde, hoyde, true);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.66, Graphics.FONT_XTINY, tekst, midt);
    }
}

class NivaDelegate extends WatchUi.Menu2InputDelegate {

    private var _kode as String;
    private var _timer as Timer.Timer = new Timer.Timer();

    function initialize(kode as String) {
        Menu2InputDelegate.initialize();
        _kode = kode;
        // Tegn menyen jevnlig, så beskrivelsen dukker opp når tiden har gått.
        _timer.start(method(:oppdater), 500, true);
    }

    function oppdater() as Void {
        WatchUi.requestUpdate();
    }

    function onBack() as Void {
        _timer.stop();
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
    }

    // Timeren får gå videre når tidsmenyen åpnes, så beskrivelsen virker også
    // hvis du går tilbake hit med BACK.
    function onSelect(item as WatchUi.MenuItem) as Void {
        var verdi = item.getId() as Number;
        visTidsmeny(_kode, verdi);   // reise: verdi er kategorien, antall dager velges etterpå
    }
}

function visTidsmeny(kode as String, verdi as Number) as Void {
    var meny = new WatchUi.Menu2({ :title => kode.equals("r") ? "Startet" : "Når?" });
    var tider = Hendelser.tider(kode);
    for (var i = 0; i < tider.size(); i++) {
        meny.addItem(new WatchUi.MenuItem(tider[i][0] as String, null, tider[i][1], null));
    }
    WatchUi.pushView(meny, new TidDelegate(kode, verdi), WatchUi.SLIDE_LEFT);
}

//! Reise, siste steg: antall dager. Verdien blir kategori × 100 + antall dager.
class DagerDelegate extends WatchUi.Menu2InputDelegate {

    private var _kategori as Number;
    private var _minSiden as Number;

    function initialize(kategori as Number, minSiden as Number) {
        Menu2InputDelegate.initialize();
        _kategori = kategori;
        _minSiden = minSiden;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        registrer("r", _kategori * 100 + (item.getId() as Number), _minSiden);
    }
}

class TidDelegate extends WatchUi.Menu2InputDelegate {

    private var _kode as String;
    private var _verdi as Number;

    function initialize(kode as String, verdi as Number) {
        Menu2InputDelegate.initialize();
        _kode = kode;
        _verdi = verdi;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var minSiden = item.getId() as Number;
        if (_kode.equals("r")) {
            // Reise: når den startet er valgt, så antall dager.
            var meny = new WatchUi.Menu2({ :title => "Antall dager" });
            for (var d = 1; d <= Hendelser.MAKS_DAGER; d++) {
                meny.addItem(new WatchUi.MenuItem(d == 1 ? "1 dag" : d + " dager", null, d, null));
            }
            WatchUi.pushView(meny, new DagerDelegate(_verdi, minSiden), WatchUi.SLIDE_LEFT);
        } else {
            registrer(_kode, _verdi, minSiden);
        }
    }
}
