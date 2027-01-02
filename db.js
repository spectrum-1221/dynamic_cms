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
     dibuat timestamptz NOT NULL DEFAULT now(), terakhir timestamptz NOT NULL DEFAULT now(), kedaluwarsa timestamptz NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS lisensi (
     id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
     kode text NOT NULL,
     diaktifkan timestamptz NOT NULL DEFAULT now())`
];
const DATA = [
  // ---- data master Zahir (per entitas 1 tabel) ----
  `CREATE TABLE IF NOT EXISTS master_project_statuses (
     zid text PRIMARY KEY, kode text NOT NULL DEFAULT '', nama text NOT NULL DEFAULT '',
     ket text NOT NULL DEFAULT '', aktif boolean NOT NULL DEFAULT true, diambil timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS master_accounts (
     zid text PRIMARY KEY, kode text NOT NULL DEFAULT '', nama text NOT NULL DEFAULT '',
     tipe text NOT NULL DEFAULT '', induk boolean NOT NULL DEFAULT false, diambil timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS master_accounts_kode ON master_accounts (kode)`,
  `CREATE TABLE IF NOT EXISTS master_warehouses (
     zid text PRIMARY KEY, kode text NOT NULL DEFAULT '', nama text NOT NULL DEFAULT '',
     diambil timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS master_units (
     zid text PRIMARY KEY, kode text NOT NULL DEFAULT '', nama text NOT NULL DEFAULT '',
     diambil timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS master_products (
     zid text PRIMARY KEY, kode text NOT NULL DEFAULT '', nama text NOT NULL DEFAULT '',
     unit text NOT NULL DEFAULT '', unit_id text, harga numeric(18,2), stok numeric(18,4),
     kategori text NOT NULL DEFAULT '', min_stok numeric(18,4) NOT NULL DEFAULT 0,
     persediaan boolean NOT NULL DEFAULT true, aktif boolean NOT NULL DEFAULT true, diambil timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS master_products_kode ON master_products (kode)`,
  `CREATE TABLE IF NOT EXISTS master_taxes (
     zid text PRIMARY KEY, kode text NOT NULL DEFAULT '', nama text NOT NULL DEFAULT '', rate numeric(8,4) NOT NULL DEFAULT 0,
     beli boolean NOT NULL DEFAULT true, jual boolean NOT NULL DEFAULT true, aktif boolean NOT NULL DEFAULT true, akun jsonb NOT NULL DEFAULT '{}'::jsonb, diambil timestamptz NOT NULL DEFAULT now())`,
  // kelompok produk Zahir (/api/v2/product_categories): saklar kontrol stok / beli / jual + akun bawaan (default_account)
  `CREATE TABLE IF NOT EXISTS master_product_categories (
     zid text PRIMARY KEY, kode text NOT NULL DEFAULT '', nama text NOT NULL DEFAULT '',
     stok boolean NOT NULL DEFAULT true, beli boolean NOT NULL DEFAULT true, jual boolean NOT NULL DEFAULT true, aktif boolean NOT NULL DEFAULT true,
     akun jsonb NOT NULL DEFAULT '{}'::jsonb, diambil timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS master_contacts (
     zid text PRIMARY KEY, kode text NOT NULL DEFAULT '', nama text NOT NULL DEFAULT '',
     is_vendor boolean, is_customer boolean, is_employee boolean, diambil timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS master_contacts_kode ON master_contacts (kode)`,

  // ---- modul operasional CMS (per modul 1 tabel relasional) ----
  `CREATE TABLE IF NOT EXISTS tenders (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_name text NOT NULL DEFAULT '',
     customer text NOT NULL DEFAULT '', manager text NOT NULL DEFAULT '', contact_person text NOT NULL DEFAULT '',
     project_type text NOT NULL DEFAULT '', location text NOT NULL DEFAULT '',
     estimated_value numeric(18,2) NOT NULL DEFAULT 0, estimated_cost numeric(18,2) NOT NULL DEFAULT 0,
     deadline date, start_date date, end_date date, status text NOT NULL DEFAULT 'Draft',
     notes text NOT NULL DEFAULT '', project_code text NOT NULL DEFAULT '',
     zahir_customer_id text NOT NULL DEFAULT '', zahir_manager_id text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS tenders_status ON tenders (status)`,

  `CREATE TABLE IF NOT EXISTS projects (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_name text NOT NULL DEFAULT '',
     customer text NOT NULL DEFAULT '', manager text NOT NULL DEFAULT '', contact_person text NOT NULL DEFAULT '',
     project_type text NOT NULL DEFAULT '', location text NOT NULL DEFAULT '',
     start_date date, end_date date, est_finish_date date, status text NOT NULL DEFAULT 'Not Started',
     job_order boolean NOT NULL DEFAULT false, order_number text NOT NULL DEFAULT '',
     contract_value numeric(18,2) NOT NULL DEFAULT 0, budget numeric(18,2) NOT NULL DEFAULT 0,
     is_active boolean NOT NULL DEFAULT true, tender_no text NOT NULL DEFAULT '',
     zahir_id text NOT NULL DEFAULT '', zahir_customer_id text NOT NULL DEFAULT '',
     zahir_manager_id text NOT NULL DEFAULT '', zahir_status_id text NOT NULL DEFAULT '',
     zahir_error text NOT NULL DEFAULT '', zahir_tried timestamptz, zahir_sync timestamptz,
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,

  `CREATE TABLE IF NOT EXISTS rab_docs (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE,
     project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     date date, description text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS rab_docs_proyek ON rab_docs (project_code)`,
  // struktur induk: proyek induk (is_parent) → sub-proyek (parent_code); RAB induk → sub-RAB (parent_rab)
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS is_parent boolean NOT NULL DEFAULT false`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS parent_code text NOT NULL DEFAULT ''`,
  `CREATE INDEX IF NOT EXISTS projects_induk ON projects (parent_code)`,
  `ALTER TABLE rab_docs ADD COLUMN IF NOT EXISTS parent_rab text NOT NULL DEFAULT ''`,
  `CREATE INDEX IF NOT EXISTS rab_docs_induk ON rab_docs (parent_rab)`,

  `CREATE TABLE IF NOT EXISTS rab_items (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE,
     rab_doc text NOT NULL DEFAULT '', project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     line int NOT NULL DEFAULT 0, type text NOT NULL DEFAULT 'Barang',
     item_code text NOT NULL DEFAULT '', material text NOT NULL DEFAULT '',
     account_code text NOT NULL DEFAULT '', account_name text NOT NULL DEFAULT '', wbs text NOT NULL DEFAULT '',
     budget_qty numeric(18,4) NOT NULL DEFAULT 0, unit text NOT NULL DEFAULT '', unit_price numeric(18,2) NOT NULL DEFAULT 0,
     actual_qty numeric(18,4) NOT NULL DEFAULT 0, committed_qty numeric(18,4) NOT NULL DEFAULT 0, reserved_qty numeric(18,4) NOT NULL DEFAULT 0,
     warning_at numeric(8,2) NOT NULL DEFAULT 80,
     zahir_product_id text NOT NULL DEFAULT '', zahir_account_id text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `ALTER TABLE rab_items ADD COLUMN IF NOT EXISTS kelompok text NOT NULL DEFAULT ''`,
  `CREATE INDEX IF NOT EXISTS rab_items_proyek ON rab_items (project_code)`,
  `CREATE INDEX IF NOT EXISTS rab_items_rabdoc ON rab_items (rab_doc)`,

  `CREATE TABLE IF NOT EXISTS purchase_requests (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE,
     project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     rab_doc text NOT NULL DEFAULT '', vendor text NOT NULL DEFAULT '', warehouse text NOT NULL DEFAULT '',
     request_date date, needed_date date, requester text NOT NULL DEFAULT '', requested_by text NOT NULL DEFAULT '',
     notes text NOT NULL DEFAULT '', over_reason text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Menunggu Approval',
     zahir_vendor_id text NOT NULL DEFAULT '', zahir_warehouse_id text NOT NULL DEFAULT '', zahir_requester_id text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS over_reason text NOT NULL DEFAULT ''`,
  `CREATE INDEX IF NOT EXISTS purchase_requests_proyek ON purchase_requests (project_code, status)`,

  `CREATE TABLE IF NOT EXISTS purchase_request_items (
     id bigserial PRIMARY KEY,
     pr_id bigint NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
     line_no int NOT NULL DEFAULT 1, type text NOT NULL DEFAULT 'Barang',
     item_code text NOT NULL DEFAULT '', material text NOT NULL DEFAULT '',
     account_code text NOT NULL DEFAULT '', zahir_account_id text NOT NULL DEFAULT '', zahir_product_id text NOT NULL DEFAULT '',
     request_qty numeric(18,4) NOT NULL DEFAULT 0, unit text NOT NULL DEFAULT '',
     unit_price numeric(18,2) NOT NULL DEFAULT 0, discount numeric(8,2) NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS purchase_request_items_pr ON purchase_request_items (pr_id, line_no)`,

  `CREATE TABLE IF NOT EXISTS purchase_orders (
     id bigserial PRIMARY KEY,
     pr_id bigint NOT NULL UNIQUE REFERENCES purchase_requests(id) ON DELETE CASCADE,
     po_number text NOT NULL UNIQUE, po_date date,
     project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     rab_doc text NOT NULL DEFAULT '', vendor text NOT NULL DEFAULT '', warehouse text NOT NULL DEFAULT '',
     requester text NOT NULL DEFAULT '', po_notes text NOT NULL DEFAULT '', over_reason text NOT NULL DEFAULT '',
     po_by text NOT NULL DEFAULT '', po_cost_kode text NOT NULL DEFAULT '',
     zahir_vendor_id text NOT NULL DEFAULT '', zahir_warehouse_id text NOT NULL DEFAULT '', zahir_requester_id text NOT NULL DEFAULT '',
     zahir_po_number text NOT NULL DEFAULT '', zahir_po_id text NOT NULL DEFAULT '', zahir_po_ep text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now())`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS over_reason text NOT NULL DEFAULT ''`,
  `CREATE INDEX IF NOT EXISTS purchase_orders_proyek ON purchase_orders (project_code)`,
  `CREATE INDEX IF NOT EXISTS purchase_orders_zahir_no ON purchase_orders (zahir_po_number) WHERE zahir_po_number <> ''`,

  `CREATE TABLE IF NOT EXISTS purchase_order_items (
     id bigserial PRIMARY KEY,
     po_id bigint NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
     line_no int NOT NULL DEFAULT 1, type text NOT NULL DEFAULT 'Barang',
     item_code text NOT NULL DEFAULT '', material text NOT NULL DEFAULT '',
     account_code text NOT NULL DEFAULT '', zahir_account_id text NOT NULL DEFAULT '', zahir_product_id text NOT NULL DEFAULT '',
     request_qty numeric(18,4) NOT NULL DEFAULT 0, unit text NOT NULL DEFAULT '',
     unit_price numeric(18,2) NOT NULL DEFAULT 0, discount numeric(8,2) NOT NULL DEFAULT 0)`,
  // pajak per baris (master /api/v2/taxes): kode, tarif %, id Zahir. Harga satuan selalu SEBELUM pajak.
  ...['rab_items', 'purchase_request_items', 'purchase_order_items'].flatMap(t => [
    `ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS tax_code text NOT NULL DEFAULT ''`,
    `ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS tax_rate numeric(8,4) NOT NULL DEFAULT 0`,
    `ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS zahir_tax_id text NOT NULL DEFAULT ''`]),
  `CREATE INDEX IF NOT EXISTS purchase_order_items_po ON purchase_order_items (po_id, line_no)`,

  `CREATE TABLE IF NOT EXISTS inventory_items (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE,
     item_code text NOT NULL DEFAULT '', material text NOT NULL DEFAULT '', kategori text NOT NULL DEFAULT '',
     warehouse text NOT NULL DEFAULT '', stock numeric(18,4) NOT NULL DEFAULT 0,
     unit text NOT NULL DEFAULT '', min_stock numeric(18,4) NOT NULL DEFAULT 0,
     zahir_product_id text NOT NULL DEFAULT '', zahir_code text NOT NULL DEFAULT '',
     zahir_warehouse_id text NOT NULL DEFAULT '', zahir_nonaktif boolean NOT NULL DEFAULT false, stok_zahir timestamptz,
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS inventory_items_wh ON inventory_items (warehouse, material)`,

  `CREATE TABLE IF NOT EXISTS stock_movements (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, type text NOT NULL DEFAULT 'Penerimaan',
     project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     material text NOT NULL DEFAULT '', warehouse text NOT NULL DEFAULT '',
     qty numeric(18,4) NOT NULL DEFAULT 0, unit text NOT NULL DEFAULT '', date date,
     reference text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS stock_movements_proyek ON stock_movements (project_code, date DESC)`,

  `CREATE TABLE IF NOT EXISTS site_reports (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE,
     project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     date date, author text NOT NULL DEFAULT '', activity text NOT NULL DEFAULT '',
     worker_count numeric(12,2) NOT NULL DEFAULT 0, equipment text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Draft',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS site_reports_proyek ON site_reports (project_code, date DESC)`,

  `CREATE TABLE IF NOT EXISTS project_costs (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE,
     project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     cost_code text NOT NULL DEFAULT '', account_code text NOT NULL DEFAULT '',
     description text NOT NULL DEFAULT '', cost_type text NOT NULL DEFAULT 'Actual',
     amount numeric(18,2) NOT NULL DEFAULT 0, date date, status text NOT NULL DEFAULT 'Posted',
     source text NOT NULL DEFAULT 'CMS', rab_line bigint,
     zahir_ref text NOT NULL DEFAULT '', zahir_number text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS project_costs_proyek ON project_costs (project_code, date DESC)`,

  `CREATE TABLE IF NOT EXISTS progress_reports (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE,
     project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     work_package text NOT NULL DEFAULT '', plan_pct numeric(6,2) NOT NULL DEFAULT 0,
     actual_pct numeric(6,2) NOT NULL DEFAULT 0, date date, notes text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Draft',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS progress_reports_proyek ON progress_reports (project_code, date DESC)`,

  `CREATE TABLE IF NOT EXISTS approvals (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE,
     doc_type text NOT NULL DEFAULT '', reference_id text NOT NULL DEFAULT '',
     project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     requester text NOT NULL DEFAULT '', amount numeric(18,2) NOT NULL DEFAULT 0, reason text NOT NULL DEFAULT '',
     created_at date, status text NOT NULL DEFAULT 'Menunggu',
     decided_at date, decided_by text NOT NULL DEFAULT '', decision_note text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS approvals_status_ref ON approvals (status, reference_id)`,
  `CREATE INDEX IF NOT EXISTS approvals_proyek ON approvals (project_code)`,
  // approval bertingkat: level = tingkat yang sedang ditunggu, levels = jumlah tingkat yang diperlukan, riwayat = keputusan per tingkat
  `ALTER TABLE approvals ADD COLUMN IF NOT EXISTS level int NOT NULL DEFAULT 1`,
  `ALTER TABLE approvals ADD COLUMN IF NOT EXISTS levels int NOT NULL DEFAULT 1`,
  `ALTER TABLE approvals ADD COLUMN IF NOT EXISTS riwayat jsonb NOT NULL DEFAULT '[]'::jsonb`,

  `CREATE TABLE IF NOT EXISTS zahir_purchase_receipts (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE,
     receipt_number text NOT NULL DEFAULT '', receipt_date date,
     project_code text NOT NULL DEFAULT '', vendor text NOT NULL DEFAULT '', warehouse text NOT NULL DEFAULT '',
     item_code text NOT NULL DEFAULT '', material text NOT NULL DEFAULT '',
     qty numeric(18,4) NOT NULL DEFAULT 0, unit text NOT NULL DEFAULT '',
     unit_price numeric(18,2) NOT NULL DEFAULT 0, amount numeric(18,2) NOT NULL DEFAULT 0,
     zahir_product_id text NOT NULL DEFAULT '', zahir_id text NOT NULL DEFAULT '',
     status text NOT NULL DEFAULT 'Posted', diambil timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS zahir_pr_rec_proyek ON zahir_purchase_receipts (project_code, receipt_date DESC)`,
  // sumber baris actual/penerimaan Zahir: 'receipt' (Purchase Receipt) atau 'invoice' (Purchase Invoice yang tidak berasal dari receipt) + nomor PO asal
  `ALTER TABLE zahir_purchase_receipts ADD COLUMN IF NOT EXISTS sumber text NOT NULL DEFAULT 'receipt'`,
  `ALTER TABLE zahir_purchase_receipts ADD COLUMN IF NOT EXISTS po_number text NOT NULL DEFAULT ''`,

  // penerimaan barang / BAPP jasa dari PO (GRN): barang masuk stok & berpindah dari committed ke reserved; jasa langsung jadi actual
  `CREATE TABLE IF NOT EXISTS goods_receipts (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, pr_id bigint NOT NULL REFERENCES purchase_requests(id) ON DELETE RESTRICT,
     po_number text NOT NULL DEFAULT '', project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     date date, warehouse text NOT NULL DEFAULT '', delivery_no text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS goods_receipts_pr ON goods_receipts (pr_id)`,
  `CREATE TABLE IF NOT EXISTS goods_receipt_items (
     id bigserial PRIMARY KEY, gr_id bigint NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE, line_no int NOT NULL DEFAULT 1,
     type text NOT NULL DEFAULT 'Barang', item_code text NOT NULL DEFAULT '', material text NOT NULL DEFAULT '',
     qty numeric(18,4) NOT NULL DEFAULT 0, unit text NOT NULL DEFAULT '', unit_price numeric(18,2) NOT NULL DEFAULT 0, cost_kode text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS goods_receipt_items_gr ON goods_receipt_items (gr_id)`,
  // Variation Order
  `CREATE TABLE IF NOT EXISTS variation_orders (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     date date, title text NOT NULL DEFAULT '', vo_type text NOT NULL DEFAULT 'Pekerjaan tambah',
     contract_change numeric(18,2) NOT NULL DEFAULT 0, cost_change numeric(18,2) NOT NULL DEFAULT 0, reason text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Menunggu Approval',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  // termin / penagihan ke pelanggan
  `CREATE TABLE IF NOT EXISTS termins (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     date date, jenis text NOT NULL DEFAULT 'Progress', progress_pct numeric(6,2) NOT NULL DEFAULT 0, dp_pct numeric(6,2) NOT NULL DEFAULT 0,
     retensi_pct numeric(6,2) NOT NULL DEFAULT 0, ppn_pct numeric(6,2) NOT NULL DEFAULT 0,
     bruto numeric(18,2) NOT NULL DEFAULT 0, pot_dp numeric(18,2) NOT NULL DEFAULT 0, retensi numeric(18,2) NOT NULL DEFAULT 0,
     dpp numeric(18,2) NOT NULL DEFAULT 0, ppn numeric(18,2) NOT NULL DEFAULT 0, tagihan numeric(18,2) NOT NULL DEFAULT 0,
     notes text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Menunggu Approval', zahir_invoice_id text NOT NULL DEFAULT '', zahir_invoice_no text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  // subkontraktor: SPK + opname
  `CREATE TABLE IF NOT EXISTS subcontracts (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     vendor text NOT NULL DEFAULT '', zahir_vendor_id text NOT NULL DEFAULT '', material text NOT NULL DEFAULT '', rab_id bigint,
     contract_value numeric(18,2) NOT NULL DEFAULT 0, retensi_pct numeric(6,2) NOT NULL DEFAULT 0, start_date date, end_date date,
     scope text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Menunggu Approval',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS subcontract_opnames (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, spk_kode text NOT NULL DEFAULT '', project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     date date, progress_pct numeric(6,2) NOT NULL DEFAULT 0, nilai numeric(18,2) NOT NULL DEFAULT 0, retensi numeric(18,2) NOT NULL DEFAULT 0, bayar numeric(18,2) NOT NULL DEFAULT 0,
     notes text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Menunggu Approval', cost_kode text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS subcontract_opnames_spk ON subcontract_opnames (spk_kode)`,
  // riwayat revisi RAB: potret baris sebelum tiap perubahan dokumen
  `CREATE TABLE IF NOT EXISTS rab_revisions (
     id bigserial PRIMARY KEY, rab_doc text NOT NULL, revisi int NOT NULL, date date, alasan text NOT NULL DEFAULT '', total numeric(18,2) NOT NULL DEFAULT 0,
     lines jsonb NOT NULL DEFAULT '[]'::jsonb, dibuat timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '', UNIQUE (rab_doc, revisi))`,
  // Kasbon / Petty Cash Proyek
  `CREATE TABLE IF NOT EXISTS petty_cashes (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     date date, requester text NOT NULL DEFAULT '', category text NOT NULL DEFAULT 'Operasional Lapangan',
     description text NOT NULL DEFAULT '', amount numeric(18,2) NOT NULL DEFAULT 0,
     settled_amount numeric(18,2) NOT NULL DEFAULT 0, return_amount numeric(18,2) NOT NULL DEFAULT 0,
     settlement_date date, settlement_notes text NOT NULL DEFAULT '', account_code text NOT NULL DEFAULT '',
     status text NOT NULL DEFAULT 'Menunggu Approval', cost_kode text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS petty_cashes_proyek ON petty_cashes (project_code, status)`,
  // Berita Acara & Masa Retensi (BAST / PHO–FHO)
  `CREATE TABLE IF NOT EXISTS project_basts (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     jenis text NOT NULL DEFAULT 'BAST 1 (PHO)', spk_no text NOT NULL DEFAULT '', date date,
     retention_days int NOT NULL DEFAULT 90, maintenance_start date, maintenance_end date,
     retention_amount numeric(18,2) NOT NULL DEFAULT 0, checklist text NOT NULL DEFAULT '',
     pic_owner text NOT NULL DEFAULT '', pic_contractor text NOT NULL DEFAULT '',
     status text NOT NULL DEFAULT 'BAST 1 (PHO)', notes text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS project_basts_proyek ON project_basts (project_code, maintenance_end)`,
  // Jadwal & Kurva S (Timeline Proyek)
  `CREATE TABLE IF NOT EXISTS project_schedules (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     work_package text NOT NULL DEFAULT '', start_date date, end_date date,
     weight_pct numeric(6,2) NOT NULL DEFAULT 0, plan_pct numeric(6,2) NOT NULL DEFAULT 0, actual_pct numeric(6,2) NOT NULL DEFAULT 0,
     pic text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Belum Mulai', notes text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS project_schedules_proyek ON project_schedules (project_code, start_date)`,
  // Absensi & Upah Tukang / Mandor
  `CREATE TABLE IF NOT EXISTS worker_attendances (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     date date, worker_name text NOT NULL DEFAULT '', role text NOT NULL DEFAULT 'Tukang Batu', mandor text NOT NULL DEFAULT '',
     hok numeric(6,2) NOT NULL DEFAULT 1, overtime_hours numeric(6,2) NOT NULL DEFAULT 0,
     daily_rate numeric(18,2) NOT NULL DEFAULT 0, overtime_rate numeric(18,2) NOT NULL DEFAULT 0,
     kasbon_deduction numeric(18,2) NOT NULL DEFAULT 0, gross_wage numeric(18,2) NOT NULL DEFAULT 0, net_wage numeric(18,2) NOT NULL DEFAULT 0,
     status text NOT NULL DEFAULT 'Draft', cost_kode text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS worker_attendances_proyek ON worker_attendances (project_code, date DESC)`,
  // Alat Berat & Sewa Peralatan
  `CREATE TABLE IF NOT EXISTS equipment_rentals (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     equipment_name text NOT NULL DEFAULT '', unit_code text NOT NULL DEFAULT '', ownership text NOT NULL DEFAULT 'Sewa',
     vendor text NOT NULL DEFAULT '', start_date date, end_date date,
     rate_unit text NOT NULL DEFAULT 'Hari', rate numeric(18,2) NOT NULL DEFAULT 0, usage_qty numeric(12,2) NOT NULL DEFAULT 0,
     total_cost numeric(18,2) NOT NULL DEFAULT 0, operator_name text NOT NULL DEFAULT '',
     status text NOT NULL DEFAULT 'Aktif Dipakai', cost_kode text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS equipment_rentals_proyek ON equipment_rentals (project_code, end_date)`,
  // K3 / HSE & Inspeksi Lapangan
  `CREATE TABLE IF NOT EXISTS hse_inspections (
     id bigserial PRIMARY KEY, kode text NOT NULL UNIQUE, project_code text NOT NULL REFERENCES projects(kode) ON UPDATE CASCADE,
     date date, jenis text NOT NULL DEFAULT 'Toolbox Meeting', location text NOT NULL DEFAULT '', inspector text NOT NULL DEFAULT '',
     participants int NOT NULL DEFAULT 0, apd_compliant text NOT NULL DEFAULT 'Patuh', risk_level text NOT NULL DEFAULT 'Rendah',
     findings text NOT NULL DEFAULT '', corrective_action text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Open',
     dibuat timestamptz NOT NULL DEFAULT now(), diubah timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS hse_inspections_proyek ON hse_inspections (project_code, date DESC)`,
  // lampiran file per dokumen (foto laporan harian, dokumen tender, scan PO, …)
  `CREATE TABLE IF NOT EXISTS lampiran (
     id bigserial PRIMARY KEY, modul text NOT NULL, ref text NOT NULL, nama text NOT NULL, mime text NOT NULL DEFAULT 'application/octet-stream',
     ukuran int NOT NULL DEFAULT 0, isi bytea NOT NULL, dibuat timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS lampiran_ref ON lampiran (modul, ref)`,
  `CREATE TABLE IF NOT EXISTS pengaturan (k text PRIMARY KEY, v jsonb NOT NULL)`,
  // jejak aktivitas: siapa mengubah apa, sinkron & kiriman ke Zahir
  `CREATE TABLE IF NOT EXISTS jejak (
     id bigserial PRIMARY KEY, waktu timestamptz NOT NULL DEFAULT now(), oleh text NOT NULL DEFAULT '', aksi text NOT NULL, modul text, kode text, ket text, ok boolean NOT NULL DEFAULT true)`,
  `CREATE INDEX IF NOT EXISTS jejak_waktu ON jejak (waktu DESC)`
];

const num0 = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const numOrNull = v => (v === '' || v == null || !Number.isFinite(Number(v))) ? null : Number(v);
const dateOrNull = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : null;
const tsOrNull = v => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
const boolOrNull = v => typeof v === 'boolean' ? v : null;
const str = v => String(v ?? '');

async function syncSeq(c, tbl) {
  await c.query(`SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM ${ident(tbl)}), 1), EXISTS (SELECT 1 FROM ${ident(tbl)}))`, [tbl]);
}

// Migrasi otomatis satu kali dari skema lama (catatan + zmaster) ke tabel relasional terpisah.
async function migrateLegacy(c) {
  const chk = (await c.query(`SELECT to_regclass('catatan') IS NOT NULL AS has_cat, to_regclass('zmaster') IS NOT NULL AS has_zm`)).rows[0];
  if (!chk.has_cat && !chk.has_zm) return;
  await c.query('BEGIN');
  try {
    if (chk.has_zm) {
      const zm = (await c.query(`SELECT * FROM zmaster`)).rows;
      for (const r of zm) {
        const d = r.data || {};
        if (r.jenis === 'status') await c.query(`INSERT INTO master_project_statuses (zid,kode,nama,ket,aktif,diambil) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (zid) DO NOTHING`, [r.zid, r.kode, r.nama, str(d.ket), d.aktif !== false, r.diambil]);
        else if (r.jenis === 'akun') await c.query(`INSERT INTO master_accounts (zid,kode,nama,tipe,induk,diambil) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (zid) DO NOTHING`, [r.zid, r.kode, r.nama, str(d.tipe), d.induk === true, r.diambil]);
        else if (r.jenis === 'gudang') await c.query(`INSERT INTO master_warehouses (zid,kode,nama,diambil) VALUES ($1,$2,$3,$4) ON CONFLICT (zid) DO NOTHING`, [r.zid, r.kode, r.nama, r.diambil]);
        else if (r.jenis === 'satuan') await c.query(`INSERT INTO master_units (zid,kode,nama,diambil) VALUES ($1,$2,$3,$4) ON CONFLICT (zid) DO NOTHING`, [r.zid, r.kode, r.nama, r.diambil]);
        else if (r.jenis === 'barang') await c.query(`INSERT INTO master_products (zid,kode,nama,unit,unit_id,harga,stok,kategori,min_stok,persediaan,aktif,diambil) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (zid) DO NOTHING`, [r.zid, r.kode, r.nama, str(d.unit), d.unit_id ? str(d.unit_id) : null, numOrNull(d.harga), numOrNull(d.stok), str(d.kategori), num0(d.minStok), d.persediaan !== false, d.aktif !== false, r.diambil]);
        else if (r.jenis === 'kontak') await c.query(`INSERT INTO master_contacts (zid,kode,nama,is_vendor,is_customer,is_employee,diambil) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (zid) DO NOTHING`, [r.zid, r.kode, r.nama, boolOrNull(d.vendor), boolOrNull(d.pelanggan), boolOrNull(d.karyawan), r.diambil]);
      }
      await c.query(`ALTER TABLE zmaster RENAME TO zmaster_legacy`);
    }
    if (chk.has_cat) {
      const rows = (await c.query(`SELECT * FROM catatan ORDER BY id`)).rows;
      const byMod = m => rows.filter(x => x.modul === m);
      const ensureProj = async code => {
        if (!code) return;
        await c.query(`INSERT INTO projects (kode, project_name) VALUES ($1, $1) ON CONFLICT (kode) DO NOTHING`, [code]);
      };
      for (const r of byMod('tender')) {
        const d = r.data || {};
        await c.query(`INSERT INTO tenders (id,kode,project_name,customer,manager,contact_person,project_type,location,estimated_value,estimated_cost,deadline,start_date,end_date,status,notes,project_code,zahir_customer_id,zahir_manager_id,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.projectName), str(d.customer), str(d.manager), str(d.contactPerson), str(d.projectType), str(d.location), num0(d.estimatedValue), num0(d.estimatedCost), dateOrNull(d.deadline), dateOrNull(d.startDate), dateOrNull(d.endDate), str(d.status || 'Draft'), str(d.notes), str(d.projectCode), str(d.zahirCustomerId), str(d.zahirManagerId), r.dibuat, r.diubah, r.oleh]);
      }
      for (const r of byMod('project')) {
        const d = r.data || {};
        await c.query(`INSERT INTO projects (id,kode,project_name,customer,manager,contact_person,project_type,location,start_date,end_date,est_finish_date,status,job_order,order_number,contract_value,budget,is_active,tender_no,zahir_id,zahir_customer_id,zahir_manager_id,zahir_status_id,zahir_error,zahir_tried,zahir_sync,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.projectName), str(d.customer), str(d.manager), str(d.contactPerson), str(d.projectType), str(d.location), dateOrNull(d.startDate), dateOrNull(d.endDate), dateOrNull(d.estFinishDate), str(d.status || 'Not Started'), !!d.jobOrder, str(d.orderNumber), num0(d.contractValue), num0(d.budget), d.isActive !== false, str(d.tenderNo), str(d.zahirId), str(d.zahirCustomerId), str(d.zahirManagerId), str(d.zahirStatusId), str(d.zahirError), tsOrNull(d.zahirTried), tsOrNull(d.zahirSync), r.dibuat, r.diubah, r.oleh]);
      }
      for (const r of byMod('rabdoc')) {
        const d = r.data || {}; await ensureProj(str(d.projectCode));
        await c.query(`INSERT INTO rab_docs (id,kode,project_code,date,description,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.projectCode), dateOrNull(d.date), str(d.description), r.dibuat, r.diubah, r.oleh]);
      }
      for (const r of byMod('rab')) {
        const d = r.data || {}; await ensureProj(str(d.projectCode));
        await c.query(`INSERT INTO rab_items (id,kode,rab_doc,project_code,line,type,item_code,material,account_code,account_name,wbs,budget_qty,unit,unit_price,actual_qty,committed_qty,reserved_qty,warning_at,zahir_product_id,zahir_account_id,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.rabDoc), str(d.projectCode), Math.trunc(num0(d.line)), d.type === 'Jasa' ? 'Jasa' : 'Barang', str(d.itemCode), str(d.material), str(d.accountCode), str(d.accountName), str(d.wbs), num0(d.budgetQty), str(d.unit), num0(d.unitPrice), num0(d.actualQty), num0(d.committedQty), num0(d.reservedQty), num0(d.warningAt || 80), str(d.zahirProductId), str(d.zahirAccountId), r.dibuat, r.diubah, r.oleh]);
      }
      const normItems = (arr, d) => Array.isArray(arr) && arr.length ? arr : d.material ? [{ material: d.material, requestQty: d.requestQty, unit: d.unit, unitPrice: d.unitPrice, discount: 0, zahirProductId: d.zahirProductId }] : [];
      for (const r of byMod('procurement')) {
        const d = r.data || {}; await ensureProj(str(d.projectCode));
        await c.query(`INSERT INTO purchase_requests (id,kode,project_code,rab_doc,vendor,warehouse,request_date,needed_date,requester,requested_by,notes,status,zahir_vendor_id,zahir_warehouse_id,zahir_requester_id,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.projectCode), str(d.rabDoc), str(d.vendor), str(d.warehouse), dateOrNull(d.requestDate), dateOrNull(d.neededDate), str(d.requester), str(d.requestedBy), str(d.notes), str(d.status || 'Menunggu Approval'), str(d.zahirVendorId), str(d.zahirWarehouseId), str(d.zahirRequesterId), r.dibuat, r.diubah, r.oleh]);
        const prItems = normItems(Array.isArray(d.prItems) && d.prItems.length ? d.prItems : d.items, d);
        for (let i = 0; i < prItems.length; i++) {
          const it = prItems[i];
          await c.query(`INSERT INTO purchase_request_items (pr_id,line_no,type,item_code,material,account_code,zahir_account_id,zahir_product_id,request_qty,unit,unit_price,discount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [r.id, i + 1, it.type === 'Jasa' ? 'Jasa' : 'Barang', str(it.itemCode), str(it.material), str(it.accountCode), str(it.zahirAccountId), str(it.zahirProductId), num0(it.requestQty), str(it.unit), num0(it.unitPrice), num0(it.discount)]);
        }
        if (d.status === 'PO Issued' || d.poNumber) {
          const poNo = str(d.poNumber || r.kode);
          const poRes = await c.query(`INSERT INTO purchase_orders (pr_id,po_number,po_date,project_code,rab_doc,vendor,warehouse,requester,po_notes,po_by,po_cost_kode,zahir_vendor_id,zahir_warehouse_id,zahir_requester_id,zahir_po_number,zahir_po_id,zahir_po_ep,dibuat,diubah) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) ON CONFLICT (pr_id) DO NOTHING RETURNING id`,
            [r.id, poNo, dateOrNull(d.poDate), str(d.projectCode), str(d.rabDoc), str(d.vendor), str(d.warehouse), str(d.requester), str(d.poNotes), str(d.poBy), str(d.poCostKode), str(d.zahirVendorId), str(d.zahirWarehouseId), str(d.zahirRequesterId), str(d.zahirPoNumber), str(d.zahirPoId), str(d.zahirPoEp), r.dibuat, r.diubah]);
          if (poRes.rows[0]) {
            const poId = poRes.rows[0].id, poItems = normItems(d.items, d);
            for (let i = 0; i < poItems.length; i++) {
              const it = poItems[i];
              await c.query(`INSERT INTO purchase_order_items (po_id,line_no,type,item_code,material,account_code,zahir_account_id,zahir_product_id,request_qty,unit,unit_price,discount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
                [poId, i + 1, it.type === 'Jasa' ? 'Jasa' : 'Barang', str(it.itemCode), str(it.material), str(it.accountCode), str(it.zahirAccountId), str(it.zahirProductId), num0(it.requestQty), str(it.unit), num0(it.unitPrice), num0(it.discount)]);
            }
          }
        }
      }
      for (const r of byMod('inventory')) {
        const d = r.data || {};
        await c.query(`INSERT INTO inventory_items (id,kode,item_code,material,kategori,warehouse,stock,unit,min_stock,zahir_product_id,zahir_code,zahir_warehouse_id,zahir_nonaktif,stok_zahir,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.itemCode), str(d.material), str(d.kategori), str(d.warehouse), num0(d.stock), str(d.unit), num0(d.minStock), str(d.zahirProductId), str(d.zahirCode), str(d.zahirWarehouseId), !!d.zahirNonaktif, tsOrNull(d.stokZahir), r.dibuat, r.diubah, r.oleh]);
      }
      for (const r of byMod('movement')) {
        const d = r.data || {}; await ensureProj(str(d.projectCode));
        await c.query(`INSERT INTO stock_movements (id,kode,type,project_code,material,warehouse,qty,unit,date,reference,notes,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.type || 'Penerimaan'), str(d.projectCode), str(d.material), str(d.warehouse), num0(d.qty), str(d.unit), dateOrNull(d.date), str(d.reference), str(d.notes), r.dibuat, r.diubah, r.oleh]);
      }
      for (const r of byMod('site')) {
        const d = r.data || {}; await ensureProj(str(d.projectCode));
        await c.query(`INSERT INTO site_reports (id,kode,project_code,date,author,activity,worker_count,equipment,status,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.projectCode), dateOrNull(d.date), str(d.author), str(d.activity), num0(d.workerCount), str(d.equipment), str(d.status || 'Draft'), r.dibuat, r.diubah, r.oleh]);
      }
      for (const r of byMod('cost')) {
        const d = r.data || {}; await ensureProj(str(d.projectCode));
        await c.query(`INSERT INTO project_costs (id,kode,project_code,cost_code,account_code,description,cost_type,amount,date,status,source,rab_line,zahir_ref,zahir_number,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.projectCode), str(d.costCode), str(d.accountCode), str(d.description), str(d.costType || 'Actual'), num0(d.amount), dateOrNull(d.date), str(d.status || 'Posted'), str(d.source || 'CMS'), numOrNull(d.rabLine), str(d.zahirRef), str(d.zahirNumber), r.dibuat, r.diubah, r.oleh]);
      }
      for (const r of byMod('progress')) {
        const d = r.data || {}; await ensureProj(str(d.projectCode));
        await c.query(`INSERT INTO progress_reports (id,kode,project_code,work_package,plan_pct,actual_pct,date,notes,status,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.projectCode), str(d.workPackage), num0(d.planPct), num0(d.actualPct), dateOrNull(d.date), str(d.notes), str(d.status || 'Draft'), r.dibuat, r.diubah, r.oleh]);
      }
      for (const r of byMod('approval')) {
        const d = r.data || {}; await ensureProj(str(d.projectCode));
        await c.query(`INSERT INTO approvals (id,kode,doc_type,reference_id,project_code,requester,amount,reason,created_at,status,decided_at,decided_by,decision_note,dibuat,diubah,oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT (kode) DO NOTHING`,
          [r.id, r.kode, str(d.docType), str(d.referenceId), str(d.projectCode), str(d.requester), num0(d.amount), str(d.reason), dateOrNull(d.createdAt), str(d.status || 'Menunggu'), dateOrNull(d.decidedAt), str(d.decidedBy), str(d.decisionNote), r.dibuat, r.diubah, r.oleh]);
      }
      for (const tbl of ['tenders', 'projects', 'rab_docs', 'rab_items', 'purchase_requests', 'purchase_orders', 'inventory_items', 'stock_movements', 'site_reports', 'project_costs', 'progress_reports', 'approvals']) {
        await syncSeq(c, tbl);
      }
      await c.query(`ALTER TABLE catatan RENAME TO catatan_legacy`);
    }
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
}

// buat/perbarui tabel data satu ruang (idempotent) — dipanggil otomatis saat ruang dibuat dan tiap aplikasi start
async function ensureData(t) {
  const { schema, db } = norm(t), c = await poolFor(db).connect();
  try {
    if (schema !== 'public') await c.query(`CREATE SCHEMA IF NOT EXISTS ${ident(schema)}`);
    await c.query(`SET search_path TO ${ident(schema)}`); c.__sp = null;
    for (const s of DATA) await c.query(s);
    await migrateLegacy(c);
  } finally { try { await c.query('RESET search_path'); } catch {} c.__sp = null; c.release(); }
}
async function dropData(t) {
  const { schema, db } = norm(t);
  if (db) return dropDatabase(db);   // data CMS punya database sendiri → hapus databasenya
  if (schema === 'public') { await runIn(t, () => q(`TRUNCATE master_project_statuses, master_accounts, master_warehouses, master_units, master_products, master_contacts, tenders, projects, rab_docs, rab_items, purchase_requests, purchase_request_items, purchase_orders, purchase_order_items, goods_receipts, goods_receipt_items, variation_orders, termins, subcontracts, subcontract_opnames, rab_revisions, petty_cashes, project_basts, project_schedules, worker_attendances, equipment_rentals, hse_inspections, lampiran, inventory_items, stock_movements, site_reports, project_costs, progress_reports, approvals, zahir_purchase_receipts, pengaturan, jejak RESTART IDENTITY CASCADE`)); return; }   // ruang bawaan (data lama): kosongkan saja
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
  // langganan per data CMS: trial sejak data dibuat, lalu kode lisensi yang ditempel di data itu (satu kode untuk satu data)
  await pool.query(`ALTER TABLE ruang ADD COLUMN IF NOT EXISTS trial_mulai timestamptz`);
  await pool.query(`ALTER TABLE ruang ADD COLUMN IF NOT EXISTS lisensi_kode text`);
  await pool.query(`ALTER TABLE ruang ADD COLUMN IF NOT EXISTS lisensi_id text`);
  await pool.query(`ALTER TABLE ruang ADD COLUMN IF NOT EXISTS lisensi_diaktifkan timestamptz`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS ruang_lisensi_id ON ruang (lisensi_id) WHERE lisensi_id IS NOT NULL`);
  // ID Data: pengenal unik tiap data CMS untuk mengunci kode lisensi ke satu data (supaya kode untuk data A tidak bisa ditempel di data B)
  await pool.query(`ALTER TABLE ruang ADD COLUMN IF NOT EXISTS kode_data text`);
  await pool.query(`ALTER TABLE ruang ALTER COLUMN kode_data SET DEFAULT ('DATA-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 4)) || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 4)))`);
  await pool.query(`UPDATE ruang SET kode_data = 'DATA-' || upper(substr(md5(random()::text || id::text), 1, 4)) || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 4)) WHERE kode_data IS NULL`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS ruang_kode_data ON ruang (kode_data)`);
  await pool.query(`ALTER TABLE pengguna ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE pengguna ADD COLUMN IF NOT EXISTS hp text NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE pengguna ADD COLUMN IF NOT EXISTS jabatan text NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE pengguna ADD COLUMN IF NOT EXISTS status_daftar text NOT NULL DEFAULT 'disetujui'`);
  await pool.query(`ALTER TABLE pengguna ADD COLUMN IF NOT EXISTS catatan_daftar text NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE ruang DROP CONSTRAINT IF EXISTS ruang_schema_name_key`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS ruang_lokasi ON ruang (coalesce(db_name, ''), schema_name)`);
  const legacy = null;   // data dari versi sebelum ada login: tetap dipakai sebagai "Ruang Utama"
  if (legacy) { await ensureData({ schema: 'public' }); if (!(await pool.query(`SELECT 1 FROM ruang WHERE schema_name = 'public' AND db_name IS NULL`)).rowCount) await pool.query(`INSERT INTO ruang (nama, schema_name) VALUES ('Ruang Utama', 'public')`); }
  await pruneRuang().catch(() => {});   // data CMS yang databasenya sudah dihapus dari PostgreSQL: dibuang dari daftar
  for (const r of (await pool.query(`SELECT schema_name, db_name, nama FROM ruang`)).rows) await ensureData(r).catch(e => console.error(`[init] data CMS "${r.nama}" tidak bisa dibuka: ${e.message}`));
}
// tutup semua koneksi (dipakai uji integrasi dan saat aplikasi berhenti)
async function tutupSemua() { for (const k of [...pools.keys()]) await closePool(k); await legacyPool.end().catch(() => {}); await pool.end().catch(() => {}); }
module.exports = { pool, q, connect, tutupSemua, BASE, poolFor, runIn, als, init, ensureData, dropData, resetAll, ident, slugDb, dbNameOk, dbExists, pruneRuang, uniqueDbName, createDatabase, dropDatabase };
