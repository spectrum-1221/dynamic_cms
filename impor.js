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
module.exports = { bacaZip, bacaXlsx, bacaTeks, bacaTabel, angka, petakan, barisRab };
