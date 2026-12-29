// Super+T (gaming mode on/off for a desktop) is remembered across reboots.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./harness');

const saved = e => JSON.parse(e.kwin.saved);

function reboot(e, extra = {}) {
  return makeEnv(Object.assign({ quiet: true, cfg: e.cfg, saved: saved(e) }, extra));
}

test('Super+T on a tiled desktop is still in gaming mode after a reboot', () => {
  const e = makeEnv({ quiet: true });
  e.cfg.general.tiling_default = 'list';
  e.core.reload();
  e.core.dispatch('toggle-tiling');                // desktop 1: tiling off
  assert.deepEqual(saved(e).desktops, { d1: false });
  const after = reboot(e);
  const A = after.win('A');
  assert.equal(after.core._states[A.internalId].space, null, 'not tiled after the reboot');
});

test('Super+T on the gaming desktop turns tiling on there, and that is remembered too', () => {
  const e = makeEnv({ quiet: true });
  e.cfg.general.tiling_default = 'list';
  e.core.reload();
  e.ws.currentDesktop = e.desk2;
  e.core.dispatch('toggle-tiling');
  assert.deepEqual(saved(e).desktops, { d2: true });
  const after = reboot(e);
  after.ws.currentDesktop = after.desk2;
  const A = after.win('A', { desktops: [after.desk2] });
  assert.ok(after.core._states[A.internalId].space, 'tiled on desktop 2 after the reboot');
});

test('pressing Super+T again goes back to the setting and saves nothing', () => {
  const e = makeEnv({ quiet: true });
  e.core.dispatch('toggle-tiling');
  e.core.dispatch('toggle-tiling');
  assert.deepEqual(saved(e).desktops, {});
});

test('choosing a gaming desktop drops the saved Super+T choices', () => {
  const e = makeEnv({ quiet: true });
  e.cfg.general.tiling_default = 'list';
  e.core.reload();
  e.core.dispatch('toggle-tiling');
  // `hyprkwin gaming-desktop none`, while running: every desktop tiles
  e.cfg.general.tiling_default = 'all';
  e.core.reload();
  assert.deepEqual(saved(e).desktops, {});
  const A = e.win('A');
  assert.ok(e.core._states[A.internalId].space);
});

test('a setting changed while logged out also wins over the saved choices', () => {
  const e = makeEnv({ quiet: true });
  e.cfg.general.tiling_default = 'list';
  e.core.reload();
  e.core.dispatch('toggle-tiling');
  const cfg = JSON.parse(JSON.stringify(e.cfg));
  cfg.general.tiled_desktops = [1, 2, 4];         // gaming desktop is now 3
  const after = makeEnv({ quiet: true, cfg, saved: saved(e) });
  const A = after.win('A');
  assert.ok(after.core._states[A.internalId].space, 'desktop 1 tiles again');
  assert.deepEqual(saved(after).desktops, {});
});

test('an unreadable state file is ignored', () => {
  const e = makeEnv({ quiet: true, saved: { nonsense: 1 } });
  const A = e.win('A');
  assert.ok(e.core._states[A.internalId].space);
});
