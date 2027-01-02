'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const L = require('../logika');
const LAP = require('../laporan');
const repo = require('../repo');
const RULES = require('../public/rules');
const { plainLan, isPrivateAddr, isLoopbackAddr, MASTER } = require('../server');

describe('logika.js — penomoran dokumen', () => {
  it('cekPola menerima pola valid dan menolak pola tidak valid', () => {
    assert.equal(L.cekPola('PR-{YYYY}/{MM}/{####}'), 'PR-{YYYY}/{MM}/{####}');
    assert.equal(L.cekPola(''), '');
    assert.throws(() => L.cekPola('PR-{YY}'), /harus memuat nomor urut/);
    assert.throws(() => L.cekPola('PR-{##}-{##}'), /hanya boleh punya satu/);
    assert.throws(() => L.cekPola('PR-{####}$bad'), /hanya boleh huruf/);
  });

  it('isiPola mengganti token tanggal dan padding urutan', () => {
    assert.equal(L.isiPola('PR/{YYYY}/{MM}/{####}', '2026-12-08', 7), 'PR/2026/12/0007');
    assert.equal(L.isiPola('PO-{YY}{DD}-{###}', '2026-03-05', 12), 'PO-2605-012');
    assert.equal(L.isiPola('PR-{####}', '2026-12-08'), 'PR-{####}');
  });
});

describe('logika.js — metrik, budget & costing', () => {
  it('itemsPR, nilaiBaris, dan totalPR menghitung diskon dan format lama dengan benar', () => {
    assert.equal(L.nilaiBaris({ requestQty: 10, unitPrice: 10000, discount: 10 }), 90000);
    assert.equal(L.nilaiBaris({ requestQty: 2, unitPrice: 5000, discount: 150 }), 0);
    assert.equal(L.totalPR({ material: 'Semen', requestQty: 5, unitPrice: 60000 }), 300000);
  });

  it('metrik dan ringkasBudget menghitung sisa qty dan komitmen PR/PO', () => {
    const rab = [
      { id: '1', projectCode: 'P1', rabDoc: 'RAB-1', type: 'Barang', material: 'Semen', budgetQty: 100, unitPrice: 50000, actualQty: 10, committedQty: 20, reservedQty: 5 },
    ];
    const prs = [
      { id: '10', projectCode: 'P1', rabDoc: 'RAB-1', status: 'Approved', items: [{ type: 'Barang', material: 'Semen', requestQty: 15, unitPrice: 50000, discount: 0 }] },
      { id: '11', projectCode: 'P1', rabDoc: 'RAB-1', status: 'PO Issued', items: [{ type: 'Barang', material: 'Semen', requestQty: 20, unitPrice: 55000, discount: 0 }] },
      { id: '12', projectCode: 'P1', rabDoc: 'RAB-1', status: 'Ditolak', items: [{ type: 'Barang', material: 'Semen', requestQty: 99, unitPrice: 50000, discount: 0 }] },
    ];
    const m = L.metrik(rab[0], prs);
    assert.equal(m.requested, 15);
    assert.equal(m.available, 50);
    assert.equal(m.utilized, 50);

    const ringkas = L.ringkasBudget({ project: [{ projectCode: 'P1', projectName: 'Proyek 1', budget: 10000000, contractValue: 15000000 }], rab, procurement: prs }, 'P1');
    assert.equal(ringkas.rab, 5000000);
    assert.equal(ringkas.pr, 750000);
    assert.equal(ringkas.po, 1100000);
    assert.equal(ringkas.komitmen, 1850000);
  });

  it('naikSaja hanya mempertahankan pelanggaran pada item/total yang naik', () => {
    const over = [
      { jenis: 'qty', material: 'Semen', teks: 'lebih qty', lebih: 100000 },
      { jenis: 'nilai', material: 'Besi', teks: 'lebih harga', lebih: 50000 },
      { jenis: 'proyek', teks: 'lebih proyek', lebih: 150000 },
    ];
    const lama = [
      { type: 'Barang', material: 'Semen', requestQty: 10, unitPrice: 50000, discount: 0 },
      { type: 'Barang', material: 'Besi', requestQty: 5, unitPrice: 20000, discount: 0 },
    ];
    const baruTurunSemen = [
      { type: 'Barang', material: 'Semen', requestQty: 8, unitPrice: 50000, discount: 0 },
      { type: 'Barang', material: 'Besi', requestQty: 5, unitPrice: 25000, discount: 0 },
    ];
    const filtered = L.naikSaja(over, baruTurunSemen, lama);
    assert.deepEqual(filtered.map(x => x.jenis), ['nilai']);
  });

  it('hitungCosting mencegah double-counting GL Zahir vs Faktur PI dan menghitung committed terbuka', () => {
    const all = {
      project: [{ projectCode: 'P1', projectName: 'Gedung A', customer: 'PT X', budget: 10000000, contractValue: 15000000, status: 'In Progress' }],
      rab: [
        { id: 'r1', projectCode: 'P1', rabDoc: 'RAB-1', line: 1, type: 'Barang', material: 'Semen', itemCode: 'SMN', unit: 'Zak', budgetQty: 100, unitPrice: 50000 },
        { id: 'r2', projectCode: 'P1', rabDoc: 'RAB-1', line: 2, type: 'Jasa', material: 'Upah', accountCode: '611000', unit: 'Pcs', budgetQty: 1, unitPrice: 3000000 },
      ],
      procurement: [
        { id: 'p1', kode: 'PR-1', projectCode: 'P1', rabDoc: 'RAB-1', status: 'PO Issued', poNumber: 'PO-1', poDate: '2026-11-01', vendor: 'Toko A', items: [{ type: 'Barang', material: 'Semen', requestQty: 60, unit: 'Zak', unitPrice: 50000, discount: 0 }] },
      ],
      cost: [
        { kode: 'C1', projectCode: 'P1', costCode: 'PI', description: 'Faktur pembelian PI-1', costType: 'Actual', amount: 2000000, date: '2026-11-05', status: 'Posted', source: 'Faktur Zahir' },
        { kode: 'C2', projectCode: 'P1', costCode: '611000', accountCode: '611000', description: 'JU-1 Upah', costType: 'Actual', amount: 1500000, date: '2026-11-10', status: 'Posted', source: 'GL Zahir', rabLine: 'r2' },
        { kode: 'C3', projectCode: 'P1', costCode: 'MAT', description: 'Pemakaian Semen', costType: 'Actual', amount: 1000000, date: '2026-11-12', status: 'Posted', source: 'CMS', rabLine: 'r1' },
        { kode: 'C4', projectCode: 'P1', costCode: '612000', accountCode: '612000', description: 'Sewa alat', costType: 'Actual', amount: 500000, date: '2026-11-15', status: 'Posted', source: 'GL Zahir' },
      ],
      progress: [{ projectCode: 'P1', actualPct: 40 }],
    };
    const c = L.hitungCosting(all, 'P1', { warningAt: 80, criticalAt: 90 });
    assert.equal(c.ringkas.committed, 2000000); // PO Semen 3jt - Actual Semen 1jt
    assert.equal(c.ringkas.actual, 3000000);    // 1.5jt upah + 1jt semen + 0.5jt lain (PI diabaikan karena ada GL Zahir)
    assert.equal(c.ringkas.lain, 500000);
    assert.equal(c.ringkas.progres, 40);
    assert.equal(c.bulan.length, 1);
    assert.equal(c.bulan[0].bulan, '2026-11');
  });
});

describe('laporan.js — normalizer laporan Zahir', () => {
  it('angka mengurai format Indonesia, Rp, dan angka biasa', () => {
    assert.equal(LAP.angka('Rp 1.250.000,50'), 1250000.5);
    assert.equal(LAP.angka('65.000'), 65000);
    assert.equal(LAP.angka('-12,25'), -12.25);
    assert.equal(LAP.angka(420), 420);
  });

  it('pecah dan seragam meratakan nested invoice dan menjaga nilai baris', () => {
    const raw = [{
      number: 'PI-001',
      date: '2026-11-05',
      supplier: { name: 'CV Bahan' },
      project: { id: 'zp1', code: 'PRJ-01', name: 'Gedung' },
      amount: 9999999,
      line_items: [
        { product: { code: 'SMN', name: 'Semen' }, quantity: 10, unit_price: 65000, amount: 650000 },
      ],
    }];
    const peta = {};
    const rows = LAP.seragam(raw.flatMap(r => LAP.pecah(r)), peta);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].nomor, 'PI-001');
    assert.equal(rows[0].kode_area, 'PRJ-01');
    assert.equal(rows[0].nama_pemasok, 'CV Bahan');
    assert.equal(rows[0].qty, 10);
    assert.equal(rows[0].nilai, 650000);
  });

  it('listOf mengekstrak array dari berbagai bentuk payload Zahir', () => {
    assert.deepEqual(LAP.listOf({ results: [{ id: 1 }] }), [{ id: 1 }]);
    assert.deepEqual(LAP.listOf({ data: { rows: [{ id: 2 }] } }), [{ id: 2 }]);
  });
});

describe('server.js — helper jaringan', () => {
  it('isPrivateAddr, isLoopbackAddr, dan plainLan mendeteksi alamat jaringan dengan benar', () => {
    assert.equal(isLoopbackAddr('127.0.0.1'), true);
    assert.equal(isLoopbackAddr('::1'), true);
    assert.equal(isPrivateAddr('192.168.1.25'), true);
    assert.equal(isPrivateAddr('10.0.0.5'), true);
    assert.equal(isPrivateAddr('172.16.0.1'), true);
    assert.equal(isPrivateAddr('8.8.8.8'), false);
    assert.equal(plainLan({ host: '0.0.0.0', tls: false, trust: false }), true);
    assert.equal(plainLan({ host: '127.0.0.1', tls: false, trust: false }), false);
    assert.equal(plainLan({ host: '0.0.0.0', tls: true, trust: false }), false);
  });

  it('MASTER.kontak.map memprioritaskan is_supplier/is_customer/is_employee di atas bendera portal', () => {
    const r = MASTER.kontak.map({
      is_connected_vendor_portal_as_customer: false,
      is_connected_vendor_portal_as_vendor: false,
      is_customer: null,
      is_employee: true,
      is_salesman: true,
      is_supplier: true,
    });
    assert.deepEqual(r.data, { vendor: true, pelanggan: null, karyawan: true });
  });
});

describe('repo.js — skema tabel master & modul terpisah', () => {
  it('setiap master dan modul memiliki tabel PostgreSQL tersendiri', () => {
    assert.deepEqual(Object.values(repo.MASTER_TBL), [
      'master_project_statuses',
      'master_accounts',
      'master_warehouses',
      'master_units',
      'master_products',
      'master_contacts',
      'master_product_categories',
      'master_taxes',
    ]);
    assert.deepEqual(Object.values(repo.MODUL_TBL), [
      'tenders',
      'projects',
      'rab_docs',
      'rab_items',
      'purchase_requests',
      'inventory_items',
      'stock_movements',
      'site_reports',
      'project_costs',
      'progress_reports',
      'approvals',
      'variation_orders',
      'termins',
      'subcontracts',
      'subcontract_opnames',
      'petty_cashes',
      'project_basts',
      'project_schedules',
      'worker_attendances',
      'equipment_rentals',
      'hse_inspections',
    ]);
  });

  it('mapMasterRow dan rowToDoc memetakan tipe kolom relasional dengan benar', () => {
    const prod = repo.mapMasterRow('barang', {
      zid: 'zb1', kode: 'SMN-50', nama: 'Semen 50kg', unit: 'Zak', unit_id: 'u1',
      harga: '65000.00', stok: '420.0000', kategori: 'Material', min_stok: '100.0000',
      persediaan: true, aktif: true,
    });
    assert.equal(prod.data.harga, 65000);
    assert.equal(prod.data.stok, 420);
    assert.equal(prod.data.minStok, 100);

    const cont = repo.mapMasterRow('kontak', { zid: 'k1', kode: 'V-1', nama: 'CV A', is_vendor: true, is_customer: false, is_employee: null });
    assert.deepEqual(cont.data, { vendor: true, pelanggan: false, karyawan: null });

    const proj = repo.rowToDoc('project', {
      id: 7, kode: 'PRJ-01', project_name: 'Gedung', customer: 'PT X', manager: 'Ari',
      contact_person: '', project_type: 'MEP', location: 'Jakarta',
      start_date: '2026-01-10', end_date: null, est_finish_date: null,
      status: 'In Progress', job_order: true, order_number: 'SPK-1',
      contract_value: '2500000000.00', budget: '1800000000.00', is_active: true,
      tender_no: 'TND-0001', zahir_id: 'zp1', zahir_customer_id: 'k3',
      zahir_manager_id: 'k5', zahir_status_id: 'st1', zahir_error: '',
    });
    assert.equal(proj.id, '7');
    assert.equal(proj.projectCode, 'PRJ-01');
    assert.equal(proj.contractValue, 2500000000);
    assert.equal(proj.budget, 1800000000);
    assert.equal(proj.endDate, '');
    assert.equal(proj.zahirError, undefined);
  });

  it('masterCounts mendukung object client dengan query() tanpa error', async () => {
    const fakeClient = { query: async () => ({ rows: [{ j: 'barang', n: 3 }, { j: 'gudang', n: 0 }] }) };
    assert.deepEqual(await repo.masterCounts(fakeClient), { barang: 3 });
  });
});

describe('rules.js — hak akses Zahir Online & laporan Purchase Receipt', () => {
  const RULES = require('../public/rules');
  const LAP = require('../laporan');

  it('normAturan dan punya menegakkan role Purchasing, Finance, Viewer, serta Pemilik', () => {
    const pemilik = RULES.normAturan(null, true);
    assert.equal(RULES.punya(pemilik, 'settings', 'ubah'), true);
    const pur = RULES.normAturan({ role: 'Purchasing', modul: RULES.roleMod('Purchasing'), jenis: [] }, false);
    assert.equal(RULES.punya(pur, 'procurement', 'ubah'), true);
    assert.equal(RULES.punya(pur, 'po', 'proses'), true);
    assert.equal(RULES.punya(pur, 'settings', 'ubah'), false);
    const vw = RULES.normAturan({ role: 'Viewer', modul: RULES.roleMod('Viewer'), jenis: [] }, false);
    assert.equal(RULES.punya(vw, 'reports', 'lihat'), true);
    assert.equal(RULES.punya(vw, 'procurement', 'tambah'), false);
    const custom = RULES.bersihAturan({ role: 'Custom', modul: { cost: { lihat: true, proses: true } }, jenis: ['Purchase Request'], batas: 5000000, tingkat: 2 });
    assert.equal(custom.modul.cost.proses, true);
    assert.equal(custom.modul.approval.proses, true);
    assert.equal(custom.batas, 5000000);
    assert.equal(custom.tingkat, 2);
  });

  it('laporan.js menormalkan payload Purchase Receipt beserta gudang dan nilai actual', () => {
    const rows = LAP.seragam(LAP.pecah({
      number: 'GR-001',
      date: '2026-12-10',
      supplier: { name: 'PT Bahan Jaya' },
      warehouse: { name: 'Gudang Proyek' },
      project: { id: 'zp1', code: 'PRJ-01', name: 'Gedung A' },
      line_items: [{ product: { id: 'pr1', code: 'SMN-50', name: 'Semen' }, quantity: 10, unit_price: 70000, subtotal: 700000 }],
    }), {});
    assert.equal(rows.length, 1);
    assert.equal(rows[0].nomor, 'GR-001');
    assert.equal(rows[0].gudang, 'Gudang Proyek');
    assert.equal(rows[0].nilai, 700000);
  });

  it('naikSaja tetap mempertahankan peringatan harga saat harga satuan naik', () => {
    const over = [{ jenis: 'harga', material: 'Semen', teks: 'harga naik' }];
    const kept = L.naikSaja(over, [{ type: 'Barang', material: 'Semen', requestQty: 5, unitPrice: 75000 }], [{ type: 'Barang', material: 'Semen', requestQty: 5, unitPrice: 65000 }]);
    assert.equal(kept.length, 1);
    const same = L.naikSaja(over, [{ type: 'Barang', material: 'Semen', requestQty: 5, unitPrice: 65000 }], [{ type: 'Barang', material: 'Semen', requestQty: 5, unitPrice: 65000 }]);
    assert.equal(same.length, 0);
  });
});

describe('fitur baru — perhitungan murni', () => {
  const IMP = require('../impor'); const F = require('../fitur'); const { kirimGalat } = require('../server');
  it('angka format Indonesia & internasional', () => {
    assert.equal(IMP.angka('1.250.000,50'), 1250000.5); assert.equal(IMP.angka('1,250,000.50'), 1250000.5); assert.equal(IMP.angka('Rp 15.000'), 15000);
    assert.equal(IMP.angka('2,5'), 2.5); assert.equal(IMP.angka(7), 7); assert.ok(Number.isNaN(IMP.angka('')));
  });
  it('baris RAB dari tabel: judul kelompok jadi WBS, subtotal dilewati, jasa dari kolom akun', () => {
    const r = IMP.barisRab([['No', 'Uraian', 'Vol', 'Sat', 'Harga Satuan', 'Akun'], ['', 'PEKERJAAN TANAH', '', '', '', ''], ['1', 'Galian', '10', 'M3', '50.000', '611000'], ['2', 'Pasir', '4', 'M3', '250.000', ''], ['', 'Subtotal', '', '', '', '']]);
    assert.equal(r.items.length, 2); assert.equal(r.items[0].type, 'Jasa'); assert.equal(r.items[0].wbs, 'PEKERJAAN TANAH'); assert.equal(r.items[1].type, 'Barang'); assert.equal(r.items[1].unitPrice, 250000);
    assert.throws(() => IMP.barisRab([['a', 'b']]), /Judul kolom/);
  });
  it('xlsx minimal terbaca', () => {
    const t = IMP.bacaTabel(require('./xlsx-uji').buatXlsx([['Uraian', 'Vol'], ['Bata & mortar', 3]]));
    assert.deepEqual(t, [['Uraian', 'Vol'], ['Bata & mortar', 3]]);
  });
  it('termin progress: potongan uang muka, retensi, PPN', () => {
    assert.deepEqual(F.hitungTermin({ jenis: 'Progress', progressPct: 50, retensiPct: 5, ppnPct: 11 }, { kontrak: 1e9, pctSebelum: 30, umPct: 20, retensiDitahan: 0 }), { bruto: 2e8, potDp: 4e7, retensi: 1e7, dpp: 1.5e8, ppn: 1.65e7, tagihan: 1.665e8 });
    assert.equal(F.hitungTermin({ jenis: 'Retensi', ppnPct: 0 }, { kontrak: 1e9, pctSebelum: 0, umPct: 0, retensiDitahan: 5e7 }).tagihan, 5e7);
  });
  it('kurva S berbobot nilai RAB per WBS', () => {
    const k = F.hitungKurvaS([{ workPackage: 'A', planPct: 100, actualPct: 50, date: '2026-01-01' }, { workPackage: 'B', planPct: 0, actualPct: 0, date: '2026-01-01' }],
      [{ wbs: 'A', budgetQty: 1, unitPrice: 300 }, { wbs: 'B', budgetQty: 1, unitPrice: 100 }], [], { budget: 400 });
    assert.deepEqual(k.titik, [{ tanggal: '2026-01-01', rencana: 75, aktual: 37.5 }]);
  });
  it('tingkat approval menurut nilai', () => {
    assert.equal(L.tingkatPerlu(5, { tingkat2: 10, tingkat3: 100 }), 1); assert.equal(L.tingkatPerlu(10, { tingkat2: 10, tingkat3: 100 }), 2); assert.equal(L.tingkatPerlu(500, { tingkat2: 10, tingkat3: 100 }), 3); assert.equal(L.tingkatPerlu(500, {}), 1);
  });
  it('indeks PR menjumlah qty tertahan per (proyek, jenis, material)', () => {
    const prs = [{ projectCode: 'P', status: 'Approved', rabDoc: '', items: [{ material: 'Semen', requestQty: 3 }] }, { projectCode: 'P', status: 'Ditolak', items: [{ material: 'Semen', requestQty: 9 }] }];
    assert.equal(L.metrik({ projectCode: 'P', material: 'Semen', budgetQty: 10 }, prs).available, 7);
  });
  it('galat tak terduga disamarkan, galat aplikasi diteruskan', () => {
    const res = () => ({ headersSent: false, s: 0, j: null, status(x) { this.s = x; return this; }, json(x) { this.j = x; } });
    const err = console.error; console.error = () => {};
    try {
      const a = res(); kirimGalat({ method: 'GET', originalUrl: '/x' }, a, new Error('relation "x" does not exist')); assert.equal(a.s, 500); assert.doesNotMatch(a.j.error, /relation/);
      const b = res(); kirimGalat({ method: 'GET', originalUrl: '/x' }, b, Object.assign(new Error('Qty wajib'), { status: 400 })); assert.equal(b.s, 400); assert.equal(b.j.error, 'Qty wajib');
    } finally { console.error = err; }
  });
});

describe('lisensi.js — tanda tangan Ed25519, perangkat & masa berlaku', () => {
  const crypto = require('crypto');
  const LIS = require('../lisensi');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

  it('memverifikasi lisensi sah dengan device cocok atau wildcard, dan toleran terhadap spasi/baris baru', () => {
    const dev = 'DCMS-1234-ABCD-5678';
    const kode = LIS.sign({ klien: 'PT Karya', paket: 'Pro', device: dev, berlaku: '2027-12-31', maxRuang: 3, maxUser: 15 }, privateKey);
    const wrapped = kode.slice(0, 20) + '\n  ' + kode.slice(20);
    const ok = LIS.verify(wrapped, publicKey, dev, new Date('2026-12-30T05:00:00Z'));
    assert.equal(ok.valid, true);
    assert.equal(ok.payload.klien, 'PT Karya');
    assert.equal(ok.payload.maxRuang, 3);
    assert.equal(ok.payload.maxUser, 15);
    const wild = LIS.sign({ klien: 'PT Multi', device: '*' }, privateKey);
    assert.equal(LIS.verify(wild, publicKey, 'DCMS-9999-0000-1111').valid, true);
  });

  it('menolak lisensi kadaluarsa, device tidak cocok, dan payload yang dimodifikasi', () => {
    const dev = 'DCMS-1234-ABCD-5678';
    const exp = LIS.sign({ klien: 'PT Lama', device: dev, berlaku: '2026-01-01' }, privateKey);
    const rExp = LIS.verify(exp, publicKey, dev, new Date('2026-12-30T05:00:00Z'));
    assert.equal(rExp.valid, false);
    assert.equal(rExp.expired, true);

    const locked = LIS.sign({ klien: 'PT Lain', device: 'DCMS-AAAA-BBBB-CCCC' }, privateKey);
    const rDev = LIS.verify(locked, publicKey, dev);
    assert.equal(rDev.valid, false);
    assert.match(rDev.alasan, /perangkat/);

    const parts = locked.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ v: 1, klien: 'Hacker', device: '*' })).toString('base64url');
    const rTamper = LIS.verify(`${parts[0]}.${forgedPayload}.${parts[2]}`, publicKey, dev);
    assert.equal(rTamper.valid, false);
  });
});

describe('9 menu operasional baru — perhitungan murni & hak akses', () => {
  const F = require('../fitur');
  const RULES = require('../public/rules');

  it('hitungSettlementKasbon menghitung sisa kembali dan kelebihan reimburse dengan benar', () => {
    assert.deepEqual(F.hitungSettlementKasbon(1000000, 750000), { settledAmount: 750000, returnAmount: 250000, excessAmount: 0 });
    assert.deepEqual(F.hitungSettlementKasbon(1000000, 1200000), { settledAmount: 1200000, returnAmount: 0, excessAmount: 200000 });
    assert.throws(() => F.hitungSettlementKasbon(1000000, -5), /negatif/);
  });

  it('BAST hitungAkhirPemeliharaan & statusRetensiBast mendeteksi jatuh tempo retensi', () => {
    assert.equal(F.hitungAkhirPemeliharaan('2027-01-01', 90), '2027-04-01');
    assert.equal(F.statusRetensiBast({ status: 'Masa Pemeliharaan', maintenanceEnd: '2027-01-05' }, '2027-01-10').retentionDue, 'Jatuh Tempo');
    assert.equal(F.statusRetensiBast({ status: 'Masa Pemeliharaan', maintenanceEnd: '2027-01-18' }, '2027-01-10').retentionDue, 'Segera (8 hr)');
    assert.equal(F.statusRetensiBast({ status: 'Selesai (FHO)', maintenanceEnd: '2027-01-05' }, '2027-01-10').retentionDue, 'Selesai');
  });

  it('hitungUpahAbsensi & hitungBiayaAlat menghitung upah bersih dan biaya sewa alat', () => {
    assert.deepEqual(F.hitungUpahAbsensi({ hok: 1.5, dailyRate: 150000, overtimeHours: 2, overtimeRate: 25000, kasbonDeduction: 50000 }), { grossWage: 275000, netWage: 225000 });
    assert.deepEqual(F.hitungBiayaAlat({ rate: 350000, usageQty: 8 }), { totalCost: 2800000 });
  });

  it('hitungCashflow menggabungkan masuk/keluar per bulan & minggu dan menandai periode defisit', () => {
    const cf = F.hitungCashflow({
      termin: [
        { kode: 'TRM-1', projectCode: 'P1', date: '2027-01-10', jenis: 'Uang Muka', status: 'Lunas', tagihan: 50000000 },
        { kode: 'TRM-2', projectCode: 'P1', date: '2027-02-15', jenis: 'Progress', progressPct: 30, status: 'Ditagih', tagihan: 80000000 },
      ],
      cost: [
        { kode: 'CST-1', projectCode: 'P1', date: '2027-01-20', costType: 'Actual', status: 'Posted', source: 'Kasbon Proyek', description: 'BBM', amount: 10000000 },
        { kode: 'CST-2', projectCode: 'P1', date: '2027-02-05', costType: 'Actual', status: 'Posted', source: 'Opname Subkon', description: 'Borongan', amount: 70000000 },
      ],
      procurement: [
        { kode: 'PR-1', poNumber: 'PO-1', projectCode: 'P1', poDate: '2027-02-10', vendor: 'CV A', status: 'PO Issued', items: [{ type: 'Barang', material: 'Besi', requestQty: 1, unitPrice: 60000000, discount: 0 }] },
      ],
      kasbon: [{ kode: 'KBN-1', projectCode: 'P1', date: '2027-02-12', category: 'BBM', description: 'Solar', status: 'Dicairkan', amount: 5000000 }],
      absensi: [{ kode: 'ABS-1', projectCode: 'P1', date: '2027-02-14', workerName: 'Budi', role: 'Mandor', status: 'Draft', costKode: '', netWage: 2000000 }],
      alat: [{ kode: 'ALT-1', projectCode: 'P1', startDate: '2027-02-01', endDate: '2027-02-20', equipmentName: 'Excavator', ownership: 'Sewa', vendor: 'PT Alat', status: 'Aktif Dipakai', costKode: '', totalCost: 15000000 }],
    }, { projectCode: 'P1', granularity: 'bulan' });
    assert.equal(cf.ringkas.masukAktual, 50000000);
    assert.equal(cf.ringkas.masukRencana, 80000000);
    assert.equal(cf.ringkas.keluarAktual, 80000000);
    assert.equal(cf.ringkas.keluarKomitmen, 82000000);
    assert.equal(cf.ringkas.periodeDefisit, 1);
    assert.equal(cf.periode[0].period, '2027-01');
    assert.equal(cf.periode[1].defisit, true);
  });

  it('rules.js memberi akses default role lama & baru untuk seluruh 9 menu baru', () => {
    const fin = RULES.normAturan({ role: 'Finance / Accounting', modul: { cost: { lihat: true } }, jenis: [] }, false);
    assert.equal(RULES.punya(fin, 'kasbon', 'proses'), true);
    assert.equal(RULES.punya(fin, 'cashflow', 'lihat'), true);
    assert.equal(RULES.punya(fin, 'audit', 'lihat'), true);
    const pur = RULES.normAturan({ role: 'Purchasing', modul: RULES.roleMod('Purchasing'), jenis: [] }, false);
    assert.equal(RULES.punya(pur, 'penerimaan', 'proses'), true);
    assert.equal(RULES.punya(pur, 'alat', 'ubah'), true);
  });
});
