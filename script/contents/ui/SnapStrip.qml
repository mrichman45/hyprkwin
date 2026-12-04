/*
 * Game mode snap strip. Two uses, both at the top of the screen:
 *  - drop zones: shown while a window is dragged to the top edge; the script decides the zone from
 *    where the cursor is when the drag ends, so nothing here needs pointer events.
 *  - Snap Assist: after a window takes a half or quarter, the free space offers the other windows.
 *    Clicking one emits picked(index); the script moves that window into the free space.
 * It never takes focus.
 */
import QtQuick
import org.kde.plasma.core as PlasmaCore

PlasmaCore.Dialog {
    id: strip

    property var tiles: []      // [{ name, r }], screen rectangles from the script
    property real originX: 0    // left edge of the strip's bounding box, in screen coordinates
    property real originY: 0
    property bool assist: false // true when the tiles are Snap Assist choices and can be clicked
    readonly property real pad: 16

    signal picked(int index)

    // Placed by bindings, the same way Osd.qml places itself, so the dialog keeps its position
    // when it is shown. Assigning x and y once in show() was overridden and the strip drifted.
    x: originX - pad
    y: originY - pad

    // DialogWindow, as the glossary uses. Floating location centred the strip on the screen, so
    // Plasma places it at the top edge instead; the tiles are laid out at the top of the work area.
    type: PlasmaCore.Dialog.DialogWindow
    location: PlasmaCore.Types.TopEdge
    flags: Qt.WindowDoesNotAcceptFocus | Qt.WindowStaysOnTopHint
    visible: false
    title: "HyprKWin snap zones"

    function show(list, asAssist) {
        if (!list || list.length === 0) {
            visible = false;
            return;
        }
        assist = asAssist === true;
        if (assist)
            assistTimer.restart();
        else
            assistTimer.stop();
        tiles = list;
        let minX = list[0].r.x, minY = list[0].r.y, maxX = 0, maxY = 0;
        for (const t of list) {
            minX = Math.min(minX, t.r.x);
            minY = Math.min(minY, t.r.y);
            maxX = Math.max(maxX, t.r.x + t.r.w);
            maxY = Math.max(maxY, t.r.y + t.r.h);
        }
        originX = minX;
        originY = minY;
        box.width = maxX - minX + 2 * pad;
        box.height = maxY - minY + 2 * pad;
        visible = true;
        logPlacement("shown");
    }

    // Records where Plasma actually put the strip, so a test shows the cause instead of a guess.
    // Read with: journalctl --user -b | grep "snap strip"
    function logPlacement(event) {
        console.warn("hyprkwin: snap strip " + event + ": wanted origin " + (originX - pad) + "," + (originY - pad)
            + " size " + box.width + "x" + box.height
            + ", placed at " + strip.x + "," + strip.y + " size " + strip.width + "x" + strip.height
            + ", location " + strip.location);
    }

    onXChanged: if (visible) logPlacement("moved x")
    onYChanged: if (visible) logPlacement("moved y")

    function hide() {
        assistTimer.stop();
        assist = false;
        visible = false;
    }

    mainItem: Rectangle {
        id: box
        color: "#ee1e1e2e"
        radius: 12
        border.width: 2
        border.color: "#ff33ccff"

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
                x: modelData.r.x - strip.originX + strip.pad
                y: modelData.r.y - strip.originY + strip.pad
                width: modelData.r.w
                height: modelData.r.h
                radius: 8
                color: strip.assist && clicks.containsMouse ? "#ff45475a" : "#ff313244"
                border.width: 1
                border.color: "#ff585b70"

                Text {
                    anchors.centerIn: parent
                    width: parent.width - 12
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.WordWrap
                    text: modelData.name
                    color: "#ffcdd6f4"
                    font.pixelSize: 13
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
