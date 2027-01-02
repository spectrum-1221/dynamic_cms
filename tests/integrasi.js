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
    // tanpa layar registrasi di awal: langsung daftar & buat data CMS; data baru berstatus Trial 30 hari
    await A.daftar('pemilik', 'rahasia123', 'Pemilik Data');
    await A.api('/api/ruang', { body: { nama: 'PT Uji Konstruksi' } });
    const lic = await A.api('/api/lisensi'); assert.deepStrictEqual([lic.status, lic.aktif, lic.sisaHari], ['trial', true, 30]);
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

  it('proyek induk → sub-proyek, RAB induk → sub-RAB, rekap, dan parent ke Zahir', async () => {
    const dasar = { customer: 'PT Mitra Usaha', status: 'In Progress', startDate: '2026-01-01' };
    const ind = await A.api('/api/m/project', { body: { ...dasar, projectCode: 'PRJ-INDUK', projectName: 'Kawasan Induk', isParent: true, budget: 500000000, contractValue: 700000000 } });
    await assert.rejects(A.api('/api/m/project', { body: { ...dasar, projectCode: 'PRJ-SALAH', projectName: 'x', parentCode: PRJ } }), /belum ditandai sebagai proyek induk/);
    const sub = await A.api('/api/m/project', { body: { ...dasar, projectCode: 'PRJ-SUB-1', projectName: 'Blok A', parentCode: 'PRJ-INDUK', budget: 200000000, contractValue: 300000000 } });
    assert.strictEqual(sub.row.parentCode, 'PRJ-INDUK');
    await assert.rejects(A.api('/api/m/project/' + ind.row.id, { method: 'PUT', body: { ...dasar, projectName: 'Kawasan Induk', isParent: false, alasan: 'uji' } }), /masih menjadi induk 1 sub-proyek/);
    await assert.rejects(A.api('/api/m/project/' + ind.row.id, { method: 'PUT', body: { ...dasar, projectName: 'Kawasan Induk', isParent: true, parentCode: 'PRJ-SUB-1', alasan: 'uji' } }), /belum ditandai|sub-proyek dari/);
    await assert.rejects(A.api('/api/m/project/' + ind.row.id, { method: 'DELETE' }), /masih menjadi induk/);
    // RAB induk di proyek induk, sub-RAB di sub-proyek
    const rI = await A.api('/api/rabdoc', { body: { projectCode: 'PRJ-INDUK', date: '2026-01-05', description: 'RAB kawasan', items: [{ type: 'Jasa', material: 'Manajemen kawasan', accountCode: '611000', budgetQty: 1, unit: 'Ls', unitPrice: 10000000 }] } });
    await assert.rejects(A.api('/api/rabdoc', { body: { projectCode: PRJ, date: '2026-01-06', parentRab: rI.kode, items: [{ type: 'Jasa', material: 'x', accountCode: '611000', budgetQty: 1, unit: 'Ls', unitPrice: 1 }] } }), /milik proyek PRJ-INDUK/);
    const rS = await A.api('/api/rabdoc', { body: { projectCode: 'PRJ-SUB-1', date: '2026-01-06', parentRab: rI.kode, description: 'RAB blok A', items: [{ type: 'Jasa', material: 'Pondasi blok A', accountCode: '611000', budgetQty: 2, unit: 'Ls', unitPrice: 25000000 }] } });
    const dI = await A.api('/api/rabdoc/' + rI.kode);
    assert.deepStrictEqual([dI.subRab.map(x => x.kode), dI.rekap.sendiri, dI.rekap.sub, dI.rekap.total], [[rS.kode], 10000000, 50000000, 60000000]);
    assert.strictEqual((await A.api('/api/rabdoc/' + rS.kode)).induk.kode, rI.kode);
    await assert.rejects(A.api('/api/rabdoc/' + rI.kode, { method: 'PUT', body: { projectCode: 'PRJ-INDUK', parentRab: rS.kode, items: dI.items } }), /milik proyek PRJ-SUB-1/);
    // rekap proyek induk: baris induk (punya RAB sendiri) + sub-proyek
    const rk = await A.api('/api/project/PRJ-INDUK/rekap');
    assert.deepStrictEqual(rk.baris.map(x => [x.kode, x.tingkat, x.rab]), [['PRJ-INDUK', 0, 10000000], ['PRJ-SUB-1', 1, 50000000]]);
    // laporan Budget per Jenis RAB: baris jasa tanpa kelompok masuk "(Jasa / akun biaya)", persen terhadap RAB proyeknya
    const lk = (await A.api('/api/laporan/kelompok')).filter(x => /^PRJ-(INDUK|SUB-1) /.test(x.Proyek));
    assert.deepStrictEqual(lk.map(x => [x.Proyek.split(' ')[0], x['Jenis RAB'], x['Nilai budget'], x['% dari RAB proyek']]), [['PRJ-INDUK', '(Jasa / akun biaya)', 10000000, 100], ['PRJ-SUB-1', '(Jasa / akun biaya)', 50000000, 100]]);
    assert.strictEqual(rk.total.rab, 60000000); assert.deepStrictEqual([rk.total.budget, rk.total.subBudget, rk.total.kontrak], [500000000, 200000000, 700000000]);
    // Project Costing gabungan: induk + sub-proyek, pos dikelompokkan per proyek; budget total = estimasi biaya induk
    const cg = await A.api('/api/costing/PRJ-INDUK?sub=1');
    assert.strictEqual(cg.gabung, true); assert.deepStrictEqual(cg.kodeProyek, ['PRJ-INDUK', 'PRJ-SUB-1']);
    assert.deepStrictEqual(cg.pos.map(x => [x.proyek, x.material, x.budget]), [['PRJ-INDUK', 'Manajemen kawasan', 10000000], ['PRJ-SUB-1', 'Pondasi blok A', 50000000]]);
    assert.deepStrictEqual([cg.ringkas.rab, cg.ringkas.budget, cg.proyekList.map(x => [x.kode, x.tingkat, x.budget])], [60000000, 500000000, [['PRJ-INDUK', 0, 10000000], ['PRJ-SUB-1', 1, 200000000]]]);
    const c1 = await A.api('/api/costing/PRJ-INDUK'); assert.ok(!c1.gabung); assert.deepStrictEqual(c1.pos.map(x => x.material), ['Manajemen kawasan']);
    assert.strictEqual((await A.api('/api/costing/PRJ-SUB-1?sub=1')).gabung, false);   // tanpa sub-proyek: sama seperti biasa
    // kirim sub-proyek ke Zahir: induk ikut dikirim lebih dulu sebagai is_parent, sub membawa parent {id}
    await A.api(`/api/m/project/${sub.row.id}/zahir`, { body: {} });
    const lg = await (await fetch(E.zahir + '/__log')).json();
    const pI = lg.PROJ_LOG.find(x => x[1].code === 'PRJ-INDUK'), pS = lg.PROJ_LOG.find(x => x[1].code === 'PRJ-SUB-1');
    assert.strictEqual(pI[1].is_parent, true); assert.ok(lg.PROJ_LOG.indexOf(pI) < lg.PROJ_LOG.indexOf(pS));
    assert.deepStrictEqual(pS[1].parent, { id: lg.PROYEK.find(x => x.code === 'PRJ-INDUK').id, code: 'PRJ-INDUK', name: 'Kawasan Induk' });
    // bersihkan supaya uji lain (laporan, costing) tidak terpengaruh
    await A.api('/api/rabdoc/' + rS.kode, { method: 'DELETE' }); await A.api('/api/rabdoc/' + rI.kode, { method: 'DELETE' });
    await A.api('/api/m/project/' + sub.row.id, { method: 'DELETE' }); await A.api('/api/m/project/' + ind.row.id, { method: 'DELETE' });
  });

  it('kelompok produk & produk baru dari CMS ke Zahir, akun wajib lengkap', async () => {
    const m = await A.api('/api/zahir/master/kelompok'); assert.deepStrictEqual(m.map(x => x.nama).sort(), ['Bahan Baku', 'JASA']);
    assert.strictEqual(m.find(x => x.nama === 'Bahan Baku').data.akun.inventory.id, 'a5');
    // akun belum lengkap → ditolak dengan daftar field yang kurang, tidak ada yang dikirim ke Zahir
    const e = await A.api('/api/zahir/kelompok', { body: { nama: 'Besi & Baja', stok: true, beli: true, jual: false, akun: { inventory: '114000' } } }).catch(x => x);
    assert.strictEqual(e.status, 400); assert.match(e.message, /belum lengkap/); assert.deepStrictEqual(Object.keys(e.j.galat).sort(), ['cogs', 'partial_deliveries', 'partial_receipts', 'purchases_return']);
    await assert.rejects(A.api('/api/zahir/kelompok', { body: { nama: 'X', stok: true, beli: false, jual: false, akun: { inventory: '600000', partial_deliveries: '113300', partial_receipts: '212000' } } }), /akun induk/);
    const k = await A.api('/api/zahir/kelompok', { body: { nama: 'Besi & Baja', stok: true, beli: true, jual: false, akun: { inventory: '114000', partial_deliveries: '113300', partial_receipts: '212000', cogs: '510000', purchases_return: '540000' } } });
    assert.match(k.pesan, /dibuat di Zahir/);
    let lg = await (await fetch(E.zahir + '/__log')).json(); const pk = lg.KAT_LOG.find(x => x.name === 'Besi & Baja');
    assert.deepStrictEqual([pk.is_tracked_as_inventory, pk.is_purchasable, pk.is_salable, Object.keys(pk.default_account).sort(), pk.default_account.inventory.id], [true, true, false, ['cogs', 'inventory', 'partial_deliveries', 'partial_receipts', 'purchases_return'], 'a5']);
    await assert.rejects(A.api('/api/zahir/kelompok', { body: { nama: 'besi & baja', stok: false, beli: false, jual: true, akun: { sales: '420000', sales_return: '430000' } } }), /sudah ada/);
    // produk: kelompok yang akunnya belum lengkap (JASA di Zahir hanya punya COGS) → ditolak
    await assert.rejects(A.api('/api/zahir/produk', { body: { nama: 'Jasa Las', satuan: 'Pcs', kelompok: 'JASA' } }), /Kelompok "JASA" belum lengkap: Akun Retur Pembelian, Akun Penjualan, Akun Retur Penjualan/);
    await assert.rejects(A.api('/api/zahir/produk', { body: { nama: 'Besi Hollow 4x4', kelompok: 'Besi & Baja' } }), /Satuan dasar wajib/);
    const pr = await A.api('/api/zahir/produk', { body: { nama: 'Besi Hollow 4x4', kode: 'BH-44', satuan: 'Kg', kelompok: 'Besi & Baja', hargaBeli: 15000, hargaJual: 0, pemasok: 'CV Bahan Bangunan', minStok: 10 } });
    assert.match(pr.pesan, /masuk Inventory/);
    lg = await (await fetch(E.zahir + '/__log')).json(); const pp = lg.KAT_LOG.find(x => x.name === 'Besi Hollow 4x4');
    assert.deepStrictEqual([pp.code, pp.category.name, pp.unit.id, pp.report.unit.id, pp.unit_cost, pp.minimum_stock, pp.main_supplier.id, pp.default_account.cogs.id, pp.is_salable], ['BH-44', 'Besi & Baja', 'u2', 'u2', 15000, 10, 'k1', 'a8', false]);
    const inv = (await A.api('/api/m/inventory')).find(x => x.material === 'Besi Hollow 4x4'); assert.ok(inv); assert.strictEqual(inv.stock, 0);
    await assert.rejects(A.api('/api/zahir/produk', { body: { nama: 'Besi Lain', kode: 'bh-44', satuan: 'Kg', kelompok: 'Besi & Baja' } }), /sudah dipakai/);
    // kolom Jenis RAB menyimpan kelompok produk per baris
    const rb = await A.api('/api/rabdoc', { body: { projectCode: PRJ, date: '2026-01-07', items: [{ type: 'Barang', kelompok: 'Besi & Baja', material: 'Besi Hollow 4x4', itemCode: 'BH-44', budgetQty: 5, unit: 'Kg', unitPrice: 15000 }] } });
    assert.strictEqual((await A.api('/api/rabdoc/' + rb.kode)).items[0].kelompok, 'Besi & Baja');
    await A.api('/api/rabdoc/' + rb.kode, { method: 'DELETE' });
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

  it('penerimaan barang dari PO → stok & reserved, pemakaian → actual, batal penerimaan', async () => {
    const po = (await A.api('/api/m/procurement')).find(p => p.status === 'PO Issued');
    const rab0 = await ambil('rab', r => r.material === 'Semen Portland 50kg' && r.projectCode === PRJ);
    await assert.rejects(A.api('/api/grn/' + po.id, { body: { warehouse: 'Gudang Proyek A', items: [{ type: 'Barang', material: 'Semen Portland 50kg', qty: 999 }] } }), /melebihi sisa PO/);
    const g = await A.api('/api/grn/' + po.id, { body: { warehouse: 'Gudang Proyek A', date: '2026-02-10', deliveryNo: 'SJ-01', items: [{ type: 'Barang', material: 'Semen Portland 50kg', qty: 120 }] } });
    const rab1 = await ambil('rab', r => r.id === rab0.id);
    assert.strictEqual(rab1.committedQty, rab0.committedQty - 120); assert.strictEqual(rab1.reservedQty, rab0.reservedQty + 120); assert.strictEqual(rab1.availableQty, rab0.availableQty);
    const info = await A.api('/api/grn/' + po.id); assert.strictEqual(info.baris[0].diterima, 120); assert.strictEqual(info.baris[0].sisa, 80);
    await assert.rejects(A.api(`/api/m/procurement/${po.id}/po`, { method: 'DELETE', body: { alasan: 'uji' } }), /penerimaan barang/);
    // pemakaian 100 dari barang yang sudah diterima: reserved → actual, sisa budget tetap
    await A.api('/api/stok', { body: { type: 'OUT', rabId: rab0.id, warehouse: 'Gudang Proyek A', qty: 100, date: '2026-02-12' } });
    const rab2 = await ambil('rab', r => r.id === rab0.id);
    assert.strictEqual(rab2.actualQty, rab0.actualQty + 100); assert.strictEqual(rab2.reservedQty, rab0.reservedQty + 20); assert.strictEqual(rab2.availableQty, rab0.availableQty);
    await assert.rejects(A.api(`/api/grn/${po.id}/${info.penerimaan[0].id}`, { method: 'DELETE' }), /sudah (dipakai|terpakai)/);
    const g2 = await A.api('/api/grn/' + po.id, { body: { warehouse: 'Gudang Proyek A', items: [{ type: 'Barang', material: 'Semen Portland 50kg', qty: 10 }] } });
    const id2 = (await A.api('/api/grn/' + po.id)).penerimaan.find(x => x.kode === g2.kode).id;
    await A.api(`/api/grn/${po.id}/${id2}`, { method: 'DELETE' });
    assert.strictEqual((await ambil('rab', r => r.id === rab0.id)).reservedQty, rab2.reservedQty);
    assert.ok(g.kode.startsWith('GR-'));
  });

  it('lacak barang: RAB, PR, PO, penerimaan dan pemakaian satu barang', async () => {
    const j = await A.api(`/api/stok/jejak?material=${encodeURIComponent('semen portland 50kg')}&proyek=${PRJ}`);
    assert.deepStrictEqual([j.ringkas.rab, j.ringkas.pr, j.ringkas.po, j.ringkas.diterima, j.ringkas.dipakai, j.ringkas.prBelumPo, j.ringkas.poBelumDiterima], [1000, 200, 200, 120, 100, 0, 80]);
    assert.deepStrictEqual([...new Set(j.baris.map(x => x.jenis))].sort(), ['PO', 'PR', 'Pemakaian', 'Penerimaan', 'RAB']);
    assert.match(j.baris.find(x => x.jenis === 'PR').ket, /^PO /);
    const k = await A.api('/api/stok/jejak?kode=smn-pc50'); assert.strictEqual(k.material, 'Semen Portland 50kg'); assert.strictEqual(k.ringkas.po, 200);
    await assert.rejects(A.api('/api/stok/jejak'), /Pilih barang/);
    // laporan Lacak Persediaan: angka sama dengan dialog Lacak, per proyek × barang
    const lap = await A.api('/api/laporan/jejak'); const b = lap.find(x => x.Proyek.startsWith(PRJ + ' ') && x.Material === 'Semen Portland 50kg');
    assert.deepStrictEqual([b.RAB, b.PR, b.PO, b['Belum PO'], b.Diterima, b['Belum diterima'], b.Dipakai, b['Sisa RAB'], b['% diterima'], b.Status], [1000, 200, 200, 0, 120, 80, 100, 800, 60, 'Menunggu penerimaan']);
    // nilai sisa budget (Rp) di laporan: Lacak Persediaan, Material Budget vs Actual, RAB Detail, Profitability
    const rabSemen = (await A.api('/api/m/rab')).find(x => x.projectCode === PRJ && x.material === 'Semen Portland 50kg');
    assert.strictEqual(b['Sisa budget'], 800 * rabSemen.unitPrice);
    const bd = (await A.api('/api/laporan/budget')).find(x => x.Proyek.startsWith(PRJ + ' ') && x.Material === 'Semen Portland 50kg');
    assert.strictEqual(bd['Sisa budget'], bd.Sisa * rabSemen.unitPrice); assert.strictEqual(bd['Nilai terpakai'], bd['Nilai budget'] - bd['Sisa budget']);
    const rd = (await A.api('/api/laporan/rab')).find(x => String(x.Proyek).startsWith(PRJ + ' ') && x['Barang / jasa'] === 'Semen Portland 50kg');
    assert.strictEqual(rd['Sisa budget'], bd['Sisa budget']);
    const pf = (await A.api('/api/laporan/profit')).find(x => x.Proyek.startsWith(PRJ + ' ')); assert.ok('Sisa budget' in pf && 'Estimasi biaya (budget)' in pf);
    assert.strictEqual(pf['Sisa budget'], pf['Estimasi biaya (budget)'] - pf['Biaya (actual + accrual)']);
  });

  it('diterima & actual dari Zahir: Purchase Receipt + Invoice dari PO, invoice dari receipt tidak dihitung dua kali', async () => {
    const pr = (await A.api('/api/m/procurement')).find(p => p.status === 'PO Issued' && p.projectCode === PRJ); const noPo = pr.poNumber;
    const brg = { id: 'zb1', code: 'SMN-PC50', name: 'Semen Portland 50kg' }, prj = { code: PRJ, name: 'x' }, sup = { name: 'CV Bahan Bangunan' };
    const baris = (q, extra = {}) => ({ line_number: 1, product: brg, project: prj, warehouse: { name: 'Gudang Proyek A' }, unit: { name: 'Zak' }, quantity: q, unit_price: 65000, subtotal_after_discount: q * 65000, ...extra });
    await fetch(E.zahir + '/__set', { method: 'POST', body: JSON.stringify({
      receipts: [{ id: 'rc1', number: 'RCV-001', date: '2026-02-11', status: 'approved', supplier: sup, exchange_rate: 1, orders: [{ number: noPo }], line_items: [baris(150, { order: { transaction: { number: noPo, type: 'purchases_orders' } } })] },
        { id: 'rc9', number: 'RCV-VOID', date: '2026-02-11', status: 'void', supplier: sup, line_items: [baris(999)] }],
      invoices: [{ id: 'iv1', number: 'PI-001', date: '2026-02-12', status: 'approved', supplier: sup, exchange_rate: 1, receipts: [{ number: 'RCV-001' }], line_items: [baris(150, { receipt: { transaction: { number: 'RCV-001', type: 'purchases_receipts' } } })] },
        { id: 'iv2', number: 'PI-002', date: '2026-02-13', status: 'approved', supplier: sup, exchange_rate: 1, project: { code: 'N/A' }, line_items: [baris(5, { order: null, project: { code: 'N/A', name: 'N/A' } })] },
        // bentuk asli Zahir: faktur dari receipt menaruh receipt di line_items[].order.transaction (type purchases_receipts)
        { id: 'iv3', number: 'PI-003', date: '2026-02-14', status: 'approved', supplier: sup, exchange_rate: 1, orders: [], receipts: [{ number: 'RCV-001' }], line_items: [baris(150, { order: { transaction: { number: 'RCV-001', type: 'purchases_receipts' } } })] }],
      // kas keluar: baris berproyek di akun biaya (7xxx ikut), akun non-biaya dan proyek N/A dilewati
      cashOuts: [{ id: 'co1', number: 'KK-001', date: '2026-02-15', status: 'approved', contact: { name: 'Toko Bangunan Jaya' }, exchange_rate: 1, line_items: [
          { account: { code: '612000', name: 'Beban Sewa Alat' }, project: prj, amount: 750000, description: 'Sewa molen' },
          { account: { code: '710100', name: 'Beban Lain-lain' }, project: prj, amount: 50000, description: 'Parkir' },
          { account: { code: '114100', name: 'Uang Muka' }, project: prj, amount: 900000, description: 'Uang muka' },
          { account: { code: '612000', name: 'Beban Sewa Alat' }, project: { code: 'N/A', name: 'N/A' }, amount: 123000, description: 'Tanpa proyek' }] }] }) });
    const t = await A.api('/api/zahir/receipt', { body: { dari: '2026-01-01', sampai: '2026-12-31' } });
    assert.strictEqual(t.baris, 4); assert.match(t.ep, /2 baris dari receipt dilewati/); assert.match(t.ep, /cash_outs \(1\)/);
    const rec = await A.api('/api/laporan/receipt');
    assert.deepStrictEqual(rec.map(r => [r['No. Receipt'], r.Sumber, r['No. PO'], r.Qty, r.Nilai]).sort(), [['KK-001', 'Kas keluar', '', 1, 50000], ['KK-001', 'Kas keluar', '', 1, 750000], ['PI-002', 'Faktur (tanpa receipt)', '', 5, 325000], ['RCV-001', 'Receipt', noPo, 150, 9750000]]);
    // diterima: Zahir menggantikan penerimaan CMS (120) untuk PO yang sama, faktur langsung ikut dihitung
    const j = await A.api(`/api/stok/jejak?material=${encodeURIComponent('Semen Portland 50kg')}&proyek=${PRJ}`);
    assert.deepStrictEqual([j.ringkas.diterima, j.ringkas.poBelumDiterima], [150, 50]);   // faktur langsung PI-002 berproyek N/A → tidak masuk proyek ini
    assert.deepStrictEqual(j.baris.filter(x => x.jenis === 'Penerimaan').map(x => x.status).sort(), ['Zahir · Receipt']);
    assert.strictEqual((await A.api('/api/laporan/jejak')).find(x => x.Proyek === '(tanpa proyek)' && x.Material === 'Semen Portland 50kg').Diterima, 5);
    const lap = (await A.api('/api/laporan/jejak')).find(x => x.Proyek.startsWith(PRJ + ' ') && x.Material === 'Semen Portland 50kg');
    assert.deepStrictEqual([lap.Diterima, lap['Belum diterima'], lap['% diterima']], [150, 50, 75]);
    const bud = (await A.api('/api/laporan/budget')).find(x => x.Proyek.startsWith(PRJ + ' ') && x.Material === 'Semen Portland 50kg');
    assert.deepStrictEqual([bud['Receipt qty'], bud['Actual Receipt']], [150, 150 * 65000]);
    // kembalikan supaya uji lain tidak terpengaruh
    await fetch(E.zahir + '/__set', { method: 'POST', body: JSON.stringify({ receipts: [], invoices: [], cashOuts: [] }) }); await A.api('/api/zahir/receipt', { body: {} });
  });

  it('impor RAB dari CSV dan .xlsx', async () => {
    const csv = 'Kode;Uraian Pekerjaan;Volume;Satuan;Harga Satuan;Jumlah Harga\n;PEKERJAAN STRUKTUR;;;;\nBSI-12;Besi Beton 12 mm;1.250;Kg;15.000;18.750.000\n;Upah besi;1;Ls;"2.500.000,00";\n;Subtotal;;;;\n';
    const r = await A.api('/api/rabdoc/impor', { raw: true, body: Buffer.from(csv), headers: { 'Content-Type': 'application/octet-stream', 'x-nama-file': 'rab.csv' } });
    assert.strictEqual(r.items.length, 2); assert.strictEqual(r.items[0].budgetQty, 1250); assert.strictEqual(r.items[0].unitPrice, 15000); assert.strictEqual(r.items[0].zahirProductId, 'zb2'); assert.strictEqual(r.items[0].wbs, 'PEKERJAAN STRUKTUR'); assert.strictEqual(r.items[1].unitPrice, 2500000);
    const x = await A.api('/api/rabdoc/impor', { raw: true, body: require('./xlsx-uji').buatXlsx([['Uraian', 'Vol', 'Sat', 'Harga satuan'], ['Pasir Beton', 4, 'M3', 250000]]), headers: { 'Content-Type': 'application/octet-stream', 'x-nama-file': 'rab.xlsx' } });
    assert.deepStrictEqual([x.items[0].material, x.items[0].budgetQty, x.items[0].itemCode], ['Pasir Beton', 4, 'PSR-BTN']);
  });

  it('impor banyak dokumen RAB sekaligus (pratinjau lalu simpan)', async () => {
    const baca = buf => String(buf).trim().split('\n').map(l => JSON.parse(l));
    const tpl = await A.api('/api/rabdoc/impor-dok/template'); assert.ok(Buffer.isBuffer(tpl) && tpl.length > 1000);
    const contoh = await A.api('/api/rabdoc/impor-dok/contoh'); const cc = String((await A.api('/api/rabdoc/impor-dok/cek', { raw: true, body: contoh, headers: { 'Content-Type': 'application/octet-stream', 'x-nama-file': 'contoh.xlsx' } }))).trim().split('\n').map(l => JSON.parse(l)).at(-1);
    assert.strictEqual(cc.docs.length, 2); assert.ok(cc.docs.every(d => d.projectCode === PRJ), 'contoh memakai proyek data ini'); assert.strictEqual(cc.docs.find(d => d.rabNo === 'RAB-CONTOH-01').items.length, 4);
    const xl = require('./xlsx-uji').buatXlsx([['No. RAB', 'Kode Proyek', 'Tanggal', 'Keterangan', 'Jenis', 'Kode Barang', 'Kode Akun', 'Uraian', 'WBS', 'Volume', 'Satuan', 'Harga Satuan'],
      ['RAB-IMP-01', PRJ, '25/12/2026', 'Impor uji', 'Barang', '', '', 'Pasir Beton', '', 2, 'M3', 250000],
      ['', '', '', '', '', '', '', 'FINISHING', '', '', '', ''],
      ['RAB-IMP-01', PRJ, '', '', 'Barang', '', '', 'Keramik 40x40 impor', '', 10, 'Dus', 90000],
      ['', 'PRJ-TIDAK-ADA', '2026-12-25', 'Proyek salah', 'Barang', '', '', 'Batu bata', '', 100, 'Bh', 900]]);
    const cek = baca(await A.api('/api/rabdoc/impor-dok/cek', { raw: true, body: xl, headers: { 'Content-Type': 'application/octet-stream', 'x-nama-file': 'impor.xlsx' } }));
    assert.deepStrictEqual(cek.map(o => o.tahap).filter((t, i, a) => a.indexOf(t) === i), ['baca', 'cocok', 'cek', 'selesai']);
    const docs = cek.at(-1).docs; assert.strictEqual(docs.length, 2);
    const d1 = docs.find(d => d.rabNo === 'RAB-IMP-01'), d2 = docs.find(d => d.projectCode === 'PRJ-TIDAK-ADA');
    assert.strictEqual(d1.status, 'siap', d1.pesan); assert.strictEqual(d1.items.length, 2); assert.strictEqual(d1.items[1].wbs, 'FINISHING'); assert.strictEqual(d1.date, '2026-12-25'); assert.strictEqual(d1.items[0].itemCode, 'PSR-BTN');
    assert.strictEqual(d2.status, 'galat'); assert.match(d2.pesan, /proyek/i);
    assert.ok(!(await A.api('/api/rabdoc')).some(d => d.kode === 'RAB-IMP-01'), 'pratinjau tidak menyimpan apa pun');
    const sim = baca(await A.api('/api/rabdoc/impor-dok/simpan', { body: { docs: [d1, d2] } }));
    const akhir = sim.at(-1); assert.strictEqual(akhir.tahap, 'selesai'); assert.strictEqual(akhir.ok, 1); assert.strictEqual(akhir.gagal, 1);
    assert.strictEqual(akhir.hasil[0].kode, 'RAB-IMP-01');
    const isi = await A.api('/api/rabdoc/RAB-IMP-01'); assert.strictEqual(isi.items.length, 2); assert.strictEqual(isi.projectCode, PRJ);
    // impor ulang file yang sama → nomor sudah dipakai / baris dobel, ditandai di pratinjau
    const ulang = baca(await A.api('/api/rabdoc/impor-dok/cek', { raw: true, body: xl, headers: { 'Content-Type': 'application/octet-stream', 'x-nama-file': 'impor.xlsx' } })).at(-1).docs.find(d => d.rabNo === 'RAB-IMP-01');
    assert.strictEqual(ulang.status, 'galat');
    await A.api('/api/rabdoc/RAB-IMP-01', { method: 'DELETE' });   // bersihkan supaya uji berikutnya memakai RAB awal proyek
  });

  it('impor proyek dari Excel (pratinjau, induk lebih dulu, simpan + kirim ke Zahir)', async () => {
    const baca = buf => String(buf).trim().split('\n').map(l => JSON.parse(l));
    const tpl = await A.api('/api/project/impor/template'); assert.ok(Buffer.isBuffer(tpl) && tpl.length > 1000);
    const H = ['Kode Proyek', 'Nama Proyek', 'Pelanggan', 'Manajer Proyek', 'Contact Person', 'Jenis Kontraktor', 'Lokasi', 'Tanggal Mulai', 'Tanggal Selesai', 'Estimasi Selesai', 'Status', 'Job Order (Ya/Tidak)', 'Nomor Order', 'Nilai Kontrak', 'Estimasi Biaya', 'Aktif (Ya/Tidak)', 'Proyek Induk (Ya/Tidak)', 'Kode Induk'];
    const xl = require('./xlsx-uji').buatXlsx([H,
      ['PRJ-IMP-SUB', 'Blok Impor A', 'PT Mitra Usaha', 'Ari Sentani', '', 'mep', 'Bekasi', '05/01/2027', '31/12/2027', '', 'in progress', 'Tidak', '', '1.500.000.000', 1200000000, 'Ya', 'Tidak', 'PRJ-IMP-IND'],
      ['PRJ-IMP-IND', 'Kawasan Impor', 'PT Mitra Usaha', '', 'Budi', 'General Contractor', 'Bekasi', '2027-01-01', '', '', 'Not Started', 'Tidak', '', 5000000000, 4000000000, 'Ya', 'Ya', ''],
      [PRJ, 'Kode sudah ada', 'PT Mitra Usaha', '', '', '', '', '2027-01-01', '', '', 'In Progress', '', '', 0, 0, '', '', ''],
      ['PRJ-IMP-X', 'Pelanggan salah', 'PT Tidak Dikenal', '', '', '', '', '2027-01-01', '', '', 'In Progress', '', '', 0, 0, '', '', ''],
      ['', 'Tanpa tanggal & induk salah', 'PT Mitra Usaha', '', '', '', '', '', '', '', 'Pending', '', '', 0, 0, '', '', 'PRJ-ENTAH']]);
    const cek = baca(await A.api('/api/project/impor/cek', { raw: true, body: xl, headers: { 'Content-Type': 'application/octet-stream', 'x-nama-file': 'proyek.xlsx' } }));
    const rows = cek.at(-1).rows; assert.strictEqual(rows.length, 5);
    const [sub, ind, ada, pel, kos] = rows;
    assert.strictEqual(sub.status, 'siap', sub.pesan); assert.strictEqual(sub.data.projectType, 'MEP'); assert.strictEqual(sub.data.status, 'In Progress'); assert.strictEqual(sub.data.contractValue, 1500000000); assert.strictEqual(sub.data.startDate, '2027-01-05'); assert.match(sub.peringatan.join(' '), /PRJ-IMP-IND/);
    assert.strictEqual(ind.status, 'siap', ind.pesan); assert.strictEqual(ind.data.isParent, true);
    assert.strictEqual(ada.status, 'galat'); assert.match(ada.pesan, /sudah ada di CMS/);
    assert.strictEqual(pel.status, 'galat'); assert.match(pel.pesan, /PT Tidak Dikenal/);
    assert.strictEqual(kos.status, 'galat'); assert.match(kos.pesan, /Tanggal mulai wajib/); assert.match(kos.pesan, /PRJ-ENTAH/);
    assert.ok(!(await A.api('/api/m/project')).some(p => p.projectCode === 'PRJ-IMP-IND'), 'pratinjau tidak menyimpan');
    const sim = baca(await A.api('/api/project/impor/simpan', { body: { keZahir: true, rows: [sub.data, ind.data] } }));
    const akhir = sim.at(-1); assert.strictEqual(akhir.ok, 2, JSON.stringify(akhir.hasil)); assert.strictEqual(akhir.gagal, 0);
    assert.deepStrictEqual(akhir.hasil.map(h => h.kode), ['PRJ-IMP-IND', 'PRJ-IMP-SUB'], 'induk disimpan lebih dulu');
    assert.ok(akhir.hasil.every(h => /Zahir/.test(h.zahir || '')), JSON.stringify(akhir.hasil));
    const p = (await A.api('/api/m/project')).find(x => x.projectCode === 'PRJ-IMP-SUB'); assert.strictEqual(p.parentCode, 'PRJ-IMP-IND'); assert.strictEqual(p.manager, 'Ari Sentani'); assert.ok(p.zahirId, 'terkirim ke Zahir');
  });

  const setuju = async ref => { const a = (await A.api('/api/m/approval')).find(x => x.referenceId === ref && x.status === 'Menunggu'); assert.ok(a, 'pengajuan ' + ref); return A.api(`/api/approval/${a.id}/putus`, { body: { setuju: true } }); };

  it('Variation Order mengubah nilai kontrak & estimasi biaya setelah disetujui', async () => {
    const v = await A.api('/api/m/vo', { body: { projectCode: PRJ, date: '2026-03-01', title: 'Tambah lantai mezanin', voType: 'Pekerjaan tambah', contractChange: 100000000, costChange: 50000000, reason: 'Permintaan owner' } });
    assert.strictEqual((await ambil('project', p => p.projectCode === PRJ)).contractValue, 1000000000);
    await setuju(v.row.kode);
    const p = await ambil('project', x => x.projectCode === PRJ); assert.strictEqual(p.contractValue, 1100000000); assert.strictEqual(p.budget, 850000000);
    assert.strictEqual((await ambil('vo', x => x.voNo === v.row.kode)).status, 'Disetujui');
    await assert.rejects(A.api(`/api/m/vo/${v.row.id}`, { method: 'DELETE' }), /sudah disetujui/);
  });

  it('termin: uang muka, progress dengan potongan UM & retensi, kirim ke Zahir, lunas', async () => {
    const um = await A.api('/api/m/termin', { body: { projectCode: PRJ, date: '2026-03-02', jenis: 'Uang Muka', dpPct: 20, ppnPct: 11 } });
    assert.strictEqual(um.row.bruto, 220000000); await setuju(um.row.kode);
    const t = await A.api('/api/m/termin', { body: { projectCode: PRJ, date: '2026-03-20', jenis: 'Progress', progressPct: 30, retensiPct: 5, ppnPct: 11 } });
    assert.deepStrictEqual([t.row.bruto, t.row.potDp, t.row.retensi, t.row.dpp, t.row.ppn, t.row.tagihan], [330000000, 66000000, 16500000, 247500000, 27225000, 274725000]);
    await assert.rejects(A.api('/api/m/termin', { body: { projectCode: PRJ, date: '2026-03-21', jenis: 'Progress', progressPct: 20, ppnPct: 11 } }), /lebih besar/);
    await setuju(t.row.kode);
    await A.api('/api/pengaturan', { method: 'PUT', body: { akunPendapatan: '410000' } });
    const z = await A.api(`/api/termin/${t.row.id}/zahir`, { body: {} }); assert.match(z.pesan, /faktur/);
    const mock = await (await fetch(E.zahir + '/__log')).json(); assert.strictEqual(mock.SI.at(-1).line_items[0].unit_price, 247500000);
    await A.api(`/api/termin/${t.row.id}/status`, { body: { status: 'Lunas' } });
    assert.strictEqual((await ambil('termin', x => x.id === t.row.id)).status, 'Lunas');
  });

  it('subkontraktor: SPK jadi komitmen pos jasa, opname jadi biaya actual', async () => {
    const pos0 = await ambil('rab', r => r.material === 'Upah tukang' && r.projectCode === PRJ);
    const s = await A.api('/api/m/subkon', { body: { projectCode: PRJ, vendor: 'CV Mitra Material', material: 'Upah tukang', contractValue: 40000000, retensiPct: 5 } });
    await assert.rejects(A.api('/api/m/opname', { body: { spkNo: s.row.kode, date: '2026-03-10', progressPct: 10 } }), /SPK aktif/);
    await setuju(s.row.kode);
    assert.ok(Math.abs((await ambil('rab', r => r.id === pos0.id)).committedQty - (pos0.committedQty + 0.4)) < 1e-9);
    const o = await A.api('/api/m/opname', { body: { spkNo: s.row.kode, date: '2026-03-15', progressPct: 50 } });
    assert.deepStrictEqual([o.row.nilai, o.row.retensi, o.row.bayar], [20000000, 1000000, 19000000]);
    await setuju(o.row.kode);
    const pos1 = await ambil('rab', r => r.id === pos0.id); assert.ok(Math.abs(pos1.actualQty - (pos0.actualQty + 0.2)) < 1e-9);
    const c = await A.api('/api/costing/' + PRJ); const ps = c.pos.find(x => x.id === pos0.id); assert.ok(ps.sumber.some(x => x.jenis === 'Opname subkon' && x.nilai === 20000000));
    assert.strictEqual((await ambil('subkon', x => x.spkNo === s.row.kode)).opnamePct, 50);
  });

  it('revisi RAB tersimpan berversi', async () => {
    const doc = (await A.api('/api/rabdoc')).find(d => d.projectCode === PRJ); const isi = await A.api('/api/rabdoc/' + doc.kode);
    const items = isi.items.map(i => ({ ...i, budgetQty: i.material === 'Semen Portland 50kg' ? 1100 : i.budgetQty }));
    await A.api('/api/rabdoc/' + doc.kode, { method: 'PUT', body: { projectCode: PRJ, date: isi.date, description: isi.description, items, alasan: 'Tambah volume VO-0001' } });
    await A.api('/api/rabdoc/' + doc.kode, { method: 'PUT', body: { projectCode: PRJ, date: isi.date, description: 'hanya keterangan', items } });   // baris sama → tidak membuat revisi
    const rev = await A.api(`/api/rabdoc/${doc.kode}/revisi`); assert.strictEqual(rev.length, 1); assert.strictEqual(rev[0].revisi, 0); assert.strictEqual(rev[0].alasan, 'Tambah volume VO-0001');
    assert.strictEqual(rev[0].lines.find(l => l.material === 'Semen Portland 50kg').budgetQty, 1000);
  });

  it('kurva S dari laporan progress', async () => {
    for (const [wp, pl, ac, d] of [['Struktur', 40, 30, '2026-03-01'], ['Arsitektur', 10, 5, '2026-03-01'], ['Struktur', 60, 50, '2026-04-01']]) await A.api('/api/m/progress', { body: { projectCode: PRJ, workPackage: wp, planPct: pl, actualPct: ac, date: d, status: 'Disetujui' } });
    const k = await A.api('/api/kurva-s/' + PRJ); assert.strictEqual(k.titik.length, 2); assert.deepStrictEqual(k.titik[1], { tanggal: '2026-04-01', rencana: 35, aktual: 27.5 });
    assert.ok(k.biaya.length >= 1);
  });

  it('lampiran: unggah, daftar, unduh, hapus', async () => {
    const vo = (await A.api('/api/m/vo'))[0];
    const r = await A.api(`/api/lampiran?modul=vo&ref=${encodeURIComponent(vo.voNo)}`, { raw: true, body: Buffer.from('isi berita acara'), headers: { 'Content-Type': 'text/plain', 'x-nama-file': encodeURIComponent('BA VO.txt') } });
    const l = await A.api(`/api/lampiran?modul=vo&ref=${encodeURIComponent(vo.voNo)}`); assert.strictEqual(l.length, 1); assert.strictEqual(l[0].nama, 'BA VO.txt');
    assert.strictEqual((await A.api('/api/lampiran/' + r.id)).toString(), 'isi berita acara');
    await A.api('/api/lampiran/' + r.id, { method: 'DELETE' }); assert.strictEqual((await A.api(`/api/lampiran?modul=vo&ref=${encodeURIComponent(vo.voNo)}`)).length, 0);
    await assert.rejects(A.api('/api/lampiran?modul=vo&ref=TIDAK-ADA', { raw: true, body: Buffer.from('x'), headers: { 'Content-Type': 'text/plain' } }), e => e.status === 404);
  });

  it('daftar per halaman dari server dan dashboard SQL', async () => {
    for (let i = 0; i < 7; i++) await A.api('/api/m/cost', { body: { projectCode: PRJ, costCode: 'MAN', description: 'Biaya manual ' + i, costType: 'Actual', amount: 1000 * (i + 1), date: '2026-03-0' + (i + 1), status: 'Posted' } });
    const h1 = await A.api('/api/m/cost?hal=1&per=3&urut=amount&arah=desc&q=manual');
    assert.strictEqual(h1.total, 7); assert.strictEqual(h1.rows.length, 3); assert.strictEqual(h1.rows[0].amount, 7000); assert.strictEqual(h1.jumlah.amount, 28000);
    const h3 = await A.api('/api/m/cost?hal=3&per=3&urut=amount&arah=desc&q=manual'); assert.strictEqual(h3.rows.length, 1);
    assert.ok(h1.stat.actual >= 28000);
    const d = await A.api('/api/dasbor'); assert.ok(d.proyek.find(p => p.projectCode === PRJ).actualCost >= 28000); assert.ok(d.kpi.total >= 1);
    const ap = await A.api('/api/m/approval?hal=1&per=50&status=Disetujui'); assert.ok(ap.total >= 1);
  });

  it('hak akses per modul dan approval bertingkat', async () => {
    await A.api('/api/tim', { body: { username: 'staf', nama: 'Staf Lapangan', password_enc: await A.enc('rahasia123'), approval: { jenis: ['Purchase Request'], batas: 0, tingkat: 1 }, akses: { cost: 'baca', tender: 'tidak' } } });
    const B = klien(E.base, E.zahir); await B.masuk('staf');
    const rid = (await B.api('/api/ruang')).ruang.find(r => r.nama === 'PT Uji Konstruksi').id; await B.api('/api/ruang/pilih', { body: { id: rid } });
    const boot = await B.api('/api/boot'); assert.strictEqual(boot.pengguna.akses.tender, 'tidak'); assert.strictEqual(boot.pengguna.akses.cost, 'baca');
    await assert.rejects(B.api('/api/m/tender'), e => e.status === 403);
    await B.api('/api/m/cost?hal=1');   // lihat boleh
    await assert.rejects(B.api('/api/m/cost', { body: { projectCode: PRJ, costCode: 'X', description: 'x', costType: 'Actual', amount: 1, date: '2026-03-01', status: 'Posted' } }), e => e.status === 403);
    // approval bertingkat: nilai ≥ batas tingkat 2 perlu dua orang
    await A.api('/api/pengaturan', { method: 'PUT', body: { tingkat2: 1000000 } });
    const pr = await B.api('/api/m/procurement', { body: { projectCode: PRJ, vendor: 'CV Bahan Bangunan', warehouse: 'Gudang Proyek A', requestDate: '2026-03-05', items: [{ type: 'Barang', material: 'Semen Portland 50kg', requestQty: 50, unitPrice: 65000 }] } });
    const apr = (await A.api('/api/m/approval')).find(a => a.referenceId === pr.row.kode); assert.strictEqual(apr.levels, 2);
    const t1 = await B.api(`/api/approval/${apr.id}/putus`, { body: { setuju: true } }); assert.strictEqual(t1.status, 'Menunggu');
    await assert.rejects(B.api(`/api/approval/${apr.id}/putus`, { body: { setuju: true } }), e => e.status === 403);
    const t2 = await A.api(`/api/approval/${apr.id}/putus`, { body: { setuju: true } }); assert.strictEqual(t2.status, 'Disetujui');
    assert.strictEqual((await ambil('procurement', p => p.kode === pr.row.kode)).status, 'Approved');
    await A.api('/api/pengaturan', { method: 'PUT', body: { tingkat2: 0 } });
  });

  it('registrasi pengguna mandiri menunggu verifikasi admin, lalu disetujui atau ditolak', async () => {
    const C = klien(E.base, E.zahir);
    const reg = await C.api('/api/auth/daftar', { body: { username: 'budi.reg', nama: 'Budi Santoso', email: 'budi@contoh.co.id', hp: '08123456789', jabatan: 'Purchasing', catatan: 'Tim proyek A', password_enc: await C.enc('rahasia123') } });
    assert.strictEqual(reg.menunggu, true);
    await assert.rejects(C.masuk('budi.reg'), e => e.status === 403 && /menunggu verifikasi/i.test(e.message));
    const tim = await A.api('/api/tim');
    const p = tim.pendaftar.find(x => x.username === 'budi.reg');
    assert.ok(p && p.email === 'budi@contoh.co.id' && p.hp === '08123456789');
    assert.ok((await A.api('/api/boot')).menungguDaftar >= 1);
    await A.api('/api/tim/terima/' + p.id, { body: { approval: { role: 'Purchasing', modul: require('../public/rules').roleMod('Purchasing'), jenis: [] } } });
    await C.masuk('budi.reg');
    const rId = (await C.api('/api/ruang')).ruang.find(r => r.nama === 'PT Uji Konstruksi').id;
    await C.api('/api/ruang/pilih', { body: { id: rId } });
    assert.strictEqual((await C.api('/api/boot')).pengguna.hak.role, 'Purchasing');
    const D = klien(E.base, E.zahir);
    await D.api('/api/auth/daftar', { body: { username: 'tolak.reg', nama: 'User Ditolak', email: 'x@contoh.co.id', hp: '08123450000', password_enc: await D.enc('rahasia123') } });
    const p2 = (await A.api('/api/tim')).pendaftar.find(x => x.username === 'tolak.reg');
    await A.api('/api/tim/tolak/' + p2.id, { body: {} });
    await assert.rejects(D.masuk('tolak.reg'), e => e.status === 403 && /ditolak/i.test(e.message));
  });

  it('pajak per baris: RAB → PR → PO ke Zahir (line_items.taxes), harga sebelum pajak', async () => {
    const pj = await A.api('/api/zahir/master/pajak'); assert.deepStrictEqual(pj.map(x => [x.kode, x.data.rate, x.data.beli]).sort(), [['PPN', 11, true], ['PPNK', 11, false]]);
    await assert.rejects(A.api('/api/rabdoc', { body: { projectCode: PRJ, date: '2026-03-01', items: [{ type: 'Barang', material: 'Semen Portland 50kg', itemCode: 'SMN-PC50', budgetQty: 1, unit: 'Zak', unitPrice: 1, taxCode: 'PPN', taxRate: 150 }] } }), /tarif pajak 0–100%/);
    const rab = await A.api('/api/rabdoc', { body: { projectCode: PRJ, date: '2026-03-01', description: 'RAB berpajak', items: [{ type: 'Barang', material: 'Besi Beton 12 mm', itemCode: 'BSI-12', budgetQty: 100, unit: 'Kg', unitPrice: 60000, taxCode: 'PPN', taxRate: 11, zahirTaxId: 'tx1' }] } });
    const it = (await A.api('/api/rabdoc/' + rab.kode)).items[0];
    assert.deepStrictEqual([it.taxCode, it.taxRate, it.budgetAmount, it.taxAmount, it.amountAfterTax], ['PPN', 11, 6000000, 660000, 6660000]);
    const pr = await A.api('/api/m/procurement', { body: { projectCode: PRJ, rabDoc: rab.kode, vendor: 'CV Bahan Bangunan', warehouse: 'Gudang Proyek A', requestDate: '2026-03-02', items: [{ type: 'Barang', material: 'Besi Beton 12 mm', itemCode: 'BSI-12', requestQty: 10, unit: 'Kg', unitPrice: 60000, taxCode: 'PPN', taxRate: 11, zahirTaxId: 'tx1' }] } });
    const row = (await A.api('/api/m/procurement')).find(x => x.kode === pr.row.kode);
    assert.deepStrictEqual([row.totalAmount, row.taxAmount, row.totalAfterTax, row.items[0].taxCode], [600000, 66000, 666000, 'PPN']);
    const apr = (await A.api('/api/m/approval')).find(a => a.referenceId === pr.row.kode); if (apr) await A.api(`/api/approval/${apr.id}/putus`, { body: { setuju: true } });
    const po = await A.api(`/api/m/procurement/${pr.row.id}/po`, { body: { po: {} } });
    const lg = await (await fetch(E.zahir + '/__log')).json(); const b = lg.PO.find(x => x.number === po.poNumber);
    assert.strictEqual(b.is_unit_price_after_tax, false);
    assert.deepStrictEqual([b.line_items[0].unit_price, b.line_items[0].taxes], [60000, [{ id: 'tx1', code: 'PPN', name: 'Pajak Pertambahan Nilai', rate: 11 }]]);
    // bersihkan: PO & PR & RAB uji ini
    await A.api(`/api/m/procurement/${pr.row.id}`, { method: 'DELETE' }).catch(() => {}); await A.api('/api/rabdoc/' + rab.kode, { method: 'DELETE' }).catch(() => {});
  });

  it('jasa dari kelompok produk non-stok memakai produk (bukan akun) sampai ke PO Zahir', async () => {
    await assert.rejects(A.api('/api/rabdoc', { body: { projectCode: PRJ, date: '2026-03-03', items: [{ type: 'Jasa', kelompok: '', material: 'Jasa tanpa akun', budgetQty: 1, unit: 'Pcs', unitPrice: 1000 }] } }), /akun atau produk jasa/);
    const rab = await A.api('/api/rabdoc', { body: { projectCode: PRJ, date: '2026-03-03', description: 'RAB jasa produk', items: [{ type: 'Jasa', kelompok: 'JASA', material: 'Jasa Angkut', itemCode: 'JS-ANGKUT', zahirProductId: 'zb5', budgetQty: 5, unit: 'Pcs', unitPrice: 400000 }] } });
    const it = (await A.api('/api/rabdoc/' + rab.kode)).items[0]; assert.deepStrictEqual([it.type, it.itemCode, it.accountCode || ''], ['Jasa', 'JS-ANGKUT', '']);
    const pr = await A.api('/api/m/procurement', { body: { projectCode: PRJ, rabDoc: rab.kode, vendor: 'CV Bahan Bangunan', warehouse: 'Gudang Proyek A', requestDate: '2026-03-04', items: [{ type: 'Jasa', material: 'Jasa Angkut', requestQty: 2, unit: 'Pcs', unitPrice: 400000 }] } });
    const apr = (await A.api('/api/m/approval')).find(a => a.referenceId === pr.row.kode); if (apr) await A.api(`/api/approval/${apr.id}/putus`, { body: { setuju: true } });
    const po = await A.api(`/api/m/procurement/${pr.row.id}/po`, { body: { po: {} } });
    const lg = await (await fetch(E.zahir + '/__log')).json(); const b = lg.PO.find(x => x.number === po.poNumber);
    assert.deepStrictEqual(b.line_items[0].product, { id: 'zb5' }); assert.ok(!b.line_items[0].account, 'bukan baris akun');
    await A.api(`/api/m/procurement/${pr.row.id}`, { method: 'DELETE' }).catch(() => {}); await A.api('/api/rabdoc/' + rab.kode, { method: 'DELETE' }).catch(() => {});
  });

  it('proyek dibuat di Zahir otomatis masuk ke CMS (tarik), perubahan CMS yang belum dikirim tidak ditimpa', async () => {
    const zbase = E.zahir.replace(/\/$/, '');
    await fetch(zbase + '/__set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proyekBaru: [
      { id: 'zp9', code: 'ZPRJ-NEW', name: 'Gudang Logistik Karawang', is_parent: true, is_active: true, customer: { id: 'k1', code: 'C-001', name: 'PT Mitra Usaha' }, status: { id: 's2', name: 'In Progress' },
        start_date: '2026-05-01', finish_date: '2027-01-31', contact_person: 'Budi', other_fields: [{ key: 'order_number', value: 'SO-77' }, { key: 'cost_estimation', value: '1500000000' }, { key: 'budget_revenue', value: '2000000000' }, { key: 'job_order', value: 'true' }] },
      { id: 'zp10', code: 'ZPRJ-NEW-A', name: 'Blok A', parent: { id: 'zp9' }, customer: { name: 'PT Mitra Usaha' }, start_date: '2026-05-01' }] }) });
    // proyek yang dibuat di CMS lalu dikirim ke Zahir
    await A.api('/api/m/project', { body: { projectCode: 'PRJ-TRK-01', projectName: 'Jembatan Uji', customer: 'PT Mitra Usaha', status: 'In Progress', startDate: '2026-02-01', keZahir: true } });
    await fetch(zbase + '/__set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proyekUbah: { 'PRJ-TRK-01': { name: 'Jembatan Uji (diubah di Zahir)' } } }) });
    const r = await A.api('/api/zahir/tarik-proyek', { body: {} });
    for (const k of ['ZPRJ-NEW', 'ZPRJ-NEW-A', 'PRJ-2026-01']) assert.ok(r.kodeBaru.includes(k), 'harus baru: ' + k + ' → ' + JSON.stringify(r));
    assert.ok(r.kodeUbah.includes('PRJ-TRK-01'), JSON.stringify(r));
    assert.ok(!r.kodeBaru.includes('N/A') && !(await ambil('project', x => x.projectCode === 'N/A')), 'proyek N/A Zahir tidak dibawa');
    // Tarik biaya: faktur pembelian + kas keluar (cash_outs) berproyek; N/A dan akun non-biaya dilewati
    // bentuk asli respons Zahir /api/v2/cash_outs/:id (kode akun berupa angka, amount = mata uang dasar, amount_origin = mata uang asli)
    const akunKK = (code, name) => ({ id: 'a' + code, code, name, code_formatted: String(code) });
    await fetch(zbase + '/__set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cashOuts: [{ id: 'co7', status: 'approved', date: '2026-11-25', number: 'CD000001', description: 'Pengeluaran Ke : Bengkel Maju',
      contact: { id: 'k1', code: 'BKL', name: 'Bengkel Maju' }, project: { id: 'zp1', code: 'PRJ-2026-01', name: 'Gedung Kantor Cikarang' },
      line_items: [
        { line_number: 1, project: { id: 'zp1', code: 'PRJ-2026-01', name: 'Gedung Kantor Cikarang' }, note: 'servis genset', account: akunKK(590000099, 'Beban Atas Pendapatan Lain'), exchange_rate: 15000, amount_origin: 20, amount: 300000 },
        { line_number: 2, project: { id: 'zp1', code: 'PRJ-2026-01' }, note: 'lain-lain', account: akunKK(912000, 'Beban Lain'), exchange_rate: 1, amount_origin: 100000, amount: 100000 },
        { line_number: 3, project: { id: 'zpna', code: 'N/A', name: 'N/A' }, note: 'tanpa proyek', account: akunKK(612000, 'Beban Sewa'), exchange_rate: 1, amount_origin: 1, amount: 1 },
        { line_number: 4, project: { id: 'zp1' }, note: 'uang muka', account: akunKK(111000, 'Kas Kecil'), exchange_rate: 1, amount_origin: 5, amount: 5 }],
      cash: { account: akunKK(111100002, 'Kas'), exchange_rate: 1, amount_origin: 400006, amount: 400006 } }] }) });
    const by = await A.api('/api/zahir/biaya', { body: { dari: '2026-11-01', sampai: '2026-11-30' } });
    assert.strictEqual(by.kasKeluar, 1);
    const kkRow = (await A.api('/api/m/cost')).find(x => x.source === 'Kas Keluar Zahir' && x.projectCode === 'PRJ-2026-01');
    assert.deepStrictEqual([kkRow?.amount, kkRow?.costCode], [400000, 'KK']);
    await fetch(zbase + '/__set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cashOuts: [] }) });
    // Project Costing: buku besar per proyek (faktur, kas keluar, jurnal) — rincian per jenis transaksi; baris "Faktur Zahir" lama diganti
    await A.api('/api/m/cost', { body: { projectCode: 'PRJ-2026-01', costCode: 'PI', description: 'Faktur pembelian lama', costType: 'Actual', amount: 999, date: '2026-11-21', status: 'Posted', source: 'Faktur Zahir' } });
    const gl = await A.api('/api/costing/PRJ-2026-01/tarik', { body: { dari: '2026-11-01', sampai: '2026-11-30' } });
    assert.deepStrictEqual([gl.baris, gl.total, gl.perJenis], [2, 7500000, { 'Jurnal umum': 1, 'Kas keluar': 1 }]);
    assert.ok(!(await A.api('/api/m/cost')).some(x => x.projectCode === 'PRJ-2026-01' && x.source === 'Faktur Zahir'), 'faktur lama diganti buku besar');
    const nw = await ambil('project', x => x.projectCode === 'ZPRJ-NEW');
    assert.deepStrictEqual([nw.projectName, nw.customer, nw.status, nw.startDate, nw.endDate, nw.orderNumber, nw.budget, nw.contractValue, nw.jobOrder, nw.isParent, nw.zahirId, nw.contactPerson],
      ['Gudang Logistik Karawang', 'PT Mitra Usaha', 'In Progress', '2026-05-01', '2027-01-31', 'SO-77', 1500000000, 2000000000, true, true, 'zp9', 'Budi']);
    assert.strictEqual((await ambil('project', x => x.projectCode === 'ZPRJ-NEW-A')).parentCode, 'ZPRJ-NEW');
    assert.strictEqual((await ambil('project', x => x.projectCode === 'PRJ-TRK-01')).projectName, 'Jembatan Uji (diubah di Zahir)');
    // tarik lagi: tidak ada yang baru/berubah; proyek hasil tarik tidak dianggap "belum dikirim"
    const r2 = await A.api('/api/zahir/tarik-proyek', { body: {} }); assert.deepStrictEqual([r2.baru, r2.ubah, r2.ditahan], [0, 0, 0]);
    // diubah di CMS tanpa dikirim ke Zahir → tarikan berikutnya tidak menimpa
    await new Promise(r => setTimeout(r, 5200));   // perubahan CMS dihitung "belum dikirim" bila > 5 detik setelah sinkron terakhir
    const trk = await ambil('project', x => x.projectCode === 'PRJ-TRK-01');
    await A.api('/api/m/project/' + trk.id, { method: 'PUT', body: { ...trk, projectName: 'Jembatan Versi CMS', alasan: 'ganti nama' } });
    await fetch(zbase + '/__set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proyekUbah: { 'PRJ-TRK-01': { name: 'Nama Zahir Lagi' } } }) });
    const r3 = await A.api('/api/zahir/tarik-proyek', { body: {} });
    assert.ok(r3.kodeDitahan.includes('PRJ-TRK-01'), JSON.stringify(r3));
    assert.strictEqual((await ambil('project', x => x.projectCode === 'PRJ-TRK-01')).projectName, 'Jembatan Versi CMS');
    // mode otomatis: dibatasi sekali per 2 menit
    const r4 = await A.api('/api/zahir/tarik-proyek', { body: { auto: true } }); assert.strictEqual(r4.lewat, true);
    const boot = await A.api('/api/boot'); assert.ok(boot.proyekTarik && boot.proyekTarik.zahir >= 4);
  });

  it('galat tak terduga tidak membocorkan detail', async () => {
    await assert.rejects(A.api('/api/m/project', { method: 'POST', raw: true, body: '{rusak', headers: { 'Content-Type': 'application/json' } }), e => e.status === 400 && /Format data tidak valid/.test(e.message));
  });

  it('cadangan dibuat, diunduh, dan dipulihkan sebagai data baru', async () => {
    const b = await A.api('/api/cadangan', { body: {} });
    const l = await A.api('/api/cadangan'); assert.ok(l.daftar.some(x => x.nama === b.nama));
    const file = await A.api('/api/cadangan/' + b.nama); assert.ok(file.slice(0, 5).toString() === 'PGDMP' || (file[0] === 0x1f && file[1] === 0x8b));
    const db = require('../db'); const asal0 = (await A.api('/api/ruang')).aktif;   // trial asli (10 hari lalu) ikut tersimpan di dalam data
    await db.pool.query(`UPDATE ruang SET trial_mulai = now() - interval '10 days' WHERE id = $1`, [asal0]);
    const rr = (await db.pool.query(`SELECT db_name, schema_name FROM ruang WHERE id = $1`, [asal0])).rows[0];
    await db.runIn(rr, () => db.q(`UPDATE pengaturan SET v = to_jsonb((now() - interval '10 days')::text) WHERE k = 'trial_mulai'`));
    const file2 = await A.api('/api/cadangan/' + (await A.api('/api/cadangan', { body: {} })).nama);
    const p = await A.api('/api/ruang/pulihkan', { raw: true, body: file2, headers: { 'Content-Type': 'application/octet-stream', 'x-nama-data': encodeURIComponent('Pulihan Uji') } });
    const asal = (await A.api('/api/ruang')).aktif;
    await A.api('/api/ruang/pilih', { body: { id: p.id } });
    assert.ok((await A.api('/api/m/project')).some(x => x.projectCode === PRJ), 'proyek ikut terpulihkan');
    assert.strictEqual((await A.api('/api/lisensi')).sisaHari, 20, 'data pulihan membawa tanggal trial asli, bukan trial baru');
    await db.pool.query(`UPDATE ruang SET trial_mulai = now() WHERE id = $1`, [asal0]);
    await A.api('/api/ruang/pilih', { body: { id: asal } });
    await assert.rejects(A.api('/api/ruang/pulihkan', { raw: true, body: Buffer.from('bukan dump'), headers: { 'Content-Type': 'application/octet-stream', 'x-nama-data': 'x' } }), /bukan cadangan/);
  });

  it('9 menu baru: kasbon, BAST, jadwal dari RAB, absensi, alat, HSE, penerimaan GRN, cash flow, audit trail', async () => {
    // 1. Kasbon: ajukan -> approve -> cairkan -> settlement -> biaya actual proyek
    const kbn = await A.api('/api/m/kasbon', { body: { projectCode: PRJ, date: '2026-02-20', requester: 'Andi', category: 'BBM & Transport', amount: 1500000, description: 'Solar genset' } });
    const aprK = await ambil('approval', a => a.referenceId === kbn.row.kode);
    await A.api(`/api/approval/${aprK.id}/putus`, { body: { setuju: true } });
    await A.api(`/api/kasbon/${kbn.row.id}/cairkan`, { body: {} });
    const stl = await A.api(`/api/kasbon/${kbn.row.id}/settle`, { body: { settledAmount: 1200000, settlementDate: '2026-02-21', settlementNotes: 'Struk SPBU' } });
    assert.strictEqual(stl.returnAmount, 300000);
    assert.ok(stl.costKode);

    // 2. BAST PHO + hitung tanggal akhir pemeliharaan otomatis
    const bst = await A.api('/api/m/bast', { body: { projectCode: PRJ, jenis: 'BAST 1 (PHO)', date: '2026-03-01', retentionDays: 90, retentionAmount: 50000000, status: 'Masa Pemeliharaan' } });
    assert.strictEqual(bst.row.maintenanceEnd, '2026-05-30');

    // 3. Jadwal dari RAB & Kurva S
    const jdw = await A.api('/api/jadwal/dari-rab', { body: { projectCode: PRJ } });
    assert.ok(jdw.ditambah >= 1);
    const kv = await A.api('/api/kurva-s/' + PRJ);
    assert.ok(kv.proyek.kode === PRJ);

    // 4. Absensi & posting upah ke biaya
    const abs1 = await A.api('/api/m/absensi', { body: { projectCode: PRJ, date: '2026-02-22', workerName: 'Pak Budi', role: 'Mandor', hok: 2, overtimeHours: 1, dailyRate: 150000, overtimeRate: 25000, kasbonDeduction: 25000 } });
    assert.strictEqual(abs1.row.grossWage, 325000);
    assert.strictEqual(abs1.row.netWage, 300000);
    const pUpah = await A.api('/api/absensi/post-biaya', { body: { ids: [abs1.row.id] } });
    assert.strictEqual(pUpah.hasil[0].total, 300000);

    // 5. Alat Berat & posting sewa ke biaya
    const alt = await A.api('/api/m/alat', { body: { projectCode: PRJ, equipmentName: 'Excavator PC200', ownership: 'Sewa', vendor: 'PT Alat', startDate: '2026-02-01', endDate: '2026-02-10', rateUnit: 'Hari', rate: 2500000, usageQty: 4 } });
    assert.strictEqual(alt.row.totalCost, 10000000);
    const pAlat = await A.api(`/api/alat/${alt.row.id}/post-biaya`, { body: {} });
    assert.strictEqual(pAlat.amount, 10000000);

    // 6. HSE
    const hse = await A.api('/api/m/hse', { body: { projectCode: PRJ, date: '2026-02-22', jenis: 'Toolbox Meeting', inspector: 'Rudi K3', participants: 12, apdCompliant: 'Patuh', riskLevel: 'Rendah', findings: 'Semua pekerja pakai helm' } });
    assert.ok(hse.row.kode.startsWith('HSE-'));

    // 7. Penerimaan Barang (GRN) + foto/lampiran surat jalan + Cash Flow + Audit Trail
    const prn = await A.api('/api/penerimaan?proyek=' + PRJ);
    assert.ok(prn.rows.length >= 1);
    const grKode = prn.rows[0].kode;
    await A.api(`/api/lampiran?modul=penerimaan&ref=${encodeURIComponent(grKode)}`, { raw: true, body: Buffer.from('sj-img'), headers: { 'Content-Type': 'image/png', 'x-nama-file': 'sj.png' } });
    assert.strictEqual((await A.api('/api/penerimaan?proyek=' + PRJ)).rows[0].lampiranCount, 1);

    const cf = await A.api(`/api/cashflow?proyek=${PRJ}&granularity=bulan`);
    assert.ok(cf.ringkas.keluarAktual >= 11500000);
    assert.ok(cf.periode.length >= 1);

    const aud = await A.api('/api/audit?modul=kasbon');
    assert.ok(aud.rows.length >= 2);
  });

  it('cetak dokumen resmi: data per jenis, tanda tangan dari approval, template & kop buatan pengguna', async () => {
    const D = require('../public/dokumen');
    const po = (await A.api('/api/m/procurement')).find(p => p.status === 'PO Issued' && p.projectCode === PRJ);
    const dPo = await A.api(`/api/dok/data/po/${po.id}`);
    assert.strictEqual(dPo.number, po.poNumber); assert.strictEqual(dPo.pr_number, po.kode); assert.ok(dPo.items.length >= 1 && dPo.total > 0); assert.strictEqual(dPo.project.code, PRJ);
    assert.ok(dPo.ttd.disetujui.nama, 'PR disetujui → nama penyetuju terisi');
    const dPr = await A.api(`/api/dok/data/pr/${po.id}`); assert.strictEqual(dPr.number, po.kode);
    const kb = await ambil('kasbon', x => x.projectCode === PRJ); const dKb = await A.api(`/api/dok/data/kasbon/${kb.id}`);
    assert.deepStrictEqual([dKb.amount, dKb.settled, dKb.return], [1500000, 1200000, 300000]); assert.ok(dKb.ttd.disetujui.nama);
    const bst = await ambil('bast', x => x.projectCode === PRJ); assert.strictEqual((await A.api(`/api/dok/data/bast/${bst.id}`)).maintenance_end, '2026-05-30');
    const rabK = (await A.api('/api/rabdoc')).find(x => x.projectCode === PRJ).kode; const dRab = await A.api(`/api/dok/data/rab/${encodeURIComponent(rabK)}`);
    assert.ok(dRab.items.length && dRab.total >= dRab.subtotal);
    const spk = await ambil('subkon', x => x.projectCode === PRJ); if (spk) assert.strictEqual((await A.api(`/api/dok/data/spk/${spk.id}`)).vendor.name, spk.vendor);
    const trm = await ambil('termin', x => x.projectCode === PRJ); if (trm) { const di = await A.api(`/api/dok/data/invoice/${trm.id}`); assert.strictEqual(di.total, trm.tagihan); }
    await assert.rejects(A.api('/api/dok/data/xyz/1'), e => e.status === 404);
    // semua template bawaan terisi tanpa sisa {isian}
    for (const [j, d] of [['po', dPo], ['pr', dPr], ['kasbon', dKb], ['rab', dRab]]) assert.ok(!/\{[a-z_][\w.]*(\|[a-z]+)?\}/i.test(D.render(D.BAWAAN[j], d)), j);
    // template & kop buatan pengguna (skrip/atribut on… dibuang)
    const t = await A.api('/api/dok/template/po', { method: 'PUT', body: { nama: 'PO ringkas', html: '<h1 onclick="x()">PO {number}</h1><script>alert(1)</script><table><tr><td>{items.name}</td></tr></table>' } });
    assert.strictEqual(t.pilih.po, t.template.id); assert.ok(!/script|onclick/i.test(t.template.html));
    assert.strictEqual(D.render(t.template.html, dPo).match(/<tr>/g).length, dPo.items.length);
    const kop = await A.api('/api/dok/kop', { method: 'PUT', body: { name: 'PT Uji', city: 'Bekasi', logo: 'data:image/png;base64,iVBORw0KGgo=' } });
    assert.strictEqual(kop.city, 'Bekasi'); await assert.rejects(A.api('/api/dok/kop', { method: 'PUT', body: { logo: 'javascript:alert(1)' } }), /Logo/);
    assert.strictEqual((await A.api(`/api/dok/data/po/${po.id}`)).company.name, 'PT Uji');
    const h = await A.api(`/api/dok/template/po/${t.template.id}`, { method: 'DELETE' }); assert.ok(!h.pilih.po);
  });

  it('langganan per data CMS: trial → hanya baca → lisensi ditempel; satu kode satu data; kuota pengguna', async () => {
    const db = require('../db'); const rid = (await A.api('/api/ruang')).aktif;
    await assert.rejects(A.api('/api/lisensi/aktivasi', { body: { kode: E.signLisensi({ berlaku: '2020-01-01' }) } }), e => e.status === 400 && /berakhir/i.test(e.message));
    await assert.rejects(A.api('/api/lisensi/aktivasi', { body: { kode: E.signLisensi({ device: 'DCMS-0000-0000-0000' }) } }), e => e.status === 400 && /perangkat/i.test(e.message));
    // trial habis → hanya baca: lihat & laporan jalan, perubahan ditolak 402
    await db.pool.query(`UPDATE ruang SET trial_mulai = now() - interval '31 days' WHERE id = $1`, [rid]);
    const lb = await A.api('/api/lisensi'); assert.deepStrictEqual([lb.status, lb.aktif], ['trial_berakhir', false]);
    assert.ok((await A.api('/api/m/project')).length); await A.api('/api/laporan/budget');
    await assert.rejects(A.api('/api/m/project', { body: { projectCode: 'PRJ-RO', projectName: 'x', customer: 'PT Mitra Usaha', status: 'In Progress', startDate: '2026-01-01' } }), e => e.status === 402 && e.j?.hanyaBaca && /trial/i.test(e.message));
    assert.strictEqual((await A.api('/api/ruang')).ruang.find(x => x.id === rid).langganan.status, 'trial_berakhir');
    // tempel lisensi → berlangganan, bisa mengubah lagi; kuota pengguna paket berlaku per data
    const kode = E.signLisensi({ id: 'LIC-UJI-1', klien: 'PT Uji Konstruksi', paket: 'Starter', maxUser: 1, berlaku: '2099-12-31' });
    const act = await A.api('/api/lisensi/aktivasi', { body: { kode } }); assert.deepStrictEqual([act.lisensi.status, act.lisensi.paket, act.lisensi.berlaku], ['langganan', 'Starter', '2099-12-31']);
    await A.api('/api/m/project', { body: { projectCode: 'PRJ-RO', projectName: 'Boleh lagi', customer: 'PT Mitra Usaha', status: 'In Progress', startDate: '2026-01-01' } });
    await assert.rejects(A.api('/api/tim', { body: { username: 'baru.kuota', nama: 'User Lebih', password_enc: await A.enc('rahasia123') } }), e => e.status === 403 && /Kuota langganan/i.test(e.message));
    // data CMS kedua: trial sendiri; kode yang sama ditolak
    await A.api('/api/ruang', { body: { nama: 'PT Kedua' } });
    assert.strictEqual((await A.api('/api/lisensi')).status, 'trial');
    await assert.rejects(A.api('/api/lisensi/aktivasi', { body: { kode } }), e => e.status === 409 && /sudah dipakai di data CMS "PT Uji Konstruksi"/.test(e.message));
    // dari daftar data (menu ⋮ → Aktivasi): pratinjau tidak menyimpan, kirimkan menyimpan — tanpa membuka datanya
    const kedua = (await A.api('/api/ruang')).aktif;
    await A.api('/api/ruang/pilih', { body: { id: rid } });
    // kode dikunci ke ID Data: kode untuk data lain ditolak walau perangkatnya sama
    const daftar0 = (await A.api('/api/ruang')).ruang, idKedua = daftar0.find(x => x.id === kedua).langganan.kodeData, idSatu = daftar0.find(x => x.id === rid).langganan.kodeData;
    assert.match(idKedua, /^DATA-[A-Z0-9]{4}-[A-Z0-9]{4}$/); assert.notStrictEqual(idKedua, idSatu);
    await assert.rejects(A.api(`/api/ruang/${kedua}/lisensi/pratinjau`, { body: { kode: E.signLisensi({ id: 'LIC-SALAH', klien: 'PT Uji Konstruksi', data: idSatu, namaData: 'PT Uji Konstruksi' }) } }),
      e => e.status === 400 && /dibuat untuk data CMS "PT Uji Konstruksi"/.test(e.message) && e.message.includes(idKedua));
    const kode2 = E.signLisensi({ id: 'LIC-UJI-2', klien: 'PT Kedua', paket: 'Pro', berlaku: '2099-01-31', data: idKedua, namaData: 'PT Kedua' });
    const pra = await A.api(`/api/ruang/${kedua}/lisensi/pratinjau`, { body: { kode: kode2 } });
    assert.deepStrictEqual([pra.ruang, pra.kode.paket, pra.kode.berlaku, pra.kode.data, pra.ok], ['PT Kedua', 'Pro', '2099-01-31', idKedua, undefined]);
    assert.strictEqual((await A.api('/api/ruang')).ruang.find(x => x.id === kedua).langganan.status, 'trial', 'pratinjau tidak mengaktifkan');
    await assert.rejects(A.api(`/api/ruang/${kedua}/lisensi/pratinjau`, { body: { kode } }), e => e.status === 409);
    await A.api(`/api/ruang/${kedua}/lisensi`, { body: { kode: kode2 } });
    const dk = (await A.api('/api/ruang')).ruang.find(x => x.id === kedua); assert.deepStrictEqual([dk.langganan.status, dk.langganan.paket, dk.bisaLisensi], ['langganan', 'Pro', true]);
    assert.strictEqual((await A.api('/api/lisensi')).status, 'langganan');   // data yang sedang dibuka tidak berubah
    // langganan berakhir (kode kedaluwarsa tersimpan) → hanya baca lagi sampai kode perpanjangan ditempel
    await db.pool.query(`UPDATE ruang SET lisensi_kode = $2 WHERE id = $1`, [rid, E.signLisensi({ id: 'LIC-UJI-1', berlaku: '2020-01-01' })]);
    assert.strictEqual((await A.api('/api/lisensi')).status, 'berakhir');
    await assert.rejects(A.api('/api/m/project', { body: { projectCode: 'PRJ-RO2', projectName: 'x', customer: 'PT Mitra Usaha', status: 'In Progress', startDate: '2026-01-01' } }), e => e.status === 402 && /berakhir/.test(e.message));
    await A.api('/api/lisensi/aktivasi', { body: { kode: E.signLisensi({ id: 'LIC-UJI-1', paket: 'Enterprise', maxUser: 0 }) } });   // perpanjangan: kode baru dengan ID yang sama boleh
    assert.strictEqual((await A.api('/api/lisensi')).status, 'langganan');
  });
});
