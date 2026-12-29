import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! Skjermen under økta: tid, puls, pågående øvelse.
class OktView extends WatchUi.View {

    private var _timer as Timer.Timer?;

    function initialize() {
        View.initialize();
    }

    function onShow() as Void {
        _timer = new Timer.Timer();
        (_timer as Timer.Timer).start(method(:tikk), 1000, true);
    }

    function onHide() as Void {
        if (_timer != null) { (_timer as Timer.Timer).stop(); _timer = null; }
    }

    function tikk() as Void {
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Dc) as Void {
        var okt = $.gOkt as Okt;
        var w = dc.getWidth(), h = dc.getHeight(), cx = w / 2;
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();

        var kjorer = okt.kjorer();
        dc.setColor(kjorer ? Graphics.COLOR_ORANGE : Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.12, Graphics.FONT_TINY, kjorer ? okt.navn : "PAUSE", Graphics.TEXT_JUSTIFY_CENTER);

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.27, Graphics.FONT_NUMBER_MEDIUM, tidTekst(okt.tid()), Graphics.TEXT_JUSTIFY_CENTER);

        var puls = okt.puls();
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.50, Graphics.FONT_SMALL, puls != null ? "Puls " + puls : "Puls –", Graphics.TEXT_JUSTIFY_CENTER);

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        var ovelse = okt.ovelse;
        dc.drawText(cx, h * 0.64, ovelse != null ? Graphics.FONT_SMALL : Graphics.FONT_XTINY,
            ovelse != null ? ovelse : "BACK: velg øvelse", Graphics.TEXT_JUSTIFY_CENTER);

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        var n = okt.gjort.size();
        dc.drawText(cx, h * 0.80, Graphics.FONT_XTINY, n == 1 ? "1 øvelse" : n + " øvelser", Graphics.TEXT_JUSTIFY_CENTER);
    }
}

function tidTekst(ms as Number) as String {
    var s = ms / 1000;
    var t = s / 3600, m = (s % 3600) / 60, sek = s % 60;
    return t > 0 ? t + ":" + m.format("%02d") + ":" + sek.format("%02d") : m + ":" + sek.format("%02d");
}

//! START/STOPP gir pausemeny, BACK/LAP velger øvelse.
class OktDelegate extends WatchUi.BehaviorDelegate {

    function initialize() {
        BehaviorDelegate.initialize();
    }

    function onSelect() as Boolean {
        ($.gOkt as Okt).pause();
        var meny = new WatchUi.Menu2({ :title => "Pause" });
        meny.addItem(new WatchUi.MenuItem("Fortsett", null, :fortsett, null));
        meny.addItem(new WatchUi.MenuItem("Lagre", null, :lagre, null));
        meny.addItem(new WatchUi.MenuItem("Forkast", null, :forkast, null));
        WatchUi.pushView(meny, new PauseDelegate(), WatchUi.SLIDE_UP);
        return true;
    }

    function onBack() as Boolean {
        visOvelsesmeny();
        return true;
    }

    function onMenu() as Boolean {
        visOvelsesmeny();
        return true;
    }
}

class PauseDelegate extends WatchUi.Menu2InputDelegate {

    function initialize() {
        Menu2InputDelegate.initialize();
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var okt = $.gOkt as Okt;
        var id = item.getId();
        if (id == :fortsett) {
            okt.fortsett();
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        } else if (id == :lagre) {
            okt.lagre();
            WatchUi.switchToView(new LagretView(), new LukkDelegate(), WatchUi.SLIDE_IMMEDIATE);
        } else if (id == :forkast) {
            WatchUi.pushView(new WatchUi.Confirmation("Forkaste økta?"), new ForkastDelegate(), WatchUi.SLIDE_IMMEDIATE);
        }
    }

    function onBack() as Void {
        ($.gOkt as Okt).fortsett();
        WatchUi.popView(WatchUi.SLIDE_DOWN);
    }
}

class ForkastDelegate extends WatchUi.ConfirmationDelegate {

    function initialize() {
        ConfirmationDelegate.initialize();
    }

    function onResponse(response as WatchUi.Confirm) as Boolean {
        if (response == WatchUi.CONFIRM_YES) {
            ($.gOkt as Okt).forkast();
            System.exit();
        }
        return true;
    }
}

//! Kvittering etter lagring. Hvilken som helst knapp lukker appen.
class LagretView extends WatchUi.View {

    function initialize() {
        View.initialize();
    }

    function onUpdate(dc as Dc) as Void {
        var okt = $.gOkt as Okt;
        var cx = dc.getWidth() / 2, h = dc.getHeight();
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();
        dc.setColor(Graphics.COLOR_GREEN, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.22, Graphics.FONT_MEDIUM, "Lagret", Graphics.TEXT_JUSTIFY_CENTER);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        var min = (okt.tid() / 60000.0 + 0.5).toNumber();
        var n = okt.gjort.size();
        dc.drawText(cx, h * 0.42, Graphics.FONT_SMALL, okt.navn + " " + min + " min", Graphics.TEXT_JUSTIFY_CENTER);
        dc.drawText(cx, h * 0.56, Graphics.FONT_SMALL, n == 1 ? "1 øvelse" : n + " øvelser", Graphics.TEXT_JUSTIFY_CENTER);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.72, Graphics.FONT_XTINY, "Synkroniseres via\nGarmin Connect", Graphics.TEXT_JUSTIFY_CENTER);
    }
}

class LukkDelegate extends WatchUi.BehaviorDelegate {

    function initialize() {
        BehaviorDelegate.initialize();
    }

    function onSelect() as Boolean { System.exit(); }
    function onBack() as Boolean { System.exit(); }
}
