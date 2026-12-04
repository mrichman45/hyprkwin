/*
 * Snap Assist, as in Windows 11: after a window snaps, the empty part of the screen shows live
 * thumbnails of your other windows. Click one (or pick it with the arrow keys and Enter) to snap it
 * into that space. Esc, or a click on the empty backdrop, closes it.
 *
 * The pop-up covers only the empty zone, never the whole screen, so the rest of the desktop stays
 * usable. snap.js decides what to offer and what to do with the choice.
 */
import QtQuick
import org.kde.kwin as KWinComponents
import org.kde.plasma.core as PlasmaCore

PlasmaCore.Dialog {
    id: win

    property var items: []                      // [{ win, caption }]
    property rect zone: Qt.rect(0, 0, 960, 1040)
    property rect screenGeo: Qt.rect(0, 0, 1920, 1080)
    property int current: 0

    readonly property color fg: "#ffcdd6f4"
    readonly property color dim: "#ff9399b2"
    readonly property color accent: "#ff33ccff"

    // thumbnail size: as big as fits, smaller when there are many windows
    readonly property int pad: 32
    readonly property int gap: 18
    readonly property var cell: {
        const n = Math.max(1, items.length);
        for (let tw = 280; tw >= 120; tw -= 20) {
            const th = Math.round(tw * 0.62) + 30;
            const cols = Math.max(1, Math.min(n, Math.floor((zone.width - 2 * pad + gap) / (tw + gap))));
            const rows = Math.ceil(n / cols);
            if (rows * (th + gap) - gap <= zone.height - 2 * pad)
                return { w: tw, h: th, cols: cols };
        }
        return { w: 120, h: 104, cols: Math.max(1, Math.floor((zone.width - 2 * pad + gap) / (120 + gap))) };
    }

    signal picked(int index)
    signal dismissed()
    signal focusLost()

    location: PlasmaCore.Types.Floating
    type: PlasmaCore.Dialog.DialogWindow       // a dialog, so HyprKWin never tiles it
    backgroundHints: PlasmaCore.Types.NoBackground
    flags: Qt.WindowStaysOnTopHint
    visible: false
    title: "HyprKWin Snap Assist"

    x: zone.x
    y: zone.y

    onActiveChanged: if (!active && visible) focusLost()

    function open(z, list, screen) {
        // moving to the next empty zone: hide first, so KWin places the pop-up afresh
        if (visible && (zone.x !== z.x || zone.y !== z.y || zone.width !== z.w || zone.height !== z.h))
            visible = false;
        zone = Qt.rect(z.x, z.y, z.w, z.h);
        screenGeo = Qt.rect(screen.x, screen.y, screen.w, screen.h);
        items = list;
        current = 0;
        visible = true;
        raise();
        requestActivate();
        keys.forceActiveFocus();
        console.warn("hyprkwin: snap assist for " + z.x + "," + z.y + " " + z.w + "x" + z.h
                     + ", placed at " + win.x + "," + win.y + ", " + list.length + " windows");
    }

    function close() {
        visible = false;
        items = [];
    }

    function move(dx, dy) {
        const n = items.length;
        if (!n) return;
        const cols = cell.cols;
        let i = current + dx + dy * cols;
        if (i < 0) i = dy ? current : n - 1;
        if (i >= n) i = dy ? current : 0;
        current = i;
    }

    mainItem: Item {
        id: keys
        width: win.zone.width
        height: win.zone.height
        focus: true

        Keys.onPressed: function (e) {
            if (e.key === Qt.Key_Escape) win.dismissed();
            else if (e.key === Qt.Key_Left) win.move(-1, 0);
            else if (e.key === Qt.Key_Right || e.key === Qt.Key_Tab) win.move(1, 0);
            else if (e.key === Qt.Key_Backtab) win.move(-1, 0);
            else if (e.key === Qt.Key_Up) win.move(0, -1);
            else if (e.key === Qt.Key_Down) win.move(0, 1);
            else if (e.key === Qt.Key_Return || e.key === Qt.Key_Enter || e.key === Qt.Key_Space) win.picked(win.current);
            else return;
            e.accepted = true;
        }

        // the backdrop: a click on it closes Snap Assist, as in Windows
        Rectangle {
            anchors.fill: parent
            anchors.margins: 6
            radius: 12
            color: "#a01e1e2e"
            border.width: 1
            border.color: "#66585b70"

            MouseArea {
                anchors.fill: parent
                onClicked: win.dismissed()
            }
        }

        Grid {
            id: grid
            anchors.centerIn: parent
            columns: win.cell.cols
            spacing: win.gap

            Repeater {
                model: win.items

                delegate: Rectangle {
                    id: tileItem
                    required property var modelData
                    required property int index
                    readonly property bool lit: win.current === index || hover.containsMouse

                    width: win.cell.w
                    height: win.cell.h
                    radius: 10
                    color: lit ? "#ff45475a" : "#ff313244"
                    border.width: lit ? 2 : 1
                    border.color: lit ? win.accent : "#ff585b70"

                    KWinComponents.WindowThumbnail {
                        anchors { left: parent.left; right: parent.right; top: parent.top; margins: 8 }
                        height: parent.height - 38
                        wId: tileItem.modelData.win ? tileItem.modelData.win.internalId : ""
                    }

                    Text {
                        anchors { left: parent.left; right: parent.right; bottom: parent.bottom; margins: 8 }
                        text: tileItem.modelData.caption
                        color: win.fg
                        font.pixelSize: 12
                        elide: Text.ElideRight
                        horizontalAlignment: Text.AlignHCenter
                    }

                    MouseArea {
                        id: hover
                        anchors.fill: parent
                        hoverEnabled: true
                        cursorShape: Qt.PointingHandCursor
                        onEntered: win.current = tileItem.index
                        onClicked: win.picked(tileItem.index)
                    }
                }
            }
        }

        Text {
            anchors { horizontalCenter: parent.horizontalCenter; bottom: parent.bottom; bottomMargin: 18 }
            text: "Pick a window for this space · Esc to skip"
            color: win.dim
            font.pixelSize: 12
        }
    }
}
