import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PACKAGE_NAME = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+$/;
const BLOCKED_PREFIXES = [
  'com.android.',
  'com.google.android.',
  'com.samsung.',
  'com.sec.',
  'com.termux'
];
const PROTECTED_APP_HINTS = [
  'parent', 'familylink', 'familytime', 'kids', 'child', 'qustodio', 'bark',
  'netnanny', 'mobicip', 'ourpact', 'screentime', 'devicepolicy', 'intune',
  'mdm', 'school', 'guardian', 'supervision', 'antivirus', 'security', 'knoxmanage'
];

async function runAdb(args) {
  return execFileAsync('adb', args, { timeout: 15000, maxBuffer: 1024 * 1024 });
}

export function parseAdbDevices(output = '') {
  return String(output).split(/\r?\n/).flatMap(line => {
    const trimmed = line.trim();
    if (!trimmed || /^List of devices attached$/i.test(trimmed)) return [];
    const match = trimmed.match(/^(\S+)\s+(\S+)/);
    return match ? [{ serial: match[1], state: match[2] }] : [];
  });
}

export function parseInstalledUserPackages(output = '') {
  const packages = new Set();
  for (const line of String(output).split(/\r?\n/)) {
    const match = line.trim().match(/^package:([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+)$/);
    if (match) packages.add(match[1]);
  }
  return [...packages].sort();
}

export function parseProcessNames(output = '') {
  const names = new Set();
  const lines = String(output).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const [index, line] of lines.entries()) {
    if (index === 0 && /\b(NAME|PID|USER|UID)\b/i.test(line)) continue;
    const name = line.split(/\s+/).at(-1);
    if (name && /^[A-Za-z0-9_.:-]+$/.test(name)) names.add(name);
  }
  return [...names].sort();
}

export function isAllowedUserPackage(packageName, installedPackages = []) {
  if (typeof packageName !== 'string' || !PACKAGE_NAME.test(packageName)) return false;
  const normalized = packageName.toLowerCase();
  if (BLOCKED_PREFIXES.some(prefix => normalized.startsWith(prefix)) || normalized === 'android') return false;
  if (PROTECTED_APP_HINTS.some(hint => normalized.includes(hint))) return false;
  return installedPackages.includes(packageName);
}

export function getRunningUserApps(installedPackages = [], processNames = []) {
  const processes = new Set(processNames);
  return [...new Set(installedPackages)]
    .filter(packageName => isAllowedUserPackage(packageName, installedPackages))
    .filter(packageName => processes.has(packageName) || [...processes].some(name => name.startsWith(`${packageName}:`)))
    .sort();
}

export function isLoopbackAddress(address = '') {
  const normalized = String(address).toLowerCase().replace(/^::ffff:/, '').replace(/^\[|\]$/g, '');
  return normalized === '127.0.0.1' || normalized === '::1';
}

export function isLocalDeviceControlRequest(remoteAddress, origin, port = 3030, requireOrigin = false) {
  if (!isLoopbackAddress(remoteAddress)) return false;
  if (!origin) return !requireOrigin;
  try {
    const parsed = new URL(origin);
    const hostname = parsed.hostname.toLowerCase();
    const originPort = Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80);
    return parsed.protocol === 'http:' && originPort === Number(port)
      && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
}

export async function getAndroidAppStatus(runCommand = runAdb) {
  let devicesResult;
  try {
    devicesResult = await runCommand(['devices', '-l']);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { adbAvailable: false, connected: false, reason: 'adb_missing', message: 'ADB belum tersedia di server.', apps: [] };
    }
    throw error;
  }

  const devices = parseAdbDevices(devicesResult?.stdout || '');
  const connectedDevices = devices.filter(device => device.state === 'device');
  if (connectedDevices.length === 0) {
    const reason = devices.some(device => device.state === 'unauthorized') ? 'unauthorized'
      : devices.some(device => device.state === 'offline') ? 'offline' : 'not_paired';
    const messages = {
      unauthorized: 'ADB melihat HP, tapi izinnya belum disetujui. Selesaikan pairing Wireless Debugging.',
      offline: 'Koneksi ADB sedang offline. Sambungkan ulang lewat Wireless Debugging.',
      not_paired: 'Belum ada HP yang terhubung lewat Wireless Debugging.'
    };
    return { adbAvailable: true, connected: false, reason, message: messages[reason], apps: [] };
  }
  if (connectedDevices.length > 1) {
    return { adbAvailable: true, connected: false, reason: 'multiple_devices', message: 'Ada beberapa perangkat ADB. Putuskan perangkat lain supaya sasaran tidak ambigu.', apps: [] };
  }

  const serial = connectedDevices[0].serial;
  const [installedResult, processesResult] = await Promise.all([
    runCommand(['-s', serial, 'shell', 'pm', 'list', 'packages', '-3']),
    runCommand(['-s', serial, 'shell', 'ps', '-A', '-o', 'NAME'])
  ]);
  const installedPackages = parseInstalledUserPackages(installedResult?.stdout || '');
  const processNames = parseProcessNames(processesResult?.stdout || '');
  const apps = getRunningUserApps(installedPackages, processNames);
  return { adbAvailable: true, connected: true, reason: null, serial, message: `Terhubung; ${apps.length} aplikasi pengguna sedang berjalan.`, apps };
}

export async function forceStopAndroidApp(packageName, runCommand = runAdb) {
  const status = await getAndroidAppStatus(runCommand);
  if (!status.adbAvailable || !status.connected) throw new Error(status.message);
  if (!isAllowedUserPackage(packageName, status.apps)) {
    throw new Error('Pilih aplikasi pengguna yang sedang berjalan dari daftar.');
  }

  await runCommand(['-s', status.serial, 'shell', 'am', 'force-stop', '--user', 'current', packageName]);
  const after = await getAndroidAppStatus(runCommand);
  return { packageName, stopped: after.connected && !after.apps.includes(packageName) };
}
