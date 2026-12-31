// Verifikasi lisensi & langganan klien Dynamic CMS memakai tanda tangan kriptografi Ed25519 offline.
// Kunci privat HANYA ada di vendor (keys/license-private.pem, tidak ikut dikemas ke .exe); aplikasi hanya memegang kunci publik di bawah ini.
'use strict';
const crypto = require('crypto');
const os = require('os');
const { execFileSync } = require('child_process');

const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAnNvMEd4CMT6Rj6xfi47gXUquB4iFsl5Ny+YQGUcFbw4=
-----END PUBLIC KEY-----`;

let _devId = '';
function readMachineGuid() {
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { windowsHide: true, timeout: 2500, encoding: 'utf8' });
      const m = /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(out);
      if (m) return m[1].trim();
    } catch {}
  } else {
    for (const p of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
      try { const v = require('fs').readFileSync(p, 'utf8').trim(); if (v) return v; } catch {}
    }
  }
  const macs = Object.values(os.networkInterfaces()).flat().filter(x => x && !x.internal && x.mac && x.mac !== '00:00:00:00:00:00').map(x => x.mac).sort().join(',');
  return `${os.hostname()}|${os.platform()}|${os.arch()}|${macs}|${os.homedir()}`;
}

function deviceId() {
  if (_devId) return _devId;
  const h = crypto.createHash('sha256').update('dynamic-cms:' + readMachineGuid()).digest('hex').toUpperCase();
  return (_devId = `DCMS-${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}`);
}

const b64u = buf => Buffer.from(buf).toString('base64url');
const todayIso = (now = new Date()) => new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

function sign(payload, privPem) {
  const clean = {
    v: 1,
    id: String(payload.id || 'LIC-' + Date.now().toString(36).toUpperCase()),
    klien: String(payload.klien || '').trim().slice(0, 120),
    paket: String(payload.paket || 'Pro').trim().slice(0, 40),
    device: String(payload.device || '*').trim().toUpperCase() || '*',
    terbit: String(payload.terbit || todayIso()),
    berlaku: payload.berlaku ? String(payload.berlaku).slice(0, 10) : null,
    maxRuang: Math.max(0, Math.trunc(Number(payload.maxRuang) || 0)),
    maxUser: Math.max(0, Math.trunc(Number(payload.maxUser) || 0)),
    // dikunci ke satu data CMS (ID Data dari Pengaturan / menu Aktivasi). Kosong = kode lama, bisa dipakai di data mana pun di perangkat itu.
    ...(payload.data ? { data: String(payload.data).trim().toUpperCase(), namaData: String(payload.namaData || '').trim().slice(0, 80) } : {}),
    catatan: String(payload.catatan || '').trim().slice(0, 200),
  };
  const body = b64u(JSON.stringify(clean));
  const sig = crypto.sign(null, Buffer.from(body, 'utf8'), privPem).toString('base64url');
  return `DCMS1.${body}.${sig}`;
}

function parseKey(raw) {
  const s = String(raw || '').replace(/\s+/g, '');
  const m = /^DCMS1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(s);
  if (!m) return null;
  try {
    const payload = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object') return null;
    return { body: m[1], sig: m[2], payload, kode: s };
  } catch { return null; }
}

function verify(raw, pubPem = PUBLIC_KEY_PEM, curDevice = deviceId(), now = new Date()) {
  const parsed = parseKey(raw);
  if (!parsed) return { valid: false, alasan: 'Format kode lisensi tidak dikenali. Pastikan diawali DCMS1.' };
  let sigOk = false;
  try {
    sigOk = crypto.verify(null, Buffer.from(parsed.body, 'utf8'), pubPem, Buffer.from(parsed.sig, 'base64url'));
  } catch { sigOk = false; }
  if (!sigOk) return { valid: false, alasan: 'Tanda tangan kode lisensi tidak sah atau rusak.' };
  const p = parsed.payload;
  if (p.v !== 1 || !p.klien) return { valid: false, alasan: 'Isi kode lisensi tidak valid.' };
  const dev = String(p.device || '*').toUpperCase();
  if (dev !== '*' && dev !== String(curDevice || '').toUpperCase()) {
    return { valid: false, alasan: `Kode lisensi ini dikunci untuk perangkat ${dev}, bukan perangkat ini (${curDevice}).`, payload: p };
  }
  let sisaHari = null;
  if (p.berlaku) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.berlaku)) return { valid: false, alasan: 'Tanggal masa berlaku lisensi tidak valid.', payload: p };
    const today = todayIso(now);
    const ms = new Date(p.berlaku + 'T00:00:00Z').getTime() - new Date(today + 'T00:00:00Z').getTime();
    sisaHari = Math.round(ms / 86400000);
    if (p.berlaku < today) {
      return { valid: false, expired: true, alasan: `Masa aktif langganan untuk ${p.klien} berakhir pada ${p.berlaku}. Hubungi penyedia Dynamic CMS untuk perpanjangan.`, payload: p };
    }
  }
  return { valid: true, payload: p, sisaHari, device: curDevice, kode: parsed.kode };
}

module.exports = { PUBLIC_KEY_PEM, deviceId, sign, parseKey, verify, todayIso };
