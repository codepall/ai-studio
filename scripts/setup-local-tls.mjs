import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';

const certDir = process.env.CODEPALL_CERT_DIR || '/root/.hermes/codepall-tls';
const caKey = path.join(certDir, 'ca.key');
const caCert = path.join(certDir, 'ca.crt');
const serverKey = path.join(certDir, 'server.key');
const serverCert = path.join(certDir, 'server.crt');
const csr = path.join(certDir, 'server.csr');
const extFile = path.join(certDir, 'server.ext');

const lanIps = [...new Set(Object.values(os.networkInterfaces()).flatMap(items => items || [])
  .filter(item => !item.internal && item.family === 'IPv4' && isIP(item.address) === 4)
  .map(item => item.address))].sort();
if (!lanIps.length) throw new Error('Tidak ada alamat IPv4 LAN; sambungkan HP ke Wi-Fi lalu coba lagi.');

fs.mkdirSync(certDir, { recursive: true, mode: 0o700 });
fs.chmodSync(certDir, 0o700);
const caKeyExists = fs.existsSync(caKey);
const caCertExists = fs.existsSync(caCert);
if (caKeyExists !== caCertExists) throw new Error('Pasangan kunci CA tidak lengkap; hentikan agar sertifikat tidak tertimpa.');

if (!caKeyExists) {
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:3072', '-sha256', '-nodes', '-days', '3650',
    '-keyout', caKey, '-out', caCert,
    '-subj', '/CN=Codepall Local Certificate Authority',
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
    '-addext', 'subjectKeyIdentifier=hash'
  ], { stdio: 'ignore' });
}

execFileSync('openssl', [
  'req', '-new', '-newkey', 'rsa:2048', '-sha256', '-nodes',
  '-keyout', serverKey, '-out', csr, '-subj', '/CN=Codepall Local Web'
], { stdio: 'ignore' });

const sanLines = ['DNS.1 = localhost', 'IP.1 = 127.0.0.1', 'IP.2 = ::1'];
lanIps.forEach((ip, i) => sanLines.push(`IP.${i + 3} = ${ip}`));
fs.writeFileSync(extFile, [
  'basicConstraints = critical,CA:FALSE',
  'keyUsage = critical,digitalSignature,keyEncipherment',
  'extendedKeyUsage = serverAuth',
  'subjectAltName = @alt_names',
  '[alt_names]',
  ...sanLines,
  ''
].join('\n'), { mode: 0o600 });

execFileSync('openssl', [
  'x509', '-req', '-in', csr, '-CA', caCert, '-CAkey', caKey,
  '-CAcreateserial', '-out', serverCert, '-days', '397', '-sha256', '-extfile', extFile
], { stdio: 'ignore' });
fs.rmSync(csr, { force: true });
fs.rmSync(extFile, { force: true });
for (const file of [caKey, serverKey]) fs.chmodSync(file, 0o600);
for (const file of [caCert, serverCert]) fs.chmodSync(file, 0o644);

const fingerprint = createHash('sha256').update(fs.readFileSync(caCert)).digest('hex').match(/.{2}/g).join(':').toUpperCase();
console.log(JSON.stringify({ certDir, caCertificate: caCert, serverCertificate: serverCert, serverKey, lanIps, caSha256Fingerprint: fingerprint }));
