import Toybox.Lang;
import Toybox.WatchUi;

//! Øvelsesvalg: øvelser brukt i denne økta øverst (for supersett), deretter grupper.
function visOvelsesmeny() as Void {
    var okt = $.gOkt as Okt;
    var meny = new WatchUi.Menu2({ :title => "Øvelse" });
    for (var i = okt.gjort.size() - 1; i >= 0; i--) {
        var navn = okt.gjort[i];
        if (okt.ovelse == null || !navn.equals(okt.ovelse)) {
            meny.addItem(new WatchUi.MenuItem(navn, "brukt i økta", "e:" + navn, null));
        }
    }
    var grupper = Ovelser.grupper();
    for (var i = 0; i < grupper.size(); i++) {
        meny.addItem(new WatchUi.MenuItem(grupper[i][0] as String, null, "g:" + i, null));
    }
    WatchUi.pushView(meny, new OvelsesDelegate(1), WatchUi.SLIDE_UP);
}

class OvelsesDelegate extends WatchUi.Menu2InputDelegate {

    private var _niva as Number;   // antall menyer som skal lukkes etter valg

    function initialize(niva as Number) {
        Menu2InputDelegate.initialize();
        _niva = niva;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId() as String;
        var verdi = id.substring(2, id.length()) as String;
        if (id.substring(0, 2).equals("g:")) {
            var gruppe = Ovelser.grupper()[verdi.toNumber() as Number] as Array;
            var ovelser = gruppe[1] as Array<String>;
            var meny = new WatchUi.Menu2({ :title => gruppe[0] as String });
            for (var i = 0; i < ovelser.size(); i++) {
                meny.addItem(new WatchUi.MenuItem(ovelser[i], null, "e:" + ovelser[i], null));
            }
            WatchUi.pushView(meny, new OvelsesDelegate(2), WatchUi.SLIDE_LEFT);
            return;
        }
        ($.gOkt as Okt).velg(verdi);
        for (var i = 0; i < _niva; i++) {
            WatchUi.popView(WatchUi.SLIDE_IMMEDIATE);
        }
    }
}
