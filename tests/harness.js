const fs = require('fs'), vm = require('vm'), path = require('path');
const CODE = path.join(__dirname, '..', 'script', 'contents', 'code') + path.sep;
function load(file, name) {
  const ctx = vm.createContext({ console, Math, Number, String, Object, Array, isNaN, parseFloat, Infinity });
  vm.runInContext(fs.readFileSync(CODE + file, 'utf8'), ctx, { filename: file });
  return ctx[name];
}
function sig() { const l = []; return { connect: f => l.push(f), emit: (...a) => l.forEach(f => f(...a)) }; }
let nid = 0;
function makeEnv(opts = {}) {
  const desk1 = { id: 'd1' }, desk2 = { id: 'd2' };
  const outs = opts.outputs || [{ name: 'DP-1', geo: { x: 0, y: 0, width: 1920, height: 1080 } }];
  const PANEL = opts.panel === undefined ? 40 : opts.panel;
  const ws = { cursorPos: { x: 1700, y: 800 }, currentDesktop: desk1, _active: null,
    get activeWindow() { return this._active; }, set activeWindow(w) { this._active = w; core && core.onActivated(w); },
    sendClientToScreen(w, o) { w.output = o; w.outputChanged.emit(); }, windows: [] };
  const kwin = { ws, MaximizeArea: 2, FullScreenArea: 1,
    area(opt, out) { const g = out.geo; return opt === 2 ? { x: g.x, y: g.y, width: g.width, height: g.height - PANEL } : { ...g }; },
    setGeometry(w, x, y, ww, hh) { w.frameGeometry = { x, y, width: ww, height: hh }; },
    screenAt(p) { return outs.find(o => p.x >= o.geo.x && p.x < o.geo.x + o.geo.width && p.y >= o.geo.y && p.y < o.geo.y + o.geo.height) || null; },
    raise(w) { kwin.raised.push(w.name); }, raised: [], toggleMaximize() {}, desktopNumber(d) { return [desk1, desk2].indexOf(d) + 1; }, osd(t) { kwin.lastOsd = t; }, log: m => { if (!opts.quiet) console.log(m); },
    // snapping: a fake of KWin's quick tiles (one quick root per screen and desktop)
    clock: 0, now() { return kwin.clock; }, laterQueue: [], later(f) { kwin.laterQueue.push(f); },
    manageTile(tile, w) { return tile.manage(w); },
    // Super+T choices: a fake of ~/.config/hyprkwin/desktops.conf; pass opts.saved to start "after a reboot"
    saved: opts.saved === undefined ? null : JSON.stringify(opts.saved),
    loadTilingOverrides() { return kwin.saved ? JSON.parse(kwin.saved) : null; },
    saveTilingOverrides(d) { kwin.saved = JSON.stringify(d); },
    quickTile(w, zone) { ws.activeWindow = w; quickRoot(w.output, w.desktops[0]).zones[zone].manage(w); },
    ui: [], snapUI: {
      showAssist(zone, items, screen) { kwin.ui.push({ assist: zone, items: items.map(i => i.win.name) }); },
      hideAssist() { kwin.ui.push({ hideAssist: true }); },
      showLayouts(model, origin, drag) { kwin.ui.push({ layouts: model, origin, drag }); },
      highlightLayouts(li, zi) { kwin.ui.push({ hot: [li, zi] }); },
      hideLayouts() { kwin.ui.push({ hideLayouts: true }); } } };
  // run deferred snap steps, as KWin's event loop would
  function flush() { for (let n = 0; n < 50 && kwin.laterQueue.length; n++) kwin.laterQueue.shift()(); }
  const roots = {};
  const REL = { L: [0, 0, .5, 1], R: [.5, 0, .5, 1], T: [0, 0, 1, .5], B: [0, .5, 1, .5],
                TL: [0, 0, .5, .5], TR: [.5, 0, .5, .5], BL: [0, .5, .5, .5], BR: [.5, .5, .5, .5] };
  function quickRoot(out, desk) {
    const key = out.name + '|' + desk.id;
    if (roots[key]) return roots[key];
    const root = { parent: null, tiles: [], zones: {} };
    const a = kwin.area(2, out);
    for (const z of Object.keys(REL)) {
      const [x, y, w, h] = REL[z];
      const t = { parent: root, windows: [], relativeGeometry: { x, y, width: w, height: h },
        absoluteGeometry: { x: a.x + x * a.width, y: a.y + y * a.height, width: w * a.width, height: h * a.height },
        manage(win) {
          if (!win.resizeable) return false;
          for (const r of Object.values(roots)) for (const o of r.tiles) { const i = o.windows.indexOf(win); if (i !== -1) o.windows.splice(i, 1); }
          t.windows.push(win);
          win.tile = t;
          const g = t.absoluteGeometry;
          win.frameGeometry = { x: g.x, y: g.y, width: g.width, height: g.height };
          win.tileChanged.emit();
          return true;
        } };
      root.tiles.push(t);
      root.zones[z] = t;
    }
    return (roots[key] = root);
  }
  // KWin unsnaps a window (dragged out of its tile)
  function unsnap(w) {
    for (const r of Object.values(roots)) for (const o of r.tiles) { const i = o.windows.indexOf(w); if (i !== -1) o.windows.splice(i, 1); }
    w.tile = null;
    w.tileChanged.emit();
  }
  const creators = { dwindle: load('dwindle.js', 'create'), master: load('master.js', 'create'),
                     scrolling: load('scrolling.js', 'create'), monocle: load('monocle.js', 'create'),
                     snap: load('snap.js', 'createSnap') };
  const createCore = load('core.js', 'createCore');
  const cfg = JSON.parse(JSON.stringify(opts.cfg || defaultCfg()));
  var core = createCore(kwin, creators, cfg);
  function win(name, extra = {}) {
    const w = Object.assign({ name, internalId: 'id' + (nid++), output: outs[0], desktops: [desk1], onAllDesktops: false,
      normalWindow: true, transient: false, specialWindow: false, popupWindow: false, moveable: true, resizeable: true,
      minimized: false, fullScreen: false, resourceClass: name.toLowerCase(), frameGeometry: { x: 100, y: 100, width: 800, height: 600 },
      maxSize: { width: 32767, height: 32767 }, noBorder: false, keepAbove: false, opacity: 1, demandsAttention: false,
      caption: name, tile: null, move: false, resize: false, closeWindow() {} }, extra);
    for (const s of ['minimizedChanged', 'desktopsChanged', 'outputChanged', 'fullScreenChanged', 'interactiveMoveResizeStarted',
                     'interactiveMoveResizeStepped', 'interactiveMoveResizeFinished', 'tileChanged'])
      w[s] = sig();
    ws.windows.push(w);
    core.hook(w);
    ws.activeWindow = w;
    return w;
  }
  function close(w) { ws.windows.splice(ws.windows.indexOf(w), 1); unsnapQuiet(w); core.forget(w); w.deleted = true; }
  function unsnapQuiet(w) { for (const r of Object.values(roots)) for (const o of r.tiles) { const i = o.windows.indexOf(w); if (i !== -1) o.windows.splice(i, 1); } }
  function g(w) { const f = w.frameGeometry; return `${f.x},${f.y} ${f.width}x${f.height}`; }
  return { core, kwin, ws, win, close, g, cfg, desk1, desk2, outs, flush, quickRoot, unsnap };
}
function defaultCfg() {
  return {
    general: { layout: 'dwindle', gaps_in: 5, gaps_out: 20, smart_gaps: false, hide_titlebars: false, float_above: true,
      focus_preferred_method: 0, monitor_fallback: true, no_focus_fallback: false, float_classes: [], ignore_classes: [],
      active_opacity: 1, inactive_opacity: 1, fullscreen_opacity: 1, special_scale_factor: 0.9, resize_step: 40, tiling_default: 'all', tiled_desktops: [1,3,4,5,6,7,8,9,10] },
    snap: { assist: true, layouts_on_drag: true, groups: true },
    dwindle: { force_split: 0, preserve_split: false, smart_split: false, smart_resizing: true, permanent_direction_override: false,
      split_width_multiplier: 1, use_active_for_splits: true, default_split_ratio: 1, split_bias: false, precise_mouse_move: false },
    master: { allow_small_split: false, mfact: 0.55, new_status: 'slave', new_on_top: false, new_on_active: 'none', orientation: 'left',
      slave_count_for_center_master: 2, center_master_fallback: 'left', center_ignores_reserved: false, smart_resizing: true,
      drop_at_cursor: true, always_keep_position: false, focus_master_on_close: false },
    scrolling: { column_width: 0.5, fullscreen_on_one_column: true, focus_fit_method: 0, follow_focus: true, follow_min_visible: 0.4,
      explicit_column_widths: '0.333, 0.5, 0.667, 1.0', direction: 'right', wrap_focus: true, wrap_swapcol: true, hide_offscreen: true }
  };
}
module.exports = { makeEnv, defaultCfg };
