// Alat bantu uji integrasi: PostgreSQL bawaan (folder sementara), Zahir tiruan, dan server Dynamic CMS di proses yang sama.
// Dipakai tests/integrasi.js. Bila TEST_DATABASE_URL diisi, PostgreSQL itu yang dipakai (mis. di CI dengan service postgres).
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { spawn } = require('child_process');

function cariBinPg() {
  const plat = `${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
  const exe = process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl';
  const kand = [process.env.PG_BIN, path.join(__dirname, '..', 'build', 'pgsql', 'bin'), path.join(__dirname, '..', 'node_modules', '@embedded-postgres', plat, 'native', 'bin')].filter(Boolean);
  const bin = kand.find(d => fs.existsSync(path.join(d, exe)));
  if (bin && process.platform !== 'win32') for (const f of fs.readdirSync(bin)) try { fs.chmodSync(path.join(bin, f), 0o755); } catch {}
  return bin;
}
const portAcak = () => new Promise(ok => { const s = require('net').createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

async function siapkan() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dcms-uji-'));
  let pg = null;
  if (!process.env.TEST_DATABASE_URL) {
    const bin = cariBinPg(); if (!bin) throw new Error('PostgreSQL bawaan tidak ditemukan: jalankan npm install, atau isi TEST_DATABASE_URL.');
    const { startPostgres } = require('../desktop/pg');
    const port = await portAcak(), pw = 'uji-' + crypto.randomBytes(6).toString('hex');
    pg = await startPostgres({ binDir: bin, dataDir: path.join(tmp, 'pgdata'), port, password: pw });
    process.env.DATABASE_URL = `postgres://postgres:${encodeURIComponent(pw)}@127.0.0.1:${port}`;
    process.env.PG_BIN = bin;
  } else process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const mockPort = await portAcak();
  const mock = spawn(process.execPath, [path.join(__dirname, 'mock-zahir.js')], { env: { ...process.env, MOCK_PORT: String(mockPort) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, no) => { mock.stdout.once('data', ok); mock.once('exit', c => no(new Error('mock Zahir berhenti: ' + c))); });
  process.env.PORT = String(await portAcak()); process.env.HOST = '127.0.0.1'; process.env.DATA_ROOT = tmp; process.env.BACKUP_OTOMATIS = 'off';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const LIS = require('../lisensi');
  const signLisensi = (ov = {}) => LIS.sign({ klien: 'PT Uji', paket: 'Enterprise', device: '*', maxRuang: 0, maxUser: 0, ...ov }, privateKey);
  const server = require('../server');
  const srv = await server.start({ licensePubKey: publicKey });
  const base = `http://127.0.0.1:${process.env.PORT}`, zahir = `http://127.0.0.1:${mockPort}`;
  const tutup = async () => { await new Promise(r => srv.close(r)); try { srv.closeAllConnections?.(); } catch {} mock.kill(); await require('../db').tutupSemua?.(); if (pg) await pg.stop(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} };
  return { base, zahir, tmp, tutup, signLisensi };
}

// klien HTTP sederhana dengan cookie sesi + header Zahir (seperti browser)
function klien(base, zahir) {
  let cookie = '', zTok = '', pub = null;
  const enc = async t => { if (!pub) pub = crypto.createPublicKey({ key: (await (await fetch(base + '/auth/pubkey')).json()).jwk, format: 'jwk' }); return crypto.publicEncrypt({ key: pub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(t)).toString('base64'); };
  async function api(url, { method, body, raw, headers = {} } = {}) {
    const h = { Origin: base, ...headers }; if (cookie) h.Cookie = cookie; if (zTok) Object.assign(h, { 'x-zahir-server': zahir, 'x-zahir-token': zTok });
    if (body !== undefined && !raw) h['Content-Type'] = 'application/json';
    const r = await fetch(base + url, { method: method || (body !== undefined ? 'POST' : 'GET'), headers: h, body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    const isi = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
    if (!r.ok) { const e = new Error((isi && isi.error) || 'HTTP ' + r.status); e.status = r.status; e.j = isi; throw e; }
    return isi;
  }
  return {
    api, enc,
    get cookie() { return cookie; }, set cookie(v) { cookie = v; },
    async daftar(u, pw = 'rahasia123', nama) { await api('/api/auth/daftar', { body: { username: u, nama: nama || u, password_enc: await enc(pw) } }); },
    async masuk(u, pw = 'rahasia123') { await api('/api/auth/login', { body: { username: u, password_enc: await enc(pw) } }); },
    async masukZahir() { const r = await api('/auth/login', { body: { server: zahir, username: 'pm@mega.co.id', password_enc: await enc('x') } }); zTok = r.me.access_token; },
  };
}
module.exports = { siapkan, klien };
