/*
 * Game mode snap preview, like Windows: while a window is dragged to a screen edge or corner, the
 * zone it would snap into is shaded on the screen. The script decides the zone from the cursor, so
 * nothing here needs pointer events.
 *
 * Snap Assist uses the same window: after a snap, the free space shows the other windows as tiles,
 * and clicking one emits picked(index).
 *
 * The dialog covers the whole screen, so wherever Plasma centres it, it lands on the screen.
 * It never takes focus.
 */
import QtQuick
import org.kde.plasma.core as PlasmaCore

PlasmaCore.Dialog {
    id: strip

    property var tiles: []          // [{ name, r }] in screen coordinates
    property rect screenGeo: Qt.rect(0, 0, 1920, 1080)
    property bool assist: false     // true for Snap Assist: the tiles are clickable
    readonly property bool shaded: !assist && tiles.length > 0

    signal picked(int index)

    type: PlasmaCore.Dialog.DialogWindow
    location: PlasmaCore.Types.Floating
    backgroundHints: PlasmaCore.Types.NoBackground
    flags: Qt.WindowDoesNotAcceptFocus | Qt.WindowStaysOnTopHint
    visible: false
    title: "HyprKWin snap zones"

    function show(list, asAssist, screen) {
        if (!list || list.length === 0) {
            visible = false;
            return;
        }
        if (screen)
            screenGeo = screen;
        assist = asAssist === true;
        if (assist)
            assistTimer.restart();
        else
            assistTimer.stop();
        tiles = list;
        visible = true;
        logPlacement("shown");
    }

    // Records where Plasma actually put the dialog, so a test shows the cause instead of a guess.
    // Read with: journalctl --user -b | grep "snap strip"
    function logPlacement(event) {
        console.warn("hyprkwin: snap strip " + event + ": screen " + screenGeo.x + "," + screenGeo.y
            + " " + screenGeo.width + "x" + screenGeo.height
            + ", placed at " + strip.x + "," + strip.y + " size " + strip.width + "x" + strip.height);
    }

    onXChanged: if (visible) logPlacement("moved x")
    onYChanged: if (visible) logPlacement("moved y")

    function hide() {
        assistTimer.stop();
        assist = false;
        visible = false;
    }

    mainItem: Item {
        id: box
        width: strip.screenGeo.width
        height: strip.screenGeo.height

        // Snap Assist stays up for a few seconds, then goes away if nothing is clicked.
        // It lives in the visual item because the dialog itself only takes visual children.
        Timer {
            id: assistTimer
            interval: 10000
            onTriggered: strip.hide()
        }

        Repeater {
            model: strip.tiles
            delegate: Rectangle {
                required property var modelData
                required property int index
                x: modelData.r.x - strip.screenGeo.x
                y: modelData.r.y - strip.screenGeo.y
                width: modelData.r.w
                height: modelData.r.h
                radius: strip.assist ? 8 : 0
                color: strip.assist
                    ? (clicks.containsMouse ? "#ee45475a" : "#ee1e1e2e")
                    : "#4d33ccff"
                border.width: strip.assist ? 1 : 2
                border.color: strip.assist ? "#ff585b70" : "#ff33ccff"

                Text {
                    anchors.centerIn: parent
                    width: parent.width - 12
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.WordWrap
                    text: modelData.name
                    color: "#ffcdd6f4"
                    font.pixelSize: 16
                    elide: Text.ElideRight
                    maximumLineCount: 3
                }

                MouseArea {
                    id: clicks
                    anchors.fill: parent
                    enabled: strip.assist
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onClicked: {
                        strip.picked(index);
                        strip.hide();
                    }
                }
            }
        }
    }
}
