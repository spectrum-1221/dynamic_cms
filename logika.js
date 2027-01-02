// Aturan bisnis CMS (dijalankan di server, satu transaksi PostgreSQL per aksi).
// Mengikuti prototipe: RAB → validasi PR (overbudget → approval khusus), approval PR, PO menambah committed qty,
// pemakaian material menambah actual qty & biaya, penerimaan menambah stok.
'use strict';
const { MODUL } = require('./public/modul');
const db = require('./db');
const repo = require('./repo');

const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const N = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const hariIni = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const PENGATURAN_AWAL = { akunPendapatan: '', tingkat2: 0, tingkat3: 0, companyName: '', currency: 'IDR', warningAt: 80, criticalAt: 90, strictBudget: false, defaultApprover: 'Project Director', poStatus: 'draft', poGudang: '', nomorPR: 'PR-{####}', nomorPO: 'PO-{####}', akunBiaya: '5,6,7,9' };

async function ambil(c, modul) { return repo.fetchModul(c, modul); }
const cx = c => (c && c.query) ? c : { query: (t, p) => db.q(t, p) };
async function pengaturan(c) { c = cx(c); const r = (await c.query(`SELECT v FROM pengaturan WHERE k = 'umum'`)).rows[0]; return { ...PENGATURAN_AWAL, ...(r ? r.v : {}) }; }
async function catat(c, oleh, aksi, modul, kode, ket, ok = true) { await cx(c).query(`INSERT INTO jejak (oleh, aksi, modul, kode, ket, ok) VALUES ($1,$2,$3,$4,$5,$6)`, [oleh || '', aksi, modul || null, kode || null, ket ? String(ket).slice(0, 2000) : null, ok]); }

// nomor otomatis: PREFIX-0001, lanjut dari nomor terbesar yang ada
// ---- penomoran PR / PO menurut pola di Pengaturan ----
// token: {YYYY} {YY} {MM} {DD} dan {###…} (jumlah # = digit urut). Urutan dilanjutkan dari nomor terbesar yang cocok dengan pola
// pada periode yang sama, jadi pola yang memuat {YYYY}/{MM} otomatis mulai dari 1 tiap tahun/bulan.
const POLA_NOMOR = { pr: { kunci: 'nomorPR', awal: 'PR-{####}', sql: `SELECT kode AS n FROM purchase_requests` },
  po: { kunci: 'nomorPO', awal: 'PO-{####}', sql: `SELECT po_number AS n FROM purchase_orders WHERE po_number IS NOT NULL UNION SELECT zahir_po_number FROM purchase_orders WHERE zahir_po_number <> ''` } };
function cekPola(p) { p = String(p || '').trim(); if (!p) return ''; if (p.length > 60) throw bad('Pola nomor maksimal 60 karakter.'); if (!/\{#+\}/.test(p)) throw bad('Pola nomor harus memuat nomor urut, misalnya {####}.'); if ((p.match(/\{#+\}/g) || []).length > 1) throw bad('Pola nomor hanya boleh punya satu {####}.'); if (/[^\w\-\/.{}# ]/.test(p.replace(/\{(YYYY|YY|MM|DD)\}/g, ''))) throw bad('Pola nomor hanya boleh huruf, angka, - / . dan token {YYYY} {YY} {MM} {DD} {####}.'); return p; }
function isiPola(p, tgl, n) {
  const [Y, M, D] = String(tgl || hariIni()).split('-');
  const dasar = p.replace(/\{YYYY\}/g, Y).replace(/\{YY\}/g, Y.slice(2)).replace(/\{MM\}/g, M).replace(/\{DD\}/g, D);
  if (n == null) return dasar; return dasar.replace(/\{(#+)\}/, (_, h) => String(n).padStart(h.length, '0'));
}
async function nomorBerikut(c, jenis, tgl) {
  const d = POLA_NOMOR[jenis]; const set = await pengaturan(c); const pola = cekPola(set[d.kunci]) || d.awal;
  const dasar = isiPola(pola, tgl); const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const [kiri, kanan] = dasar.split(/\{#+\}/); const re = new RegExp('^' + esc(kiri) + '(\\d+)' + esc(kanan) + '$', 'i');
  const rows = (await cx(c).query(d.sql)).rows; let max = 0; for (const r of rows) { const m = re.exec(String(r.n || '')); if (m) max = Math.max(max, Number(m[1])); }
  return isiPola(pola, tgl, max + 1);
}
async function nomorBaru(c, modul, prefix) {
  const tbl = repo.MODUL_TBL[modul];
  const r = (await c.query(`SELECT kode FROM ${tbl} WHERE kode ~ $1`, ['^' + prefix + '-[0-9]+$'])).rows;
  const n = r.reduce((m, x) => Math.max(m, Number(x.kode.split('-').pop()) || 0), 0) + 1;
  return `${prefix}-${String(n).padStart(4, '0')}`;
}
// jumlah tingkat approval menurut nilai (Pengaturan: tingkat2 / tingkat3, 0 = tidak dipakai)
const tingkatPerlu = (nilai, set) => N(set.tingkat3) > 0 && N(nilai) >= N(set.tingkat3) ? 3 : N(set.tingkat2) > 0 && N(nilai) >= N(set.tingkat2) ? 2 : 1;
async function tambah(c, modul, data, oleh, kode) {
  if (modul === 'approval' && !data.levels) { data.levels = tingkatPerlu(data.amount, await pengaturan(c)); data.level = 1; data.riwayat = []; }
  const def = MODUL[modul] || { prefix: modul === 'rabdoc' ? 'RAB' : modul.toUpperCase().slice(0, 3) };
  kode = String(kode || '').trim() || await nomorBaru(c, modul, def.prefix);
  if (def.kode) data[def.kode] = kode;
  try { return await repo.insertModul(c, modul, kode, data, oleh); }
  catch (e) { if (e.code === '23505') throw bad(`Nomor ${kode} sudah dipakai di ${def.title || modul}.`, 409); throw e; }
}
async function ubahData(c, modul, id, data) { return repo.updateModul(c, modul, id, data); }
async function satu(c, modul, id, kunci = false) {
  const r = await repo.findById(c, modul, id, kunci);
  if (!r) throw bad('Data tidak ditemukan.', 404); return r;
}
async function cariKode(c, modul, kode, kunci = false) { return repo.findByKode(c, modul, kode, kunci); }

// ---- metrik budget material (sama dengan prototipe) ----
// baris barang PR (PR lama satu barang tetap terbaca)
const itemsPR = d => Array.isArray(d.items) && d.items.length ? d.items : d.material ? [{ material: d.material, requestQty: d.requestQty, unit: d.unit, unitPrice: d.unitPrice, discount: 0, zahirProductId: d.zahirProductId }] : [];
const nilaiBaris = i => N(i.requestQty) * N(i.unitPrice) * (1 - Math.min(100, Math.max(0, N(i.discount))) / 100);
// pajak baris: harga satuan selalu SEBELUM pajak; pajak = DPP × tarif
const pajakBaris = i => Math.round(nilaiBaris(i) * Math.min(100, Math.max(0, N(i.taxRate))) / 100 * 100) / 100;
const bersihPajak = (i, n) => { const r = Number(i.taxRate || 0); if (!(r >= 0 && r <= 100)) throw bad(`Baris ${n + 1}: tarif pajak 0–100%.`);
  const kode = String(i.taxCode || '').trim().slice(0, 40); return { taxCode: kode, taxRate: kode ? r : 0, zahirTaxId: kode ? String(i.zahirTaxId || '').slice(0, 80) : '' }; };
const rpTeks = v => 'Rp ' + Math.round(N(v)).toLocaleString('id-ID');
const totalPR = d => itemsPR(d).reduce((s, i) => s + nilaiBaris(i), 0);
// sidik isi PR: baris (jenis, barang, qty, harga, diskon) — dipakai untuk menentukan perlu approval ulang atau tidak
const sidikIsi = d => JSON.stringify(itemsPR(d).map(i => [i.type === 'Jasa' ? 'Jasa' : 'Barang', i.material, N(i.requestQty), N(i.unitPrice), N(i.discount)]));
// baris RAB untuk satu baris PR: proyek + nama + jenis (Barang/Jasa), dan bila PR memilih dokumen RAB, dari dokumen itu
async function rabUntuk(c, projectCode, it, rabDoc, kunci = true) {
  const r = (await c.query(`SELECT * FROM rab_items WHERE project_code = $1 AND material = $2 AND type = $3 AND ($4 = '' OR rab_doc = $4) ORDER BY id${kunci ? ' FOR UPDATE' : ''}`, [projectCode, it.material, it.type === 'Jasa' ? 'Jasa' : 'Barang', rabDoc || ''])).rows[0];
  return r ? repo.toLegacyRow('rab', repo.rowToDoc('rab', r)) : undefined;
}
const AKTIF = /berjalan|progress|running|aktif|ongoing/i, SELESAI = /selesai|complete|finish|done|closed/i;   // status Zahir: Not Started, In Progress, Pending, Finished
const PR_TERTAHAN = ['Menunggu Approval', 'Overbudget - Menunggu Approval', 'Approved'];
// indeks qty PR tertahan per (proyek, jenis, material) — dibuat sekali per daftar PR (sebelumnya tiap baris RAB memindai semua PR: O(RAB × PR))
const _idxPR = new WeakMap();
const kunciPR = (proyek, type, material) => `${proyek}|${type === 'Jasa' ? 'Jasa' : 'Barang'}|${material}`;
function indeksPR(prs) {
  let m = _idxPR.get(prs); if (m) return m; m = new Map();
  for (const p of prs) { if (!PR_TERTAHAN.includes(p.status)) continue; for (const i of itemsPR(p)) { const k = kunciPR(p.projectCode, i.type, i.material); const a = m.get(k) || []; a.push({ rabDoc: p.rabDoc || '', qty: N(i.requestQty) }); m.set(k, a); } }
  _idxPR.set(prs, m); return m;
}
function metrik(r, prs) {
  const requested = (indeksPR(prs).get(kunciPR(r.projectCode, r.type, r.material)) || []).reduce((a, x) => a + (!x.rabDoc || !r.rabDoc || x.rabDoc === r.rabDoc ? x.qty : 0), 0);
  const actual = N(r.actualQty), committed = N(r.committedQty), reserved = N(r.reservedQty), bq = N(r.budgetQty);
  const available = bq - actual - committed - reserved - requested;
  return { requested, actual, committed, reserved, available, utilized: bq ? (actual + committed + reserved + requested) / bq * 100 : 0, budgetAmount: bq * N(r.unitPrice), taxAmount: Math.round(bq * N(r.unitPrice) * N(r.taxRate) / 100 * 100) / 100 };
}
function statusRab(r, prs, set) {
  const m = metrik(r, prs);
  if (m.available < 0) return 'Exceeded';
  if (m.utilized >= N(set.criticalAt || 90)) return 'Critical';
  if (m.utilized >= N(r.warningAt || set.warningAt || 80)) return 'Warning';
  return 'Aman';
}
// ---- kontrol NILAI budget proyek ----
// Estimasi biaya proyek (data.budget) = batas nilai: total RAB proyek tidak boleh melewatinya, dan komitmen PR/PO dicek terhadapnya.
// Per baris RAB: kuantitas ≤ sisa qty (kunci barang) dan nilai baris ≤ sisa qty × harga RAB (kunci nilai, mis. harga di atas harga RAB).
const PR_NILAI = [...PR_TERTAHAN, 'PO Issued'];
const rpS = n => 'Rp ' + Math.round(N(n)).toLocaleString('id-ID');
const nilaiRab = r => N(r.budgetQty) * N(r.unitPrice);
function ringkasBudget(all, projectCode, { kecualiPR = '', kecualiRab = '' } = {}) {
  const p = all.project.find(x => x.projectCode === projectCode) || {};
  const rab = all.rab.filter(r => r.projectCode === projectCode && (!kecualiRab || r.rabDoc !== kecualiRab)).reduce((s, r) => s + nilaiRab(r), 0);
  const prs = all.procurement.filter(x => x.projectCode === projectCode && PR_NILAI.includes(x.status) && x.id !== String(kecualiPR));
  return { projectCode, projectName: p.projectName || '', budget: N(p.budget), pendapatan: N(p.contractValue), rab, komitmen: prs.reduce((s, x) => s + totalPR(x), 0),
    pr: prs.filter(x => x.status !== 'PO Issued').reduce((s, x) => s + totalPR(x), 0), po: prs.filter(x => x.status === 'PO Issued').reduce((s, x) => s + totalPR(x), 0) };
}
async function infoBudget(projectCode, opsi) {
  const c = await db.connect();
  try { return ringkasBudget(await ambilModul(c, ['project', 'rab', 'procurement'], projectCode), projectCode, opsi); } finally { c.release(); }
}
// cek PR / PO: kembalikan daftar pelanggaran { jenis: qty | nilai | proyek, teks, lebih }
async function cekBudget(c, { projectCode, rabDoc, items, kecuali, sudahCommitted = false }) {
  const all = await ambilModul(c, ['project', 'rab', 'procurement'], projectCode);
  const prs = all.procurement.filter(p => p.id !== String(kecuali || ''));
  const rabUrut = [...all.rab].sort((a, b) => Number(a.id) - Number(b.id));
  const out = []; const dipakai = {};
  for (const it of items) {
    const jenis = it.type === 'Jasa' ? 'Jasa' : 'Barang';
    const rab = rabUrut.find(r => r.material === it.material && (r.type === 'Jasa' ? 'Jasa' : 'Barang') === jenis && (!rabDoc || r.rabDoc === rabDoc));
    if (!rab) continue;
    const sisa = metrik(rab, prs).available + (sudahCommitted ? N(it.requestQty) : 0) - (dipakai[rab.id] || 0);   // PO terbit: qty-nya sendiri sudah masuk committed
    dipakai[rab.id] = (dipakai[rab.id] || 0) + N(it.requestQty);
    const harga = N(rab.unitPrice), nv = nilaiBaris(it), sn = Math.max(0, sisa) * harga;
    if (N(it.requestQty) > sisa + 1e-9) out.push({ jenis: 'qty', material: it.material, teks: `${it.material}: kuantitas ${N(it.requestQty).toLocaleString('id-ID')} melebihi sisa budget ${Math.max(0, sisa).toLocaleString('id-ID')} ${rab.unit || ''}`.trim(), lebih: Math.max(0, nv - sn) });
    else if (nv > sn + 0.5) out.push({ jenis: 'nilai', material: it.material, teks: `${it.material}: nilai ${rpS(nv)} melebihi sisa nilai budget ${rpS(sn)} (harga di atas harga RAB ${rpS(harga)})`, lebih: nv - sn });
    else if (harga > 0 && N(it.unitPrice) > harga + 0.5) out.push({ jenis: 'harga', material: it.material, teks: `${it.material}: harga satuan ${rpS(N(it.unitPrice))} di atas harga RAB ${rpS(harga)}`, lebih: (N(it.unitPrice) - harga) * N(it.requestQty) });
  }
  const r = ringkasBudget({ ...all, procurement: prs }, projectCode); const total = items.reduce((s, i) => s + nilaiBaris(i), 0);
  if (r.budget > 0 && r.komitmen + total > r.budget + 0.5) out.push({ jenis: 'proyek', teks: `Total PR/PO proyek ${projectCode} menjadi ${rpS(r.komitmen + total)}, melebihi estimasi biaya ${rpS(r.budget)} (lebih ${rpS(r.komitmen + total - r.budget)})`, lebih: r.komitmen + total - r.budget });
  return out;
}
const nilaiLebih = over => Math.max(over.filter(o => o.jenis !== 'proyek').reduce((s, o) => s + o.lebih, 0), ...over.filter(o => o.jenis === 'proyek').map(o => o.lebih), 0);
// PO melebihi budget / harga di atas RAB: harga di atas RAB selalu cukup warning + alasan; kontrol ketat hanya memblokir qty/total proyek
function tanganiLebihPO(over, set, po) {
  if (!over.length) return '';
  const teks = over.map(o => o.teks).join('; ');
  const blokir = over.filter(o => o.jenis === 'qty' || o.jenis === 'proyek');
  if (set.strictBudget && blokir.length) throw bad('PO diblokir, melebihi budget: ' + blokir.map(o => o.teks).join('; ') + '. Turunkan qty atau ajukan revisi budget.', 422);
  if (po.lewatiBudget !== true && !String(po.overReason || '').trim()) throw Object.assign(bad('Melebihi RAB: ' + teks + '. Isi alasan agar bisa disimpan.', 409), { lebihBudget: over.map(o => o.teks) });
  return teks;
}
// kolom hitungan untuk tabel
function hitung(modul, rows, all, set) {
  if (modul === 'rab') return rows.map(r => { const m = metrik(r, all.procurement); return { ...r, type: r.type || 'Barang', availableQty: m.available, budgetAmount: m.budgetAmount, taxAmount: m.taxAmount, amountAfterTax: m.budgetAmount + m.taxAmount, utilized: m.utilized, status: statusRab(r, all.procurement, set) }; });
  if (modul === 'procurement') return rows.map(r => { const it = itemsPR(r); return { ...r, items: it, material: it.length ? it[0].material + (it.length > 1 ? ` (+${it.length - 1})` : '') : '', itemCount: it.length, totalAmount: totalPR(r), taxAmount: it.reduce((a, i) => a + pajakBaris(i), 0), totalAfterTax: totalPR(r) + it.reduce((a, i) => a + pajakBaris(i), 0), zahirPo: r.zahirPoNumber || '' }; });
  if (modul === 'inventory') return rows.map(r => ({ ...r, stockStatus: N(r.stock) < N(r.minStock) ? 'Stok Rendah' : 'Tersedia' }));
  if (modul === 'progress') return rows.map(r => ({ ...r, variance: N(r.actualPct) - N(r.planPct) }));
  if (modul === 'subkon') return rows.map(r => { const o = (all.opname || []).filter(x => x.spkNo === r.spkNo && x.status === 'Disetujui'); return { ...r, opnamePct: o.reduce((m, x) => Math.max(m, N(x.progressPct)), 0), dibayar: o.reduce((s, x) => s + N(x.nilai), 0) }; });
  if (modul === 'cost') return rows.map(r => ({ ...r, source: r.source || 'CMS' }));
  if (modul === 'project') return rows.map(r => ({ ...r, zahir: r.zahirId ? 'Terkirim' : r.zahirError ? 'Gagal' : 'Belum', progress: all.progress.filter(x => x.projectCode === r.projectCode).reduce((s, x) => Math.max(s, N(x.actualPct)), 0) }));
  if (modul === 'kasbon') return rows.map(r => ({ ...r, returnAmount: ['Dipertanggungjawabkan', 'Selesai'].includes(r.status) ? Math.max(0, Math.round((N(r.amount) - N(r.settledAmount)) * 100) / 100) : N(r.returnAmount) }));
  if (modul === 'bast') {
    const td = hariIni();
    return rows.map(r => {
      const d = r.maintenanceEnd ? Math.round((Date.parse(r.maintenanceEnd) - Date.parse(td)) / 864e5) : null;
      const retentionDue = r.status === 'Selesai (FHO)' ? 'Selesai' : d == null ? '—' : d <= 0 ? 'Jatuh Tempo' : d <= 14 ? `Segera (${d} hr)` : `Aktif (${d} hr)`;
      return { ...r, daysLeft: d, retentionDue };
    });
  }
  if (modul === 'jadwal') return rows.map(r => ({ ...r, variance: Math.round((N(r.actualPct) - N(r.planPct)) * 100) / 100 }));
  if (modul === 'absensi') return rows.map(r => {
    const g = Math.round((N(r.hok) * N(r.dailyRate) + N(r.overtimeHours) * N(r.overtimeRate)) * 100) / 100;
    const net = Math.max(0, Math.round((g - N(r.kasbonDeduction)) * 100) / 100);
    return { ...r, grossWage: g, netWage: net };
  });
  if (modul === 'alat') {
    const td = hariIni();
    return rows.map(r => {
      const totalCost = Math.round(N(r.rate) * N(r.usageQty) * 100) / 100;
      const d = r.endDate ? Math.round((Date.parse(r.endDate) - Date.parse(td)) / 864e5) : null;
      const daysLeft = r.status === 'Selesai / Kembali' || d == null ? '—' : d < 0 ? `Lewat ${Math.abs(d)} hr` : d === 0 ? 'Hari ini' : `${d} hr lagi`;
      return { ...r, totalCost, daysLeft };
    });
  }
  return rows;
}
async function ambilModul(c, moduls, projectCode = '') {
  const list = [...new Set(moduls)];
  const out = {};
  for (const m of list) {
    out[m] = await repo.fetchModul(c, m, { projectCode: projectCode && m !== 'tender' ? projectCode : '' });
  }
  return out;
}
async function semua(c) {
  return ambilModul(c, ['rabdoc', 'project', 'rab', 'procurement', 'progress', 'approval', 'inventory', 'cost', 'tender', 'site']);
}
// ---- daftar per halaman langsung dari SQL (modul yang barisnya bisa sangat banyak: biaya dari buku besar, approval, laporan harian, …) ----
// Filter, pencarian, urutan, total, dan jumlah dihitung PostgreSQL; browser hanya menerima satu halaman.
const HAL_MODUL = { cost: { status: 'status', uang: 'amount' }, approval: { status: 'status', uang: 'amount' }, site: { status: 'status' }, progress: { status: 'status' }, movement: { status: 'type' } };
const _kolom = new Map();
async function kolomTabel(c, tbl) { if (!_kolom.has(tbl)) _kolom.set(tbl, new Set((await c.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`, [tbl])).rows.map(x => x.column_name))); return _kolom.get(tbl); }
const snake = k => k.replace(/[A-Z]/g, h => '_' + h.toLowerCase());
async function daftarHal(modul, o = {}) {
  const cfg = HAL_MODUL[modul]; if (!cfg) throw bad('Modul ini tidak mendukung halaman dari server.', 400);
  const tbl = repo.MODUL_TBL[modul]; const c = await db.connect();
  try {
    const kol = await kolomTabel(c, tbl); const p = [], w = [];
    const add = (sql, v) => { p.push(v); w.push(sql.replace('?', '$' + p.length)); };
    if (o.proyek) add('project_code = ?', String(o.proyek));
    if (o.status) add(`${cfg.status} = ?`, String(o.status));
    if (o.q) add(`x::text ILIKE ?`, '%' + String(o.q).replace(/[\\%_]/g, m => '\\' + m).slice(0, 100) + '%');
    const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
    // urutan: kunci dokumen (camelCase) → kolom SQL yang benar-benar ada; selain itu terbaru dulu
    const kodeKey = MODUL[modul]?.kode; let urut = 'x.dibuat DESC, x.id DESC';
    if (o.urut) { const k = String(o.urut); const col = k === kodeKey ? 'kode' : k === 'variance' && modul === 'progress' ? '(x.actual_pct - x.plan_pct)' : kol.has(snake(k)) ? 'x.' + snake(k) : null; if (col) urut = `${col} ${o.arah === 'desc' ? 'DESC' : 'ASC'} NULLS LAST, x.id DESC`; }
    const per = o.semua ? 20000 : Math.min(500, Math.max(1, Number(o.per) || 50)), hal = Math.max(1, Number(o.hal) || 1);
    const [r, t, st, sts] = await Promise.all([
      c.query(`SELECT x.* FROM ${tbl} x ${where} ORDER BY ${urut} LIMIT ${per} OFFSET ${(hal - 1) * per}`, p),
      c.query(`SELECT count(*)::int AS n${cfg.uang ? `, coalesce(sum(${cfg.uang}), 0)::float8 AS uang` : ''} FROM ${tbl} x ${where}`, p),
      c.query(statSql(modul)), c.query(`SELECT DISTINCT ${cfg.status} AS s FROM ${tbl} WHERE ${cfg.status} <> '' ORDER BY 1`)]);
    const rows = hitung(modul, r.rows.map(x => repo.rowToDoc(modul, x)), {}, {});
    return { rows, total: t.rows[0].n, hal, per, jumlah: cfg.uang ? { [cfg.uang]: t.rows[0].uang } : {}, stat: st.rows[0] || {}, status: sts.rows.map(x => x.s) };
  } finally { c.release(); }
}
// ringkasan KPI untuk halaman (seluruh data, tanpa filter)
function statSql(modul) {
  if (modul === 'cost') return `SELECT coalesce(sum(amount) FILTER (WHERE cost_type = 'Actual' AND status <> 'Cancelled'), 0)::float8 AS actual, coalesce(sum(amount) FILTER (WHERE cost_type = 'Commitment' AND status <> 'Cancelled'), 0)::float8 AS komitmen, coalesce(sum(amount) FILTER (WHERE cost_type = 'Accrual' AND status <> 'Cancelled'), 0)::float8 AS accrual, count(*) FILTER (WHERE source IN ('Faktur Zahir', 'GL Zahir'))::int AS zahir FROM project_costs`;
  if (modul === 'approval') return `SELECT count(*) FILTER (WHERE status = 'Menunggu')::int AS menunggu, count(*) FILTER (WHERE status = 'Disetujui')::int AS disetujui, count(*) FILTER (WHERE status = 'Ditolak')::int AS ditolak, coalesce(sum(amount) FILTER (WHERE status = 'Menunggu'), 0)::float8 AS nilai FROM approvals`;
  if (modul === 'site') return `SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'Menunggu Review')::int AS review, count(*) FILTER (WHERE status = 'Disetujui')::int AS disetujui, coalesce(sum(worker_count), 0)::float8 AS pekerja FROM site_reports`;
  if (modul === 'progress') return `SELECT count(*)::int AS total, count(*) FILTER (WHERE actual_pct < plan_pct)::int AS terlambat, coalesce(avg(actual_pct), 0)::float8 AS rata, count(*) FILTER (WHERE status = 'Menunggu Verifikasi')::int AS verifikasi FROM progress_reports`;
  return `SELECT count(*)::int AS total FROM stock_movements`;
}
// angka kecil di kartu menu (tampilan Modern): satu kueri ringan per tabel; tabel yang gagal dibaca dilewati
const RINGKAS_MENU = {
  tender: `SELECT count(*)::int AS total FROM tenders`,
  project: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status IN ('In Progress', 'On Progress', 'Berjalan'))::int AS berjalan FROM projects`,
  rab: `SELECT count(*)::int AS total FROM rab_docs`,
  vo: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status ILIKE 'Menunggu%')::int AS menunggu FROM variation_orders`,
  procurement: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status ILIKE '%Menunggu Approval%')::int AS menunggu FROM purchase_requests`,
  po: `SELECT count(*)::int AS total FROM purchase_orders`,
  approval: `SELECT count(*) FILTER (WHERE status = 'Menunggu')::int AS menunggu, count(*)::int AS total FROM approvals`,
  inventory: `SELECT count(*)::int AS total, count(*) FILTER (WHERE min_stock > 0 AND stock <= min_stock)::int AS kritis FROM inventory_items`,
  subkon: `SELECT count(*)::int AS total FROM subcontracts`,
  site: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'Menunggu Review')::int AS review FROM site_reports`,
  cost: `SELECT count(*)::int AS total FROM project_costs`,
  progress: `SELECT count(*)::int AS total, count(*) FILTER (WHERE actual_pct < plan_pct)::int AS terlambat FROM progress_reports`,
  termin: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status NOT IN ('Lunas', 'Dibatalkan'))::int AS belum FROM termins`,
  kasbon: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'Dicairkan')::int AS terbuka FROM petty_cashes`,
  bast: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status <> 'Selesai (FHO)' AND maintenance_end IS NOT NULL AND maintenance_end <= CURRENT_DATE + 14)::int AS jatuh FROM project_basts`,
  jadwal: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'Terlambat' OR actual_pct < plan_pct)::int AS terlambat FROM project_schedules`,
  absensi: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status <> 'Dibayar')::int AS belum FROM worker_attendances`,
  alat: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'Aktif Dipakai' AND end_date IS NOT NULL AND end_date <= CURRENT_DATE + 7)::int AS jatuh FROM equipment_rentals`,
  hse: `SELECT count(*)::int AS total, count(*) FILTER (WHERE status <> 'Closed')::int AS terbuka FROM hse_inspections`,
  penerimaan: `SELECT count(*)::int AS total FROM goods_receipts`,
  audit: `SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT ok)::int AS gagal FROM jejak`,
};
async function ringkasMenu() {
  const c = await db.connect(), out = {};
  try { for (const [k, q] of Object.entries(RINGKAS_MENU)) { try { out[k] = (await c.query(q)).rows[0]; } catch { /* tabel/kolom belum ada: lewati */ } } return out; }
  finally { c.release(); }
}
const DEPS_DAFTAR = { rab: ['rab', 'procurement'], project: ['project', 'progress'], subkon: ['subkon', 'opname'] };
async function daftar(modul) {
  if (!MODUL[modul] && modul !== 'movement') throw bad('Modul tidak dikenal.', 404);
  const c = await db.connect();
  try {
    const all = await ambilModul(c, DEPS_DAFTAR[modul] || [modul]);
    const set = await pengaturan(c);
    return hitung(modul, all[modul] || [], all, set);
  } finally { c.release(); }
}

// ---- validasi isian menurut definisi modul ----
function bersihkan(modul, body, lama) {
  const def = MODUL[modul]; const data = { ...(lama || {}) };
  for (const [k, label, jenis, wajib, pil] of def.fields) {
    if (k === def.kode) continue;
    let v = body[k];
    if (jenis === 'bool') { data[k] = v === true || v === 'true' || v === '1' || v === 'on'; continue; }
    if (jenis === 'number') { v = v === '' || v == null ? 0 : Number(v); if (!Number.isFinite(v)) throw bad(`${label} harus angka.`); }
    else { v = String(v ?? '').trim().slice(0, jenis === 'textarea' ? 4000 : 300); if (jenis === 'date' && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(`${label}: format tanggal yyyy-mm-dd.`); }
    if (wajib && (v === '' || v == null)) throw bad(`${label} wajib diisi.`);
    if (jenis === 'select' && Array.isArray(pil) && v && !pil.includes(v)) throw bad(`${label}: pilihan tidak valid.`);
    data[k] = v;
  }
  // kolom tambahan yang boleh dibawa dari browser (tautan ke master Zahir)
  for (const k of ['zahirId', 'zahirProductId', 'zahirVendorId', 'zahirWarehouseId', 'zahirCustomerId', 'zahirManagerId', 'zahirStatusId', 'zahirAccountId', 'zahirRequesterId', 'rabDoc', 'tenderNo']) if (body[k] != null) data[k] = String(body[k]).slice(0, 80);
  return data;
}

function bersihkanItems(raw) {
  const arr = (Array.isArray(raw) ? raw : []).filter(i => i && String(i.material || '').trim());
  if (!arr.length) throw bad('Isi minimal satu baris barang.'); if (arr.length > 100) throw bad('Maksimal 100 baris barang per PR.');
  return arr.map((i, n) => {
    const o = { type: i.type === 'Jasa' ? 'Jasa' : 'Barang', accountCode: String(i.accountCode || '').trim().slice(0, 60), zahirAccountId: String(i.zahirAccountId || '').slice(0, 80), itemCode: String(i.itemCode || '').trim().slice(0, 80), material: String(i.material).trim().slice(0, 200), requestQty: Number(i.requestQty), unit: String(i.unit || '').trim().slice(0, 40), unitPrice: Number(i.unitPrice || 0), discount: Number(i.discount || 0), zahirProductId: i.zahirProductId ? String(i.zahirProductId).slice(0, 80) : '' };
    if (!(o.requestQty > 0)) throw bad(`Baris ${n + 1}: kuantitas harus lebih dari 0.`); if (!(o.unitPrice >= 0)) throw bad(`Baris ${n + 1}: harga tidak boleh negatif.`); if (!(o.discount >= 0 && o.discount <= 100)) throw bad(`Baris ${n + 1}: diskon 0–100%.`);
    return { ...o, ...bersihPajak(i, n) };
  });
}
async function simpan(modul, body, user, id) {
  const def = MODUL[modul]; if (!def) throw bad('Modul tidak dikenal.', 404);
  if (modul === 'approval' && id) throw bad('Pengajuan approval tidak bisa diubah. Setujui atau tolak dari Approval Center.');
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const set = await pengaturan(c);
    const lamaR = id ? await satu(c, modul, id, true) : null; const lama = lamaR ? lamaR.data : null;
    const data = bersihkan(modul, body, lama); let pesan = '';
    if (SEBELUM[modul]) await SEBELUM[modul](c, data, lamaR, user, set, body);   // modul tambahan (VO, termin, SPK, opname): hitung nilai & kunci status
    if (modul === 'project') { if (data.budget < 0 || data.contractValue < 0) throw bad('Nilai kontrak dan budget tidak boleh negatif.'); }
    if (modul === 'inventory' && (data.stock < 0 || data.minStock < 0)) throw bad('Stok dan minimum stok tidak boleh negatif.');
    if (modul === 'progress' && (data.planPct > 100 || data.actualPct > 100 || data.planPct < 0 || data.actualPct < 0)) throw bad('Progress harus 0–100%.');
    if (['rab', 'procurement', 'site', 'cost', 'progress', 'approval', 'vo', 'termin', 'subkon', 'opname', 'kasbon', 'bast', 'jadwal', 'absensi', 'alat', 'hse'].includes(modul) && !(await cariKode(c, 'project', data.projectCode))) throw bad('Proyek belum terdaftar. Tambahkan di Project Management dulu.');
    if (modul === 'rab') {
      if (!(data.budgetQty > 0) || data.unitPrice < 0) throw bad('Budget qty harus lebih dari 0 dan harga tidak boleh negatif.');
      if (!data.warningAt) data.warningAt = N(set.warningAt) || 80;
      if (lama && data.budgetQty < N(lama.actualQty) + N(lama.committedQty) + N(lama.reservedQty)) throw bad('Budget qty tidak boleh lebih kecil dari actual + committed + reserved.');
      const dobel = (await c.query(`SELECT 1 FROM rab_items WHERE project_code = $1 AND material = $2 AND type = $4 AND id <> $3`, [data.projectCode, data.material, Number(id) || 0, data.type || 'Barang'])).rowCount;
      if (dobel) throw bad('Material ini sudah punya budget di proyek tersebut. Ubah baris yang ada.');
    }
    if (modul === 'procurement') {
      data.items = bersihkanItems(body.items);
      data.overReason = String(body.overReason ?? lama?.overReason ?? '').trim().slice(0, 500);
      if (data.warehouse) { const gz = (await c.query(`SELECT nama FROM master_warehouses`)).rows.map(x => x.nama); if (gz.length && !gz.includes(data.warehouse)) throw bad(`Gudang penerimaan "${data.warehouse}" tidak ada di Zahir. Pilih gudang Zahir.`); }
      for (const k of ['material', 'requestQty', 'unit', 'unitPrice']) delete data[k];
    }
    if (modul === 'approval') { data.status = 'Menunggu'; data.requester = user.nama; }
    const kodeBaru = modul === 'procurement' && lamaR ? String(body.docNo || '').trim().slice(0, 60) : '';
    const gantiKode = kodeBaru && kodeBaru !== lamaR?.kode ? kodeBaru : '';
    const sinkronRefPR = async () => {
      if (!gantiKode) return;
      await c.query(`UPDATE approvals SET reference_id = $1, diubah = now() WHERE reference_id = $2`, [gantiKode, lamaR.kode]);
    };
    const updatePR = async d => {
      try { const pr = await repo.updateModul(c, modul, lamaR.id, d, gantiKode); await sinkronRefPR(); return pr; }
      catch (e) { if (e.code === '23505') throw bad(`Nomor ${gantiKode} sudah dipakai di Purchase Request.`, 409); throw e; }
    };
    // PR yang sudah ditarik menjadi PO tetap bisa diedit data PR & baris PR-nya tanpa mengubah PO yang sudah terbit.
    if (modul === 'procurement' && lama && lama.status === 'PO Issued') {
      const over = await cekBudget(c, { projectCode: data.projectCode, rabDoc: data.rabDoc, items: data.items, kecuali: lamaR.id });
      const overHarga = over.filter(o => o.jenis === 'harga' || o.jenis === 'nilai');
      if (overHarga.length && !data.overReason) throw bad('Harga material melebihi RAB. Isi kotak alasan mengapa harga melebihi RAB.');
      const pr = await updatePR({ ...data, status: 'PO Issued' });
      const ket = over.length ? `Peringatan: ${over.map(o => o.teks).join('; ')}${data.overReason ? ' · Alasan: ' + data.overReason : ''}` : (data.overReason ? 'Alasan: ' + data.overReason : 'PR diperbarui');
      await catat(c, user.nama, 'ubah PR', modul, pr.kode, ket); await c.query('COMMIT');
      return { row: pr, warning: overHarga.map(o => o.teks), pesan: overHarga.length ? `PR ${pr.kode} diperbarui (Peringatan: harga di atas RAB).` : `PR ${pr.kode} diperbarui.` };
    }
    // PR baru, PR ditolak yang diubah, atau PR (menunggu / disetujui, belum PO) yang isinya berubah → ajukan (ulang): tiap baris dicek terhadap sisa RAB.
    // Perubahan yang tidak menyentuh isi (nomor PR, pemasok, gudang, peminta, tanggal dibutuhkan, keterangan) tidak perlu approval ulang.
    const lamaIsi = lama && lama.status === 'PO Issued' ? (lama.prItems || itemsPR(lama)) : itemsPR(lama || {});
    const isiBerubah = modul === 'procurement' && lama && (sidikIsi(data) !== sidikIsi({ items: lamaIsi }) || (data.rabDoc || '') !== (lama.rabDoc || '') || data.projectCode !== lama.projectCode);
    if (modul === 'procurement' && (!lama || ['Ditolak', 'Draft'].includes(lama.status) || isiBerubah)) {
      // pengajuan lama yang masih menunggu dibatalkan (riwayatnya tetap ada di Approval Center)
      if (lamaR) await c.query(`UPDATE approvals SET status = 'Dibatalkan', decided_at = $2, decided_by = $3, decision_note = 'PR diubah dan diajukan ulang', diubah = now() WHERE reference_id = $1 AND status = 'Menunggu'`, [lamaR.kode, hariIni(), user.nama]);
      if (data.rabDoc) { const d = await cariKode(c, 'rabdoc', data.rabDoc); if (!d) throw bad(`RAB ${data.rabDoc} tidak ditemukan.`); if (d.data.projectCode !== data.projectCode) throw bad(`RAB ${data.rabDoc} milik proyek ${d.data.projectCode}, bukan ${data.projectCode}.`); }
      for (const it of data.items) {
        const rab = await rabUntuk(c, data.projectCode, it, data.rabDoc);
        if (!rab) throw bad(`"${it.material}" (${it.type || 'Barang'}) tidak ada di ${data.rabDoc ? 'RAB ' + data.rabDoc : 'RAB proyek ' + data.projectCode}. Tambahkan dulu di RAB & Budget Control.`);
        if (!it.unit) it.unit = rab.data.unit; if (!it.itemCode && rab.data.itemCode) it.itemCode = rab.data.itemCode; if (it.type === 'Jasa') { it.accountCode = rab.data.accountCode || it.accountCode; it.zahirAccountId = rab.data.zahirAccountId || it.zahirAccountId; } if (!it.zahirProductId && rab.data.zahirProductId) it.zahirProductId = rab.data.zahirProductId;
      }
      let over = await cekBudget(c, { projectCode: data.projectCode, rabDoc: data.rabDoc, items: data.items, kecuali: lamaR?.id });
      // PR yang sedang menunggu / sudah disetujui lalu diubah: hanya kenaikan qty/nilai/harga yang dihitung melebihi (mengurangi tidak pernah dianggap lebih)
      if (lamaR && !['Ditolak', 'Draft'].includes(lama.status) && lama.projectCode === data.projectCode) over = naikSaja(over, data.items, lamaIsi);
      const overBlok = over.filter(o => o.jenis === 'qty' || o.jenis === 'proyek');
      if (overBlok.length && set.strictBudget) throw bad('Permintaan diblokir, melebihi budget: ' + overBlok.map(o => o.teks).join('; ') + '. Ajukan revisi budget dulu.');
      const overHarga = over.filter(o => o.jenis === 'harga' || o.jenis === 'nilai');
      if ((overHarga.length || over.length) && overHarga.length && !data.overReason) throw bad('Harga material melebihi RAB. Isi kotak alasan mengapa harga melebihi RAB.');
      const overNilaiOrQty = over.some(o => o.jenis !== 'harga');
      const status = overNilaiOrQty ? 'Overbudget - Menunggu Approval' : 'Menunggu Approval';
      let pr;
      if (lamaR) { pr = await updatePR({ ...data, status }); }
      else { const ketik = String(body.docNo || '').trim(); const kode = !ketik || ketik === String(body.nomorSaran || '') ? await nomorBerikut(c, 'pr', data.requestDate) : ketik; pr = await tambah(c, 'procurement', { ...data, status, requestedBy: user.nama }, user.nama, kode); }
      const alasanAppr = [
        over.length ? 'Peringatan RAB: ' + over.map(o => o.teks).join('; ') : '',
        data.overReason ? 'Alasan: ' + data.overReason : '',
        data.notes || '',
      ].filter(Boolean).join(' · ') || ('Purchase request ' + data.items.length + ' barang');
      await tambah(c, 'approval', { docType: overNilaiOrQty ? 'Material Budget Override' : 'Purchase Request', referenceId: pr.kode, projectCode: data.projectCode, requester: user.nama,
        amount: overNilaiOrQty ? nilaiLebih(over) : totalPR(data),
        reason: alasanAppr, createdAt: hariIni(), status: 'Menunggu' }, user.nama);
      pesan = overNilaiOrQty
        ? 'Peringatan overbudget (' + over.map(o => o.teks).join('; ') + '): pengajuan approval khusus dibuat.'
        : overHarga.length
          ? 'Peringatan harga di atas RAB dicatat dengan alasan. PR diajukan untuk approval.'
          : lamaR ? (isiBerubah && lama.status !== 'Ditolak' ? 'Isi PR berubah, jadi PR diajukan ulang untuk approval.' : 'Purchase request diajukan ulang untuk approval.') : 'Purchase request diajukan untuk approval.';
      await catat(c, user.nama, lamaR ? (isiBerubah ? 'ubah & ajukan ulang' : 'ajukan ulang') : 'tambah', modul, pr.kode, pesan + (data.overReason ? ' · Alasan: ' + data.overReason : ''));
      await c.query('COMMIT'); return { row: pr, warning: overHarga.map(o => o.teks), pesan };
    }
    // proyek dari tender: satu tender hanya untuk satu proyek; tender ikut ditandai Won + kode proyeknya
    let tenderR = null;
    if (modul === 'project' && !lamaR && data.tenderNo) {
      tenderR = await cariKode(c, 'tender', data.tenderNo, true); if (!tenderR) throw bad(`Tender ${data.tenderNo} tidak ditemukan.`);
      if (tenderR.data.projectCode) throw bad(`Tender ${data.tenderNo} sudah dijadikan proyek ${tenderR.data.projectCode}.`);
      if (tenderR.data.status !== 'Won') throw bad(`Tender ${data.tenderNo} masih berstatus ${tenderR.data.status}. Hanya tender berstatus Won yang bisa dijadikan proyek; ubah statusnya dulu di form tender.`);
    }
    if (modul === 'project' && lamaR) data.tenderNo = lama.tenderNo || '';
    if (modul === 'tender' && lamaR) { data.projectCode = lama.projectCode || ''; if (data.projectCode) data.status = 'Won'; }   // tender yang sudah jadi proyek: status dikunci Won
    let row;
    if (lamaR) {
      if (modul === 'project' && lama.projectCode !== data.projectCode) data.projectCode = lama.projectCode;
      if (modul === 'project' && !String(body.alasan || '').trim()) throw bad('Alasan perubahan proyek wajib diisi.');
      if (modul === 'procurement') { row = await updatePR(data); }
      else row = await ubahData(c, modul, lamaR.id, data);
      pesan = 'Data diperbarui.';
      await catat(c, user.nama, 'ubah', modul, row.kode, body.alasan ? 'Alasan: ' + String(body.alasan).slice(0, 500) : '');
    } else {
      if (modul === 'site' && !data.author) data.author = user.nama;
      row = await tambah(c, modul, data, user.nama, body[def.kode]); pesan = 'Data ditambahkan.';
      await catat(c, user.nama, 'tambah', modul, row.kode, tenderR ? 'dari tender ' + tenderR.kode : '');
      if (tenderR) { await ubahData(c, 'tender', tenderR.id, { ...tenderR.data, projectCode: row.kode }); await catat(c, user.nama, 'jadikan proyek', 'tender', tenderR.kode, row.kode); }
    }
    if (SESUDAH[modul]) pesan = (await SESUDAH[modul](c, row, lamaR, user, set, data)) || pesan;
    await c.query('COMMIT'); return { row, pesan };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// ubah status tender langsung dari daftar
async function statusTender(id, status, user) {
  if (!MODUL.tender.fields.find(f => f[0] === 'status')[4].includes(status)) throw bad('Status tender tidak dikenal.');
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const r = await satu(c, 'tender', id, true);
    if (r.data.projectCode && status !== 'Won') throw bad(`Tender ${r.kode} sudah menjadi proyek ${r.data.projectCode}, statusnya tetap Won.`);
    if (r.data.status !== status) { await ubahData(c, 'tender', r.id, { ...r.data, status }); await catat(c, user.nama, 'ubah status tender', 'tender', r.kode, `${r.data.status || '-'} → ${status}`); }
    await c.query('COMMIT'); return { pesan: `Status ${r.kode} menjadi ${status}.` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
async function hapus(modul, id, user) {
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const r = await satu(c, modul, id, true);
    if (modul === 'project') {
      const anak = (await c.query(`SELECT count(*)::int AS n FROM projects WHERE parent_code = $1`, [r.kode])).rows[0].n;
      if (anak) throw bad(`Proyek ${r.kode} masih menjadi induk ${anak} sub-proyek. Lepaskan sub-proyeknya dulu.`);
      const deps = ['rab_docs', 'rab_items', 'purchase_requests', 'stock_movements', 'site_reports', 'project_costs', 'progress_reports', 'approvals', 'variation_orders', 'termins', 'subcontracts', 'subcontract_opnames', 'petty_cashes', 'project_basts', 'project_schedules', 'worker_attendances', 'equipment_rentals', 'hse_inspections'];
      const sql = deps.map(t => `(SELECT count(*)::int FROM ${t} WHERE project_code = $1)`).join(' + ');
      const n = (await c.query(`SELECT (${sql})::int AS n`, [r.kode])).rows[0].n;
      if (n) throw bad(`Proyek ${r.kode} masih dipakai ${n} dokumen lain. Hapus dokumennya dulu atau ubah status proyek.`);
      await c.query(`UPDATE tenders SET project_code = '', diubah = now() WHERE project_code = $1`, [r.kode]);   // tender bisa dijadikan proyek lagi
    }
    if (modul === 'tender' && r.data.projectCode) throw bad(`Tender ${r.kode} sudah menjadi proyek ${r.data.projectCode}. Hapus proyeknya dulu bila ingin menghapus tender.`);
    if (modul === 'procurement' && r.data.status === 'PO Issued') throw bad(`PR ${r.kode} sudah ditarik menjadi PO ${r.data.poNumber || ''}. Hapus PO-nya dulu di menu Purchase Order.`);
    if (modul === 'procurement') await c.query(`UPDATE approvals SET status = 'Dibatalkan', decided_at = $2, decided_by = $3, decision_note = 'PR dihapus', diubah = now() WHERE reference_id = $1 AND status = 'Menunggu'`, [r.kode, hariIni(), user.nama]);
    if (HAPUS[modul]) await HAPUS[modul](c, r, user);
    await c.query(`DELETE FROM lampiran WHERE modul = $1 AND ref = $2`, [modul, r.kode]);
    await repo.deleteModul(c, modul, r.id); await catat(c, user.nama, 'hapus', modul, r.kode);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

async function putuskan(id, setuju, user, catatan) {
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const a = await satu(c, 'approval', id, true);
    if (a.data.status !== 'Menunggu') throw bad('Pengajuan ini sudah diproses.');
    // hak approval per pengguna (menu Pengguna): pemilik data boleh semua; anggota sesuai jenis & batas nilai yang dicentang
    const h = user.hak; const lvl = N(a.data.level) || 1, perlu = N(a.data.levels) || 1;
    if (h && !h.semua) {
      if (!h.jenis.includes(a.data.docType)) throw bad(`Anda tidak punya hak approval untuk ${a.data.docType}. Minta pemilik data CMS mengaturnya di menu Pengguna.`, 403);
      if (h.batas > 0 && N(a.data.amount) > h.batas) throw bad(`Nilai pengajuan ${rpTeks(a.data.amount)} melebihi batas approval Anda ${rpTeks(h.batas)}.`, 403);
      if ((N(h.tingkat) || 1) < lvl) throw bad(`Pengajuan ini menunggu approval tingkat ${lvl}; hak Anda sampai tingkat ${N(h.tingkat) || 1}.`, 403);
      if (setuju && (a.data.riwayat || []).some(r => r.setuju && r.olehId === user.id)) throw bad('Anda sudah menyetujui tingkat sebelumnya. Tingkat berikutnya harus disetujui pengguna lain.', 403);
    }
    const riwayat = [...(a.data.riwayat || []), { tingkat: lvl, setuju, oleh: user.nama, olehId: user.id ?? null, tanggal: hariIni(), catatan: String(catatan || '').slice(0, 500) }];
    if (setuju && lvl < perlu) {   // bertingkat: lanjut ke tingkat berikutnya, status tetap Menunggu
      await ubahData(c, 'approval', a.id, { ...a.data, level: lvl + 1, riwayat });
      await catat(c, user.nama, `setujui tingkat ${lvl}`, 'approval', a.kode, a.data.referenceId);
      await c.query('COMMIT'); return { status: 'Menunggu', tingkat: lvl + 1, pesan: `Disetujui tingkat ${lvl} dari ${perlu}. Menunggu approval tingkat ${lvl + 1}.` };
    }
    const data = { ...a.data, riwayat, status: setuju ? 'Disetujui' : 'Ditolak', decidedAt: hariIni(), decidedBy: user.nama, decisionNote: String(catatan || '').slice(0, 500) };
    await ubahData(c, 'approval', a.id, data);
    await setelahPutusan(c, data, setuju, user);
    const pr = await cariKode(c, 'procurement', a.data.referenceId, true);
    if (pr && /Menunggu Approval/.test(pr.data.status)) await ubahData(c, 'procurement', pr.id, { ...pr.data, status: setuju ? 'Approved' : 'Ditolak' });
    await catat(c, user.nama, setuju ? 'setujui' : 'tolak', 'approval', a.kode, a.data.referenceId);
    await c.query('COMMIT'); return { status: data.status, pesan: `${a.kode} ${setuju ? 'disetujui' : 'ditolak'}.` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
// efek keputusan approval akhir pada dokumen asalnya (VO, termin, SPK, opname). PR ditangani di putuskan().
const PUTUSAN = {}, SEBELUM = {}, SESUDAH = {}, HAPUS = {};
// ---- struktur proyek: proyek induk (isParent) membawahi sub-proyek (parentCode). Induk dipilih dari proyek CMS yang ditandai induk. ----
SEBELUM.project = async (c, data, lamaR, user, set, body = {}) => {
  const kode = lamaR ? lamaR.kode : null;
  if (lamaR && body.isParent === undefined) data.isParent = !!lamaR.data.isParent;      // pemanggil lama yang tidak mengirim kolom ini: pertahankan
  if (lamaR && body.parentCode === undefined) data.parentCode = lamaR.data.parentCode || '';
  data.isParent = !!data.isParent; data.parentCode = String(data.parentCode || '').trim();
  if (data.parentCode) {
    if (kode && data.parentCode === kode) throw bad('Proyek tidak bisa menjadi induk dirinya sendiri.');
    const p = (await c.query(`SELECT kode, is_parent, parent_code FROM projects WHERE kode = $1`, [data.parentCode])).rows[0];
    if (!p) throw bad(`Proyek induk ${data.parentCode} tidak ditemukan.`);
    if (!p.is_parent) throw bad(`${data.parentCode} belum ditandai sebagai proyek induk. Buka proyek itu lalu nyalakan "Proyek induk".`);
    if (kode) for (let k = p.parent_code, n = 0; k && n < 50; n++) {   // cegah lingkaran: induk tidak boleh berada di bawah proyek ini
      if (k === kode) throw bad(`${data.parentCode} adalah sub-proyek dari ${kode}, jadi tidak bisa dijadikan induknya.`);
      k = (await c.query(`SELECT parent_code FROM projects WHERE kode = $1`, [k])).rows[0]?.parent_code || '';
    }
  }
  if (kode && !data.isParent) {
    const n = (await c.query(`SELECT count(*)::int AS n FROM projects WHERE parent_code = $1`, [kode])).rows[0].n;
    if (n) throw bad(`${kode} masih menjadi induk ${n} sub-proyek. Pindahkan atau lepaskan sub-proyeknya dulu sebelum mematikan "Proyek induk".`);
  }
};
// semua sub-proyek (bertingkat) di bawah satu induk
async function turunanProyek(c, kode) {
  const r = await c.query(`WITH RECURSIVE t AS (SELECT kode, parent_code, 1 AS lv FROM projects WHERE parent_code = $1
    UNION ALL SELECT p.kode, p.parent_code, t.lv + 1 FROM projects p JOIN t ON p.parent_code = t.kode WHERE t.lv < 20) SELECT kode, parent_code, lv FROM t`, [kode]);
  return r.rows;
}
// rekap proyek induk: anggaran, RAB, PO, actual dan sisa semua sub-proyek
async function rekapInduk(kode) {
  const c = await db.connect();
  try {
    const induk = await cariKode(c, 'project', kode); if (!induk) throw bad('Proyek tidak ditemukan.', 404);
    if (!induk.data.isParent) throw bad(`${kode} bukan proyek induk.`);
    const anak = await turunanProyek(c, kode);
    const all = await ambilModul(c, ['project', 'rab', 'procurement', 'cost', 'progress']), set = await pengaturan(c);
    all.pengaturanZ = (await c.query(`SELECT v FROM pengaturan WHERE k = 'gl_sinkron'`)).rows[0]?.v || {};
    const baris = [];
    for (const a of [{ kode, parent_code: induk.data.parentCode || '', lv: 0 }, ...anak]) {
      const p = all.project.find(x => x.projectCode === a.kode); if (!p) continue;
      const adaRab = all.rab.some(r => r.projectCode === a.kode);
      if (a.lv === 0 && !adaRab) continue;   // induk tanpa RAB sendiri tidak perlu jadi baris
      const k = hitungCosting(all, a.kode, set);
      baris.push({ kode: a.kode, nama: p.projectName, induk: a.parent_code, tingkat: a.lv, isParent: !!p.isParent, status: p.status || '', kontrak: N(p.contractValue), budget: k.ringkas.budget, rab: k.ringkas.rab,
        committed: k.ringkas.committed, actual: k.ringkas.actual, sisa: k.ringkas.sisa, akhir: k.ringkas.akhir, laba: k.ringkas.laba, progres: k.ringkas.progres, rabDok: new Set(all.rab.filter(r => r.projectCode === a.kode).map(r => r.rabDoc)).size });
    }
    const jum = (f, arr = baris) => arr.reduce((s, x) => s + N(x[f]), 0);
    // nilai kontrak & estimasi biaya: pakai angka proyek induk bila diisi (anggaran keseluruhan), selain itu jumlah sub-proyek — tidak dijumlah dobel
    const sub = baris.filter(x => x.tingkat > 0), langsung = sub.filter(x => x.induk === kode);
    const subKontrak = jum('kontrak', langsung), subBudget = jum('budget', langsung);
    const kontrak = N(induk.data.contractValue) || subKontrak, budget = N(induk.data.budget) || subBudget;
    const total = { kontrak, budget, subKontrak, subBudget, rab: jum('rab'), committed: jum('committed'), actual: jum('actual') };
    total.sisa = budget - total.committed - total.actual; total.pctPakai = budget ? (total.committed + total.actual) / budget * 100 : 0;
    total.lebihAnggaran = N(induk.data.budget) > 0 && subBudget > N(induk.data.budget) + 0.5 ? subBudget - N(induk.data.budget) : 0;
    return { induk: { kode, nama: induk.data.projectName, pelanggan: induk.data.customer || '', kontrak: N(induk.data.contractValue), budget: N(induk.data.budget) }, subProyek: anak.length, baris, total };
  } finally { c.release(); }
}
async function setelahPutusan(c, a, setuju, user) { for (const f of Object.values(PUTUSAN)) await f(c, a, setuju, user); }

// baris PO: dari form PO (barang/jasa, qty, satuan, harga, diskon boleh diubah, baris boleh ditambah/dihapus), tiap baris wajib ada di RAB proyek.
// Bila form hanya mengirim harga & diskon (format lama), baris PR dipakai dengan harga/diskon itu.
async function susunItemsPO(c, prData, po) {
  const arr = Array.isArray(po.items) ? po.items : [];
  if (!arr.some(i => i && String(i.material || '').trim())) return itemsPR(prData).map((it, n) => { const u = arr[n] || {}; const harga = u.unitPrice != null && u.unitPrice !== '' ? Number(u.unitPrice) : N(it.unitPrice), disk = u.discount != null && u.discount !== '' ? Number(u.discount) : N(it.discount);
    if (!(harga >= 0)) throw bad(`Baris ${n + 1}: harga tidak boleh negatif.`); if (!(disk >= 0 && disk <= 100)) throw bad(`Baris ${n + 1}: diskon 0–100%.`); return { ...it, unitPrice: harga, discount: disk }; });
  const items = bersihkanItems(arr);
  for (const it of items) {
    const rab = await rabUntuk(c, prData.projectCode, it, prData.rabDoc, false);
    if (!rab) throw bad(`"${it.material}" (${it.type || 'Barang'}) tidak ada di ${prData.rabDoc ? 'RAB ' + prData.rabDoc : 'RAB proyek ' + prData.projectCode}. Baris PO harus berasal dari RAB.`);
    if (!it.unit) it.unit = rab.data.unit; if (!it.itemCode && rab.data.itemCode) it.itemCode = rab.data.itemCode; if (!it.zahirProductId && rab.data.zahirProductId) it.zahirProductId = rab.data.zahirProductId;
    if (it.type === 'Jasa') { it.accountCode = rab.data.accountCode || it.accountCode; it.zahirAccountId = rab.data.zahirAccountId || it.zahirAccountId; }
  }
  return items;
}
const sidikBaris = items => JSON.stringify(items.map(i => [i.type === 'Jasa' ? 'Jasa' : 'Barang', i.material, N(i.requestQty)]).sort());
// PO: pelanggaran hanya dihitung untuk baris yang qty/nilainya naik dibanding dokumen sebelumnya (mengurangi tidak pernah diblokir)
function naikSaja(over, items, lama) {
  const kunci = i => (i.type === 'Jasa' ? 'Jasa|' : 'Barang|') + i.material; const jml = (arr, f) => arr.reduce((m, i) => (m[kunci(i)] = (m[kunci(i)] || 0) + f(i), m), {});
  const qBaru = jml(items, i => N(i.requestQty)), qLama = jml(lama, i => N(i.requestQty)), vBaru = jml(items, nilaiBaris), vLama = jml(lama, nilaiBaris);
  const pMax = arr => arr.reduce((m, i) => { const k = kunci(i); m[k] = Math.max(m[k] || 0, N(i.unitPrice)); return m; }, {});
  const pBaru = pMax(items), pLama = pMax(lama);
  const tBaru = items.reduce((t, i) => t + nilaiBaris(i), 0), tLama = lama.reduce((t, i) => t + nilaiBaris(i), 0);
  return over.filter(o => o.jenis === 'proyek' ? tBaru > tLama + 0.5 : Object.keys(qBaru).some(k => k.endsWith('|' + o.material) && (qBaru[k] > (qLama[k] || 0) + 1e-9 || vBaru[k] > (vLama[k] || 0) + 0.5 || (o.jenis === 'harga' && pBaru[k] > (pLama[k] || 0) + 0.5))));
}
const committed = async (c, prData, items, tanda) => { for (const it of items) { const rab = await rabUntuk(c, prData.projectCode, it, prData.rabDoc); if (rab) await ubahData(c, 'rab', rab.id, { ...rab.data, committedQty: Math.max(0, N(rab.data.committedQty) + tanda * N(it.requestQty)) }); } };
// PO terbit: committed qty RAB bertambah per baris PO. Baris PR asli tetap di purchase_request_items (dipulihkan bila PO dihapus).
// kirim() = fungsi yang mengirim ke Zahir (null → PO lokal saja).
// "Diminta oleh" = kontak karyawan Zahir; dikirim ke PO Zahir sebagai employees[{contact}]
const peminta = (po, lama) => po.requester == null ? { requester: lama.requester || '', zahirRequesterId: lama.zahirRequesterId || '' } : { requester: String(po.requester).trim().slice(0, 200), zahirRequesterId: String(po.requester).trim() ? String(po.zahirRequesterId || '').slice(0, 80) : '' };
async function terbitkanPO(id, user, kirim, po = {}) {
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const pr = await satu(c, 'procurement', id, true);
    if (pr.data.status !== 'Approved') throw bad('PO hanya bisa diterbitkan untuk PR yang sudah disetujui.');
    const items = await susunItemsPO(c, pr.data, po);
    const tglPO = /^\d{4}-\d{2}-\d{2}$/.test(po.poDate || '') ? po.poDate : hariIni();
    const dataPO = { ...pr.data, items, prItems: pr.data.prItems || itemsPR(pr.data), poDate: tglPO, vendor: String(po.vendor || pr.data.vendor).trim().slice(0, 300), warehouse: String(po.warehouse ?? pr.data.warehouse ?? '').trim().slice(0, 120), poNotes: String(po.notes || '').slice(0, 2000), overReason: String(po.overReason || pr.data.overReason || '').trim().slice(0, 500),
      zahirVendorId: po.zahirVendorId != null ? String(po.zahirVendorId) : pr.data.zahirVendorId, zahirWarehouseId: po.zahirWarehouseId != null ? String(po.zahirWarehouseId) : pr.data.zahirWarehouseId, ...peminta(po, pr.data) };
    if (!dataPO.vendor) throw bad('Pemasok wajib diisi.');
    const ketik = String(po.poNumber || '').trim().slice(0, 60); const nomor = !ketik || ketik === String(po.nomorSaran || '') ? await nomorBerikut(c, 'po', po.poDate) : ketik;
    if ((await c.query(`SELECT 1 FROM purchase_orders WHERE pr_id <> $1 AND (po_number = $2 OR zahir_po_number = $2)`, [pr.id, nomor])).rowCount) throw bad(`Nomor PO ${nomor} sudah dipakai. Isi nomor lain.`, 409);
    // kunci budget: cek ulang bila baris/qty/harga PO berbeda dari PR yang disetujui, atau nilainya naik
    let lebihTeks = '';
    const cekOverPO = await cekBudget(c, { projectCode: pr.data.projectCode, rabDoc: pr.data.rabDoc, items, kecuali: pr.id });
    if (cekOverPO.length) {
      const overPO = sidikBaris(items) !== sidikBaris(itemsPR(pr.data)) || totalPR(dataPO) > totalPR(pr.data) + 0.5
        ? naikSaja(cekOverPO, items, itemsPR(pr.data))
        : cekOverPO.filter(o => o.jenis === 'harga');
      if (overPO.length) lebihTeks = tanganiLebihPO(overPO, await pengaturan(c), dataPO);
    }
    let z = null;
    if (kirim) { z = await kirim(dataPO, pr.kode, nomor); }   // gagal → lempar error, PR tetap Approved (tidak ada yang berubah)
    await committed(c, pr.data, items, +1);
    const data = { ...dataPO, status: 'PO Issued', poNumber: z?.number || nomor, zahirPoNumber: z?.number || '', zahirPoId: z?.id || '', poBy: user.nama };
    const biaya = await tambah(c, 'cost', { projectCode: pr.data.projectCode, costCode: 'MAT', description: `Komitmen PO ${data.poNumber} — ${items.map(i => i.material).join(', ').slice(0, 200)}`, costType: 'Commitment', amount: Math.round(totalPR(data) * 100) / 100, date: tglPO, status: 'Posted', source: z ? 'PO Zahir' : 'CMS' }, user.nama);
    await repo.upsertPO(c, pr.id, { ...data, poCostKode: biaya.kode, zahirPoEp: z?.ep || '' }, items, true);
    await catat(c, user.nama, z ? 'kirim PO ke Zahir' : 'terbitkan PO', 'procurement', pr.kode, (z ? `Zahir: ${z.number || z.id || ''}` : 'PO lokal ' + data.poNumber) + (lebihTeks ? ' · PERINGATAN RAB: ' + lebihTeks : '') + (dataPO.overReason ? ' · Alasan: ' + dataPO.overReason : ''));
    await c.query('COMMIT'); return { poNumber: data.poNumber, zahir: z, warning: lebihTeks || '' };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// ubah PO yang sudah terbit: pemasok, gudang, tanggal, nomor, keterangan, baris, qty, harga & diskon. kirim() = PUT ke Zahir bila PO ada di Zahir.
async function ubahPO(id, user, kirim, po = {}, alasan = '') {
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const pr = await satu(c, 'procurement', id, true);
    if (pr.data.status !== 'PO Issued') throw bad('PO belum diterbitkan.');
    const items = await susunItemsPO(c, pr.data, po);
    { const ter = await diterima(c, pr.id); const baru = jumlahPer(items); for (const [k, q] of Object.entries(ter)) if ((baru[k] || 0) + 1e-9 < q) throw bad(`${k.split('|')[1]}: qty PO tidak boleh lebih kecil dari yang sudah diterima (${q}).`); }
    const nomor = String(po.poNumber || '').trim().slice(0, 60) || pr.data.poNumber;
    if ((await c.query(`SELECT 1 FROM purchase_orders WHERE pr_id <> $1 AND (po_number = $2 OR zahir_po_number = $2)`, [pr.id, nomor])).rowCount) throw bad(`Nomor PO ${nomor} sudah dipakai. Isi nomor lain.`, 409);
    const data = { ...pr.data, items, poNumber: nomor, poDate: /^\d{4}-\d{2}-\d{2}$/.test(po.poDate || '') ? po.poDate : pr.data.poDate, vendor: String(po.vendor || pr.data.vendor).trim().slice(0, 300), warehouse: String(po.warehouse ?? pr.data.warehouse ?? '').trim().slice(0, 120), poNotes: String(po.notes ?? pr.data.poNotes ?? '').slice(0, 2000),
      overReason: String(po.overReason ?? pr.data.poOverReason ?? '').trim().slice(0, 500),
      zahirVendorId: po.zahirVendorId != null ? String(po.zahirVendorId) : pr.data.zahirVendorId, zahirWarehouseId: po.zahirWarehouseId != null ? String(po.zahirWarehouseId) : pr.data.zahirWarehouseId, ...peminta(po, pr.data) };
    if (!data.vendor) throw bad('Pemasok wajib diisi.');
    // committed baris lama dilepas dulu, baris baru dicek terhadap sisa RAB, lalu dipasang lagi
    await committed(c, pr.data, itemsPR(pr.data), -1);
    let lebihTeks = '';
    const cekOverPO = await cekBudget(c, { projectCode: pr.data.projectCode, rabDoc: pr.data.rabDoc, items, kecuali: pr.id });
    if (cekOverPO.length) {
      const overPO = sidikBaris(items) !== sidikBaris(itemsPR(pr.data)) || totalPR(data) > totalPR(pr.data) + 0.5
        ? naikSaja(cekOverPO, items, itemsPR(pr.data))
        : cekOverPO.filter(o => o.jenis === 'harga');
      if (overPO.length) lebihTeks = tanganiLebihPO(overPO, await pengaturan(c), data);
    }
    await committed(c, pr.data, items, +1);
    if (kirim) { const z = await kirim(data, pr.kode, nomor); if (z?.number) { data.zahirPoNumber = z.number; data.poNumber = z.number; } }
    await repo.upsertPO(c, pr.id, data, items, false);
    if (data.poCostKode) { const cr = await cariKode(c, 'cost', data.poCostKode, true); if (cr) await ubahData(c, 'cost', cr.id, { ...cr.data, amount: Math.round(totalPR(data) * 100) / 100, date: data.poDate, description: `Komitmen PO ${data.poNumber} — ${items.map(i => i.material).join(', ').slice(0, 200)}` }); }
    await catat(c, user.nama, kirim ? 'perbarui PO di Zahir' : 'ubah PO', 'procurement', pr.kode, `${data.poNumber} · alasan: ${alasan}` + (lebihTeks ? ' · PERINGATAN RAB: ' + lebihTeks : '') + (data.overReason ? ' · Alasan harga > RAB: ' + data.overReason : ''));
    await c.query('COMMIT'); return { poNumber: data.poNumber, warning: lebihTeks || '', pesan: `PO ${data.poNumber} diperbarui${kirim ? ' di CMS dan Zahir' : ''}.` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// hapus PO: committed qty RAB dikembalikan, biaya komitmen dihapus, PR kembali "Approved" (PO bisa diterbitkan ulang).
// hapusZahir() = fungsi yang menghapus PO di Zahir lebih dulu (null bila PO lokal). Bila Zahir menolak, data CMS tidak berubah.
async function hapusPO(id, user, hapusZahir, alasan = '', zahirDilewati = false) {
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const pr = await satu(c, 'procurement', id, true);
    if (pr.data.status !== 'PO Issued') throw bad('Dokumen ini belum punya PO.');
    const gr = (await c.query(`SELECT kode FROM goods_receipts WHERE pr_id = $1 ORDER BY id`, [pr.id])).rows;
    if (gr.length) throw bad(`PO ${pr.data.poNumber} sudah punya penerimaan barang (${gr.map(x => x.kode).join(', ')}). Batalkan penerimaannya dulu.`);
    if (hapusZahir) await hapusZahir(pr.data);
    for (const it of itemsPR(pr.data)) {
      const rab = await rabUntuk(c, pr.data.projectCode, it, pr.data.rabDoc);
      if (rab) await ubahData(c, 'rab', rab.id, { ...rab.data, committedQty: Math.max(0, N(rab.data.committedQty) - N(it.requestQty)) });
    }
    if (pr.data.poCostKode) await c.query(`DELETE FROM project_costs WHERE kode = $1`, [pr.data.poCostKode]);
    else await c.query(`DELETE FROM project_costs WHERE cost_type = 'Commitment' AND project_code = $1 AND description LIKE $2`, [pr.data.projectCode, `Komitmen PO ${pr.data.poNumber} %`]);
    const no = pr.data.poNumber;
    await repo.removePO(c, pr.id);
    await catat(c, user.nama, hapusZahir ? 'hapus PO di Zahir' : 'hapus PO', 'procurement', pr.kode, `${no} · alasan: ${alasan}${zahirDilewati ? ' · hanya di CMS (PO di Zahir tidak disentuh)' : ''}`);
    await c.query('COMMIT'); return { poNumber: no, pesan: `PO ${no} dihapus${hapusZahir ? ' dari CMS dan Zahir' : zahirDilewati ? ' dari CMS (Zahir tidak diubah)' : ''}. ${pr.kode} kembali berstatus Approved.` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// penerimaan (IN) / pemakaian proyek (OUT)
async function gerakStok(b, user) {
  const qty = N(b.qty), type = b.type === 'OUT' ? 'OUT' : 'IN', tgl = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : hariIni();
  if (!(qty > 0)) throw bad('Qty harus lebih dari 0.');
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const set = await pengaturan(c);
    const rab = await satu(c, 'rab', b.rabId, true); const r = rab.data; let pesan = '';
    const gudang = String(b.warehouse || '').trim().slice(0, 120); if (!gudang) throw bad('Gudang wajib diisi.');
    const gz = (await c.query(`SELECT nama FROM master_warehouses`)).rows.map(x => x.nama);   // gudang mengikuti Zahir
    if (gz.length && !gz.includes(gudang)) throw bad(`Gudang "${gudang}" tidak ada di Zahir. Pilih salah satu gudang Zahir: ${gz.slice(0, 8).join(', ')}${gz.length > 8 ? ', …' : ''}.`);
    const ir = (await c.query(`SELECT * FROM inventory_items WHERE material = $1 AND warehouse = $2 FOR UPDATE`, [r.material, gudang])).rows[0];
    const itemR = ir ? repo.toLegacyRow('inventory', repo.rowToDoc('inventory', ir)) : null;
    if (type === 'OUT') {
      if (!itemR || N(itemR.data.stock) < qty) throw bad(`Stok ${r.material} di ${gudang} tidak cukup (tersedia ${itemR ? N(itemR.data.stock) : 0} ${r.unit}).`);
      const m = metrik(r, await ambil(c, 'procurement'));
      // barang yang sudah diterima dari PO untuk proyek ini (reserved) sudah dihitung di budget: pemakaiannya memindahkan reserved → actual
      const dariReserved = Math.min(qty, N(r.reservedQty)), lebih = qty - dariReserved - Math.max(0, m.available);
      if (lebih > 1e-9 && set.strictBudget) throw bad('Pemakaian diblokir: melebihi sisa budget material.');
      await ubahData(c, 'inventory', itemR.id, { ...itemR.data, stock: N(itemR.data.stock) - qty });
      await ubahData(c, 'rab', rab.id, { ...r, actualQty: N(r.actualQty) + qty, reservedQty: N(r.reservedQty) - dariReserved });
      if (lebih > 1e-9) {
        await tambah(c, 'approval', { docType: 'Material Budget Override', referenceId: b.reference || 'Pemakaian ' + tgl, projectCode: r.projectCode, requester: user.nama, amount: lebih * N(r.unitPrice), reason: 'Pemakaian material melampaui sisa budget.', createdAt: hariIni(), status: 'Menunggu' }, user.nama);
        pesan = 'Pemakaian melebihi budget: approval khusus dibuat.';
      }
    } else if (itemR) await ubahData(c, 'inventory', itemR.id, { ...itemR.data, stock: N(itemR.data.stock) + qty });
    else await tambah(c, 'inventory', { material: r.material, warehouse: gudang, stock: qty, unit: r.unit, minStock: 0 }, user.nama, r.itemCode || '');
    const mv = await tambah(c, 'movement', { type: type === 'IN' ? 'Penerimaan' : 'Pemakaian Proyek', projectCode: r.projectCode, material: r.material, warehouse: gudang, qty, unit: r.unit, date: tgl, reference: String(b.reference || '').slice(0, 120), notes: String(b.notes || '').slice(0, 500) }, user.nama);
    if (type === 'OUT') await tambah(c, 'cost', { projectCode: r.projectCode, costCode: 'MAT', description: 'Pemakaian ' + r.material, costType: 'Actual', amount: qty * N(r.unitPrice), date: tgl, status: 'Posted', source: 'CMS', rabLine: String(rab.id) }, user.nama);
    await catat(c, user.nama, type === 'IN' ? 'penerimaan material' : 'pemakaian material', 'inventory', mv.kode, `${r.material} ${qty} ${r.unit}`);
    await c.query('COMMIT'); return { pesan: pesan || (type === 'IN' ? 'Penerimaan material dicatat.' : 'Pemakaian material dicatat.') };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// ---------- penerimaan barang / BAPP jasa dari PO (GRN) ----------
const kunciBaris = i => `${i.type === 'Jasa' ? 'Jasa' : 'Barang'}|${i.material}`;
const jumlahPer = items => items.reduce((m, i) => (m[kunciBaris(i)] = (m[kunciBaris(i)] || 0) + N(i.requestQty ?? i.qty), m), {});
async function diterima(c, prId) { return jumlahPer((await c.query(`SELECT i.type, i.material, i.qty FROM goods_receipt_items i JOIN goods_receipts g ON g.id = i.gr_id WHERE g.pr_id = $1`, [prId])).rows.map(x => ({ type: x.type, material: x.material, qty: N(x.qty) }))); }
// ringkasan PO: baris dipesan / diterima / sisa + daftar penerimaan
async function infoTerima(prId) {
  const c = await db.connect();
  try {
    const pr = await satu(c, 'procurement', prId); if (pr.data.status !== 'PO Issued') throw bad('PR ini belum menjadi PO.');
    const ter = await diterima(c, pr.id); const pakai = {};
    const baris = itemsPR(pr.data).map(i => { const k = kunciBaris(i); const sudah = Math.min(N(i.requestQty), Math.max(0, (ter[k] || 0) - (pakai[k] || 0))); pakai[k] = (pakai[k] || 0) + sudah; return { type: i.type === 'Jasa' ? 'Jasa' : 'Barang', itemCode: i.itemCode || '', material: i.material, unit: i.unit || '', unitPrice: N(i.unitPrice), discount: N(i.discount), dipesan: N(i.requestQty), diterima: sudah, sisa: N(i.requestQty) - sudah }; });
    const gr = (await c.query(`SELECT g.*, coalesce(json_agg(json_build_object('type', i.type, 'material', i.material, 'qty', i.qty, 'unit', i.unit) ORDER BY i.line_no) FILTER (WHERE i.id IS NOT NULL), '[]') AS items FROM goods_receipts g LEFT JOIN goods_receipt_items i ON i.gr_id = g.id WHERE g.pr_id = $1 GROUP BY g.id ORDER BY g.id`, [pr.id])).rows
      .map(g => ({ id: String(g.id), kode: g.kode, date: g.date || '', warehouse: g.warehouse, deliveryNo: g.delivery_no, notes: g.notes, oleh: g.oleh, items: g.items.map(x => ({ ...x, qty: N(x.qty) })) }));
    return { prId: pr.id, kode: pr.kode, poNumber: pr.data.poNumber, projectCode: pr.data.projectCode, vendor: pr.data.vendor, warehouse: pr.data.warehouse || '', baris, penerimaan: gr, selesai: baris.every(b => b.sisa <= 1e-9) };
  } finally { c.release(); }
}
async function terimaBarang(prId, b, user) {
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const pr = await satu(c, 'procurement', prId, true);
    if (pr.data.status !== 'PO Issued') throw bad('Penerimaan hanya untuk PR yang sudah menjadi PO.');
    const tgl = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : hariIni();
    const po = itemsPR(pr.data); const ter = await diterima(c, pr.id); const pesan = jumlahPer(po);
    const minta = (Array.isArray(b.items) ? b.items : []).map(i => ({ type: i.type === 'Jasa' ? 'Jasa' : 'Barang', material: String(i.material || ''), qty: Number(i.qty) })).filter(i => i.material && i.qty);
    if (!minta.length) throw bad('Isi qty diterima minimal satu baris.');
    const gudang = String(b.warehouse || pr.data.warehouse || '').trim().slice(0, 120);
    if (minta.some(i => i.type === 'Barang')) {
      if (!gudang) throw bad('Gudang penerimaan wajib diisi.');
      const gz = (await c.query(`SELECT nama FROM master_warehouses`)).rows.map(x => x.nama); if (gz.length && !gz.includes(gudang)) throw bad(`Gudang "${gudang}" tidak ada di Zahir.`);
    }
    const kode = await nomorGR(c);
    const g = (await c.query(`INSERT INTO goods_receipts (kode, pr_id, po_number, project_code, date, warehouse, delivery_no, notes, oleh) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [kode, pr.id, pr.data.poNumber || '', pr.data.projectCode, tgl, gudang, String(b.deliveryNo || '').slice(0, 120), String(b.notes || '').slice(0, 1000), user.nama])).rows[0];
    let no = 0;
    for (const i of minta) {
      const k = kunciBaris(i); if (!(i.qty > 0)) throw bad(`${i.material}: qty diterima harus lebih dari 0.`);
      const sisa = (pesan[k] || 0) - (ter[k] || 0); if (!(pesan[k] > 0)) throw bad(`${i.material} tidak ada di PO ${pr.data.poNumber}.`);
      if (i.qty > sisa + 1e-9) throw bad(`${i.material}: diterima ${i.qty} melebihi sisa PO ${Math.max(0, sisa)}.`);
      ter[k] = (ter[k] || 0) + i.qty;
      const baris = po.find(x => kunciBaris(x) === k); const harga = nilaiBaris({ ...baris, requestQty: 1 });
      const rab = await rabUntuk(c, pr.data.projectCode, i, pr.data.rabDoc); let biayaKode = '';
      if (i.type === 'Jasa') {   // BAPP jasa: committed → actual + biaya actual
        if (rab) await ubahData(c, 'rab', rab.id, { ...rab.data, committedQty: Math.max(0, N(rab.data.committedQty) - i.qty), actualQty: N(rab.data.actualQty) + i.qty });
        biayaKode = (await tambah(c, 'cost', { projectCode: pr.data.projectCode, costCode: baris.accountCode || 'JASA', accountCode: baris.accountCode || '', description: `${kode} · ${i.material} (PO ${pr.data.poNumber})`, costType: 'Actual', amount: Math.round(i.qty * harga * 100) / 100, date: tgl, status: 'Posted', source: 'Penerimaan PO', ...(rab ? { rabLine: String(rab.id) } : {}) }, user.nama)).kode;
      } else {   // barang: masuk stok gudang, committed → reserved (untuk proyek ini)
        if (rab) await ubahData(c, 'rab', rab.id, { ...rab.data, committedQty: Math.max(0, N(rab.data.committedQty) - i.qty), reservedQty: N(rab.data.reservedQty) + i.qty });
        const ir = (await c.query(`SELECT * FROM inventory_items WHERE material = $1 AND warehouse = $2 FOR UPDATE`, [i.material, gudang])).rows[0];
        if (ir) await c.query(`UPDATE inventory_items SET stock = stock + $2, diubah = now() WHERE id = $1`, [ir.id, i.qty]);
        else await tambah(c, 'inventory', { material: i.material, itemCode: baris.itemCode || '', warehouse: gudang, stock: i.qty, unit: baris.unit || '', minStock: 0, zahirProductId: baris.zahirProductId || '' }, user.nama, '');
        await tambah(c, 'movement', { type: 'Penerimaan PO', projectCode: pr.data.projectCode, material: i.material, warehouse: gudang, qty: i.qty, unit: baris.unit || '', date: tgl, reference: `${kode} / ${pr.data.poNumber}${b.deliveryNo ? ' / SJ ' + b.deliveryNo : ''}`.slice(0, 120), notes: String(b.notes || '').slice(0, 500) }, user.nama);
      }
      await c.query(`INSERT INTO goods_receipt_items (gr_id, line_no, type, item_code, material, qty, unit, unit_price, cost_kode) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [g.id, ++no, i.type, baris.itemCode || '', i.material, i.qty, baris.unit || '', harga, biayaKode]);
    }
    await catat(c, user.nama, 'penerimaan barang', 'procurement', pr.kode, `${kode} · PO ${pr.data.poNumber} · ${minta.map(i => `${i.material} ${i.qty}`).join(', ')}`);
    await c.query('COMMIT'); return { kode, pesan: `Penerimaan ${kode} dicatat.` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
// batalkan penerimaan: dibalik semua (stok berkurang, reserved/actual kembali ke committed, biaya jasa dihapus)
async function batalTerima(grId, user) {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const g = (await c.query(`SELECT * FROM goods_receipts WHERE id = $1 FOR UPDATE`, [Number(grId) || 0])).rows[0]; if (!g) throw bad('Penerimaan tidak ditemukan.', 404);
    const pr = await satu(c, 'procurement', g.pr_id, true);
    for (const i of (await c.query(`SELECT * FROM goods_receipt_items WHERE gr_id = $1`, [g.id])).rows) {
      const q = N(i.qty); const rab = await rabUntuk(c, g.project_code, { type: i.type, material: i.material }, pr.data.rabDoc);
      if (i.type === 'Jasa') {
        if (rab) await ubahData(c, 'rab', rab.id, { ...rab.data, committedQty: N(rab.data.committedQty) + q, actualQty: Math.max(0, N(rab.data.actualQty) - q) });
        if (i.cost_kode) await c.query(`DELETE FROM project_costs WHERE kode = $1`, [i.cost_kode]);
      } else {
        const ir = (await c.query(`SELECT * FROM inventory_items WHERE material = $1 AND warehouse = $2 FOR UPDATE`, [i.material, g.warehouse])).rows[0];
        if (!ir || N(ir.stock) + 1e-9 < q) throw bad(`Stok ${i.material} di ${g.warehouse} tinggal ${ir ? N(ir.stock) : 0}, sudah terpakai. Penerimaan tidak bisa dibatalkan.`);
        if (rab && N(rab.data.reservedQty) + 1e-9 < q) throw bad(`${i.material} dari penerimaan ini sudah dipakai proyek. Penerimaan tidak bisa dibatalkan.`);
        await c.query(`UPDATE inventory_items SET stock = stock - $2, diubah = now() WHERE id = $1`, [ir.id, q]);
        if (rab) await ubahData(c, 'rab', rab.id, { ...rab.data, committedQty: N(rab.data.committedQty) + q, reservedQty: N(rab.data.reservedQty) - q });
        await tambah(c, 'movement', { type: 'Batal Penerimaan PO', projectCode: g.project_code, material: i.material, warehouse: g.warehouse, qty: -q, unit: i.unit, date: hariIni(), reference: `${g.kode} dibatalkan`, notes: '' }, user.nama);
      }
    }
    await c.query(`DELETE FROM goods_receipts WHERE id = $1`, [g.id]);
    await catat(c, user.nama, 'batalkan penerimaan', 'procurement', pr.kode, g.kode);
    await c.query('COMMIT'); return { pesan: `Penerimaan ${g.kode} dibatalkan.` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
async function nomorGR(c) { const r = (await c.query(`SELECT kode FROM goods_receipts WHERE kode ~ '^GR-[0-9]+$'`)).rows; return 'GR-' + String(r.reduce((m, x) => Math.max(m, Number(x.kode.slice(3)) || 0), 0) + 1).padStart(4, '0'); }

async function dasbor(filterProyek = '') {
  const c = await db.connect();
  try {
    // tabel besar (biaya, approval, stok, tender, progress) diringkas di SQL; hanya proyek, RAB, dan PR yang dimuat utuh (perlu untuk metrik budget)
    const all = await ambilModul(c, ['project', 'rab', 'procurement'], filterProyek), set = await pengaturan(c);
    const fp = filterProyek ? [filterProyek] : [], wp = col => filterProyek ? `WHERE ${col} = $1` : '';
    const [biayaQ, aprQ, invQ, tndQ, prgQ] = await Promise.all([
      c.query(`SELECT project_code, cost_type, sum(amount)::float8 AS n FROM project_costs WHERE status <> 'Cancelled'${filterProyek ? ' AND project_code = $1' : ''} GROUP BY 1, 2`, fp),
      c.query(`SELECT * FROM approvals WHERE status = 'Menunggu'${filterProyek ? ' AND project_code = $1' : ''} ORDER BY dibuat DESC`, fp),
      c.query(`SELECT * FROM inventory_items WHERE stock < min_stock AND NOT zahir_nonaktif ORDER BY material`),
      c.query(`SELECT count(*) FILTER (WHERE status IN ('Draft','Evaluasi','Disetujui Ikut Tender','Submitted'))::int AS aktif, coalesce(sum(estimated_value) FILTER (WHERE status IN ('Evaluasi','Disetujui Ikut Tender','Submitted')), 0)::float8 AS nilai FROM tenders`),
      c.query(`SELECT project_code, max(actual_pct)::float8 AS pct FROM progress_reports ${wp('project_code')} GROUP BY 1`, fp)]);
    all.approval = aprQ.rows.map(r => repo.rowToDoc('approval', r)); all.inventory = invQ.rows.map(r => repo.rowToDoc('inventory', r));
    all.progress = prgQ.rows.map(r => ({ projectCode: r.project_code, actualPct: r.pct }));
    all.cost = biayaQ.rows.map(r => ({ projectCode: r.project_code, costType: r.cost_type, amount: r.n, status: 'Posted' }));
    all.tender = []; const tnd = tndQ.rows[0];
    const rab = hitung('rab', all.rab, all, set);
    const budget = rab.reduce((s, r) => s + r.budgetAmount, 0);
    const used = all.rab.reduce((s, r) => { const m = metrik(r, all.procurement); return s + (m.actual + m.committed + m.reserved) * N(r.unitPrice); }, 0);
    const alerts = [];
    for (const r of rab) if (r.status !== 'Aman') alerts.push({ level: r.status === 'Exceeded' ? 'bad' : 'warn', title: r.status === 'Exceeded' ? 'Material budget terlampaui' : r.status === 'Critical' ? 'Material budget kritis' : 'Material budget mendekati batas', text: `${r.material} · ${r.projectCode}: terpakai/teralokasi ${Math.round(r.utilized)}% dari ${r.budgetQty} ${r.unit}. Sisa ${r.availableQty} ${r.unit}.`, route: 'rab' });
    // nilai budget proyek: total RAB / komitmen PR+PO dibanding estimasi biaya
    for (const p of all.project) { const r = ringkasBudget(all, p.projectCode); if (!(r.budget > 0)) continue; const pct = r.komitmen / r.budget * 100;
      if (r.rab > r.budget + 0.5) alerts.unshift({ level: 'bad', title: 'RAB melebihi estimasi biaya', text: `${p.projectCode}: total RAB ${rpS(r.rab)} > estimasi biaya ${rpS(r.budget)}.`, route: 'rab' });
      if (r.komitmen > r.budget + 0.5) alerts.unshift({ level: 'bad', title: 'PR/PO melebihi estimasi biaya', text: `${p.projectCode}: PR + PO ${rpS(r.komitmen)} > estimasi biaya ${rpS(r.budget)}.`, route: 'procurement' });
      else if (pct >= N(set.warningAt || 80)) alerts.push({ level: pct >= N(set.criticalAt || 90) ? 'bad' : 'warn', title: 'Nilai budget proyek ' + (pct >= N(set.criticalAt || 90) ? 'kritis' : 'mendekati batas'), text: `${p.projectCode}: PR + PO ${rpS(r.komitmen)} = ${Math.round(pct)}% dari estimasi biaya ${rpS(r.budget)}.`, route: 'procurement' }); }
    for (const a of all.approval.filter(a => a.status === 'Menunggu')) alerts.push({ level: 'info', title: 'Menunggu approval', text: `${a.docType} ${a.referenceId} (${a.projectCode}) perlu keputusan.`, route: 'approval' });
    for (const i of all.inventory.filter(i => N(i.stock) < N(i.minStock))) alerts.push({ level: 'warn', title: 'Stok rendah', text: `${i.material} di ${i.warehouse}: ${i.stock} ${i.unit} (minimum ${i.minStock}).`, route: 'inventory' });
    const [bastDue, alatDue] = await Promise.all([
      c.query(`SELECT kode, project_code, maintenance_end, jenis FROM project_basts WHERE status <> 'Selesai (FHO)' AND maintenance_end IS NOT NULL AND maintenance_end <= CURRENT_DATE + 14${filterProyek ? ' AND project_code = $1' : ''} ORDER BY maintenance_end LIMIT 5`, fp).catch(() => ({ rows: [] })),
      c.query(`SELECT kode, project_code, equipment_name, end_date FROM equipment_rentals WHERE status = 'Aktif Dipakai' AND end_date IS NOT NULL AND end_date <= CURRENT_DATE + 7${filterProyek ? ' AND project_code = $1' : ''} ORDER BY end_date LIMIT 5`, fp).catch(() => ({ rows: [] })),
    ]);
    for (const b of bastDue.rows) alerts.push({ level: String(b.maintenance_end) <= hariIni() ? 'bad' : 'warn', title: 'Retensi BAST jatuh tempo', text: `${b.kode} (${b.project_code} · ${b.jenis}): akhir pemeliharaan ${String(b.maintenance_end).slice(0, 10)}.`, route: 'bast' });
    for (const a of alatDue.rows) alerts.push({ level: String(a.end_date) <= hariIni() ? 'bad' : 'warn', title: 'Sewa alat segera berakhir', text: `${a.kode} (${a.project_code}): ${a.equipment_name} jatuh tempo ${String(a.end_date).slice(0, 10)}.`, route: 'alat' });
    const proyek = hitung('project', all.project, all, set).map(p => {
      const biaya = all.cost.filter(x => x.projectCode === p.projectCode && x.status !== 'Cancelled');
      return { ...p, actualCost: biaya.filter(x => x.costType === 'Actual').reduce((s, x) => s + N(x.amount), 0), commitCost: biaya.filter(x => x.costType === 'Commitment').reduce((s, x) => s + N(x.amount), 0) };
    });
    return {
      kpi: { total: all.project.length, aktif: all.project.filter(p => AKTIF.test(p.status || '')).length, selesai: all.project.filter(p => SELESAI.test(p.status || '')).length, notif: alerts.length,
        menunggu: all.approval.filter(a => a.status === 'Menunggu').length, kontrak: all.project.reduce((s, p) => s + N(p.contractValue), 0) },
      budget: { total: budget, terpakai: used, sisa: budget - used, persen: budget ? Math.min(100, used / budget * 100) : 0 },
      alerts: alerts.slice(0, 10), proyek, material: rab.slice(0, 8),
      jenisRab: await lapKelompok(c, filterProyek),   // panel Budget per Jenis RAB (sama dengan laporan)
      tender: { aktif: tnd.aktif, nilai: tnd.nilai },
    };
  } finally { c.release(); }
}

// ---------- Project Costing: Budget → Committed (PO terbuka) → Actual, per pos RAB ----------
// Committed baris = nilai PO untuk pos itu dikurangi Actual pos itu (faktur/pemakaian mengurangi komitmen; tidak dobel).
// Actual = biaya Actual (pemakaian material CMS, buku besar/faktur Zahir, input manual) yang dipetakan ke pos RAB; sisanya "biaya tanpa pos RAB".
// Perkiraan biaya akhir = Actual + Committed terbuka + sisa budget pos yang belum dipesan/dipakai.
const bulanDari = d => String(d || '').slice(0, 7);
function hitungCosting(all, projectCode, set) {
  const p = all.project.find(x => x.projectCode === projectCode); if (!p) throw bad('Proyek tidak ditemukan.', 404);
  const rab = all.rab.filter(r => r.projectCode === projectCode).sort((a, b) => String(a.rabDoc).localeCompare(String(b.rabDoc)) || N(a.line) - N(b.line));
  let biaya = all.cost.filter(x => x.projectCode === projectCode && x.status !== 'Cancelled' && x.costType !== 'Commitment');
  if (biaya.some(x => x.source === 'GL Zahir')) biaya = biaya.filter(x => x.costCode !== 'PI' && !['Faktur Zahir', 'Kas Keluar Zahir'].includes(x.source) && !['Penerimaan PO', 'Opname Subkon'].includes(x.source));   // buku besar sudah memuat faktur pembelian & tagihan jasa/subkon: jangan dobel
  const pos = rab.map(r => ({ id: r.id, rabDoc: r.rabDoc || '', line: N(r.line), type: r.type || 'Barang', material: r.material, kode: r.type === 'Jasa' ? r.accountCode || '' : r.itemCode || '', wbs: r.wbs || '', unit: r.unit,
    budget: N(r.budgetQty) * N(r.unitPrice), po: 0, actual: 0, sumber: [] }));
  const cariPos = (material, type, rabDoc) => pos.find(x => x.material === material && x.type === (type === 'Jasa' ? 'Jasa' : 'Barang') && (!rabDoc || !x.rabDoc || x.rabDoc === rabDoc));
  for (const pr of all.procurement.filter(x => x.projectCode === projectCode && x.status === 'PO Issued'))
    for (const it of itemsPR(pr)) { const ps = cariPos(it.material, it.type, pr.rabDoc); const v = nilaiBaris(it); if (ps) { ps.po += v; ps.sumber.push({ jenis: 'PO', no: pr.poNumber || pr.kode, tgl: pr.poDate || '', ket: `${it.material} ${N(it.requestQty)} ${it.unit || ''} · ${pr.vendor || ''}`, nilai: v }); } }
  const lain = [];
  for (const b of biaya) {
    const m = /^Pemakaian (.+)$/.exec(b.description || '');
    const ps = (b.rabLine && pos.find(x => x.id === String(b.rabLine))) || (m && cariPos(m[1], 'Barang')) || null;
    const src = { jenis: b.costType === 'Accrual' ? 'Accrual' : b.source === 'Penerimaan PO' ? 'BAPP jasa' : b.source === 'Opname Subkon' ? 'Opname subkon' : b.source === 'GL Zahir' ? 'Buku besar Zahir' : b.source === 'Faktur Zahir' || b.costCode === 'PI' ? 'Faktur Zahir' : b.costCode === 'MAT' ? 'Pemakaian material' : 'Manual', no: b.kode, tgl: b.date || '', ket: b.description || '', nilai: N(b.amount), akun: b.accountCode || '' };
    if (ps) { ps.actual += N(b.amount); ps.sumber.push(src); } else lain.push(src);
  }
  for (const x of pos) { x.committed = Math.max(0, x.po - x.actual); x.sisaBelum = Math.max(0, x.budget - x.committed - x.actual); x.sisa = x.budget - x.committed - x.actual; x.pakai = x.budget ? (x.committed + x.actual) / x.budget * 100 : (x.committed + x.actual ? 999 : 0);
    x.status = x.sisa < -0.5 ? 'Exceeded' : x.pakai >= N(set.criticalAt || 90) ? 'Critical' : x.pakai >= N(set.warningAt || 80) ? 'Warning' : 'Aman'; x.sumber.sort((a, b) => String(a.tgl).localeCompare(String(b.tgl))); }
  const jum = k => pos.reduce((t, x) => t + x[k], 0); const lainT = lain.reduce((t, x) => t + x.nilai, 0);
  const budget = N(p.budget) || jum('budget'), committed = jum('committed'), actual = jum('actual') + lainT;
  const akhir = actual + committed + jum('sisaBelum');
  const progres = all.progress.filter(x => x.projectCode === projectCode).reduce((m, x) => Math.max(m, N(x.actualPct)), 0);
  // biaya kumulatif per bulan (actual dari tanggal biaya, committed dari tanggal PO)
  const per = {}; for (const x of pos) for (const s of x.sumber) { const k = bulanDari(s.tgl); if (!k) continue; per[k] = per[k] || { actual: 0, po: 0 }; if (s.jenis === 'PO') per[k].po += s.nilai; else per[k].actual += s.nilai; }
  for (const s of lain) { const k = bulanDari(s.tgl); if (!k) continue; per[k] = per[k] || { actual: 0, po: 0 }; per[k].actual += s.nilai; }
  let ka = 0, kp = 0; const bulan = Object.keys(per).sort().map(k => { ka += per[k].actual; kp += per[k].po; return { bulan: k, actual: ka, po: kp }; });
  const pctBiaya = akhir ? actual / akhir * 100 : 0;
  return { proyek: { kode: p.projectCode, nama: p.projectName, pelanggan: p.customer || '', budget: N(p.budget), kontrak: N(p.contractValue), status: p.status || '' },
    ringkas: { budget, rab: jum('budget'), committed, actual, lain: lainT, sisa: budget - committed - actual, akhir, selisih: budget - akhir, laba: N(p.contractValue) - akhir, progres, pctBiaya, pctPakai: budget ? (committed + actual) / budget * 100 : 0 },
    pos, lain, bulan, sinkron: (all.pengaturanZ || {})[projectCode] || null };
}
async function costing(projectCode) {
  const c = await db.connect();
  try {
    const all = await ambilModul(c, ['project', 'rab', 'procurement', 'cost', 'progress'], projectCode), set = await pengaturan(c);
    all.pengaturanZ = (await c.query(`SELECT v FROM pengaturan WHERE k = 'gl_sinkron'`)).rows[0]?.v || {};
    return hitungCosting(all, projectCode, set);
  } finally { c.release(); }
}
// Project Costing gabungan: proyek + seluruh sub-proyeknya (bertingkat). Pos tiap proyek diberi kode proyeknya; ringkasan dijumlahkan.
// Budget total = estimasi biaya proyek induk (seperti Rekap induk: biasanya sudah mencakup sub-proyek); bila kosong, jumlah budget sub-proyek.
// Kelompok induk sendiri memakai total RAB-nya sendiri sebagai budget, supaya estimasi induk tidak terhitung dua kali.
async function costingGabung(projectCode) {
  const c = await db.connect();
  try {
    const anak = await turunanProyek(c, projectCode);
    if (!anak.length) return { ...(await costingDengan(c, projectCode)), gabung: false };
    const all = await ambilModul(c, ['project', 'rab', 'procurement', 'cost', 'progress']), set = await pengaturan(c);
    all.pengaturanZ = (await c.query(`SELECT v FROM pengaturan WHERE k = 'gl_sinkron'`)).rows[0]?.v || {};
    const induk = all.project.find(x => x.projectCode === projectCode); if (!induk) throw bad('Proyek tidak ditemukan.', 404);
    const kode = [projectCode, ...anak.map(a => a.kode)].filter((k, i, a) => a.indexOf(k) === i && all.project.some(x => x.projectCode === k));
    const tingkat = new Map([[projectCode, 0], ...anak.map(a => [a.kode, a.lv])]);
    const pos = [], lain = [], proyek = [], per = {}; const t = { budget: 0, rab: 0, committed: 0, actual: 0, lain: 0, akhir: 0, kontrak: 0, bobot: 0, progresB: 0 };
    for (const k of kode) {
      const h = hitungCosting(all, k, set); const p = all.project.find(x => x.projectCode === k);
      const tanpaRab = !h.pos.length;
      if (tanpaRab && !h.lain.length && k === projectCode) continue;   // induk kosong: tidak perlu jadi kelompok
      const budget = k === projectCode ? h.ringkas.rab : h.ringkas.budget;
      for (const x of h.pos) pos.push({ ...x, proyek: k });
      for (const s of h.lain) lain.push({ ...s, proyek: k, ket: `[${k}] ${s.ket || ''}`.trim() });
      for (const x of h.pos) for (const s of x.sumber) { const b = bulanDari(s.tgl); if (!b) continue; per[b] = per[b] || { actual: 0, po: 0 }; if (s.jenis === 'PO') per[b].po += s.nilai; else per[b].actual += s.nilai; }
      for (const s of h.lain) { const b = bulanDari(s.tgl); if (!b) continue; per[b] = per[b] || { actual: 0, po: 0 }; per[b].actual += s.nilai; }
      t.budget += budget; t.rab += h.ringkas.rab; t.committed += h.ringkas.committed; t.actual += h.ringkas.actual; t.lain += h.ringkas.lain; t.akhir += h.ringkas.akhir;
      if (k !== projectCode || !tanpaRab) { t.kontrak += N(p.contractValue); const w = budget || h.ringkas.rab || 1; t.bobot += w; t.progresB += h.ringkas.progres * w; }
      proyek.push({ kode: k, nama: p.projectName, tingkat: tingkat.get(k) || 0, budget, rab: h.ringkas.rab, committed: h.ringkas.committed, actual: h.ringkas.actual, lain: h.ringkas.lain, sisa: budget - h.ringkas.committed - h.ringkas.actual, progres: h.ringkas.progres, sinkron: h.sinkron });
    }
    const kontrak = N(induk.contractValue) || t.kontrak, budget = N(induk.budget) || t.budget;   // nilai kontrak induk bila diisi, kalau tidak jumlah kontrak sub-proyek
    let ka = 0, kp = 0; const bulan = Object.keys(per).sort().map(b => { ka += per[b].actual; kp += per[b].po; return { bulan: b, actual: ka, po: kp }; });
    const progres = t.bobot ? t.progresB / t.bobot : 0, pctBiaya = t.akhir ? t.actual / t.akhir * 100 : 0;
    const sinkronList = proyek.map(x => x.sinkron).filter(Boolean); const sinkron = sinkronList.length ? sinkronList.reduce((a, b) => (Date.parse(a.waktu) <= Date.parse(b.waktu) ? a : b)) : null;   // yang paling lama ditarik
    return { gabung: true, kodeProyek: kode, proyekList: proyek,
      proyek: { kode: induk.projectCode, nama: induk.projectName, pelanggan: induk.customer || '', budget: N(induk.budget), kontrak, status: induk.status || '' }, budgetDari: N(induk.budget) ? 'induk' : 'sub',
      ringkas: { budget, rab: t.rab, committed: t.committed, actual: t.actual, lain: t.lain, sisa: budget - t.committed - t.actual, akhir: t.akhir, selisih: budget - t.akhir, laba: kontrak - t.akhir, progres, pctBiaya, pctPakai: budget ? (t.committed + t.actual) / budget * 100 : 0 },
      pos, lain, bulan, sinkron, sinkronSemua: proyek.every(x => x.sinkron) };
  } finally { c.release(); }
}
async function costingDengan(c, projectCode) {
  const all = await ambilModul(c, ['project', 'rab', 'procurement', 'cost', 'progress'], projectCode), set = await pengaturan(c);
  all.pengaturanZ = (await c.query(`SELECT v FROM pengaturan WHERE k = 'gl_sinkron'`)).rows[0]?.v || {};
  return hitungCosting(all, projectCode, set);
}
const DEPS_LAPORAN = {
  budget: ['project', 'rab', 'procurement'],
  cost: ['project', 'cost'],
  profit: ['project', 'cost'],
  receipt: ['project'],
  procurement: ['project', 'procurement'],
  tender: ['tender'],
  rab: ['project', 'rab', 'procurement'],
};
// laporan Lacak Persediaan: satu baris per proyek × barang — RAB → PR → PO → diterima → dipakai, plus sisa & stok
async function lapJejak(c) {
  const proyek = (await c.query(`SELECT kode, project_name FROM projects`)).rows, nmP = new Map(proyek.map(p => [p.kode, p.project_name]));
  const label = k => k ? `${k}${nmP.get(k) ? ' — ' + nmP.get(k) : ''}` : '(tanpa proyek)';
  // kode barang → nama baku (dari inventori/master) supaya baris yang sama tidak terpecah karena penulisan nama berbeda
  const kodeNama = new Map(); for (const r of (await c.query(`SELECT kode, nama FROM master_products WHERE kode <> '' UNION ALL SELECT item_code, material FROM inventory_items WHERE item_code <> ''`)).rows) if (!kodeNama.has(r.kode.toLowerCase())) kodeNama.set(r.kode.toLowerCase(), r.nama);
  const peta = new Map();
  const baris = (pj, kode, mat, unit) => { kode = String(kode || '').trim(); const nama = (kode && kodeNama.get(kode.toLowerCase())) || String(mat || '').trim(); if (!nama) return null;
    const k = (pj || '') + '\u0000' + nama.toLowerCase(); let b = peta.get(k);
    if (!b) peta.set(k, b = { pj: pj || '', kode, nama, unit: unit || '', rab: 0, rabNilai: 0, pr: 0, prBelum: 0, po: 0, terimaPo: 0, terima: 0, pakai: 0 });
    if (!b.kode && kode) b.kode = kode; if (!b.unit && unit) b.unit = unit; return b; };
  for (const r of (await c.query(`SELECT project_code, item_code, material, max(unit) AS unit, sum(budget_qty)::float8 AS q, sum(budget_qty * unit_price)::float8 AS v FROM rab_items WHERE type = 'Barang' GROUP BY 1, 2, 3`)).rows) { const b = baris(r.project_code, r.item_code, r.material, r.unit); if (b) { b.rab += N(r.q); b.rabNilai += N(r.v); } }
  for (const r of (await c.query(`SELECT p.project_code, i.item_code, i.material, max(i.unit) AS unit, sum(i.request_qty)::float8 AS q, sum(i.request_qty) FILTER (WHERE p.status <> 'PO Issued')::float8 AS belum
      FROM purchase_request_items i JOIN purchase_requests p ON p.id = i.pr_id WHERE coalesce(i.type, 'Barang') = 'Barang' AND p.status NOT IN ('Ditolak', 'Cancelled', 'Dibatalkan') GROUP BY 1, 2, 3`)).rows) { const b = baris(r.project_code, r.item_code, r.material, r.unit); if (b) { b.pr += N(r.q); b.prBelum += N(r.belum); } }
  for (const r of (await c.query(`SELECT o.project_code, i.item_code, i.material, max(i.unit) AS unit, sum(i.request_qty)::float8 AS q FROM purchase_order_items i JOIN purchase_orders o ON o.id = i.po_id WHERE coalesce(i.type, 'Barang') = 'Barang' GROUP BY 1, 2, 3`)).rows) { const b = baris(r.project_code, r.item_code, r.material, r.unit); if (b) b.po += N(r.q); }
  // diterima: Zahir (Receipt + Invoice yang bukan dari receipt) lebih dulu; penerimaan CMS hanya untuk PO yang belum punya data Zahir
  const poZ = new Set((await c.query(`SELECT DISTINCT lower(po_number) AS p FROM zahir_purchase_receipts WHERE po_number <> ''`)).rows.map(r => r.p));
  const poPeta = new Map((await c.query(`SELECT lower(po_number) AS a, lower(coalesce(zahir_po_number, '')) AS b FROM purchase_orders`)).rows.map(r => [r.a, r.b]));
  for (const r of (await c.query(`SELECT project_code, item_code, material, max(unit) AS unit, sum(qty)::float8 AS q, sum(qty) FILTER (WHERE po_number <> '')::float8 AS qpo FROM zahir_purchase_receipts GROUP BY 1, 2, 3`)).rows) { const b = baris(r.project_code, r.item_code, r.material, r.unit); if (b) { b.terima += N(r.q); b.terimaPo += N(r.qpo); } }
  for (const r of (await c.query(`SELECT g.project_code, g.po_number, i.item_code, i.material, max(i.unit) AS unit, sum(i.qty)::float8 AS q FROM goods_receipt_items i JOIN goods_receipts g ON g.id = i.gr_id GROUP BY 1, 2, 3, 4`)).rows) {
    const k = String(r.po_number || '').toLowerCase(); if (k && (poZ.has(k) || poZ.has(poPeta.get(k) || ''))) continue;
    const b = baris(r.project_code, r.item_code, r.material, r.unit); if (b) { b.terima += N(r.q); if (k) b.terimaPo += N(r.q); } }
  for (const r of (await c.query(`SELECT project_code, material, max(unit) AS unit, sum(abs(qty))::float8 AS q FROM stock_movements WHERE type ~* '(pemakaian|pakai|keluar|out)' GROUP BY 1, 2`)).rows) { const b = baris(r.project_code, '', r.material, r.unit); if (b) b.pakai += N(r.q); }
  const stok = new Map(); for (const r of (await c.query(`SELECT lower(material) AS m, sum(stock)::float8 AS q FROM inventory_items GROUP BY 1`)).rows) stok.set(r.m, N(r.q));
  const R = v => Math.round(N(v) * 10000) / 10000;
  return [...peta.values()].sort((a, b) => label(a.pj).localeCompare(label(b.pj), 'id', { numeric: true }) || a.nama.localeCompare(b.nama, 'id')).map(b => {
    const poBelum = Math.max(0, b.po - b.terimaPo), sisaRab = b.rab ? b.rab - b.pr : 0;
    const status = b.rab && b.pr > b.rab + 1e-9 ? 'PR melebihi RAB' : b.prBelum > 0 ? 'Belum PO' : poBelum > 0 ? 'Menunggu penerimaan' : b.rab && sisaRab > 0 && !b.pr ? 'Belum diminta' : b.rab && sisaRab > 0 ? 'Sebagian diminta' : b.pr || b.terima ? 'Tuntas' : 'Hanya di RAB';
    return { Proyek: label(b.pj), 'Kode barang': b.kode, Material: b.nama, Satuan: b.unit, RAB: R(b.rab), PR: R(b.pr), PO: R(b.po), 'Belum PO': R(b.prBelum), Diterima: R(b.terima), 'Belum diterima': R(poBelum),
      Dipakai: R(b.pakai), 'Sisa RAB': R(sisaRab), 'Sisa budget': b.rab ? Math.round(sisaRab * (b.rabNilai / b.rab) * 100) / 100 : 0, '% diterima': b.po ? Math.round(b.terimaPo / b.po * 1000) / 10 : 0, Stok: R(stok.get(b.nama.toLowerCase()) || 0), Status: status };
  });
}
// laporan Budget per Jenis RAB: nilai budget RAB per proyek × jenis baris RAB (kelompok produk Zahir)
// kelompok = pilihan kelompok di baris RAB; bila kosong diambil dari kelompok produk barangnya (master produk / inventori)
async function lapKelompok(c, filterProyek = '') {
  const all = await ambilModul(c, ['project', 'rab', 'procurement'], filterProyek), set = await pengaturan(c);
  const nmP = new Map(all.project.map(p => [p.projectCode, p.projectName])), label = k => k ? `${k}${nmP.get(k) ? ' — ' + nmP.get(k) : ''}` : '(tanpa proyek)';
  const byZid = new Map(), byKode = new Map();
  for (const r of (await c.query(`SELECT zid, lower(kode) AS kode, kategori FROM master_products WHERE kategori <> ''`)).rows) { byZid.set(r.zid, r.kategori); if (r.kode && !byKode.has(r.kode)) byKode.set(r.kode, r.kategori); }
  for (const r of (await c.query(`SELECT lower(item_code) AS kode, kategori FROM inventory_items WHERE kategori <> '' AND item_code <> ''`)).rows) if (!byKode.has(r.kode)) byKode.set(r.kode, r.kategori);
  const kelOf = r => String(r.kelompok || '').trim() || (r.zahirProductId && byZid.get(String(r.zahirProductId))) || (r.itemCode && byKode.get(String(r.itemCode).toLowerCase())) || (r.type === 'Jasa' ? '(Jasa / akun biaya)' : '(Tanpa jenis)');
  const peta = new Map(), totP = new Map();
  for (const r of hitung('rab', all.rab, all, set)) {
    const kel = kelOf(r), k = r.projectCode + '\u0000' + kel.toLowerCase(), v = N(r.budgetAmount);
    let b = peta.get(k); if (!b) peta.set(k, b = { pj: r.projectCode, kel, n: 0, barang: 0, jasa: 0, v: 0 });
    b.n++; if (r.type === 'Jasa') b.jasa++; else b.barang++; b.v += v; totP.set(r.projectCode, (totP.get(r.projectCode) || 0) + v);
  }
  return [...peta.values()].sort((a, b) => label(a.pj).localeCompare(label(b.pj), 'id', { numeric: true }) || b.v - a.v).map(b => ({
    Proyek: label(b.pj), 'Jenis RAB': b.kel, 'Baris RAB': b.n, Barang: b.barang, Jasa: b.jasa, 'Nilai budget': Math.round(b.v * 100) / 100,
    '% dari RAB proyek': totP.get(b.pj) ? Math.round(b.v / totP.get(b.pj) * 1000) / 10 : 0 }));
}
async function laporan(jenis) {
  const c = await db.connect();
  try {
    if (jenis === 'jejak') return await lapJejak(c);
    if (jenis === 'kelompok') return await lapKelompok(c);
    const def = MODUL[jenis];
    if (!DEPS_LAPORAN[jenis] && !def) throw bad('Laporan tidak dikenal.', 404);
    const mods = DEPS_LAPORAN[jenis] || ['project', jenis, ...(jenis === 'project' ? ['progress'] : [])];
    const all = await ambilModul(c, mods), set = await pengaturan(c);
    const receipts = ['cost', 'budget', 'receipt', 'profit'].includes(jenis) ? await repo.listPurchaseReceipts(c) : [];
    const nama = kode => (all.project.find(p => p.projectCode === kode) || {}).projectName || '';
    const label = kode => kode ? `${kode}${nama(kode) ? ' — ' + nama(kode) : ''}` : '';
    if (jenis === 'receipt') return receipts.map(r => ({
      Tanggal: r.receiptDate || '', 'No. Receipt': r.receiptNumber || r.kode, Sumber: r.sumber === 'invoice' ? 'Faktur (tanpa receipt)' : r.sumber === 'kaskeluar' ? 'Kas keluar' : 'Receipt', 'No. PO': r.poNumber || '', Proyek: label(r.projectCode), Pemasok: r.vendor || '',
      Gudang: r.warehouse || '', 'Kode barang': r.itemCode || '', Material: r.material || '', Qty: r.qty, Satuan: r.unit || '', Harga: r.unitPrice, Nilai: r.amount, Status: r.status || 'Posted',
    }));
    const cocokRec = (r, rab) => (!rab.projectCode || r.projectCode === rab.projectCode) && (
      (rab.zahirProductId && r.zahirProductId === rab.zahirProductId) ||
      (rab.itemCode && r.itemCode && r.itemCode.toLowerCase() === rab.itemCode.toLowerCase()) ||
      String(r.material || '').toLowerCase() === String(rab.material || '').toLowerCase()
    );
    if (jenis === 'budget') return hitung('rab', all.rab, all, set).map(r => {
      const m = metrik(r, all.procurement);
      const recs = receipts.filter(x => cocokRec(x, r));
      const recQty = recs.reduce((a, x) => a + N(x.qty), 0), recNilai = Math.round(recs.reduce((a, x) => a + N(x.amount), 0) * 100) / 100;
      return { Proyek: `${r.projectCode}${nama(r.projectCode) ? ' — ' + nama(r.projectCode) : ''}`, Material: r.material, Satuan: r.unit, 'Budget qty': r.budgetQty, Actual: m.actual, 'Receipt qty': recQty, 'Actual Receipt': recNilai, Committed: m.committed, Reserved: m.reserved, 'PR tertahan': m.requested, Sisa: m.available, 'Terpakai %': Math.round(m.utilized * 10) / 10, 'Nilai budget': m.budgetAmount, 'Nilai terpakai': Math.round((m.budgetAmount - m.available * N(r.unitPrice)) * 100) / 100, 'Sisa budget': Math.round(m.available * N(r.unitPrice) * 100) / 100, Status: r.status };
    });
    if (jenis === 'cost') return all.project.map(p => {
      const b = all.cost.filter(x => x.projectCode === p.projectCode && x.status !== 'Cancelled');
      const s = t => b.filter(x => x.costType === t).reduce((a, x) => a + N(x.amount), 0);
      const rec = Math.round(receipts.filter(x => x.projectCode === p.projectCode).reduce((a, x) => a + N(x.amount), 0) * 100) / 100;
      const actual = s('Actual') || rec;
      return { Proyek: `${p.projectCode} — ${p.projectName}`, Budget: N(p.budget), Actual: s('Actual'), 'Actual Receipt': rec, Commitment: s('Commitment'), Accrual: s('Accrual'), Total: actual + s('Commitment') + s('Accrual'), 'Sisa budget': N(p.budget) - actual - s('Commitment') - s('Accrual') };
    });
    if (jenis === 'profit') return all.project.map(p => {
      const biayaCost = all.cost.filter(x => x.projectCode === p.projectCode && x.status !== 'Cancelled' && x.costType !== 'Commitment').reduce((a, x) => a + N(x.amount), 0);
      const rec = Math.round(receipts.filter(x => x.projectCode === p.projectCode).reduce((a, x) => a + N(x.amount), 0) * 100) / 100;
      const biaya = biayaCost || rec;
      const kontrak = N(p.contractValue);
      return { Proyek: `${p.projectCode} — ${p.projectName}`, Pelanggan: p.customer, 'Nilai kontrak': kontrak, 'Estimasi biaya (budget)': N(p.budget), 'Actual Receipt': rec, 'Biaya (actual + accrual)': biaya, 'Sisa budget': N(p.budget) - biaya, 'Laba kotor': kontrak - biaya, 'Margin %': kontrak ? Math.round((kontrak - biaya) / kontrak * 1000) / 10 : 0 };
    });
    if (jenis === 'procurement') return hitung('procurement', all.procurement, all, set).map(r => ({ Tanggal: r.requestDate || '', 'No. PR': r.kode, RAB: r.rabDoc || '', Proyek: label(r.projectCode), Pemasok: r.vendor || '', Barang: r.material || '', Baris: r.itemCount, Total: Math.round(totalPR(r) * 100) / 100, 'No. PO': r.poNumber || '', 'Tanggal PO': r.poDate || '', 'PO di Zahir': r.zahirPoNumber ? 'Ya' : r.poNumber ? 'Tidak' : '', Status: r.status || '' }));
    if (jenis === 'tender') return all.tender.map(r => ({ 'No. tender': r.kode, 'Nama proyek': r.projectName || '', Pelanggan: r.customer || '', Jenis: r.projectType || '', 'Anggaran pendapatan': N(r.estimatedValue), 'Estimasi biaya': N(r.estimatedCost), 'Estimasi margin': N(r.estimatedValue) - N(r.estimatedCost), Deadline: r.deadline || '', Status: r.status || '', Proyek: r.projectCode || '' }));
    return hitung(jenis, all[jenis] || [], all, set).map(r => { const o = {}; for (const k of def.columns) o[def.labels[k] || k] = k === 'projectCode' && r[k] ? `${r[k]}${nama(r[k]) ? ' — ' + nama(r[k]) : ''}` : r[k] ?? '';
      if (jenis === 'rab') { const m = metrik(r, all.procurement || []); o['Sisa budget'] = Math.round(m.available * N(r.unitPrice) * 100) / 100; }   // nilai (Rp) sisa, seperti Material Budget vs Actual
      return o; });
  } finally { c.release(); }
}

// ---------- dokumen RAB (seperti transaksi: header + banyak baris barang / jasa) ----------
const pakai = (r, prs) => { const m = metrik(r, prs); return m.actual + m.committed + m.reserved + m.requested; };
function bersihkanBarisRab(raw, set) {
  const arr = (Array.isArray(raw) ? raw : []).filter(i => i && String(i.material || '').trim());
  if (!arr.length) throw bad('Isi minimal satu baris RAB.'); if (arr.length > 2000) throw bad('Maksimal 2000 baris per dokumen RAB.');
  const kunci = new Set();
  return arr.map((i, n) => {
    const type = i.type === 'Jasa' ? 'Jasa' : 'Barang';
    const o = { id: i.id ? String(i.id) : '', type, itemCode: String(i.itemCode || '').trim().slice(0, 80), material: String(i.material).trim().slice(0, 200), accountCode: String(i.accountCode || '').trim().slice(0, 60), accountName: String(i.accountName || '').trim().slice(0, 200),
      ...bersihPajak(i, n), kelompok: String(i.kelompok || '').trim().slice(0, 120), wbs: String(i.wbs || '').trim().slice(0, 120), budgetQty: Number(i.budgetQty), unit: String(i.unit || '').trim().slice(0, 40) || (type === 'Jasa' ? 'Pcs' : ''), unitPrice: Number(i.unitPrice || 0),
      warningAt: Number(i.warningAt) || N(set.warningAt) || 80, zahirProductId: String(i.zahirProductId || '').slice(0, 80), zahirAccountId: String(i.zahirAccountId || '').slice(0, 80) };
    if (!(o.budgetQty > 0)) throw bad(`Baris ${n + 1}: kuantitas harus lebih dari 0.`); if (!(o.unitPrice >= 0)) throw bad(`Baris ${n + 1}: harga tidak boleh negatif.`);
    if (type === 'Barang' && !o.unit) throw bad(`Baris ${n + 1}: satuan wajib diisi.`);
    // jasa: akun Zahir, atau produk dari kelompok produk non-stok (hanya dibeli/dijual) — dikirim ke PO sebagai baris produk
    if (type === 'Jasa' && !o.accountCode && !o.itemCode && !o.zahirProductId) throw bad(`Baris ${n + 1}: jasa wajib memilih akun atau produk jasa.`);
    const k = type + '|' + o.material.toLowerCase(); if (kunci.has(k)) throw bad(`Baris ${n + 1}: "${o.material}" tercantum dua kali. Gabungkan kuantitasnya.`); kunci.add(k);
    return o;
  });
}
async function rabDocs() {
  const c = await db.connect();
  try {
    const all = await ambilModul(c, ['rabdoc', 'rab', 'procurement']), set = await pengaturan(c); const lines = hitung('rab', all.rab, all, set);
    return (all.rabdoc || []).map(d => { const l = lines.filter(x => x.rabDoc === d.kode); const st = ['Exceeded', 'Critical', 'Warning'].find(s => l.some(x => x.status === s)) || 'Aman';
      return { ...d, rabNo: d.kode, subCount: (all.rabdoc || []).filter(x => x.parentRab === d.kode).length, itemCount: l.length, barang: l.filter(x => x.type !== 'Jasa').reduce((s, x) => s + x.budgetAmount, 0), jasa: l.filter(x => x.type === 'Jasa').reduce((s, x) => s + x.budgetAmount, 0), total: l.reduce((s, x) => s + x.budgetAmount, 0), status: st }; });
  } finally { c.release(); }
}
async function rabDoc(kode) {
  const c = await db.connect();
  try {
    const set = await pengaturan(c);
    const dRow = await cariKode(c, 'rabdoc', kode); if (!dRow) throw bad('Dokumen RAB tidak ditemukan.', 404);
    const d = dRow.data;
    const rabRows = await repo.fetchModul(c, 'rab', { rabDoc: kode, orderBy: 'id' });
    const prs = (await repo.fetchModul(c, 'procurement', { projectCode: d.projectCode })).filter(p => PR_TERTAHAN.includes(p.status));
    const items = hitung('rab', rabRows, { procurement: prs }, set).sort((a, b) => N(a.line) - N(b.line)).map(x => ({ ...x, used: pakai(x, prs) }));
    // RAB induk & sub-RAB beserta nilainya (rekap)
    const nilaiDok = async k => N((await c.query(`SELECT coalesce(sum(budget_qty * unit_price), 0)::float8 AS v FROM rab_items WHERE rab_doc = $1`, [k])).rows[0].v);
    const induk = d.parentRab ? (await c.query(`SELECT kode, project_code, description FROM rab_docs WHERE kode = $1`, [d.parentRab])).rows[0] : null;
    const anak = (await c.query(`WITH RECURSIVE t AS (SELECT kode, project_code, description, parent_rab, 1 AS lv FROM rab_docs WHERE parent_rab = $1
      UNION ALL SELECT r.kode, r.project_code, r.description, r.parent_rab, t.lv + 1 FROM rab_docs r JOIN t ON r.parent_rab = t.kode WHERE t.lv < 20) SELECT * FROM t ORDER BY lv, kode`, [kode])).rows;
    const subRab = []; for (const a of anak) subRab.push({ kode: a.kode, projectCode: a.project_code, description: a.description, induk: a.parent_rab, tingkat: a.lv, total: await nilaiDok(a.kode) });
    const sendiri = items.reduce((s, x) => s + N(x.budgetAmount), 0), nilaiSub = subRab.reduce((s, x) => s + x.total, 0);
    return { ...d, rabNo: d.kode, items, induk: induk ? { kode: induk.kode, projectCode: induk.project_code, description: induk.description } : null, subRab, rekap: { sendiri, sub: nilaiSub, total: sendiri + nilaiSub } };
  } finally { c.release(); }
}
// opt.uji: jalankan semua pemeriksaan (proyek, baris, dobel, budget) lalu dibatalkan — dipakai pratinjau impor RAB
async function simpanRabDoc(body, user, kode, opt = {}) {
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const set = await pengaturan(c);
    const projectCode = String(body.projectCode || ''); if (!(await cariKode(c, 'project', projectCode))) throw bad('Pilih proyek yang terdaftar.');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date || '') ? body.date : hariIni();
    const items = bersihkanBarisRab(body.items, set);
    let doc = kode ? await cariKode(c, 'rabdoc', kode, true) : null; if (kode && !doc) throw bad('Dokumen RAB tidak ditemukan.', 404);
    if (doc && doc.data.projectCode !== projectCode) throw bad('Proyek dokumen RAB tidak bisa diganti. Buat dokumen RAB baru untuk proyek lain.');
    const head = { projectCode, date, description: String(body.description || '').slice(0, 2000) };
    // RAB induk → sub-RAB: induk boleh dari proyek yang sama atau dari proyek induk di atasnya
    const parentRab = body.parentRab === undefined && doc ? (doc.data.parentRab || '') : String(body.parentRab || '').trim().slice(0, 80);
    if (parentRab) {
      if (parentRab === (doc ? doc.kode : String(body.rabNo || ''))) throw bad('RAB tidak bisa menjadi induk dirinya sendiri.');
      const pr = await cariKode(c, 'rabdoc', parentRab); if (!pr) throw bad(`RAB induk ${parentRab} tidak ditemukan.`);
      const atas = []; for (let k = projectCode, n = 0; k && n < 20; n++) { atas.push(k); k = (await c.query(`SELECT parent_code FROM projects WHERE kode = $1`, [k])).rows[0]?.parent_code || ''; }
      if (!atas.includes(pr.data.projectCode)) throw bad(`RAB induk ${parentRab} milik proyek ${pr.data.projectCode}. Pilih RAB dari proyek ${projectCode} atau dari proyek induknya.`);
      if (doc) for (let k = pr.data.parentRab, n = 0; k && n < 50; n++) {
        if (k === doc.kode) throw bad(`${parentRab} adalah sub-RAB dari ${doc.kode}, jadi tidak bisa dijadikan induknya.`);
        k = (await c.query(`SELECT parent_rab FROM rab_docs WHERE kode = $1`, [k])).rows[0]?.parent_rab || '';
      }
    }
    head.parentRab = parentRab;
    if (doc) {   // revisi: potret isi lama dulu (versi 0 = RAB awal) bila baris berubah
      const lamaB = (await c.query(`SELECT type, material, budget_qty, unit_price FROM rab_items WHERE rab_doc = $1`, [doc.kode])).rows.map(r => [r.type, r.material, N(r.budget_qty), N(r.unit_price)].join('|')).sort().join(';');
      const baruB = items.map(i => [i.type, i.material, N(i.budgetQty), N(i.unitPrice)].join('|')).sort().join(';');
      if (lamaB !== baruB) await require('./fitur').potretRab(c, doc.kode, body.alasan, user);
    }
    if (doc) await ubahData(c, 'rabdoc', doc.id, { ...doc.data, ...head }); else doc = { kode: (await tambah(c, 'rabdoc', head, user.nama, body.rabNo)).kode };
    const prs = (await repo.fetchModul(c, 'procurement', { projectCode })).filter(p => PR_TERTAHAN.includes(p.status));
    const semuaRabProyek = (await c.query(`SELECT * FROM rab_items WHERE project_code = $1 FOR UPDATE`, [projectCode])).rows.map(r => repo.toLegacyRow('rab', repo.rowToDoc('rab', r)));
    const lama = semuaRabProyek.filter(r => r.data.rabDoc === doc.kode);
    // baris yang dihapus: hanya bila belum terpakai
    for (const r of lama) if (!items.some(i => i.id === String(r.id))) { if (pakai(r.data, prs) > 0) throw bad(`"${r.data.material}" sudah terpakai/dipesan, tidak bisa dihapus dari RAB.`); await repo.deleteModul(c, 'rab', r.id); }
    let no = lama.reduce((m, r) => Math.max(m, N(r.data.line)), 0);
    for (const it of items) {
      const dobel = semuaRabProyek.find(r => String(r.id) !== String(it.id || '') && String(r.data.material || '').toLowerCase() === it.material.toLowerCase() && (r.data.type || 'Barang') === it.type);
      if (dobel) throw bad(`"${it.material}" sudah ada di RAB ${dobel.data.rabDoc || 'lain'} untuk proyek ini. Ubah baris di dokumen itu.`);
      const { id, ...data } = it; const r = lama.find(x => String(x.id) === id);
      if (r) {
        const used = N(r.data.actualQty) + N(r.data.committedQty) + N(r.data.reservedQty);
        if (data.budgetQty < used) throw bad(`"${it.material}": budget qty tidak boleh lebih kecil dari yang sudah terpakai/dipesan (${used} ${r.data.unit}).`);
        if (used > 0 && (r.data.material !== data.material || (r.data.type || 'Barang') !== data.type)) throw bad(`"${r.data.material}" sudah terpakai, nama/jenisnya tidak bisa diganti.`);
        await ubahData(c, 'rab', r.id, { ...r.data, ...data, projectCode, rabDoc: doc.kode });
      } else { no++; await tambah(c, 'rab', { ...data, projectCode, rabDoc: doc.kode, line: no, actualQty: 0, committedQty: 0, reservedQty: 0 }, user.nama, `${doc.kode}/${no}`); }
    }
    // kunci nilai: total semua RAB proyek tidak boleh melebihi estimasi biaya proyek
    { const all = await ambilModul(c, ['project', 'rab', 'procurement'], projectCode); const r = ringkasBudget(all, projectCode); if (r.budget > 0 && r.rab > r.budget + 0.5) throw bad(`Total RAB proyek ${projectCode} menjadi ${rpS(r.rab)}, melebihi estimasi biaya proyek ${rpS(r.budget)} (lebih ${rpS(r.rab - r.budget)}). Kurangi RAB atau naikkan estimasi biaya di data proyek.`); }
    if (opt.uji) { await c.query('ROLLBACK'); return { kode: doc.kode, uji: true, baris: items.length, total: items.reduce((s, i) => s + N(i.budgetQty) * N(i.unitPrice), 0) }; }
    await catat(c, user.nama, kode ? 'ubah RAB' : (opt.impor ? 'impor RAB' : 'buat RAB'), 'rab', doc.kode, `${items.length} baris`);
    await c.query('COMMIT'); return { kode: doc.kode, pesan: kode ? 'RAB diperbarui.' : `RAB ${doc.kode} disimpan.` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
async function hapusRabDoc(kode, user) {
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const d = await cariKode(c, 'rabdoc', kode, true); if (!d) throw bad('Dokumen RAB tidak ditemukan.', 404);
    // fitur sub-RAB sudah tidak ditampilkan: RAB lama yang masih menunjuk RAB ini sebagai induk dilepaskan otomatis
    await c.query(`UPDATE rab_docs SET parent_rab = '' WHERE parent_rab = $1`, [kode]);
    const prs = await ambil(c, 'procurement'); const l = (await c.query(`SELECT * FROM rab_items WHERE rab_doc = $1 FOR UPDATE`, [kode])).rows.map(r => repo.toLegacyRow('rab', repo.rowToDoc('rab', r)));
    const dipakai = l.find(r => pakai(r.data, prs) > 0); if (dipakai) throw bad(`RAB ${kode} tidak bisa dihapus: "${dipakai.data.material}" sudah terpakai/dipesan.`);
    await c.query(`DELETE FROM rab_items WHERE rab_doc = $1`, [kode]); await repo.deleteModul(c, 'rabdoc', d.id);
    await catat(c, user.nama, 'hapus RAB', 'rab', kode); await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// ---------- jejak barang: di transaksi mana saja satu barang muncul (RAB → PR → PO → penerimaan → pemakaian) ----------
const PR_MATI = ['Ditolak', 'Cancelled', 'Dibatalkan'];
async function jejakBarang({ material = '', kode = '', proyek = '' } = {}) {
  material = String(material || '').trim(); kode = String(kode || '').trim(); proyek = String(proyek || '').trim();
  if (!material && !kode) throw bad('Pilih barang yang akan dilacak.');
  // barang dicocokkan lewat kode barang (bila ada) atau nama, tanpa membedakan huruf besar/kecil
  const cocok = a => `((${a}.item_code <> '' AND $1 <> '' AND lower(${a}.item_code) = lower($1)) OR ($2 <> '' AND lower(${a}.material) = lower($2)))`;
  const pp = (col) => `($3 = '' OR ${col} = $3)`;
  const c = await db.connect();
  try {
    if (!material) material = (await c.query(`SELECT material FROM inventory_items WHERE lower(item_code) = lower($1) UNION ALL SELECT material FROM rab_items WHERE lower(item_code) = lower($1) LIMIT 1`, [kode])).rows[0]?.material || '';
    const P = [kode, material, proyek];
    const [rab, pr, po, gr, mv, stok] = await Promise.all([
      c.query(`SELECT i.rab_doc, i.project_code, d.date, i.wbs, i.budget_qty::float8 AS qty, i.unit, i.unit_price::float8 AS harga FROM rab_items i LEFT JOIN rab_docs d ON d.kode = i.rab_doc
               WHERE ${cocok('i')} AND ${pp('i.project_code')} ORDER BY d.date NULLS LAST, i.rab_doc`, P),
      c.query(`SELECT r.kode, r.project_code, COALESCE(r.request_date, r.dibuat::date) AS date, r.status, r.rab_doc, r.vendor, sum(i.request_qty)::float8 AS qty, max(i.unit) AS unit, max(i.unit_price)::float8 AS harga,
                      (SELECT o.po_number FROM purchase_orders o WHERE o.pr_id = r.id) AS po_number
               FROM purchase_request_items i JOIN purchase_requests r ON r.id = i.pr_id WHERE ${cocok('i')} AND ${pp('r.project_code')}
               GROUP BY r.id ORDER BY r.request_date NULLS LAST, r.kode`, P),
      c.query(`SELECT o.po_number, COALESCE(o.po_date, o.dibuat::date) AS date, o.project_code, o.vendor, o.zahir_po_number, r.kode AS pr_kode, r.status, sum(i.request_qty)::float8 AS qty, max(i.unit) AS unit, max(i.unit_price)::float8 AS harga
               FROM purchase_order_items i JOIN purchase_orders o ON o.id = i.po_id JOIN purchase_requests r ON r.id = o.pr_id WHERE ${cocok('i')} AND ${pp('o.project_code')}
               GROUP BY o.id, r.id ORDER BY o.po_date NULLS LAST, o.po_number`, P),
      c.query(`SELECT g.kode, COALESCE(g.date, g.dibuat::date) AS date, g.po_number, g.project_code, g.warehouse, g.delivery_no, sum(i.qty)::float8 AS qty, max(i.unit) AS unit
               FROM goods_receipt_items i JOIN goods_receipts g ON g.id = i.gr_id WHERE ${cocok('i')} AND ${pp('g.project_code')}
               GROUP BY g.id ORDER BY g.date NULLS LAST, g.kode`, P),
      c.query(`SELECT m.kode, m.type, COALESCE(m.date, m.dibuat::date) AS date, m.project_code, m.warehouse, m.qty::float8 AS qty, m.unit, m.reference, m.notes FROM stock_movements m
               WHERE $1::text IS NOT NULL AND $2 <> '' AND lower(m.material) = lower($2) AND ${pp('m.project_code')} AND m.type NOT IN ('Penerimaan PO', 'Batal Penerimaan PO') ORDER BY m.date NULLS LAST, m.id`, P),
      c.query(`SELECT warehouse, stock::float8 AS qty, unit FROM inventory_items i WHERE ${cocok('i')} ORDER BY warehouse`, [kode, material]),
    ]);
    const D = v => v ? String(v).slice(0, 10) : '';
    const baris = [];
    for (const r of rab.rows) baris.push({ tanggal: D(r.date), jenis: 'RAB', nomor: r.rab_doc, proyek: r.project_code, qty: r.qty, satuan: r.unit, harga: r.harga, ket: r.wbs ? 'WBS ' + r.wbs : '', status: '' });
    for (const r of pr.rows) baris.push({ tanggal: D(r.date), jenis: 'PR', nomor: r.kode, proyek: r.project_code, qty: r.qty, satuan: r.unit, harga: r.harga, status: r.status, ket: r.po_number ? 'PO ' + r.po_number : (r.rab_doc ? 'RAB ' + r.rab_doc : ''), mati: PR_MATI.includes(r.status) });
    for (const r of po.rows) baris.push({ tanggal: D(r.date), jenis: 'PO', nomor: r.po_number, proyek: r.project_code, qty: r.qty, satuan: r.unit, harga: r.harga, status: r.zahir_po_number ? 'Terkirim ke Zahir' : '', ket: 'dari PR ' + r.pr_kode + (r.vendor ? ' · ' + r.vendor : '') });
    // penerimaan: data Zahir (Purchase Receipt + Invoice yang tidak dari receipt) dipakai lebih dulu; penerimaan CMS hanya untuk PO yang belum punya data Zahir
    const zr = (await c.query(`SELECT * FROM zahir_purchase_receipts z WHERE ${cocok('z')} AND ${pp('z.project_code')} ORDER BY receipt_date NULLS LAST, kode`, P)).rows;
    const poZ = new Set(zr.map(r => String(r.po_number || '').toLowerCase()).filter(Boolean));
    const poPeta = new Map((await c.query(`SELECT lower(po_number) AS a, lower(coalesce(zahir_po_number, '')) AS b FROM purchase_orders`)).rows.map(r => [r.a, r.b]));
    const sudahZ = no => { const k = String(no || '').toLowerCase(); return k && (poZ.has(k) || poZ.has(poPeta.get(k) || '')); };
    for (const r of zr) baris.push({ tanggal: D(r.receipt_date), jenis: 'Penerimaan', nomor: r.receipt_number, proyek: r.project_code, gudang: r.warehouse, qty: N(r.qty), satuan: r.unit, status: r.sumber === 'invoice' ? 'Zahir · Faktur' : 'Zahir · Receipt',
      ket: [r.po_number ? 'PO ' + r.po_number : (r.sumber === 'invoice' ? 'faktur langsung' : ''), r.vendor].filter(Boolean).join(' · '), dariPo: !!r.po_number });
    for (const r of gr.rows) { if (sudahZ(r.po_number)) continue; baris.push({ tanggal: D(r.date), jenis: 'Penerimaan', nomor: r.kode, proyek: r.project_code, gudang: r.warehouse, qty: r.qty, satuan: r.unit, status: 'CMS', ket: 'PO ' + r.po_number + (r.delivery_no ? ' · SJ ' + r.delivery_no : ''), dariPo: true }); }
    for (const r of mv.rows) baris.push({ tanggal: D(r.date), jenis: /pemakaian|pakai|keluar|out/i.test(r.type) ? 'Pemakaian' : r.type === 'Penerimaan' ? 'Penerimaan' : r.type, nomor: r.kode, proyek: r.project_code, gudang: r.warehouse, qty: Math.abs(r.qty), satuan: r.unit, status: '', ket: [r.reference, r.notes].filter(Boolean).join(' · ') });
    const urut = { RAB: 0, PR: 1, PO: 2, Penerimaan: 3, Pemakaian: 4 };
    baris.sort((a, b) => (a.tanggal || '9999').localeCompare(b.tanggal || '9999') || (urut[a.jenis] ?? 9) - (urut[b.jenis] ?? 9) || String(a.nomor).localeCompare(String(b.nomor)));
    const sum = f => Math.round(baris.filter(f).reduce((s, x) => s + N(x.qty), 0) * 10000) / 10000;
    const ringkas = {
      rab: sum(x => x.jenis === 'RAB'),
      pr: sum(x => x.jenis === 'PR' && !x.mati),
      po: sum(x => x.jenis === 'PO'),
      prBelumPo: sum(x => x.jenis === 'PR' && !x.mati && x.status !== 'PO Issued'),
      diterima: sum(x => x.jenis === 'Penerimaan'),
      dipakai: sum(x => x.jenis === 'Pemakaian'),
      stok: Math.round(stok.rows.reduce((s, x) => s + N(x.qty), 0) * 10000) / 10000,
      gudang: stok.rows.map(x => ({ gudang: x.warehouse, qty: x.qty, satuan: x.unit })),
      satuan: baris.find(x => x.satuan)?.satuan || stok.rows[0]?.unit || '',
    };
    ringkas.poBelumDiterima = Math.max(0, Math.round((ringkas.po - sum(x => x.jenis === 'Penerimaan' && x.dariPo)) * 10000) / 10000);
    return { material, kode, proyek, ringkas, baris };
  } finally { c.release(); }
}
module.exports = { pajakBaris, rekapInduk, turunanProyek, jejakBarang, SEBELUM, SESUDAH, HAPUS, rabUntuk, satu, rpS, infoTerima, terimaBarang, batalTerima, tingkatPerlu, PUTUSAN, daftarHal, HAL_MODUL, indeksPR, costing, costingGabung, hitungCosting, ringkasMenu, statusTender, infoBudget, ringkasBudget, nomorBerikut, cekPola, isiPola, ubahPO, hapusPO, rabDocs, rabDoc, simpanRabDoc, hapusRabDoc, AKTIF, SELESAI, itemsPR, totalPR, nilaiBaris, naikSaja, daftar, simpan, hapus, putuskan, terbitkanPO, gerakStok, dasbor, laporan, pengaturan, PENGATURAN_AWAL, catat, tambah, cariKode, ubahData, ambil, ambilModul, metrik, hariIni, N, bad };
