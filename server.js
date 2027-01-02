// Dynamic CMS (Contractor Management System) — data proyek, RAB, procurement, stok, progress & approval di PostgreSQL sendiri.
// Master (proyek, barang, gudang, kontak) & biaya aktual dibaca dari Zahir; PO yang disetujui dikirim ke Zahir sebagai pesanan pembelian.
// Token Zahir hanya disimpan di browser (sessionStorage), dikirim per permintaan lewat header x-zahir-*.
const express = require('express');
const path = require('path');
const os = require('os'); const fs = require('fs');
const crypto = require('crypto');
const compression = require('compression');
const db = require('./db');
const LIS = require('./lisensi');
let LICENSE_PUB_OVERRIDE = null;   // hanya dipakai opsi start() di test suite; proses produksi memakai LIS.PUBLIC_KEY_PEM

if (parseInt(process.versions.node.split('.')[0], 10) < 18) { console.error(`Butuh Node.js 18 atau lebih baru (terpasang: ${process.version}).`); process.exit(1); }
if (process.env.ZAHIR_INSECURE_TLS === '1') { process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; console.warn('PERINGATAN: verifikasi sertifikat TLS dimatikan (ZAHIR_INSECURE_TLS=1) — hanya untuk pengembangan.'); }

const app = express();
const PKG = require('./package.json');
const APP_VERSION = PKG.buildNumber ? `${PKG.version} (build ${PKG.buildNumber})` : PKG.version;
const PORT = Number(process.env.PORT) || 3620;
const HOST = process.env.HOST || '127.0.0.1';          // bawaan: hanya komputer ini. HOST=0.0.0.0 untuk akses jaringan (wajib HTTPS: TLS_CERT+TLS_KEY, atau di belakang reverse proxy HTTPS + TRUST_PROXY).
const TLS_CERT = process.env.TLS_CERT || '', TLS_KEY = process.env.TLS_KEY || '';
const TRUST_PROXY = String(process.env.TRUST_PROXY || '').trim();
const APP_HOSTS = String(process.env.APP_HOSTS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);   // opsional: daftar Host yang boleh mengakses (anti DNS-rebinding)
const isLoopbackAddr = a => { a = String(a || ''); return a === '::1' || a === '127.0.0.1' || a.startsWith('127.') || a === '::ffff:127.0.0.1' || a.startsWith('::ffff:127.'); };
const isLoopbackHost = h => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(h).toLowerCase());
// IP privat / jaringan lokal: 10/8, 172.16/12, 192.168/16, 169.254/16 (link-local), 100.64/10 (CGNAT/Tailscale), loopback, IPv6 ULA fc00::/7, fe80::/10
function isPrivateAddr(a) {
  a = String(a || '').toLowerCase().replace(/^::ffff:/, ''); const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (m) { const [o1, o2] = [Number(m[1]), Number(m[2])]; return o1 === 10 || o1 === 127 || (o1 === 172 && o2 >= 16 && o2 <= 31) || (o1 === 192 && o2 === 168) || (o1 === 169 && o2 === 254) || (o1 === 100 && o2 >= 64 && o2 <= 127); }
  return a === '::1' || /^f[cd][0-9a-f]{2}:/.test(a) || /^fe[89ab][0-9a-f]:/.test(a);
}
// HTTP polos di jaringan (bukan localhost, tanpa TLS, tanpa reverse proxy): tetap boleh untuk jaringan lokal tepercaya, tetapi HANYA melayani alamat privat.
// Login tetap mengirim password terenkripsi RSA-OAEP (WebCrypto, atau pustaka forge bila browser tidak mendukung di HTTP). Dengan HTTP, isi data lain (laporan, cookie sesi) tetap terbaca oleh yang menyadap jaringan; pakai HTTPS bila memungkinkan.
const plainLan = ({ host, tls, trust }) => !isLoopbackHost(host) && !tls && !trust;
const PLAIN_LAN = plainLan({ host: HOST, tls: !!(TLS_CERT && TLS_KEY), trust: !!TRUST_PROXY });

const DATA_DIR = path.join(process.env.DATA_ROOT || __dirname, 'data');
const CLIENT_FILE = path.join(DATA_DIR, 'client.txt');
const COMPANY_ENDPOINTS = ['/api/v3/user_companies', '/api/v2/user_companies', '/api/v2/companies', '/api/v1/user_companies'];

// kredensial client API Zahir (client_id:client_secret, base64): env ZAHIR_CLIENT_B64 → data/client.txt → diisi di halaman login
let CONFIGURED_CLIENT = (process.env.ZAHIR_CLIENT_B64 || '').trim();
if (!CONFIGURED_CLIENT) { try { CONFIGURED_CLIENT = fs.readFileSync(CLIENT_FILE, 'utf8').trim(); } catch {} }
// Pakai ulang kredensial client yang sudah disimpan aplikasi Zahir lain di komputer ini (Zahir Insight dkk.), supaya pengguna tidak perlu mengisinya lagi.
// Tersimpan terenkripsi per akun Windows (DPAPI); hanya bisa dibaca oleh pengguna Windows yang sama.
function dpapiUnprotect(b64) {   // asinkron: tidak menahan server saat PowerShell lambat dimulai
  const ps = `Add-Type -AssemblyName System.Security; [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()), $null, 'CurrentUser'))`;
  return new Promise((ok, no) => { const p = require('child_process').execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 20000, encoding: 'utf8' }, (e, so, se) => e ? no(new Error(String(se || e.message).trim().slice(0, 200))) : ok(String(so || '').trim())); p.stdin.end(b64); });
}
async function clientDariAplikasiLain() {
  const home = process.platform === 'win32' ? (process.env.LOCALAPPDATA || process.env.APPDATA || os.homedir()) : os.homedir();
  const dirs = process.platform === 'win32' ? ['ZahirInsight', 'ZahirDashboard', 'ZahirAsisten'].map(n => path.join(home, n, 'data')) : ['.zahir-insight', '.zahir-dashboard', '.zahir-asisten'].map(n => path.join(home, n, 'data'));
  for (const d of dirs) {
    try { const v = fs.readFileSync(path.join(d, 'client.txt'), 'utf8').trim(); if (v) return { v, d }; } catch {}
    try { const raw = fs.readFileSync(path.join(d, 'client.enc'), 'utf8').trim(); let v = '';
      if (raw.startsWith('dp1:')) v = await dpapiUnprotect(raw.slice(4));
      else if (raw.startsWith('ss1:') && global.KZ_SAFE_STORAGE?.isEncryptionAvailable?.()) v = global.KZ_SAFE_STORAGE.decryptString(Buffer.from(raw.slice(4), 'base64')).trim();
      if (v) return { v, d }; } catch (e) { if (e.code !== 'ENOENT') console.warn('[client] kredensial di ' + d + ' tidak terbaca:', e.message); }
  }
  return null;
}
let CLIENT_ASAL = '', muatJanji = null;
function muatClientLain() { if (CONFIGURED_CLIENT) return Promise.resolve(); if (!muatJanji) muatJanji = clientDariAplikasiLain().then(c => { if (c) { CONFIGURED_CLIENT = c.v; CLIENT_ASAL = c.d; console.log('[client] memakai kredensial client dari ' + c.d); } }).catch(() => {}).finally(() => { muatJanji = null; }); return muatJanji; }
setImmediate(muatClientLain);   // di latar belakang, tidak menunda server

// kunci RSA sesi: password dienkripsi di browser, di DevTools hanya terlihat ciphertext
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PUB_JWK = publicKey.export({ format: 'jwk' });
const decryptPassword = b64 => crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(b64, 'base64')).toString('utf8');

app.disable('x-powered-by');
if (TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(TRUST_PROXY) ? Number(TRUST_PROXY) : (TRUST_PROXY === 'true' ? 1 : TRUST_PROXY));
app.use((req, res, next) => {   // mode HTTP polos: tolak klien dari alamat publik (internet)
  if (PLAIN_LAN && !isPrivateAddr(req.socket.remoteAddress)) return res.status(403).type('text').send('Akses HTTP hanya dari jaringan lokal. Gunakan HTTPS untuk akses dari luar.');
  next();
});
app.use((req, res, next) => {   // anti DNS-rebinding: bila APP_HOSTS diisi, hanya Host itu yang dilayani
  if (APP_HOSTS.length) { const h = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, ''); if (!APP_HOSTS.includes(h)) return res.status(421).type('text').send('Host tidak diizinkan.'); }
  next();
});
app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (/^\/(api|auth|cq)\b/.test(req.path)) res.setHeader('Cache-Control', 'no-store');   // data keuangan & sesi tidak boleh tersimpan di cache browser/proxy
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {   // perlindungan CSRF berlapis (selain SameSite=Strict): permintaan ubah-data harus berasal dari origin yang sama
    const o = req.headers.origin, sf = req.headers['sec-fetch-site'];
    if (sf === 'cross-site' || (o && o !== 'null' && (() => { try { return new URL(o).host !== req.headers.host; } catch { return true; } })()) || o === 'null') return res.status(403).json({ error: 'Permintaan ditolak (asal tidak cocok).' });
  }
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  next();
});
app.use(compression());
app.use(express.json({ limit: '4mb' }));
// Galat ke browser: galat yang sengaja dibuat aplikasi (punya status, mis. validasi 4xx atau penolakan Zahir 502) dikirim apa adanya.
// Galat tak terduga (bug, galat PostgreSQL, dll.) TIDAK dikirim isinya: pengguna hanya mendapat kode rujukan, detail lengkap ada di log server.
function kirimGalat(req, res, e) {
  const terduga = Number.isInteger(e?.status) && e.status >= 400 && e.status < 600;
  if (!terduga || e.status >= 500) console.error(`[error] ${req.method} ${req.originalUrl}${terduga ? '' : ' (tak terduga)'}\n${e?.stack || e}`);
  if (res.headersSent) return;
  if (!terduga) { const ref = crypto.randomBytes(4).toString('hex'); console.error(`[error] rujukan ${ref}`); return res.status(500).json({ error: `Terjadi kesalahan di server. Coba lagi; bila berulang, laporkan kode rujukan ${ref} ke admin.`, ref }); }
  res.status(e.status).json({ error: e.message, ...(e.lebihBudget ? { lebihBudget: e.lebihBudget } : {}), ...(e.zahirLogin ? { zahirLogin: true } : {}), ...(e.needHostOk ? { needHostOk: true } : {}) });
}
let DATAVER = 0;   // naik tiap ada perubahan data → cache laporan dibuang
const READ_CACHE = new Map();
app.use('/api', (req, res, next) => { if (req.method !== 'GET') { READ_CACHE.clear(); res.on('finish', () => { DATAVER++; READ_CACHE.clear(); }); } next(); });
async function cachedRead(req, key, fn) {
  const k = `${req.ruangId || 0}|${DATAVER}|${key}`;
  const hit = READ_CACHE.get(k);
  if (hit && Date.now() - hit.at < 30000) return hit.data;
  const data = await fn();
  if (READ_CACHE.size > 200) READ_CACHE.clear();
  READ_CACHE.set(k, { at: Date.now(), data });
  return data;
}

// ---------------- login aplikasi, pengguna & data CMS ----------------
const SESS_HOURS = 12, COOKIE = 'zcms_sid';
const scryptP = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 64, (e, k) => e ? no(e) : ok(k)));
async function hashPw(pw) { const salt = crypto.randomBytes(16); return 's1$' + salt.toString('hex') + '$' + (await scryptP(pw, salt)).toString('hex'); }
async function checkPw(pw, stored) { const [v, sl, h] = String(stored).split('$'); if (v !== 's1' || !sl || !h) return false; const k = await scryptP(pw, Buffer.from(sl, 'hex')); const b = Buffer.from(h, 'hex'); return b.length === k.length && crypto.timingSafeEqual(k, b); }
const sha = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const cookieOf = req => { for (const p of String(req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0 && p.slice(0, i).trim() === COOKIE) return p.slice(i + 1).trim(); } return ''; };
const setCookie = (res, tok) => res.setHeader('Set-Cookie', `${COOKIE}=${tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${tok ? SESS_HOURS * 3600 : 0}${res.req && res.req.secure ? '; Secure' : ''}`);
async function newSession(res, userId, ruangId) {
  const tok = crypto.randomBytes(32).toString('hex');
  await db.pool.query(`DELETE FROM sesi WHERE kedaluwarsa < now()`);
  await db.pool.query(`INSERT INTO sesi (id, pengguna_id, ruang_id, kedaluwarsa) VALUES ($1,$2,$3, now() + interval '${SESS_HOURS} hours')`, [sha(tok), userId, ruangId]); setCookie(res, tok);
}
const pwFrom = enc => { try { return decryptPassword(enc); } catch { throw Object.assign(new Error('Password terenkripsi tidak valid (muat ulang halaman lalu coba lagi).'), { status: 400 }); } };
const AUTH_HITS = new Map();   // batas per alamat IP untuk login/setup aplikasi: 12 permintaan per menit
function authThrottled(req) { const ip = req.ip || '-', now = Date.now(); const a = (AUTH_HITS.get(ip) || []).filter(t => now - t < 60000); a.push(now); AUTH_HITS.set(ip, a); if (AUTH_HITS.size > 5000) for (const [k, v] of AUTH_HITS) if (!v.some(t => now - t < 60000)) AUTH_HITS.delete(k); return a.length > 12; }
const APP_FAIL = new Map();   // pembatas percobaan login: 5 kali salah → kunci 5 menit
const lockKey = (req, u) => (req.ip || '') + '|' + String(u || '').toLowerCase();
const appLocked = k => { const f = APP_FAIL.get(k); if (!f) return false; if (f.until && Date.now() > f.until) { APP_FAIL.delete(k); return false; } return f.n >= 5; };
const appFail = k => { const f = APP_FAIL.get(k) || { n: 0, until: 0 }; f.n++; if (f.n >= 5) f.until = Date.now() + 5 * 60e3; APP_FAIL.set(k, f); };
// siapa yang boleh membuka data CMS: pemiliknya, anggota yang ditambahkan pemilik (menu Pengguna), atau admin untuk data lama tanpa pemilik
const AKSES_RUANG = `r.dibuat_oleh = $U OR (r.dibuat_oleh IS NULL AND $A) OR EXISTS (SELECT 1 FROM ruang_anggota a WHERE a.ruang_id = r.id AND a.pengguna_id = $U)`;
const OPEN = new Set(['GET /version', 'GET /auth/pubkey', 'GET /api/auth/status', 'POST /api/auth/login', 'POST /api/auth/daftar', 'POST /api/auth/logout', 'GET /api/auth/akses', 'POST /api/auth/akses', 'GET /api/lisensi']);
// ---- langganan per data CMS (ruang) ----
// Status: trial (TRIAL_HARI sejak data dibuat) → langganan (kode lisensi DCMS1 ditempel di Pengaturan data itu) → berakhir.
// Trial habis / langganan berakhir / kode tidak sah = data HANYA BACA: semua bisa dibuka, laporan & ekspor & cadangan tetap jalan; tambah/ubah/hapus, kirim & tarik Zahir diblokir.
const TRIAL_HARI = Math.max(1, Math.trunc(Number(process.env.TRIAL_HARI) || 30));
const hariSejak = d => Math.floor((new Date(LIS.todayIso()).getTime() - new Date(LIS.todayIso(new Date(d))).getTime()) / 86400000);
const tglIso = (d, tambah = 0) => { const x = new Date(d); x.setDate(x.getDate() + tambah); return LIS.todayIso(x); };
const tglID = iso => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
// kode yang dikunci ke ID Data lain ditolak; kode tanpa ID Data (kode lama) tetap diterima
function cekKodeData(v, kodeData) {
  const d = String(v.payload?.data || '').toUpperCase();
  if (!v.valid || !d || !kodeData || d === String(kodeData).toUpperCase()) return v;
  return { ...v, valid: false, expired: false, salahData: true, alasan: `Kode lisensi ini dibuat untuk data CMS ${v.payload.namaData ? `"${v.payload.namaData}" ` : ''}(ID Data ${d}), bukan untuk data ini (ID Data ${kodeData}).` };
}
function statusLangganan(r) {
  const dev = LIS.deviceId(), dasar = { deviceId: dev, kodeData: r?.kode_data || '', trialHari: TRIAL_HARI };
  if (!r) return { ...dasar, aktif: true, status: 'tanpa_data' };
  const mulai = r.trial_mulai || new Date(), sisaTrial = TRIAL_HARI - hariSejak(mulai), trial = { trialMulai: tglIso(mulai), trialSampai: tglIso(mulai, TRIAL_HARI - 1) };
  if (r.lisensi_kode) {
    const v = cekKodeData(LIS.verify(r.lisensi_kode, LICENSE_PUB_OVERRIDE || LIS.PUBLIC_KEY_PEM, dev), r.kode_data);
    const info = { ...dasar, ...trial, diaktifkan: r.lisensi_diaktifkan, ...(v.payload ? { id: v.payload.id, klien: v.payload.klien, paket: v.payload.paket, berlaku: v.payload.berlaku, maxUser: v.payload.maxUser || 0, device: v.payload.device, dataKode: v.payload.data || '' } : {}) };
    if (v.valid) return { ...info, aktif: true, status: 'langganan', label: 'Berlangganan', sisaHari: v.sisaHari,
      pesan: `Berlangganan paket ${v.payload.paket} atas nama ${v.payload.klien}${v.payload.berlaku ? ` sampai ${tglID(v.payload.berlaku)}` : ' tanpa batas waktu'}.` };
    if (v.expired) return { ...info, aktif: false, status: 'berakhir', label: 'Langganan berakhir', sisaHari: v.sisaHari ?? null,
      pesan: `Langganan data CMS ini berakhir pada ${tglID(v.payload.berlaku)}. Data hanya bisa dibaca sampai kode lisensi perpanjangan ditempel di Pengaturan → Langganan.` };
    // kode tidak sah (mis. kunci lisensi diganti) tapi masa trial data ini belum habis: tetap dipakai sebagai trial
    if (sisaTrial > 0) return { ...dasar, ...trial, aktif: true, status: 'trial', label: 'Trial', sisaHari: sisaTrial, kodeTidakSah: true,
      pesan: `Kode lisensi yang tersimpan tidak sah (${v.alasan.replace(/\.$/, '')}), jadi data ini memakai masa trial: tersisa ${sisaTrial} hari (sampai ${tglID(trial.trialSampai)}). Tempel kode lisensi baru di Pengaturan → Langganan.` };
    return { ...info, aktif: false, status: 'tidak_valid', label: 'Lisensi tidak sah', pesan: v.alasan + ' Data hanya bisa dibaca sampai kode lisensi yang benar ditempel di Pengaturan → Langganan.' };
  }
  if (sisaTrial > 0) return { ...dasar, ...trial, aktif: true, status: 'trial', label: 'Trial', sisaHari: sisaTrial, pesan: `Masa trial ${TRIAL_HARI} hari: tersisa ${sisaTrial} hari (sampai ${tglID(trial.trialSampai)}).` };
  return { ...dasar, ...trial, aktif: false, status: 'trial_berakhir', label: 'Trial berakhir', sisaHari: 0,
    pesan: `Masa trial ${TRIAL_HARI} hari data CMS ini sudah berakhir (${tglID(trial.trialSampai)}). Data hanya bisa dibaca sampai kode lisensi langganan ditempel di Pengaturan → Langganan.` };
}
async function infoLisensi(ruangId) {
  if (!ruangId) return statusLangganan(null);
  const r = (await db.pool.query(`SELECT id, db_name, schema_name, trial_mulai, lisensi_kode, lisensi_diaktifkan, kode_data FROM ruang WHERE id = $1`, [ruangId])).rows[0];
  return statusLangganan(r ? await pastikanTrial(r) : null);
}
// tanggal mulai trial: disimpan di daftar data (ruang) dan juga di dalam data itu sendiri (pengaturan "trial_mulai"),
// supaya data yang dipulihkan dari cadangan tetap membawa tanggal trial aslinya (tidak bisa "reset trial" lewat cadangan)
async function pastikanTrial(r, dariData = false) {
  if (r.trial_mulai && !dariData) return r;
  let mulai = null;
  try { mulai = await db.runIn(r, async () => { const x = (await db.q(`SELECT v FROM pengaturan WHERE k = 'trial_mulai'`)).rows[0]?.v; return x && !isNaN(Date.parse(x)) ? new Date(x) : null; }); } catch {}
  mulai = mulai || r.trial_mulai || new Date();
  await db.pool.query(`UPDATE ruang SET trial_mulai = $2 WHERE id = $1`, [r.id, mulai]);
  try { await db.runIn(r, () => db.q(`INSERT INTO pengaturan (k, v) VALUES ('trial_mulai', to_jsonb($1::text)) ON CONFLICT (k) DO NOTHING`, [mulai.toISOString()])); } catch {}
  return { ...r, trial_mulai: mulai };
}
// rute tulis yang tetap boleh saat data hanya baca: masuk/keluar, Zahir login & cek, pilih/buat/ubah nama data, tempel lisensi, cadangan
const BEBAS_HANYA_BACA = /^\/(auth\/|api\/(auth|lisensi|ruang|cadangan)(\/|$)|api\/zahir\/cek$)/;
// kuota pengguna paket: dihitung per data CMS (pemilik + anggota)
// versi 1.6.0-an: kode lisensi dulu satu untuk seluruh aplikasi. Saat pertama jalan di versi ini, kode itu dipindah ke data CMS yang terakhir dibuka.
async function migrasiLisensiLama() {
  try {
    const lama = (await db.pool.query(`SELECT kode FROM lisensi WHERE id = 1`)).rows[0]; if (!lama) return;
    if (!(await db.pool.query(`SELECT 1 FROM ruang WHERE lisensi_kode IS NOT NULL LIMIT 1`)).rowCount) {
      const p = LIS.parseKey(lama.kode); const r = (await db.pool.query(`SELECT id FROM ruang ORDER BY terakhir_dibuka DESC NULLS LAST, id LIMIT 1`)).rows[0];
      if (p && r) await db.pool.query(`UPDATE ruang SET lisensi_kode = $2, lisensi_id = $3, lisensi_diaktifkan = now() WHERE id = $1`, [r.id, p.kode, String(p.payload.id || '')]);
      if (!r) return;   // belum ada data CMS: simpan dulu, dipindah saat data pertama dibuat dan aplikasi dijalankan ulang
    }
    await db.pool.query(`DELETE FROM lisensi WHERE id = 1`);
  } catch (e) { console.error('Pindah lisensi lama:', e.message); }
}
async function cekKuotaUser(req) {
  const rid = req?.sesi?.ruang_id; if (!rid) return;
  const lic = await infoLisensi(rid); if (lic.status !== 'langganan' || !(lic.maxUser > 0)) return;
  const n = (await db.pool.query(`SELECT 1 + (SELECT count(*)::int FROM ruang_anggota a JOIN pengguna p ON p.id = a.pengguna_id WHERE a.ruang_id = $1 AND p.aktif) AS n`, [rid])).rows[0].n;
  if (n >= lic.maxUser) throw bad(`Kuota langganan paket ${lic.paket} tercapai: maksimal ${lic.maxUser} pengguna untuk data CMS ini.`, 403);
}
app.use(async (req, res, next) => {
  try {
    const p = req.path; if (!(p.startsWith('/api/') || p.startsWith('/auth/') || p === '/version')) return next();
    const kunci = req.method + ' ' + p;
    req.sesi = null; const tok = cookieOf(req);
    if (tok) {
      const r = await db.pool.query(`SELECT s.id, s.pengguna_id, s.ruang_id, s.terakhir, p.username, p.nama, p.peran, p.aktif, r.nama AS ruang_nama, r.schema_name, r.db_name, r.dibuat_oleh AS ruang_pemilik, r.trial_mulai, r.lisensi_kode, r.lisensi_diaktifkan, r.kode_data
        FROM sesi s JOIN pengguna p ON p.id = s.pengguna_id LEFT JOIN ruang r ON r.id = s.ruang_id AND (${AKSES_RUANG.replace(/\$U/g, 's.pengguna_id').replace(/\$A/g, "p.peran = 'admin'")}) WHERE s.id = $1 AND s.kedaluwarsa > now()`, [sha(tok)]);
      const x = r.rows[0]; if (x && x.aktif) { req.sesi = x; if (Date.now() - new Date(x.terakhir).getTime() > 5 * 60e3) db.pool.query(`UPDATE sesi SET terakhir = now(), kedaluwarsa = now() + interval '${SESS_HOURS} hours' WHERE id = $1`, [x.id]).catch(() => {}); }
    }
    if (OPEN.has(kunci)) return next();
    if (!req.sesi) return res.status(401).json({ error: 'Silakan masuk dulu.', login: true });
    // data CMS hanya baca (trial habis / langganan berakhir): tolak semua perubahan kecuali yang dibebaskan
    if (req.sesi.ruang_id && req.sesi.schema_name && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !BEBAS_HANYA_BACA.test(p)) {
      const lic = statusLangganan(await pastikanTrial({ id: req.sesi.ruang_id, db_name: req.sesi.db_name, schema_name: req.sesi.schema_name, trial_mulai: req.sesi.trial_mulai, lisensi_kode: req.sesi.lisensi_kode, lisensi_diaktifkan: req.sesi.lisensi_diaktifkan, kode_data: req.sesi.kode_data }));
      if (!lic.aktif) return res.status(402).json({ error: lic.pesan, hanyaBaca: true, lisensi: lic });
    }
    if (p.startsWith('/api/') && !/^\/api\/(auth|ruang|pengguna|reset)(\/|$)/.test(p)) {
      if (!req.sesi.schema_name) return res.status(409).json({ error: 'Pilih data CMS dulu.', pilihRuang: true });
      if (req.sesi.db_name && !(await db.dbExists(req.sesi.db_name, true))) { await db.pruneRuang(); return res.status(409).json({ error: 'Database data CMS ini sudah tidak ada di PostgreSQL. Pilih atau buat data CMS lain.', pilihRuang: true }); }
      req.ruangId = req.sesi.ruang_id; return db.als.run({ schema: req.sesi.schema_name, db: req.sesi.db_name || null }, () => next());
    }
    next();
  } catch (e) { kirimGalat(req, res, e); }
});
// ---- hak akses per modul (anggota data CMS): dicek sebelum semua rute data ----
app.use('/api', async (req, res, next) => {
  try {
    if (!req.sesi || !req.sesi.schema_name || /^\/(auth|ruang|pengguna|reset|tim|cadangan|boot)(\/|$)/.test(req.path)) return next();
    const perlu = modulRute(req.method, req.path, req.body); if (!perlu) return next();
    const akses = await aksesModul(req); const lvl = akses[perlu.modul] || 'tulis';
    if (lvl === 'tidak' || (perlu.tulis && lvl !== 'tulis')) return res.status(403).json({ error: `Anda tidak punya hak ${perlu.tulis ? 'mengubah' : 'membuka'} ${NAMA_AKSES[perlu.modul] || perlu.modul}. Minta pemilik data CMS mengaturnya di menu Pengguna.` });
    next();
  } catch (e) { kirimGalat(req, res, e); }
});
// rute → { modul, tulis }. null = tidak dibatasi (mis. master Zahir untuk isian form, dashboard, nomor dokumen)
function modulRute(method, p, body) {
  const tulis = !['GET', 'HEAD'].includes(method); let m;
  if ((m = /^\/m\/procurement\/[^/]+\/po$/.exec(p))) return { modul: 'po', tulis };
  if ((m = /^\/m\/([a-z]+)/.exec(p))) { const k = { movement: 'inventory', opname: 'subkon' }[m[1]] || m[1]; return { modul: k, tulis }; }
  if (/^\/rabdoc/.test(p)) return { modul: 'rab', tulis };
  if (/^\/(approval)\//.test(p)) return { modul: 'approval', tulis: true };
  if (/^\/stok/.test(p)) return { modul: 'inventory', tulis };
  if (/^\/(costing)/.test(p)) return { modul: 'cost', tulis };
  if (/^\/zahir\/biaya/.test(p)) return { modul: 'cost', tulis: true };
  if (/^\/zahir\/tarik-proyek$/.test(p)) return { modul: 'project', tulis: true };
  if (/^\/laporan/.test(p)) return { modul: 'reports', tulis: false };
  if (/^\/jejak/.test(p)) return { modul: 'integrasi', tulis: false };
  if (/^\/zahir\/sinkron$/.test(p) && Array.isArray(body?.jenis) && body.jenis.length && body.jenis.every(j => ['gudang', 'satuan', 'barang'].includes(j))) return { modul: 'inventory', tulis: true };
  if (/^\/zahir\/(sinkron|hubungkan|cek|impor)/.test(p)) return { modul: 'integrasi', tulis: true };
  if (/^\/pengaturan$/.test(p) && tulis) return { modul: 'settings', tulis: true };
  if (/^\/termin/.test(p)) return { modul: 'termin', tulis };
  if (/^\/(spk|opname)/.test(p)) return { modul: 'subkon', tulis };
  if (/^\/vo/.test(p)) return { modul: 'vo', tulis };
  if (/^\/kasbon/.test(p)) return { modul: 'kasbon', tulis: true };
  if (/^\/jadwal/.test(p)) return { modul: 'jadwal', tulis: true };
  if (/^\/absensi/.test(p)) return { modul: 'absensi', tulis: true };
  if (/^\/alat/.test(p)) return { modul: 'alat', tulis: true };
  if (/^\/cashflow/.test(p)) return { modul: 'cashflow', tulis: false };
  if (/^\/penerimaan/.test(p)) return { modul: 'penerimaan', tulis };
  if (/^\/audit/.test(p)) return { modul: 'audit', tulis: false };
  return null;
}

// ---- tujuan yang diizinkan (cegah SSRF): kredensial hanya dikirim ke server Zahir ----
function normServer(s) {
  s = String(s || '').trim().replace(/\/+$/, '');
  if (!s) throw new Error('Alamat server kosong');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  if (!/^https?:\/\/[\w.-]+(:\d{1,5})?$/i.test(s)) throw new Error('Alamat server tidak valid: ' + s);
  return s;
}
const hostOf = u => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
const isLocalHost = h => h === 'localhost' || /\.local$/.test(h) || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h === '::1' || h === '[::1]';
const EXTRA_HOSTS = String(process.env.ZAHIR_ALLOWED_HOSTS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
const DEFAULT_HOSTS = ['*.zahironline.com', 'zahironline.com', '*.zahirerp.com', 'zahirerp.com'];
const hostAllowed = (h, list) => list.some(p => p.startsWith('*.') ? (h === p.slice(2) || h.endsWith(p.slice(1))) : h === p);
const baseDomain = x => x.split('.').slice(-2).join('.');
const idOf = t => crypto.createHash('sha256').update(String(t)).digest('hex').slice(0, 32);
const LOGIN_OF = new Map();   // token → server tempat login (data hanya boleh diambil dari domain yang sama)
function assertTarget(server, token, opts = {}) {
  const h = hostOf(server);
  if (!h) throw Object.assign(new Error('Alamat server tidak valid'), { status: 400 });
  if (isLocalHost(h)) return server;
  if (opts.login) {
    if (!hostAllowed(h, [...DEFAULT_HOSTS, ...EXTRA_HOSTS]) && opts.allowHost !== true)
      throw Object.assign(new Error(`Alamat ${h} bukan domain Zahir Online dan tidak ada di ZAHIR_ALLOWED_HOSTS.`), { status: 400, needHostOk: true });
    return server;
  }
  const login = token ? LOGIN_OF.get(idOf(token)) : null;
  if (/^http:\/\//i.test(server) && !(login && login.httpOk && login.host === h))
    throw Object.assign(new Error('Alamat server publik harus memakai HTTPS: ' + server), { status: 400 });
  if (login && (login.host === h || (!/^[\d.:]+$/.test(h) && !/^[\d.:]+$/.test(login.host) && baseDomain(h) === baseDomain(login.host)))) return server;
  if (hostAllowed(h, [...DEFAULT_HOSTS, ...EXTRA_HOSTS])) return server;
  throw Object.assign(new Error(`Alamat ${h} tidak diizinkan. Tambahkan lewat ZAHIR_ALLOWED_HOSTS bila ini memang server Zahir Anda.`), { status: 400 });
}
const clientB64 = v => { v = String(v || '').trim() || CONFIGURED_CLIENT; if (!v) return ''; return v.includes(':') ? Buffer.from(v).toString('base64') : v; };
function explain(e, url) {
  const c = e.cause || e; const code = c.code || ''; const host = (() => { try { return new URL(url).host; } catch { return url; } })();
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `Nama server ${host} tidak ditemukan (DNS). Periksa ejaan alamat server.`;
  if (code === 'ECONNREFUSED') return `Koneksi ke ${host} ditolak. Server mati, port salah, atau hanya bisa diakses dari jaringan internal/VPN.`;
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return `Koneksi ke ${host} time-out. Periksa firewall/VPN.`;
  if (/CERT|certificate|self.signed|SSL|TLS/i.test(code + ' ' + c.message)) return `Sertifikat HTTPS ${host} tidak dipercaya (self-signed). Jalankan dengan ZAHIR_INSECURE_TLS=1 atau pakai http://.`;
  return `Tidak bisa menghubungi ${host}: ${c.message || e.message}${code ? ' (' + code + ')' : ''}`;
}
async function zfetch(url, headers = {}, method = 'GET', body) {
  let r;
  try {
    const hdrs = { Accept: 'application/json', 'Content-Language': 'id', ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) };
    for (const k of Object.keys(hdrs)) if (hdrs[k] == null || hdrs[k] === '') delete hdrs[k];
    r = await fetch(url, { method, headers: hdrs, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(Number(process.env.ZAHIR_TIMEOUT_MS) || 600000) });
  } catch (e) { throw Object.assign(new Error(explain(e, url)), { status: 502 }); }
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 2000) }; }
  return { status: r.status, json, headers: r.headers };
}
const LOGIN_HITS = new Map();
function loginThrottled(req, res) {
  const ip = req.ip || req.socket.remoteAddress || '-', now = Date.now(); const arr = (LOGIN_HITS.get(ip) || []).filter(t => now - t < 60000);
  if (arr.length >= 5) { res.status(429).json({ error: 'Terlalu banyak percobaan login. Coba lagi satu menit lagi.' }); LOGIN_HITS.set(ip, arr); return true; }
  arr.push(now); LOGIN_HITS.set(ip, arr); return false;
}

app.get('/version', (req, res) => res.json({ version: APP_VERSION, clientSet: !!CONFIGURED_CLIENT }));
app.get('/auth/pubkey', (req, res) => res.json({ jwk: PUB_JWK }));

app.post('/auth/login', async (req, res) => {
  if (loginThrottled(req, res)) return;
  try {
    let server;
    try { server = assertTarget(normServer(req.body.server), null, { login: true, allowHost: req.body.allowHost === true }); }
    catch (e) { return res.status(e.status || 400).json({ error: e.message, needHostOk: !!e.needHostOk }); }
    const httpPublic = /^http:\/\//i.test(server) && !isLocalHost(hostOf(server));
    if (httpPublic && req.body.allowHttp !== true) return res.status(400).json({ error: 'Alamat server publik memakai http:// (tidak terenkripsi).', needHttpOk: true });
    let password = '';
    if (req.body.password_enc) { try { password = decryptPassword(req.body.password_enc); } catch { return res.status(400).json({ error: 'Password terenkripsi tidak valid (server mungkin baru restart) — muat ulang halaman lalu login lagi' }); } }
    if (!req.body.username || !password) return res.status(400).json({ error: 'Email dan password wajib diisi' });
    const headers = { Authorization: 'Basic ' + Buffer.from(`${req.body.username}:${password}`).toString('base64'), client: clientB64(req.body.client) };
    if (!CONFIGURED_CLIENT && !String(req.body.client || '').trim()) { await muatClientLain(); headers.client = clientB64(''); }   // mungkin baru dipasang Zahir Insight setelah aplikasi ini jalan
    const r = await zfetch(server + '/api/v2/me', headers);
    if (!r.json?.access_token) {
      const msg = r.json?.error?.message || r.json?.message || r.json?.detail?.message || (r.status === 401 ? 'Email / password salah' : 'Token tidak ada di respons');
      const noClient = !String(req.body.client || '').trim() && !CONFIGURED_CLIENT && [400, 401, 403].includes(r.status);
      return res.status(r.status === 200 ? 502 : r.status).json({ error: `Login gagal (HTTP ${r.status}): ${msg}` + (noClient ? ' — periksa email, password, dan alamat server. Bila semuanya sudah benar, buka "Client API" di bawah dan isi client_id:client_secret seperti pada Zahir Insight (cukup sekali, lalu diingat).' : ''), noClient });
    }
    const typed = String(req.body.client || '').trim();
    let clientSaved = false;
    if (typed && !CONFIGURED_CLIENT && /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || '')) {
      try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(CLIENT_FILE, typed + '\n', { mode: 0o600 }); CONFIGURED_CLIENT = typed; clientSaved = true; } catch (e) { console.warn('[client] gagal menyimpan:', e.message); }
    }
    LOGIN_OF.set(idOf(r.json.access_token), { host: hostOf(server), at: Date.now(), httpOk: !!httpPublic });
    res.json({ server, me: r.json, clientSaved, httpOk: !!httpPublic });
  } catch (e) { kirimGalat(req, res, e); }
});

// daftar perusahaan: bentuk balasan berbeda-beda antar server, cari daftarnya di mana pun
const looksCompany = o => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).some(k => /^(id|company_id|uuid)$/i.test(k)) && Object.keys(o).some(k => /(name|nama|company|database|slug|host)/i.test(k));
function companyList(j, depth = 0) {
  if (j == null || depth > 3) return [];
  if (Array.isArray(j)) return j.filter(x => x && typeof x === 'object');
  if (typeof j !== 'object') return [];
  for (const k of ['results', 'data', 'items', 'companies', 'user_companies', 'rows', 'list']) if (k in j) { const l = companyList(j[k], depth + 1); if (l.length) return l; }
  for (const v of Object.values(j)) if (Array.isArray(v) && v.length && v.every(looksCompany)) return v;
  if (looksCompany(j)) return [j];
  for (const v of Object.values(j)) if (v && typeof v === 'object' && !Array.isArray(v)) { const l = companyList(v, depth + 1); if (l.length) return l; }
  return [];
}
app.post('/auth/companies', async (req, res) => {
  try {
    const token = req.body.token; if (!token) return res.status(401).json({ error: 'Belum login' });
    const server = assertTarget(normServer(req.body.server), token);
    const headers = { Authorization: 'Bearer ' + token, client: clientB64(req.body.client) }; const notes = [];
    for (const ep of COMPANY_ENDPOINTS) {
      let r = null, list = [];
      for (const q of ['?per_page=500&sort[company.name]=asc&company[membership][status][$nin]=INACTIVE', '?per_page=500', '']) { r = await zfetch(server + ep + q, headers); list = companyList(r.json); if (r.status !== 200 || list.length) break; }
      if (r.status === 200 && list.length) return res.json({ endpoint: ep, results: list });
      notes.push(`${ep}: HTTP ${r.status}`);
    }
    res.json({ endpoint: null, results: [], notes });
  } catch (e) { kirimGalat(req, res, e); }
});
app.post('/auth/company', async (req, res) => {
  try {
    const { token, id, endpoint } = req.body; if (!token) return res.status(401).json({ error: 'Belum login' });
    const server = assertTarget(normServer(req.body.server), token);
    if (!/^\/api\/v\d+\/[\w\/-]+$/.test(String(endpoint || '/api/v2/user_companies'))) return res.status(400).json({ error: 'Endpoint tidak valid' });
    const r = await zfetch(server + (endpoint || '/api/v2/user_companies') + '/' + encodeURIComponent(id), { Authorization: 'Bearer ' + token, client: clientB64(req.body.client) });
    try { const nt = r.json?.access_token; if (nt && nt !== token) { const prev = LOGIN_OF.get(idOf(token)); LOGIN_OF.set(idOf(nt), prev ? { ...prev, at: Date.now() } : { host: hostOf(server), at: Date.now() }); } } catch {}
    res.status(r.status).json(r.json);
  } catch (e) { kirimGalat(req, res, e); }
});

function zahirHeaders(req) {
  const token = req.get('x-zahir-token'); if (!token) throw Object.assign(new Error('Belum login'), { status: 401 });
  const headers = { Authorization: 'Bearer ' + token, client: clientB64(req.get('x-zahir-client')) };
  const company = req.get('x-zahir-company'); if (company) headers['X-Company-Id'] = company;
  const slug = (req.get('x-zahir-slug') || '').trim(); if (slug) { headers.slug = slug; headers['X-Slug'] = slug; }
  return { headers, slug };
}


const errText = r => (r.json?.error?.detail?.message) || r.json?.error?.message || (typeof r.json?.error === 'string' ? r.json.error : '') || r.json?.message || ('HTTP ' + r.status);
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { kirimGalat(req, res, e); } };
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s));
const sess = req => ({ server: req.body?.server, token: req.body?.token, client: req.body?.client });
const slugOf = v => (typeof v === 'string' && /^(https?:\/\/)?[\w.-]+\.[a-z]{2,}(:\d+)?/i.test(v)) ? v : '';
function pickKey(obj, keys, depth = 0, seen = new Set()) { if (!obj || typeof obj !== 'object' || depth > 4 || seen.has(obj)) return undefined; seen.add(obj); for (const k of keys) if (obj[k] != null && typeof obj[k] !== 'object') return obj[k]; for (const v of Object.values(obj)) { const r = pickKey(v, keys, depth + 1, seen); if (r !== undefined) return r; } return undefined; }
const findSlug = o => slugOf(pickKey(o, ['slug', 'url', 'api_url', 'base_url', 'host', 'domain', 'subdomain']));

// membuka satu perusahaan Zahir (entitas) memakai token login saat ini → { base, headers, slug }
async function openEntity(e, s) {
  if (!s.token) throw bad('Belum login ke Zahir. Login dulu (menu Masuk).', 401);
  const server = assertTarget(normServer(s.server), s.token);
  const cl = clientB64(s.client); let tk = s.token, detail = {};
  let coId = e.company_id;   // id untuk header X-Company-Id
  if (e.company_id) {
    const hd = () => ({ Authorization: 'Bearer ' + tk, client: cl });
    const eps = [...new Set([e.endpoint, ...COMPANY_ENDPOINTS].filter(Boolean))];
    let r = null, lastErr = '';
    // 1) coba langsung dengan id tersimpan; 2) bila tidak ketemu, cari di daftar perusahaan akun ini (cocok id keanggotaan ATAU id perusahaan) lalu coba id-id kandidatnya
    const tried = []; const tryOpen = async (ep, id) => { const x = await zfetch(server + ep + '/' + encodeURIComponent(id), hd()); if (x.status < 300) return x; lastErr = errText(x); tried.push(`${ep}/${String(id).slice(0, 8)}… → HTTP ${x.status}`); return null; };
    r = await tryOpen(eps[0], e.company_id);
    if (!r) {
      outer: for (const ep of eps) {
        const l = await zfetch(server + ep + '?per_page=500', hd()); const items = l.status < 300 ? companyList(l.json) : [];
        if (!l || l.status >= 300) tried.push(`daftar ${ep} → HTTP ${l.status}`); else tried.push(`daftar ${ep}: ${items.length} perusahaan`);
        const it = items.find(x => [x?.id, x?.company?.id, x?.company_id].some(v => v != null && String(v) === String(e.company_id)));
        if (!it) continue;
        for (const cand of [it.id, it.company?.id, it.company_id]) { if (cand == null) continue; r = await tryOpen(ep, cand); if (r) { coId = it.company?.id || it.company_id || cand; break outer; } }
      }
    }
    if (!r) throw bad(`Perusahaan "${e.nama}" tidak bisa dibuka (${lastErr}). Percobaan: ${tried.join('; ') || '-'}. Pastikan Anda login dengan akun yang punya akses ke perusahaan ini (akun yang sama saat daftar perusahaan diambil).`, 502);
    detail = r.json; const nt = detail?.access_token; if (nt && nt !== tk) { const prev = LOGIN_OF.get(idOf(tk)); LOGIN_OF.set(idOf(nt), prev ? { ...prev, at: Date.now() } : { host: hostOf(server), at: Date.now() }); tk = nt; }
  }
  const slug = (findSlug(detail) || e.slug || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const mk = () => { const h = { Authorization: 'Bearer ' + tk, client: cl }; if (coId) h['X-Company-Id'] = coId; if (slug) { h.slug = slug; h['X-Slug'] = slug; } return h; };
  let base = server; let p = await zfetch(`${base}/api/v2/accounts?per_page=1`, mk());
  if (p.status >= 300 && slug && /\./.test(slug)) { const alt = assertTarget(normServer('https://' + slug), tk); const p2 = await zfetch(`${alt}/api/v2/accounts?per_page=1`, mk()); if (p2.status < 300) { base = alt; p = p2; } }
  if (p.status >= 300) throw bad(`Database "${e.nama}" tidak bisa diakses: ${errText(p)}`, 502);
  return { base, headers: mk(), slug };
}

// ---------------- rute: akun, pengguna, ruang ----------------
const needAdmin = req => { if (req.sesi.peran !== 'admin') throw bad('Hanya admin yang boleh melakukan ini.', 403); };
const userOk = u => /^[a-z0-9._-]{3,32}$/.test(u);
const pubUser = x => ({ id: x.pengguna_id ?? x.id, username: x.username, nama: x.nama, peran: x.peran });
async function makeRuang(nama, dbIn, userId) {
  nama = String(nama || '').trim().slice(0, 80); if (!nama) throw bad('Nama data CMS wajib diisi.');
  const dbName = await db.uniqueDbName(nama);   // nama database otomatis dari nama data (di belakang layar)
  await db.createDatabase(dbName);   // database PostgreSQL baru dengan nama itu
  let id;
  try {
    id = (await db.pool.query(`INSERT INTO ruang (nama, schema_name, db_name, dibuat_oleh, trial_mulai) VALUES ($1,'public',$2,$3,now()) RETURNING id`, [nama, dbName, userId])).rows[0].id;
    await db.ensureData({ schema: 'public', db: dbName });   // tabel dibuat di database baru
    await pastikanTrial({ id, db_name: dbName, schema_name: 'public' }, true);   // trial mulai hari ini, dicatat juga di dalam data
  } catch (e) { if (id) await db.pool.query(`DELETE FROM ruang WHERE id = $1`, [id]).catch(() => {}); await db.dropDatabase(dbName).catch(() => {}); throw e; }
  return { id: Number(id), nama, db_name: dbName };
}
// Pendaftaran terbuka: siapa pun yang bisa membuka aplikasi boleh membuat akun sendiri. Semua akun setara; data CMS (ruang) milik pembuatnya
// dan tidak terlihat/terbuka oleh akun lain. DAFTAR=off menutup pendaftaran (mis. setelah semua orang terdaftar).
const DAFTAR_OPEN = !/^(off|tutup|0|false|no)$/i.test(String(process.env.DAFTAR || ''));
const DAFTAR_VERIFIKASI = !/^(off|auto|0|false|no)$/i.test(String(process.env.DAFTAR_VERIFIKASI || ''));
const adaPengguna = async () => !!(await db.pool.query(`SELECT 1 FROM pengguna LIMIT 1`)).rowCount;
const emailOk = s => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
const hpOk = s => /^[+\d][\d\s().-]{5,24}$/.test(s);
// Alamat untuk membuka aplikasi dari komputer lain (seperti Zahir Insight): IP lokal komputer ini + port.
function aksesInfo() {
  const os = require('os'); const sch = (TLS_CERT && TLS_KEY) ? 'https' : 'http'; const lokal = isLoopbackHost(HOST); const alamat = [];
  if (!lokal) for (const [nama, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) { if (a.family !== 'IPv4' || a.internal) continue; if (HOST !== '0.0.0.0' && HOST !== a.address) continue; alamat.push({ nama, ip: a.address, url: `${sch}://${a.address}:${PORT}`, privat: isPrivateAddr(a.address) }); }
  alamat.sort((x, y) => Number(y.privat) - Number(x.privat));
  return { mode: lokal ? 'lokal' : 'jaringan', port: PORT, skema: sch, host: HOST, hostname: os.hostname(), alamat, lokal_url: `${sch}://localhost:${PORT}`, tanpa_enkripsi: sch === 'http' && !lokal, desktop: !!global.KZ_DESKTOP, lan: !lokal, firewall_nama: `Dynamic CMS (port ${PORT})` };
}
// Windows Firewall: cukup baca (tanpa hak admin) apakah aturan masuk untuk port ini sudah ada
function cekFirewall(nama) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise(ok => require('child_process').execFile('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${nama}`], { windowsHide: true, timeout: 6000 }, (err, out) => ok(!err && /Rule Name|Nama Aturan/i.test(String(out)))));
}
app.get('/api/auth/akses', wrap(async (req, res) => { const a = aksesInfo(); a.firewall = a.lan ? await cekFirewall(a.firewall_nama) : null; const ra = req.socket.remoteAddress; if (!req.sesi && !isLoopbackAddr(ra) && !isPrivateAddr(String(ra).replace(/^::ffff:/, ''))) { a.alamat = []; a.hostname = ''; } res.json(a); }));
// Hanya aplikasi desktop, dan hanya dari komputer ini sendiri: izinkan/cabut akses dari komputer lain dan ganti port (aplikasi dimulai ulang).
app.post('/api/auth/akses', wrap(async (req, res) => {
  const hook = global.KZ_DESKTOP; if (!hook) throw bad('Pengaturan ini hanya tersedia di aplikasi desktop. Di server, atur HOST dan PORT lewat environment.', 400);
  if (!isLoopbackAddr(req.socket.remoteAddress)) throw bad('Pengaturan akses hanya bisa diubah dari komputer yang menjalankan aplikasi.', 403);
  const b = req.body || {}; const o = {}; if (typeof b.lan === 'boolean') o.lan = b.lan; if (b.port != null) { const p = Number(b.port); if (!Number.isInteger(p) || p < 1024 || p > 65535) throw bad('Port harus angka 1024–65535.'); o.port = p; }
  if (!Object.keys(o).length) throw bad('Tidak ada perubahan.');
  res.json({ ok: true, mulai_ulang: true }); setTimeout(() => hook.setAkses(o), 300);
}));
app.get('/api/lisensi', wrap(async (req, res) => { res.json(await infoLisensi(req.sesi?.ruang_id)); }));
// tempel kode lisensi di data CMS yang sedang dibuka (hanya pemilik data / admin). Satu kode hanya untuk satu data CMS.
// periksa (pratinjau) atau simpan kode lisensi untuk satu data CMS. Hanya pemilik data itu (atau admin).
async function lisensiUntukRuang(req, rid, kode, simpan) {
  const r = (await db.pool.query(`SELECT id, nama, dibuat_oleh, db_name, schema_name, kode_data FROM ruang WHERE id = $1`, [rid])).rows[0];
  if (!r) throw bad('Data CMS tidak ditemukan.', 404);
  if (!(r.dibuat_oleh === req.sesi.pengguna_id || req.sesi.peran === 'admin')) throw bad(`Hanya pemilik data CMS "${r.nama}" (atau admin) yang bisa menempel kode lisensi.`, 403);
  if (!String(kode || '').trim()) throw bad('Tempel kode aktivasi (DCMS1…) dulu.', 400);
  const v = cekKodeData(LIS.verify(kode, LICENSE_PUB_OVERRIDE || LIS.PUBLIC_KEY_PEM, LIS.deviceId()), r.kode_data);
  if (!v.valid) throw bad(v.alasan, 400);
  const lain = (await db.pool.query(`SELECT nama FROM ruang WHERE lisensi_id = $1 AND id <> $2`, [v.payload.id, rid])).rows[0];
  if (lain) throw bad(`Kode lisensi ${v.payload.id} sudah dipakai di data CMS "${lain.nama}". Satu kode lisensi hanya untuk satu data CMS; minta kode lain ke penyedia Dynamic CMS.`, 409);
  const ringkas = { id: v.payload.id, klien: v.payload.klien, paket: v.payload.paket, berlaku: v.payload.berlaku || null, sisaHari: v.sisaHari, maxUser: v.payload.maxUser || 0, device: v.payload.device || '*', catatan: v.payload.catatan || '', data: v.payload.data || '', namaData: v.payload.namaData || '', kodeData: r.kode_data };
  if (!simpan) return { ruang: r.nama, kode: ringkas };
  await db.pool.query(`UPDATE ruang SET lisensi_kode = $2, lisensi_id = $3, lisensi_diaktifkan = now() WHERE id = $1`, [rid, v.kode, v.payload.id]);
  await db.runIn({ db: r.db_name, schema: r.schema_name }, () => L.catat(null, siapa(req).nama, 'aktifkan lisensi', 'pengaturan', v.payload.id, `${v.payload.klien} · paket ${v.payload.paket}${v.payload.berlaku ? ' · s.d. ' + v.payload.berlaku : ''}`)).catch(() => {});
  return { ok: true, ruang: r.nama, kode: ringkas, lisensi: await infoLisensi(rid),
    pesan: `Langganan aktif untuk data CMS "${r.nama}": ${v.payload.klien}, paket ${v.payload.paket}${v.payload.berlaku ? ` sampai ${tglID(v.payload.berlaku)}` : ''}.` };
}
// tempel kode lisensi di data CMS yang sedang dibuka (Pengaturan → Langganan)
app.post('/api/lisensi/aktivasi', wrap(async (req, res) => {
  const rid = req.sesi?.ruang_id; if (!rid) throw bad('Buka data CMS yang akan diaktifkan dulu.', 409);
  res.json(await lisensiUntukRuang(req, rid, req.body?.kode, true));
}));
// dari daftar data CMS (menu ⋮ → Aktivasi): pratinjau isi kode lalu kirimkan, tanpa harus membuka datanya
app.post('/api/ruang/:id/lisensi/pratinjau', wrap(async (req, res) => { res.json(await lisensiUntukRuang(req, Number(req.params.id), req.body?.kode, false)); }));
app.post('/api/ruang/:id/lisensi', wrap(async (req, res) => { res.json(await lisensiUntukRuang(req, Number(req.params.id), req.body?.kode, true)); }));
app.get('/api/auth/status', wrap(async (req, res) => {
  const punyaUser = await adaPengguna();
  res.json({ daftar: DAFTAR_OPEN, perluVerifikasi: punyaUser && DAFTAR_VERIFIKASI, masuk: !!req.sesi, pengguna: req.sesi ? pubUser(req.sesi) : null, ruang: req.sesi?.ruang_id ? { id: req.sesi.ruang_id, nama: req.sesi.ruang_nama } : null, versi: APP_VERSION });
}));
app.post('/api/auth/daftar', wrap(async (req, res) => {
  if (authThrottled(req)) throw bad('Terlalu banyak permintaan. Coba lagi satu menit lagi.', 429);
  if (!DAFTAR_OPEN) throw bad('Pendaftaran ditutup oleh administrator server.', 403);
  const b = req.body || {}; const u = String(b.username || '').trim().toLowerCase(); const nama = String(b.nama || '').trim().slice(0, 80) || u; const pw = pwFrom(b.password_enc);
  const email = String(b.email || '').trim().toLowerCase().slice(0, 120), hp = String(b.hp || '').trim().slice(0, 30), jabatan = String(b.jabatan || '').trim().slice(0, 80), catatan = String(b.catatan || '').trim().slice(0, 240);
  if (!userOk(u)) throw bad('Username 3–32 karakter: huruf kecil, angka, titik, minus, atau garis bawah.');
  if (email && !emailOk(email)) throw bad('Format email tidak valid.');
  if (hp && !hpOk(hp)) throw bad('Format no. HP / WhatsApp tidak valid.');
  if (pw.length < 8) throw bad('Password minimal 8 karakter.');
  const pertama = !(await adaPengguna());
  const perluVerif = !pertama && DAFTAR_VERIFIKASI;
  const hash = await hashPw(pw); let id;
  try {
    id = (await db.pool.query(
      `INSERT INTO pengguna (username, nama, hash, peran, aktif, email, hp, jabatan, status_daftar, catatan_daftar) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [u, nama, hash, pertama ? 'admin' : 'user', !perluVerif, email, hp, jabatan, perluVerif ? 'menunggu' : 'disetujui', catatan]
    )).rows[0].id;
  } catch (e) { if (e.code === '23505') throw bad('Username sudah dipakai. Pilih username lain.', 409); throw e; }
  if (perluVerif) return res.json({ ok: true, menunggu: true, pesan: 'Registrasi terkirim. Menunggu verifikasi admin / pemilik data CMS sebelum bisa masuk.' });
  await newSession(res, id, null); res.json({ ok: true, menunggu: false });   // setelah daftar akun pertama / mode auto → langsung masuk
}));
app.post('/api/auth/login', wrap(async (req, res) => {
  if (authThrottled(req)) throw bad('Terlalu banyak permintaan. Coba lagi satu menit lagi.', 429);
  const b = req.body || {}; const u = String(b.username || '').trim().toLowerCase(); const k = lockKey(req, u);
  if (appLocked(k)) throw bad('Terlalu banyak percobaan salah. Coba lagi dalam beberapa menit.', 429);
  const pw = pwFrom(b.password_enc); const x = (await db.pool.query(`SELECT * FROM pengguna WHERE username = $1`, [u])).rows[0];
  if (x && x.status_daftar === 'menunggu' && !x.aktif) throw bad('Akun Anda masih menunggu verifikasi & persetujuan admin / pemilik data CMS.', 403);
  if (x && x.status_daftar === 'ditolak') throw bad('Pendaftaran akun Anda ditolak oleh admin.', 403);
  const ok = x && x.aktif && await checkPw(pw, x.hash); if (!ok) { appFail(k); throw bad('Username atau password salah.', 401); }
  APP_FAIL.delete(k);
  await newSession(res, x.id, null); res.json({ ok: true });   // selalu tampilkan daftar data CMS
}));
app.post('/api/auth/logout', wrap(async (req, res) => { if (req.sesi) await db.pool.query(`DELETE FROM sesi WHERE id = $1`, [req.sesi.id]); setCookie(res, ''); res.json({ ok: true }); }));
app.post('/api/auth/password', wrap(async (req, res) => {
  const lama = pwFrom(req.body?.lama_enc), baru = pwFrom(req.body?.baru_enc); if (baru.length < 8) throw bad('Password baru minimal 8 karakter.');
  const x = (await db.pool.query(`SELECT hash FROM pengguna WHERE id = $1`, [req.sesi.pengguna_id])).rows[0];
  if (!(await checkPw(lama, x.hash))) throw bad('Password lama salah.', 400);
  await db.pool.query(`UPDATE pengguna SET hash = $1 WHERE id = $2`, [await hashPw(baru), req.sesi.pengguna_id]);
  await db.pool.query(`DELETE FROM sesi WHERE pengguna_id = $1 AND id <> $2`, [req.sesi.pengguna_id, req.sesi.id]); res.json({ ok: true });
}));
async function milikku(req, id) {   // ruang hanya boleh disentuh pemiliknya (ruang lama tanpa pemilik: admin)
  const r = (await db.pool.query(`SELECT * FROM ruang WHERE id = $1`, [Number(id) || 0])).rows[0];
  if (!r || !(r.dibuat_oleh === req.sesi.pengguna_id || (r.dibuat_oleh == null && req.sesi.peran === 'admin'))) throw bad('Data CMS tidak ditemukan.', 404);
  return r;
}
async function bolehBuka(req, id) {   // pemilik atau anggota data CMS
  const r = (await db.pool.query(`SELECT r.* FROM ruang r WHERE r.id = $1 AND (${AKSES_RUANG.replace(/\$U/g, '$2').replace(/\$A/g, '$3')})`, [Number(id) || 0, req.sesi.pengguna_id, req.sesi.peran === 'admin'])).rows[0];
  if (!r) throw bad('Data CMS tidak ditemukan.', 404); return r;
}
app.get('/api/ruang', wrap(async (req, res) => {
  await db.pruneRuang();
  const rows = (await db.pool.query(`SELECT r.id, r.nama, r.dibuat, r.db_name, r.schema_name, r.terakhir_dibuka, r.trial_mulai, r.lisensi_kode, r.lisensi_diaktifkan, r.kode_data, p.nama AS pembuat, (r.dibuat_oleh IS DISTINCT FROM $1 AND NOT (r.dibuat_oleh IS NULL AND $2)) AS dibagikan FROM ruang r LEFT JOIN pengguna p ON p.id = r.dibuat_oleh WHERE ${AKSES_RUANG.replace(/\$U/g, '$1').replace(/\$A/g, '$2')} ORDER BY r.terakhir_dibuka DESC NULLS LAST, r.id`, [req.sesi.pengguna_id, req.sesi.peran === 'admin'])).rows;
  // ringkasan isi tiap data (jumlah perusahaan, data terakhir diambil) — dibaca paralel dengan batas konkurensi
  const target = rows.slice(0, 60); let idx = 0;
  const worker = async () => {
    while (idx < target.length) {
      const r = target[idx++];
      try { await db.runIn(r, async () => { const a = await db.q(`SELECT (SELECT count(*)::int FROM projects) AS proyek, (SELECT count(*)::int FROM approvals WHERE status = 'Menunggu') AS menunggu, GREATEST((SELECT max(diubah) FROM projects), (SELECT max(diubah) FROM purchase_requests), (SELECT max(diubah) FROM rab_items), (SELECT max(diubah) FROM approvals)) AS diubah`); const z = await db.q(`SELECT v FROM pengaturan WHERE k = 'zahir'`); Object.assign(r, a.rows[0]); r.zahir = z.rows[0] ? z.rows[0].v.nama : ''; }); } catch { r.proyek = null; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, target.length) }, worker));
  for (const r of rows) { const l = statusLangganan(await pastikanTrial(r)); r.langganan = { status: l.status, label: l.label, sisaHari: l.sisaHari, berlaku: l.berlaku || null, paket: l.paket || '', klien: l.klien || '', id: l.id || '', maxUser: l.maxUser || 0, trialMulai: l.trialMulai, trialSampai: l.trialSampai, diaktifkan: l.diaktifkan || null, kodeTidakSah: !!l.kodeTidakSah, kodeData: r.kode_data }; r.bisaLisensi = !r.dibagikan || req.sesi.peran === 'admin'; delete r.lisensi_kode; delete r.trial_mulai; delete r.lisensi_diaktifkan; }
  res.json({ aktif: req.sesi.ruang_id, ruang: rows, trialHari: TRIAL_HARI, deviceId: LIS.deviceId() });
}));
app.post('/api/ruang', wrap(async (req, res) => { const r = await makeRuang(req.body?.nama, req.body?.db, req.sesi.pengguna_id); await db.pool.query(`UPDATE sesi SET ruang_id = $1 WHERE id = $2`, [r.id, req.sesi.id]); await db.pool.query(`UPDATE ruang SET terakhir_dibuka = now() WHERE id = $1`, [r.id]); res.json({ ok: true, id: r.id }); }));
app.post('/api/ruang/pilih', wrap(async (req, res) => {
  const id = Number(req.body?.id); await bolehBuka(req, id);
  await db.pool.query(`UPDATE sesi SET ruang_id = $1 WHERE id = $2`, [id, req.sesi.id]); await db.pool.query(`UPDATE ruang SET terakhir_dibuka = now() WHERE id = $1`, [id]); res.json({ ok: true });
}));
app.put('/api/ruang/:id', wrap(async (req, res) => { await milikku(req, req.params.id); const nama = String(req.body?.nama || '').trim().slice(0, 80); if (!nama) throw bad('Nama wajib diisi.'); await db.pool.query(`UPDATE ruang SET nama = $1 WHERE id = $2`, [nama, req.params.id]); res.json({ ok: true }); }));
app.delete('/api/ruang/:id', wrap(async (req, res) => {
  const r = await milikku(req, req.params.id);
  await db.dropData(r); await db.pool.query(`DELETE FROM ruang WHERE id = $1`, [r.id]); await db.pool.query(`UPDATE sesi SET ruang_id = NULL WHERE ruang_id = $1`, [r.id]); res.json({ ok: true });
}));
app.post('/api/reset', wrap(async (req, res) => {   // hapus SEMUA data CMS milik pengguna ini (data pengguna lain tidak tersentuh)
  if (String(req.body?.konfirmasi || '').trim() !== 'HAPUS SEMUA') throw bad('Ketik HAPUS SEMUA untuk melanjutkan.');
  const x = (await db.pool.query(`SELECT hash FROM pengguna WHERE id = $1`, [req.sesi.pengguna_id])).rows[0];
  if (!(await checkPw(pwFrom(req.body?.password_enc), x.hash))) throw bad('Password salah.', 400);
  for (const r of (await db.pool.query(`SELECT * FROM ruang WHERE dibuat_oleh = $1`, [req.sesi.pengguna_id])).rows) { await db.dropData(r); await db.pool.query(`DELETE FROM ruang WHERE id = $1`, [r.id]); }
  DATAVER++; await db.pool.query(`UPDATE sesi SET ruang_id = NULL WHERE pengguna_id = $1`, [req.sesi.pengguna_id]); res.json({ ok: true });
}));
app.get('/api/pengguna', wrap(async (req, res) => { needAdmin(req); res.json((await db.pool.query(`SELECT id, username, nama, peran, aktif, dibuat FROM pengguna ORDER BY id`)).rows); }));
app.post('/api/pengguna', wrap(async (req, res) => {
  needAdmin(req); const b = req.body || {}; const u = String(b.username || '').trim().toLowerCase(); const pw = pwFrom(b.password_enc);
  if (!userOk(u)) throw bad('Username 3–32 karakter: huruf kecil, angka, titik, minus, atau garis bawah.'); if (pw.length < 8) throw bad('Password minimal 8 karakter.');
  if ((await db.pool.query(`SELECT 1 FROM pengguna WHERE username = $1`, [u])).rowCount) throw bad('Username sudah dipakai.', 409);
  await db.pool.query(`INSERT INTO pengguna (username, nama, hash, peran) VALUES ($1,$2,$3,$4)`, [u, String(b.nama || '').trim().slice(0, 80) || u, await hashPw(pw), b.peran === 'admin' ? 'admin' : 'user']); res.json({ ok: true });
}));
app.put('/api/pengguna/:id', wrap(async (req, res) => {
  needAdmin(req); const id = Number(req.params.id); const b = req.body || {}; const x = (await db.pool.query(`SELECT * FROM pengguna WHERE id = $1`, [id])).rows[0]; if (!x) throw bad('Pengguna tidak ditemukan.', 404);
  const peran = b.peran === 'admin' ? 'admin' : b.peran === 'user' ? 'user' : x.peran; const aktif = typeof b.aktif === 'boolean' ? b.aktif : x.aktif;
  if ((peran !== 'admin' || !aktif) && x.peran === 'admin' && x.aktif && (await db.pool.query(`SELECT count(*)::int AS n FROM pengguna WHERE peran = 'admin' AND aktif AND id <> $1`, [id])).rows[0].n === 0) throw bad('Harus ada minimal satu admin aktif.');
  await db.pool.query(`UPDATE pengguna SET nama = $1, peran = $2, aktif = $3 WHERE id = $4`, [String(b.nama ?? x.nama).trim().slice(0, 80) || x.nama, peran, aktif, id]);
  if (b.password_enc) { const pw = pwFrom(b.password_enc); if (pw.length < 8) throw bad('Password minimal 8 karakter.'); await db.pool.query(`UPDATE pengguna SET hash = $1 WHERE id = $2`, [await hashPw(pw), id]); }
  if (!aktif || b.password_enc) await db.pool.query(`DELETE FROM sesi WHERE pengguna_id = $1`, [id]); res.json({ ok: true });
}));
app.delete('/api/pengguna/:id', wrap(async (req, res) => {
  needAdmin(req); const id = Number(req.params.id); if (id === req.sesi.pengguna_id) throw bad('Tidak bisa menghapus akun sendiri.');
  const x = (await db.pool.query(`SELECT * FROM pengguna WHERE id = $1`, [id])).rows[0]; if (!x) throw bad('Pengguna tidak ditemukan.', 404);
  if (x.peran === 'admin' && x.aktif && (await db.pool.query(`SELECT count(*)::int AS n FROM pengguna WHERE peran = 'admin' AND aktif AND id <> $1`, [id])).rows[0].n === 0) throw bad('Harus ada minimal satu admin aktif.');
  await db.pool.query(`DELETE FROM pengguna WHERE id = $1`, [id]); res.json({ ok: true });
}));

// ================= CMS: modul, approval, stok, dasbor, laporan =================
const L = require('./logika');
const repo = require('./repo');
const LAP = require('./laporan');
const RULES = require('./public/rules');
const ExcelJS = require('exceljs');
const F = require('./fitur');   // VO, termin, subkon, revisi RAB, kurva S, lampiran (mendaftarkan kait ke logika)
const CETAK = require('./cetak');   // cetak dokumen resmi: data, template, kop
const { MODUL, LAPORAN } = require('./public/modul');
const siapa = req => ({ nama: req.sesi.nama || req.sesi.username, username: req.sesi.username, id: req.sesi.pengguna_id });

// ---- pengguna data CMS & rules hak akses per modul ala Zahir Online ----
// Pemilik data CMS (pembuatnya) punya hak Administrator penuh. Anggota mengikuti role preset & matriks modul dari pengaturan k = 'approver'.
const NAMA_AKSES = Object.fromEntries(require('./public/modul').AKSES);
const JENIS_APPROVAL = MODUL.approval.fields.find(f => f[0] === 'docType')[4];
const pemilikData = req => req.sesi.ruang_pemilik === req.sesi.pengguna_id || (req.sesi.ruang_pemilik == null && req.sesi.peran === 'admin');
async function aturApproval() { const r = (await db.q(`SELECT v FROM pengaturan WHERE k = 'approver'`)).rows[0]; return r ? r.v : {}; }
async function hakApproval(req) {
  if (pemilikData(req)) return RULES.normAturan(null, true, JENIS_APPROVAL);
  return RULES.normAturan((await aturApproval())[req.sesi.pengguna_id], false, JENIS_APPROVAL);
}
async function aksesModul(req) {
  if (req._akses) return req._akses;
  return (req._akses = RULES.keAksesRingkas(await hakApproval(req)));
}
async function cekAkses(req, modul, aksi = 'lihat') {
  const h = await hakApproval(req);
  if (!RULES.punya(h, modul, aksi)) {
    const mk = RULES.mapMod(modul);
    const mNama = (RULES.ATURAN_MODUL.find(x => x[0] === mk) || [])[1] || mk;
    const aNama = RULES.AKSI_LABEL[aksi] || aksi;
    throw bad(`Akses ditolak: peran "${h.role}" tidak punya izin "${aNama}" pada modul ${mNama}.`, 403);
  }
  return h;
}
const needPemilik = req => { if (!pemilikData(req)) throw bad('Hanya pemilik data CMS ini yang boleh mengelola pengguna.', 403); };
app.get('/api/tim', wrap(async (req, res) => {
  const rid = req.sesi.ruang_id, atur = await aturApproval();
  const pem = (await db.pool.query(`SELECT p.id, p.username, p.nama, p.email, p.hp, p.jabatan FROM ruang r JOIN pengguna p ON p.id = r.dibuat_oleh WHERE r.id = $1`, [rid])).rows[0] || null;
  const ang = (await db.pool.query(`SELECT p.id, p.username, p.nama, p.email, p.hp, p.jabatan, p.aktif, a.dibuat_di_sini, a.ditambah FROM ruang_anggota a JOIN pengguna p ON p.id = a.pengguna_id WHERE a.ruang_id = $1 ORDER BY a.ditambah, p.id`, [rid])).rows
    .map(x => { const h = RULES.normAturan(atur[x.id], false, JENIS_APPROVAL); return { ...x, approval: h, akses: RULES.keAksesRingkas(h) }; });
  const pendaftar = pemilikData(req) ? (await db.pool.query(`SELECT id, username, nama, email, hp, jabatan, catatan_daftar, dibuat FROM pengguna WHERE status_daftar = 'menunggu' ORDER BY dibuat ASC, id ASC`)).rows : [];
  res.json({ pemilik: pem, anggota: ang, pendaftar, kelola: pemilikData(req), saya: req.sesi.pengguna_id, jenis: JENIS_APPROVAL, modul: require('./public/modul').AKSES, modulMeta: RULES.ATURAN_MODUL, aksiLabel: RULES.AKSI_LABEL, presets: RULES.PRESET_ROLE });
}));
const bersihHak = (b, akses) => RULES.bersihAturan({ ...(b || {}), ...(akses && !b?.modul ? { akses } : {}) }, JENIS_APPROVAL);
async function simpanHak(id, hak) { const atur = await aturApproval(); atur[id] = hak; await db.q(`INSERT INTO pengaturan (k, v) VALUES ('approver', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [atur]); }
app.post('/api/tim', wrap(async (req, res) => {
  needPemilik(req); await cekKuotaUser(req); const b = req.body || {}, rid = req.sesi.ruang_id;
  const u = String(b.username || '').trim().toLowerCase(); if (!userOk(u)) throw bad('Username 3–32 karakter: huruf kecil, angka, titik, minus, atau garis bawah.');
  const email = String(b.email || '').trim().toLowerCase().slice(0, 120), hp = String(b.hp || '').trim().slice(0, 30), jabatan = String(b.jabatan || '').trim().slice(0, 80);
  if (email && !emailOk(email)) throw bad('Format email tidak valid.');
  if (hp && !hpOk(hp)) throw bad('Format no. HP tidak valid.');
  let x = (await db.pool.query(`SELECT * FROM pengguna WHERE username = $1`, [u])).rows[0], baru = false;
  if (x && x.id === req.sesi.pengguna_id) throw bad('Itu akun Anda sendiri (pemilik data).');
  if (!x) {   // akun baru
    const pw = b.password_enc ? pwFrom(b.password_enc) : ''; if (pw.length < 8) throw bad('Password minimal 8 karakter.');
    const nama = String(b.nama || '').trim().slice(0, 80); if (!nama) throw bad('Nama wajib diisi.');
    x = (await db.pool.query(`INSERT INTO pengguna (username, nama, hash, peran, email, hp, jabatan, status_daftar) VALUES ($1,$2,$3,'user',$4,$5,$6,'disetujui') RETURNING *`, [u, nama, await hashPw(pw), email, hp, jabatan])).rows[0]; baru = true;
  } else if (b.password_enc) throw bad(`Username ${u} sudah terdaftar. Kosongkan password untuk menambahkan akun yang sudah ada ini ke data CMS.`, 409);
  const ada = (await db.pool.query(`INSERT INTO ruang_anggota (ruang_id, pengguna_id, dibuat_di_sini) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1`, [rid, x.id, baru])).rowCount;
  if (!ada) throw bad(`${x.nama} sudah menjadi pengguna data CMS ini.`, 409);
  await simpanHak(x.id, bersihHak(b.approval, b.akses)); await L.catat(db, siapa(req).nama, 'tambah pengguna', 'pengguna', u, baru ? 'akun baru' : 'akun yang sudah ada');
  res.json({ ok: true, pesan: baru ? `Akun ${u} dibuat dan bisa membuka data CMS ini.` : `${x.nama} (${u}) sekarang bisa membuka data CMS ini.` });
}));
app.post('/api/tim/terima/:id', wrap(async (req, res) => {
  needPemilik(req); await cekKuotaUser(req); const id = Number(req.params.id), b = req.body || {}, rid = req.sesi.ruang_id;
  const u = (await db.pool.query(`SELECT id, username, nama, email, hp, jabatan, status_daftar FROM pengguna WHERE id = $1`, [id])).rows[0];
  if (!u || u.status_daftar !== 'menunggu') throw bad('Pendaftaran tidak ditemukan atau sudah diproses.', 404);
  const nama = b.nama != null && String(b.nama).trim() ? String(b.nama).trim().slice(0, 80) : u.nama;
  const email = b.email != null ? String(b.email).trim().toLowerCase().slice(0, 120) : u.email;
  const hp = b.hp != null ? String(b.hp).trim().slice(0, 30) : u.hp;
  const jabatan = b.jabatan != null ? String(b.jabatan).trim().slice(0, 80) : u.jabatan;
  if (email && !emailOk(email)) throw bad('Format email tidak valid.');
  if (hp && !hpOk(hp)) throw bad('Format no. HP tidak valid.');
  await db.pool.query(`UPDATE pengguna SET aktif = true, status_daftar = 'disetujui', nama = $2, email = $3, hp = $4, jabatan = $5 WHERE id = $1`, [id, nama, email, hp, jabatan]);
  await db.pool.query(`INSERT INTO ruang_anggota (ruang_id, pengguna_id, dibuat_di_sini) VALUES ($1,$2,true) ON CONFLICT (ruang_id, pengguna_id) DO NOTHING`, [rid, id]);
  await simpanHak(id, bersihHak(b.approval, b.akses));
  await L.catat(db, siapa(req).nama, 'setujui pendaftaran', 'pengguna', u.username, `${nama}${jabatan ? ' · ' + jabatan : ''}`);
  res.json({ ok: true, pesan: `Pendaftaran ${nama} (@${u.username}) disetujui dan ditambahkan ke data CMS.` });
}));
app.post('/api/tim/tolak/:id', wrap(async (req, res) => {
  needPemilik(req); const id = Number(req.params.id);
  const r = (await db.pool.query(`UPDATE pengguna SET aktif = false, status_daftar = 'ditolak' WHERE id = $1 AND status_daftar = 'menunggu' RETURNING username, nama`, [id])).rows[0];
  if (!r) throw bad('Pendaftaran tidak ditemukan atau sudah diproses.', 404);
  await db.pool.query(`DELETE FROM sesi WHERE pengguna_id = $1`, [id]);
  await L.catat(db, siapa(req).nama, 'tolak pendaftaran', 'pengguna', r.username, r.nama);
  res.json({ ok: true, pesan: `Pendaftaran ${r.nama} (@${r.username}) ditolak.` });
}));
app.put('/api/tim/:id', wrap(async (req, res) => {
  needPemilik(req); const id = Number(req.params.id), b = req.body || {}, rid = req.sesi.ruang_id;
  const a = (await db.pool.query(`SELECT a.*, p.username, p.nama FROM ruang_anggota a JOIN pengguna p ON p.id = a.pengguna_id WHERE a.ruang_id = $1 AND a.pengguna_id = $2`, [rid, id])).rows[0]; if (!a) throw bad('Pengguna tidak ditemukan di data CMS ini.', 404);
  if (b.approval || b.akses) { const lama = (await aturApproval())[id] || {}; await simpanHak(id, bersihHak(b.approval || lama, b.akses || lama.akses)); }
  if (a.dibuat_di_sini) {   // akun yang dibuat dari data ini: nama, kontak & password boleh diatur pemilik
    if (b.nama != null && String(b.nama).trim()) await db.pool.query(`UPDATE pengguna SET nama = $1 WHERE id = $2`, [String(b.nama).trim().slice(0, 80), id]);
    if (b.email != null) { const em = String(b.email).trim().toLowerCase().slice(0, 120); if (em && !emailOk(em)) throw bad('Format email tidak valid.'); await db.pool.query(`UPDATE pengguna SET email = $1 WHERE id = $2`, [em, id]); }
    if (b.hp != null) { const h = String(b.hp).trim().slice(0, 30); if (h && !hpOk(h)) throw bad('Format no. HP tidak valid.'); await db.pool.query(`UPDATE pengguna SET hp = $1 WHERE id = $2`, [h, id]); }
    if (b.jabatan != null) await db.pool.query(`UPDATE pengguna SET jabatan = $1 WHERE id = $2`, [String(b.jabatan).trim().slice(0, 80), id]);
    if (typeof b.aktif === 'boolean') { await db.pool.query(`UPDATE pengguna SET aktif = $1 WHERE id = $2`, [b.aktif, id]); if (!b.aktif) await db.pool.query(`DELETE FROM sesi WHERE pengguna_id = $1`, [id]); }
    if (b.password_enc) { const pw = pwFrom(b.password_enc); if (pw.length < 8) throw bad('Password minimal 8 karakter.'); await db.pool.query(`UPDATE pengguna SET hash = $1 WHERE id = $2`, [await hashPw(pw), id]); await db.pool.query(`DELETE FROM sesi WHERE pengguna_id = $1`, [id]); }
  } else if (b.password_enc || b.nama != null || typeof b.aktif === 'boolean') throw bad(`Akun ${a.username} tidak dibuat dari data CMS ini; nama dan password-nya hanya bisa diubah pemilik akun.`, 403);
  await L.catat(db, siapa(req).nama, 'ubah pengguna', 'pengguna', a.username); res.json({ ok: true, pesan: `Pengaturan ${a.nama} disimpan.` });
}));
app.delete('/api/tim/:id', wrap(async (req, res) => {
  needPemilik(req); const id = Number(req.params.id), rid = req.sesi.ruang_id;
  const a = (await db.pool.query(`DELETE FROM ruang_anggota WHERE ruang_id = $1 AND pengguna_id = $2 RETURNING *`, [rid, id])).rows[0]; if (!a) throw bad('Pengguna tidak ditemukan di data CMS ini.', 404);
  await db.pool.query(`UPDATE sesi SET ruang_id = NULL WHERE pengguna_id = $1 AND ruang_id = $2`, [id, rid]);
  const atur = await aturApproval(); delete atur[id]; await db.q(`INSERT INTO pengaturan (k, v) VALUES ('approver', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [atur]);
  // akun yang dibuat khusus dari data ini dan tidak dipakai di data lain → dihapus sekalian
  const u = (await db.pool.query(`SELECT username FROM pengguna WHERE id = $1`, [id])).rows[0]?.username || id;
  if (a.dibuat_di_sini && !(await db.pool.query(`SELECT 1 FROM ruang_anggota WHERE pengguna_id = $1 UNION SELECT 1 FROM ruang WHERE dibuat_oleh = $1`, [id])).rowCount) await db.pool.query(`DELETE FROM pengguna WHERE id = $1 AND peran <> 'admin'`, [id]);
  await L.catat(db, siapa(req).nama, 'hapus pengguna', 'pengguna', String(u)); res.json({ ok: true });
}));
const N = L.N;

// ---- cadangan (backup) & pemulihan: hanya pemilik data CMS ----
const CAD = require('./cadangan');
const ruangAktif = async req => (await db.pool.query(`SELECT * FROM ruang WHERE id = $1`, [req.sesi.ruang_id])).rows[0];
const needPemilikCad = req => { if (!pemilikData(req)) throw bad('Hanya pemilik data CMS ini yang boleh membuat, mengunduh, atau memulihkan cadangan.', 403); };
app.get('/api/cadangan', wrap(async (req, res) => { needPemilikCad(req); const r = await ruangAktif(req); res.json({ ...CAD.info(), daftar: CAD.daftar(r) }); }));
app.post('/api/cadangan', wrap(async (req, res) => { needPemilikCad(req); const r = await ruangAktif(req); const nama = await CAD.buat(r); await L.catat(db, siapa(req).nama, 'buat cadangan', 'cadangan', nama); res.json({ nama, pesan: 'Cadangan dibuat: ' + nama }); }));
app.get('/api/cadangan/:nama', wrap(async (req, res) => {
  needPemilikCad(req); const f = CAD.berkas(await ruangAktif(req), req.params.nama);
  await L.catat(db, siapa(req).nama, 'unduh cadangan', 'cadangan', req.params.nama);
  res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Disposition', `attachment; filename="${req.params.nama}"`); fs.createReadStream(f).pipe(res);
}));
// pulihkan → selalu ke data CMS BARU milik pengguna ini. Sumber: file cadangan otomatis data yang sedang dibuka ({ sumber }), atau unggahan file (octet-stream).
async function pulihkanKeRuangBaru(req, file, nama) {
  nama = String(nama || '').trim().slice(0, 80); if (!nama) throw bad('Nama data CMS baru wajib diisi.');
  CAD.cekFile(file);
  const dbName = await db.uniqueDbName(nama); await db.createDatabase(dbName); let id;
  try {
    await CAD.pulihkan(file, dbName);
    id = (await db.pool.query(`INSERT INTO ruang (nama, schema_name, db_name, dibuat_oleh) VALUES ($1,'public',$2,$3) RETURNING id`, [nama, dbName, req.sesi.pengguna_id])).rows[0].id;
    await pastikanTrial({ id, db_name: dbName, schema_name: 'public' }, true);   // trial mengikuti tanggal di dalam cadangan
    await db.runIn({ db: dbName, schema: 'public' }, () => L.catat(null, siapa(req).nama, 'pulihkan dari cadangan', 'cadangan', path.basename(file)));
  } catch (e) { if (id) await db.pool.query(`DELETE FROM ruang WHERE id = $1`, [id]).catch(() => {}); await db.dropDatabase(dbName).catch(() => {}); throw e; }
  return { id: Number(id), nama, pesan: `Cadangan dipulihkan sebagai data CMS baru "${nama}".` };
}
app.post('/api/ruang/pulihkan', express.raw({ type: 'application/octet-stream', limit: '1gb' }), wrap(async (req, res) => {
  if (Buffer.isBuffer(req.body)) {   // unggahan file
    if (!req.body.length) throw bad('File cadangan kosong.');
    const tmp = path.join(os.tmpdir(), `dcms-pulih-${process.pid}-${Date.now()}.dump`); fs.writeFileSync(tmp, req.body);
    try { res.json(await pulihkanKeRuangBaru(req, tmp, decodeURIComponent(String(req.get('x-nama-data') || '')))); } finally { fs.rmSync(tmp, { force: true }); }
    return;
  }
  if (!req.sesi.ruang_id) throw bad('Pilih data CMS sumber dulu.', 409);
  if (!pemilikData(req)) throw bad('Hanya pemilik data CMS ini yang boleh memulihkan cadangannya.', 403);
  const f = CAD.berkas(await ruangAktif(req), req.body?.sumber); res.json(await pulihkanKeRuangBaru(req, f, req.body?.nama));
}));

app.get('/api/boot', wrap(async (req, res) => {
  const set = await L.pengaturan(db);
  const z = (await db.q(`SELECT k, v FROM pengaturan WHERE k IN ('zahir','zahir_sinkron','receipt_sinkron','proyek_tarik')`)).rows; const zv = Object.fromEntries(z.map(x => [x.k, x.v]));
  const master = await repo.masterCounts(db);
  const menunggu = (await db.q(`SELECT count(*)::int AS n FROM approvals WHERE status = 'Menunggu'`)).rows[0].n;
  const menungguDaftar = pemilikData(req) ? (await db.pool.query(`SELECT count(*)::int AS n FROM pengguna WHERE status_daftar = 'menunggu'`)).rows[0].n : 0;
  res.json({ pengaturan: set, zahir: zv.zahir || null, sinkron: zv.zahir_sinkron || {}, receiptSinkron: zv.receipt_sinkron || null, proyekTarik: zv.proyek_tarik || null, master, menunggu, menungguDaftar, lisensi: await infoLisensi(req.sesi.ruang_id), pengguna: { ...pubUser(req.sesi), pemilik: pemilikData(req), hak: await hakApproval(req), akses: await aksesModul(req) }, ruang: { id: req.sesi.ruang_id, nama: req.sesi.ruang_nama }, versi: APP_VERSION });
}));
app.get('/api/pengaturan', wrap(async (req, res) => { await cekAkses(req, 'settings', 'lihat'); res.json(await L.pengaturan(db)); }));
app.put('/api/pengaturan', wrap(async (req, res) => {
  await cekAkses(req, 'settings', 'ubah');
  const b = req.body || {}, cur = await L.pengaturan(db); const v = { ...cur };
  if (b.companyName != null) v.companyName = String(b.companyName).trim().slice(0, 120);
  if (b.currency != null) v.currency = ['IDR', 'USD'].includes(b.currency) ? b.currency : 'IDR';
  if (b.defaultApprover != null) v.defaultApprover = String(b.defaultApprover).trim().slice(0, 80);
  for (const k of ['warningAt', 'criticalAt']) if (b[k] != null) { const x = Number(b[k]); if (!(x >= 1 && x <= 200)) throw bad('Ambang peringatan harus 1–200%.'); v[k] = x; }
  if (v.warningAt > v.criticalAt) throw bad('Ambang peringatan harus lebih kecil dari ambang kritis.');
  if (b.strictBudget != null) v.strictBudget = !!b.strictBudget;
  for (const k of ['tingkat2', 'tingkat3']) if (b[k] != null) { const x = Number(b[k]) || 0; if (x < 0) throw bad('Batas approval bertingkat tidak boleh negatif.'); v[k] = x; }
  if (v.tingkat2 > 0 && v.tingkat3 > 0 && v.tingkat3 <= v.tingkat2) throw bad('Batas approval tingkat 3 harus lebih besar dari batas tingkat 2.');
  if (b.akunPendapatan != null) v.akunPendapatan = String(b.akunPendapatan).trim().slice(0, 60);
  if (b.akunBiaya != null) v.akunBiaya = String(b.akunBiaya).replace(/[^\d,\s]/g, '').slice(0, 60) || '5,6,7,9';
  if (b.poGudang != null) { v.poGudang = String(b.poGudang).trim().slice(0, 120); const gz = (await db.q(`SELECT nama FROM master_warehouses`)).rows.map(x => x.nama); if (v.poGudang && gz.length && !gz.includes(v.poGudang)) throw bad(`Gudang "${v.poGudang}" tidak ada di Zahir.`); }
  for (const k of ['nomorPR', 'nomorPO']) if (b[k] != null) v[k] = L.cekPola(b[k]) || (k === 'nomorPR' ? 'PR-{####}' : 'PO-{####}');
  await db.q(`INSERT INTO pengaturan (k, v) VALUES ('umum', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [v]);
  await L.catat(db, siapa(req).nama, 'ubah pengaturan'); res.json(v);
}));
// nomor PR / PO berikutnya menurut pola di Pengaturan (diisi otomatis di form, bisa diganti)
app.get('/api/nomor/:jenis', wrap(async (req, res) => { if (!['pr', 'po'].includes(req.params.jenis)) throw bad('Jenis nomor tidak dikenal.', 404); const tgl = /^\d{4}-\d{2}-\d{2}$/.test(req.query.tgl || '') ? req.query.tgl : undefined; res.json({ nomor: await L.nomorBerikut(db, req.params.jenis, tgl) }); }));
// ?hal= → satu halaman dari SQL (filter/urut/total di server) untuk modul yang barisnya bisa sangat banyak; tanpa ?hal= → seluruh daftar (perilaku lama)
app.get('/api/m/:modul', wrap(async (req, res) => {
  await cekAkses(req, req.params.modul, 'lihat');
  const q = req.query; if (q.hal != null && L.HAL_MODUL[req.params.modul]) return res.json(await L.daftarHal(req.params.modul, { hal: q.hal, per: q.per, q: String(q.q || ''), proyek: String(q.proyek || ''), status: String(q.status || ''), urut: String(q.urut || ''), arah: String(q.arah || ''), semua: q.semua === '1' }));
  res.json(await cachedRead(req, `m:${req.params.modul}`, () => L.daftar(req.params.modul)));
}));
app.post('/api/m/:modul', (req, res, next) => req.params.modul === 'project' ? next('route') : next(), wrap(async (req, res) => { await cekAkses(req, req.params.modul, 'tambah'); res.json(await L.simpan(req.params.modul, req.body || {}, siapa(req))); }));
app.put('/api/m/:modul/:id', (req, res, next) => req.params.modul === 'project' ? next('route') : next(), wrap(async (req, res) => { await cekAkses(req, req.params.modul, 'ubah'); res.json(await L.simpan(req.params.modul, req.body || {}, siapa(req), req.params.id)); }));
app.delete('/api/m/:modul/:id', wrap(async (req, res) => { if (!MODUL[req.params.modul]) throw bad('Modul tidak dikenal.', 404); await cekAkses(req, req.params.modul, 'hapus'); await L.hapus(req.params.modul, req.params.id, siapa(req)); res.json({ ok: true }); }));
app.post('/api/approval/:id/putus', wrap(async (req, res) => { const hak = await cekAkses(req, 'approval', 'proses'); res.json(await L.putuskan(req.params.id, req.body?.setuju === true, { ...siapa(req), hak }, req.body?.catatan)); }));
// penerimaan barang / BAPP jasa dari PO (boleh diakses dari modul Purchase Order maupun Penerimaan Barang)
async function cekAksesTerima(req, aksi) {
  const h = await hakApproval(req);
  if (RULES.punya(h, 'po', aksi) || RULES.punya(h, 'penerimaan', aksi)) return h;
  return cekAkses(req, 'po', aksi);
}
app.get('/api/grn/:prId', wrap(async (req, res) => { await cekAksesTerima(req, 'lihat'); res.json(await L.infoTerima(req.params.prId)); }));
app.post('/api/grn/:prId', wrap(async (req, res) => { await cekAksesTerima(req, 'proses'); res.json(await L.terimaBarang(req.params.prId, req.body || {}, siapa(req))); }));
app.delete('/api/grn/:prId/:id', wrap(async (req, res) => { await cekAksesTerima(req, 'hapus'); res.json(await L.batalTerima(req.params.id, siapa(req))); }));
app.get('/api/stok/jejak', wrap(async (req, res) => { await cekAkses(req, 'inventory', 'lihat'); res.json(await L.jejakBarang({ material: req.query.material, kode: req.query.kode, proyek: req.query.proyek })); }));
app.post('/api/stok', wrap(async (req, res) => { await cekAkses(req, 'inventory', 'tambah'); res.json(await L.gerakStok(req.body || {}, siapa(req))); }));
app.get('/api/dasbor', wrap(async (req, res) => { await cekAkses(req, 'dashboard', 'lihat'); const p = String(req.query.proyek || '').slice(0, 60); res.json(await cachedRead(req, `dasbor:${p}`, () => L.dasbor(p))); }));
// ringkasan nilai budget proyek untuk form RAB / PR / PO (estimasi biaya, total RAB, komitmen PR + PO)
app.get('/api/budget/:proyek', wrap(async (req, res) => res.json(await L.infoBudget(req.params.proyek, { kecualiPR: String(req.query.kecualiPR || ''), kecualiRab: String(req.query.kecualiRab || '') }))));
app.get('/api/laporan/:jenis', wrap(async (req, res) => { await cekAkses(req, 'reports', 'lihat'); if (!LAPORAN.some(x => x[0] === req.params.jenis)) throw bad('Laporan tidak dikenal.', 404); res.json(await cachedRead(req, `lap:${req.params.jenis}`, () => L.laporan(req.params.jenis))); }));
app.get('/api/jejak', wrap(async (req, res) => {
  const n = Math.min(500, Number(req.query.n) || 150), dari = Math.max(0, Number(req.query.dari) || 0), cari = String(req.query.q || '').slice(0, 100);
  const p = [n, dari]; let w = ''; if (cari) { p.push('%' + cari.replace(/[\\%_]/g, m => '\\' + m) + '%'); w = `WHERE x::text ILIKE $3`; } if (req.query.gagal === '1') w += (w ? ' AND' : 'WHERE') + ' NOT ok';
  res.json((await db.q(`SELECT * FROM jejak x ${w} ORDER BY waktu DESC, id DESC LIMIT $1 OFFSET $2`, p)).rows);
}));

// ================= Integrasi Zahir =================
// Token Zahir dari browser (header x-zahir-server/token/client). Perusahaan Zahir yang terhubung disimpan per data CMS.
const zsess = req => ({ server: req.get('x-zahir-server') || '', token: req.get('x-zahir-token') || '', client: req.get('x-zahir-client') || '' });
const ZCTX = new Map();   // konteks perusahaan yang sudah dibuka: token+perusahaan → { base, headers, slug } (10 menit)
async function ikatan() { return (await db.q(`SELECT v FROM pengaturan WHERE k = 'zahir'`)).rows[0]?.v || null; }
async function bukaZahir(req, b) {
  b = b || await ikatan(); if (!b) throw bad('Data CMS ini belum terhubung ke perusahaan Zahir. Buka menu Integrasi Zahir.', 409);
  const s = zsess(req); if (!s.token) throw Object.assign(bad('Masuk ke Zahir dulu untuk melanjutkan.', 401), { zahirLogin: true });
  if (hostOf(normServer(s.server)) !== hostOf(b.server)) throw Object.assign(bad(`Akun Zahir yang sedang masuk ada di ${hostOf(s.server)}, sedangkan data ini terhubung ke ${hostOf(b.server)}. Masuk ke server yang benar.`, 401), { zahirLogin: true });
  const k = idOf(s.token) + '|' + b.company_id + '|' + b.slug; const c = ZCTX.get(k);
  if (c && Date.now() - c.at < 600000) return c.ctx;
  try { const ctx = await openEntity({ company_id: b.company_id, endpoint: b.endpoint, slug: b.slug, nama: b.nama }, s); ZCTX.set(k, { at: Date.now(), ctx }); if (ZCTX.size > 200) ZCTX.clear(); return ctx; }
  catch (e) { if (e.status === 401) e.zahirLogin = true; throw e; }
}
const zwrap = fn => wrap(async (req, res) => { try { await fn(req, res); } catch (e) { if (e.zahirLogin && !res.headersSent) return res.status(401).json({ error: e.message, zahirLogin: true }); throw e; } });
async function zList(ctx, ep, maxPage = 60, extra = {}, diag = null) {
  if (Array.isArray(ep)) { let err; for (const e of ep) { try { return await zList(ctx, e, maxPage, extra, diag); } catch (x) { err = x; if (!/HTTP 404|not found|tidak ditemukan/i.test(x.message)) throw x; } } throw err; }
  const out = []; let first = null; const per = Number(extra.per_page) || 200;
  for (let page = 1; page <= maxPage; page++) {
    const qs = new URLSearchParams({ ...extra, ...(page > 1 ? { page } : {}), per_page: per });
    const url = `${ctx.base}${ep}?${qs}`;
    const r = await zfetch(url, ctx.headers);
    if (page === 1 && diag) Object.assign(diag, { url, status: r.status, preview: JSON.stringify(r.json ?? r.text ?? null).slice(0, 400) });
    if (r.status >= 300) throw bad(`${ep}: ${errText(r)}`, r.status === 401 ? 401 : 502);
    const rows = LAP.listOf(r.json); const sig = rows.length ? JSON.stringify(rows[0]).slice(0, 200) : '';
    if (page > 1 && sig && sig === first) break; if (page === 1) first = sig;
    out.push(...rows); const pc = r.json?.page_context || r.json?.meta || {}; const tp = Number(pc.total_pages || pc.last_page) || 0;
    if (!rows.length || (tp ? page >= tp : rows.length < per)) break;
  }
  return out;
}
const teks = v => v == null ? '' : typeof v === 'object' ? String(v.name ?? v.code ?? '') : String(v);
const angkaPertama = (...v) => { for (const x of v) if (x != null && x !== '' && Number.isFinite(Number(x))) return Number(x); return null; };
const boolPertama = (...v) => v.find(x => typeof x === 'boolean');
const bendera = (x, re) => { for (const [k, v] of Object.entries(x || {})) if (!/portal/i.test(k) && re.test(k) && typeof v === 'boolean') return v; const t = [x?.type, x?.types, x?.contact_type, x?.classification].flat().filter(Boolean).map(v => typeof v === 'object' ? (v.name || v.code || '') : v).join(' '); return t ? re.test(t.toLowerCase()) : null; };
const MASTER = {
  // proyek: dibuat di CMS lalu dikirim ke Zahir, dan proyek yang dibuat di Zahir ditarik ke CMS (tarikProyekZahir). Status proyek Zahir dibaca sebagai pilihan.
  status: { ep: '/api/v2/project_statuses', query: { is_active: 'true', 'isort[name]': '1' }, map: x => ({ data: { ket: x.description || '', aktif: x.is_active !== false } }) },
  akun: { ep: '/api/v2/accounts', map: x => ({ data: { tipe: teks(x.account_type || x.type || x.category || x.classification), induk: x.is_parent === true || x.is_header === true } }) },
  gudang: { ep: '/api/v2/warehouses', map: () => ({ data: {} }) },
  satuan: { ep: '/api/v2/units', map: () => ({ data: {} }) },   // satuan Zahir; jasa memakai satuan "Pcs" bawaan
  // kelompok produk: saklar is_tracked_as_inventory / is_purchasable / is_salable + default_account{inventory, partial_deliveries, partial_receipts, cogs, purchases_return, sales, sales_return}
  // pajak (/api/v2/taxes): tarif %, berlaku untuk pembelian (purchases.is_applicable) / penjualan
  pajak: { ep: '/api/v2/taxes', opsional: true, map: x => ({ data: { rate: N(x.rate), beli: x.purchases?.is_applicable !== false, jual: x.sales?.is_applicable !== false, aktif: x.is_active !== false,
    akun: { beli: x.purchases?.account?.id ? { id: String(x.purchases.account.id), code: String(x.purchases.account.code || ''), name: String(x.purchases.account.name || '') } : null } } }) },
  kelompok: { ep: '/api/v2/product_categories', opsional: true, query: { 'isort[name]': '1' }, map: x => ({ data: { stok: x.is_tracked_as_inventory !== false, beli: x.is_purchasable !== false, jual: x.is_salable !== false, aktif: x.is_active !== false,
    akun: Object.fromEntries(Object.entries(x.default_account || {}).filter(([, v]) => v && v.id).map(([k, v]) => [k, { id: String(v.id), code: String(v.code_formatted || v.code || ''), name: String(v.name || '') }])) } }) },
  // bentuk /api/v2/products: code, name, unit{id,name}, unit_cost, minimum_stock, category{name}, is_tracked_as_inventory, is_service, is_active
  barang: { ep: '/api/v2/products', map: x => ({ data: { unit: teks(x.unit || x.default_unit) || x.unit_name || '', unit_id: x.unit?.id || x.default_unit?.id || null,
    harga: angkaPertama(x.purchase_price, x.buy_price, N(x.unit_cost) > 0 ? x.unit_cost : null, x.cost, x.price?.purchase), stok: angkaPertama(x.quantity, x.stock, x.qty_on_hand, x.quantity_on_hand, x.stock_quantity, x.inventory?.quantity),
    kategori: teks(x.category || x.product_category), minStok: angkaPertama(x.minimum_stock, x.min_stock) ?? 0, persediaan: x.is_tracked_as_inventory !== false && x.is_service !== true, aktif: x.is_active !== false } }) },
  kontak: { ep: '/api/v2/contacts', maxPage: 250, query: { is_active: 'true', per_page: '20' }, map: x => ({ data: {
    vendor: boolPertama(x.is_supplier, x.is_vendor, x.supplier, x.vendor) ?? bendera(x, /(vendor|supplier|pemasok)/),
    pelanggan: boolPertama(x.is_customer, x.customer) ?? bendera(x, /(customer|pelanggan)/),
    karyawan: boolPertama(x.is_employee, x.employee, x.is_salesman) ?? bendera(x, /(employee|karyawan|pegawai|salesman)/) } }) },
};
// Inventory & Material = barang Zahir yang dilacak sebagai persediaan (bukan jasa, aktif). Item baru masuk ke gudang bawaan dengan stok 0;
// item yang sudah ada diperbarui kode, satuan, kategori, dan stok minimum dari Zahir. Nama material tidak diganti karena dipakai sebagai kunci RAB.
async function sinkronInventori(c, buat = true) {
  const set = await L.pengaturan(c); const barang = await repo.listMaster(c, 'barang');
  const gz = (await c.query(`SELECT nama FROM master_warehouses ORDER BY nama`)).rows.map(x => x.nama);
  const gud0 = gz[0];
  const gudang = gz.includes(String(set.poGudang || '').trim()) ? String(set.poGudang).trim() : gud0;   // gudang mengikuti Zahir
  if (!gudang) return { baru: 0, ubah: 0, nonaktif: 0 };   // gudang Zahir belum disinkronkan: jangan buat gudang karangan
  const inv = (await c.query(`SELECT * FROM inventory_items FOR UPDATE`)).rows.map(r => repo.toLegacyRow('inventory', repo.rowToDoc('inventory', r)));
  let baru = 0, ubah = 0, nonaktif = 0; const dipakai = new Set();
  for (const z of barang) {
    const cocok = inv.filter(r => r.data.zahirProductId === z.zid || (z.kode && (r.kode === z.kode || r.data.itemCode === z.kode)) || (!r.data.zahirProductId && String(r.data.material || '').toLowerCase() === z.nama.toLowerCase()));
    const ikut = z.data.persediaan !== false && z.data.aktif !== false;
    for (const r of cocok) {
      dipakai.add(r.id);
      const d = { ...r.data, itemCode: z.kode || r.data.itemCode || '', unit: z.data.unit || r.data.unit || '', kategori: z.data.kategori || '', minStock: N(z.data.minStok), zahirProductId: z.zid, zahirCode: z.kode || '', zahirNonaktif: !ikut };
      if (JSON.stringify(d) !== JSON.stringify(r.data)) { await L.ubahData(c, 'inventory', r.id, d); ubah++; } if (!ikut) nonaktif++;
    }
    if (!cocok.length && ikut && buat) {
      let kode = z.kode || ''; if (kode && await L.cariKode(c, 'inventory', kode)) kode = '';
      await L.tambah(c, 'inventory', { itemCode: z.kode || '', material: z.nama, warehouse: gudang, stock: 0, unit: z.data.unit || '', kategori: z.data.kategori || '', minStock: N(z.data.minStok), zahirProductId: z.zid, zahirCode: z.kode || '' }, 'sinkron Zahir', kode); baru++;
    }
  }
  for (const r of inv) if (!dipakai.has(r.id) && r.data.zahirProductId && !r.data.zahirNonaktif) { await L.ubahData(c, 'inventory', r.id, { ...r.data, zahirNonaktif: true }); nonaktif++; }   // barang sudah tidak ada di Zahir
  return { baru, ubah, nonaktif };
}
// stok per gudang dari Zahir: /api/v2/extras/inventory_by_warehouse → baris per (barang, gudang):
// warehouse{id,name}, product{id,code,name,is_tracked_as_inventory,is_active}, category{name} (kelompok produk), unit{name}, quantity{on_hand,available,…}, unit_cost, minimum_stock.
// Dicoba sekali untuk semua barang; bila Zahir mewajibkan product[id], diambil per barang (5 paralel).
const INV_EP = '/api/v2/extras/inventory_by_warehouse';
async function ambilInvGudang(ctx, zids) {
  let rows = null;
  try { rows = await zList(ctx, INV_EP, 200, { 'isort[name]': '1' }); } catch (e) { if (e.status === 401) throw e; rows = null; }
  if (rows && (new Set(rows.map(r => r.product?.id)).size > 1 || zids.length <= 1)) return rows;
  const out = []; let i = 0;
  const kerja = async () => { while (i < zids.length) { const z = zids[i++]; out.push(...await zList(ctx, INV_EP, 20, { 'product[id]': z, 'isort[name]': '1' })); } };
  await Promise.all(Array.from({ length: Math.min(5, zids.length) }, kerja)); return out;
}
async function tarikStokZahir(ctx, oleh) {
  const barang = await repo.listMaster(db, 'barang');
  const ikut = barang.filter(b => b.data.persediaan !== false && b.data.aktif !== false); if (!ikut.length) return null;
  const mentah = await ambilInvGudang(ctx, ikut.map(b => b.zid));
  const rows = mentah.map(x => { const pr = x.product || {}; const b = barang.find(z => z.zid === String(pr.id)); return { zid: String(pr.id || ''), kode: pr.code || b?.kode || '', nama: b?.nama || pr.name || '', gid: String(x.warehouse?.id || ''), gudang: x.warehouse?.name || '',
    qty: N(typeof x.quantity === 'object' && x.quantity ? (x.quantity.on_hand ?? x.quantity.available) : x.quantity), unit: teks(x.unit) || b?.data.unit || '', kategori: teks(x.category) || b?.data.kategori || '', minStok: N(x.minimum_stock ?? b?.data.minStok), harga: angkaPertama(x.unit_cost),
    persediaan: pr.is_tracked_as_inventory !== false && pr.is_active !== false && (!b || (b.data.persediaan !== false && b.data.aktif !== false)) }; }).filter(x => x.zid && x.gudang && x.persediaan);
  // kelompok produk (category) ikut disimpan di master barang (batch update)
  const katMap = new Map();
  for (const x of rows) if (x.kategori) katMap.set(x.zid, x.kategori);
  if (katMap.size) await db.q(`UPDATE master_products m SET kategori = u.kat FROM unnest($1::text[], $2::text[]) AS u(zid, kat) WHERE m.zid = u.zid AND m.kategori <> u.kat`, [[...katMap.keys()], [...katMap.values()]]);
  const c = await db.connect(); let baru = 0, ubah = 0, nol = 0, hapus = 0;
  try {
    await c.query('BEGIN');
    const inv = (await c.query(`SELECT * FROM inventory_items FOR UPDATE`)).rows.map(r => repo.toLegacyRow('inventory', repo.rowToDoc('inventory', r)));
    const ada = new Set(rows.map(x => x.zid + '|' + x.gudang)); const diproses = new Set(rows.map(x => x.zid));
    const waktu = new Date().toISOString();
    for (const x of rows) {
      const r = inv.find(i => i.data.warehouse === x.gudang && (i.data.zahirProductId === x.zid || (!i.data.zahirProductId && x.kode && i.data.itemCode === x.kode)));
      const isi = { itemCode: x.kode, unit: x.unit, kategori: x.kategori, minStock: x.minStok, stock: x.qty, zahirProductId: x.zid, zahirCode: x.kode, zahirWarehouseId: x.gid, zahirNonaktif: false, stokZahir: waktu };
      if (r) { const d = { ...r.data, ...isi }; if (JSON.stringify({ ...d, stokZahir: '' }) !== JSON.stringify({ ...r.data, stokZahir: '' })) ubah++; await L.ubahData(c, 'inventory', r.id, d); continue; }
      const lain = inv.find(i => i.data.zahirProductId === x.zid); const nama = lain?.data.material || x.nama;   // nama material = kunci RAB, sama di semua gudang
      let kode = x.kode ? `${x.kode}@${x.gudang}`.slice(0, 80) : ''; if (kode && await L.cariKode(c, 'inventory', kode)) kode = '';
      const t = await L.tambah(c, 'inventory', { material: nama, warehouse: x.gudang, ...isi }, 'sinkron Zahir', kode);
      await c.query(`UPDATE inventory_items SET item_code = $2 WHERE id = $1`, [Number(t.id), x.kode]);
      inv.push({ id: Number(t.id), oleh: 'sinkron Zahir', data: { ...t, itemCode: x.kode } }); baru++;
    }
    const gerak = new Set((await c.query(`SELECT material AS m, warehouse AS w FROM stock_movements`)).rows.map(x => x.m + '|' + x.w));
    // baris di gudang yang bukan gudang Zahir (mis. "Gudang Proyek" dari versi lama) dan belum pernah dipakai → hapus
    const gz = new Set((await c.query(`SELECT nama FROM master_warehouses`)).rows.map(x => x.nama));
    if (gz.size) for (const i of inv.filter(i => !gz.has(i.data.warehouse) && !gerak.has(i.data.material + '|' + i.data.warehouse) && N(i.data.stock) === 0)) { await repo.deleteModul(c, 'inventory', i.id); i.data.zahirProductId = null; hapus++; }
    for (const i of inv) {
      if (!i.data.zahirProductId || !diproses.has(i.data.zahirProductId) || ada.has(i.data.zahirProductId + '|' + i.data.warehouse)) continue;
      // baris CMS untuk gudang yang tidak ada di Zahir: dibuat otomatis & belum dipakai → hapus; selain itu stok jadi 0
      if (i.oleh === 'sinkron Zahir' && !gerak.has(i.data.material + '|' + i.data.warehouse)) { await repo.deleteModul(c, 'inventory', i.id); hapus++; }
      else if (N(i.data.stock) !== 0) { await L.ubahData(c, 'inventory', i.id, { ...i.data, stock: 0, stokZahir: waktu }); nol++; }
    }
    await L.catat(c, oleh, 'tarik stok Zahir', 'inventory', null, `${rows.length} baris stok · ${baru} baru, ${ubah} berubah, ${nol} jadi 0, ${hapus} baris kosong dihapus`);
    await c.query('COMMIT'); return { gudang: new Set(rows.map(x => x.gudang)).size, baris: rows.length, baru, ubah, nol, hapus };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
async function sinkronMaster(ctx, jenis, oleh) {
  const d = MASTER[jenis]; const diag = {}; const rows = await zList(ctx, d.ep, d.maxPage || 60, d.query || {}, diag);
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const n = await repo.replaceMaster(c, jenis, rows, d.map);
    const cur = (await c.query(`SELECT v FROM pengaturan WHERE k = 'zahir_sinkron'`)).rows[0]?.v || {}; cur[jenis] = { waktu: new Date().toISOString(), n };
    await c.query(`INSERT INTO pengaturan (k, v) VALUES ('zahir_sinkron', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [cur]);
    let ket = '';
    if (jenis === 'barang') { const h = await sinkronInventori(c, false); sinkronMaster.inv = h; ket = ` · inventory: ${h.baru} item baru, ${h.ubah} diperbarui${h.nonaktif ? `, ${h.nonaktif} tidak aktif di Zahir` : ''}`; }
    if (n === 0 && diag.url) { const dInfo = ` · cek HTTP ${diag.status} (${diag.url}): ${diag.preview}`; ket += dInfo; console.log(`[zahir-sinkron-0] ${jenis}:`, dInfo); }
    await L.catat(c, oleh, 'sinkron ' + jenis, 'zahir', null, `${n} data dari ${d.ep}${ket}`);
    await c.query('COMMIT'); return n;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

app.get('/api/zahir', wrap(async (req, res) => {
  const z = (await db.q(`SELECT k, v FROM pengaturan WHERE k IN ('zahir','zahir_sinkron','receipt_sinkron','proyek_tarik')`)).rows;
  const zv = Object.fromEntries(z.map(x => [x.k, x.v]));
  res.json({ ikatan: zv.zahir || null, sinkron: zv.zahir_sinkron || {}, receiptSinkron: zv.receipt_sinkron || null });
}));
app.post('/api/zahir/hubungkan', zwrap(async (req, res) => {
  await cekAkses(req, 'integrasi', 'proses');
  const b = req.body || {}; const nama = String(b.nama || '').trim().slice(0, 200); if (!b.company_id && !b.slug) throw bad('Pilih perusahaan Zahir.');
  const ik = { server: normServer(zsess(req).server), company_id: b.company_id ? String(b.company_id) : '', endpoint: b.endpoint && /^\/api\/v\d+\/[\w\/-]+$/.test(b.endpoint) ? b.endpoint : '', slug: String(b.slug || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '').slice(0, 200), nama: nama || 'Perusahaan Zahir' };
  await bukaZahir(req, ik);   // pastikan perusahaan benar-benar bisa dibuka
  ik.dihubungkan = new Date().toISOString(); ik.oleh = siapa(req).nama;
  const lama = await ikatan(); if (lama && (lama.company_id !== ik.company_id || lama.slug !== ik.slug)) await repo.clearAllMasters(db);
  await db.q(`INSERT INTO pengaturan (k, v) VALUES ('zahir', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [ik]);
  await L.catat(db, ik.oleh, 'hubungkan Zahir', 'zahir', null, ik.nama); res.json({ ok: true, ikatan: ik });
}));
app.delete('/api/zahir/hubungkan', wrap(async (req, res) => { await cekAkses(req, 'integrasi', 'proses'); await db.q(`DELETE FROM pengaturan WHERE k IN ('zahir','zahir_sinkron','receipt_sinkron','proyek_tarik')`); await repo.clearAllMasters(db); await L.catat(db, siapa(req).nama, 'putuskan Zahir', 'zahir'); res.json({ ok: true }); }));
app.post('/api/zahir/sinkron', zwrap(async (req, res) => {
  await cekAkses(req, 'integrasi', 'proses');
  const minta = Array.isArray(req.body?.jenis) ? req.body.jenis : Object.keys(MASTER); const daftar = Object.keys(MASTER).filter(j => minta.includes(j));   // urutan MASTER: gudang & satuan sebelum barang if (!daftar.length) throw bad('Pilih data yang mau disinkronkan.');
  const ctx = await bukaZahir(req); const hasil = {}, galat = {};
  for (const j of daftar) { try { hasil[j] = await sinkronMaster(ctx, j, siapa(req).nama); } catch (e) { if (e.status === 401) throw Object.assign(e, { zahirLogin: true }); if (MASTER[j].opsional && /HTTP 404|not found/i.test(e.message)) { hasil[j] = 0; continue; } galat[j] = e.message; await L.catat(db, siapa(req).nama, 'sinkron ' + j, 'zahir', null, e.message, false); } }
  let stok = null;
  if (daftar.includes('barang') && !galat.barang) {
    try {
      stok = await tarikStokZahir(ctx, siapa(req).nama);
      // barang persediaan yang belum pernah punya stok di gudang mana pun tidak muncul di inventory_by_warehouse:
      // tetap dimasukkan dengan stok 0 di gudang bawaan supaya terlihat di Inventory & Material
      const c = await db.connect();
      try { await c.query('BEGIN'); const h = await sinkronInventori(c, true); await c.query('COMMIT'); if (stok) stok.tanpaStok = h.baru; sinkronMaster.inv = { ...(sinkronMaster.inv || {}), baru: N(sinkronMaster.inv?.baru) + h.baru }; }
      catch (x) { await c.query('ROLLBACK').catch(() => {}); console.error('[sinkron-inventori]', x.message); } finally { c.release(); }
    }
    catch (e) { if (e.status === 401) throw Object.assign(e, { zahirLogin: true }); galat.stok = e.message; await L.catat(db, siapa(req).nama, 'tarik stok Zahir', 'inventory', null, e.message, false);
      // stok gagal diambil: barang tetap dimasukkan ke gudang bawaan dengan stok 0 supaya daftar material tidak kosong
      const c = await db.connect(); try { await c.query('BEGIN'); sinkronMaster.inv = await sinkronInventori(c, true); await c.query('COMMIT'); } catch (x) { await c.query('ROLLBACK').catch(() => {}); } finally { c.release(); } }
  }
  let ringkas = null;
  if (daftar.includes('barang')) {
    const q = (await db.q(`SELECT count(*)::int AS semua, count(*) FILTER (WHERE persediaan AND aktif)::int AS persediaan FROM master_products`).catch(() => ({ rows: [{}] }))).rows[0];
    const inv = (await db.q(`SELECT count(*)::int AS n FROM inventory_items WHERE zahir_product_id <> ''`)).rows[0];
    ringkas = { barang: q.semua ?? null, persediaan: q.persediaan ?? null, inventory: inv.n };
  }
  res.json({ hasil, galat, ringkas, ...(daftar.includes('barang') && sinkronMaster.inv ? { inventori: sinkronMaster.inv } : {}), ...(stok ? { stok } : {}) });
}));
// ---- kelompok produk & produk baru dari CMS → Zahir (POST /api/v2/product_categories, /api/v2/products) ----
// akun wajib per saklar, mengikuti form Kelompok Produk Zahir
const AKUN_KELOMPOK = {
  stok: [['inventory', 'Akun Persediaan'], ['partial_deliveries', 'Akun Pengiriman Barang'], ['partial_receipts', 'Akun Penerimaan Barang']],
  beli: [['cogs', 'Akun COGS'], ['purchases_return', 'Akun Retur Pembelian']],
  jual: [['sales', 'Akun Penjualan'], ['sales_return', 'Akun Retur Penjualan']],
};
const akunKurang = k => Object.entries(AKUN_KELOMPOK).filter(([s]) => k[s]).flatMap(([, l]) => l).filter(([key]) => !k.akun?.[key]?.id).map(([, label]) => label);
const ambilHasil = r => { let x = r.json?.results ?? r.json?.data ?? r.json; if (Array.isArray(x)) x = x[0]; return x && typeof x === 'object' ? x : {}; };
app.post('/api/zahir/kelompok', zwrap(async (req, res) => {
  await cekAkses(req, 'inventory', 'tambah');
  const b = req.body || {}; const nama = String(b.nama || '').trim().slice(0, 120);
  const k = { stok: b.stok !== false, beli: b.beli !== false, jual: b.jual !== false, aktif: b.aktif !== false, akun: {} };
  const galat = {};
  if (!nama) galat.nama = 'Nama kelompok wajib diisi.';
  else if ((await db.q(`SELECT 1 FROM master_product_categories WHERE lower(nama) = lower($1)`, [nama])).rowCount) galat.nama = `Kelompok "${nama}" sudah ada di Zahir.`;
  if (!k.stok && !k.beli && !k.jual) galat.saklar = 'Nyalakan minimal satu: kontrol stok, membeli, atau menjual.';
  for (const [s, list] of Object.entries(AKUN_KELOMPOK)) for (const [key, label] of list) {
    if (!k[s]) continue; const v = String(b.akun?.[key] || '').trim(); if (!v) { galat[key] = `${label} wajib diisi.`; continue; }
    const a = await cocokMaster('akun', [v]); if (!a) { galat[key] = `${label}: akun "${v}" tidak ditemukan di daftar akun Zahir.`; continue; }
    if (a.data.induk) { galat[key] = `${label}: "${a.kode} ${a.nama}" adalah akun induk, pilih akun detail.`; continue; }
    k.akun[key] = { id: a.zid, code: a.kode, name: a.nama };
  }
  if (Object.keys(galat).length) return res.status(400).json({ error: 'Data kelompok produk belum lengkap: ' + Object.values(galat).join(' '), galat });
  const ctx = await bukaZahir(req);
  const body = { name: nama, is_active: k.aktif, is_add_on: false, is_tracked_as_inventory: k.stok, is_purchasable: k.beli, is_salable: k.jual, default_account: k.akun };
  const r = await zfetch(`${ctx.base}/api/v2/product_categories`, ctx.headers, 'POST', body);
  if (r.status === 401) throw Object.assign(bad('Sesi Zahir berakhir. Masuk ke Zahir lagi.', 401), { zahirLogin: true });
  if (r.status >= 300) { const msg = `Zahir menolak kelompok produk (HTTP ${r.status}): ${errText(r)}`; await L.catat(db, siapa(req).nama, 'buat kelompok produk di Zahir', 'inventory', nama, msg, false); throw bad(msg); }
  const x = ambilHasil(r); const zid = String(x.id || '');
  if (zid) await repo.replaceMasterSatu(db, 'kelompok', { id: zid, name: x.name || nama }, { data: k });
  await L.catat(db, siapa(req).nama, 'buat kelompok produk di Zahir', 'inventory', nama, zid);
  res.json({ pesan: `Kelompok produk "${nama}" dibuat di Zahir.`, kelompok: { zid, nama, data: k } });
}));
app.post('/api/zahir/produk', zwrap(async (req, res) => {
  await cekAkses(req, 'inventory', 'tambah');
  const b = req.body || {}; const nama = String(b.nama || '').trim().slice(0, 200), kode = String(b.kode || '').trim().slice(0, 120);
  const galat = {};
  if (!nama) galat.nama = 'Nama produk wajib diisi.';
  else if ((await db.q(`SELECT 1 FROM master_products WHERE lower(nama) = lower($1)`, [nama])).rowCount) galat.nama = `Produk "${nama}" sudah ada di Zahir.`;
  if (kode && (await db.q(`SELECT 1 FROM master_products WHERE lower(kode) = lower($1)`, [kode])).rowCount) galat.kode = `Kode produk "${kode}" sudah dipakai.`;
  const sat = b.satuan ? await cocokMaster('satuan', [b.satuan]) : null; if (!sat) galat.satuan = b.satuan ? `Satuan "${b.satuan}" tidak ada di Zahir.` : 'Satuan dasar wajib dipilih.';
  const satL = b.satuanLaporan ? await cocokMaster('satuan', [b.satuanLaporan]) : sat; if (b.satuanLaporan && !satL) galat.satuanLaporan = `Satuan laporan "${b.satuanLaporan}" tidak ada di Zahir.`;
  const kel = b.kelompok ? await cocokMaster('kelompok', [b.kelompok]) : null;
  if (!kel) galat.kelompok = b.kelompok ? `Kelompok produk "${b.kelompok}" tidak ditemukan. Sinkronkan kelompok produk atau buat baru.` : 'Kelompok produk wajib dipilih.';
  else { const kurang = akunKurang(kel.data); if (kurang.length) galat.kelompok = `Kelompok "${kel.nama}" belum lengkap: ${kurang.join(', ')} belum diisi. Lengkapi akunnya di Zahir (Data Lain → Kelompok Produk) lalu sinkronkan, atau pilih kelompok lain.`; }
  const pem = b.pemasok ? await cocokMaster('kontak', [b.pemasok]) : null; if (b.pemasok && !pem) galat.pemasok = `Pemasok "${b.pemasok}" tidak ditemukan di kontak Zahir.`;
  const angka = (v, l, f) => { if (v === '' || v == null) return 0; const n = Number(v); if (!Number.isFinite(n) || n < 0) { galat[f] = `${l} harus angka 0 atau lebih.`; return 0; } return n; };
  const hJual = angka(b.hargaJual, 'Harga jual', 'hargaJual'), hBeli = angka(b.hargaBeli, 'Harga beli', 'hargaBeli'), minStok = angka(b.minStok, 'Stok minimum', 'minStok');
  if (Object.keys(galat).length) return res.status(400).json({ error: 'Data produk belum lengkap: ' + Object.values(galat).join(' '), galat });
  const ctx = await bukaZahir(req);
  const unit = u => ({ id: u.zid, code: u.kode || u.nama, name: u.nama });
  // saklar & akun produk mengikuti kelompoknya (seperti form Tambah Produk Zahir)
  const akun = Object.fromEntries(Object.entries(AKUN_KELOMPOK).filter(([s]) => kel.data[s]).flatMap(([, l]) => l).map(([key]) => [key, kel.data.akun[key]]));
  const body = { ...(kode ? { code: kode } : {}), name: nama, is_active: true, is_add_on: false, is_tracked_as_inventory: kel.data.stok, is_purchasable: kel.data.beli, is_salable: kel.data.jual,
    category: { id: kel.zid, name: kel.nama }, unit: unit(sat), report: { unit: { ...unit(satL), conversion_value: 1 } },
    unit_price: hJual, unit_cost: hBeli, minimum_stock: minStok, main_supplier: pem ? { id: pem.zid, code: pem.kode, name: pem.nama } : null, default_account: akun };
  const r = await zfetch(`${ctx.base}/api/v2/products`, ctx.headers, 'POST', body);
  if (r.status === 401) throw Object.assign(bad('Sesi Zahir berakhir. Masuk ke Zahir lagi.', 401), { zahirLogin: true });
  if (r.status >= 300) { const msg = `Zahir menolak produk (HTTP ${r.status}): ${errText(r)}`; await L.catat(db, siapa(req).nama, 'buat produk di Zahir', 'inventory', nama, msg, false); throw bad(msg); }
  const x = ambilHasil(r); const zid = String(x.id || '');
  const c = await db.connect(); let inv = null;
  try {
    await c.query('BEGIN');
    if (zid) await repo.replaceMasterSatu(c, 'barang', { id: zid, code: x.code || kode, name: x.name || nama }, { data: { unit: sat.nama, unit_id: sat.zid, harga: hBeli || null, stok: 0, kategori: kel.nama, minStok, persediaan: kel.data.stok, aktif: true } });
    if (kel.data.stok) inv = await sinkronInventori(c, true);   // barang persediaan langsung muncul di Inventory & Material (stok 0, gudang bawaan)
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  await L.catat(db, siapa(req).nama, 'buat produk di Zahir', 'inventory', nama, `${zid} · kelompok ${kel.nama}`);
  res.json({ pesan: `Produk "${nama}" dibuat di Zahir${kel.data.stok ? ' dan masuk Inventory' : ''}.`, produk: { zid, kode: x.code || kode, nama, kelompok: kel.nama }, inventori: inv });
}));
app.get('/api/zahir/master/:jenis', wrap(async (req, res) => { if (!MASTER[req.params.jenis]) throw bad('Jenis tidak dikenal.', 404); res.json(await repo.listMaster(db, req.params.jenis)); }));
app.post('/api/zahir/cek', zwrap(async (req, res) => {
  await cekAkses(req, 'integrasi', 'proses');
  const jenis = String(req.body?.jenis || ''); const d = MASTER[jenis];
  if (!d) throw bad('Jenis master tidak dikenal.', 404);
  const ctx = await bukaZahir(req); const eps = Array.isArray(d.ep) ? d.ep : [d.ep];
  const extra = d.query || {}; const per = Number(extra.per_page) || 200;
  const qs = new URLSearchParams({ ...extra, per_page: per });
  let url = '', r = null;
  for (const ep of eps) {
    url = `${ctx.base}${ep}?${qs}`; r = await zfetch(url, ctx.headers);
    if (r.status < 300 || eps.length === 1 || !/404|not found|tidak ditemukan/i.test(errText(r))) break;
  }
  const rows = LAP.listOf(r.json);
  res.json({
    jenis, base: ctx.base, slug: ctx.slug || '', hasCompanyId: !!ctx.headers['X-Company-Id'],
    url, status: r.status, count: rows.length,
    keys: r.json && typeof r.json === 'object' ? Object.keys(r.json) : [],
    raw: JSON.stringify(r.json ?? r.text ?? null, null, 2).slice(0, 3000),
  });
}));
// tambahkan proyek / barang Zahir terpilih ke CMS (yang sudah ada dilewati)
app.post('/api/zahir/impor/:jenis', wrap(async (req, res) => {
  await cekAkses(req, req.params.jenis === 'barang' ? 'inventory' : 'integrasi', 'proses');
  const jenis = req.params.jenis; if (jenis !== 'barang') throw bad('Jenis tidak dikenal.', 404);
  const zids = (Array.isArray(req.body?.zids) ? req.body.zids : []).map(String).slice(0, 2000); if (!zids.length) throw bad('Pilih minimal satu data.');
  const rows = (await db.q(`SELECT * FROM master_products WHERE zid = ANY($1)`, [zids])).rows.map(r => repo.mapMasterRow('barang', r)); const u = siapa(req); let n = 0, ada = 0;
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    for (const z of rows) {
      const gudang = String(req.body?.warehouse || '').trim(); if (!gudang) throw bad('Pilih gudang Zahir.');
      const sama = (await c.query(`SELECT 1 FROM inventory_items WHERE (kode = $1 OR material = $2) AND warehouse = $3`, [z.kode, z.nama, gudang])).rowCount;
      if (sama) { ada++; continue; }
      let kode = z.kode || ''; if (kode && await L.cariKode(c, 'inventory', kode)) kode = '';
      await L.tambah(c, 'inventory', { material: z.nama, warehouse: gudang, stock: req.body?.pakaiStok && z.data.stok != null ? Math.max(0, N(z.data.stok)) : 0, unit: z.data.unit || '', minStock: 0, zahirProductId: z.zid, zahirCode: z.kode }, u.nama, kode);
      n++;
    }
    await L.catat(c, u.nama, 'impor ' + jenis + ' dari Zahir', 'inventory', null, `${n} ditambahkan, ${ada} sudah ada`);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  res.json({ ditambah: n, sudahAda: ada });
}));

// ---- proyek: disimpan di CMS lalu dibuat/diperbarui di Zahir (POST/PUT /api/v2/projects) ----
const OPT = v => v ? v : null;
async function bodyProyek(d) {
  const kont = await cocokMaster('kontak', [d.zahirCustomerId, d.customer]); const mgr = d.manager ? await cocokMaster('kontak', [d.zahirManagerId, d.manager]) : null;
  const st = d.status ? await cocokMaster('status', [d.zahirStatusId, d.status]) : null;
  const punyaTipe = (await db.q(`SELECT 1 FROM master_contacts WHERE is_customer IS NOT NULL OR is_employee IS NOT NULL OR is_vendor IS NOT NULL LIMIT 1`)).rowCount > 0;
  if (punyaTipe && kont && kont.data.pelanggan !== true) throw bad(`"${kont.nama}" bukan kontak bertipe Pelanggan di Zahir. Pilih pelanggan lain atau centang tipe Pelanggan di Zahir.`);
  if (punyaTipe && mgr && mgr.data.karyawan !== true) throw bad(`"${mgr.nama}" bukan kontak bertipe Karyawan di Zahir. Manajer proyek harus karyawan.`);
  if (d.customer && !kont) throw bad(`Pelanggan "${d.customer}" tidak ditemukan di kontak Zahir. Sinkronkan kontak (Integrasi Zahir) lalu pilih pelanggan dari daftar.`);
  if (d.manager && !mgr) throw bad(`Manajer "${d.manager}" tidak ditemukan di kontak/karyawan Zahir. Pilih dari daftar atau kosongkan.`);
  // induk proyek: dikirim sebagai parent {id, code, name} memakai id Zahir proyek induk (induk dikirim lebih dulu oleh kirimProyekZahir)
  const par = d.parentCode ? (await db.q(`SELECT kode, project_name, zahir_id FROM projects WHERE kode = $1`, [d.parentCode])).rows[0] : null;
  return { code: d.projectCode, name: d.projectName, is_active: d.isActive !== false, start_date: OPT(d.startDate), finish_date: OPT(d.endDate), estimated_finish_date: OPT(d.estFinishDate), contact_person: OPT(d.contactPerson),
    customer: kont ? { id: kont.zid, code: kont.kode, name: kont.nama } : null, manager: mgr ? { id: mgr.zid, code: mgr.kode, name: mgr.nama } : null, status: st ? { id: st.zid, name: st.nama } : d.status ? { name: d.status } : null,
    is_selectable: true, is_parent: !!d.isParent, parent: par && par.zahir_id ? { id: par.zahir_id, code: par.kode, name: par.project_name } : null,
    // Zahir menyimpan nilai ini di other_fields: [{ key, type, value }] (value berupa teks, mis. "50000")
    other_fields: [['job_order', 'boolean', d.jobOrder ? 'true' : 'false'], ['order_number', 'string', d.orderNumber || ''], ['cost_estimation', 'integer', String(Math.round(N(d.budget)))], ['budget_revenue', 'integer', String(Math.round(N(d.contractValue)))]]
      .map(([key, type, value]) => ({ key, type, value, end_point: 'projects' })) };
}
async function kirimProyekZahir(ctx, kode, oleh, alasan = '', kedalaman = 0) {
  const r0 = await repo.findByKode(db, 'project', kode); if (!r0) throw bad('Proyek tidak ditemukan.', 404);
  if (r0.data.parentCode && kedalaman < 10) {   // induk belum ada / belum mutakhir di Zahir → kirim induknya dulu
    const par = (await db.q(`SELECT zahir_id, (zahir_sync IS NULL OR diubah > zahir_sync + interval '5 seconds') AS kotor FROM projects WHERE kode = $1`, [r0.data.parentCode])).rows[0];
    if (par && (!par.zahir_id || par.kotor)) {
      try { await kirimProyekZahir(ctx, r0.data.parentCode, oleh, alasan || `Induk dari ${kode}`, kedalaman + 1); }
      catch (e) { if (e.zahirLogin) throw e; throw bad(`Proyek induk ${r0.data.parentCode} gagal dikirim ke Zahir, jadi ${kode} belum bisa dikirim: ${e.message}`); }
    }
  }
  const d = r0.data; const body = await bodyProyek({ ...d, projectCode: kode });
  let zid = d.zahirId || '', r;
  if (!zid) {   // sudah ada di Zahir dengan kode yang sama? → perbarui, jangan dobel
    const cari = await zfetch(`${ctx.base}/api/v2/projects?${new URLSearchParams({ search: kode, per_page: 50 })}`, ctx.headers);
    const ada = cari.status < 300 ? LAP.listOf(cari.json).find(x => String(x.code || '').toLowerCase() === kode.toLowerCase()) : null; if (ada) zid = String(ada.id);
  }
  const baru = !zid;
  const ofDari = y => { let v = y?.results ?? y?.data ?? y; if (Array.isArray(v)) v = v[0]; return Array.isArray(v?.other_fields) ? v.other_fields : []; };
  if (zid) {   // proyek sudah ada: sertakan id other_fields lama supaya nilainya diperbarui, bukan ditambah
    try { const g0 = await zfetch(`${ctx.base}/api/v2/projects/${encodeURIComponent(zid)}`, ctx.headers); const lama = g0.status < 300 ? ofDari(g0.json) : [];
      body.other_fields = body.other_fields.map(f => { const x = lama.find(o => o.key === f.key); return x?.id ? { ...f, id: x.id, data: x.data || { id: zid } } : f; }); } catch { /* lanjut tanpa id */ }
  }
  // perubahan proyek di Zahir disertai alasan (reason), seperti PO
  const reason = alasan || 'Disinkronkan dari Dynamic CMS';
  const qPut = '?' + new URLSearchParams({ reason });
  r = await zfetch(`${ctx.base}/api/v2/projects${zid ? '/' + encodeURIComponent(zid) + qPut : ''}`, ctx.headers, zid ? 'PUT' : 'POST', zid ? { ...body, reason } : body);
  if (r.status === 401) throw Object.assign(bad('Sesi Zahir berakhir. Masuk ke Zahir lagi.', 401), { zahirLogin: true });
  const now = new Date().toISOString();
  if (r.status >= 300) { const msg = `Zahir menolak proyek (HTTP ${r.status}): ${errText(r)}`; await db.q(`UPDATE projects SET zahir_error = $2, zahir_tried = $3, diubah = now() WHERE id = $1`, [r0.id, msg, now]); await L.catat(db, oleh, 'kirim proyek ke Zahir', 'project', kode, msg, false); throw bad(msg, 502); }
  let x = r.json?.results ?? r.json?.data ?? r.json; if (Array.isArray(x)) x = x[0] || {};
  zid = String(x?.id || zid || '');
  await db.q(`UPDATE projects SET zahir_error = '', zahir_id = $2, zahir_sync = $3, diubah = now() WHERE id = $1`, [r0.id, zid, now]);
  await L.catat(db, oleh, (baru ? 'buat' : 'perbarui') + ' proyek di Zahir', 'project', kode, zid + (baru ? '' : ' · alasan: ' + reason));
  // baca ulang dari Zahir: pastikan nomor order, estimasi biaya, dan budget pendapatan benar-benar tersimpan
  let peringatan = '';
  try {
    const g = await zfetch(`${ctx.base}/api/v2/projects/${encodeURIComponent(zid)}`, ctx.headers);
    let y = g.json?.results ?? g.json?.data ?? g.json; if (Array.isArray(y)) y = y[0];
    if (g.status < 300 && y && typeof y === 'object') {
      const of = ofDari(y); const ambil = k => of.find(o => o.key === k)?.value;
      const nilaiOf = k => body.other_fields.find(o => o.key === k)?.value; body.order_number = nilaiOf('order_number'); body.cost_estimation = N(nilaiOf('cost_estimation')); body.budget_revenue = N(nilaiOf('budget_revenue'));
      const beda = [['order_number', 'Nomor order', body.order_number, v => String(v ?? '') === String(body.order_number ?? '')], ['cost_estimation', 'Estimasi biaya', body.cost_estimation, v => Math.abs(N(v) - body.cost_estimation) < 0.01], ['budget_revenue', 'Budget pendapatan', body.budget_revenue, v => Math.abs(N(v) - body.budget_revenue) < 0.01]]
        .filter(([k, , , ok]) => !ok(ambil(k))).map(([k, l]) => l);
      if (beda.length) {
        peringatan = `Zahir menerima proyek, tetapi ${beda.join(', ')} tidak ikut tersimpan di Zahir.`;
        await L.catat(db, oleh, 'cek proyek di Zahir', 'project', kode, peringatan + ' Respons Zahir: ' + JSON.stringify(y).slice(0, 1500), false);
      }
    }
  } catch { /* baca ulang gagal: abaikan, penyimpanan sudah berhasil */ }
  return { zahirId: zid, baru, peringatan };
}
// ---- proyek dari Zahir → CMS (tarik / sinkron otomatis) ----
// Proyek yang dibuat di Zahir otomatis masuk ke CMS. Proyek yang sudah terhubung diperbarui dari Zahir, KECUALI bila di CMS ada
// perubahan yang belum terkirim ke Zahir (supaya isian CMS tidak tertimpa) — proyek seperti itu dilaporkan sebagai "ditahan".
const tglZ = v => { const t = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : ''; };
function proyekDariZahir(x) {
  const of = Array.isArray(x.other_fields) ? x.other_fields : []; const o = k => of.find(f => f.key === k)?.value;
  const d = { projectCode: String(x.code || '').trim(), projectName: String(x.name || '').trim() || String(x.code || '').trim(),
    customer: teks(x.customer), zahirCustomerId: x.customer?.id ? String(x.customer.id) : '', manager: teks(x.manager), zahirManagerId: x.manager?.id ? String(x.manager.id) : '',
    contactPerson: String(x.contact_person || ''), startDate: tglZ(x.start_date), endDate: tglZ(x.finish_date), estFinishDate: tglZ(x.estimated_finish_date),
    status: teks(x.status) || 'Not Started', zahirStatusId: x.status?.id ? String(x.status.id) : '', isActive: x.is_active !== false, isParent: x.is_parent === true, zahirId: String(x.id || '') };
  if (of.length) Object.assign(d, { jobOrder: String(o('job_order')) === 'true', orderNumber: String(o('order_number') ?? ''), budget: N(o('cost_estimation')), contractValue: N(o('budget_revenue')) });
  return d;
}
const PJ_KUNCI = ['projectName', 'customer', 'zahirCustomerId', 'manager', 'zahirManagerId', 'contactPerson', 'startDate', 'endDate', 'estFinishDate', 'status', 'zahirStatusId', 'isActive', 'isParent', 'parentCode', 'jobOrder', 'orderNumber', 'budget', 'contractValue'];
let PJ_JALAN = null;   // satu tarikan sekaligus; permintaan lain menunggu hasil yang sama
// proyek "N/A" / tanpa proyek di Zahir (bawaan Zahir untuk transaksi yang tidak memakai proyek): tidak dibawa ke CMS
// awalan akun biaya proyek di Zahir (Pengaturan "akunBiaya"): bawaan 5, 6, 7, 9; nilai lama bawaan "5,6" ikut diperluas
const awalanBiaya = set => { const v = String(set?.akunBiaya || '').replace(/\s+/g, ''); return (!v || v === '5,6' ? '5,6,7,9' : v).split(',').filter(Boolean); };
const akunBiayaOk = (set, kode) => { const k = String(kode || ''); return !k || awalanBiaya(set).some(a => k.startsWith(a)); };
const proyekNA = (...v) => v.some(x => /^\s*(n\s*\/\s*a|na|-+|tanpa proyek|no project|none)\s*$/i.test(String(x ?? '')));
async function tarikProyekZahir(ctx, oleh) {
  const daftar = (await zList(ctx, '/api/v2/projects', 60)).filter(x => !proyekNA(x.code, x.name));
  const byId = new Map(daftar.map(x => [String(x.id), x]));
  const ada = (await db.q(`SELECT id, kode, zahir_id FROM projects`)).rows;
  const kenal = new Set([...ada.map(r => r.zahir_id).filter(Boolean), ...ada.map(r => r.kode.toLowerCase())]);
  // proyek baru: ambil detailnya (other_fields: nomor order, estimasi biaya, budget pendapatan tidak selalu ada di daftar)
  const perluDetail = daftar.filter(x => x.code && !Array.isArray(x.other_fields) && !kenal.has(String(x.id)) && !kenal.has(String(x.code).toLowerCase()));
  let i = 0; const kerja = async () => { while (i < perluDetail.length) { const x = perluDetail[i++];
    try { const g = await zfetch(`${ctx.base}/api/v2/projects/${encodeURIComponent(x.id)}`, ctx.headers); let y = g.json?.results ?? g.json?.data ?? g.json; if (Array.isArray(y)) y = y[0];
      if (g.status < 300 && y && typeof y === 'object') byId.set(String(x.id), { ...x, ...y }); } catch { /* pakai data daftar */ } } };
  await Promise.all(Array.from({ length: Math.min(5, perluDetail.length) }, kerja));
  // induk diproses sebelum sub-proyeknya
  const zs = [...byId.values()]; const dalam = x => { let n = 0, p = x.parent; while (p && n < 20) { n++; p = byId.get(String(p.id || ''))?.parent; } return n; };
  zs.sort((a, b) => dalam(a) - dalam(b));
  const hasil = { baru: [], ubah: [], ditahan: [], tanpaKode: 0, induk: [] };
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const cms = (await c.query(`SELECT *, (zahir_sync IS NULL OR diubah > zahir_sync + interval '5 seconds') AS kotor FROM projects FOR UPDATE`)).rows.map(r => ({ r, doc: repo.rowToDoc('project', r) }));
    for (const x of zs) {
      const d = proyekDariZahir(x); if (!d.projectCode) { hasil.tanpaKode++; continue; }
      // induk: kode proyek induk di Zahir (parent.code, atau dicari dari id)
      const pz = x.parent ? (x.parent.code ? x.parent : byId.get(String(x.parent.id || ''))) : null; const pkode = pz?.code ? String(pz.code) : '';
      const pcms = pkode ? cms.find(e => e.r.kode.toLowerCase() === pkode.toLowerCase() || (pz.id && e.r.zahir_id === String(pz.id))) : null;
      d.parentCode = pcms && pcms.r.is_parent ? pcms.r.kode : '';
      if (pkode && !d.parentCode) hasil.induk.push(`${d.projectCode} (induk ${pkode})`);
      const e = cms.find(y => (d.zahirId && y.r.zahir_id === d.zahirId) || y.r.kode.toLowerCase() === d.projectCode.toLowerCase());
      if (!e) {
        let kode = d.projectCode; if (await L.cariKode(c, 'project', kode)) { hasil.tanpaKode++; continue; }
        const t = await L.tambah(c, 'project', d, 'sinkron Zahir', kode);
        await c.query(`UPDATE projects SET zahir_sync = diubah, zahir_error = '' WHERE id = $1`, [Number(t.id)]);
        cms.push({ r: { ...(await c.query(`SELECT * FROM projects WHERE id = $1`, [Number(t.id)])).rows[0], kotor: false }, doc: null });
        hasil.baru.push(kode); continue;
      }
      if (e.r.kotor && e.r.zahir_sync) { hasil.ditahan.push(e.r.kode); continue; }   // ada perubahan di CMS yang belum dikirim ke Zahir
      const lama = e.doc || repo.rowToDoc('project', e.r); const baruD = { ...lama };
      for (const k of PJ_KUNCI) if (d[k] !== undefined) baruD[k] = d[k];
      if (e.r.is_parent && !d.isParent && (await c.query(`SELECT 1 FROM projects WHERE parent_code = $1 LIMIT 1`, [e.r.kode])).rowCount) baruD.isParent = true;   // masih punya sub-proyek di CMS
      baruD.zahirId = d.zahirId;
      const beda = PJ_KUNCI.some(k => JSON.stringify(baruD[k] ?? null) !== JSON.stringify(lama[k] ?? null)) || lama.zahirId !== d.zahirId;
      if (beda) { await L.ubahData(c, 'project', e.r.id, baruD); hasil.ubah.push(e.r.kode); }
      await c.query(`UPDATE projects SET zahir_sync = diubah, zahir_error = '' WHERE id = $1`, [e.r.id]);
    }
    const info = { waktu: new Date().toISOString(), oleh, zahir: daftar.length, baru: hasil.baru.length, ubah: hasil.ubah.length, ditahan: hasil.ditahan.length };
    await c.query(`INSERT INTO pengaturan (k, v) VALUES ('proyek_tarik', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [info]);
    if (hasil.baru.length || hasil.ubah.length || hasil.ditahan.length)
      await L.catat(c, oleh, 'tarik proyek dari Zahir', 'project', null, `${daftar.length} proyek di Zahir · ${hasil.baru.length} baru${hasil.baru.length ? ' (' + hasil.baru.slice(0, 20).join(', ') + ')' : ''} · ${hasil.ubah.length} diperbarui${hasil.ditahan.length ? ` · ${hasil.ditahan.length} ditahan karena ada perubahan CMS yang belum dikirim (${hasil.ditahan.slice(0, 20).join(', ')})` : ''}`);
    await c.query('COMMIT');
    return { ...info, kodeBaru: hasil.baru, kodeUbah: hasil.ubah, kodeDitahan: hasil.ditahan, tanpaKode: hasil.tanpaKode, indukBelumAda: hasil.induk };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
app.post('/api/zahir/tarik-proyek', zwrap(async (req, res) => {
  await cekAkses(req, 'project', 'tambah');
  const auto = req.body?.auto === true;
  if (auto) {   // sinkron otomatis dari browser: paling sering sekali per 2 menit untuk seluruh pengguna
    const last = (await db.q(`SELECT v FROM pengaturan WHERE k = 'proyek_tarik'`)).rows[0]?.v;
    if (last?.waktu && Date.now() - Date.parse(last.waktu) < 120000) return res.json({ ...last, lewat: true, baru: 0, ubah: 0 });
  }
  const ctx = await bukaZahir(req);
  if (!PJ_JALAN) PJ_JALAN = tarikProyekZahir(ctx, siapa(req).nama + (auto ? ' (otomatis)' : '')).finally(() => { PJ_JALAN = null; });
  res.json(await PJ_JALAN);
}));
async function proyekSimpan(req, res) {
  await cekAkses(req, 'project', req.params.id ? 'ubah' : 'tambah');
  const keZ = req.body?.keZahir === true;
  if (keZ) await cekAkses(req, 'project', 'proses');
  const ctx = keZ ? await bukaZahir(req) : null;   // minta masuk Zahir dulu bila belum
  if (keZ) await bodyProyek({ ...req.body, projectCode: req.body.projectCode || 'X' });     // cek pelanggan/manajer cocok sebelum menyimpan
  if (req.params.id && !String(req.body?.alasan || '').trim()) throw bad('Alasan perubahan proyek wajib diisi.');
  const out = await L.simpan('project', req.body || {}, siapa(req), req.params.id);
  if (keZ) { try { out.zahir = await kirimProyekZahir(ctx, out.row.kode, siapa(req).nama, String(req.body?.alasan || '').trim().slice(0, 500)); out.pesan = `Proyek disimpan dan ${out.zahir.baru ? 'dibuat' : 'diperbarui'} di Zahir.` + (out.zahir.peringatan ? ' ' + out.zahir.peringatan : ''); } catch (e) { if (e.zahirLogin) throw e; out.zahirGagal = e.message; out.pesan = 'Proyek disimpan di CMS, tetapi gagal dikirim ke Zahir: ' + e.message; } }
  res.json(out);
}
app.post('/api/m/tender/:id/status', wrap(async (req, res) => { await cekAkses(req, 'tender', 'ubah'); res.json(await L.statusTender(req.params.id, String(req.body?.status || ''), siapa(req))); }));
app.post('/api/m/project', zwrap(proyekSimpan));
app.put('/api/m/project/:id', zwrap(proyekSimpan));
app.get('/api/project/:kode/rekap', wrap(async (req, res) => { await cekAkses(req, 'project', 'lihat'); res.json(await L.rekapInduk(String(req.params.kode))); }));
app.post('/api/m/project/:id/zahir', zwrap(async (req, res) => {
  await cekAkses(req, 'project', 'proses');
  const ctx = await bukaZahir(req); const k = (await db.q(`SELECT kode FROM projects WHERE id = $1`, [Number(req.params.id) || 0])).rows[0]?.kode; if (!k) throw bad('Proyek tidak ditemukan.', 404);
  const z = await kirimProyekZahir(ctx, k, siapa(req).nama, String(req.body?.alasan || '').trim().slice(0, 500)); res.json({ ...z, pesan: `Proyek ${k} ${z.baru ? 'dibuat' : 'diperbarui'} di Zahir.` + (z.peringatan ? ' ' + z.peringatan : '') });
}));
// ---- impor proyek dari Excel/CSV: template → cek (pratinjau) → simpan (opsional sekaligus kirim ke Zahir) ----
const KOLOM_IMPOR_PROYEK = ['Kode Proyek', 'Nama Proyek', 'Pelanggan', 'Manajer Proyek', 'Contact Person', 'Jenis Kontraktor', 'Lokasi', 'Tanggal Mulai', 'Tanggal Selesai', 'Estimasi Selesai', 'Status',
  'Job Order (Ya/Tidak)', 'Nomor Order', 'Nilai Kontrak', 'Estimasi Biaya', 'Aktif (Ya/Tidak)', 'Proyek Induk (Ya/Tidak)', 'Kode Induk'];
app.get('/api/project/impor/template', wrap(async (req, res) => {
  await cekAkses(req, 'project', 'tambah');
  const { JENIS_KONTRAKTOR, STATUS_PROYEK } = require('./public/modul');
  const st = (await repo.listMaster(db, 'status').catch(() => [])).map(x => x.nama); const status = st.length ? st : STATUS_PROYEK;
  const kontak = (await repo.listMaster(db, 'kontak').catch(() => [])); const pel = kontak.filter(k => k.data?.pelanggan !== false).slice(0, 2000), kar = kontak.filter(k => k.data?.karyawan === true).slice(0, 2000);
  const induk = (await db.q(`SELECT kode, project_name FROM projects WHERE is_parent ORDER BY kode`)).rows;
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Impor Proyek');
  ws.addRow(KOLOM_IMPOR_PROYEK); ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B74B5' } };
  const p1 = pel[0]?.nama || 'PT Pelanggan Contoh', m1 = kar[0]?.nama || '', s1 = status.includes('In Progress') ? 'In Progress' : status[0] || '';
  ws.addRow(['PRJ-IMP-001', 'Kawasan Perumahan Contoh', p1, m1, 'Budi', 'General Contractor', 'Bekasi', hariIniStr(), '', '', s1, 'Tidak', '', 5000000000, 4000000000, 'Ya', 'Ya', '']);
  ws.addRow(['PRJ-IMP-002', 'Blok A Kawasan Contoh', p1, m1, '', 'Sipil & Infrastruktur', 'Bekasi', hariIniStr(), '', '', s1, 'Tidak', '', 1500000000, 1200000000, 'Ya', 'Tidak', 'PRJ-IMP-001']);
  ws.columns = [14, 30, 28, 22, 16, 20, 16, 13, 13, 13, 14, 12, 14, 16, 16, 10, 12, 14].map(width => ({ width }));
  for (const c of [14, 15]) ws.getColumn(c).numFmt = '#,##0';
  const pt = wb.addWorksheet('Petunjuk'); pt.columns = [{ width: 115 }];
  for (const t of ['Cara impor proyek', '• Satu baris = satu proyek. Hapus 2 baris contoh sebelum mengimpor.',
    '• Wajib: Nama Proyek, Pelanggan, Tanggal Mulai, Status. Kode Proyek boleh kosong (dibuat otomatis); kode yang sudah ada di CMS tidak diimpor ulang.',
    '• Pelanggan dan Manajer Proyek harus sama dengan nama kontak di Zahir (lihat sheet "Daftar Pelanggan" / "Daftar Karyawan"). Status: lihat sheet "Daftar Status".',
    `• Jenis Kontraktor (boleh kosong): ${JENIS_KONTRAKTOR.join(', ')}.`,
    '• Tanggal: 25/12/2026 atau 2026-12-25. Nilai boleh ditulis 1.250.000 atau 1250000. Kolom Ya/Tidak: Ya atau Tidak (kosong = bawaan).',
    '• Proyek induk: isi "Proyek Induk" = Ya. Sub-proyek: isi "Kode Induk" dengan kode proyek induk yang sudah ada di CMS atau ada di file ini (induk disimpan lebih dulu).',
    '• Setelah diperiksa, pilih proyek yang akan disimpan. Centang "Kirim juga ke Zahir" bila proyek ikut dibuat di Zahir.']) pt.addRow([t]);
  pt.getRow(1).font = { bold: true, size: 13 };
  const daftar = (nama, judul, isi, lebar) => { const w = wb.addWorksheet(nama); w.addRow(judul); w.getRow(1).font = { bold: true }; for (const r of isi) w.addRow(r); w.columns = lebar.map(width => ({ width })); };
  daftar('Daftar Status', ['Status'], status.map(x => [x]), [24]);
  daftar('Daftar Pelanggan', ['Nama', 'Kode'], pel.map(k => [k.nama, k.kode || '']), [40, 16]);
  daftar('Daftar Karyawan', ['Nama', 'Kode'], kar.map(k => [k.nama, k.kode || '']), [40, 16]);
  daftar('Proyek Induk', ['Kode Induk', 'Nama Proyek'], induk.map(r => [r.kode, r.project_name || '']), [16, 40]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="template-impor-proyek.xlsx"');
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
}));
// periksa satu baris proyek tanpa menyimpan: data wajib, tanggal, nilai, kode dobel/sudah ada, induk, dan pelanggan/manajer/status cocok master Zahir
async function cekBarisProyek(d, ctx) {
  const { JENIS_KONTRAKTOR } = require('./public/modul'); const galat = [], catatan = [];
  if (!d.projectName) galat.push('Nama proyek wajib diisi.'); if (!d.customer) galat.push('Pelanggan wajib diisi.'); if (!d.startDate) galat.push('Tanggal mulai wajib diisi.'); if (!d.status) galat.push('Status wajib diisi.');
  if (d.contractValue < 0 || d.budget < 0) galat.push('Nilai kontrak dan estimasi biaya tidak boleh negatif.');
  if (d.endDate && d.startDate && d.endDate < d.startDate) galat.push('Tanggal selesai lebih awal dari tanggal mulai.');
  if (d.projectType) { const j = JENIS_KONTRAKTOR.find(x => x.toLowerCase() === d.projectType.toLowerCase()); if (j) d.projectType = j; else galat.push(`Jenis kontraktor "${d.projectType}" tidak dikenal.`); }
  if (d.projectCode) {
    const k = d.projectCode.toLowerCase();
    if (ctx.kodeFile.get(k) > 1) galat.push(`Kode ${d.projectCode} dipakai lebih dari sekali di file.`);
    if (ctx.kodeCms.has(k)) galat.push(`Kode ${d.projectCode} sudah ada di CMS.`);
  }
  if (d.parentCode) {
    const k = d.parentCode.toLowerCase();
    if (d.projectCode && k === d.projectCode.toLowerCase()) galat.push('Kode induk tidak boleh sama dengan kode proyek itu sendiri.');
    else if (ctx.indukCms.has(k)) d.parentCode = ctx.indukCms.get(k);
    else if (ctx.indukFile.has(k)) { d.parentCode = ctx.indukFile.get(k); catatan.push(`Induk ${d.parentCode} ikut diimpor dari file ini (disimpan lebih dulu).`); }
    else if (ctx.kodeCms.has(k) || ctx.kodeFile.has(k)) galat.push(`Proyek ${d.parentCode} belum ditandai sebagai proyek induk.`);
    else galat.push(`Proyek induk ${d.parentCode} tidak ditemukan di CMS maupun di file.`);
  }
  if (d.isParent && d.parentCode) galat.push('Proyek induk tidak boleh punya induk lagi.');
  if (d.customer || d.manager || d.status) {
    try {
      const st = d.status ? await cocokMaster('status', [d.status]) : null;
      if (d.status && ctx.adaStatus && !st) throw bad(`Status "${d.status}" tidak ada di status proyek Zahir (lihat sheet "Daftar Status").`);
      if (st) d.status = st.nama;
      await bodyProyek(d);
    } catch (e) { if (e.status && e.status < 500) galat.push(e.message); else throw e; }
  }
  return { galat, catatan };
}
app.post('/api/project/impor/cek', express.raw({ type: 'application/octet-stream', limit: '20mb' }), wrap(async (req, res) => {
  await cekAkses(req, 'project', 'tambah');
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('File kosong.');
  const IMP = require('./impor'); const hasil = IMP.dokumenProyek(IMP.bacaTabel(req.body, decodeURIComponent(String(req.get('x-nama-file') || ''))));
  const kirim = aliran(res), n = hasil.rows.length;
  kirim({ tahap: 'baca', n });
  const pr = (await db.q(`SELECT kode, is_parent FROM projects`)).rows;
  const kodeFile = new Map(); for (const r of hasil.rows) if (r.data.projectCode) { const k = r.data.projectCode.toLowerCase(); kodeFile.set(k, (kodeFile.get(k) || 0) + 1); }
  const ctx = { kodeFile, kodeCms: new Set(pr.map(r => r.kode.toLowerCase())), indukCms: new Map(pr.filter(r => r.is_parent).map(r => [r.kode.toLowerCase(), r.kode])),
    indukFile: new Map(hasil.rows.filter(r => r.data.isParent && r.data.projectCode).map(r => [r.data.projectCode.toLowerCase(), r.data.projectCode])),
    adaStatus: (await db.q(`SELECT 1 FROM master_project_statuses LIMIT 1`)).rowCount > 0 };
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = hasil.rows[i]; const label = r.data.projectCode || r.data.projectName || `Baris ${r.baris}`;
    if (i % 10 === 0) kirim({ tahap: 'cek', i, n, label });
    const { galat, catatan } = await cekBarisProyek(r.data, ctx);
    const g = [...r.cat.filter(c => c.galat).map(c => c.teks), ...galat];
    out.push({ baris: r.baris, data: r.data, status: g.length ? 'galat' : 'siap', pesan: g.join(' '), peringatan: catatan });
  }
  kirim({ tahap: 'selesai', rows: out, peringatan: hasil.peringatan.slice(0, 50) });
  res.end();
}));
// pastikan sudah masuk Zahir sebelum menyimpan dengan "kirim ke Zahir" (dipanggil lewat denganZahir di browser)
app.post('/api/project/impor/zahir', zwrap(async (req, res) => { await cekAkses(req, 'project', 'proses'); await bukaZahir(req); res.json({ ok: true }); }));
app.post('/api/project/impor/simpan', wrap(async (req, res) => {
  await cekAkses(req, 'project', 'tambah');
  const keZ = req.body?.keZahir === true; if (keZ) await cekAkses(req, 'project', 'proses');
  const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 500).filter(r => r && typeof r === 'object') : []; if (!rows.length) throw bad('Tidak ada proyek yang dipilih.');
  let ctx = null; if (keZ) { try { ctx = await bukaZahir(req); } catch (e) { if (e.zahirLogin) return res.status(401).json({ error: e.message, zahirLogin: true }); throw e; } }
  // induk lebih dulu, supaya sub-proyek bisa menunjuk induk yang baru diimpor
  const urut = rows.map((d, i) => ({ d, i })).sort((a, b) => (b.d.isParent ? 1 : 0) - (a.d.isParent ? 1 : 0) || a.i - b.i);
  const kirim = aliran(res), u = siapa(req), hasil = []; const n = urut.length;
  for (let j = 0; j < n; j++) {
    const { d, i } = urut[j]; const label = d.projectCode || d.projectName || `Proyek ${i + 1}`;
    kirim({ tahap: 'simpan', i, n, label });
    const body = {}; for (const k of ['projectCode', 'projectName', 'customer', 'manager', 'contactPerson', 'projectType', 'location', 'startDate', 'endDate', 'estFinishDate', 'status', 'jobOrder', 'orderNumber', 'contractValue', 'budget', 'isActive', 'isParent', 'parentCode']) if (d[k] !== undefined) body[k] = d[k];
    let h;
    try {
      const out = await L.simpan('project', body, u);
      h = { label, ok: true, kode: out.row.kode };
      if (keZ) { try { const z = await kirimProyekZahir(ctx, out.row.kode, u.nama, 'Impor proyek'); h.zahir = z.baru ? 'dibuat di Zahir' : 'diperbarui di Zahir'; if (z.peringatan) h.catatan = z.peringatan; } catch (e) { h.zahirGagal = e.message; } }
    } catch (e) { h = { label, ok: false, pesan: e.status && e.status < 500 ? e.message : 'Gagal disimpan: ' + e.message }; }
    hasil.push(h); kirim({ tahap: 'hasil', i, n, ...h });
  }
  await L.catat(null, u.nama, 'impor proyek', 'project', null, `${hasil.filter(h => h.ok).length} proyek diimpor dari Excel${keZ ? ' (dikirim ke Zahir)' : ''}`).catch(() => {});
  kirim({ tahap: 'selesai', ok: hasil.filter(h => h.ok).length, gagal: hasil.filter(h => !h.ok).length, hasil });
  res.end();
}));
// ---- dokumen RAB, Import Excel/CSV, Revisi, Termin, Kurva S, Lampiran ----
function parseCsvText(text) {
  const s = String(text || '').replace(/^\uFEFF/, '');
  const first = (s.split(/\r?\n/).find(l => l.trim()) || '');
  const sep = (first.split(';').length > first.split(',').length) ? ';' : (first.split('\t').length > first.split(',').length ? '\t' : ',');
  const rows = []; let row = [], val = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"' && s[i + 1] === '"') { val += '"'; i++; } else if (ch === '"') q = false; else val += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(val); val = ''; }
    else if (ch === '\r' || ch === '\n') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(val); if (row.some(x => String(x).trim() !== '')) rows.push(row); row = []; val = ''; }
    else val += ch;
  }
  row.push(val); if (row.some(x => String(x).trim() !== '')) rows.push(row);
  return rows;
}
function cellVal(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if ('result' in v) return cellVal(v.result);
    if (Array.isArray(v.richText)) return v.richText.map(x => x.text || '').join('');
    if ('text' in v) return String(v.text || '');
  }
  return v;
}
app.get('/api/ringkas-menu', wrap(async (req, res) => { res.json(await L.ringkasMenu()); }));
app.get('/api/rabdoc', wrap(async (req, res) => { await cekAkses(req, 'rab', 'lihat'); res.json(await cachedRead(req, 'rabdocs', () => L.rabDocs())); }));
app.get('/api/rabdoc/:kode', wrap(async (req, res) => { await cekAkses(req, 'rab', 'lihat'); res.json(await L.rabDoc(req.params.kode)); }));
app.post('/api/rabdoc', wrap(async (req, res) => { await cekAkses(req, 'rab', 'tambah'); res.json(await L.simpanRabDoc(req.body || {}, siapa(req))); }));
app.put('/api/rabdoc/:kode', wrap(async (req, res) => { await cekAkses(req, 'rab', 'ubah'); res.json(await L.simpanRabDoc(req.body || {}, siapa(req), req.params.kode)); }));
app.delete('/api/rabdoc/:kode', wrap(async (req, res) => { await cekAkses(req, 'rab', 'hapus'); await L.hapusRabDoc(req.params.kode, siapa(req)); res.json({ ok: true }); }));
app.get('/api/rabdoc/:kode/revisi', wrap(async (req, res) => { await cekAkses(req, 'rab', 'lihat'); res.json(await F.revisiRab(req.params.kode)); }));
app.get('/api/rab/template', wrap(async (req, res) => {
  await cekAkses(req, 'rab', 'lihat');
  const fmt = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
  const headers = ['Jenis', 'Kode Barang / Akun', 'Nama Barang / Uraian Jasa', 'WBS / Pekerjaan', 'Qty', 'Satuan', 'Harga Satuan', 'Peringatan (%)'];
  const contoh = [
    ['Barang', 'MAT-001', 'Semen Portland 50kg', 'A.01 Struktur', 100, 'Zak', 65000, 80],
    ['Jasa', '51010', 'Upah Pekerjaan Struktur', 'A.02 Struktur', 1, 'Pcs', 15000000, 80],
  ];
  if (fmt === 'csv') {
    const csv = '\uFEFF' + [headers, ...contoh].map(r => r.map(v => /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v)).join(';')).join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="template-rab.csv"');
    return res.send(csv);
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('RAB');
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true };
  for (const r of contoh) ws.addRow(r);
  ws.columns = [{ width: 12 }, { width: 20 }, { width: 34 }, { width: 22 }, { width: 12 }, { width: 12 }, { width: 16 }, { width: 15 }];
  const buf = await wb.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="template-rab.xlsx"');
  res.send(Buffer.from(buf));
}));
app.post('/api/rab/import', wrap(async (req, res) => {
  await cekAkses(req, 'rab', 'proses');
  const b = req.body || {}; const fname = String(b.filename || '').toLowerCase();
  let grid = [];
  if (b.contentBase64 && fname.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(String(b.contentBase64), 'base64'));
    const ws = wb.worksheets[0];
    if (!ws) throw bad('File Excel tidak memiliki sheet data.');
    ws.eachRow(r => {
      const vals = r.values.slice(1).map(cellVal);
      if (vals.some(v => String(v ?? '').trim() !== '')) grid.push(vals);
    });
  } else if (b.contentBase64 || b.text) {
    const txt = b.text ? String(b.text) : Buffer.from(String(b.contentBase64), 'base64').toString('utf8');
    grid = parseCsvText(txt);
  } else throw bad('Unggah file .xlsx atau .csv terlebih dahulu.');
  if (grid.length < 2) throw bad('File tidak berisi baris data di bawah judul kolom.');
  const normH = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const hIdx = grid.findIndex(r => r.some(c => /(nama|material|uraian|kode|qty|kuantitas|harga)/.test(normH(c))));
  if (hIdx < 0 || hIdx + 1 >= grid.length) throw bad('Header kolom RAB tidak dikenali. Gunakan template Excel/CSV RAB.');
  const hdr = grid[hIdx].map(normH);
  const col = (...pats) => hdr.findIndex(h => pats.some(p => p.test(h)));
  const iJenis = col(/^jenis$/, /^type$/);
  const iKode = col(/^kode/, /^itemcode$/, /^accountcode$/, /^akun$/);
  const iNama = col(/^nama/, /^material/, /^uraian/, /^deskrip/, /^itemname$/);
  const iWbs = col(/^wbs/, /^pekerjaan/);
  const iQty = col(/^qty/, /^kuantitas/, /^budgetqty/, /^volume/, /^jumlahqty/);
  const iSat = col(/^satuan/, /^unit$/);
  const iHarga = col(/^harga/, /^unitprice/, /^price/);
  const iWarn = col(/^peringatan/, /^warning/);
  if (iNama < 0 && iKode < 0) throw bad('Kolom "Nama Barang / Uraian Jasa" wajib ada.');
  if (iQty < 0) throw bad('Kolom "Qty" wajib ada.');
  const brg = await repo.listMaster(db, 'barang');
  const akun = await repo.listMaster(db, 'akun');
  const byBrgKode = new Map(brg.filter(x => x.kode).map(x => [x.kode.toLowerCase(), x]));
  const byBrgNama = new Map(brg.map(x => [x.nama.toLowerCase(), x]));
  const byAkunKode = new Map(akun.filter(x => !x.data.induk && x.kode).map(x => [x.kode.toLowerCase(), x]));
  const byAkunNama = new Map(akun.filter(x => !x.data.induk).map(x => [x.nama.toLowerCase(), x]));
  const rows = [], warnings = [];
  for (let r = hIdx + 1; r < grid.length; r++) {
    const row = grid[r]; const get = i => i >= 0 ? String(row[i] ?? '').trim() : '';
    const rawJenis = get(iJenis), rawKode = get(iKode), rawNama = get(iNama);
    if (!rawKode && !rawNama) continue;
    const qty = LAP.angka(iQty >= 0 ? row[iQty] : 0);
    if (!(qty > 0)) { warnings.push(`Baris ${r + 1}: qty "${get(iQty)}" tidak valid (> 0), dilewati.`); continue; }
    const type = /^jasa|service/i.test(rawJenis) || (!rawJenis && byAkunKode.has(rawKode.toLowerCase())) ? 'Jasa' : 'Barang';
    let itemCode = '', accountCode = '', accountName = '', zahirProductId = '', zahirAccountId = '';
    let material = rawNama || rawKode;
    let unit = get(iSat);
    let unitPrice = LAP.angka(iHarga >= 0 ? row[iHarga] : 0);
    const warnAt = LAP.angka(iWarn >= 0 ? row[iWarn] : 0);
    if (type === 'Jasa') {
      const a = byAkunKode.get(rawKode.toLowerCase()) || byAkunNama.get(rawNama.toLowerCase());
      accountCode = a ? a.kode : rawKode;
      accountName = a ? a.nama : '';
      zahirAccountId = a ? a.zid : '';
      if (!material && a) material = a.nama;
      if (!unit) unit = 'Pcs';
      if (!accountCode) warnings.push(`Baris ${r + 1} (${material}): kode akun jasa belum terisi/cocok.`);
    } else {
      const p = byBrgKode.get(rawKode.toLowerCase()) || byBrgNama.get(rawNama.toLowerCase());
      itemCode = p ? p.kode : rawKode;
      if (p) {
        if (!rawNama) material = p.nama;
        zahirProductId = p.zid;
        if (!unit) unit = p.data.unit || '';
        if (!(unitPrice > 0) && p.data.harga > 0) unitPrice = N(p.data.harga);
      }
      if (!unit) unit = 'Pcs';
    }
    rows.push({
      type, itemCode, material: material.slice(0, 200), accountCode, accountName,
      wbs: get(iWbs).slice(0, 120), budgetQty: qty, unit: unit.slice(0, 40),
      unitPrice: Math.max(0, unitPrice), ...(warnAt > 0 ? { warningAt: warnAt } : {}),
      zahirProductId, zahirAccountId,
    });
  }
  if (!rows.length) throw bad(warnings[0] || 'Tidak ada baris RAB valid yang bisa diimpor.');
  res.json({ rows, warnings: warnings.slice(0, 20), totalBaris: rows.length });
}));
app.post('/api/rabdoc/impor', express.raw({ type: 'application/octet-stream', limit: '10mb' }), wrap(async (req, res) => {
  await cekAkses(req, 'rab', 'proses');
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('File kosong.');
  const IMP = require('./impor'); const hasil = IMP.barisRab(IMP.bacaTabel(req.body, decodeURIComponent(String(req.get('x-nama-file') || ''))));
  let cocok = 0;
  for (const it of hasil.items) {
    if (it.type === 'Jasa') { const a = it.accountCode ? await cocokMaster('akun', [it.accountCode]) : null; if (a) { it.accountName = a.nama; it.zahirAccountId = a.zid; cocok++; } else hasil.peringatan.push(`"${it.material}": akun jasa "${it.accountCode || '-'}" tidak ditemukan di akun Zahir; pilih akun sebelum menyimpan.`); if (!it.unit) it.unit = 'Pcs'; continue; }
    const b = await cocokMaster('barang', [it.itemCode, it.material]);
    if (b) { it.itemCode = b.kode; it.material = b.nama; it.zahirProductId = b.zid; if (!it.unit) it.unit = b.data.unit || ''; if (!it.unitPrice && b.data.harga) it.unitPrice = b.data.harga; cocok++; }
    else hasil.peringatan.push(`"${it.material}" tidak cocok dengan barang Zahir (kode/nama). Tetap diimpor; pastikan namanya sama dengan barang Zahir agar bisa dikirim di PO.`);
  }
  res.json({ ...hasil, cocok });
}));
// ---- impor banyak dokumen RAB sekaligus (halaman RAB) ----
// Jawaban berupa aliran NDJSON (satu objek JSON per baris) supaya browser bisa menampilkan kemajuan per dokumen.
function aliran(res) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('X-Format', 'ndjson'); res.setHeader('Cache-Control', 'no-cache, no-transform'); res.setHeader('X-Accel-Buffering', 'no');
  return o => { res.write(JSON.stringify(o) + '\n'); if (typeof res.flush === 'function') res.flush(); };
}
async function cocokkanBarisRab(items, peringatan, label) {
  let cocok = 0;
  for (const it of items) {
    if (it.type === 'Jasa') { const a = it.accountCode ? await cocokMaster('akun', [it.accountCode]) : null; if (a) { it.accountName = a.nama; it.zahirAccountId = a.zid; cocok++; } else peringatan.push(`${label}: akun jasa "${it.accountCode || '-'}" untuk "${it.material}" tidak cocok dengan akun Zahir.`); continue; }
    const b = await cocokMaster('barang', [it.itemCode, it.material]);
    if (b) { it.itemCode = b.kode; it.zahirProductId = b.zid; if (!it.unit) it.unit = b.data.unit || ''; if (!it.unitPrice && b.data.harga) it.unitPrice = b.data.harga; cocok++; }
    else peringatan.push(`${label}: "${it.material}" tidak cocok dengan barang Zahir (kode/nama). Tetap diimpor; samakan namanya dengan barang Zahir agar bisa dikirim di PO.`);
    if (!it.unit) it.unit = 'Pcs';
  }
  return cocok;
}
app.get('/api/rabdoc/impor-dok/template', wrap(async (req, res) => {
  await cekAkses(req, 'rab', 'tambah');
  const prj = (await L.daftar('project').catch(() => [])).slice(0, 200);
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Impor RAB');
  const H = ['No. RAB', 'Kode Proyek', 'Tanggal', 'Keterangan', 'Jenis', 'Kode Barang', 'Kode Akun', 'Uraian', 'WBS', 'Volume', 'Satuan', 'Harga Satuan'];
  ws.addRow(H); ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B74B5' } };
  const p1 = prj[0]?.projectCode || 'PRJ-001', p2 = prj[1]?.projectCode || p1;
  for (const r of [['RAB-IMP-001', p1, hariIniStr(), 'RAB pekerjaan struktur', 'Barang', '', '', 'Semen Portland 50kg', 'Struktur', 120, 'Sak', 65000],
    ['RAB-IMP-001', p1, '', '', 'Barang', '', '', 'Besi beton 10mm', 'Struktur', 300, 'Batang', 82000],
    ['RAB-IMP-001', p1, '', '', 'Jasa', '', '6101', 'Upah tukang', 'Struktur', 40, 'Hari', 150000],
    ['', p2, hariIniStr(), 'RAB arsitektur', 'Barang', '', '', 'Cat tembok 25kg', 'Arsitektur', 12, 'Pail', 1250000]]) ws.addRow(r);
  ws.columns = [14, 14, 12, 26, 9, 14, 12, 32, 16, 10, 10, 14].map(width => ({ width }));
  const pt = wb.addWorksheet('Petunjuk'); pt.columns = [{ width: 110 }];
  for (const t of ['Cara impor RAB', '• Satu baris = satu baris RAB (barang atau jasa). Baris dengan No. RAB yang sama digabung menjadi satu dokumen RAB.',
    '• No. RAB boleh dikosongkan: nomor dibuat otomatis, dan baris dikelompokkan per Kode Proyek + Tanggal + Keterangan.',
    '• Kode Proyek wajib dan harus sudah terdaftar di Dynamic CMS (lihat sheet "Daftar Proyek").',
    '• Jenis: Barang atau Jasa. Barang dicocokkan ke barang Zahir lewat Kode Barang lalu nama; Jasa memakai Kode Akun Zahir.',
    '• Volume wajib > 0. Baris tanpa volume dipakai sebagai judul kelompok (WBS) untuk baris di bawahnya.',
    '• Tanggal: 25/12/2026 atau 2026-12-25. Harga boleh ditulis 1.250.000 atau 1250000.',
    '• Total RAB per proyek tidak boleh melebihi estimasi biaya proyek; dokumen yang melanggar ditandai di pratinjau dan tidak disimpan.']) pt.addRow([t]);
  pt.getRow(1).font = { bold: true, size: 13 };
  const dp = wb.addWorksheet('Daftar Proyek'); dp.addRow(['Kode Proyek', 'Nama Proyek', 'Pelanggan', 'Status']); dp.getRow(1).font = { bold: true };
  for (const p of prj) dp.addRow([p.projectCode, p.projectName || '', p.customer || '', p.status || '']);
  dp.columns = [{ width: 16 }, { width: 40 }, { width: 30 }, { width: 14 }];
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="template-impor-rab.xlsx"');
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
}));
// contoh terisi: memakai proyek, barang & akun yang sudah ada di data ini, jadi bisa langsung dicoba diimpor
app.get('/api/rabdoc/impor-dok/contoh', wrap(async (req, res) => {
  await cekAkses(req, 'rab', 'tambah');
  const prj = (await L.daftar('project').catch(() => [])).filter(p => p.projectCode);
  const brg = (await repo.listMaster(db, 'barang').catch(() => [])).filter(b => b.nama);
  const akun = (await repo.listMaster(db, 'akun').catch(() => [])).filter(a => a.kode && !a.data?.induk);
  const p1 = prj[0]?.projectCode || 'PRJ-001', p2 = prj[1]?.projectCode || p1, t = hariIniStr();
  const b = i => brg[i % Math.max(1, brg.length)] || null, a0 = akun.find(a => /upah|tenaga|jasa|beban/i.test(a.nama)) || akun[0] || null;
  const B = (no, p, ket, i, wbs, vol, harga) => { const x = b(i); return [no, p, ket ? t : '', ket, 'Barang', x?.kode || '', '', x?.nama || ['Semen Portland 50kg', 'Besi beton 10mm', 'Pasir beton', 'Keramik 40x40'][i % 4], wbs, vol, x?.data?.unit || 'Pcs', x?.data?.harga > 0 ? Number(x.data.harga) : harga]; };
  const rows = [
    B('RAB-CONTOH-01', p1, 'Contoh RAB pekerjaan struktur', 0, 'Struktur', 100, 65000),
    B('RAB-CONTOH-01', p1, '', 1, 'Struktur', 50, 82000),
    ['RAB-CONTOH-01', p1, '', '', 'Jasa', '', a0?.kode || '6101', 'Upah tukang', 'Struktur', 20, 'Hari', 150000],
    ['', '', '', '', '', '', '', 'FINISHING', '', '', '', ''],
    B('RAB-CONTOH-01', p1, '', 2, '', 10, 250000),
    B('', p2, 'Contoh RAB tanpa nomor (nomor dibuat otomatis)', 3, 'Arsitektur', 25, 90000),
  ];
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Impor RAB');
  ws.addRow(['No. RAB', 'Kode Proyek', 'Tanggal', 'Keterangan', 'Jenis', 'Kode Barang', 'Kode Akun', 'Uraian', 'WBS', 'Volume', 'Satuan', 'Harga Satuan']);
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B74B5' } };
  for (const r of rows) ws.addRow(r);
  ws.getRow(5).font = { bold: true, italic: true };
  ws.columns = [16, 14, 12, 40, 9, 14, 12, 32, 16, 10, 10, 14].map(width => ({ width }));
  const pt = wb.addWorksheet('Keterangan contoh'); pt.columns = [{ width: 110 }];
  for (const x of ['Contoh ini memakai proyek, barang dan akun dari data Anda, jadi bisa langsung diimpor untuk dicoba.',
    '• Baris 2–6 memakai No. RAB yang sama → menjadi satu dokumen RAB-CONTOH-01 (4 baris).',
    '• Baris "FINISHING" tanpa volume = judul kelompok: baris di bawahnya mendapat WBS "FINISHING".',
    '• Baris terakhir tanpa No. RAB → dokumen sendiri dengan nomor otomatis.',
    `• Bila No. RAB-CONTOH-01 sudah dipakai, ganti nomornya sebelum diimpor ulang.`]) pt.addRow([x]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="contoh-impor-rab.xlsx"');
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
}));
const hariIniStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// langkah 1: baca file → cocokkan ke master Zahir → uji simpan tiap dokumen (dibatalkan) → pratinjau
app.post('/api/rabdoc/impor-dok/cek', express.raw({ type: 'application/octet-stream', limit: '20mb' }), wrap(async (req, res) => {
  await cekAkses(req, 'rab', 'tambah');
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('File kosong.');
  const IMP = require('./impor'); const hasil = IMP.dokumenRab(IMP.bacaTabel(req.body, decodeURIComponent(String(req.get('x-nama-file') || ''))));
  const kirim = aliran(res), n = hasil.docs.length, u = siapa(req);
  kirim({ tahap: 'baca', n, baris: hasil.docs.reduce((s, d) => s + d.items.length, 0) });
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = hasil.docs[i], label = d.rabNo || `${d.projectCode} #${i + 1}`, pr = [];
    kirim({ tahap: 'cocok', i, n, label });
    const cocok = await cocokkanBarisRab(d.items, pr, label);
    kirim({ tahap: 'cek', i, n, label });
    let status = 'siap', pesan = '', total = d.items.reduce((s, it) => s + N(it.budgetQty) * N(it.unitPrice), 0);
    try { const r = await L.simpanRabDoc({ ...d, rabNo: d.rabNo || undefined }, u, null, { uji: true }); total = r.total; }
    catch (e) { status = 'galat'; pesan = e.status && e.status < 500 ? e.message : 'Gagal diperiksa: ' + e.message; }
    out.push({ ...d, cocok, total, status, pesan, peringatan: pr });
  }
  kirim({ tahap: 'selesai', docs: out, peringatan: hasil.peringatan.slice(0, 50) });
  res.end();
}));
// langkah 2: simpan dokumen yang dipilih satu per satu (dokumen yang gagal tidak menghentikan yang lain)
app.post('/api/rabdoc/impor-dok/simpan', wrap(async (req, res) => {
  await cekAkses(req, 'rab', 'tambah');
  const docs = Array.isArray(req.body?.docs) ? req.body.docs.slice(0, 100) : []; if (!docs.length) throw bad('Tidak ada dokumen RAB yang dipilih.');
  const kirim = aliran(res), u = siapa(req), hasil = [];
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i], label = d.rabNo || `${d.projectCode} #${i + 1}`;
    kirim({ tahap: 'simpan', i, n: docs.length, label });
    try { const r = await L.simpanRabDoc({ projectCode: d.projectCode, date: d.date, description: d.description, rabNo: d.rabNo || undefined, items: Array.isArray(d.items) ? d.items.slice(0, 300) : [] }, u, null, { impor: true }); hasil.push({ label, ok: true, kode: r.kode }); }
    catch (e) { hasil.push({ label, ok: false, pesan: e.status && e.status < 500 ? e.message : 'Gagal disimpan: ' + e.message }); }
    kirim({ tahap: 'hasil', i, n: docs.length, ...hasil[hasil.length - 1] });
  }
  kirim({ tahap: 'selesai', ok: hasil.filter(h => h.ok).length, gagal: hasil.filter(h => !h.ok).length, hasil });
  res.end();
}));
// ---- termin: status manual & kirim ke Zahir sebagai faktur penjualan ----
app.post('/api/termin/:id/status', wrap(async (req, res) => { await cekAkses(req, 'termin', 'proses'); res.json(await F.statusTermin(req.params.id, String(req.body?.status || ''), siapa(req))); }));
// BELUM TERVERIFIKASI: endpoint & bentuk body faktur penjualan Zahir. Dicoba /api/v2/sales_invoices; satu baris akun pendapatan senilai DPP.
const SI_EP = ['/api/v2/sales_invoices', '/api/v2/sales_invoice'];
app.post('/api/termin/:id/zahir', zwrap(async (req, res) => {
  await cekAkses(req, 'termin', 'proses');
  const t = await repo.findById(db, 'termin', req.params.id); if (!t) throw bad('Termin tidak ditemukan.', 404); if (t.data.status !== 'Disetujui') throw bad('Hanya termin yang sudah disetujui yang bisa dikirim ke Zahir.');
  const set = await L.pengaturan(db); const p = (await repo.findByKode(db, 'project', t.data.projectCode)).data;
  const pel = await cocokMaster('kontak', [p.zahirCustomerId, p.customer]); if (!pel) throw bad(`Pelanggan "${p.customer}" tidak ditemukan di kontak Zahir.`);
  const akun = await cocokMaster('akun', [set.akunPendapatan]); if (!akun) throw bad('Isi "Akun pendapatan termin" di Pengaturan dengan kode akun pendapatan Zahir.');
  const ctx = await bukaZahir(req);
  const body = { date: t.data.date || L.hariIni(), number: t.kode, description: `${t.data.jenis} ${t.data.jenis === 'Progress' ? t.data.progressPct + '% ' : ''}${p.projectName} · dari Dynamic CMS`.slice(0, 250), customer: { id: pel.zid }, ...(p.zahirId ? { project: { id: p.zahirId } } : {}),
    line_items: [{ account: { id: akun.zid }, description: `${t.data.jenis} ${t.kode}`, quantity: 1, unit_price: t.data.dpp, ...(p.zahirId ? { project: { id: p.zahirId } } : {}) }] };
  let last = '';
  for (const ep of SI_EP) {
    const r = await zfetch(ctx.base + ep, ctx.headers, 'POST', body);
    if (r.status === 404 && ep !== SI_EP[SI_EP.length - 1]) { last = errText(r); continue; }
    if (r.status === 401) throw Object.assign(bad('Sesi Zahir berakhir. Masuk ke Zahir lagi.', 401), { zahirLogin: true });
    if (r.status >= 300) { const msg = `Zahir menolak faktur penjualan (${ep}, HTTP ${r.status}): ${errText(r)}`; await L.catat(db, siapa(req).nama, 'kirim termin ke Zahir', 'termin', t.kode, msg, false); throw bad(msg, 502); }
    let x = r.json?.results ?? r.json?.data ?? r.json; if (Array.isArray(x)) x = x[0] || {};
    return res.json(await F.statusTermin(t.id, 'Ditagih', siapa(req), { id: String(x?.id ?? ''), number: String(x?.number ?? t.kode) }));
  }
  throw bad('Endpoint faktur penjualan Zahir tidak ditemukan: ' + last, 502);
}));
// ---- kurva S (boleh dibuka dari Progress Report maupun Jadwal & Kurva S) ----
app.get('/api/kurva-s/:proyek', wrap(async (req, res) => {
  const h = await hakApproval(req);
  if (!RULES.punya(h, 'progress', 'lihat') && !RULES.punya(h, 'jadwal', 'lihat')) await cekAkses(req, 'progress', 'lihat');
  res.json(await F.kurvaS(req.params.proyek));
}));
// ---- fitur baru: kasbon, jadwal dari RAB, posting upah & alat, cash flow, penerimaan barang, audit trail ----
app.post('/api/kasbon/:id/cairkan', wrap(async (req, res) => { await cekAkses(req, 'kasbon', 'proses'); res.json(await F.cairkanKasbon(req.params.id, siapa(req))); }));
app.post('/api/kasbon/:id/settle', wrap(async (req, res) => { await cekAkses(req, 'kasbon', 'proses'); res.json(await F.settleKasbon(req.params.id, req.body || {}, siapa(req))); }));
app.post('/api/jadwal/dari-rab', wrap(async (req, res) => { await cekAkses(req, 'jadwal', 'proses'); res.json(await F.tarikJadwalDariRab(String(req.body?.projectCode || ''), siapa(req))); }));
app.post('/api/absensi/post-biaya', wrap(async (req, res) => { await cekAkses(req, 'absensi', 'proses'); res.json(await F.postBiayaAbsensi(req.body || {}, siapa(req))); }));
app.post('/api/alat/:id/post-biaya', wrap(async (req, res) => { await cekAkses(req, 'alat', 'proses'); res.json(await F.postBiayaAlat(req.params.id, siapa(req))); }));
app.get('/api/cashflow', wrap(async (req, res) => { await cekAkses(req, 'cashflow', 'lihat'); res.json(await cachedRead(req, `cf:${req.query.proyek || ''}:${req.query.granularity || 'bulan'}`, () => F.cashflow({ projectCode: String(req.query.proyek || ''), granularity: String(req.query.granularity || 'bulan') }))); }));
app.get('/api/penerimaan', wrap(async (req, res) => { await cekAkses(req, 'penerimaan', 'lihat'); res.json(await F.penerimaanDaftar({ projectCode: String(req.query.proyek || ''), q: String(req.query.q || '') })); }));
app.get('/api/audit', wrap(async (req, res) => { await cekAkses(req, 'audit', 'lihat'); res.json(await F.auditDaftar(req.query || {})); }));
// ---- cetak dokumen resmi: data per jenis (hak 'cetak' modul dokumennya), template & kop (ubah = Pengaturan) ----
app.get('/api/dok/data/:jenis/:id', wrap(async (req, res) => { const m = CETAK.MODUL_JENIS[req.params.jenis]; if (!m) throw bad('Jenis dokumen tidak dikenal.', 404); await cekAkses(req, m, 'cetak'); res.json(await CETAK.dataDok(req.params.jenis, req.params.id, siapa(req))); }));
app.get('/api/dok/template', wrap(async (req, res) => { res.json({ ...(await CETAK.bacaTemplate()), kop: await CETAK.kop() }); }));
app.put('/api/dok/template/:jenis', wrap(async (req, res) => { await cekAkses(req, 'settings', 'ubah'); res.json(await CETAK.simpanTemplate(req.params.jenis, req.body || {}, siapa(req))); }));
app.post('/api/dok/template/:jenis/pakai', wrap(async (req, res) => { await cekAkses(req, 'settings', 'ubah'); res.json(await CETAK.pakaiTemplate(req.params.jenis, String(req.body?.id || 'bawaan'), siapa(req))); }));
app.delete('/api/dok/template/:jenis/:id', wrap(async (req, res) => { await cekAkses(req, 'settings', 'ubah'); res.json(await CETAK.hapusTemplate(req.params.jenis, req.params.id, siapa(req))); }));
app.put('/api/dok/kop', wrap(async (req, res) => { await cekAkses(req, 'settings', 'ubah'); res.json(await CETAK.simpanKop(req.body || {}, siapa(req))); }));
// ---- lampiran: hak akses mengikuti modul dokumennya ----
async function cekAksesLampiran(req, modul, tulis) { await cekAkses(req, modul, tulis ? 'ubah' : 'lihat'); }
app.get('/api/lampiran', wrap(async (req, res) => { const m = String(req.query.modul || ''); await cekAksesLampiran(req, m, false); res.json(await F.daftarLampiran(m, String(req.query.ref || ''))); }));
app.post('/api/lampiran', express.raw({ type: () => true, limit: '16mb' }), wrap(async (req, res) => {
  const m = String(req.query.modul || ''); await cekAksesLampiran(req, m, true);
  res.json(await F.simpanLampiran(m, String(req.query.ref || ''), decodeURIComponent(String(req.get('x-nama-file') || '')), String(req.get('content-type') || ''), Buffer.isBuffer(req.body) ? req.body : null, siapa(req)));
}));
app.get('/api/lampiran/:id', wrap(async (req, res) => {
  const r = await F.ambilLampiran(req.params.id); await cekAksesLampiran(req, r.modul, false);
  const gambar = /^image\/(png|jpeg|gif|webp)$/.test(r.mime) && req.query.unduh !== '1';
  res.setHeader('Content-Type', gambar ? r.mime : 'application/octet-stream'); res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
  res.setHeader('Content-Disposition', `${gambar ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(r.nama)}`); res.end(r.isi);
}));
app.delete('/api/lampiran/:id', wrap(async (req, res) => { const r = await F.ambilLampiran(req.params.id); await cekAksesLampiran(req, r.modul, true); await F.hapusLampiran(r.id, siapa(req)); res.json({ ok: true }); }));
// ---- kirim PO ke Zahir (pesanan pembelian) ----
// BELUM TERVERIFIKASI: nama endpoint & bentuk body pesanan pembelian. Dicoba /api/v2/purchases_orders lalu /api/v2/purchase_orders; body mengikuti pola faktur pembelian (supplier, warehouse, project, line_items).
const PO_EP = ['/api/v2/purchases_orders', '/api/v2/purchase_orders'];
const cocokMaster = (jenis, cands) => repo.cocokMaster(db, jenis, cands);
async function kirimPOZahir(ctx, pr, kode, nomor, ubah = false, alasan = '') {
  const set = await L.pengaturan(db);
  const vendor = await cocokMaster('kontak', [pr.zahirVendorId, pr.vendor]);
  if (vendor && vendor.data.vendor === false) throw bad(`"${vendor.nama}" bukan kontak bertipe Pemasok di Zahir. Pilih pemasok lain atau centang tipe Pemasok di Zahir.`);
  if (!vendor) throw bad(`Pemasok "${pr.vendor}" tidak ditemukan di kontak Zahir. Sinkronkan kontak di Integrasi Zahir, lalu pilih pemasok dari daftar.`);
  const gudang = await cocokMaster('gudang', [pr.zahirWarehouseId, pr.warehouse, set.poGudang]);
  let peminta = null;
  if (String(pr.requester || '').trim()) {
    peminta = await cocokMaster('kontak', [pr.zahirRequesterId, pr.requester]);
    if (!peminta) throw bad(`"Diminta oleh" (${pr.requester}) tidak ditemukan di kontak Zahir. Sinkronkan kontak, lalu pilih karyawan dari daftar.`);
    if (peminta.data.karyawan === false) throw bad(`"${peminta.nama}" bukan kontak bertipe Karyawan di Zahir. Pilih karyawan lain untuk "Diminta oleh".`);
  }
  const proj = (await db.q(`SELECT zahir_id FROM projects WHERE kode = $1`, [pr.projectCode])).rows[0] || {};
  const zp = proj.zahir_id ? { zid: proj.zahir_id } : null;
  const lines = [];
  // pajak baris → line_items[].taxes [{ id, code, name, rate }] (bentuk sama dengan GET purchases_orders)
  const pajakZ = async (it, rab, n) => { const kode = it.taxCode || ''; if (!kode) return {};
    const t = await cocokMaster('pajak', [it.zahirTaxId, kode]); if (!t) throw bad(`Baris ${n + 1}: pajak "${kode}" tidak ditemukan di Zahir. Sinkronkan pajak di Integrasi Zahir.`);
    return { taxes: [{ id: t.zid, code: t.kode, name: t.nama, rate: N(t.data.rate) }] }; };
  for (const [n, it] of L.itemsPR(pr).entries()) {
    const rabRow = (await db.q(`SELECT * FROM rab_items WHERE project_code = $1 AND material = $2 AND type = $3 AND ($4 = '' OR rab_doc = $4)`, [pr.projectCode, it.material, it.type === 'Jasa' ? 'Jasa' : 'Barang', pr.rabDoc || ''])).rows[0];
    const rab = rabRow ? repo.rowToDoc('rab', rabRow) : {};
    // jasa berbasis produk (kelompok produk non-stok) → dikirim sebagai baris produk seperti barang
    const jasaProduk = it.type === 'Jasa' && !!(it.zahirProductId || rab.zahirProductId || it.itemCode || rab.itemCode);
    if (it.type === 'Jasa' && !jasaProduk) {   // baris jasa: memakai akun Zahir (BELUM TERVERIFIKASI: line_items.account pada pesanan pembelian)
      const akun = await cocokMaster('akun', [it.zahirAccountId, rab.zahirAccountId, it.accountCode, rab.accountCode]);
      if (!akun) throw bad(`Baris ${n + 1}: akun jasa "${it.accountCode || rab.accountCode || ''}" tidak ditemukan di akun Zahir. Sinkronkan akun di Integrasi Zahir.`);
      const sat = await cocokMaster('satuan', [it.unit, 'Pcs']);
      lines.push({ account: { id: akun.zid }, ...(sat ? { unit: { id: sat.zid } } : {}), description: it.material, quantity: N(it.requestQty), unit_price: N(it.unitPrice), ...(N(it.discount) ? { discount: { rate: N(it.discount) } } : {}), ...(zp ? { project: { id: zp.zid } } : {}), ...(await pajakZ(it, rab, n)) });
      continue;
    }
    const barang = await cocokMaster('barang', [it.zahirProductId, rab.zahirProductId, it.itemCode, rab.itemCode, it.material]);
    if (!barang) throw bad(`Baris ${n + 1}: "${it.material}" tidak ditemukan di barang Zahir. Sinkronkan barang, lalu pilih barang dari daftar.`);
    lines.push({ product: { id: barang.zid }, quantity: N(it.requestQty), unit_price: N(it.unitPrice), ...(N(it.discount) ? { discount: { rate: N(it.discount) } } : {}), ...(barang.data.unit_id ? { unit: { id: barang.data.unit_id } } : {}), description: it.material, ...(zp ? { project: { id: zp.zid } } : {}), ...(await pajakZ(it, rab, n)) });
  }
  const body = { status: 'approved', is_unit_price_after_tax: false, date: pr.poDate || L.hariIni(), number: nomor, description: (pr.poNotes || pr.notes || '').slice(0, 250) || `${kode} · ${pr.projectCode} · dari Dynamic CMS`, supplier: { id: vendor.zid }, ...(gudang ? { warehouse: { id: gudang.zid } } : {}), ...(zp ? { project: { id: zp.zid } } : {}), ...(peminta ? { employees: [{ contact: { id: peminta.zid, code: peminta.kode, name: peminta.nama } }] } : {}), line_items: lines };
  let last = '';
  const eps = ubah && pr.zahirPoEp ? [pr.zahirPoEp, ...PO_EP.filter(e => e !== pr.zahirPoEp)] : PO_EP;
  for (const ep of eps) {
    // perubahan PO di Zahir wajib menyertakan alasan (reason)
    const qs = ubah ? '?' + new URLSearchParams({ reason: alasan }) : '';
    const r = await zfetch(`${ctx.base}${ep}${ubah ? '/' + encodeURIComponent(pr.zahirPoId) : ''}${qs}`, ctx.headers, ubah ? 'PUT' : 'POST', ubah ? { ...body, reason: alasan } : body);
    if (r.status === 404 && ep !== eps[eps.length - 1]) { last = errText(r); continue; }
    if (r.status === 401) throw Object.assign(bad('Sesi Zahir berakhir. Masuk ke Zahir lagi.', 401), { zahirLogin: true });
    if (r.status >= 300) throw bad(`Zahir menolak ${ubah ? 'perubahan ' : ''}pesanan pembelian (${ep}, HTTP ${r.status}): ${errText(r)}`, 502);
    let x = r.json?.results ?? r.json?.data ?? r.json; if (Array.isArray(x)) x = x[0] || {};
    return { id: String(x?.id ?? ''), number: String(x?.number ?? x?.transaction_number ?? nomor), ep };
  }
  throw bad('Endpoint pesanan pembelian Zahir tidak ditemukan: ' + last, 502);
}
app.put('/api/m/procurement/:id/po', zwrap(async (req, res) => {
  await cekAkses(req, 'po', 'ubah');
  const r0 = await repo.findById(db, 'procurement', req.params.id); if (!r0) throw bad('Dokumen tidak ditemukan.', 404);
  const alasan = String(req.body?.alasan || '').trim().slice(0, 500); if (!alasan) throw bad('Alasan perubahan wajib diisi.');
  const diZahir = !!r0.data.zahirPoId && req.body?.zahir !== false;
  if (diZahir) await cekAkses(req, 'po', 'proses');
  const ctx = diZahir ? await bukaZahir(req) : null;
  try { res.json(await L.ubahPO(req.params.id, siapa(req), diZahir ? (pr, kode, nomor) => kirimPOZahir(ctx, pr, kode, nomor, true, alasan) : null, req.body?.po || {}, alasan)); }
  catch (e) { if (diZahir && !e.zahirLogin) await L.catat(db, siapa(req).nama, 'perbarui PO di Zahir', 'procurement', r0.kode, e.message, false); throw e; }
}));
app.delete('/api/m/procurement/:id/po', zwrap(async (req, res) => {
  await cekAkses(req, 'po', 'hapus');
  const r0 = await repo.findById(db, 'procurement', req.params.id); if (!r0) throw bad('Dokumen tidak ditemukan.', 404);
  const alasan = String(req.body?.alasan || '').trim().slice(0, 500); if (!alasan) throw bad('Alasan penghapusan wajib diisi.');
  const diZahir = !!r0.data.zahirPoId && req.body?.keZahir !== false;
  if (diZahir) await cekAkses(req, 'po', 'proses');
  const ctx = diZahir ? await bukaZahir(req) : null;
  const hapus = diZahir ? async d => {
    const eps = d.zahirPoEp ? [d.zahirPoEp, ...PO_EP.filter(e => e !== d.zahirPoEp)] : PO_EP; let last = '';
    for (const ep of eps) {
      // Zahir mewajibkan alasan penghapusan: dikirim di body (reason) dan juga di query
      const q = new URLSearchParams({ reason: alasan });
      const r = await zfetch(`${ctx.base}${ep}/${encodeURIComponent(d.zahirPoId)}?${q}`, ctx.headers, 'DELETE', { reason: alasan });
      if (r.status === 401) throw Object.assign(bad('Sesi Zahir berakhir. Masuk ke Zahir lagi.', 401), { zahirLogin: true });
      if (r.status < 300) return;
      if (r.status === 404 && ep !== eps[eps.length - 1]) { last = errText(r); continue; }
      if (r.status === 404) return;   // sudah tidak ada di Zahir → lanjut hapus di CMS
      const msg = `Zahir menolak menghapus PO ${d.zahirPoNumber || ''} (HTTP ${r.status}): ${errText(r)}`; await L.catat(db, siapa(req).nama, 'hapus PO di Zahir', 'procurement', r0.kode, msg, false); throw bad(msg, 502);
    }
  } : null;
  const out = await L.hapusPO(req.params.id, siapa(req), hapus, alasan, !!r0.data.zahirPoId && !diZahir);
  res.json(out);
}));
app.post('/api/m/procurement/:id/po', zwrap(async (req, res) => {
  await cekAkses(req, 'po', 'tambah');
  const keZahir = req.body?.zahir !== false; let ctx = null;
  if (keZahir) { await cekAkses(req, 'po', 'proses'); ctx = await bukaZahir(req); }
  try { res.json(await L.terbitkanPO(req.params.id, siapa(req), keZahir ? (pr, kode, nomor) => kirimPOZahir(ctx, pr, kode, nomor) : null, req.body?.po || {})); }
  catch (e) { if (keZahir && !e.zahirLogin && !e.lebihBudget && e.status !== 404) { const k = (await db.q(`SELECT kode FROM purchase_requests WHERE id = $1`, [Number(req.params.id) || 0])).rows[0]?.kode; await L.catat(db, siapa(req).nama, 'kirim PO ke Zahir', 'procurement', k, e.message, false); } throw e; }
}));

// ---- tarik biaya aktual dari faktur pembelian Zahir (laporan purchase invoice detail) ----
function bulanan(d1, d2) { const out = []; let a = new Date(d1 + 'T00:00:00Z'); const end = new Date(d2 + 'T00:00:00Z'); while (a <= end) { const b = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 0)); out.push([a.toISOString().slice(0, 10), (b < end ? b : end).toISOString().slice(0, 10)]); a = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 1)); } return out; }
async function lapZahir(ctx, def, d1, d2) {
  const out = []; let ep = null, period;
  for (const [x, y] of bulanan(d1, d2)) {
    for (let page = 1; page <= 200; page++) {
      let r = null, err = '';
      for (const e of (ep ? [ep] : def.ep)) {
        for (const p of (period !== undefined ? [period] : def.period)) {
          const q = new URLSearchParams({ ...(page > 1 ? { page } : {}), per_page: 500, ...(p ? { period: p } : {}), 'date[$gte]': x, 'date[$lte]': y, ...def.query });
          r = await zfetch(`${ctx.base}${e}?${q}`, ctx.headers);
          if (r.status < 300) { ep = e; period = p; break; } err = `${e}: ${errText(r)}`; if (r.status === 404 || r.status === 401) break;
        }
        if (r.status < 300) break;
      }
      if (!r || r.status >= 300) throw Object.assign(bad('Laporan faktur pembelian Zahir tidak bisa diambil — ' + err, r && r.status === 401 ? 401 : 502), { zahirLogin: r && r.status === 401 });
      const rows = LAP.listOf(r.json); out.push(...rows); const pc = r.json?.page_context || {}; const tp = Number(pc.total_pages) || 0;
      if (rows.length < 500 || (tp && page >= tp)) break;
    }
  }
  return { mentah: out, ep, period };
}
// ---- Project Costing ----
app.get('/api/costing/:proyek', wrap(async (req, res) => { await cekAkses(req, 'cost', 'lihat'); const sub = req.query.sub === '1';
  res.json(await cachedRead(req, `costing:${req.params.proyek}${sub ? ':sub' : ''}`, () => sub ? L.costingGabung(req.params.proyek) : L.costing(req.params.proyek))); }));
// Actual dari buku besar Zahir: /api/v2/reports/general_ledger difilter project[code] = kode proyek CMS (= kode proyek di Zahir).
// BELUM TERVERIFIKASI bentuk baris; dibaca longgar (akun, debit/kredit atau amount+sign, transaksi, barang). Yang diambil: akun biaya
// (kode berawalan sesuai Pengaturan "akunBiaya", bawaan 5 dan 6) dan akun jasa yang dipakai di RAB. Nilai = debit − kredit.
function barisGL(r, induk = {}) {
  const anak = ['transactions', 'details', 'items', 'entries', 'journals', 'rows', 'lines'].map(k => r?.[k]).find(a => Array.isArray(a) && a.length);
  const akun = r.account || (r.code && r.name && !r.transaction ? { code: r.code, name: r.name } : null) || induk.account;
  return anak ? anak.flatMap(a => barisGL(a, { account: akun })) : [{ ...r, account: r.account || induk.account }];
}
// jenis transaksi buku besar (untuk ringkasan hasil tarik): dari tipe transaksi, atau awalan nomor bukti bila tipe tidak ada
function jenisTrx(t, no) {
  const s = `${t} ${no}`.toLowerCase();
  if (/payment|pembayaran|kas ?keluar|cash ?(out|disburse)|expense|pengeluaran|\bbkk\b|\bck\b|^\s*(bkk|kk|ck)[-/.]/.test(s)) return 'Kas keluar';
  if (/invoice|faktur|\bpi\b|^\s*pi[-/.]/.test(s)) return 'Faktur pembelian';
  if (/receipt|penerimaan|\bgrn\b|^\s*(rc|prc)[-/.]/.test(s)) return 'Penerimaan barang';
  if (/journal|jurnal|\bju\b|^\s*ju[-/.]/.test(s)) return 'Jurnal umum';
  return 'Lainnya';
}
function normGL(x) {
  const acc = x.account || {}; const sign = String(x.sign ?? x.type ?? '').toLowerCase();
  let debit = angkaPertama(x.debit, x.debit_amount, x.amount_debit, x.amount?.debit, x.mutation?.debit), kredit = angkaPertama(x.credit, x.credit_amount, x.amount_credit, x.amount?.credit, x.mutation?.credit);
  if (debit == null && kredit == null) { const a = angkaPertama(typeof x.amount === 'object' ? null : x.amount, x.value, x.total); if (a != null) { if (/^(c|credit|kredit|-1)$/.test(sign)) kredit = a; else debit = a; } }
  const jenisT = String(x.transaction?.type ?? x.transaction?.transaction_type ?? x.transaction_type ?? x.type_transaction ?? x.source ?? x.journal_type ?? '');
  return { akun: String(acc.code ?? x.account_code ?? ''), namaAkun: acc.name ?? x.account_name ?? '', debit: N(debit), kredit: N(kredit), no: x.transaction?.number ?? x.number ?? x.reference ?? '', tgl: String(x.transaction?.date ?? x.date ?? '').slice(0, 10), jenis: jenisTrx(jenisT, x.transaction?.number ?? x.number ?? ''),
    ket: x.description ?? x.transaction?.description ?? x.memo ?? x.note ?? '', produk: x.product?.code ?? x.item?.code ?? '', awal: x.is_beginning_balance === true || /saldo awal|beginning/i.test(String(x.description ?? x.type ?? '')) };
}
app.post('/api/costing/:proyek/tarik', zwrap(async (req, res) => {
  await cekAkses(req, 'cost', 'proses');
  const kode = req.params.proyek; const pRow = await repo.findByKode(db, 'project', kode); if (!pRow) throw bad('Proyek tidak ditemukan.', 404);
  const p = pRow.data;
  if (proyekNA(kode, p.projectName)) throw bad(`Proyek ${kode} adalah proyek "N/A" Zahir (transaksi tanpa proyek), tidak ditarik ke Project Costing.`);
  // bawaan: dari 1 Januari tahun sebelum proyek mulai (uang muka/biaya awal sering sebelum tanggal mulai) s.d. hari ini; seluruh baris buku besar proyek diganti
  const d2 = isDate(req.body?.sampai) ? req.body.sampai : L.hariIni(); const rentang = isDate(req.body?.dari);
  const d1 = rentang ? req.body.dari : `${Number(String(isDate(p.startDate) && p.startDate <= d2 ? p.startDate : d2).slice(0, 4)) - 1}-01-01`;
  const ctx = await bukaZahir(req); const set = await L.pengaturan(db);
  const mentah = await zList(ctx, '/api/v2/reports/general_ledger', 60, { period: 'daily', 'date[$gte]': d1, 'date[$lte]': d2, 'project[code][$gte]': kode, 'project[code][$lte]': kode, label_currency: 'Base Currency', display_currency: 'amount', 'isort[transaction.date]': '1', 'isort[sign]': '1', 'isort[transaction.number]': '1' });
  const rab = (await db.q(`SELECT * FROM rab_items WHERE project_code = $1`, [kode])).rows.map(r => repo.toLegacyRow('rab', repo.rowToDoc('rab', r)));
  const akunJasa = new Set(rab.filter(r => r.data.type === 'Jasa' && r.data.accountCode).map(r => String(r.data.accountCode)));
  const awalan = awalanBiaya(set);
  const baris = mentah.flatMap(r => barisGL(r)).map(normGL).filter(x => !x.awal && x.akun && (akunJasa.has(x.akun) || awalan.some(a => x.akun.startsWith(a))) && Math.abs(x.debit - x.kredit) > 0.004);
  if (mentah.length && !baris.length && !mentah.flatMap(r => barisGL(r)).some(x => normGL(x).akun)) { await L.catat(db, siapa(req).nama, 'tarik buku besar Zahir', 'cost', kode, 'Baris buku besar tidak terbaca. Contoh field: ' + JSON.stringify(mentah[0]).slice(0, 1500), false); throw bad('Format buku besar Zahir belum dikenali. Contoh respons dicatat di Riwayat aktivitas (Integrasi Zahir).'); }
  const c = await db.connect(); let n = 0, total = 0;
  try {
    await c.query('BEGIN');
    // buku besar sudah memuat faktur pembelian, kas keluar, dan jurnal: baris "Faktur Zahir" lama proyek ini diganti supaya tidak terhitung dua kali
    if (rentang) await c.query(`DELETE FROM project_costs WHERE source IN ('GL Zahir', 'Faktur Zahir', 'Kas Keluar Zahir') AND project_code = $1 AND date BETWEEN $2 AND $3`, [kode, d1, d2]);
    else await c.query(`DELETE FROM project_costs WHERE source IN ('GL Zahir', 'Faktur Zahir', 'Kas Keluar Zahir') AND project_code = $1`, [kode]);
    const perJenis = {};
    for (const x of baris) {
      const pos = rab.find(r => r.data.type === 'Jasa' && String(r.data.accountCode) === x.akun) || (x.produk && rab.find(r => r.data.itemCode === x.produk)) || null;
      const v = Math.round((x.debit - x.kredit) * 100) / 100; total += v; n++; perJenis[x.jenis] = (perJenis[x.jenis] || 0) + 1;
      await L.tambah(c, 'cost', { projectCode: kode, costCode: x.akun, accountCode: x.akun, description: `${x.no ? x.no + ' · ' : ''}${x.ket || x.namaAkun}`.slice(0, 300), costType: 'Actual', amount: v, date: x.tgl || d2, status: 'Posted', source: 'GL Zahir', zahirRef: x.no, ...(pos ? { rabLine: String(pos.id) } : {}) }, siapa(req).nama);
    }
    const cur = (await c.query(`SELECT v FROM pengaturan WHERE k = 'gl_sinkron'`)).rows[0]?.v || {}; cur[kode] = { waktu: new Date().toISOString(), dari: d1, sampai: d2, baris: n, total, perJenis };
    req._perJenis = perJenis;
    await c.query(`INSERT INTO pengaturan (k, v) VALUES ('gl_sinkron', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [cur]);
    await L.catat(c, siapa(req).nama, 'tarik buku besar Zahir', 'cost', kode, `${d1} s.d. ${d2}: ${n} baris biaya, total ${Math.round(total)}`);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  const rinci = Object.entries(req._perJenis || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  res.json({ baris: n, total, dari: d1, sampai: d2, perJenis: req._perJenis || {}, pesan: `Buku besar Zahir ditarik: ${n} baris biaya (${d1} s.d. ${d2})${rinci ? ` — ${rinci}` : ''}.` });
}));
app.post('/api/zahir/biaya', zwrap(async (req, res) => {
  await cekAkses(req, 'cost', 'proses');
  const d1 = String(req.body?.dari || ''), d2 = String(req.body?.sampai || ''); if (!isDate(d1) || !isDate(d2) || d1 > d2) throw bad('Periode tidak valid.');
  const ctx = await bukaZahir(req); const { mentah, ep } = await lapZahir(ctx, LAP.LAPORAN.pembelian, d1, d2);
  const peta = {}; const rows = LAP.seragam(mentah.flatMap(r => LAP.pecah(r)), peta);
  const proyek = (await db.q(`SELECT * FROM projects`)).rows.map(r => repo.toLegacyRow('project', repo.rowToDoc('project', r))).filter(p => !proyekNA(p.kode, p.data.projectName));
  const cocok = r => proyekNA(r.kode_area, r.nama_area) ? '' : (proyek.find(p => r.zid_area && p.data.zahirId === r.zid_area) || proyek.find(p => r.kode_area && p.kode.toLowerCase() === r.kode_area.toLowerCase()) || proyek.find(p => r.nama_area && String(p.data.projectName || '').toLowerCase() === r.nama_area.toLowerCase()) || {}).kode;
  const grup = new Map(); let tanpa = 0;
  for (const r of rows) { const pk = cocok(r); if (!pk) { tanpa++; continue; } const k = `ZPI-${r.nomor}-${pk}`; const g = grup.get(k) || { projectCode: pk, nomor: r.nomor, tanggal: r.tanggal, pemasok: r.nama_pemasok, nilai: 0 }; g.nilai += r.nilai; grup.set(k, g); }
  // kas keluar Zahir (/api/v2/cash_outs): baris berproyek pada akun biaya (awalan Pengaturan, bawaan 5/6/7/9), dijumlahkan per bukti × proyek
  const set = await L.pengaturan(db); let kk = { baris: [], ep: '' };
  try { kk = await tarikKasKeluarZahir(ctx, d1, d2, set); } catch (e) { if (e.zahirLogin) throw e; if (e.http !== 404) throw e; kk.ep = 'cash_outs tidak tersedia'; }
  for (const r of kk.baris) { if (!r.projectCode) { tanpa++; continue; } const k = `ZKK-${r.receiptNumber}-${r.projectCode}`; const g = grup.get(k) || { kas: true, projectCode: r.projectCode, nomor: r.receiptNumber, tanggal: r.receiptDate, pemasok: r.vendor, nilai: 0 }; g.nilai += r.amount; grup.set(k, g); }
  const u = siapa(req); let baru = 0, ubah = 0; const c = await db.connect();
  try {
    await c.query('BEGIN');
    for (const [k, g] of grup) {
      const data = g.kas ? { projectCode: g.projectCode, costCode: 'KK', description: `Kas keluar ${g.nomor}${g.pemasok ? ' — ' + g.pemasok : ''}`, costType: 'Actual', amount: Math.round(g.nilai * 100) / 100, date: g.tanggal || d2, status: 'Posted', source: 'Kas Keluar Zahir', zahirNumber: g.nomor }
        : { projectCode: g.projectCode, costCode: 'PI', description: `Faktur pembelian ${g.nomor}${g.pemasok ? ' — ' + g.pemasok : ''}`, costType: 'Actual', amount: Math.round(g.nilai * 100) / 100, date: g.tanggal || d2, status: 'Posted', source: 'Faktur Zahir', zahirNumber: g.nomor };
      const ada = await L.cariKode(c, 'cost', k, true); if (ada) { await L.ubahData(c, 'cost', ada.id, { ...ada.data, ...data }); ubah++; } else { await L.tambah(c, 'cost', data, u.nama, k); baru++; }
    }
    await L.catat(c, u.nama, 'tarik biaya Zahir', 'cost', null, `${d1} s.d. ${d2}: ${baru} baru, ${ubah} diperbarui, ${tanpa} baris tanpa proyek CMS (${ep} + ${kk.ep})`);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  res.json({ baru, ubah, tanpaProyek: tanpa, faktur: new Set(rows.map(r => r.nomor)).size, kasKeluar: new Set(kk.baris.filter(r => r.projectCode).map(r => r.receiptNumber)).size, kasKeluarEp: kk.ep, ep, peta, contoh: req.body?.cek ? mentah.slice(0, 2) : undefined });
}));
// ---- actual & penerimaan dari transaksi Zahir: Purchase Receipt + Purchase Invoice ----
// aturan: semua baris Receipt dihitung; baris Invoice dihitung hanya bila TIDAK berasal dari Receipt (invoice tarik PO / langsung),
// supaya barang & biaya tidak terhitung dua kali. Status batal/draft dilewati.
const STATUS_LEWAT = /^(void|voided|cancel+ed|canceled|deleted|draft|rejected)$/i;
const ABAIKAN_REF = new Set(['product', 'unit', 'account', 'project', 'department', 'warehouse', 'discount', 'taxes', 'attachments', 'serial_numbers', 'lots']);
function sumberBaris(line, induk) {   // 'receipt' | 'order' | ''
  let s = '';
  for (const [k, v] of Object.entries(line || {})) {
    if (!v || typeof v !== 'object' || ABAIKAN_REF.has(k)) continue;
    const t = String(v.transaction?.type || v.type || k);
    if (/receipt/i.test(t) || /receipt/i.test(k)) return 'receipt';
    if (/order/i.test(t) || /order/i.test(k)) s = 'order';
  }
  if (!s && Array.isArray(induk?.receipts) && induk.receipts.length) return 'receipt';
  if (!s && Array.isArray(induk?.orders) && induk.orders.length) return 'order';
  return s;
}
const noPO = (line, induk) => String(line?.order?.transaction?.number || line?.purchases_order?.number || (Array.isArray(induk?.orders) && induk.orders.length === 1 ? induk.orders[0].number : '') || '');
async function detailSemua(ctx, ep, daftar, paralel = 4) {
  const out = []; let i = 0;
  const kerja = async () => { while (i < daftar.length) { const x = daftar[i++];
    const r = await zfetch(`${ctx.base}${ep}/${encodeURIComponent(x.id)}`, ctx.headers);
    if (r.status === 401) throw Object.assign(bad('Sesi Zahir berakhir. Masuk ke Zahir lagi.', 401), { zahirLogin: true });
    if (r.status >= 300) throw bad(`${ep}/${x.id}: ${errText(r)}`, 502);
    let d = r.json?.results ?? r.json?.data ?? r.json; if (Array.isArray(d)) d = d[0]; out.push(d || x); } };
  await Promise.all(Array.from({ length: Math.min(paralel, daftar.length) }, kerja));
  return out;
}
// daftar transaksi diurutkan tanggal terbaru (isort[date]=-1, sama seperti layar Zahir) dan berhenti begitu melewati tanggal awal
async function daftarTransaksi(ctx, ep, d1, d2) {
  const out = [];
  for (let page = 1; page <= 200; page++) {
    const qs = new URLSearchParams({ 'isort[date]': '-1', 'isort[number]': '-1', page, per_page: 50 });
    const r = await zfetch(`${ctx.base}${ep}?${qs}`, ctx.headers);
    if (r.status === 401) throw Object.assign(bad('Sesi Zahir berakhir. Masuk ke Zahir lagi.', 401), { zahirLogin: true });
    if (r.status >= 300) throw Object.assign(bad(`${ep}: ${errText(r)}`, r.status === 404 ? 404 : 502), { http: r.status });
    const rows = LAP.listOf(r.json); if (!rows.length) break;
    for (const x of rows) { const t = String(x.date || '').slice(0, 10); if ((!t || (t >= d1 && t <= d2)) && !STATUS_LEWAT.test(String(x.status || ''))) out.push(x); }
    const tua = rows.map(x => String(x.date || '').slice(0, 10)).filter(Boolean).sort()[0];
    const pc = r.json?.page_context || {}; if ((tua && tua < d1) || (Number(pc.total_pages) && page >= Number(pc.total_pages)) || rows.length < 50) break;
  }
  return out;
}
async function tarikPembelianZahir(ctx, d1, d2) {
  const rec = await daftarTransaksi(ctx, '/api/v2/purchases_receipts', d1, d2);
  let inv = [];
  try { inv = await daftarTransaksi(ctx, '/api/v2/purchases_invoices', d1, d2); }
  catch (e) { if (e.zahirLogin) throw e; if (e.http !== 404) throw e; }
  const [dRec, dInv] = [await detailSemua(ctx, '/api/v2/purchases_receipts', rec), await detailSemua(ctx, '/api/v2/purchases_invoices', inv)];
  const proyek = (await db.q(`SELECT kode, zahir_id FROM projects`)).rows;
  const kodeProyek = p => { if (!p || proyekNA(p.code, p.name)) return ''; const a = proyek.find(x => p.id && x.zahir_id === String(p.id)) || proyek.find(x => p.code && x.kode.toLowerCase() === String(p.code).toLowerCase()); return a ? a.kode : ''; };
  const norm = [];
  const tambah = (sumber, h, line, i) => {
    const kurs = N(h.exchange_rate) || 1, qty = N(line.quantity), pr = line.product || {};
    const nilai = N(line.subtotal_after_discount ?? (qty * N(line.unit_price))) * kurs;
    norm.push({ kode: `${sumber === 'invoice' ? 'ZPI' : 'ZRC'}-${h.id}-${line.line_number || i + 1}`.slice(0, 120), receiptNumber: String(h.number || '').slice(0, 120), receiptDate: String(h.date || '').slice(0, 10) || d2,
      projectCode: kodeProyek(line.project || h.project), vendor: String(h.supplier?.name || '').slice(0, 300), warehouse: String(line.warehouse?.name || h.warehouse?.name || '').slice(0, 120),
      itemCode: String(pr.code || '').slice(0, 80), material: String(pr.name || line.description || 'Pembelian').slice(0, 200), qty, unit: String(line.unit?.name || line.unit?.code || pr.unit?.name || '').slice(0, 40),
      unitPrice: N(line.unit_price) * kurs, amount: Math.round(nilai * 100) / 100, zahirProductId: String(pr.id || '').slice(0, 80), zahirId: String(h.id || '').slice(0, 80),
      status: String(h.status || 'approved'), sumber, poNumber: noPO(line, h).slice(0, 120) });
  };
  for (const h of dRec) (h.line_items || []).forEach((l, i) => tambah('receipt', h, l, i));
  let lewat = 0;
  for (const h of dInv) (h.line_items || []).forEach((l, i) => { if (sumberBaris(l, h) === 'receipt') { lewat++; return; } tambah('invoice', h, l, i); });
  // kas keluar berproyek (akun biaya) ikut sebagai actual; yang tanpa proyek / proyek N/A tidak dibawa
  let kk = { baris: [], n: 0, ep: 'cash_outs tidak tersedia' };
  try { kk = await tarikKasKeluarZahir(ctx, d1, d2, await L.pengaturan(db), kodeProyek); } catch (e) { if (e.zahirLogin) throw e; if (e.http !== 404) throw e; }
  norm.push(...kk.baris.filter(r => r.projectCode));
  return { norm, ep: `purchases_receipts (${dRec.length}) + purchases_invoices (${dInv.length}, ${lewat} baris dari receipt dilewati) + ${kk.ep}` };
}
// ---- kas keluar Zahir: GET /api/v2/cash_outs (daftar) + /api/v2/cash_outs/:id (rincian). Dibaca longgar: baris di line_items/details/items/…,
// nilai dari amount/debit/…, proyek dari baris atau kepala bukti. Hanya akun biaya (awalan Pengaturan) yang dihitung. ----
async function tarikKasKeluarZahir(ctx, d1, d2, set, kodeProyekFn) {
  const daftar = await daftarTransaksi(ctx, '/api/v2/cash_outs', d1, d2);
  const det = await detailSemua(ctx, '/api/v2/cash_outs', daftar);
  let kodeProyek = kodeProyekFn;
  if (!kodeProyek) { const proyek = (await db.q(`SELECT kode, zahir_id, project_name FROM projects`)).rows.filter(x => !proyekNA(x.kode, x.project_name));
    kodeProyek = p => { if (!p || proyekNA(p.code, p.name)) return ''; const a = proyek.find(x => p.id && x.zahir_id === String(p.id)) || proyek.find(x => p.code && x.kode.toLowerCase() === String(p.code).toLowerCase()); return a ? a.kode : ''; }; }
  const baris = [];
  for (const h of det) {
    const kurs = N(h.exchange_rate) || 1, nomor = String(h.number || h.code || h.id || '').slice(0, 120), tgl = String(h.date || '').slice(0, 10) || d2;
    const penerima = String(h.contact?.name || h.payee?.name || h.payee || h.supplier?.name || h.paid_to || '').slice(0, 300);
    const lines = ['line_items', 'details', 'items', 'accounts', 'entries', 'lines'].map(k => h[k]).find(a => Array.isArray(a) && a.length);
    // bentuk Zahir: line_items[].amount sudah dalam mata uang dasar (amount_origin = mata uang asli); kurs hanya dipakai bila amount_origin tidak ada
    const daftarB = lines ? lines.map(l => ({ project: l.project || h.project, akun: l.account || {}, nilai: angkaPertama(l.amount, l.debit, l.value, l.subtotal, l.total, l.nominal), dasar: l.amount_origin != null, ket: l.note || l.description || l.memo || h.description || '' }))
      : [{ project: h.project, akun: {}, nilai: angkaPertama(h.cash?.amount, h.amount, h.total, h.grand_total, h.total_amount), dasar: h.cash?.amount_origin != null, ket: h.description || h.memo || '' }];
    daftarB.forEach((l, i) => {
      if (!akunBiayaOk(set, l.akun.code ?? l.akun.account_code)) return;
      const v = Math.round(N(l.nilai) * (l.dasar ? 1 : kurs) * 100) / 100; if (!v) return;
      baris.push({ kode: `ZKK-${h.id}-${i + 1}`.slice(0, 120), receiptNumber: nomor, receiptDate: tgl, projectCode: kodeProyek(l.project), vendor: penerima, warehouse: '', itemCode: String(l.akun.code || '').slice(0, 80),
        material: String(l.ket || l.akun.name || 'Kas keluar').slice(0, 200), qty: 1, unit: '', unitPrice: v, amount: v, zahirProductId: '', zahirId: String(h.id || '').slice(0, 80), status: String(h.status || 'approved'), sumber: 'kaskeluar', poNumber: '' });
    });
  }
  return { baris, n: det.length, ep: `cash_outs (${det.length})` };
}
async function tarikReceiptLaporan(ctx, d1, d2) {
  let mentah = [], ep = '';
  try {
    const rep = await lapZahir(ctx, LAP.LAPORAN.penerimaan, d1, d2);
    mentah = rep.mentah; ep = rep.ep;
  } catch (e) {
    if (e.zahirLogin) throw e;
    if (!/404|not found|tidak ditemukan/i.test(e.message)) throw e;
    let lastErr = e.message;
    for (const de of LAP.LAPORAN.penerimaan.directEp) {
      try {
        mentah = await zList(ctx, de, 60, { per_page: 200 });
        ep = de; break;
      } catch (e2) { if (e2.status === 401) throw Object.assign(e2, { zahirLogin: true }); lastErr = e2.message; }
    }
    if (!ep) throw bad('Endpoint Purchase Receipt Zahir tidak ditemukan: ' + lastErr, 502);
  }
  const peta = {};
  const rows = LAP.seragam(mentah.flatMap(r => LAP.pecah(r)), peta).filter(r => !r.tanggal || (r.tanggal >= d1 && r.tanggal <= d2));
  const proyek = (await db.q(`SELECT * FROM projects`)).rows.map(r => repo.toLegacyRow('project', repo.rowToDoc('project', r)));
  const prod = await repo.listMaster(db, 'barang');
  const cocokProyek = r => (proyek.find(p => r.zid_area && p.data.zahirId === r.zid_area) || proyek.find(p => r.kode_area && p.kode.toLowerCase() === r.kode_area.toLowerCase()) || proyek.find(p => r.nama_area && String(p.data.projectName || '').toLowerCase() === r.nama_area.toLowerCase()) || {}).kode || '';
  const cocokBarang = r => prod.find(p => (r.product_id && p.zid === r.product_id) || (r.kode_produk && p.kode.toLowerCase() === r.kode_produk.toLowerCase()) || (r.nama_produk && p.nama.toLowerCase() === r.nama_produk.toLowerCase()));
  const norm = rows.map((r, i) => {
    const pk = cocokProyek(r), br = cocokBarang(r);
    const no = r.nomor || r.tanggal || `PRCV-${i + 1}`;
    const mat = r.nama_produk || r.keterangan || br?.nama || r.kode_produk || 'Penerimaan Pembelian';
    return {
      kode: `ZRC-${no}-${i + 1}`.slice(0, 120),
      receiptNumber: no.slice(0, 120),
      receiptDate: r.tanggal || d2,
      projectCode: pk,
      vendor: r.nama_pemasok.slice(0, 300),
      warehouse: r.gudang.slice(0, 120),
      itemCode: (r.kode_produk || br?.kode || '').slice(0, 80),
      material: mat.slice(0, 200),
      qty: N(r.qty),
      unit: (r.satuan || br?.data?.unit || '').slice(0, 40),
      unitPrice: N(r.harga),
      amount: Math.round(N(r.nilai) * 100) / 100,
      zahirProductId: (r.product_id || br?.zid || '').slice(0, 80),
      zahirId: String(r.nomor || '').slice(0, 80),
      status: r.status || 'Posted',
    };
  });
  return { norm, ep };
}
app.post('/api/zahir/receipt', zwrap(async (req, res) => {
  await cekAkses(req, 'reports', 'proses');
  const ctx = await bukaZahir(req);
  const d2 = isDate(req.body?.sampai) ? req.body.sampai : L.hariIni();
  const d1 = isDate(req.body?.dari) ? req.body.dari : `${Number(d2.slice(0, 4)) - 1}-01-01`;
  let norm, ep;
  try { ({ norm, ep } = await tarikPembelianZahir(ctx, d1, d2)); }
  catch (e) { if (e.zahirLogin || e.status === 401) throw Object.assign(e, { zahirLogin: true }); if (e.http !== 404) throw e; ({ norm, ep } = await tarikReceiptLaporan(ctx, d1, d2)); ep = `laporan Zahir (${ep}) — endpoint purchases_receipts tidak tersedia`; }
  const totalNilai = Math.round(norm.reduce((s, r) => s + N(r.amount), 0) * 100) / 100;
  const c = await db.connect(); let hasil = { baru: 0, ubah: 0 };
  try {
    await c.query('BEGIN');
    if (!req.body?.dari) await c.query(`DELETE FROM zahir_purchase_receipts`);
    else await c.query(`DELETE FROM zahir_purchase_receipts WHERE receipt_date BETWEEN $1 AND $2`, [d1, d2]);
    hasil = await repo.upsertPurchaseReceipts(c, norm);
    const sinkInfo = { waktu: new Date().toISOString(), dari: d1, sampai: d2, baris: norm.length, total: totalNilai, ep };
    await c.query(`INSERT INTO pengaturan (k, v) VALUES ('receipt_sinkron', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [sinkInfo]);
    await L.catat(c, siapa(req).nama, 'tarik purchase receipt Zahir', 'reports', null, `${d1} s.d. ${d2}: ${norm.length} baris, total ${Math.round(totalNilai)} (${ep})`);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  res.json({ ...hasil, baris: norm.length, total: totalNilai, dari: d1, sampai: d2, ep, pesan: `Receipt & faktur pembelian Zahir ditarik: ${norm.length} baris (${d1} s.d. ${d2}) dari ${ep}. Faktur yang berasal dari receipt tidak dihitung dua kali.` });
}));


app.use(express.static(path.join(__dirname, 'public'), { etag: true, lastModified: true, setHeaders: res => res.setHeader('Cache-Control', 'no-cache') }));   // 'no-cache' = selalu cek, tapi 304 (tanpa unduh ulang) bila tidak berubah
app.use('/api', (req, res) => res.status(404).json({ error: 'Tidak ditemukan' }));
// galat dari middleware (mis. JSON rusak / terlalu besar) → format galat yang sama, tanpa membocorkan detail
app.use((e, req, res, next) => { if (e && e.type && /^(entity|request)\./.test(e.type)) e.status = e.status || 400; if (e && e.type === 'entity.too.large') e.message = 'Data yang dikirim terlalu besar.'; else if (e && e.type === 'entity.parse.failed') e.message = 'Format data tidak valid.'; kirimGalat(req, res, e); });

// start(): dipakai langsung (node server.js) maupun oleh pembungkus desktop (desktop/main.js) yang memanggilnya di proses yang sama.
function start(opts = {}) {
  LICENSE_PUB_OVERRIDE = opts.licensePubKey || null;
  if (PLAIN_LAN) console.warn('[peringatan] Mode HTTP di jaringan lokal: hanya melayani alamat IP privat. Lalu lintas tidak terenkripsi di kabel/Wi-Fi; untuk keamanan penuh isi TLS_CERT+TLS_KEY atau pakai reverse proxy HTTPS (README: "Akses dari beberapa komputer").');
  const tls = TLS_CERT && TLS_KEY ? { cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) } : null;
  return db.init().then(migrasiLisensiLama).then(() => new Promise((ok, no) => { const srv = (tls ? require('https').createServer(tls, app) : require('http').createServer(app)); srv.once('error', no); srv.listen(PORT, HOST, () => { CAD.mulaiOtomatis(); const sch = tls ? 'https' : 'http'; console.log(`Dynamic CMS v${APP_VERSION} → ${sch}://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}` + (HOST === '0.0.0.0' ? ' (juga dari komputer lain lewat alamat/hostname server)' : '') + (TRUST_PROXY ? ' · di belakang reverse proxy' : '') + (DAFTAR_OPEN ? '' : ' · pendaftaran ditutup')); const ak = aksesInfo(); if (ak.alamat.length) console.log('Dari komputer lain di jaringan, buka: ' + ak.alamat.map(x => x.url).join('  atau  ')); ok(srv); }); }))
    .catch(e => { if (e && Array.isArray(e.errors) && e.errors.length) { const x = e.errors[0]; e = Object.assign(new Error(`${x.code || ''} ${x.message || ''}`.trim() + (e.errors.length > 1 ? ` (dan ${e.errors.length - 1} alamat lain)` : '')), { code: x.code }); } const m = String(e.message || e) + ' ' + (e.code || ''); const tip = /password must be a string|SASL/.test(m) ? 'Password PostgreSQL belum diisi. Isi DATABASE_URL (atau file .env), contoh: postgres://postgres:SANDI_ANDA@localhost:5432/zahir_cms' : /password authentication failed/.test(m) ? 'Password PostgreSQL salah. Periksa sandi pada DATABASE_URL / .env.' : /ECONNREFUSED|ETIMEDOUT/.test(m) ? `PostgreSQL tidak bisa dihubungi di ${process.env.DATABASE_URL ? 'alamat DATABASE_URL' : 'localhost:5432 (DATABASE_URL belum diisi)'}. Pastikan PostgreSQL terpasang dan service-nya berjalan (Windows: services.msc → postgresql-x64-NN → Start), dan port di DATABASE_URL sama dengan port PostgreSQL Anda.` : /EADDRINUSE/.test(m) ? `Port ${PORT} sudah dipakai program lain. Ganti dengan variabel PORT.` : 'Atur DATABASE_URL (contoh: postgres://user:sandi@localhost:5432/zahir_cms).'; e.tip = tip; throw e; });
}
if (require.main === module) start().catch(e => { console.error('\nGagal memulai: ' + (e.message || e) + '\n→ ' + e.tip + '\n'); process.exit(1); });
module.exports = { app, start, plainLan, isPrivateAddr, isLoopbackAddr, MASTER, kirimGalat };
