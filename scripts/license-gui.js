// Server GUI lokal untuk Vendor Generator Lisensi Dynamic CMS (hanya mendengarkan 127.0.0.1).
// Membaca private key dari keys/license-private.pem dan mencatat riwayat ke keys/issued-licenses.jsonl.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const LIS = require('../lisensi');

const ROOT = path.join(__dirname, '..');
const PRIV_FILE = path.join(ROOT, 'keys', 'license-private.pem');
const LOG_FILE = process.env.LIC_LOG_FILE || path.join(ROOT, 'keys', 'issued-licenses.jsonl');
const HTML_FILE = path.join(__dirname, 'license-gui.html');
const JS_FILE = path.join(__dirname, 'license-gui-client.js');

function readIssued() {
  try {
    const raw = fs.readFileSync(LOG_FILE, 'utf8').trim();
    if (!raw) return [];
    return raw.split(/\r?\n/).filter(Boolean).map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean).reverse();
  } catch { return []; }
}

function jsonBody(req) {
  return new Promise((ok, no) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e6) no(new Error('Body terlalu besar')); });
    req.on('end', () => { try { ok(raw ? JSON.parse(raw) : {}); } catch { no(new Error('JSON tidak valid')); } });
    req.on('error', no);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function createServer() {
  return http.createServer(async (req, res) => {
    const url = (req.url || '/').split('?')[0];
    try {
      if (req.method === 'GET' && url === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
        });
        return fs.createReadStream(HTML_FILE).pipe(res);
      }
      if (req.method === 'GET' && url === '/license-gui-client.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        return fs.createReadStream(JS_FILE).pipe(res);
      }
      if (req.method === 'GET' && url === '/api/info') {
        return sendJson(res, 200, {
          keyAda: fs.existsSync(PRIV_FILE),
          deviceId: LIS.deviceId(),
          today: LIS.todayIso(),
          issued: readIssued(),
        });
      }
      if (req.method === 'POST' && url === '/api/generate') {
        if (!fs.existsSync(PRIV_FILE)) return sendJson(res, 400, { error: 'Private key tidak ditemukan di keys/license-private.pem.' });
        const b = await jsonBody(req);
        const klien = String(b.klien || '').trim().slice(0, 120);
        if (!klien) return sendJson(res, 400, { error: 'Nama klien / perusahaan wajib diisi.' });
        const dev = b.semuaPerangkat ? '*' : String(b.device || '').trim().toUpperCase();
        if (!dev) return sendJson(res, 400, { error: 'Isi ID Perangkat klien atau centang "Semua perangkat".' });
        const data = b.semuaData ? '' : String(b.data || '').trim().toUpperCase();
        if (!b.semuaData && !/^DATA-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(data)) return sendJson(res, 400, { error: 'Isi ID Data CMS klien (format DATA-XXXX-XXXX) atau centang "Tanpa ID Data".' });
        let berlaku = b.selamanya ? null : String(b.berlaku || '').trim().slice(0, 10);
        if (!b.selamanya && !/^\d{4}-\d{2}-\d{2}$/.test(berlaku || '')) {
          return sendJson(res, 400, { error: 'Tanggal berlaku harus format YYYY-MM-DD (atau pilih Selamanya).' });
        }
        const id = 'LIC-' + LIS.todayIso().replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
        const payload = {
          id,
          klien,
          paket: String(b.paket || 'Pro').trim().slice(0, 40) || 'Pro',
          device: dev,
          terbit: LIS.todayIso(),
          berlaku,
          maxRuang: 0,
          ...(data ? { data, namaData: String(b.namaData || '').trim().slice(0, 80) } : {}),
          maxUser: Math.max(0, Math.trunc(Number(b.maxUser) || 0)),
          catatan: String(b.catatan || '').trim().slice(0, 200),
        };
        const privPem = fs.readFileSync(PRIV_FILE, 'utf8');
        const kode = LIS.sign(payload, privPem);
        fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
        fs.appendFileSync(LOG_FILE, JSON.stringify({ ...payload, kode }) + '\n', 'utf8');
        return sendJson(res, 200, { ok: true, item: { ...payload, kode }, issued: readIssued() });
      }
      if (req.method === 'POST' && url === '/api/verify') {
        const b = await jsonBody(req);
        const parsed = LIS.parseKey(b.kode);
        if (!parsed) return sendJson(res, 400, { error: 'Format kode lisensi tidak valid.' });
        const v = LIS.verify(b.kode, LIS.PUBLIC_KEY_PEM, parsed.payload.device || '*');
        return sendJson(res, 200, { valid: v.valid, alasan: v.alasan || '', payload: parsed.payload, sisaHari: v.sisaHari ?? null });
      }
      res.writeHead(404); res.end('Not found');
    } catch (e) {
      sendJson(res, 500, { error: e.message || 'Terjadi kesalahan.' });
    }
  });
}

function openBrowser(url) {
  if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '', url], { windowsHide: true }, () => {});
  else if (process.platform === 'darwin') execFile('open', [url], () => {});
  else execFile('xdg-open', [url], () => {});
}

if (require.main === module) {
  const srv = createServer();
  const tryListen = port => srv.listen(port, '127.0.0.1', () => {
    const addr = srv.address();
    const url = `http://127.0.0.1:${addr.port}`;
    console.log(`Generator Lisensi Dynamic CMS → ${url}`);
    console.log('Tekan Ctrl+C untuk menutup.');
    if (!process.argv.includes('--no-open')) openBrowser(url);
  });
  srv.on('error', e => {
    if (e.code === 'EADDRINUSE') tryListen(0);
    else { console.error(e); process.exit(1); }
  });
  tryListen(Number(process.env.LIC_GUI_PORT) || 3629);
}

module.exports = { createServer };
