// Windows-style snapping on gaming desktops (script/contents/code/snap.js), against the mock KWin.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./harness');
const plain = x => JSON.parse(JSON.stringify(x));   // values made inside the script's sandbox

// a desktop with tiling off, three windows on it
function gaming(names = ['A', 'B', 'C']) {
  const e = makeEnv({ quiet: true });
  e.cfg.general.tiling_default = 'none';
  e.core.reload();
  const ws = names.map(n => e.win(n));
  e.snap = e.core.snap;
  e.kwin.ui.length = 0;
  e.tick = ms => { e.kwin.clock += ms; };
  e.zone = w => { const t = w.tile; return t ? Object.keys(t.parent.zones).find(z => t.parent.zones[z] === t) : null; };
  e.last = key => { const u = [...e.kwin.ui].reverse().find(u => key in u); return u && plain(u); };
  // KWin snaps a window, as an edge drag or Meta+arrow would
  e.kwinSnap = (w, zone) => { e.tick(5000); e.kwin.quickTile(w, zone); e.flush(); };
  return [e, ...ws];
}

test('snapping a window left offers the other windows for the right half', () => {
  const [e, A, B, C] = gaming();
  e.kwinSnap(A, 'L');
  const ui = e.last('assist');
  assert.ok(ui, 'Snap Assist opened');
  assert.deepEqual(ui.assist, { x: 960, y: 0, w: 960, h: 1040 });
  assert.deepEqual(ui.items, ['C', 'B'], 'most recently used first, without the snapped window');
});

test('picking a window fills the space and makes a snap group that comes to the front together', () => {
  const [e, A, B, C] = gaming();
  e.kwinSnap(A, 'L');
  e.snap.assistPicked(1);          // B
  e.flush();
  assert.equal(e.zone(B), 'R');
  assert.ok(e.last('hideAssist'), 'Snap Assist closed once the screen is full');
  assert.equal(e.snap._groups.length, 1);
  assert.deepEqual(plain(e.snap._groups[0].wins.map(w => w.name)), ['A', 'B']);
  e.kwin.raised.length = 0;
  e.ws.activeWindow = C;
  e.ws.activeWindow = A;
  assert.deepEqual(e.kwin.raised, ['B', 'A'], 'activating A brings B up too, A on top');
});

test('a corner snap offers the empty half first, then the empty quarter', () => {
  const [e, A, B, C] = gaming(['A', 'B', 'C', 'D']);
  e.kwinSnap(A, 'TL');
  assert.deepEqual(e.last('assist').assist, { x: 960, y: 0, w: 960, h: 1040 });
  e.snap.assistPicked(0);
  e.flush();
  assert.equal(e.zone(e.ws.windows.find(w => w.name === 'D')), 'R');
  assert.deepEqual(e.last('assist').assist, { x: 0, y: 520, w: 960, h: 520 }, 'then the bottom-left quarter');
  assert.equal(e.last('assist').items.length, 2);
});

test('Esc leaves things as they are and makes no group of one', () => {
  const [e, A] = gaming();
  e.kwinSnap(A, 'L');
  e.snap.assistDismissed();
  assert.ok(e.last('hideAssist'));
  assert.equal(e.snap._groups.length, 0);
});

test('Snap Assist stays up while focus moves within the layout, closes when another window takes it', () => {
  const [e, A, B, C] = gaming();
  e.kwinSnap(A, 'L');
  e.tick(1000);
  e.ws.activeWindow = A;            // focus follows the mouse across the snapped window
  e.snap.assistFocusLost();
  assert.ok(e.snap._state().assist, 'still open');
  e.ws.cursorPos = { x: 300, y: 300 };
  e.ws.activeWindow = B;            // a window outside the layout
  e.snap.assistFocusLost();
  assert.equal(e.snap._state().assist, null);
});

test('closing an offered window refreshes Snap Assist without it', () => {
  const [e, A, B, C] = gaming();
  e.kwinSnap(A, 'L');
  e.close(C);
  assert.deepEqual(e.last('assist').items, ['B']);
});

test('dragging a snapped window out of its tile takes it out of the group', () => {
  const [e, A, B] = gaming();
  e.kwinSnap(A, 'L');
  e.snap.assistPicked(e.last('assist').items.indexOf('B'));
  e.flush();
  assert.equal(e.snap._groups.length, 1);
  e.unsnap(B);
  assert.equal(e.snap._groups.length, 0);
});

test('snapping next to a window that is already snapped makes a group without Snap Assist', () => {
  const [e, A, B] = gaming();
  e.kwinSnap(A, 'L');
  e.snap.assistDismissed();
  e.kwinSnap(B, 'R');
  assert.equal(e.snap._state().assist, null);
  assert.deepEqual(plain(e.snap._groups[0].wins.map(w => w.name).sort()), ['A', 'B']);
});

test('tiled desktops are left to the Hyprland layouts', () => {
  const e = makeEnv({ quiet: true });
  const A = e.win('A');
  e.win('B');
  e.kwin.ui.length = 0;
  e.kwin.quickTile(A, 'L');
  e.flush();
  assert.equal(e.kwin.ui.filter(u => u.assist).length, 0);
  e.ws.activeWindow = A;
  e.core.dispatch('snaplayouts');
  assert.equal(e.kwin.ui.filter(u => u.layouts).length, 0);
  assert.equal(e.kwin.lastOsd, 'Snap layouts');
});

test('Super+Z: pick a zone of a layout, then Snap Assist fills the rest of that layout', () => {
  const [e, A, B, C] = gaming();
  e.ws.activeWindow = A;
  e.core.dispatch('snaplayouts');
  const ui = e.last('layouts');
  assert.equal(ui.drag, false);
  assert.equal(ui.layouts.cards.length, 6);
  e.snap.layoutPicked(1, 0);       // layout 2 = left half + two right quarters; zone 1 = left
  e.flush();
  assert.equal(e.zone(A), 'L');
  assert.deepEqual(e.last('assist').assist, { x: 960, y: 0, w: 960, h: 520 }, 'top-right quarter next');
  e.snap.assistPicked(0);
  e.flush();
  assert.deepEqual(e.last('assist').assist, { x: 960, y: 520, w: 960, h: 520 }, 'then bottom-right');
  e.snap.assistPicked(0);
  e.flush();
  assert.deepEqual(['A', 'B', 'C'].map(n => e.zone(e.ws.windows.find(w => w.name === n))).sort(), ['BR', 'L', 'TR']);
  assert.equal(e.snap._groups[0].wins.length, 3);
});

test('Super+Z twice closes the layouts', () => {
  const [e, A] = gaming();
  e.ws.activeWindow = A;
  e.core.dispatch('snaplayouts');
  e.core.dispatch('snaplayouts');
  assert.ok(e.last('hideLayouts'));
  assert.equal(e.snap._state().flyout, null);
});

test('dragging a window to the top middle shows the layouts; dropping on a zone snaps it there', () => {
  const [e, A, B] = gaming();
  A.move = true;
  A.interactiveMoveResizeStarted.emit();
  e.ws.cursorPos = { x: 960, y: 500 };
  A.interactiveMoveResizeStepped.emit();
  assert.equal(e.kwin.ui.filter(u => u.layouts).length, 0, 'not shown in the middle of the screen');
  e.ws.cursorPos = { x: 960, y: 10 };
  A.interactiveMoveResizeStepped.emit();
  const ui = e.last('layouts');
  assert.equal(ui.drag, true);
  // move onto layout 4 (quarters), zone 4 (bottom right)
  const z = ui.layouts.cards[3].zones[3];
  e.ws.cursorPos = { x: ui.origin.x + z.x + z.w / 2, y: ui.origin.y + z.y + z.h / 2 };
  A.interactiveMoveResizeStepped.emit();
  assert.deepEqual(e.last('hot').hot, [3, 3]);
  A.move = false;
  A.interactiveMoveResizeFinished.emit();
  e.flush();
  assert.equal(e.zone(A), 'BR');
  assert.ok(e.last('assist'), 'Snap Assist offers B for the rest of the quarters layout');
});

test('dragging away from the layouts hides them, and a drop elsewhere does nothing', () => {
  const [e, A] = gaming();
  A.move = true;
  A.interactiveMoveResizeStarted.emit();
  e.ws.cursorPos = { x: 960, y: 10 };
  A.interactiveMoveResizeStepped.emit();
  e.ws.cursorPos = { x: 200, y: 800 };
  A.interactiveMoveResizeStepped.emit();
  assert.ok(e.last('hideLayouts'));
  A.move = false;
  A.interactiveMoveResizeFinished.emit();
  e.flush();
  assert.equal(A.tile, null);
});

test('settings turn each part off', () => {
  const [e, A, B] = gaming();
  e.cfg.snap.assist = false;
  e.kwinSnap(A, 'L');
  assert.equal(e.kwin.ui.filter(u => u.assist).length, 0);
  e.cfg.snap.layouts_on_drag = false;
  A.move = true;
  A.interactiveMoveResizeStarted.emit();
  e.ws.cursorPos = { x: 960, y: 10 };
  A.interactiveMoveResizeStepped.emit();
  assert.equal(e.kwin.ui.filter(u => u.layouts).length, 0);
  e.cfg.snap.groups = false;
  e.kwinSnap(B, 'R');
  assert.equal(e.snap._groups.length, 0);
});

test('layout cards: zones sit inside their card and never overlap', () => {
  const [e] = gaming();
  for (const screen of [{ w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { w: 3440, h: 1440 }]) {
    const m = e.snap._layoutModel([['L', 'R'], ['L', 'TR', 'BR'], ['TL', 'TR', 'BL', 'BR'], ['T', 'B']], screen);
    for (const c of m.cards) {
      assert.ok(c.x + c.w <= m.width && c.y + c.h <= m.height);
      for (const z of c.zones) {
        assert.ok(z.x >= c.x && z.y >= c.y && z.x + z.w <= c.x + c.w + 0.01 && z.y + z.h <= c.y + c.h + 0.01, 'zone leaves its card');
        for (const o of c.zones) if (o !== z) {
          const ox = Math.min(z.x + z.w, o.x + o.w) - Math.max(z.x, o.x), oy = Math.min(z.y + z.h, o.y + o.h) - Math.max(z.y, o.y);
          assert.ok(ox <= 0 || oy <= 0, 'zones overlap');
        }
      }
    }
  }
});
