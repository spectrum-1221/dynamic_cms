// Database SENDIRI Dynamic CMS (PostgreSQL). Data Zahir hanya dibaca ke sini; yang dikirim ke Zahir hanya pesanan pembelian (lewat API, bukan database).
// Koneksi: DATABASE_URL, atau variabel standar PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE.
// Struktur: tabel global (pengguna, sesi, ruang) di schema public; tiap "data CMS" punya SCHEMA sendiri (r_<id>) berisi tabel datanya.
// Muat file .env (di folder aplikasi) bila ada: baris KEY=VALUE, tidak menimpa variabel yang sudah diatur.
try { for (const ln of require('fs').readFileSync(require('path').join(__dirname, '.env'), 'utf8').split(/\r?\n/)) { const m = ln.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/i); if (m && !m[1].startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2'); } } catch {}
const { Pool, types } = require('pg');
types.setTypeParser(1082, v => v);   // kolom DATE tetap teks 'YYYY-MM-DD' (jika dibiarkan jadi Date, server berzona waktu +07 menggeser tanggal sehari ke belakang saat dikirim sebagai JSON)
const { AsyncLocalStorage } = require('async_hooks');
const als = new AsyncLocalStorage();   // schema aktif untuk permintaan yang sedang berjalan
const parseUrl = u => { try { return require('pg-connection-string').parse(u); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e;   // cadangan bila paket tidak ikut terkemas: urai URL sendiri
  const x = new URL(u); return { host: x.hostname || 'localhost', port: x.port ? +x.port : 5432, user: decodeURIComponent(x.username || '') || undefined, password: x.password ? decodeURIComponent(x.password) : undefined, database: decodeURIComponent(x.pathname.slice(1)) || undefined, ssl: /^(require|true|1)$/.test(x.searchParams.get('sslmode') || x.searchParams.get('ssl') || '') ? true : undefined }; } };
const BASE = process.env.DATABASE_URL ? parseUrl(process.env.DATABASE_URL)
  : { host: process.env.PGHOST || 'localhost', port: +(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres', password: process.env.PGPASSWORD, database: process.env.PGDATABASE || undefined };
// Tanpa nama database di URL → tabel akun/daftar disimpan di schema "cms_app" pada database bawaan "postgres" (tidak membuat database tambahan).
// Dengan nama database eksplisit → tabel ada di schema public database itu (dibuat otomatis bila belum ada).
const EXPLICIT = !!BASE.database, CONTROL_DB = BASE.database || 'postgres', CONTROL_SCHEMA = EXPLICIT ? 'public' : 'cms_app';
const mkPool = (database, extra = {}) => { const p = new Pool({ ...BASE, database, max: 8, ssl: BASE.ssl || undefined, ...extra }); p.on('error', e => console.error('[pg]', e.message)); return p; };
const pool = mkPool(CONTROL_DB, CONTROL_SCHEMA === 'public' ? {} : { options: `-c search_path=${CONTROL_SCHEMA},public` });   // tabel global (pengguna, ruang, sesi); search_path tidak pernah diubah
const legacyPool = mkPool(CONTROL_DB, { max: 4 });   // data CMS lama (schema r_N di database kontrol); search_path diatur per koneksi
const POOL_MAX_CACHED = 16, POOL_IDLE_MS = 15 * 60e3;
const pools = new Map();           // satu pool per database data CMS: nama → { pool, at }
function closePool(name) { const e = pools.get(name); if (!e) return Promise.resolve(); pools.delete(name); return e.pool.end().catch(() => {}); }
function evictPools() {
  const now = Date.now();
  for (const [k, e] of pools) if (now - e.at > POOL_IDLE_MS) closePool(k);
  while (pools.size > POOL_MAX_CACHED) {
    let oldest = null;
    for (const [k, e] of pools) if (!oldest || e.at < oldest[1]) oldest = [k, e.at];
    if (!oldest) break;
    closePool(oldest[0]);
  }
}
const poolFor = name => {
  if (!name) return legacyPool;
  let e = pools.get(name);
  if (!e) { e = { pool: mkPool(name), at: Date.now() }; pools.set(name, e); evictPools(); }
  else e.at = Date.now();
  return e.pool;
};
const ident = s => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('Nama schema/database tidak valid'); return '"' + s + '"'; };
const tgt = () => als.getStore() || {};
async function connect() {
  const t = tgt(), c = await poolFor(t.db).connect(), sp = t.schema || 'public';
  if (c.__sp !== sp) { try { await c.query(`SET search_path TO ${ident(sp)}, public`); c.__sp = sp; } catch (e) { c.release(); throw e; } }
  return c;
}
async function q(text, params) { const c = await connect(); try { return await c.query(text, params); } finally { c.release(); } }
const norm = t => typeof t === 'string' ? { schema: t } : { schema: t?.schema_name || t?.schema || 'public', db: t?.db_name || t?.db || null };
const runIn = (t, fn) => als.run(norm(t), fn);
// nama database dari nama data CMS: huruf kecil, angka, garis bawah (maks 40)
const slugDb = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40).replace(/_+$/, '');
const RESERVED = new Set(['postgres', 'template0', 'template1', CONTROL_DB]);
const dbNameOk = n => /^[a-z][a-z0-9_]{1,39}$/.test(n || '') && !RESERVED.has(n);
// nama database unik dari nama data CMS (tanpa menyentuh database yang sudah ada)
async function uniqueDbName(nama) {
  let base = 'cms_' + (slugDb(nama) || 'data'); base = base.slice(0, 34); if (base.length < 2) base += 'x';
  for (let i = 1; i < 1000; i++) { const n = i === 1 ? base : `${base}_${i}`; if (dbNameOk(n) && !(await pool.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [n])).rowCount && !(await pool.query(`SELECT 1 FROM ruang WHERE db_name = $1`, [n])).rowCount) return n; }
  throw new Error('Tidak bisa menentukan nama database unik.');
}
// Data CMS yang databasenya sudah dihapus langsung di PostgreSQL → hapus catatannya dari daftar (supaya aplikasi tampil bersih/bisa buat baru).
const _ex = new Map();   // cache singkat: nama → [waktu, ada?]
async function dbExists(name, fresh = false) {
  const c = _ex.get(name); if (!fresh && c && Date.now() - c[0] < 4000) return c[1];
  const ok = !!(await pool.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [name])).rowCount; _ex.set(name, [Date.now(), ok]); return ok;
}
async function pruneRuang() {
  const rs = (await pool.query(`SELECT id, db_name FROM ruang WHERE db_name IS NOT NULL`)).rows; const gone = [];
  for (const r of rs) if (!(await dbExists(r.db_name, true))) gone.push(r);
  for (const r of gone) { await closePool(r.db_name); await pool.query(`UPDATE sesi SET ruang_id = NULL WHERE ruang_id = $1`, [r.id]); await pool.query(`DELETE FROM ruang WHERE id = $1`, [r.id]); }
  return gone.length;
}
async function createDatabase(name) {
  if (!dbNameOk(name)) throw Object.assign(new Error('Nama database tidak valid atau dipakai sistem. Gunakan huruf kecil/angka/garis bawah, diawali huruf (2–40 karakter).'), { status: 400 });
  if ((await pool.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [name])).rowCount) throw Object.assign(new Error(`Database "${name}" sudah ada di PostgreSQL. Pakai nama database lain.`), { status: 409 });
  await pool.query(`CREATE DATABASE ${ident(name)}`);
}
async function dropDatabase(name) {
  if (!dbNameOk(name)) throw new Error('Nama database tidak valid');
  await closePool(name);
  await pool.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [name]);
  await pool.query(`DROP DATABASE IF EXISTS ${ident(name)}`);
}

const GLOBAL = [

  `CREATE TABLE IF NOT EXISTS pengguna (
     id serial PRIMARY KEY, username text NOT NULL UNIQUE, nama text NOT NULL, hash text NOT NULL,
     peran text NOT NULL DEFAULT 'user' CHECK (peran IN ('admin','user')), aktif boolean NOT NULL DEFAULT true, dibuat timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS ruang (
     id serial PRIMARY KEY, nama text NOT NULL, schema_name text NOT NULL, dibuat_oleh int, dibuat timestamptz NOT NULL DEFAULT now())`,
  // anggota data CMS: pengguna lain yang diberi akses oleh pemilik data (menu Pengguna); hak approval disimpan di pengaturan data itu sendiri
  `CREATE TABLE IF NOT EXISTS ruang_anggota (
     ruang_id int NOT NULL REFERENCES ruang(id) ON DELETE CASCADE, pengguna_id int NOT NULL REFERENCES pengguna(id) ON DELETE CASCADE,
     dibuat_di_sini boolean NOT NULL DEFAULT false, ditambah timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (ruang_id, pengguna_id))`,
  `CREATE TABLE IF NOT EXISTS sesi (
     id text PRIMARY KEY, pengguna_id int NOT NULL REFERENCES pengguna(id) ON DELETE CASCADE, ruang_id int REFERENCES ruang(id) ON DELETE SET NULL,
     dibuat timestamptz NOT NULL DEFAULT now(), terakhir timestamptz NOT NULL DEFAULT now(), kedaluwarsa timestamptz NOT NULL)`
];
const DATA = [
  // semua dokumen CMS (proyek, tender, RAB, PR/PO, stok, laporan harian, biaya, progress, approval, pergerakan stok) — isi per modul di kolom data (jsonb)
  `CREATE TABLE IF NOT EXISTS catatan (
     id bigserial PRIMARY KEY, modul text NOT NULL, kode text NOT NULL, data jsonb NOT NULL DEFAULT '{}',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '', UNIQUE (modul, kode))`,
  `CREATE INDEX IF NOT EXISTS catatan_modul ON catatan (modul, dibuat DESC)`,
  `CREATE INDEX IF NOT EXISTS catatan_proyek ON catatan ((data->>'projectCode'))`,
  `CREATE INDEX IF NOT EXISTS catatan_modul_proyek ON catatan (modul, (data->>'projectCode'))`,
  `CREATE INDEX IF NOT EXISTS catatan_modul_rabdoc ON catatan (modul, (data->>'rabDoc'))`,
  `CREATE INDEX IF NOT EXISTS catatan_modul_status ON catatan (modul, (data->>'status'))`,
  `CREATE INDEX IF NOT EXISTS catatan_modul_ref ON catatan (modul, (data->>'referenceId'))`,
  `CREATE INDEX IF NOT EXISTS catatan_po_number ON catatan ((data->>'poNumber')) WHERE data->>'poNumber' IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS catatan_zahir_po_number ON catatan ((data->>'zahirPoNumber')) WHERE data->>'zahirPoNumber' IS NOT NULL`,
  // salinan data master Zahir (proyek, barang, gudang, kontak) — hanya dibaca dari Zahir, untuk pilihan di formulir
  `CREATE TABLE IF NOT EXISTS zmaster (
     jenis text NOT NULL, zid text NOT NULL, kode text NOT NULL DEFAULT '', nama text NOT NULL DEFAULT '', data jsonb NOT NULL DEFAULT '{}',
     diambil timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (jenis, zid))`,
  `CREATE INDEX IF NOT EXISTS zmaster_kode ON zmaster (jenis, kode)`,
  `CREATE TABLE IF NOT EXISTS pengaturan (k text PRIMARY KEY, v jsonb NOT NULL)`,
  // jejak aktivitas: siapa mengubah apa, sinkron & kiriman ke Zahir
  `CREATE TABLE IF NOT EXISTS jejak (
     id bigserial PRIMARY KEY, waktu timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '', aksi text NOT NULL, modul text, kode text, ket text, ok boolean NOT NULL DEFAULT true)`,
  `CREATE INDEX IF NOT EXISTS jejak_waktu ON jejak (waktu DESC)`
];
// buat/perbarui tabel data satu ruang (idempotent) — dipanggil otomatis saat ruang dibuat dan tiap aplikasi start
async function ensureData(t) {
  const { schema, db } = norm(t), c = await poolFor(db).connect();
  try {
    if (schema !== 'public') await c.query(`CREATE SCHEMA IF NOT EXISTS ${ident(schema)}`);
    await c.query(`SET search_path TO ${ident(schema)}`); c.__sp = null;
    for (const s of DATA) await c.query(s);
  } finally { try { await c.query('RESET search_path'); } catch {} c.__sp = null; c.release(); }
}
async function dropData(t) {
  const { schema, db } = norm(t);
  if (db) return dropDatabase(db);   // data CMS punya database sendiri → hapus databasenya
  if (schema === 'public') { await runIn(t, () => q(`TRUNCATE catatan, zmaster, pengaturan, jejak RESTART IDENTITY CASCADE`)); return; }   // ruang bawaan (data lama): kosongkan saja
  await legacyPool.query(`DROP SCHEMA IF EXISTS ${ident(schema)} CASCADE`);
}
// Buat database aplikasi otomatis bila belum ada (butuh hak CREATE DATABASE; akun postgres punya).
async function ensureDatabase() {
  try { await pool.query('SELECT 1'); } catch (e) {
    if (e.code !== '3D000' || !EXPLICIT) throw e;
    const name = CONTROL_DB; if (!/^[A-Za-z0-9_\-]{1,63}$/.test(name)) throw new Error('Nama database tidak valid: ' + name);
    const adm = new (require('pg').Client)({ ...BASE, database: 'postgres', ssl: BASE.ssl || undefined }); await adm.connect();
    try { await adm.query(`CREATE DATABASE "${name}"`); console.log(`Database "${name}" dibuat otomatis.`); } catch (e2) { if (e2.code !== '42P04') throw e2; } finally { await adm.end(); }
  }
  if (CONTROL_SCHEMA !== 'public') await pool.query(`CREATE SCHEMA IF NOT EXISTS ${ident(CONTROL_SCHEMA)}`);
}
// Hapus SEMUA data aplikasi (akun, ruang, perusahaan, tarikan, pemetaan) → kembali ke layar "buat akun pertama".
async function resetAll() {
  const rs = (await pool.query(`SELECT schema_name, db_name FROM ruang`)).rows;
  for (const r of rs) await dropData(r).catch(e => console.error('[reset]', e.message));
  await pool.query(`TRUNCATE sesi, ruang, pengguna RESTART IDENTITY CASCADE`);
}
async function init() {
  await ensureDatabase();
  for (const s of GLOBAL) await pool.query(s);
  await pool.query(`ALTER TABLE ruang ADD COLUMN IF NOT EXISTS db_name text`); await pool.query(`ALTER TABLE ruang ADD COLUMN IF NOT EXISTS terakhir_dibuka timestamptz`);
  await pool.query(`ALTER TABLE ruang DROP CONSTRAINT IF EXISTS ruang_schema_name_key`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS ruang_lokasi ON ruang (coalesce(db_name, ''), schema_name)`);
  const legacy = null;   // data dari versi sebelum ada login: tetap dipakai sebagai "Ruang Utama"
  if (legacy) { await ensureData({ schema: 'public' }); if (!(await pool.query(`SELECT 1 FROM ruang WHERE schema_name = 'public' AND db_name IS NULL`)).rowCount) await pool.query(`INSERT INTO ruang (nama, schema_name) VALUES ('Ruang Utama', 'public')`); }
  await pruneRuang().catch(() => {});   // data CMS yang databasenya sudah dihapus dari PostgreSQL: dibuang dari daftar
  for (const r of (await pool.query(`SELECT schema_name, db_name, nama FROM ruang`)).rows) await ensureData(r).catch(e => console.error(`[init] data CMS "${r.nama}" tidak bisa dibuka: ${e.message}`));
}
module.exports = { pool, q, connect, runIn, als, init, ensureData, dropData, resetAll, ident, slugDb, dbNameOk, dbExists, pruneRuang, uniqueDbName, createDatabase, dropDatabase };
