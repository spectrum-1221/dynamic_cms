// Impor tabel dari Excel (.xlsx), CSV, atau teks tab (tempel dari Excel) — tanpa pustaka tambahan.
// .xlsx = arsip zip berisi XML: dibaca langsung (central directory zip + inflate bawaan Node), sheet pertama saja.
// Dipakai untuk impor baris RAB: kolom dikenali dari judul (Uraian, Volume, Satuan, Harga satuan, Kode, Akun, WBS, Jenis).
'use strict';
const zlib = require('zlib');

// ---------- zip (cukup untuk file .xlsx; tanpa zip64/enkripsi) ----------
function bacaZip(buf) {
  let eocd = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw Object.assign(new Error('File bukan .xlsx yang valid (arsip zip tidak terbaca).'), { status: 400 });
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16); const out = new Map();
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const metode = buf.readUInt16LE(p + 10), ukuranZ = buf.readUInt32LE(p + 20), panjangNama = buf.readUInt16LE(p + 28), ekstra = buf.readUInt16LE(p + 30), komentar = buf.readUInt16LE(p + 32), lokal = buf.readUInt32LE(p + 42);
    const nama = buf.toString('utf8', p + 46, p + 46 + panjangNama);
    out.set(nama, () => { const mulai = lokal + 30 + buf.readUInt16LE(lokal + 26) + buf.readUInt16LE(lokal + 28); const data = buf.subarray(mulai, mulai + ukuranZ); return metode === 0 ? data : metode === 8 ? zlib.inflateRawSync(data) : (() => { throw Object.assign(new Error('Kompresi .xlsx tidak didukung.'), { status: 400 }); })(); });
    p += 46 + panjangNama + ekstra + komentar;
  }
  return out;
}
const entitas = s => s.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-f]+|#\d+);/gi, (m, e) => e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : e === 'amp' ? '&' : e[1] === 'x' || e[1] === 'X' ? String.fromCodePoint(parseInt(e.slice(2), 16)) : String.fromCodePoint(Number(e.slice(1))));
const teksT = xml => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => entitas(m[1])).join('');
const kolomKe = ref => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
function bacaXlsx(buf) {
  const z = bacaZip(buf); const isi = n => { const f = z.get(n); return f ? f().toString('utf8') : ''; };
  const ss = [...isi('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => teksT(m[1]));
  // sheet pertama menurut workbook.xml → relasi → path
  let path = 'xl/worksheets/sheet1.xml';
  const rid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(isi('xl/workbook.xml'))?.[1];
  if (rid) { const t = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(isi('xl/_rels/workbook.xml.rels')) || new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(isi('xl/_rels/workbook.xml.rels')); if (t) path = t[1].startsWith('/') ? t[1].slice(1) : 'xl/' + t[1].replace(/^\.\//, ''); }
  const xml = isi(path); if (!xml) throw Object.assign(new Error('Sheet pertama tidak ditemukan di file .xlsx.'), { status: 400 });
  const baris = [];
  for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const sel = [];
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const at = c[1], dalam = c[2] || ''; const ref = /\br="([A-Z]+\d+)"/.exec(at)?.[1]; const t = /\bt="(\w+)"/.exec(at)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(dalam)?.[1];
      let nilai = t === 's' ? ss[Number(v)] ?? '' : t === 'inlineStr' ? teksT(dalam) : t === 'b' ? v === '1' : v != null ? entitas(v) : '';
      if (!t || t === 'n') { const x = Number(nilai); if (nilai !== '' && Number.isFinite(x)) nilai = x; }
      sel[ref ? kolomKe(ref) : sel.length] = nilai;
    }
    baris.push(Array.from(sel, x => x ?? ''));
  }
  return baris;
}
// ---------- CSV / TSV ----------
function bacaTeks(teks) {
  teks = teks.replace(/^﻿/, ''); const baris1 = teks.split(/\r?\n/, 1)[0] || '';
  const pemisah = (baris1.match(/\t/g) || []).length ? '\t' : (baris1.match(/;/g) || []).length > (baris1.match(/,/g) || []).length ? ';' : ',';
  const out = []; let row = [], cell = '', kutip = false;
  for (let i = 0; i < teks.length; i++) {
    const ch = teks[i];
    if (kutip) { if (ch === '"' && teks[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') kutip = false; else cell += ch; continue; }
    if (ch === '"' && cell === '') kutip = true; else if (ch === pemisah) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && teks[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); out.push(row); }
  return out;
}
function bacaTabel(buf, nama = '') {
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) return bacaXlsx(buf);
  if (/\.xls$/i.test(nama) || (buf[0] === 0xd0 && buf[1] === 0xcf)) throw Object.assign(new Error('Format .xls lama belum didukung. Simpan ulang sebagai .xlsx atau CSV di Excel.'), { status: 400 });
  return bacaTeks(buf.toString('utf8'));
}
// angka gaya Indonesia (1.250.000,50) maupun internasional (1,250,000.50)
function angka(v) {
  if (typeof v === 'number') return v; let s = String(v ?? '').trim().replace(/^Rp\.?\s*/i, '').replace(/\s/g, ''); if (!s) return NaN;
  const titik = s.lastIndexOf('.'), koma = s.lastIndexOf(',');
  if (titik >= 0 && koma >= 0) s = titik > koma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  else if (koma >= 0) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  else if (titik >= 0 && /^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return Number(s);
}
// ---------- baris RAB ----------
const POLA = {
  material: /^(uraian|nama|nama barang|material|pekerjaan|uraian pekerjaan|deskripsi|item|barang|jasa)/i,
  qty: /^(vol|vol.|volume|qty|kuantitas|kuantiti|banyaknya)$/i,
  harga: /^(harga|harga satuan|hrg\.? sat(uan)?|unit price|price|harga sat\.?)/i,
  satuan: /^(sat|satuan|unit|uom)\.?$/i,
  kode: /^(kode|kode barang|kode item|item code|code|sku)$/i,
  akun: /^(akun|kode akun|account|coa|no\.? akun)$/i,
  wbs: /^(wbs|kelompok|bagian|divisi|pekerjaan induk|sub ?pekerjaan)$/i,
  jenis: /^(jenis|tipe|type|kategori)$/i,
};
function petakan(header) {
  const h = header.map(x => String(x ?? '').trim().replace(/\s+/g, ' ')); const peta = {};
  for (const [k, re] of Object.entries(POLA)) { const i = h.findIndex((x, j) => re.test(x) && !Object.values(peta).includes(j)); if (i >= 0) peta[k] = i; }
  return peta;
}
// tabel → baris RAB { type, itemCode, material, accountCode, wbs, budgetQty, unit, unitPrice } + peringatan
function barisRab(tabel) {
  let hi = -1, peta = null;
  for (let i = 0; i < Math.min(15, tabel.length); i++) { const p = petakan(tabel[i]); if (p.material != null && p.qty != null) { hi = i; peta = p; break; } }
  if (hi < 0) throw Object.assign(new Error('Judul kolom tidak dikenali. Baris judul harus memuat kolom "Uraian" (atau Nama/Material) dan "Volume" (atau Qty); kolom lain: Satuan, Harga satuan, Kode, Akun, WBS, Jenis.'), { status: 400 });
  const items = [], peringatan = []; let wbsAktif = '';
  for (let i = hi + 1; i < tabel.length; i++) {
    const r = tabel[i]; const sel = k => peta[k] != null ? r[peta[k]] : '';
    const material = String(sel('material') ?? '').trim(); const qty = angka(sel('qty')); const harga = peta.harga != null ? angka(sel('harga')) : 0;
    if (!material) continue;
    if (!(qty > 0)) { if (!/^(sub ?total|total|jumlah|grand total)/i.test(material)) wbsAktif = material.slice(0, 120); continue; }   // baris judul kelompok → WBS untuk baris di bawahnya
    const jenisT = String(sel('jenis') ?? ''), akun = String(sel('akun') ?? '').trim();
    const type = /jasa|upah|service|tenaga|sewa/i.test(jenisT) || (!jenisT && akun) ? 'Jasa' : 'Barang';
    if (!(harga >= 0)) peringatan.push(`Baris ${i + 1}: harga "${sel('harga')}" tidak terbaca, diisi 0.`);
    items.push({ type, itemCode: type === 'Barang' ? String(sel('kode') ?? '').trim().slice(0, 80) : '', material: material.slice(0, 200), accountCode: type === 'Jasa' ? akun.slice(0, 60) : '', wbs: String(sel('wbs') || wbsAktif || '').trim().slice(0, 120), budgetQty: qty, unit: String(sel('satuan') ?? '').trim().slice(0, 40), unitPrice: harga >= 0 ? harga : 0 });
  }
  if (!items.length) throw Object.assign(new Error('Tidak ada baris dengan uraian dan volume > 0.'), { status: 400 });
  if (items.length > 300) throw Object.assign(new Error(`File berisi ${items.length} baris; maksimal 300 baris per dokumen RAB. Pecah menjadi beberapa dokumen.`), { status: 400 });
  return { items, peringatan, kolom: Object.keys(peta) };
}
// ---------- impor banyak dokumen RAB sekaligus ----------
// Satu file berisi banyak dokumen: tiap baris membawa No. RAB (opsional) dan Kode Proyek. Baris dengan No. RAB sama = satu dokumen;
// tanpa No. RAB, baris dikelompokkan per proyek (+ tanggal + keterangan). Kolom baris sama dengan impor baris RAB.
const POLA_DOK = {
  rabNo: /^(no\.? ?rab|nomor rab|no\.? dokumen|nomor dokumen|rab no\.?)$/i,
  proyek: /^(proyek|kode proyek|project|project code|no\.? proyek)$/i,
  tanggal: /^(tanggal|tgl\.?|date|tanggal rab)$/i,
  keterangan: /^(keterangan|catatan|keterangan rab|description)$/i,
};
function petakanDok(header) {
  const h = header.map(x => String(x ?? '').trim().replace(/\s+/g, ' ')); const peta = {}, pakai = new Set();
  for (const [k, re] of [...Object.entries(POLA_DOK), ...Object.entries(POLA)]) { const i = h.findIndex((x, j) => re.test(x) && !pakai.has(j)); if (i >= 0) { peta[k] = i; pakai.add(i); } }
  return peta;
}
// tanggal: angka seri Excel, 2026-12-25, 25/12/2026, 25-12-2026 → YYYY-MM-DD ('' bila tidak terbaca)
function tanggalKe(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 86400000)); return d.toISOString().slice(0, 10); }
  const s = String(v).trim(); let m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(s))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}
function dokumenRab(tabel) {
  let hi = -1, peta = null;
  for (let i = 0; i < Math.min(15, tabel.length); i++) { const p = petakanDok(tabel[i]); if (p.material != null && p.qty != null) { hi = i; peta = p; break; } }
  if (hi < 0) throw Object.assign(new Error('Judul kolom tidak dikenali. Gunakan template impor RAB: kolom wajib "Kode Proyek", "Uraian" dan "Volume".'), { status: 400 });
  if (peta.proyek == null) throw Object.assign(new Error('Kolom "Kode Proyek" tidak ditemukan. Tiap baris harus menyebut proyeknya (lihat template impor RAB).'), { status: 400 });
  const docs = new Map(), peringatan = []; let akhir = null;
  for (let i = hi + 1; i < tabel.length; i++) {
    const r = tabel[i]; const sel = k => peta[k] != null ? r[peta[k]] : '';
    const material = String(sel('material') ?? '').trim(); if (!material && !String(sel('proyek') ?? '').trim()) continue;
    const proyek = String(sel('proyek') ?? '').trim() || (akhir ? akhir.projectCode : '');
    const rabNo = String(sel('rabNo') ?? '').trim() || (akhir && !String(sel('proyek') ?? '').trim() ? akhir.rabNo : '');
    if (!proyek) { peringatan.push(`Baris ${i + 1}: kode proyek kosong, dilewati.`); continue; }
    const tglMentah = sel('tanggal'), tgl = tanggalKe(tglMentah), ket = String(sel('keterangan') ?? '').trim();
    if (tglMentah !== '' && tglMentah != null && !tgl) peringatan.push(`Baris ${i + 1}: tanggal "${tglMentah}" tidak terbaca, memakai tanggal hari ini.`);
    const kunci = rabNo ? 'no:' + rabNo.toLowerCase() : 'p:' + proyek.toLowerCase() + '|' + (tgl || (akhir && akhir.projectCode === proyek ? akhir.date : '')) + '|' + (ket || (akhir && akhir.projectCode === proyek ? akhir.description : ''));
    let d = docs.get(kunci);
    if (!d) { d = { rabNo, projectCode: proyek, date: tgl, description: ket, items: [], baris: [], wbs: '' }; docs.set(kunci, d); }
    else { if (rabNo && d.projectCode.toLowerCase() !== proyek.toLowerCase()) peringatan.push(`Baris ${i + 1}: No. RAB ${rabNo} sudah dipakai untuk proyek ${d.projectCode}; baris ini ikut dokumen tersebut.`); if (!d.date && tgl) d.date = tgl; if (!d.description && ket) d.description = ket; }
    akhir = d;
    if (!material) continue;
    const qty = angka(sel('qty')); const harga = peta.harga != null ? angka(sel('harga')) : 0;
    if (!(qty > 0)) { if (!/^(sub ?total|total|jumlah|grand total)/i.test(material)) d.wbs = material.slice(0, 120); continue; }   // baris judul kelompok → WBS
    const jenisT = String(sel('jenis') ?? ''), akun = String(sel('akun') ?? '').trim();
    const type = /jasa|upah|service|tenaga|sewa/i.test(jenisT) || (!jenisT && akun) ? 'Jasa' : 'Barang';
    if (!(harga >= 0)) peringatan.push(`Baris ${i + 1}: harga "${sel('harga')}" tidak terbaca, diisi 0.`);
    d.items.push({ type, itemCode: type === 'Barang' ? String(sel('kode') ?? '').trim().slice(0, 80) : '', material: material.slice(0, 200), accountCode: type === 'Jasa' ? (akun || String(sel('kode') ?? '').trim()).slice(0, 60) : '', wbs: String(sel('wbs') || d.wbs || '').trim().slice(0, 120), budgetQty: qty, unit: String(sel('satuan') ?? '').trim().slice(0, 40), unitPrice: harga >= 0 ? harga : 0 });
    d.baris.push(i + 1);
  }
  const out = [...docs.values()].filter(d => d.items.length).map(({ wbs, ...d }) => d);
  if (!out.length) throw Object.assign(new Error('Tidak ada baris dengan kode proyek, uraian dan volume > 0.'), { status: 400 });
  if (out.length > 100) throw Object.assign(new Error(`File berisi ${out.length} dokumen RAB; maksimal 100 dokumen per impor.`), { status: 400 });
  for (const d of out) if (d.items.length > 300) throw Object.assign(new Error(`Dokumen ${d.rabNo || d.projectCode} berisi ${d.items.length} baris; maksimal 300 baris per dokumen RAB.`), { status: 400 });
  return { docs: out, peringatan, kolom: Object.keys(peta) };
}
// ---------- impor proyek (Project Management) ----------
// Satu baris = satu proyek. Kolom dikenali dari judul (template: /api/project/impor/template).
const POLA_PRJ = [
  ['projectCode', /^(kode|kode proyek|project code|no\.? proyek|nomor proyek)$/i],
  ['projectName', /^(nama|nama proyek|project name|proyek)$/i],
  ['customer', /^(pelanggan|customer|klien|client)$/i],
  ['manager', /^(manajer|manajer proyek|manager|project manager|pm)$/i],
  ['contactPerson', /^(contact person|cp|kontak|narahubung)$/i],
  ['projectType', /^(jenis|jenis kontraktor|tipe|jenis proyek)$/i],
  ['location', /^(lokasi|location|alamat)$/i],
  ['startDate', /^(tanggal mulai|tgl\.? mulai|mulai|start|start date)$/i],
  ['endDate', /^(tanggal selesai|tgl\.? selesai|selesai|finish|finish date|end date)$/i],
  ['estFinishDate', /^(estimasi selesai|est\.? selesai|perkiraan selesai|estimated finish( date)?)$/i],
  ['status', /^(status|status proyek)$/i],
  ['jobOrder', /^(job order)( \(ya\/tidak\))?$/i],
  ['orderNumber', /^(nomor order|no\.? order|order number)$/i],
  ['contractValue', /^(nilai kontrak|budget pendapatan|anggaran pendapatan|contract value|budget revenue)/i],
  ['budget', /^(estimasi biaya|budget|anggaran biaya|budget biaya|cost estimation)/i],
  ['isActive', /^(aktif|active)( \(ya\/tidak\))?$/i],
  ['isParent', /^(proyek induk|is parent)( \(ya\/tidak\))?$/i],
  ['parentCode', /^(kode induk|kode proyek induk|induk proyek|induk|parent|parent code)$/i],
];
const PRJ_TEKS = { projectCode: 60, projectName: 200, customer: 200, manager: 200, contactPerson: 200, projectType: 60, location: 300, status: 80, orderNumber: 80, parentCode: 60 };
// ya/tidak → boolean; '' → bawaan
function yaTidak(v, bawaan) {
  if (typeof v === 'boolean') return v; const s = String(v ?? '').trim().toLowerCase(); if (!s) return bawaan;
  if (/^(ya|y|yes|true|1|aktif|benar|v|x|✓)$/.test(s)) return true; if (/^(tidak|t|no|n|false|0|nonaktif|tidak aktif|salah|-)$/.test(s)) return false; return null;
}
// '2026-13-40' → '' (tanggal mustahil)
const tanggalSah = t => { if (!t) return ''; const d = new Date(t + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === t ? t : ''; };
function dokumenProyek(tabel) {
  let hi = -1, peta = null;
  for (let i = 0; i < Math.min(15, tabel.length); i++) {
    const h = tabel[i].map(x => String(x ?? '').trim().replace(/\s+/g, ' ')); const p = {}, pakai = new Set();
    for (const [k, re] of POLA_PRJ) { const j = h.findIndex((x, n) => re.test(x) && !pakai.has(n)); if (j >= 0) { p[k] = j; pakai.add(j); } }
    if (p.projectName != null) { hi = i; peta = p; break; }
  }
  if (hi < 0) throw Object.assign(new Error('Judul kolom tidak dikenali. Gunakan template impor proyek: kolom wajib "Nama Proyek", "Pelanggan", "Tanggal Mulai" dan "Status".'), { status: 400 });
  const rows = [], peringatan = [];
  for (let i = hi + 1; i < tabel.length; i++) {
    const r = tabel[i]; const sel = k => peta[k] != null ? r[peta[k]] : '';
    if (!r.some(v => String(v ?? '').trim())) continue;
    const d = {}, cat = [];
    for (const [k, max] of Object.entries(PRJ_TEKS)) d[k] = String(sel(k) ?? '').trim().slice(0, max);
    for (const k of ['startDate', 'endDate', 'estFinishDate']) { const m = sel(k); d[k] = tanggalSah(tanggalKe(m)); if (m !== '' && m != null && !d[k]) cat.push({ galat: true, teks: `Tanggal "${m}" tidak terbaca (pakai 25/12/2026 atau 2026-12-25).` }); }
    for (const k of ['contractValue', 'budget']) { const m = sel(k); const x = m === '' || m == null ? 0 : angka(m); if (!Number.isFinite(x)) cat.push({ galat: true, teks: `${k === 'budget' ? 'Estimasi biaya' : 'Nilai kontrak'} "${m}" bukan angka.` }); d[k] = Number.isFinite(x) ? x : 0; }
    for (const [k, bawaan, label] of [['jobOrder', false, 'Job order'], ['isActive', true, 'Aktif'], ['isParent', false, 'Proyek induk']]) { const b = yaTidak(sel(k), bawaan); if (b === null) cat.push({ galat: true, teks: `${label} "${sel(k)}" harus Ya atau Tidak.` }); d[k] = b === null ? bawaan : b; }
    rows.push({ baris: i + 1, data: d, cat });
  }
  if (!rows.length) throw Object.assign(new Error('Tidak ada baris proyek di file.'), { status: 400 });
  if (rows.length > 500) throw Object.assign(new Error(`File berisi ${rows.length} proyek; maksimal 500 proyek per impor.`), { status: 400 });
  return { rows, peringatan, kolom: Object.keys(peta) };
}
module.exports = { bacaZip, bacaXlsx, bacaTeks, bacaTabel, angka, petakan, barisRab, dokumenRab, tanggalKe, dokumenProyek, yaTidak };
