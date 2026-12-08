import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDesktopWindowAction,
  buildCompositorFailoverChain,
  buildWaylandSessionDesktopEntry,
  buildWlrRandrArgs,
  buildX11SessionDesktopEntry,
  isValidBluetoothMac,
  isValidDisplayOutputName,
  isValidResolutionString,
  normalizeCompositorChoice,
  normalizeDesktopPowerAction,
  normalizePowerProfile,
  normalizeShellBackendChoice,
  powerActionRequiresConfirmation,
  pushDesktopNotification,
  resolveActiveCompositor,
  sanitizeWifiSsid,
  shouldFailoverSessionProcess,
  verifyLockPin,
  type DesktopWindowItem,
} from './desktopLogic';

test('resolveActiveCompositor prefers labwc in Wayland auto mode and falls back cleanly', () => {
  assert.deepEqual(resolveActiveCompositor('auto', ['openbox', 'gamescope', 'labwc'], 'wayland'), {
    compositor: 'labwc',
    protocol: 'wayland',
  });
  assert.deepEqual(resolveActiveCompositor('gamescope', ['gamescope', 'labwc'], 'wayland'), {
    compositor: 'gamescope',
    protocol: 'wayland',
  });
  assert.deepEqual(resolveActiveCompositor('auto', ['openbox'], 'x11'), {
    compositor: 'openbox',
    protocol: 'x11',
  });
  assert.deepEqual(resolveActiveCompositor('auto', [], 'wayland'), {
    compositor: null,
    protocol: 'wayland',
  });
});

test('Wayland and X11 session desktop entries include valid FreeDesktop fields', () => {
  const wayland = buildWaylandSessionDesktopEntry('/usr/local/bin/couch-de-session');
  assert.match(wayland, /^\[Desktop Entry\]/m);
  assert.match(wayland, /Name=Couch DE \(Wayland\)/);
  assert.match(wayland, /Exec=\/usr\/local\/bin\/couch-de-session --wayland/);
  assert.match(wayland, /DesktopNames=CouchDE;wlroots/);

  const x11 = buildX11SessionDesktopEntry('/usr/local/bin/couch-de-session');
  assert.match(x11, /Name=Couch DE \(X11 Fallback\)/);
  assert.match(x11, /Exec=\/usr\/local\/bin\/couch-de-session --x11/);
});

test('buildWlrRandrArgs validates output/resolution strictly and rejects injection attempts', () => {
  assert.deepEqual(
    buildWlrRandrArgs({
      output: 'HDMI-A-1',
      resolution: '3840x2160',
      refreshHz: 120,
      scale: 1.5,
      vrr: true,
    }),
    ['--output', 'HDMI-A-1', '--mode', '3840x2160@120Hz', '--scale', '1.50', '--adaptive-sync', 'enabled'],
  );

  assert.equal(
    buildWlrRandrArgs({
      output: 'HDMI-A-1; rm -rf /',
      resolution: '1920x1080',
      refreshHz: 60,
      scale: 1,
      vrr: false,
    }),
    null,
  );
  assert.equal(isValidDisplayOutputName('DP-2'), true);
  assert.equal(isValidDisplayOutputName('DP-2 && whoami'), false);
  assert.equal(isValidResolutionString('2560x1440'), true);
  assert.equal(isValidResolutionString('99999x10'), false);
});

test('Bluetooth MAC and Wi-Fi SSID validation guard shell parameters', () => {
  assert.equal(isValidBluetoothMac('AA:BB:CC:DD:EE:FF'), true);
  assert.equal(isValidBluetoothMac('AA:BB:CC:DD:EE:GG'), false);
  assert.equal(isValidBluetoothMac('AA:BB;id'), false);
  assert.equal(sanitizeWifiSsid('  LivingRoom_5G\r\n '), 'LivingRoom_5G');
});

test('Desktop power actions normalize and require confirmation for destructive actions', () => {
  assert.equal(normalizeDesktopPowerAction('lock_screen'), 'lock');
  assert.equal(normalizeDesktopPowerAction('sleep'), 'suspend');
  assert.equal(normalizeDesktopPowerAction('log_out'), 'logout');
  assert.equal(normalizeDesktopPowerAction('switch_desktop'), 'switch_session');
  assert.equal(normalizeDesktopPowerAction('restart_launcher'), 'restart_shell');
  assert.equal(normalizeDesktopPowerAction('unknown'), null);

  assert.equal(powerActionRequiresConfirmation('lock'), false);
  assert.equal(powerActionRequiresConfirmation('suspend'), false);
  assert.equal(powerActionRequiresConfirmation('restart_shell'), false);
  assert.equal(powerActionRequiresConfirmation('logout'), true);
  assert.equal(powerActionRequiresConfirmation('switch_session'), true);
  assert.equal(powerActionRequiresConfirmation('reboot'), true);
  assert.equal(powerActionRequiresConfirmation('shutdown'), true);
});

test('pushDesktopNotification suppresses normal toasts under DND but allows critical', () => {
  const r1 = pushDesktopNotification([], { app: 'Steam', title: 'Download Finished', body: 'Hades is ready', urgency: 'normal' }, true);
  assert.equal(r1.list.length, 1);
  assert.equal(r1.shouldPopToast, false);

  const r2 = pushDesktopNotification(r1.list, { app: 'Power', title: 'Low Battery', body: '5% remaining', urgency: 'critical' }, true);
  assert.equal(r2.list.length, 2);
  assert.equal(r2.shouldPopToast, true);
  assert.equal(r2.list[0].title, 'Low Battery');
});

test('applyDesktopWindowAction focuses, tiles, minimizes, and closes windows cleanly', () => {
  const initial: DesktopWindowItem[] = [
    { id: 'w1', title: 'Steam', appId: 'steam', pid: 101, workspace: 1, focused: true, minimized: false, tile: 'none' },
    { id: 'w2', title: 'Firefox', appId: 'firefox', pid: 202, workspace: 1, focused: false, minimized: false, tile: 'none' },
  ];
  const tiled = applyDesktopWindowAction(initial, 'w2', 'tile_left');
  assert.equal(tiled[0].focused, false);
  assert.equal(tiled[1].focused, true);
  assert.equal(tiled[1].tile, 'left');

  const minimized = applyDesktopWindowAction(tiled, 'w2', 'minimize');
  assert.equal(minimized[1].minimized, true);
  assert.equal(minimized[1].focused, false);

  const closed = applyDesktopWindowAction(minimized, 'w1', 'close');
  assert.equal(closed.length, 1);
  assert.equal(closed[0].id, 'w2');
});

test('normalizers and lock PIN verification handle defaults and edge cases', () => {
  assert.equal(normalizeCompositorChoice('GAMESCOPE'), 'gamescope');
  assert.equal(normalizeCompositorChoice('invalid'), 'auto');
  assert.equal(normalizeShellBackendChoice('webkitgtk'), 'webkitgtk');
  assert.equal(normalizeShellBackendChoice('nope'), 'auto');
  assert.equal(normalizePowerProfile('performance'), 'performance');
  assert.equal(normalizePowerProfile('turbo'), 'balanced');

  assert.equal(verifyLockPin('', ''), true);
  assert.equal(verifyLockPin('2468', '2468'), true);
  assert.equal(verifyLockPin('2468', '1111'), false);
});

test('Wayland/X11 failover chain and fast-crash recovery prevent SDDM bounce-back loops', () => {
  assert.deepEqual(
    buildCompositorFailoverChain('auto', ['gamescope', 'kwin_wayland', 'labwc'], 'wayland'),
    ['kwin_wayland', 'labwc', 'gamescope'],
  );
  assert.deepEqual(
    buildCompositorFailoverChain('labwc', ['labwc', 'kwin_wayland'], 'wayland'),
    ['labwc', 'kwin_wayland'],
  );
  assert.deepEqual(buildCompositorFailoverChain('auto', [], 'x11'), ['direct-x11']);

  assert.equal(shouldFailoverSessionProcess(42, 0.2), true);
  assert.equal(shouldFailoverSessionProcess(139, 1.5), true);
  assert.equal(shouldFailoverSessionProcess(0, 0.2, 6, true), true);
  assert.equal(shouldFailoverSessionProcess(0, 12.0, 6, true), false);
  assert.equal(shouldFailoverSessionProcess(1, 30.0, 6, true), false);
});
