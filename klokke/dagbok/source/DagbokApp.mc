import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

class DagbokApp extends Application.AppBase {

    function initialize() {
        AppBase.initialize();
    }

    //! Venter det hendelser fra en tidligere dag, sendes de først.
    function getInitialView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] {
        if (Lager.maaSende()) {
            return [new SendeView(true), new SendeDelegate()];
        }
        return [hovedmeny(), new HovedDelegate()];
    }
}
