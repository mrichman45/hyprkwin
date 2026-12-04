/*
 * Snap Layouts, as in Windows 11. Two ways in:
 *   - Super+Z: the layouts open under the window's maximize button. Click a zone, or press a layout's
 *     number and then a zone's number, or use the arrow keys and Enter. Esc closes.
 *   - Dragging a window to the top middle of the screen: the layouts slide in; drop the window on a
 *     zone. While dragging, snap.js tracks the cursor and tells this pop-up which zone to light up,
 *     because KWin keeps the pointer during a drag.
 *
 * snap.js computes every card and zone position (model), so what is drawn here and what the drag
 * hit-test uses are the same rectangles.
 */
import QtQuick
import org.kde.plasma.core as PlasmaCore

PlasmaCore.Dialog {
    id: win

    property var model: ({ width: 300, height: 200, cards: [] })
    property bool drag: false
    property int hotLi: -1
    property int hotZi: -1
    property int pendingLayout: -1               // a layout number was typed; next digit picks its zone
    property real openedAt: 0
    property rect screenGeo: Qt.rect(0, 0, 1920, 1080)
    property point origin: Qt.point(0, 0)

    readonly property color fg: "#ffcdd6f4"
    readonly property color dim: "#ff9399b2"
    readonly property color accent: "#ff33ccff"

    signal picked(int li, int zi)
    signal dismissed()
    signal placed(real x, real y)

    location: PlasmaCore.Types.Floating
    type: PlasmaCore.Dialog.DialogWindow         // a dialog, so HyprKWin never tiles it
    backgroundHints: PlasmaCore.Types.NoBackground
    flags: drag ? (Qt.WindowDoesNotAcceptFocus | Qt.WindowStaysOnTopHint) : Qt.WindowStaysOnTopHint
    visible: false
    title: "HyprKWin Snap Layouts"

    x: origin.x
    y: origin.y

    onXChanged: if (visible) placed(x, y)
    onYChanged: if (visible) placed(x, y)
    // Super+Z: clicking elsewhere closes it (not in the first moment, while focus settles)
    onActiveChanged: if (!active && visible && !drag && Date.now() - openedAt > 500) dismissed()

    function open(m, o, isDrag, screen) {
        visible = false;
        drag = isDrag;
        model = m;
        origin = Qt.point(o.x, o.y);
        screenGeo = Qt.rect(screen.x, screen.y, screen.w, screen.h);
        hotLi = isDrag ? -1 : 0;
        hotZi = isDrag ? -1 : 0;
        pendingLayout = -1;
        openedAt = Date.now();
        visible = true;
        placed(x, y);
        if (!isDrag) {
            raise();
            requestActivate();
            keys.forceActiveFocus();
        }
    }

    function close() {
        visible = false;
    }

    function highlight(li, zi) {
        hotLi = li;
        hotZi = zi;
    }

    // arrow keys walk through every zone of every layout, in reading order
    function step(delta) {
        const flat = [];
        for (const c of model.cards)
            for (const z of c.zones) flat.push(z);
        if (!flat.length) return;
        let i = flat.findIndex(z => z.li === hotLi && z.zi === hotZi);
        i = ((i + delta) % flat.length + flat.length) % flat.length;
        highlight(flat[i].li, flat[i].zi);
    }

    function digit(n) {
        if (pendingLayout < 0) {
            if (n >= 1 && n <= model.cards.length) {
                pendingLayout = n - 1;
                highlight(n - 1, 0);
            }
            return;
        }
        const card = model.cards[pendingLayout];
        if (n >= 1 && n <= card.zones.length)
            picked(pendingLayout, n - 1);
    }

    mainItem: Item {
        id: keys
        width: win.model.width
        height: win.model.height
        focus: true

        Keys.onPressed: function (e) {
            if (e.key === Qt.Key_Escape) win.dismissed();
            else if (e.key >= Qt.Key_1 && e.key <= Qt.Key_9) win.digit(e.key - Qt.Key_0);
            else if (e.key === Qt.Key_Right || e.key === Qt.Key_Down || e.key === Qt.Key_Tab) win.step(1);
            else if (e.key === Qt.Key_Left || e.key === Qt.Key_Up || e.key === Qt.Key_Backtab) win.step(-1);
            else if ((e.key === Qt.Key_Return || e.key === Qt.Key_Enter || e.key === Qt.Key_Space) && win.hotLi >= 0)
                win.picked(win.hotLi, win.hotZi);
            else return;
            e.accepted = true;
        }

        Rectangle {
            anchors.fill: parent
            radius: 12
            color: "#ee1e1e2e"
            border.width: 1
            border.color: "#ff585b70"
        }

        Repeater {
            model: win.model.cards

            delegate: Item {
                id: card
                required property var modelData
                required property int index

                Rectangle {
                    x: card.modelData.x
                    y: card.modelData.y
                    width: card.modelData.w
                    height: card.modelData.h
                    radius: 8
                    color: "#ff313244"
                    border.width: win.pendingLayout === card.index ? 2 : 0
                    border.color: win.accent
                }

                // layout number, for Super+Z then a digit; sits in the gap just above the card
                Text {
                    visible: !win.drag
                    x: card.modelData.x + 2
                    y: card.modelData.y - 12
                    text: card.modelData.number
                    color: win.pendingLayout === card.index ? win.accent : win.dim
                    font.pixelSize: 9
                    font.bold: true
                }

                Repeater {
                    model: card.modelData.zones

                    delegate: Rectangle {
                        id: zoneItem
                        required property var modelData
                        readonly property bool lit: (win.hotLi === modelData.li && win.hotZi === modelData.zi) || zoneMouse.containsMouse

                        x: modelData.x
                        y: modelData.y
                        width: modelData.w
                        height: modelData.h
                        radius: 4
                        color: lit ? win.accent : "#ff585b70"

                        Text {
                            anchors.centerIn: parent
                            visible: win.pendingLayout === zoneItem.modelData.li
                            text: zoneItem.modelData.zi + 1
                            color: zoneItem.lit ? "#ff1e1e2e" : win.fg
                            font.pixelSize: 12
                            font.bold: true
                        }

                        MouseArea {
                            id: zoneMouse
                            anchors.fill: parent
                            enabled: !win.drag
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: win.picked(zoneItem.modelData.li, zoneItem.modelData.zi)
                        }
                    }
                }
            }
        }
    }
}
