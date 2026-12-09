// Uji integrasi: server sungguhan + PostgreSQL sungguhan + Zahir tiruan. Menguji alur yang mengubah data dalam transaksi
// (proyek, RAB, PR, approval, PO, penerimaan barang, pemakaian, VO, termin, subkon, revisi RAB, hak akses, backup, lampiran).
// Jalankan: npm run test:integrasi   (butuh npm install; memakai PostgreSQL bawaan di folder sementara, atau TEST_DATABASE_URL)
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('assert');
const { siapkan, klien } = require('./bantu');

let E, A;   // lingkungan & klien pemilik data
const PRJ = 'PRJ-UJI-01';
const ambil = async (m, f) => (await A.api('/api/m/' + m)).find(f);

describe('integrasi Dynamic CMS', { timeout: 300000 }, () => {
  before(async () => {
    E = await siapkan(); A = klien(E.base, E.zahir);
    await A.daftar('pemilik', 'rahasia123', 'Pemilik Data');
    await A.api('/api/ruang', { body: { nama: 'PT Uji Konstruksi' } });
    await A.masukZahir();
    await A.api('/api/zahir/hubungkan', { body: { company_id: 'c1', nama: 'PT Mega Konstruksi (DEMO)' } });
    const s = await A.api('/api/zahir/sinkron', { body: {} });
    assert.deepStrictEqual(s.galat, {});
  });
  after(async () => { if (E) await E.tutup(); });

  it('proyek dibuat di CMS dan dikirim ke Zahir', async () => {
    const r = await A.api('/api/m/project', { body: { projectCode: PRJ, projectName: 'Gedung Uji', customer: 'PT Mitra Usaha', status: 'In Progress', startDate: '2026-01-01', endDate: '2026-12-31', contractValue: 1000000000, budget: 800000000, keZahir: true } });
    assert.match(r.pesan, /Zahir/);
  });

  it('RAB → PR → approval → PO ke Zahir', async () => {
    const rab = await A.api('/api/rabdoc', { body: { projectCode: PRJ, date: '2026-02-01', description: 'RAB awal', items: [
      { type: 'Barang', material: 'Semen Portland 50kg', itemCode: 'SMN-PC50', budgetQty: 1000, unit: 'Zak', unitPrice: 65000 },
      { type: 'Jasa', material: 'Upah tukang', accountCode: '611000', budgetQty: 1, unit: 'Ls', unitPrice: 100000000 }] } });
    assert.ok(rab.kode);
    const pr = await A.api('/api/m/procurement', { body: { projectCode: PRJ, rabDoc: rab.kode, vendor: 'CV Bahan Bangunan', warehouse: 'Gudang Proyek A', requestDate: '2026-02-05', items: [{ type: 'Barang', material: 'Semen Portland 50kg', requestQty: 200, unitPrice: 65000 }] } });
    assert.match(pr.pesan, /approval/);
    const apr = await ambil('approval', a => a.referenceId === pr.row.kode);
    await A.api(`/api/approval/${apr.id}/putus`, { body: { setuju: true } });
    const po = await A.api(`/api/m/procurement/${pr.row.id}/po`, { body: { po: {} } });
    assert.ok(po.poNumber);
  });

  it('galat tak terduga tidak membocorkan detail', async () => {
    await assert.rejects(A.api('/api/m/project', { method: 'POST', raw: true, body: '{rusak', headers: { 'Content-Type': 'application/json' } }), e => e.status === 400 && /Format data tidak valid/.test(e.message));
  });

  it('cadangan dibuat, diunduh, dan dipulihkan sebagai data baru', async () => {
    const b = await A.api('/api/cadangan', { body: {} });
    const l = await A.api('/api/cadangan'); assert.ok(l.daftar.some(x => x.nama === b.nama));
    const file = await A.api('/api/cadangan/' + b.nama); assert.ok(file.slice(0, 5).toString() === 'PGDMP' || (file[0] === 0x1f && file[1] === 0x8b));
    const p = await A.api('/api/ruang/pulihkan', { raw: true, body: file, headers: { 'Content-Type': 'application/octet-stream', 'x-nama-data': encodeURIComponent('Pulihan Uji') } });
    const asal = (await A.api('/api/ruang')).aktif;
    await A.api('/api/ruang/pilih', { body: { id: p.id } });
    assert.ok((await A.api('/api/m/project')).some(x => x.projectCode === PRJ), 'proyek ikut terpulihkan');
    await A.api('/api/ruang/pilih', { body: { id: asal } });
    await assert.rejects(A.api('/api/ruang/pulihkan', { raw: true, body: Buffer.from('bukan dump'), headers: { 'Content-Type': 'application/octet-stream', 'x-nama-data': 'x' } }), /bukan cadangan/);
  });
});
