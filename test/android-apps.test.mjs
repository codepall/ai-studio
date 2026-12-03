import test from 'node:test';
import assert from 'node:assert/strict';
import {
  forceStopAndroidApp,
  getAndroidAppStatus,
  getRunningUserApps,
  isAllowedUserPackage,
  isLocalDeviceControlRequest,
  isLoopbackAddress,
  parseAdbDevices,
  parseInstalledUserPackages,
  parseProcessNames
} from '../android-apps.mjs';

test('ADB device parsing counts only authenticated device transports', () => {
  assert.deepEqual(parseAdbDevices('List of devices attached\nphone._adb-tls-connect._tcp device product:sm\nold offline\nnew unauthorized\n'), [
    { serial: 'phone._adb-tls-connect._tcp', state: 'device' },
    { serial: 'old', state: 'offline' },
    { serial: 'new', state: 'unauthorized' }
  ]);
});

test('installed package and process parsers expose only running third-party apps', () => {
  const installed = parseInstalledUserPackages('package:com.example.chat\npackage:com.example.maps\npackage:com.termux\n');
  const processes = parseProcessNames('NAME\ncom.example.chat\ncom.example.chat:sync\ncom.android.systemui\n');
  assert.deepEqual(installed, ['com.example.chat', 'com.example.maps', 'com.termux']);
  assert.deepEqual(processes, ['com.android.systemui', 'com.example.chat', 'com.example.chat:sync']);
  assert.deepEqual(getRunningUserApps(installed, processes), ['com.example.chat']);
});

test('device-control package validation blocks system namespaces and shell syntax', () => {
  assert.equal(isAllowedUserPackage('com.example.chat', ['com.example.chat']), true);
  assert.equal(isAllowedUserPackage('com.android.settings', ['com.android.settings']), false);
  assert.equal(isAllowedUserPackage('com.termux', ['com.termux']), false);
  assert.equal(isAllowedUserPackage('com.example.chat; reboot', ['com.example.chat; reboot']), false);
  assert.equal(isAllowedUserPackage('com.example.missing', ['com.example.chat']), false);
});

test('force-stop list excludes family, school, and security supervision apps', () => {
  for (const packageName of [
    'com.google.android.apps.kids.familylink',
    'com.example.parentalcontrol',
    'com.example.schoolmanagement',
    'com.example.devicepolicy',
    'com.example.antivirus'
  ]) {
    assert.equal(isAllowedUserPackage(packageName, [packageName]), false, packageName);
  }
  assert.equal(isAllowedUserPackage('com.example.musicplayer', ['com.example.musicplayer']), true);
});

test('local-control check recognizes loopback but not LAN peers', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackAddress('192.168.1.20'), false);
  assert.equal(isLocalDeviceControlRequest('127.0.0.1', 'http://127.0.0.1:3030', 3030, true), true);
  assert.equal(isLocalDeviceControlRequest('::1', 'http://[::1]:3030', 3030, true), true);
  assert.equal(isLocalDeviceControlRequest('127.0.0.1', 'http://example.com:3030', 3030, true), false);
  assert.equal(isLocalDeviceControlRequest('192.168.1.20', 'http://127.0.0.1:3030', 3030, true), false);
  assert.equal(isLocalDeviceControlRequest('127.0.0.1', '', 3030, true), false);
});

test('Android status explains when Wireless Debugging is not paired', async () => {
  const status = await getAndroidAppStatus(async args => {
    assert.deepEqual(args, ['devices', '-l']);
    return { stdout: 'List of devices attached\n' };
  });
  assert.equal(status.adbAvailable, true);
  assert.equal(status.connected, false);
  assert.equal(status.reason, 'not_paired');
  assert.deepEqual(status.apps, []);
});

test('force-stop only targets a currently running user app and verifies it stopped', async () => {
  let psCall = 0;
  const calls = [];
  const runCommand = async args => {
    calls.push(args);
    if (args[0] === 'devices') return { stdout: 'List of devices attached\n127.0.0.1:38421 device\n' };
    if (args.includes('list') && args.includes('packages')) return { stdout: 'package:com.example.chat\n' };
    if (args.includes('ps')) {
      psCall++;
      return { stdout: psCall === 1 ? 'NAME\ncom.example.chat\n' : 'NAME\n' };
    }
    if (args.includes('force-stop')) return { stdout: '' };
    throw new Error(`Unexpected ADB args: ${args.join(' ')}`);
  };
  const result = await forceStopAndroidApp('com.example.chat', runCommand);
  assert.equal(result.stopped, true);
  assert.ok(calls.some(args => args.includes('force-stop') && args.at(-1) === 'com.example.chat'));
  assert.ok(calls.every(args => !args.some(value => String(value).includes(';'))));
});

test('force-stop refuses packages outside the live user-app list', async () => {
  const calls = [];
  const runCommand = async args => {
    calls.push(args);
    if (args[0] === 'devices') return { stdout: 'List of devices attached\n127.0.0.1:38421 device\n' };
    if (args.includes('list') && args.includes('packages')) return { stdout: 'package:com.example.chat\n' };
    if (args.includes('ps')) return { stdout: 'NAME\ncom.example.chat\n' };
    throw new Error('No force-stop command should be issued');
  };
  await assert.rejects(forceStopAndroidApp('com.android.settings', runCommand), /Pilih aplikasi pengguna/);
  assert.equal(calls.some(args => args.includes('force-stop')), false);
});

