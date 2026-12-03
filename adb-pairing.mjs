import { spawn } from 'node:child_process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isIP } from 'node:net';

const execFileAsync = promisify(execFile);

function redact(text, code) {
  return String(text || '').replaceAll(code, '[redacted]').trim().slice(0, 240);
}

function runPairProcess(endpoint, code, { spawnImpl = spawn, timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(result);
    };
    const timer = setTimeout(() => {
      try { child?.kill('SIGTERM'); } catch {}
      finish(new Error('Waktu pairing habis. Pastikan IP dan port pairing masih berlaku.'));
    }, timeoutMs);
    timer.unref?.();

    try {
      child = spawnImpl('adb', ['pair', endpoint], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch {
      finish(new Error('Gagal menjalankan ADB pairing.'));
      return;
    }
    child.stdout?.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr?.on('data', chunk => { stderr += chunk.toString(); });
    child.stdin?.on('error', () => {});
    child.once('error', () => finish(new Error('Gagal menjalankan ADB pairing.')));
    child.once('close', exitCode => {
      if (exitCode !== 0) {
        const detail = redact(`${stdout}\n${stderr}`, code);
        finish(new Error(detail || 'Pairing gagal. Periksa kode dan port Wireless Debugging.'));
      } else {
        finish(null, redact(`${stdout}\n${stderr}`, code) || 'Pairing berhasil.');
      }
    });
    try {
      child.stdin.end(`${code}\n`);
    } catch {
      try { child.kill('SIGTERM'); } catch {}
      finish(new Error('Tidak bisa mengirim kode ke proses pairing.'));
    }
  });
}

export async function runAdbPairing({ host, pairPort, connectPort, code }, {
  spawnImpl = spawn,
  execFileImpl = execFileAsync,
  timeoutMs = 20000
} = {}) {
  const normalizedHost = String(host || '').trim();
  const normalizedCode = String(code || '');
  const pairingPort = Number(pairPort);
  const wirelessPort = Number(connectPort);
  if (isIP(normalizedHost) !== 4 || !/^\d{6}$/.test(normalizedCode)) {
    throw new Error('Alamat atau kode pairing tidak valid.');
  }
  if (!Number.isInteger(pairingPort) || pairingPort < 1024 || pairingPort > 65535
    || !Number.isInteger(wirelessPort) || wirelessPort < 1024 || wirelessPort > 65535
    || pairingPort === wirelessPort) {
    throw new Error('Periksa port pairing dan port Wireless Debugging.');
  }

  await runPairProcess(`${normalizedHost}:${pairingPort}`, normalizedCode, { spawnImpl, timeoutMs });
  let connectOutput;
  try {
    connectOutput = await execFileImpl('adb', ['connect', `${normalizedHost}:${wirelessPort}`], {
      timeout: 15000,
      maxBuffer: 1024 * 1024,
      windowsHide: true
    });
  } catch {
    return { paired: true, connected: false, message: 'Pairing berhasil, tapi koneksi ADB belum aktif. Periksa port Wireless Debugging lalu segarkan.' };
  }
  const output = redact(`${connectOutput?.stdout || ''}\n${connectOutput?.stderr || ''}`, normalizedCode);
  const connected = /connected to|already connected to/i.test(output);
  return {
    paired: true,
    connected,
    message: connected ? 'Pairing berhasil dan ADB tersambung.' : 'Pairing berhasil. Tekan Segarkan untuk memeriksa koneksi.'
  };
}
