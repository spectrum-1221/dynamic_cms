'use strict';
// Cetak dokumen resmi: data per jenis dokumen (untuk template di public/dokumen.js), template buatan pengguna, dan kop perusahaan.
const db = require('./db');
const repo = require('./repo');
const L = require('./logika');
const D = require('./public/dokumen');
const { N, bad } = L;
const R2 = v => Math.round(N(v) * 100) / 100;

// ---- kop perusahaan (Pengaturan → Desain dokumen cetak) ----
async function kop(c) {
  const v = (await db.q(`SELECT v FROM pengaturan WHERE k = 'dok_kop'`)).rows[0]?.v || {};
  const set = await L.pengaturan(c || db);
  return { name: v.name || set.companyName || '', address: v.address || '', phone: v.phone || '', email: v.email || '', npwp: v.npwp || '', city: v.city || '', logo: v.logo || '' };
}
async function simpanKop(b, user) {
  const s = k => String(b?.[k] ?? '').trim();
  const logo = s('logo');
  if (logo && !/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(logo)) throw bad('Logo harus gambar PNG, JPG, GIF, WEBP, atau SVG.');
  if (logo.length > 700000) throw bad('Ukuran logo maksimal ±500 KB.');
  const v = { name: s('name').slice(0, 160), address: s('address').slice(0, 400), phone: s('phone').slice(0, 80), email: s('email').slice(0, 120), npwp: s('npwp').slice(0, 60), city: s('city').slice(0, 80), logo };
  await db.q(`INSERT INTO pengaturan (k, v) VALUES ('dok_kop', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [v]);
  await L.catat(db, user.nama, 'ubah kop dokumen cetak', 'settings');
  return v;
}

// ---- template buatan pengguna: { [jenis]: [{ id, nama, html, diubah, oleh }] }, pilih: { [jenis]: id } (template yang dipakai) ----
async function bacaTemplate() { const v = (await db.q(`SELECT v FROM pengaturan WHERE k = 'dok_template'`)).rows[0]?.v || {}; return { daftar: v.daftar || {}, pilih: v.pilih || {} }; }
async function tulisTemplate(v) { await db.q(`INSERT INTO pengaturan (k, v) VALUES ('dok_template', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [v]); }
async function simpanTemplate(jenis, b, user) {
  if (!D.JENIS[jenis]) throw bad('Jenis dokumen tidak dikenal.', 404);
  const v = await bacaTemplate(); const list = v.daftar[jenis] = v.daftar[jenis] || [];
  const nama = String(b?.nama || '').trim().slice(0, 80) || D.JENIS[jenis].nama;
  const html = D.bersihkan(b?.html); if (!html.trim()) throw bad('Template kosong.');
  let t = b?.id && b.id !== 'bawaan' ? list.find(x => x.id === b.id) : null;
  if (b?.id && b.id !== 'bawaan' && !t) throw bad('Template tidak ditemukan.', 404);
  if (!t) { if (list.length >= 20) throw bad('Maksimal 20 template per jenis dokumen.'); t = { id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }; list.push(t); }
  Object.assign(t, { nama, html, diubah: new Date().toISOString(), oleh: user.nama });
  if (b?.pakai !== false) v.pilih[jenis] = t.id;
  await tulisTemplate(v); await L.catat(db, user.nama, 'simpan template cetak', 'settings', jenis, nama);
  return { template: t, ...v };
}
async function hapusTemplate(jenis, id, user) {
  const v = await bacaTemplate(); const list = v.daftar[jenis] || []; const i = list.findIndex(x => x.id === id); if (i < 0) throw bad('Template tidak ditemukan.', 404);
  const [t] = list.splice(i, 1); if (v.pilih[jenis] === id) delete v.pilih[jenis];
  await tulisTemplate(v); await L.catat(db, user.nama, 'hapus template cetak', 'settings', jenis, t.nama); return v;
}
async function pakaiTemplate(jenis, id, user) {
  const v = await bacaTemplate(); if (id !== 'bawaan' && !(v.daftar[jenis] || []).some(x => x.id === id)) throw bad('Template tidak ditemukan.', 404);
  if (id === 'bawaan') delete v.pilih[jenis]; else v.pilih[jenis] = id; await tulisTemplate(v); return v;
}

// ---- tanda tangan otomatis dari Approval Center ----
const tglISO = v => !v ? '' : v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10);
async function ttdDari(c, ref, docType, pembuat, tglBuat) {
  const a = (await c.query(`SELECT * FROM approvals WHERE reference_id = $1 ${docType ? 'AND doc_type = ANY($2)' : ''} ORDER BY (status = 'Disetujui') DESC, id DESC LIMIT 1`, docType ? [ref, [].concat(docType)] : [ref])).rows[0];
  const riw = Array.isArray(a?.riwayat) ? a.riwayat.filter(x => x.setuju) : [];
  const akhir = a && a.status === 'Disetujui' ? { nama: a.decided_by || riw[riw.length - 1]?.oleh || '', tanggal: tglISO(a.decided_at) } : { nama: '', tanggal: '' };
  const periksa = riw.length > 1 ? { nama: riw[0].oleh || '', tanggal: riw[0].tanggal || '' } : { nama: '', tanggal: '' };
  return { dibuat: { nama: pembuat || a?.requester || '', tanggal: tglBuat || '' }, diperiksa: periksa, disetujui: akhir };
}

const MODUL_JENIS = { rab: 'rab', pr: 'procurement', po: 'po', spk: 'subkon', opname: 'subkon', bast: 'bast', invoice: 'termin', kuitansi: 'termin', kasbon: 'kasbon' };
const barisBeli = items => items.map((i, n) => { const dpp = L.nilaiBaris(i), tax = L.pajakBaris(i);
  return { no: n + 1, type: i.type === 'Jasa' ? 'Jasa' : 'Barang', code: i.itemCode || i.accountCode || '', name: i.material || '', qty: N(i.requestQty), unit: i.unit || '', price: N(i.unitPrice), discount: N(i.discount), tax_code: i.taxCode || '', tax: R2(tax), amount: R2(dpp) }; });

async function dataDok(jenis, id, user) {
  if (!D.JENIS[jenis]) throw bad('Jenis dokumen tidak dikenal.', 404);
  const c = await db.connect();
  try {
    const out = { company: await kop(c), printed: { date: L.hariIni(), user: user?.nama || '' } };
    const proyek = async kode => { const p = kode ? await L.cariKode(c, 'project', kode) : null; const d = p?.data || {}; return { code: kode || '', name: d.projectName || '', customer: d.customer || '', location: d.location || '', manager: d.manager || '' }; };
    if (jenis === 'rab') {
      const d = await L.rabDoc(String(id));
      const items = (d.items || []).map((x, n) => ({ no: n + 1, type: x.type || 'Barang', group: x.kelompok || x.type || '', code: x.type === 'Jasa' ? x.accountCode || x.itemCode || '' : x.itemCode || '', name: x.material || '', wbs: x.wbs || '', qty: N(x.budgetQty), unit: x.unit || '', price: N(x.unitPrice), tax_code: x.taxCode || '', tax: R2(x.taxAmount), amount: R2(x.budgetAmount) }));
      const sum = f => R2(items.filter(f).reduce((s, x) => s + x.amount, 0));
      Object.assign(out, { number: d.kode, date: d.date, description: d.description || '', items, item_count: items.length, total_goods: sum(x => x.type !== 'Jasa'), total_services: sum(x => x.type === 'Jasa'), subtotal: sum(() => true), tax_total: R2(items.reduce((s, x) => s + x.tax, 0)), project: await proyek(d.projectCode) });
      out.total = R2(out.subtotal + out.tax_total);
      out.ttd = await ttdDari(c, d.kode, ['Budget Revision', 'Material Budget Override'], d.oleh, tglISO(d.dibuat));
      return out;
    }
    if (jenis === 'pr' || jenis === 'po') {
      const r = await L.satu(c, 'procurement', id); const d = r.data;
      if (jenis === 'po' && !d.poNumber) throw bad(`${r.kode} belum menjadi PO.`);
      const items = barisBeli(jenis === 'pr' ? (d.prItems || L.itemsPR(d)) : L.itemsPR(d));
      const subtotal = R2(items.reduce((s, x) => s + x.amount, 0)), tax_total = R2(items.reduce((s, x) => s + x.tax, 0));
      Object.assign(out, jenis === 'pr'
        ? { number: r.kode, date: d.requestDate, needed_date: d.neededDate || '', requester: d.prRequester || d.requester || '', warehouse: d.prWarehouse || d.warehouse || '', vendor: { name: d.prVendor || d.vendor || '' }, rab: d.rabDoc || '', notes: d.notes || '', status: d.status }
        : { number: d.poNumber, date: d.poDate, pr_number: r.kode, zahir_number: d.zahirPoNumber || '', requester: d.requester || '', warehouse: d.warehouse || '', vendor: { name: d.vendor || '' }, notes: d.poNotes || '', status: d.status },
        { items, subtotal, tax_total, total: R2(subtotal + tax_total), project: await proyek(d.projectCode) });
      out.ttd = await ttdDari(c, r.kode, ['Purchase Request', 'Material Budget Override'], jenis === 'po' ? d.poBy || r.data.oleh : r.data.oleh, tglISO(r.data.dibuat));
      return out;
    }
    if (jenis === 'spk') {
      const r = await L.satu(c, 'subkon', id); const d = r.data;
      Object.assign(out, { number: r.kode, date: d.startDate || tglISO(d.dibuat), work: d.material || '', scope: d.scope || '', start_date: d.startDate || '', end_date: d.endDate || '', contract_value: N(d.contractValue), retention_pct: N(d.retensiPct), retention_value: R2(N(d.contractValue) * N(d.retensiPct) / 100), status: d.status, vendor: { name: d.vendor || '' }, project: await proyek(d.projectCode) });
      out.ttd = await ttdDari(c, r.kode, 'Subkontrak (SPK)', d.oleh, tglISO(d.dibuat)); return out;
    }
    if (jenis === 'opname') {
      const r = await L.satu(c, 'opname', id); const d = r.data; const s = (await L.cariKode(c, 'subkon', d.spkNo))?.data || {};
      Object.assign(out, { number: r.kode, date: d.date, spk_number: d.spkNo || '', work: s.material || '', contract_value: N(s.contractValue), progress_pct: N(d.progressPct), value: N(d.nilai), retention: N(d.retensi), paid: N(d.bayar), notes: d.notes || '', status: d.status, vendor: { name: s.vendor || '' }, project: await proyek(d.projectCode || s.projectCode) });
      out.ttd = await ttdDari(c, r.kode, 'Opname Subkon', d.oleh, tglISO(d.dibuat)); return out;
    }
    if (jenis === 'bast') {
      const r = await L.satu(c, 'bast', id); const d = r.data; const s = d.spkNo ? (await L.cariKode(c, 'subkon', d.spkNo))?.data || {} : {};
      const checklist = String(d.checklist || '').split(/\r?\n/).map(x => x.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean).map((text, n) => ({ no: n + 1, text }));
      Object.assign(out, { number: r.kode, type: d.jenis || '', date: d.date, spk_number: d.spkNo || '', owner: d.picOwner || '', pic: d.picContractor || '', retention_days: N(d.retentionDays), maintenance_start: d.maintenanceStart || '', maintenance_end: d.maintenanceEnd || '', retention_value: N(d.retentionAmount), notes: d.notes || '', status: d.status, checklist, vendor: { name: s.vendor || '' }, project: await proyek(d.projectCode) });
      out.ttd = await ttdDari(c, r.kode, null, d.oleh, tglISO(d.dibuat)); return out;
    }
    if (jenis === 'invoice' || jenis === 'kuitansi') {
      const r = await L.satu(c, 'termin', id); const d = r.data; const p = await proyek(d.projectCode); const pj = (await L.cariKode(c, 'project', d.projectCode))?.data || {};
      Object.assign(out, { number: r.kode, date: d.date, zahir_number: d.zahirInvoiceNo || '', type: d.jenis || '', progress_pct: N(d.progressPct), contract_value: N(pj.contractValue), gross: N(d.bruto), dp_deduction: N(d.potDp), retention_pct: N(d.retensiPct), retention: N(d.retensi), dpp: N(d.dpp), ppn_pct: N(d.ppnPct), ppn: N(d.ppn), total: N(d.tagihan), notes: d.notes || '', status: d.status, customer: { name: p.customer }, project: p });
      out.ttd = await ttdDari(c, r.kode, 'Progress Claim', d.oleh, tglISO(d.dibuat)); return out;
    }
    if (jenis === 'kasbon') {
      const r = await L.satu(c, 'kasbon', id); const d = r.data;
      Object.assign(out, { number: r.kode, date: d.date, requester: d.requester || '', category: d.category || '', description: d.description || '', account: d.accountCode || '', amount: N(d.amount), settled: N(d.settledAmount), return: ['Dipertanggungjawabkan', 'Selesai'].includes(d.status) ? Math.max(0, R2(N(d.amount) - N(d.settledAmount))) : N(d.returnAmount), settlement_date: d.settlementDate || '', settlement_notes: d.settlementNotes || '', status: d.status, project: await proyek(d.projectCode) });
      out.ttd = await ttdDari(c, r.kode, 'Kasbon Proyek', d.oleh, tglISO(d.dibuat)); return out;
    }
  } finally { c.release(); }
}

module.exports = { MODUL_JENIS, dataDok, kop, simpanKop, bacaTemplate, simpanTemplate, hapusTemplate, pakaiTemplate };
