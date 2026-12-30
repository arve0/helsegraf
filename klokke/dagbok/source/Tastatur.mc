import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! Eget tastatur for egne tekster (Reise → Annet, Våknet → Ny årsak). Garmins tastatur
//! (TextPicker) har ikke æøå, så dette etterligner det på Forerunner 955:
//!
//!   tekst og markør                ⌫        ⌫ sletter siste tegn
//!   ─────────────────────────────────
//!   ⋮   ABC │ DEF │ GHI                     gjentatte trykk på en tast blar gjennom bokstavene;
//!       JKL │ MNO │ PQR      ✓              bokstaven velges når du trykker en annen tast eller venter
//!       STU │ VW  │ XYZ
//!           ␣       ⬆                      ⬆ = stor/liten bokstav (stor først i teksten)
//!
//! Sidene: bokstaver, ÆØÅ og andre aksenter, tall, tegn. Prikkene til venstre viser siden;
//! trykk på dem, sveip eller bruk OPP/NED for å bytte. START = ferdig (som ✓),
//! TILBAKE = slett siste tegn, eller avbryt når teksten er tom.
//! Posisjonene er målt fra bilder av Garmins tastatur, som andel av skjermen.
module Tastatur {

    const STORE = [
        ["ABC", "DEF", "GHI", "JKL", "MNO", "PQR", "STU", "VW", "XYZ"],
        ["ÆØÅ", "ÄÖÜ", "ÉÈÊ", "ÁÀÂ", "ÓÒÔ", "ÚÙÛ", "ÍÌÎ", "ÑÇ", "ß"],
        ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
        ["!@#", "$%^", "*()", "-+=", "_[]", "{}\\", ":;'", "\",.", "<>?"]
    ];
    //! Små bokstaver for de to første sidene (String.toLower gjelder ikke sikkert æøå).
    const SMA = [
        ["abc", "def", "ghi", "jkl", "mno", "pqr", "stu", "vw", "xyz"],
        ["æøå", "äöü", "éèê", "áàâ", "óòô", "úùû", "íìî", "ñç", "ß"]
    ];
    const ANTALL_SIDER = 4;
    const VENT_MS = 1000;      // så lenge en bokstav står åpen for flere trykk

    // Rutenettet: kolonnegrenser og radgrenser (andel av bredde/høyde).
    const KOL = [0.12, 0.373, 0.634, 0.88];
    const RAD = [0.30, 0.48, 0.655, 0.83];

    const BAKGRUNN = 0x0055AA;
    const LINJE = 0x55AAFF;
    const TEKST = 0xAAFFFF;
    const SLETT = 0xAA55FF;
    const OK = 0x55FFFF;
}

class TastaturView extends WatchUi.View {

    private var _tekst as String = "";
    private var _side as Number = 0;
    private var _store as Boolean = true;      // neste bokstav blir stor
    private var _tast as Number = -1;          // tasten som blar (-1: ingen)
    private var _trykk as Number = 0;          // antall trykk på den
    private var _timer as Timer.Timer = new Timer.Timer();
    private var _maks as Number;
    private var _ferdig as Method(tekst as String) as Void;

    function initialize(maks as Number, ferdig as Method(tekst as String) as Void) {
        View.initialize();
        _maks = maks;
        _ferdig = ferdig;
    }

    // ---------- Tilstand ----------

    //! Teksten så langt, uten bokstaven som står åpen (for testene).
    function tekst() as String { return _tekst; }
    function side() as Number { return _side; }

    private function tegn(side as Number, tast as Number) as Array<Char> {
        var lister = (side < 2 && !_store) ? Tastatur.SMA : Tastatur.STORE;
        return ((lister[side] as Array<String>)[tast]).toCharArray();
    }

    //! Bokstaven som står åpen (blir valgt når du trykker en annen tast eller venter).
    private function ventende() as String {
        if (_tast < 0) { return ""; }
        var t = tegn(_side, _tast);
        return t[(_trykk - 1) % t.size()].toString();
    }

    private function velg() as Void {
        if (_tast < 0) { return; }
        var c = ventende();
        _tast = -1;
        _trykk = 0;
        _timer.stop();
        leggTil(c);
    }

    private function leggTil(c as String) as Void {
        if (_tekst.length() >= _maks) { return; }
        _tekst += c;
        // Stor forbokstav, ellers små (shift gjelder én bokstav).
        if (_side < 2) { _store = false; }
    }

    function tidUte() as Void {
        velg();
        WatchUi.requestUpdate();
    }

    private function tast(nr as Number) as Void {
        if (nr != _tast) { velg(); }
        if (_tekst.length() >= _maks) { return; }
        var antall = tegn(_side, nr).size();
        if (antall == 1) {
            leggTil(tegn(_side, nr)[0].toString());
        } else {
            _tast = nr;
            _trykk++;
            _timer.stop();
            _timer.start(method(:tidUte), Tastatur.VENT_MS, false);
        }
    }

    function byttSide(retning as Number) as Void {
        velg();
        _side = (_side + retning + Tastatur.ANTALL_SIDER) % Tastatur.ANTALL_SIDER;
        WatchUi.requestUpdate();
    }

    //! Slett siste tegn. Gir false når det ikke var noe å slette.
    function slett() as Boolean {
        if (_tast >= 0) {
            _tast = -1;
            _trykk = 0;
            _timer.stop();
        } else if (_tekst.length() > 0) {
            _tekst = _tekst.substring(0, _tekst.length() - 1) as String;
        } else {
            return false;
        }
        if (_tekst.length() == 0) { _store = true; }
        WatchUi.requestUpdate();
        return true;
    }

    function ferdig() as Void {
        velg();
        _timer.stop();
        _ferdig.invoke(trim(_tekst));
    }

    function avbryt() as Void {
        _timer.stop();
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
    }

    //! Et trykk på skjermen (piksler).
    function trykk(x as Number, y as Number) as Void {
        var s = System.getDeviceSettings();
        var fx = x.toFloat() / s.screenWidth, fy = y.toFloat() / s.screenHeight;
        if (fy < Tastatur.RAD[0] - 0.02) {
            if (fx > 0.66) { slett(); }
            return;
        }
        if (fx < Tastatur.KOL[0]) { byttSide(1); return; }
        if (fx > Tastatur.KOL[3]) { ferdig(); return; }
        if (fy >= Tastatur.RAD[3]) {
            if (fx < 0.5) {
                velg();
                leggTil(" ");
            } else if (_side < 2) {
                velg();
                _store = !_store;
            } else if (_side == 2) {
                velg();
                leggTil("0");
            }
            WatchUi.requestUpdate();
            return;
        }
        var rad = 0, kol = 0;
        while (rad < 2 && fy >= Tastatur.RAD[rad + 1]) { rad++; }
        while (kol < 2 && fx >= Tastatur.KOL[kol + 1]) { kol++; }
        tast(rad * 3 + kol);
        WatchUi.requestUpdate();
    }

    // ---------- Tegning ----------

    function onUpdate(dc as Graphics.Dc) as Void {
        var w = dc.getWidth(), h = dc.getHeight();
        var midt = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;
        dc.setColor(Tastatur.BAKGRUNN, Tastatur.BAKGRUNN);
        dc.clear();
        dc.setPenWidth(3);

        // Teksten (bare slutten hvis den er for lang), markør og ventende bokstav.
        var fast = _tekst, aapen = ventende();
        var font = Graphics.FONT_SMALL;
        var venstre = (w * 0.145).toNumber(), bredde = (w * 0.60).toNumber(), ty = (h * 0.215).toNumber();
        while (fast.length() > 0 && dc.getTextWidthInPixels(fast + aapen, font) > bredde) {
            fast = fast.substring(1, fast.length()) as String;
        }
        dc.setColor(Tastatur.TEKST, Graphics.COLOR_TRANSPARENT);
        dc.drawText(venstre, ty, font, fast + aapen, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        var x = venstre + dc.getTextWidthInPixels(fast + aapen, font);
        var fh = dc.getFontHeight(font);
        if (aapen.length() > 0) {
            var bx = venstre + dc.getTextWidthInPixels(fast, font);
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.drawLine(bx, ty + fh / 2 - 2, x, ty + fh / 2 - 2);
        }
        dc.setColor(Tastatur.LINJE, Graphics.COLOR_TRANSPARENT);
        dc.drawLine(x + 2, ty - fh / 2 + 3, x + 2, ty + fh / 2 - 3);

        // Slettetasten: en lilla merkelapp som peker mot venstre, med ×.
        var sx = (w * 0.80).toNumber(), sy = ty, sb = (w * 0.045).toNumber(), sh = (h * 0.028).toNumber();
        dc.setColor(Tastatur.SLETT, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon([[sx - sb - sh, sy], [sx - sb, sy - sh], [sx + sb, sy - sh], [sx + sb, sy + sh], [sx - sb, sy + sh]]);
        dc.setColor(Tastatur.BAKGRUNN, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        var k = sh / 2;
        dc.drawLine(sx - k, sy - k, sx + k, sy + k);
        dc.drawLine(sx - k, sy + k, sx + k, sy - k);
        dc.setPenWidth(3);

        // Linjene.
        dc.setColor(Tastatur.LINJE, Graphics.COLOR_TRANSPARENT);
        dc.drawLine((w * 0.04).toNumber(), (h * 0.28).toNumber(), (w * 0.96).toNumber(), (h * 0.28).toNumber());
        for (var r = 1; r <= 2; r++) {
            var ly = (h * Tastatur.RAD[r]).toNumber();
            dc.drawLine((w * 0.15).toNumber(), ly, (w * 0.86).toNumber(), ly);
        }
        for (var r = 0; r < 3; r++) {
            var y0 = (h * (Tastatur.RAD[r] + 0.015)).toNumber(), y1 = (h * (Tastatur.RAD[r + 1] - 0.015)).toNumber();
            for (var c = 1; c <= 2; c++) {
                var lx = (w * Tastatur.KOL[c]).toNumber();
                dc.drawLine(lx, y0, lx, y1);
            }
        }

        // Tastene.
        var tastefont = _side == 2 ? Graphics.FONT_LARGE : Graphics.FONT_MEDIUM;
        var lister = (_side < 2 && !_store) ? Tastatur.SMA : Tastatur.STORE;
        var etiketter = lister[_side] as Array<String>;
        var kx = [0.245, 0.503, 0.77], ky = [0.39, 0.567, 0.742];
        dc.setColor(Tastatur.TEKST, Graphics.COLOR_TRANSPARENT);
        for (var i = 0; i < 9; i++) {
            dc.drawText((w * kx[i % 3]).toNumber(), (h * ky[i / 3]).toNumber(), tastefont, etiketter[i], midt);
        }

        // Nederst: mellomrom, og shift (bokstaver) eller 0 (tall).
        var by = (h * 0.905).toNumber();
        var mx = (w * 0.376).toNumber(), mb = (w * 0.05).toNumber(), mh = (h * 0.02).toNumber();
        dc.setColor(Tastatur.LINJE, Graphics.COLOR_TRANSPARENT);
        dc.drawLine(mx - mb, by - mh, mx - mb, by + mh);
        dc.drawLine(mx - mb, by + mh, mx + mb, by + mh);
        dc.drawLine(mx + mb, by + mh, mx + mb, by - mh);
        var hx = (w * 0.64).toNumber();
        if (_side < 2) {
            var p = (w * 0.035).toNumber();
            var pil = [[hx, by - 2 * p], [hx + 2 * p, by], [hx + p, by], [hx + p, by + p + p / 2], [hx - p, by + p + p / 2], [hx - p, by], [hx - 2 * p, by]];
            if (_store) {
                dc.fillPolygon(pil);
            } else {
                for (var i = 0; i < pil.size(); i++) {
                    var a = pil[i], b = pil[(i + 1) % pil.size()];
                    dc.drawLine(a[0], a[1], b[0], b[1]);
                }
            }
        } else if (_side == 2) {
            dc.setColor(Tastatur.TEKST, Graphics.COLOR_TRANSPARENT);
            dc.drawText(hx, by, Graphics.FONT_LARGE, "0", midt);
        }

        // Sideprikkene til venstre.
        var px = (w * 0.06).toNumber(), pr = (w * 0.016).toNumber(), avstand = (h * 0.045).toNumber();
        var py0 = (h * 0.5).toNumber() - avstand * (Tastatur.ANTALL_SIDER - 1) / 2;
        dc.setColor(Tastatur.LINJE, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        for (var i = 0; i < Tastatur.ANTALL_SIDER; i++) {
            if (i == _side) { dc.fillCircle(px, py0 + i * avstand, pr + 1); } else { dc.drawCircle(px, py0 + i * avstand, pr); }
        }

        // ✓ til høyre.
        var ox = (w * 0.925).toNumber(), oy = (h * 0.495).toNumber(), os = (w * 0.04).toNumber();
        dc.setColor(Tastatur.OK, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(5);
        dc.drawLine(ox - os, oy, ox - os / 3, oy + os * 2 / 3);
        dc.drawLine(ox - os / 3, oy + os * 2 / 3, ox + os, oy - os * 2 / 3);
        dc.setPenWidth(1);
    }
}

//! InputDelegate, ikke BehaviorDelegate: på berøringsklokker gjør BehaviorDelegate et trykk
//! på skjermen om til «velg» (onSelect) før onTap får det, og da ble tastaturet lukket.
class TastaturDelegate extends WatchUi.InputDelegate {

    private var _view as TastaturView;

    function initialize(view as TastaturView) {
        InputDelegate.initialize();
        _view = view;
    }

    function onTap(e as WatchUi.ClickEvent) as Boolean {
        var xy = e.getCoordinates();
        _view.trykk(xy[0], xy[1]);
        return true;
    }

    // Sveip opp = neste side, ned = forrige (som OPP/NED).
    function onSwipe(e as WatchUi.SwipeEvent) as Boolean {
        var d = e.getDirection();
        if (d == WatchUi.SWIPE_UP) { _view.byttSide(1); return true; }
        if (d == WatchUi.SWIPE_DOWN) { _view.byttSide(-1); return true; }
        return false;
    }

    function onKey(e as WatchUi.KeyEvent) as Boolean {
        var k = e.getKey();
        if (k == WatchUi.KEY_DOWN) { _view.byttSide(1); return true; }
        if (k == WatchUi.KEY_UP) { _view.byttSide(-1); return true; }
        if (k == WatchUi.KEY_ENTER) { _view.ferdig(); return true; }
        if (k == WatchUi.KEY_ESC) {
            if (!_view.slett()) { _view.avbryt(); }
            return true;
        }
        return false;
    }
}
