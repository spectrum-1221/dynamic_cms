// Cadangan (backup) & pemulihan data CMS memakai pg_dump / pg_restore.
// - Satu data CMS = satu database PostgreSQL → dicadangkan utuh dalam format custom (-Fc), terkompresi.
// - Cadangan otomatis harian per data CMS di <DATA_ROOT>/data/backup/<nama database>/, disimpan BACKUP_SIMPAN file terakhir (bawaan 7).
//   Matikan dengan BACKUP_OTOMATIS=off. Folder lain: BACKUP_DIR.
// - Pemulihan SELALU ke data CMS BARU (database baru), tidak pernah menimpa data yang sedang dipakai.
'use strict';
const fs = require('fs'), path = require('path');
const { execFile } = require('child_process');
const db = require('./db');

const WIN = process.platform === 'win32';
const DATA_DIR = path.join(process.env.DATA_ROOT || __dirname, 'data');
const DIR = process.env.BACKUP_DIR || path.join(DATA_DIR, 'backup');
const SIMPAN = Math.max(1, Number(process.env.BACKUP_SIMPAN) || 7);
const OTOMATIS = !/^(off|0|false|no|mati)$/i.test(String(process.env.BACKUP_OTOMATIS || ''));
const NAMA_OK = /^[a-z0-9_]+_\d{8}-\d{6}\.(dump|json\.gz)$/;
const zlib = require('zlib');

// cari pg_dump / pg_restore: PG_BIN → build/pgsql/bin → resources aplikasi desktop → paket @embedded-postgres → PATH
function binPg(nama) {
  const exe = nama + (WIN ? '.exe' : '');
  const plat = `${WIN ? 'windows' : process.platform}-${process.arch}`;
  const kand = [process.env.PG_BIN, path.join(__dirname, 'build', 'pgsql', 'bin'), process.resourcesPath && path.join(process.resourcesPath, 'pgsql', 'bin'), path.join(__dirname, 'node_modules', '@embedded-postgres', plat, 'native', 'bin')];
  try { kand.push(path.join(path.dirname(require.resolve(`@embedded-postgres/${plat}/package.json`)), 'native', 'bin')); } catch {}
  for (const d of kand.filter(Boolean)) if (fs.existsSync(path.join(d, exe))) return path.join(d, exe);
  return exe;   // dari PATH
}
const envPg = () => ({ ...process.env, PGPASSWORD: db.BASE.password || process.env.PGPASSWORD || '', PGSSLMODE: db.BASE.ssl ? 'require' : (process.env.PGSSLMODE || 'prefer') });
const argKoneksi = () => ['-h', String(db.BASE.host || 'localhost'), '-p', String(db.BASE.port || 5432), '-U', String(db.BASE.user || 'postgres')];
const jalan = (file, args) => new Promise((ok, no) => execFile(file, args, { env: envPg(), windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 30 * 60e3 }, (e, so, se) => {
  if (e) { const pesan = e.code === 'ENOENT' ? `${path.basename(file)} tidak ditemukan. Pasang PostgreSQL client tools, atau isi PG_BIN dengan folder bin PostgreSQL.` : `${path.basename(file)} gagal: ${String(se || e.message).trim().slice(-500)}`; return no(Object.assign(new Error(pesan), { status: 500, terduga: true })); }
  ok(so);
}));

const stempel = (d = new Date()) => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
const dirData = dbName => path.join(DIR, dbName);
function cekRuang(r) { if (!r || !r.db_name || !db.dbNameOk(r.db_name)) throw Object.assign(new Error('Data CMS ini memakai format lama (bukan database sendiri) sehingga tidak bisa dicadangkan dengan fitur ini.'), { status: 400 }); return r.db_name; }

const adaBin = nama => path.isAbsolute(binPg(nama));
// Format cadangan: pg_dump custom (.dump) bila pg_dump tersedia; bila tidak (mis. "npm start" dengan PostgreSQL bawaan paket npm yang tidak
// membawa pg_dump), cadangan logis JSON terkompresi (.json.gz) berisi semua baris semua tabel data CMS. Keduanya bisa dipulihkan.
async function dumpJson(dbName, tujuan) {
  const c = await db.poolFor(dbName).connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');   // potret konsisten
    const tbl = (await c.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`)).rows.map(x => x.table_name);
    const out = { format: 'dynamic-cms-cadangan', versi: 1, aplikasi: require('./package.json').version, dibuat: new Date().toISOString(), tabel: {} };
    for (const t of tbl) out.tabel[t] = (await c.query(`SELECT coalesce(json_agg(x), '[]'::json) AS j FROM ${db.ident(t)} x`)).rows[0].j;
    await c.query('COMMIT');
    fs.writeFileSync(tujuan, zlib.gzipSync(Buffer.from(JSON.stringify(out)), { level: 6 }));
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
async function pulihkanJson(file, dbName) {
  let isi; try { isi = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')); } catch { throw Object.assign(new Error('File cadangan rusak atau bukan cadangan Dynamic CMS.'), { status: 400 }); }
  if (isi?.format !== 'dynamic-cms-cadangan' || typeof isi.tabel !== 'object') throw Object.assign(new Error('File ini bukan cadangan Dynamic CMS.'), { status: 400 });
  await db.ensureData({ schema: 'public', db: dbName });   // skema terbaru dibuat dulu
  const c = await db.poolFor(dbName).connect();
  try {
    await c.query('BEGIN');
    const ada = new Set((await c.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows.map(x => x.table_name));
    // urutan isi mengikuti foreign key (induk dulu)
    const fk = (await c.query(`SELECT tc.relname AS anak, tp.relname AS induk FROM pg_constraint k JOIN pg_class tc ON tc.oid = k.conrelid JOIN pg_class tp ON tp.oid = k.confrelid JOIN pg_namespace n ON n.oid = tc.relnamespace WHERE k.contype = 'f' AND n.nspname = 'public'`)).rows;
    const urut = [], kunjung = new Set(); const kunjungi = t => { if (kunjung.has(t)) return; kunjung.add(t); for (const f of fk) if (f.anak === t && f.induk !== t) kunjungi(f.induk); urut.push(t); };
    for (const t of Object.keys(isi.tabel)) if (ada.has(t)) kunjungi(t);
    for (const t of urut) {
      const rows = isi.tabel[t]; if (!Array.isArray(rows)) continue;
      await c.query(`DELETE FROM ${db.ident(t)}`);
      for (let i = 0; i < rows.length; i += 500) await c.query(`INSERT INTO ${db.ident(t)} SELECT * FROM json_populate_recordset(NULL::${db.ident(t)}, $1::json)`, [JSON.stringify(rows.slice(i, i + 500))]);
      const punyaId = (await c.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'id'`, [t])).rowCount;
      const seq = punyaId ? (await c.query(`SELECT pg_get_serial_sequence($1, 'id') AS s`, [t])).rows[0]?.s : null;
      if (seq) await c.query(`SELECT setval($1, COALESCE((SELECT MAX(id) FROM ${db.ident(t)}), 1), EXISTS (SELECT 1 FROM ${db.ident(t)}))`, [seq]);
    }
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw Object.assign(new Error('Pemulihan gagal: ' + e.message), { status: 400 }); } finally { c.release(); }
  await db.ensureData({ schema: 'public', db: dbName });
}

// buat cadangan sekarang → nama file
async function buat(r) {
  const dbName = cekRuang(r); const dir = dirData(dbName); fs.mkdirSync(dir, { recursive: true });
  const pgd = adaBin('pg_dump');
  const nama = `${dbName}_${stempel()}.${pgd ? 'dump' : 'json.gz'}`, tujuan = path.join(dir, nama), tmp = tujuan + '.sebagian';
  try { if (pgd) await jalan(binPg('pg_dump'), [...argKoneksi(), '-d', dbName, '-Fc', '-Z', '6', '--no-owner', '--no-privileges', '-f', tmp]); else await dumpJson(dbName, tmp); fs.renameSync(tmp, tujuan); }
  catch (e) { try { fs.rmSync(tmp, { force: true }); } catch {} throw e; }
  pangkas(dbName); return nama;
}
// simpan hanya SIMPAN file terbaru
function pangkas(dbName) { const l = daftar({ db_name: dbName }); for (const x of l.slice(SIMPAN)) try { fs.rmSync(path.join(dirData(dbName), x.nama)); } catch {} }
function daftar(r) {
  const dbName = cekRuang(r); let f = []; try { f = fs.readdirSync(dirData(dbName)); } catch { return []; }
  return f.filter(n => NAMA_OK.test(n) && n.startsWith(dbName + '_')).map(n => { const s = fs.statSync(path.join(dirData(dbName), n)); return { nama: n, ukuran: s.size, waktu: s.mtime.toISOString() }; }).sort((a, b) => b.nama.localeCompare(a.nama));
}
function berkas(r, nama) {
  const dbName = cekRuang(r); if (!NAMA_OK.test(String(nama || '')) || !nama.startsWith(dbName + '_')) throw Object.assign(new Error('File cadangan tidak dikenal.'), { status: 404 });
  const f = path.join(dirData(dbName), nama); if (!fs.existsSync(f)) throw Object.assign(new Error('File cadangan tidak ditemukan.'), { status: 404 }); return f;
}
// jenis file dari isinya: pg_dump custom diawali "PGDMP", cadangan JSON diawali magic gzip 1f 8b
function cekFile(f) { const fd = fs.openSync(f, 'r'); try { const b = Buffer.alloc(5); fs.readSync(fd, b, 0, 5, 0); if (b.toString('latin1') === 'PGDMP') return 'pgdump'; if (b[0] === 0x1f && b[1] === 0x8b) return 'json'; throw Object.assign(new Error('File ini bukan cadangan Dynamic CMS (.dump atau .json.gz).'), { status: 400 }); } finally { fs.closeSync(fd); } }
// pulihkan file ke database BARU (sudah dibuat pemanggil) lalu jalankan migrasi skema
async function pulihkan(file, dbName) {
  if (cekFile(file) === 'json') return pulihkanJson(file, dbName);
  try { await jalan(binPg('pg_restore'), [...argKoneksi(), '-d', dbName, '--no-owner', '--no-privileges', '--exit-on-error', file]); }
  catch (e) { throw Object.assign(new Error('Pemulihan gagal: ' + e.message), { status: 400 }); }
  await db.ensureData({ schema: 'public', db: dbName });
}

// ---- cadangan otomatis harian ----
const STATUS = { terakhir: null, galat: null };
async function putaranOtomatis() {
  const rs = (await db.pool.query(`SELECT id, nama, db_name FROM ruang WHERE db_name IS NOT NULL`)).rows;
  for (const r of rs) {
    try {
      if (!(await db.dbExists(r.db_name, true))) continue;
      const l = daftar(r); if (l[0] && Date.now() - new Date(l[0].waktu).getTime() < 23.5 * 3600e3) continue;
      await buat(r); STATUS.terakhir = new Date().toISOString();
    } catch (e) { STATUS.galat = `${r.nama}: ${e.message}`; console.error('[cadangan] ' + STATUS.galat); }
  }
}
let timer = null;
function mulaiOtomatis() {
  if (!OTOMATIS || timer) return;
  const t0 = setTimeout(() => putaranOtomatis().catch(() => {}), 2 * 60e3); t0.unref?.();
  timer = setInterval(() => putaranOtomatis().catch(() => {}), 60 * 60e3); timer.unref?.();
}
const info = () => ({ format: adaBin('pg_dump') ? 'pg_dump (.dump)' : 'JSON terkompresi (.json.gz)', otomatis: OTOMATIS, folder: DIR, simpan: SIMPAN, terakhir: STATUS.terakhir, galat: STATUS.galat });

module.exports = { buat, daftar, berkas, pulihkan, cekFile, mulaiOtomatis, putaranOtomatis, info, NAMA_OK };
