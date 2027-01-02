// Fitur proyek tambahan di atas aturan inti (logika.js): Variation Order, termin/penagihan, subkontraktor (SPK + opname),
// riwayat revisi RAB, kurva S, dan lampiran file. Didaftarkan lewat kait SEBELUM / SESUDAH / HAPUS / PUTUSAN di logika.js,
// sehingga simpan/hapus/approval tetap satu transaksi PostgreSQL.
'use strict';
const L = require('./logika');
const db = require('./db');
const repo = require('./repo');
const { N, bad, hariIni, catat, tambah, ubahData, cariKode, metrik, rpS } = L;

const bulat = v => Math.round(N(v) * 100) / 100;
// ajukan (ulang) approval untuk dokumen: pengajuan lama yang masih menunggu dibatalkan
async function ajukan(c, { docType, ref, projectCode, amount, reason, user }) {
  await c.query(`UPDATE approvals SET status = 'Dibatalkan', decided_at = $2, decided_by = $3, decision_note = 'Dokumen diubah dan diajukan ulang', diubah = now() WHERE reference_id = $1 AND status = 'Menunggu'`, [ref, hariIni(), user.nama]);
  await tambah(c, 'approval', { docType, referenceId: ref, projectCode, requester: user.nama, amount: bulat(Math.abs(amount)), reason: String(reason || '').slice(0, 2000), createdAt: hariIni(), status: 'Menunggu' }, user.nama);
}
const batalPengajuan = (c, ref, user, ket) => c.query(`UPDATE approvals SET status = 'Dibatalkan', decided_at = $2, decided_by = $3, decision_note = $4, diubah = now() WHERE reference_id = $1 AND status = 'Menunggu'`, [ref, hariIni(), user.nama, ket]);
const kunciUbah = (lamaR, status, nama) => { if (lamaR && status.includes(lamaR.data.status)) throw bad(`${nama} ${lamaR.kode} sudah ${lamaR.data.status.toLowerCase()} sehingga tidak bisa diubah lagi.`); };

// ======================= Variation Order =======================
const tandaVO = d => d.voType === 'Pekerjaan kurang' ? -1 : 1;
L.SEBELUM.vo = async (c, d, lamaR) => {
  kunciUbah(lamaR, ['Disetujui'], 'VO');
  if (d.contractChange < 0 || d.costChange < 0) throw bad('Isi nilai perubahan sebagai angka positif; arah ditentukan jenis (tambah/kurang).');
  if (!d.contractChange && !d.costChange) throw bad('Isi perubahan nilai kontrak dan/atau estimasi biaya.');
  if (lamaR && lamaR.data.projectCode !== d.projectCode) throw bad('Proyek VO tidak bisa diganti.');
  d.status = 'Menunggu Approval';
};
L.SESUDAH.vo = async (c, row, lamaR, user) => {
  const s = tandaVO(row) > 0 ? '+' : '−';
  await ajukan(c, { docType: 'Variation Order', ref: row.kode, projectCode: row.projectCode, amount: Math.max(row.contractChange, row.costChange), user,
    reason: `${row.voType}: ${row.title}. Nilai kontrak ${s}${rpS(row.contractChange)}, estimasi biaya ${s}${rpS(row.costChange)}. ${row.reason || ''}` });
  return lamaR ? 'VO diubah dan diajukan ulang ke Approval Center.' : 'VO diajukan ke Approval Center.';
};
L.HAPUS.vo = async (c, r, user) => { if (r.data.status === 'Disetujui') throw bad(`VO ${r.kode} sudah disetujui dan sudah mengubah nilai proyek. Buat VO kebalikannya bila perlu dikoreksi.`); await batalPengajuan(c, r.kode, user, 'VO dihapus'); };
L.PUTUSAN.vo = async (c, a, setuju, user) => {
  if (a.docType !== 'Variation Order') return; const v = await cariKode(c, 'vo', a.referenceId, true); if (!v) return;
  await ubahData(c, 'vo', v.id, { ...v.data, status: setuju ? 'Disetujui' : 'Ditolak' }); if (!setuju) return;
  const p = await cariKode(c, 'project', v.data.projectCode, true); const t = tandaVO(v.data);
  const kontrak = N(p.data.contractValue) + t * N(v.data.contractChange), budget = N(p.data.budget) + t * N(v.data.costChange);
  if (kontrak < 0 || budget < 0) throw bad(`VO ${v.kode} membuat nilai kontrak/estimasi biaya proyek negatif.`);
  await c.query(`UPDATE projects SET contract_value = $2, budget = $3, diubah = now() WHERE id = $1`, [p.id, kontrak, budget]);
  await catat(c, user.nama, 'VO mengubah nilai proyek', 'project', p.kode, `${v.kode}: nilai kontrak ${rpS(p.data.contractValue)} → ${rpS(kontrak)}, estimasi biaya ${rpS(p.data.budget)} → ${rpS(budget)}. Kirim ulang proyek ke Zahir agar nilainya sama.`);
};

// ======================= Termin / penagihan =======================
// Uang muka  : bruto = kontrak × UM%.
// Progress   : bruto = kontrak × (progress kumulatif − progress termin sebelumnya); potongan UM = bruto × UM% (pengembalian uang muka proporsional);
//              retensi = bruto × retensi%. Pelunasan = progress 100%.
// Retensi    : pencairan semua retensi yang ditahan termin sebelumnya.
// DPP = bruto − potongan UM − retensi; PPN = DPP × PPN%; total tagihan = DPP + PPN.
const AKTIF_TERMIN = ['Menunggu Approval', 'Disetujui', 'Ditagih', 'Lunas'];
function hitungTermin(d, { kontrak, pctSebelum, umPct, retensiDitahan }) {
  let bruto = 0, potDp = 0, retensi = 0;
  if (d.jenis === 'Uang Muka') bruto = kontrak * N(d.dpPct) / 100;
  else if (d.jenis === 'Retensi') bruto = retensiDitahan;
  else { const pct = d.jenis === 'Pelunasan' ? 100 : N(d.progressPct); bruto = kontrak * (pct - pctSebelum) / 100; potDp = bruto * N(umPct) / 100; retensi = bruto * N(d.retensiPct) / 100; }
  bruto = bulat(bruto); potDp = bulat(potDp); retensi = bulat(retensi);
  const dpp = bulat(bruto - potDp - retensi), ppn = bulat(dpp * N(d.ppnPct) / 100);
  return { bruto, potDp, retensi, dpp, ppn, tagihan: bulat(dpp + ppn) };
}
async function konteksTermin(c, projectCode, kecuali) {
  const p = await cariKode(c, 'project', projectCode); if (!p) throw bad('Proyek belum terdaftar.');
  const lain = (await repo.fetchModul(c, 'termin', { projectCode })).filter(t => t.id !== String(kecuali || '') && AKTIF_TERMIN.includes(t.status));
  const um = lain.find(t => t.jenis === 'Uang Muka');
  return { kontrak: N(p.data.contractValue), lain, pctSebelum: lain.filter(t => ['Progress', 'Pelunasan'].includes(t.jenis)).reduce((m, t) => Math.max(m, t.jenis === 'Pelunasan' ? 100 : N(t.progressPct)), 0),
    umPct: um ? N(um.dpPct) : 0, retensiDitahan: bulat(lain.filter(t => t.jenis !== 'Retensi').reduce((s, t) => s + N(t.retensi), 0) - lain.filter(t => t.jenis === 'Retensi').reduce((s, t) => s + N(t.bruto), 0)) };
}
L.SEBELUM.termin = async (c, d, lamaR) => {
  kunciUbah(lamaR, ['Disetujui', 'Ditagih', 'Lunas'], 'Termin');
  for (const k of ['progressPct', 'dpPct', 'retensiPct', 'ppnPct']) if (d[k] < 0 || d[k] > 100) throw bad('Persentase harus 0–100.');
  const k = await konteksTermin(c, d.projectCode, lamaR?.id);
  if (!(k.kontrak > 0)) throw bad('Nilai kontrak proyek masih 0. Isi nilai kontrak di Project Management dulu.');
  if (d.jenis === 'Uang Muka') { if (!(d.dpPct > 0)) throw bad('Isi persentase uang muka.'); if (k.lain.some(t => t.jenis === 'Uang Muka')) throw bad('Proyek ini sudah punya termin uang muka.'); }
  if (d.jenis === 'Pelunasan') d.progressPct = 100;
  if (['Progress', 'Pelunasan'].includes(d.jenis) && !(d.progressPct > k.pctSebelum)) throw bad(`Progress kumulatif harus lebih besar dari termin sebelumnya (${k.pctSebelum}%).`);
  if (d.jenis === 'Retensi' && !(k.retensiDitahan > 0)) throw bad('Tidak ada retensi yang ditahan untuk dicairkan.');
  if (d.jenis !== 'Uang Muka') d.dpPct = k.umPct;   // potongan UM mengikuti termin uang muka
  Object.assign(d, hitungTermin(d, k)); d.status = 'Menunggu Approval';
};
L.SESUDAH.termin = async (c, row, lamaR, user) => {
  const fisik = (await c.query(`SELECT coalesce(max(actual_pct), 0)::float8 AS p FROM progress_reports WHERE project_code = $1`, [row.projectCode])).rows[0].p;
  const catatan = ['Progress', 'Pelunasan'].includes(row.jenis) && row.progressPct > fisik + 1e-9 ? ` PERHATIAN: klaim ${row.progressPct}% melebihi progress fisik tercatat ${fisik}%.` : '';
  await ajukan(c, { docType: 'Progress Claim', ref: row.kode, projectCode: row.projectCode, amount: row.tagihan, user, reason: `${row.jenis}${['Progress', 'Pelunasan'].includes(row.jenis) ? ' ' + row.progressPct + '%' : ''}: bruto ${rpS(row.bruto)}, tagihan ${rpS(row.tagihan)}.${catatan}` });
  return `Termin diajukan: total tagihan ${rpS(row.tagihan)}.${catatan}`;
};
L.HAPUS.termin = async (c, r, user) => { if (r.data.status !== 'Menunggu Approval' && r.data.status !== 'Ditolak') throw bad(`Termin ${r.kode} sudah ${r.data.status.toLowerCase()}, tidak bisa dihapus.`); await batalPengajuan(c, r.kode, user, 'Termin dihapus'); };
L.PUTUSAN.termin = async (c, a, setuju) => { if (a.docType !== 'Progress Claim') return; const t = await cariKode(c, 'termin', a.referenceId, true); if (t) await ubahData(c, 'termin', t.id, { ...t.data, status: setuju ? 'Disetujui' : 'Ditolak' }); };
async function statusTermin(id, status, user, zahir) {
  const c = await db.connect();
  try {
    await c.query('BEGIN'); const t = await L.satu(c, 'termin', id, true);
    const boleh = { Ditagih: ['Disetujui'], Lunas: ['Disetujui', 'Ditagih'] }[status];
    if (!boleh) throw bad('Status termin tidak dikenal.'); if (!boleh.includes(t.data.status)) throw bad(`Termin ${t.kode} berstatus ${t.data.status}; tidak bisa diubah menjadi ${status}.`);
    await ubahData(c, 'termin', t.id, { ...t.data, status, ...(zahir ? { zahirInvoiceId: zahir.id, zahirInvoiceNo: zahir.number } : {}) });
    await catat(c, user.nama, 'termin ' + status.toLowerCase(), 'termin', t.kode, zahir ? 'Faktur Zahir ' + zahir.number : '');
    await c.query('COMMIT'); return { pesan: `Termin ${t.kode} ${zahir ? 'dikirim ke Zahir sebagai faktur ' + zahir.number : 'ditandai ' + status.toLowerCase()}.` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// ======================= Subkontraktor: SPK & opname =======================
async function rabJasa(c, projectCode, material, kunci = true) {
  const r = (await c.query(`SELECT * FROM rab_items WHERE project_code = $1 AND type = 'Jasa' AND lower(material) = lower($2) ORDER BY id${kunci ? ' FOR UPDATE' : ''}`, [projectCode, material])).rows[0];
  if (!r) throw bad(`"${material}" bukan pos jasa di RAB proyek ${projectCode}. SPK harus mengikat pos jasa RAB.`);
  return repo.toLegacyRow('rab', repo.rowToDoc('rab', r));
}
const qtySetara = (nilai, rab) => N(rab.data.unitPrice) > 0 ? N(nilai) / N(rab.data.unitPrice) : 0;   // nilai rupiah → qty pos RAB
L.SEBELUM.subkon = async (c, d, lamaR, user, set) => {
  kunciUbah(lamaR, ['Aktif', 'Selesai'], 'SPK');
  if (!(d.contractValue > 0)) throw bad('Nilai SPK harus lebih dari 0.'); if (d.retensiPct < 0 || d.retensiPct > 100) throw bad('Retensi 0–100%.');
  const rab = await rabJasa(c, d.projectCode, d.material); d.material = rab.data.material; d.rabId = String(rab.id);
  const sisaNilai = metrik(rab.data, (await repo.fetchModul(c, 'procurement', { projectCode: d.projectCode }))).available * N(rab.data.unitPrice);
  d._lebih = d.contractValue > sisaNilai + 0.5 ? d.contractValue - sisaNilai : 0;
  if (d._lebih && set.strictBudget) throw bad(`Nilai SPK ${rpS(d.contractValue)} melebihi sisa budget pos "${d.material}" ${rpS(Math.max(0, sisaNilai))}.`);
  d.status = 'Menunggu Approval';
};
L.SESUDAH.subkon = async (c, row, lamaR, user, set, d) => {
  const lebih = d?._lebih || 0;
  await ajukan(c, { docType: 'Subkontrak (SPK)', ref: row.kode, projectCode: row.projectCode, amount: row.contractValue, user, reason: `SPK ${row.vendor} untuk "${row.material}" senilai ${rpS(row.contractValue)}.${lebih ? ` MELEBIHI sisa budget pos sebesar ${rpS(lebih)}.` : ''}` });
  return 'SPK diajukan ke Approval Center.' + (lebih ? ` Perhatian: melebihi sisa budget pos ${rpS(lebih)}.` : '');
};
L.HAPUS.subkon = async (c, r, user) => {
  if ((await c.query(`SELECT 1 FROM subcontract_opnames WHERE spk_kode = $1`, [r.kode])).rowCount) throw bad(`SPK ${r.kode} sudah punya opname. Hapus opnamenya dulu.`);
  if (r.data.status === 'Aktif') { const rab = await rabJasa(c, r.data.projectCode, r.data.material); await ubahData(c, 'rab', rab.id, { ...rab.data, committedQty: Math.max(0, N(rab.data.committedQty) - qtySetara(r.data.contractValue, rab)) }); }
  await batalPengajuan(c, r.kode, user, 'SPK dihapus');
};
L.PUTUSAN.subkon = async (c, a, setuju) => {
  if (a.docType !== 'Subkontrak (SPK)') return; const s = await cariKode(c, 'subkon', a.referenceId, true); if (!s) return;
  await ubahData(c, 'subkon', s.id, { ...s.data, status: setuju ? 'Aktif' : 'Ditolak' }); if (!setuju) return;
  const rab = await rabJasa(c, s.data.projectCode, s.data.material); await ubahData(c, 'rab', rab.id, { ...rab.data, committedQty: N(rab.data.committedQty) + qtySetara(s.data.contractValue, rab) });   // SPK = komitmen pos jasa
};
L.SEBELUM.opname = async (c, d, lamaR) => {
  kunciUbah(lamaR, ['Disetujui'], 'Opname');
  const s = await cariKode(c, 'subkon', d.spkNo); if (!s) throw bad('SPK tidak ditemukan.'); if (s.data.status !== 'Aktif') throw bad(`SPK ${s.kode} berstatus ${s.data.status}; opname hanya untuk SPK aktif (sudah disetujui).`);
  d.projectCode = s.data.projectCode;
  if (!(d.progressPct > 0 && d.progressPct <= 100)) throw bad('Progress kumulatif harus 1–100%.');
  const sebelum = (await c.query(`SELECT coalesce(max(progress_pct), 0)::float8 AS p FROM subcontract_opnames WHERE spk_kode = $1 AND status <> 'Ditolak' AND id <> $2`, [s.kode, Number(lamaR?.id) || 0])).rows[0].p;
  if (!(d.progressPct > sebelum)) throw bad(`Progress kumulatif harus lebih besar dari opname sebelumnya (${sebelum}%).`);
  d.nilai = bulat(N(s.data.contractValue) * (d.progressPct - sebelum) / 100); d.retensi = bulat(d.nilai * N(s.data.retensiPct) / 100); d.bayar = bulat(d.nilai - d.retensi); d.status = 'Menunggu Approval';
};
L.SESUDAH.opname = async (c, row, lamaR, user) => { await ajukan(c, { docType: 'Opname Subkon', ref: row.kode, projectCode: row.projectCode, amount: row.nilai, user, reason: `Opname ${row.spkNo} ${row.progressPct}%: nilai ${rpS(row.nilai)}, retensi ${rpS(row.retensi)}, dibayar ${rpS(row.bayar)}.` }); return `Opname diajukan: nilai ${rpS(row.nilai)}.`; };
L.HAPUS.opname = async (c, r, user) => { if (r.data.status === 'Disetujui') throw bad(`Opname ${r.kode} sudah disetujui dan menjadi biaya actual.`); await batalPengajuan(c, r.kode, user, 'Opname dihapus'); };
L.PUTUSAN.opname = async (c, a, setuju, user) => {
  if (a.docType !== 'Opname Subkon') return; const o = await cariKode(c, 'opname', a.referenceId, true); if (!o) return;
  if (!setuju) return void await ubahData(c, 'opname', o.id, { ...o.data, status: 'Ditolak' });
  const s = await cariKode(c, 'subkon', o.data.spkNo, true); const rab = await rabJasa(c, s.data.projectCode, s.data.material); const q = qtySetara(o.data.nilai, rab);
  await ubahData(c, 'rab', rab.id, { ...rab.data, committedQty: Math.max(0, N(rab.data.committedQty) - q), actualQty: N(rab.data.actualQty) + q });   // komitmen SPK → actual
  const biaya = await tambah(c, 'cost', { projectCode: s.data.projectCode, costCode: rab.data.accountCode || 'SUBKON', accountCode: rab.data.accountCode || '', description: `${o.kode} · opname ${s.kode} ${o.data.progressPct}% · ${s.data.vendor}`, costType: 'Actual', amount: o.data.nilai, date: o.data.date || hariIni(), status: 'Posted', source: 'Opname Subkon', rabLine: String(rab.id) }, user.nama);
  await ubahData(c, 'opname', o.id, { ...o.data, status: 'Disetujui', costKode: biaya.kode });
  if (N(o.data.progressPct) >= 100) await ubahData(c, 'subkon', s.id, { ...s.data, status: 'Selesai' });
};

// ======================= Revisi RAB =======================
// dipanggil simpanRabDoc sebelum baris diubah: potret isi lama menjadi revisi ke-n (0 = RAB awal)
async function potretRab(c, kode, alasan, user) {
  const baris = (await c.query(`SELECT * FROM rab_items WHERE rab_doc = $1 ORDER BY line, id`, [kode])).rows.map(r => repo.rowToDoc('rab', r))
    .map(r => ({ id: r.id, type: r.type, itemCode: r.itemCode, material: r.material, accountCode: r.accountCode, wbs: r.wbs, budgetQty: r.budgetQty, unit: r.unit, unitPrice: r.unitPrice }));
  const n = (await c.query(`SELECT coalesce(max(revisi), -1) + 1 AS n FROM rab_revisions WHERE rab_doc = $1`, [kode])).rows[0].n;
  await c.query(`INSERT INTO rab_revisions (rab_doc, revisi, date, alasan, total, lines, oleh) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [kode, n, hariIni(), String(alasan || '').slice(0, 1000), baris.reduce((s, b) => s + b.budgetQty * b.unitPrice, 0), JSON.stringify(baris), user.nama]);
  return n;
}
async function revisiRab(kode) {
  const r = (await db.q(`SELECT * FROM rab_revisions WHERE rab_doc = $1 ORDER BY revisi`, [kode])).rows;
  return r.map(x => ({ revisi: x.revisi, date: x.date || '', alasan: x.alasan, total: N(x.total), oleh: x.oleh, dibuat: x.dibuat, lines: x.lines }));
}

// ======================= Kurva S =======================
// Progress fisik proyek per tanggal pengukuran: tiap paket pekerjaan (WBS) memakai pengukuran terakhirnya, dibobot nilai RAB WBS itu
// (paket tanpa padanan WBS di RAB dibobot rata). Kurva biaya: actual kumulatif per bulan ÷ estimasi biaya.
function hitungKurvaS(progress, rab, biaya, proyek) {
  const nilaiWbs = {}; for (const r of rab) { const k = String(r.wbs || '').trim().toLowerCase(); if (k) nilaiWbs[k] = (nilaiWbs[k] || 0) + N(r.budgetQty) * N(r.unitPrice); }
  const paket = [...new Set(progress.map(p => String(p.workPackage || '').trim()))];
  const totalNilai = paket.reduce((s, w) => s + (nilaiWbs[w.toLowerCase()] || 0), 0);
  const bobot = Object.fromEntries(paket.map(w => [w, totalNilai > 0 && nilaiWbs[w.toLowerCase()] ? nilaiWbs[w.toLowerCase()] / totalNilai : totalNilai > 0 ? 0 : 1 / paket.length]));
  const sisa = 1 - Object.values(bobot).reduce((a, b) => a + b, 0), tanpa = paket.filter(w => !bobot[w]);   // paket tanpa nilai RAB berbagi sisa bobot
  for (const w of tanpa) bobot[w] = sisa > 1e-9 ? sisa / tanpa.length : 0;
  const tgl = [...new Set(progress.map(p => p.date).filter(Boolean))].sort();
  const titik = tgl.map(t => { let rencana = 0, aktual = 0; for (const w of paket) { const x = progress.filter(p => String(p.workPackage || '').trim() === w && p.date && p.date <= t).sort((a, b) => a.date.localeCompare(b.date)).pop(); if (x) { rencana += bobot[w] * N(x.planPct); aktual += bobot[w] * N(x.actualPct); } } return { tanggal: t, rencana: bulat(rencana), aktual: bulat(aktual) }; });
  const budget = N(proyek.budget) || rab.reduce((s, r) => s + N(r.budgetQty) * N(r.unitPrice), 0);
  const per = {}; for (const b of biaya) { const k = String(b.date || '').slice(0, 7); if (k) per[k] = (per[k] || 0) + N(b.amount); }
  let kum = 0; const biayaKurva = Object.keys(per).sort().map(k => { kum += per[k]; return { bulan: k, nilai: bulat(kum), pct: budget ? bulat(kum / budget * 100) : 0 }; });
  // garis waktu: % waktu berjalan dari tanggal mulai ke selesai (acuan bila rencana belum diisi)
  const waktu = proyek.startDate && proyek.endDate ? tgl.map(t => ({ tanggal: t, pct: bulat(Math.min(100, Math.max(0, (Date.parse(t) - Date.parse(proyek.startDate)) / (Date.parse(proyek.endDate) - Date.parse(proyek.startDate)) * 100))) })) : [];
  return { paket: paket.map(w => ({ nama: w, bobot: bulat(bobot[w] * 100) })), titik, biaya: biayaKurva, waktu, budget };
}
async function kurvaS(projectCode) {
  const c = await db.connect();
  try {
    const p = await cariKode(c, 'project', projectCode); if (!p) throw bad('Proyek tidak ditemukan.', 404);
    const [progress, rab] = [await repo.fetchModul(c, 'progress', { projectCode }), await repo.fetchModul(c, 'rab', { projectCode })];
    const biaya = (await c.query(`SELECT date, amount FROM project_costs WHERE project_code = $1 AND cost_type = 'Actual' AND status <> 'Cancelled'`, [projectCode])).rows.map(r => ({ date: r.date, amount: N(r.amount) }));
    return { proyek: { kode: p.kode, nama: p.data.projectName, mulai: p.data.startDate, selesai: p.data.endDate }, ...hitungKurvaS(progress, rab, biaya, p.data) };
  } finally { c.release(); }
}

// ======================= Lampiran =======================
const LAMPIRAN_MODUL = ['tender', 'project', 'vo', 'procurement', 'site', 'subkon', 'opname', 'termin', 'progress', 'cost', 'kasbon', 'bast', 'alat', 'hse', 'penerimaan'];
const MAKS_LAMPIRAN = 15 * 1024 * 1024;
async function daftarLampiran(modul, ref) { return (await db.q(`SELECT id, nama, mime, ukuran, dibuat, oleh FROM lampiran WHERE modul = $1 AND ref = $2 ORDER BY id`, [modul, ref])).rows.map(x => ({ ...x, id: String(x.id) })); }
async function simpanLampiran(modul, ref, nama, mime, isi, user) {
  if (!LAMPIRAN_MODUL.includes(modul)) throw bad('Modul ini tidak mendukung lampiran.');
  const tbl = modul === 'penerimaan' ? 'goods_receipts' : repo.MODUL_TBL[modul];
  if (!tbl || !(await db.q(`SELECT 1 FROM ${tbl} WHERE kode = $1`, [ref])).rowCount) throw bad('Dokumen tidak ditemukan.', 404);
  if (!isi?.length) throw bad('File kosong.'); if (isi.length > MAKS_LAMPIRAN) throw bad('Ukuran file maksimal 15 MB.');
  nama = String(nama || 'lampiran').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 200) || 'lampiran';
  mime = /^[\w.+-]+\/[\w.+-]+$/.test(mime || '') ? mime : 'application/octet-stream';
  const r = (await db.q(`INSERT INTO lampiran (modul, ref, nama, mime, ukuran, isi, oleh) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [modul, ref, nama, mime, isi.length, isi, user.nama])).rows[0];
  await catat(null, user.nama, 'tambah lampiran', modul, ref, nama); return { id: String(r.id), pesan: `${nama} dilampirkan.` };
}
async function ambilLampiran(id) { const r = (await db.q(`SELECT * FROM lampiran WHERE id = $1`, [Number(id) || 0])).rows[0]; if (!r) throw bad('Lampiran tidak ditemukan.', 404); return r; }
async function hapusLampiran(id, user) { const r = await ambilLampiran(id); await db.q(`DELETE FROM lampiran WHERE id = $1`, [r.id]); await catat(null, user.nama, 'hapus lampiran', r.modul, r.ref, r.nama); return r; }

// ======================= 1a. Kasbon / Petty Cash Proyek =======================
function hitungSettlementKasbon(amount, settledAmount) {
  const a = bulat(N(amount)), s = bulat(N(settledAmount));
  if (!(a > 0)) throw bad('Nominal kasbon harus lebih dari 0.');
  if (s < 0) throw bad('Realisasi nota tidak boleh negatif.');
  return { settledAmount: s, returnAmount: Math.max(0, bulat(a - s)), excessAmount: Math.max(0, bulat(s - a)) };
}
L.SEBELUM.kasbon = async (c, d, lamaR) => {
  kunciUbah(lamaR, ['Disetujui', 'Dicairkan', 'Dipertanggungjawabkan', 'Selesai'], 'Kasbon');
  if (!(d.amount > 0)) throw bad('Nominal kasbon harus lebih dari 0.');
  d.settledAmount = 0; d.returnAmount = 0; d.status = 'Menunggu Approval';
};
L.SESUDAH.kasbon = async (c, row, lamaR, user) => {
  await ajukan(c, { docType: 'Kasbon Proyek', ref: row.kode, projectCode: row.projectCode, amount: row.amount, user, reason: `${row.category} (${row.requester}): ${row.description}` });
  return lamaR ? 'Kasbon diubah dan diajukan ulang ke Approval Center.' : 'Kasbon diajukan ke Approval Center.';
};
L.HAPUS.kasbon = async (c, r, user) => {
  if (['Dicairkan', 'Dipertanggungjawabkan', 'Selesai'].includes(r.data.status) || r.data.costKode) throw bad(`Kasbon ${r.kode} sudah ${r.data.status.toLowerCase()}, tidak bisa dihapus.`);
  await batalPengajuan(c, r.kode, user, 'Kasbon dihapus');
};
L.PUTUSAN.kasbon = async (c, a, setuju) => {
  if (a.docType !== 'Kasbon Proyek') return;
  const k = await cariKode(c, 'kasbon', a.referenceId, true);
  if (k) await ubahData(c, 'kasbon', k.id, { ...k.data, status: setuju ? 'Disetujui' : 'Ditolak' });
};
async function cairkanKasbon(id, user) {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const r = await L.satu(c, 'kasbon', id, true);
    if (r.data.status !== 'Disetujui') throw bad(`Kasbon ${r.kode} berstatus ${r.data.status}; hanya kasbon yang sudah disetujui yang bisa dicairkan.`);
    await ubahData(c, 'kasbon', r.id, { ...r.data, status: 'Dicairkan' });
    await catat(c, user.nama, 'cairkan kasbon', 'kasbon', r.kode, `${r.data.requester} · ${rpS(r.data.amount)}`);
    await c.query('COMMIT');
    return { pesan: `Kasbon ${r.kode} sebesar ${rpS(r.data.amount)} ditandai dicairkan.` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
async function settleKasbon(id, body, user) {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const r = await L.satu(c, 'kasbon', id, true);
    if (!['Disetujui', 'Dicairkan'].includes(r.data.status)) throw bad(`Kasbon ${r.kode} berstatus ${r.data.status}; settlement hanya untuk kasbon disetujui/dicairkan.`);
    if (r.data.costKode) throw bad(`Kasbon ${r.kode} sudah dipertanggungjawabkan (${r.data.costKode}).`);
    const calc = hitungSettlementKasbon(r.data.amount, body?.settledAmount);
    const tgl = /^\d{4}-\d{2}-\d{2}$/.test(body?.settlementDate || '') ? body.settlementDate : hariIni();
    const akun = String(body?.accountCode ?? r.data.accountCode ?? '').trim().slice(0, 60);
    const cat = String(body?.settlementNotes || '').trim().slice(0, 1000);
    let costKode = '';
    if (calc.settledAmount > 0) {
      const biaya = await tambah(c, 'cost', {
        projectCode: r.data.projectCode,
        costCode: akun || 'KASBON',
        accountCode: akun,
        description: `${r.kode} · ${r.data.category} · ${r.data.description}${cat ? ' (' + cat + ')' : ''}`.slice(0, 300),
        costType: 'Actual',
        amount: calc.settledAmount,
        date: tgl,
        status: 'Posted',
        source: 'Kasbon Proyek',
      }, user.nama);
      costKode = biaya.kode;
    }
    await ubahData(c, 'kasbon', r.id, { ...r.data, settledAmount: calc.settledAmount, returnAmount: calc.returnAmount, settlementDate: tgl, settlementNotes: cat, accountCode: akun, costKode, status: 'Selesai' });
    await catat(c, user.nama, 'settlement kasbon', 'kasbon', r.kode, `Realisasi ${rpS(calc.settledAmount)}, sisa kembali ${rpS(calc.returnAmount)}${costKode ? ' → ' + costKode : ''}`);
    await c.query('COMMIT');
    return { costKode, ...calc, pesan: `Pertanggungjawaban ${r.kode} disimpan: realisasi ${rpS(calc.settledAmount)}, sisa kembali ${rpS(calc.returnAmount)}${costKode ? ` (masuk biaya ${costKode})` : ''}.` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// ======================= 1b. Berita Acara & Masa Retensi (BAST / PHO–FHO) =======================
function hitungAkhirPemeliharaan(mulai, hari) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(mulai || '') || !(N(hari) > 0)) return '';
  const d = new Date(mulai + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + Math.trunc(N(hari)));
  return d.toISOString().slice(0, 10);
}
function statusRetensiBast(r, today = hariIni()) {
  if (r.status === 'Selesai (FHO)') return { daysLeft: null, retentionDue: 'Selesai' };
  if (!r.maintenanceEnd) return { daysLeft: null, retentionDue: '—' };
  const daysLeft = Math.round((Date.parse(r.maintenanceEnd) - Date.parse(today)) / 864e5);
  return { daysLeft, retentionDue: daysLeft <= 0 ? 'Jatuh Tempo' : daysLeft <= 14 ? `Segera (${daysLeft} hr)` : `Aktif (${daysLeft} hr)` };
}
L.SEBELUM.bast = async (c, d) => {
  if (!d.status) d.status = d.jenis === 'BAST 2 (FHO)' ? 'Selesai (FHO)' : 'BAST 1 (PHO)';
  if (N(d.retentionDays) < 0 || N(d.retentionAmount) < 0) throw bad('Durasi pemeliharaan dan nilai retensi tidak boleh negatif.');
  if (!d.maintenanceStart && d.jenis !== 'BAST 2 (FHO)') d.maintenanceStart = d.date || hariIni();
  if (!d.maintenanceEnd && d.maintenanceStart && N(d.retentionDays) > 0) d.maintenanceEnd = hitungAkhirPemeliharaan(d.maintenanceStart, d.retentionDays);
  if (d.jenis === 'BAST Subkon' && d.spkNo) {
    const s = await cariKode(c, 'subkon', d.spkNo);
    if (!s) throw bad(`SPK ${d.spkNo} tidak ditemukan.`);
    d.projectCode = s.data.projectCode;
  }
};

// ======================= 2a. Jadwal & Kurva S (Timeline Proyek) =======================
L.SEBELUM.jadwal = async (c, d) => {
  if (!d.status) d.status = 'Belum Mulai';
  if (N(d.weightPct) < 0 || N(d.weightPct) > 100) throw bad('Bobot (%) harus antara 0–100%.');
  if (N(d.planPct) < 0 || N(d.planPct) > 100 || N(d.actualPct) < 0 || N(d.actualPct) > 100) throw bad('Progress rencana & aktual harus antara 0–100%.');
  if (d.startDate && d.endDate && d.endDate < d.startDate) throw bad('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
  if (N(d.actualPct) >= 100 && d.status !== 'Selesai') d.status = 'Selesai';
};
async function tarikJadwalDariRab(projectCode, user) {
  if (!projectCode) throw bad('Pilih proyek terlebih dahulu.');
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const p = await cariKode(c, 'project', projectCode);
    if (!p) throw bad('Proyek tidak ditemukan.', 404);
    const rab = await repo.fetchModul(c, 'rab', { projectCode });
    if (!rab.length) throw bad(`Proyek ${projectCode} belum memiliki baris RAB.`);
    const ada = new Set((await repo.fetchModul(c, 'jadwal', { projectCode })).map(x => String(x.workPackage || '').trim().toLowerCase()));
    const grup = new Map();
    let totalRab = 0;
    for (const r of rab) {
      const k = String(r.wbs || r.material || 'Umum').trim();
      const val = N(r.budgetQty) * N(r.unitPrice);
      totalRab += val;
      grup.set(k, (grup.get(k) || 0) + val);
    }
    let ditambah = 0, dilewati = 0;
    const mulai = p.data.startDate || hariIni(), selesai = p.data.endDate || p.data.estFinishDate || hariIni();
    for (const [wbs, val] of grup) {
      if (ada.has(wbs.toLowerCase())) { dilewati++; continue; }
      const bobot = totalRab > 0 ? Math.round((val / totalRab) * 10000) / 100 : Math.round((100 / grup.size) * 100) / 100;
      await tambah(c, 'jadwal', {
        projectCode, workPackage: wbs, startDate: mulai, endDate: selesai < mulai ? mulai : selesai,
        weightPct: bobot, planPct: 0, actualPct: 0, pic: p.data.manager || '', status: 'Belum Mulai', notes: `Ditarik dari RAB (${rpS(val)})`,
      }, user.nama);
      ditambah++;
    }
    if (ditambah) await catat(c, user.nama, 'tarik jadwal dari RAB', 'jadwal', projectCode, `${ditambah} paket pekerjaan`);
    await c.query('COMMIT');
    return { ditambah, dilewati, pesan: ditambah ? `${ditambah} paket pekerjaan ditambahkan dari RAB${dilewati ? ` (${dilewati} sudah ada)` : ''}.` : 'Semua WBS dari RAB sudah ada di jadwal.' };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// ======================= 2b. Absensi & Upah Tukang / Mandor =======================
function hitungUpahAbsensi(d) {
  const hok = N(d.hok), dr = N(d.dailyRate), otH = N(d.overtimeHours), otR = N(d.overtimeRate), kasbon = N(d.kasbonDeduction);
  if (!(hok > 0)) throw bad('HOK harus lebih dari 0.');
  if (dr < 0 || otH < 0 || otR < 0 || kasbon < 0) throw bad('Upah, lembur, dan potongan kasbon tidak boleh negatif.');
  const grossWage = bulat(hok * dr + otH * otR);
  const netWage = Math.max(0, bulat(grossWage - kasbon));
  return { grossWage, netWage };
}
L.SEBELUM.absensi = async (c, d, lamaR) => {
  kunciUbah(lamaR, ['Dibayar'], 'Catatan absensi');
  if (!d.status) d.status = 'Draft';
  if (lamaR?.data?.costKode) throw bad(`Catatan absensi ${lamaR.kode} sudah diposting ke biaya proyek (${lamaR.data.costKode}).`);
  const { grossWage, netWage } = hitungUpahAbsensi(d);
  d.grossWage = grossWage; d.netWage = netWage;
};
L.HAPUS.absensi = async (c, r) => {
  if (r.data.status === 'Dibayar' || r.data.costKode) throw bad(`Catatan absensi ${r.kode} sudah dibayar / diposting ke biaya proyek (${r.data.costKode || ''}).`);
};
async function postBiayaAbsensi({ projectCode = '', ids = [] } = {}, user) {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const conds = [`status <> 'Dibayar'`, `cost_kode = ''`], params = [];
    if (projectCode) { params.push(String(projectCode)); conds.push(`project_code = $${params.length}`); }
    if (Array.isArray(ids) && ids.length) { params.push(ids.map(x => Number(x)).filter(Boolean)); conds.push(`id = ANY($${params.length})`); }
    const rows = (await c.query(`SELECT * FROM worker_attendances WHERE ${conds.join(' AND ')} FOR UPDATE`, params)).rows.map(r => repo.rowToDoc('absensi', r));
    if (!rows.length) throw bad('Tidak ada catatan absensi yang belum diposting ke biaya proyek.');
    const byProj = new Map();
    for (const r of rows) { const a = byProj.get(r.projectCode) || []; a.push(r); byProj.set(r.projectCode, a); }
    const hasil = [];
    for (const [pk, list] of byProj) {
      const total = bulat(list.reduce((s, r) => s + hitungUpahAbsensi(r).netWage, 0));
      const tglAkhir = list.map(r => r.date).filter(Boolean).sort().pop() || hariIni();
      const namaPekerja = [...new Set(list.map(r => r.workerName))].slice(0, 4).join(', ');
      let costKode = '';
      if (total > 0) {
        const biaya = await tambah(c, 'cost', {
          projectCode: pk, costCode: 'UPAH', accountCode: '',
          description: `Upah tukang/mandor (${list.length} catatan: ${namaPekerja})`.slice(0, 300),
          costType: 'Actual', amount: total, date: tglAkhir, status: 'Posted', source: 'Absensi & Upah',
        }, user.nama);
        costKode = biaya.kode;
      }
      for (const r of list) {
        const u = hitungUpahAbsensi(r);
        await ubahData(c, 'absensi', r.id, { ...r, ...u, status: 'Dibayar', costKode });
      }
      await catat(c, user.nama, 'posting upah ke biaya proyek', 'absensi', costKode || pk, `${pk}: ${list.length} catatan, total bersih ${rpS(total)}`);
      hasil.push({ projectCode: pk, count: list.length, total, costKode });
    }
    await c.query('COMMIT');
    return { hasil, pesan: `${rows.length} catatan upah diposting ke Project Costing (${hasil.map(h => `${h.projectCode}: ${rpS(h.total)}`).join('; ')}).` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// ======================= 2c. Alat Berat & Sewa Peralatan =======================
function hitungBiayaAlat(d) {
  const rate = N(d.rate), qty = N(d.usageQty);
  if (rate < 0 || qty < 0) throw bad('Tarif dan durasi alat tidak boleh negatif.');
  return { totalCost: bulat(rate * qty) };
}
L.SEBELUM.alat = async (c, d, lamaR) => {
  if (!d.status) d.status = 'Aktif Dipakai';
  if (lamaR?.data?.costKode && N(d.rate) * N(d.usageQty) !== N(lamaR.data.totalCost)) throw bad(`Alat ${lamaR.kode} sudah diposting biaya (${lamaR.data.costKode}); tarif/durasi terkunci.`);
  if (d.startDate && d.endDate && d.endDate < d.startDate) throw bad('Tanggal jatuh tempo/selesai sewa tidak boleh lebih awal dari tanggal mulai.');
  d.totalCost = hitungBiayaAlat(d).totalCost;
};
L.HAPUS.alat = async (c, r) => {
  if (r.data.costKode) throw bad(`Pemakaian alat ${r.kode} sudah dicatat ke biaya proyek (${r.data.costKode}), tidak bisa dihapus.`);
};
async function postBiayaAlat(id, user) {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const r = await L.satu(c, 'alat', id, true);
    if (r.data.costKode) throw bad(`Pemakaian alat ${r.kode} sudah dicatat ke biaya proyek (${r.data.costKode}).`);
    const total = hitungBiayaAlat(r.data).totalCost;
    if (!(total > 0)) throw bad('Total biaya alat harus lebih dari 0 untuk dicatat ke Project Costing.');
    const biaya = await tambah(c, 'cost', {
      projectCode: r.data.projectCode, costCode: 'ALAT', accountCode: '',
      description: `${r.kode} · ${r.data.equipmentName} (${r.data.ownership}${r.data.vendor ? ' · ' + r.data.vendor : ''}) ${r.data.usageQty} ${r.data.rateUnit}`.slice(0, 300),
      costType: 'Actual', amount: total, date: r.data.endDate || r.data.startDate || hariIni(), status: 'Posted', source: 'Sewa Peralatan',
    }, user.nama);
    await ubahData(c, 'alat', r.id, { ...r.data, totalCost: total, costKode: biaya.kode });
    await catat(c, user.nama, 'posting biaya alat', 'alat', r.kode, `${biaya.kode} · ${rpS(total)}`);
    await c.query('COMMIT');
    return { costKode: biaya.kode, amount: total, pesan: `Biaya alat ${r.kode} sebesar ${rpS(total)} dicatat ke Project Costing (${biaya.kode}).` };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// ======================= 2d. K3 / HSE & Inspeksi Lapangan =======================
L.SEBELUM.hse = async (c, d) => {
  if (!d.status) d.status = 'Open';
  if (N(d.participants) < 0) throw bad('Jumlah peserta tidak boleh negatif.');
};

// ======================= 1c. Cash Flow Proyek =======================
function kunciPeriodeCF(tglStr, granularity = 'bulan') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(tglStr || '').slice(0, 10))) return '';
  const s = String(tglStr).slice(0, 10);
  if (granularity !== 'minggu') return s.slice(0, 7);
  const d = new Date(s + 'T00:00:00Z');
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - (day - 1));
  return d.toISOString().slice(0, 10);
}
function hitungCashflow(all, { projectCode = '', granularity = 'bulan' } = {}) {
  const fProj = r => !projectCode || r.projectCode === projectCode;
  const transaksi = [];
  const tambahTrx = (tgl, arah, sifat, sumber, ref, pk, ket, nilai) => {
    const amt = bulat(N(nilai)); if (!(amt > 0)) return;
    const period = kunciPeriodeCF(tgl, granularity) || 'Tanpa Tgl';
    transaksi.push({ tanggal: tgl || '', period, arah, sifat, sumber, ref, projectCode: pk, ket, nilai: amt });
  };
  // Uang masuk dari Termin & Penagihan
  for (const t of (all.termin || []).filter(fProj)) {
    if (['Ditolak', 'Dibatalkan', 'Menunggu Approval'].includes(t.status)) continue;
    const st = t.status === 'Lunas' ? 'Aktual' : 'Rencana';
    tambahTrx(t.date || String(t.dibuat || '').slice(0, 10), 'masuk', st, 'Termin', t.kode, t.projectCode, `${t.jenis}${t.progressPct ? ' ' + t.progressPct + '%' : ''} (${t.status})`, t.tagihan);
  }
  // Uang keluar aktual: dari Project Costing (sudah termasuk BAPP Jasa, Opname Subkon, Kasbon Selesai, Upah Dibayar, Sewa Alat Terposting, Material, & GL Zahir)
  for (const c of (all.cost || []).filter(fProj)) {
    if (c.status === 'Cancelled' || c.costType === 'Commitment') continue;
    tambahTrx(c.date || String(c.dibuat || '').slice(0, 10), 'keluar', c.costType === 'Accrual' ? 'Komitmen' : 'Aktual', c.source || 'Biaya Proyek', c.kode, c.projectCode, c.description, c.amount);
  }
  // Uang keluar komitmen / rencana belum aktual
  for (const p of (all.procurement || []).filter(fProj)) {
    if (p.status !== 'PO Issued') continue;
    const tot = L.totalPR(p);
    tambahTrx(p.poDate || p.requestDate, 'keluar', 'Komitmen', 'PO Terbit', p.poNumber || p.kode, p.projectCode, `PO ${p.vendor || ''}`, tot);
  }
  for (const k of (all.kasbon || []).filter(fProj)) {
    if (k.status !== 'Dicairkan') continue;
    tambahTrx(k.date, 'keluar', 'Komitmen', 'Kasbon Dicairkan', k.kode, k.projectCode, `${k.category}: ${k.description}`, k.amount);
  }
  for (const a of (all.absensi || []).filter(fProj)) {
    if (a.status === 'Dibayar' || a.costKode) continue;
    tambahTrx(a.date, 'keluar', 'Komitmen', 'Upah Belum Dibayar', a.kode, a.projectCode, `${a.workerName} (${a.role})`, a.netWage);
  }
  for (const al of (all.alat || []).filter(fProj)) {
    if (al.costKode || al.status === 'Maintenance') continue;
    tambahTrx(al.endDate || al.startDate, 'keluar', 'Komitmen', 'Sewa Alat', al.kode, al.projectCode, `${al.equipmentName} (${al.vendor || al.ownership})`, al.totalCost);
  }
  const byP = new Map();
  for (const x of transaksi) {
    const p = byP.get(x.period) || { period: x.period, masukAktual: 0, masukRencana: 0, keluarAktual: 0, keluarKomitmen: 0 };
    if (x.arah === 'masuk') { if (x.sifat === 'Aktual') p.masukAktual += x.nilai; else p.masukRencana += x.nilai; }
    else { if (x.sifat === 'Aktual') p.keluarAktual += x.nilai; else p.keluarKomitmen += x.nilai; }
    byP.set(x.period, p);
  }
  const periods = [...byP.values()].sort((a, b) => a.period === 'Tanpa Tgl' ? 1 : b.period === 'Tanpa Tgl' ? -1 : a.period.localeCompare(b.period));
  let kumAkt = 0, kumPro = 0;
  for (const p of periods) {
    p.masukAktual = bulat(p.masukAktual); p.masukRencana = bulat(p.masukRencana);
    p.keluarAktual = bulat(p.keluarAktual); p.keluarKomitmen = bulat(p.keluarKomitmen);
    p.masukTotal = bulat(p.masukAktual + p.masukRencana);
    p.keluarTotal = bulat(p.keluarAktual + p.keluarKomitmen);
    p.netAktual = bulat(p.masukAktual - p.keluarAktual);
    p.netProyeksi = bulat(p.masukTotal - p.keluarTotal);
    kumAkt = bulat(kumAkt + p.netAktual);
    kumPro = bulat(kumPro + p.netProyeksi);
    p.saldoAktual = kumAkt; p.saldoProyeksi = kumPro;
    p.defisit = p.saldoAktual < 0 || p.netProyeksi < 0;
  }
  const sum = f => bulat(periods.reduce((s, p) => s + f(p), 0));
  transaksi.sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)));
  return {
    granularity,
    projectCode,
    ringkas: {
      masukAktual: sum(p => p.masukAktual),
      masukRencana: sum(p => p.masukRencana),
      keluarAktual: sum(p => p.keluarAktual),
      keluarKomitmen: sum(p => p.keluarKomitmen),
      saldoAktual: periods.length ? periods[periods.length - 1].saldoAktual : 0,
      saldoProyeksi: periods.length ? periods[periods.length - 1].saldoProyeksi : 0,
      periodeDefisit: periods.filter(p => p.saldoAktual < 0 || p.saldoProyeksi < 0).length,
    },
    periode: periods,
    transaksi: transaksi.slice(0, 500),
  };
}
async function cashflow({ projectCode = '', granularity = 'bulan' } = {}) {
  const c = await db.connect();
  try {
    const all = await L.ambilModul(c, ['termin', 'cost', 'procurement', 'kasbon', 'absensi', 'alat'], projectCode);
    return hitungCashflow(all, { projectCode, granularity: granularity === 'minggu' ? 'minggu' : 'bulan' });
  } finally { c.release(); }
}

// ======================= 3b. Penerimaan Barang (Goods Receipt / Surat Jalan Proyek) =======================
async function penerimaanDaftar({ projectCode = '', q = '' } = {}) {
  const c = await db.connect();
  try {
    const rows = (await c.query(`
      SELECT g.id, g.kode, g.pr_id, g.po_number, g.project_code, g.date, g.warehouse, g.delivery_no, g.notes, g.dibuat, g.oleh,
             pr.vendor, pr.kode AS pr_kode,
             coalesce(json_agg(json_build_object('type', i.type, 'itemCode', i.item_code, 'material', i.material, 'qty', i.qty, 'unit', i.unit, 'unitPrice', i.unit_price) ORDER BY i.line_no) FILTER (WHERE i.id IS NOT NULL), '[]') AS items,
             (SELECT count(*)::int FROM lampiran l WHERE l.modul = 'penerimaan' AND l.ref = g.kode) AS lampiran_count
      FROM goods_receipts g
      JOIN purchase_requests pr ON pr.id = g.pr_id
      LEFT JOIN goods_receipt_items i ON i.gr_id = g.id
      GROUP BY g.id, pr.vendor, pr.kode
      ORDER BY g.date DESC NULLS LAST, g.id DESC`)).rows;
    const ql = String(q || '').trim().toLowerCase();
    const grns = rows.map(r => {
      const items = Array.isArray(r.items) ? r.items : [];
      return {
        id: String(r.id), kode: r.kode, grNo: r.kode, prId: String(r.pr_id), prKode: r.pr_kode, poNumber: r.po_number,
        projectCode: r.project_code, vendor: r.vendor || '', date: r.date ? String(r.date).slice(0, 10) : '',
        warehouse: r.warehouse || '', deliveryNo: r.delivery_no || '', notes: r.notes || '', oleh: r.oleh || '',
        itemSummary: items.map(x => `${x.material} (${N(x.qty)} ${x.unit || ''})`).join(', '),
        itemCount: items.length, totalQty: items.reduce((s, x) => s + N(x.qty), 0), items, lampiranCount: N(r.lampiran_count),
      };
    }).filter(r => (!projectCode || r.projectCode === projectCode) && (!ql || [r.kode, r.poNumber, r.prKode, r.projectCode, r.vendor, r.warehouse, r.deliveryNo, r.itemSummary, r.oleh].some(v => String(v || '').toLowerCase().includes(ql))));
    // PO yang belum lengkap penerimaannya
    const prs = await repo.fetchModul(c, 'procurement', { status: 'PO Issued' });
    const diterimaMap = new Map();
    for (const g of rows) {
      const cur = diterimaMap.get(String(g.pr_id)) || {};
      for (const it of (Array.isArray(g.items) ? g.items : [])) {
        const k = (it.type === 'Jasa' ? 'Jasa|' : 'Barang|') + String(it.material || '').toLowerCase();
        cur[k] = (cur[k] || 0) + N(it.qty);
      }
      diterimaMap.set(String(g.pr_id), cur);
    }
    const poMenunggu = prs.map(p => {
      const ter = diterimaMap.get(p.id) || {};
      const sisa = L.itemsPR(p).reduce((s, it) => s + Math.max(0, N(it.requestQty) - (ter[(it.type === 'Jasa' ? 'Jasa|' : 'Barang|') + String(it.material || '').toLowerCase()] || 0)), 0);
      return { prId: p.id, poNumber: p.poNumber || p.kode, prKode: p.kode, projectCode: p.projectCode, vendor: p.vendor, warehouse: p.warehouse, poDate: p.poDate || '', sisaQty: Math.round(sisa * 10000) / 10000 };
    }).filter(x => x.sisaQty > 1e-9);
    return { rows: grns, poMenunggu };
  } finally { c.release(); }
}

// ======================= 3a. Audit Trail / Log Aktivitas =======================
async function auditDaftar(o = {}) {
  const c = await db.connect();
  try {
    const p = [], w = [];
    const add = (sql, v) => { p.push(v); w.push(sql.replace('?', '$' + p.length)); };
    if (o.modul) add(`modul = ?`, String(o.modul));
    if (o.oleh) add(`oleh = ?`, String(o.oleh));
    if (o.ok === '1') w.push(`ok = true`);
    else if (o.ok === '0') w.push(`ok = false`);
    if (/^\d{4}-\d{2}-\d{2}$/.test(o.dari || '')) add(`waktu::date >= ?::date`, o.dari);
    if (/^\d{4}-\d{2}-\d{2}$/.test(o.sampai || '')) add(`waktu::date <= ?::date`, o.sampai);
    if (o.q) add(`x::text ILIKE ?`, '%' + String(o.q).replace(/[\\%_]/g, m => '\\' + m).slice(0, 100) + '%');
    const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
    const per = o.semua === '1' ? 10000 : Math.min(200, Math.max(10, Number(o.per) || 50)), hal = Math.max(1, Number(o.hal) || 1);
    const [rowsQ, totQ, statQ, modsQ, usersQ] = await Promise.all([
      c.query(`SELECT * FROM jejak x ${where} ORDER BY waktu DESC, id DESC LIMIT ${per} OFFSET ${(hal - 1) * per}`, p),
      c.query(`SELECT count(*)::int AS n FROM jejak x ${where}`, p),
      c.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE waktu::date = CURRENT_DATE)::int AS hari_ini, count(*) FILTER (WHERE NOT ok)::int AS gagal, count(DISTINCT nullif(oleh, ''))::int AS pengguna FROM jejak`),
      c.query(`SELECT DISTINCT modul FROM jejak WHERE modul IS NOT NULL AND modul <> '' ORDER BY 1`),
      c.query(`SELECT DISTINCT oleh FROM jejak WHERE oleh IS NOT NULL AND oleh <> '' ORDER BY 1`),
    ]);
    return {
      rows: rowsQ.rows, total: totQ.rows[0].n, hal, per,
      stat: statQ.rows[0], moduls: modsQ.rows.map(r => r.modul), users: usersQ.rows.map(r => r.oleh),
    };
  } finally { c.release(); }
}

module.exports = {
  hitungTermin, konteksTermin, statusTermin, potretRab, revisiRab, kurvaS, hitungKurvaS, daftarLampiran, simpanLampiran, ambilLampiran, hapusLampiran, LAMPIRAN_MODUL,
  hitungSettlementKasbon, cairkanKasbon, settleKasbon,
  hitungAkhirPemeliharaan, statusRetensiBast,
  tarikJadwalDariRab,
  hitungUpahAbsensi, postBiayaAbsensi,
  hitungBiayaAlat, postBiayaAlat,
  hitungCashflow, cashflow,
  penerimaanDaftar, auditDaftar,
};
