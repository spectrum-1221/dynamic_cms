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
const LAMPIRAN_MODUL = ['tender', 'project', 'vo', 'procurement', 'site', 'subkon', 'opname', 'termin', 'progress', 'cost'];
const MAKS_LAMPIRAN = 15 * 1024 * 1024;
async function daftarLampiran(modul, ref) { return (await db.q(`SELECT id, nama, mime, ukuran, dibuat, oleh FROM lampiran WHERE modul = $1 AND ref = $2 ORDER BY id`, [modul, ref])).rows.map(x => ({ ...x, id: String(x.id) })); }
async function simpanLampiran(modul, ref, nama, mime, isi, user) {
  if (!LAMPIRAN_MODUL.includes(modul)) throw bad('Modul ini tidak mendukung lampiran.');
  const tbl = repo.MODUL_TBL[modul]; if (!(await db.q(`SELECT 1 FROM ${tbl} WHERE kode = $1`, [ref])).rowCount) throw bad('Dokumen tidak ditemukan.', 404);
  if (!isi?.length) throw bad('File kosong.'); if (isi.length > MAKS_LAMPIRAN) throw bad('Ukuran file maksimal 15 MB.');
  nama = String(nama || 'lampiran').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 200) || 'lampiran';
  mime = /^[\w.+-]+\/[\w.+-]+$/.test(mime || '') ? mime : 'application/octet-stream';
  const r = (await db.q(`INSERT INTO lampiran (modul, ref, nama, mime, ukuran, isi, oleh) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [modul, ref, nama, mime, isi.length, isi, user.nama])).rows[0];
  await catat(null, user.nama, 'tambah lampiran', modul, ref, nama); return { id: String(r.id), pesan: `${nama} dilampirkan.` };
}
async function ambilLampiran(id) { const r = (await db.q(`SELECT * FROM lampiran WHERE id = $1`, [Number(id) || 0])).rows[0]; if (!r) throw bad('Lampiran tidak ditemukan.', 404); return r; }
async function hapusLampiran(id, user) { const r = await ambilLampiran(id); await db.q(`DELETE FROM lampiran WHERE id = $1`, [r.id]); await catat(null, user.nama, 'hapus lampiran', r.modul, r.ref, r.nama); return r; }

module.exports = { hitungTermin, konteksTermin, statusTermin, potretRab, revisiRab, kurvaS, hitungKurvaS, daftarLampiran, simpanLampiran, ambilLampiran, hapusLampiran, LAMPIRAN_MODUL };
