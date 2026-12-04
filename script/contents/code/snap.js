// Windows 11 snapping for game-mode desktops (desktops with tiling off), built on KWin's quick tiling.
//
// KWin already does the basics, so they are left to it: dragging a window to an edge or corner snaps
// it to a half or quarter with a preview, dragging it out again restores its old size, and the
// border between two snapped windows resizes both. This file adds what Windows has on top:
//
//   Snap Assist   after a snap, the empty part of the screen offers your other windows; pick one to
//                 fill it, then the next empty part, until the screen is full or you dismiss it.
//   Snap Layouts  Super+Z, or dragging a window to the top of the screen, shows a set of layouts;
//                 pick a zone to snap the window there, and Snap Assist fills the rest of the layout.
//   Snap groups   windows snapped together through Snap Assist or a layout stay a group: bringing one
//                 to the front brings the others with it. A window leaves when it is unsnapped.
//
// createSnap(kwin, env)
//   kwin — the wrapper from main.qml (quickTile, manageTile, snapUI, later, now, raise, ...)
//   env  — { cfg, desktopTiled(desk), isManageable(w), history(), windows(), log(m) }
//
// Quick tiles as KWin exposes them to scripts: a quick-tiled window's `tile` is one of the eight
// children of a quick root tile (left, right, top, bottom and the four quarters). The root has no
// parent. Zones are named here by where they sit: L R T B TL TR BL BR.

function createSnap(kwin, env) {
    const EPS = 0.02;
    const ZONES = ["L", "R", "T", "B", "TL", "TR", "BL", "BR"];
    const CELLS = { L: ["TL", "BL"], R: ["TR", "BR"], T: ["TL", "TR"], B: ["BL", "BR"],
                    TL: ["TL"], TR: ["TR"], BL: ["BL"], BR: ["BR"] };
    const REL = { L: [0, 0, 0.5, 1], R: [0.5, 0, 0.5, 1], T: [0, 0, 1, 0.5], B: [0, 0.5, 1, 0.5],
                  TL: [0, 0, 0.5, 0.5], TR: [0.5, 0, 0.5, 0.5], BL: [0, 0.5, 0.5, 0.5], BR: [0.5, 0.5, 0.5, 0.5] };
    const OWN_PLACEMENT_MS = 1500;   // tile changes this soon after we placed a window are ours
    const ASSIST_MAX = 12;           // windows offered at once

    // Snap Layouts, in the order they are shown (3 per row), for wide and tall screens
    const LAYOUTS_WIDE = [["L", "R"], ["L", "TR", "BR"], ["TL", "BL", "R"], ["TL", "TR", "BL", "BR"], ["T", "B"], ["T", "BL", "BR"]];
    const LAYOUTS_TALL = [["T", "B"], ["T", "BL", "BR"], ["TL", "TR", "B"], ["TL", "TR", "BL", "BR"], ["L", "R"], ["L", "TR", "BR"]];

    let assist = null;      // { desk, root, queue, group, zone, tile, cands, openedAt }
    let flyout = null;      // { win, layouts, origin, model, drag, hot, screen, area }
    const groups = [];      // [{ wins: [...] }]
    const placedAt = {};    // window id -> time we last put it in a tile
    let raising = false;

    function log(m) { env.log("hyprkwin: snap: " + m); }
    function wid(w) { return String(w.internalId); }
    function alive(w) { return w && !w.deleted; }
    function opt(name) {
        const s = env.cfg.snap;
        return !s || s[name] === undefined ? true : !!s[name];
    }
    function list(x) {
        const out = [];
        const n = x && x.length ? x.length : 0;
        for (let i = 0; i < n; ++i) out.push(x[i]);
        return out;
    }
    function toRect(q) { return { x: q.x, y: q.y, w: q.width, h: q.height }; }
    function inRect(p, r) { return p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h; }
    function near(a, b) { return Math.abs(a - b) < EPS; }
    function deskOf(w) { return w && w.desktops && w.desktops.length === 1 ? w.desktops[0] : null; }
    function onDesk(w, desk) { return w.onAllDesktops || (w.desktops && w.desktops.indexOf(desk) !== -1); }

    // A window that snapping applies to: a normal window on one game-mode desktop.
    function eligible(w) {
        if (!alive(w) || !env.isManageable(w) || w.fullScreen)
            return false;
        const desk = deskOf(w);
        return !!desk && !env.desktopTiled(desk);
    }

    // ------------------------------------------------------------------
    // Quick tiles
    // ------------------------------------------------------------------
    function zoneOf(tile) {
        const g = tile && tile.relativeGeometry;
        if (!g)
            return null;
        const left = near(g.x, 0), top = near(g.y, 0);
        const fullW = near(g.width, 1), fullH = near(g.height, 1);
        if (fullH && !fullW) return left ? "L" : "R";
        if (fullW && !fullH) return top ? "T" : "B";
        if (!fullW && !fullH) return (top ? "T" : "B") + (left ? "L" : "R");
        return null;
    }

    // name -> tile for a quick root, or null when `root` is not KWin's quick root
    function zonesOf(root) {
        if (!root || root.parent)
            return null;
        const kids = list(root.tiles);
        if (kids.length !== 8)
            return null;
        const out = {};
        for (const t of kids) {
            const z = zoneOf(t);
            if (!z || out[z])
                return null;
            out[z] = t;
        }
        return out;
    }

    // { root, zone, tiles } for a window in a quick tile, otherwise null
    function quickInfo(w) {
        const t = alive(w) ? w.tile : null;
        if (!t || !t.parent)
            return null;
        const tiles = zonesOf(t.parent);
        if (!tiles)
            return null;
        const zone = zoneOf(t);
        return zone && tiles[zone] === t ? { root: t.parent, zone: zone, tiles: tiles } : null;
    }

    // windows showing in each zone of `root` on `desk`
    function occupants(tiles, desk) {
        const out = {};
        for (const z of ZONES)
            out[z] = list(tiles[z].windows).filter(function (w) {
                return alive(w) && !w.minimized && onDesk(w, desk) && env.isManageable(w);
            });
        return out;
    }

    function usedCells(occ) {
        const used = {};
        for (const z of ZONES)
            if (occ[z].length)
                for (const c of CELLS[z]) used[c] = true;
        return used;
    }

    function zoneFree(tiles, desk, z) {
        const used = usedCells(occupants(tiles, desk));
        return CELLS[z].every(function (c) { return !used[c]; });
    }

    // The empty parts of the screen after a snap, biggest first. A side or row with nothing in it is
    // offered as a half; otherwise each empty quarter. A top or bottom snap works in rows, others in columns.
    function emptyZones(tiles, desk, snappedZone) {
        const used = usedCells(occupants(tiles, desk));
        const rows = snappedZone === "T" || snappedZone === "B";
        const parts = rows ? [["T", ["TL", "TR"]], ["B", ["BL", "BR"]]] : [["L", ["TL", "BL"]], ["R", ["TR", "BR"]]];
        const halves = [], quarters = [];
        for (const p of parts) {
            const free = p[1].filter(function (c) { return !used[c]; });
            if (free.length === 2) halves.push(p[0]);
            else for (const c of free) quarters.push(c);
        }
        return halves.concat(quarters);
    }

    function ownPlacement(w) {
        const t = placedAt[wid(w)];
        return t !== undefined && kwin.now() - t < OWN_PLACEMENT_MS;
    }

    function place(tile, w) {
        placedAt[wid(w)] = kwin.now();
        if (w.minimized)
            w.minimized = false;
        return kwin.manageTile(tile, w) !== false;
    }

    // Snap `w` into `zone` on its own screen. With a quick root known for that screen and desktop,
    // the tile is used directly; otherwise KWin's own quick-tile action does it. Calls done(info) when
    // the window is in place, or done(null) if KWin didn't tile it.
    function snapInto(w, zone, done) {
        const desk = deskOf(w);
        const root = rootFor(w.output, desk);
        if (root && place(root[zone], w)) {
            settle(w, zone, done, 0);
            return;
        }
        placedAt[wid(w)] = kwin.now();
        kwin.quickTile(w, zone);
        settle(w, zone, done, 0);
    }

    // On Wayland the tile can change a moment later, once the app has resized; wait for it a little.
    function settle(w, zone, done, tries) {
        kwin.later(function () {
            const info = quickInfo(w);
            if (info && info.zone === zone) {
                done(info);
                return;
            }
            if (tries < 20 && alive(w)) {
                settle(w, zone, done, tries + 1);
                return;
            }
            log("window did not snap to " + zone);
            done(null);
        });
    }

    // the quick root of a screen and desktop, found through any window already snapped there
    function rootFor(output, desk) {
        for (const w of env.windows()) {
            if (!alive(w) || w.output !== output || !onDesk(w, desk))
                continue;
            const info = quickInfo(w);
            if (info)
                return info.tiles;
        }
        return null;
    }

    // ------------------------------------------------------------------
    // Snap groups
    // ------------------------------------------------------------------
    function groupOf(w) {
        for (const g of groups)
            if (g.wins.indexOf(w) !== -1) return g;
        return null;
    }

    function leaveGroup(w) {
        const g = groupOf(w);
        if (!g)
            return;
        g.wins.splice(g.wins.indexOf(w), 1);
        if (g.wins.length < 2)
            groups.splice(groups.indexOf(g), 1);
    }

    function formGroup(wins) {
        const ws = [];
        for (const w of wins)
            if (alive(w) && quickInfo(w) && ws.indexOf(w) === -1) ws.push(w);
        if (!opt("groups") || ws.length < 2)
            return;
        for (const w of ws) leaveGroup(w);
        groups.push({ wins: ws });
    }

    // Bringing one window of a group to the front brings the others too (Windows: restore the group).
    function onActivated(w) {
        if (raising || !opt("groups"))
            return;
        const g = groupOf(w);
        if (!g)
            return;
        raising = true;
        try {
            for (const x of g.wins)
                if (x !== w && alive(x) && !x.minimized) kwin.raise(x);
            kwin.raise(w);
        } finally {
            raising = false;
        }
    }

    // ------------------------------------------------------------------
    // Snap Assist
    // ------------------------------------------------------------------
    function startAssist(w, info, queue, group) {
        const desk = deskOf(w);
        if (!opt("assist") || !queue.length) {
            formGroup(group.concat(queue.length ? [] : allIn(info.tiles, desk)));
            return;
        }
        assist = { desk: desk, tiles: info.tiles, output: w.output, queue: queue.slice(), group: group.slice(),
                   zone: null, cands: [], last: w };
        nextAssist();
    }

    function allIn(tiles, desk) {
        const occ = occupants(tiles, desk), out = [];
        for (const z of ZONES)
            for (const w of occ[z]) if (out.indexOf(w) === -1) out.push(w);
        return out;
    }

    // Windows to offer: on this desktop, not fullscreen, not already in the layout; latest used first.
    function candidates() {
        const a = assist;
        const inLayout = allIn(a.tiles, a.desk);
        const order = env.history().slice().reverse().concat(env.windows());
        const out = [];
        for (const w of order) {
            if (out.indexOf(w) !== -1 || !alive(w) || !env.isManageable(w) || w.fullScreen || !w.resizeable)
                continue;
            if (!onDesk(w, a.desk) || inLayout.indexOf(w) !== -1 || a.group.indexOf(w) !== -1)
                continue;
            out.push(w);
        }
        return out.slice(0, ASSIST_MAX);
    }

    function nextAssist() {
        const a = assist;
        if (!a)
            return;
        while (a.queue.length) {
            const z = a.queue.shift();
            if (!zoneFree(a.tiles, a.desk, z))
                continue;
            const cands = candidates();
            if (!cands.length)
                break;
            a.zone = z;
            a.cands = cands;
            a.openedAt = kwin.now();
            const screen = toRect(kwin.area(kwin.FullScreenArea, a.output, a.desk));
            kwin.snapUI.showAssist(toRect(a.tiles[z].absoluteGeometry),
                cands.map(function (w) { return { win: w, caption: String(w.caption || w.resourceClass || "") }; }),
                screen);
            return;
        }
        endAssist(true);
    }

    function endAssist(focusLast) {
        const a = assist;
        if (!a)
            return;
        assist = null;
        kwin.snapUI.hideAssist();
        formGroup(a.group);
        if (focusLast && alive(a.last) && a.group.length > 1)
            kwin.ws.activeWindow = a.last;
    }

    // a thumbnail was clicked (or chosen with the keyboard)
    function assistPicked(i) {
        const a = assist;
        if (!a || !a.cands[i] || !a.zone)
            return;
        const w = a.cands[i];
        if (!alive(w)) {
            nextAssist();
            return;
        }
        if (!place(a.tiles[a.zone], w)) {
            log("could not snap " + w.caption);
            a.queue.unshift(a.zone);
            a.cands.splice(i, 1);
        } else {
            a.group.push(w);
            a.last = w;
        }
        nextAssist();
    }

    // Esc, a click on the empty backdrop, or another window taking focus
    function assistDismissed() { endAssist(false); }

    // The Snap Assist pop-up lost focus. With focus-follows-mouse that happens just by crossing the
    // window you snapped, so only a window outside the layout ends it.
    function assistFocusLost() {
        const a = assist;
        if (!a || kwin.now() - a.openedAt < 700)
            return;
        const act = kwin.ws.activeWindow;
        if (!act || a.group.indexOf(act) !== -1 || allIn(a.tiles, a.desk).indexOf(act) !== -1)
            return;
        if (a.zone && inRect(kwin.ws.cursorPos, toRect(a.tiles[a.zone].absoluteGeometry)))
            return;
        endAssist(false);
    }

    // KWin snapped a window (edge drag, keyboard, or our own placement)
    function onTileChanged(w) {
        if (!alive(w))
            return;
        const info = quickInfo(w);
        const g = groupOf(w);
        // unsnapped, or snapped on another screen or desktop than its group: it leaves the group
        if (g && (!info || g.wins.some(function (x) { const i = quickInfo(x); return x !== w && i && i.root !== info.root; })))
            leaveGroup(w);
        if (!info || ownPlacement(w) || !eligible(w))
            return;
        if (assist && assist.group.indexOf(w) === -1)
            endAssist(false);
        kwin.later(function () {
            const now = quickInfo(w);
            if (!now || now.zone !== info.zone || w.move || w.resize || assist)
                return;
            startAssist(w, now, emptyZones(now.tiles, deskOf(w), now.zone), [w]);
        });
    }

    // ------------------------------------------------------------------
    // Snap Layouts
    // ------------------------------------------------------------------
    const CARD = 132, PAD = 16, GAP = 14, INSET = 5, ZGAP = 4, COLS = 3;   // PAD and GAP leave room for the layout numbers

    // The flyout's contents in its own coordinates: cards, and the zones inside each card.
    function layoutModel(layouts, screen) {
        const tall = screen.h > screen.w;
        const cw = tall ? Math.round(CARD * screen.w / screen.h) : CARD;
        const ch = tall ? CARD : Math.round(CARD * screen.h / screen.w);
        const rows = Math.ceil(layouts.length / COLS);
        const cards = layouts.map(function (zones, li) {
            const cx = PAD + (li % COLS) * (cw + GAP), cy = PAD + Math.floor(li / COLS) * (ch + GAP);
            const iw = cw - 2 * INSET, ih = ch - 2 * INSET;
            return {
                x: cx, y: cy, w: cw, h: ch, number: li + 1,
                zones: zones.map(function (z, zi) {
                    const r = REL[z];
                    const l = r[0] > 0 ? ZGAP / 2 : 0, rr = r[0] + r[2] < 1 ? ZGAP / 2 : 0;
                    const t = r[1] > 0 ? ZGAP / 2 : 0, b = r[1] + r[3] < 1 ? ZGAP / 2 : 0;
                    return { x: cx + INSET + r[0] * iw + l, y: cy + INSET + r[1] * ih + t,
                             w: r[2] * iw - l - rr, h: r[3] * ih - t - b, li: li, zi: zi, zone: z };
                })
            };
        });
        return { width: 2 * PAD + COLS * cw + (COLS - 1) * GAP, height: 2 * PAD + rows * ch + (rows - 1) * GAP, cards: cards };
    }

    function clampTo(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

    function showFlyout(w, drag) {
        const desk = deskOf(w);
        const area = toRect(kwin.area(kwin.MaximizeArea, w.output, desk));
        const screen = toRect(kwin.area(kwin.FullScreenArea, w.output, desk));
        const layouts = screen.h > screen.w ? LAYOUTS_TALL : LAYOUTS_WIDE;
        const model = layoutModel(layouts, screen);
        let x, y;
        if (drag) {
            x = area.x + (area.w - model.width) / 2;
            y = area.y + 8;
        } else {
            // under the window's maximize button, like Windows
            const g = toRect(w.frameGeometry);
            x = g.x + g.w - model.width - 8;
            y = g.y + 36;
        }
        x = Math.round(clampTo(x, area.x + 8, area.x + area.w - model.width - 8));
        y = Math.round(clampTo(y, area.y + 8, area.y + area.h - model.height - 8));
        flyout = { win: w, layouts: layouts, model: model, origin: { x: x, y: y }, drag: drag, hot: null,
                   area: area, openedAt: kwin.now() };
        kwin.snapUI.showLayouts(model, { x: x, y: y }, drag, screen);
    }

    function hideFlyout() {
        if (!flyout)
            return;
        flyout = null;
        kwin.snapUI.hideLayouts();
    }

    // where the flyout really landed, reported by the pop-up (hit tests use this)
    function flyoutPlaced(x, y) {
        if (flyout)
            flyout.origin = { x: x, y: y };
    }

    function flyoutRect() {
        return { x: flyout.origin.x, y: flyout.origin.y, w: flyout.model.width, h: flyout.model.height };
    }

    function zoneAt(p) {
        const o = flyout.origin;
        for (const c of flyout.model.cards)
            for (const z of c.zones)
                if (inRect(p, { x: o.x + z.x, y: o.y + z.y, w: z.w, h: z.h })) return z;
        return null;
    }

    // Super+Z
    function openLayouts(w) {
        if (flyout && !flyout.drag) {
            hideFlyout();
            return;
        }
        if (!eligible(w)) {
            if (alive(w) && deskOf(w) && env.desktopTiled(deskOf(w)))
                kwin.osd("Snap layouts", "Only on gaming desktops (tiling off)");
            return;
        }
        endAssist(false);
        showFlyout(w, false);
    }

    // A zone was chosen: snap the window there, then let Snap Assist fill the rest of the layout.
    function applyLayout(w, li, zi) {
        const layout = (flyout ? flyout.layouts : LAYOUTS_WIDE)[li];
        hideFlyout();
        if (!layout || !layout[zi] || !eligible(w))
            return;
        const zone = layout[zi];
        const rest = layout.filter(function (z) { return z !== zone; });
        endAssist(false);
        snapInto(w, zone, function (info) {
            if (!info)
                return;
            // zones of the layout first, then whatever else is still empty
            const queue = rest.concat(emptyZones(info.tiles, deskOf(w), zone).filter(function (z) {
                return rest.indexOf(z) === -1 && rest.every(function (r) {
                    return CELLS[r].every(function (c) { return CELLS[z].indexOf(c) === -1; });
                });
            }));
            startAssist(w, info, queue, [w]);
        });
    }

    function layoutPicked(li, zi) {
        if (flyout)
            applyLayout(flyout.win, li, zi);
    }

    function layoutsDismissed() {
        if (flyout && !flyout.drag)
            hideFlyout();
    }

    // ------------------------------------------------------------------
    // Dragging a window to the top of the screen shows the layouts; dropping on a zone snaps there.
    // KWin keeps the screen edges: the flyout sits a little below the top, so a drop on the very top
    // edge still maximizes as before.
    // ------------------------------------------------------------------
    let dragWin = null;

    function dragStarted(w) {
        dragWin = null;
        if (!opt("layouts_on_drag") || !w.move || !eligible(w))
            return;
        endAssist(false);
        dragWin = w;
    }

    function dragStepped(w) {
        if (w !== dragWin)
            return;
        const p = kwin.ws.cursorPos;
        const desk = deskOf(w);
        const out = kwin.screenAt(p) || w.output;
        if (flyout && flyout.drag) {
            const r = flyoutRect();
            const keep = { x: r.x - 60, y: flyout.area.y, w: r.w + 120, h: r.y - flyout.area.y + r.h + 60 };
            if (out !== flyout.screenOut || !inRect(p, keep)) {
                hideFlyout();
            } else {
                const z = zoneAt(p);
                const key = z ? z.li + ":" + z.zi : null;
                if (key !== flyout.hot) {
                    flyout.hot = key;
                    kwin.snapUI.highlightLayouts(z ? z.li : -1, z ? z.zi : -1);
                }
                return;
            }
        }
        // show when the cursor reaches the top band, around the middle of the screen
        const area = toRect(kwin.area(kwin.MaximizeArea, out, desk));
        const band = 24;
        if (p.y < area.y + band && p.x > area.x + area.w * 0.3 && p.x < area.x + area.w * 0.7) {
            if (w.output !== out)
                return;   // KWin moves the window to that screen during the drag; wait for it
            showFlyout(w, true);
            flyout.screenOut = out;
        }
    }

    // Returns true when a layout zone took the window.
    function dragFinished(w) {
        if (w !== dragWin)
            return false;
        dragWin = null;
        if (!flyout || !flyout.drag)
            return false;
        const z = zoneAt(kwin.ws.cursorPos);
        if (!z) {
            hideFlyout();
            return false;
        }
        applyLayout(w, z.li, z.zi);
        return true;
    }

    // ------------------------------------------------------------------
    function hook(w) {
        const sig = w.tileChanged || w.quickTileModeChanged;
        if (sig)
            sig.connect(function () { onTileChanged(w); });
        if (w.desktopsChanged)
            w.desktopsChanged.connect(function () { leaveGroup(w); });
    }

    function forget(w) {
        leaveGroup(w);
        delete placedAt[wid(w)];
        if (dragWin === w)
            dragWin = null;
        if (flyout && flyout.win === w)
            hideFlyout();
        if (assist) {
            const i = assist.cands.indexOf(w);
            const g = assist.group.indexOf(w);
            if (g !== -1) assist.group.splice(g, 1);
            if (assist.last === w) assist.last = null;
            if (i !== -1 && assist.zone) {
                // offer the same zone again without the closed window
                assist.queue.unshift(assist.zone);
                nextAssist();
            }
        }
    }

    // desktop or screens changed: put any pop-up away
    function cancel() {
        hideFlyout();
        endAssist(false);
    }

    return {
        hook: hook,
        forget: forget,
        cancel: cancel,
        onActivated: onActivated,
        openLayouts: openLayouts,
        layoutPicked: layoutPicked,
        layoutsDismissed: layoutsDismissed,
        flyoutPlaced: flyoutPlaced,
        assistPicked: assistPicked,
        assistDismissed: assistDismissed,
        assistFocusLost: assistFocusLost,
        dragStarted: dragStarted,
        dragStepped: dragStepped,
        dragFinished: dragFinished,
        // for tests
        _groups: groups, _emptyZones: emptyZones, _zonesOf: zonesOf, _layoutModel: layoutModel,
        _state: function () { return { assist: assist, flyout: flyout }; }
    };
}
