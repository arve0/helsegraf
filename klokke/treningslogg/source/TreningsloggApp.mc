import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

var gOkt as Okt? = null;

class TreningsloggApp extends Application.AppBase {

    function initialize() {
        AppBase.initialize();
    }

    function onStart(state as Dictionary?) as Void {
    }

    //! Lukkes appen midt i en økt, lagres den så ingenting går tapt.
    function onStop(state as Dictionary?) as Void {
        if ($.gOkt != null) { ($.gOkt as Okt).lagre(); }
    }

    function getInitialView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] {
        return [typeMeny(), new TypeDelegate()];
    }
}

//! Første skjerm: velg type økt.
function typeMeny() as WatchUi.Menu2 {
    var meny = new WatchUi.Menu2({ :title => "Ny økt" });
    var typer = Ovelser.typer();
    for (var i = 0; i < typer.size(); i++) {
        meny.addItem(new WatchUi.MenuItem(typer[i][0] as String, null, i, null));
    }
    return meny;
}

class TypeDelegate extends WatchUi.Menu2InputDelegate {

    function initialize() {
        Menu2InputDelegate.initialize();
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var type = Ovelser.typer()[item.getId() as Number] as Array;
        $.gOkt = new Okt(type);
        var view = new OktView();
        WatchUi.switchToView(view, new OktDelegate(), WatchUi.SLIDE_LEFT);
    }
}
