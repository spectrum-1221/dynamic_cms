// Zahir tiruan untuk uji Dynamic CMS: login, daftar perusahaan, master (proyek/barang/gudang/kontak),
// pesanan pembelian (POST), dan laporan faktur pembelian. Bentuk respons Zahir asli BELUM TERVERIFIKASI — ini hanya perkiraan.
'use strict';
const http = require('http');
const PORT = Number(process.env.MOCK_PORT) || 3398;
const LOG = [], PO = [], SI = [];
const PROYEK = [{ id: 'zpna', code: 'N/A', name: 'N/A' }, { id: 'zp1', code: 'PRJ-2026-01', name: 'Gedung Kantor Cikarang', customer: { name: 'PT Mitra Usaha' }, start_date: '2026-01-05', end_date: '2027-03-31' },
  { id: 'zp2', code: 'PRJ-2026-02', name: 'Renovasi Pabrik Bekasi', customer: { name: 'PT Industri Jaya' }, start_date: '2026-03-01', end_date: '2026-12-20' }];
const BARANG = [{ id: 'zb1', code: 'SMN-PC50', name: 'Semen Portland 50kg', unit: { id: 'u1', name: 'Zak' }, purchase_price: 65000, quantity: 420 },
  { id: 'zb2', code: 'BSI-12', name: 'Besi Beton 12 mm', unit: { id: 'u2', name: 'Kg' }, purchase_price: 15000, quantity: 1800 },
  { id: 'zb3', code: 'PSR-BTN', name: 'Pasir Beton', unit: { id: 'u3', name: 'M3' }, purchase_price: 250000, quantity: 35 },
  { id: 'zb4', code: 'BTA-MRH', name: 'Batu Bata Merah', unit: { id: 'u4', name: 'Pcs' }, purchase_price: 1000, quantity: 12000, minimum_stock: '500', category: { name: 'Material dinding' } },
  { id: 'zb5', code: 'JS-ANGKUT', name: 'Jasa Angkut', unit: { id: 'u9', name: 'Pcs' }, is_service: true, is_tracked_as_inventory: false, category: { name: 'JASA' } }];
const GUDANG = [{ id: 'g1', code: 'GPA', name: 'Gudang Proyek A' }, { id: 'g2', code: 'HQ', name: 'Head Quarter' }];
const PROJ_LOG = [];
const KAT_LOG = [];
let RECEIPTS = [], INVOICES = [], CASHOUTS = [];   // transaksi pembelian Zahir (diisi uji lewat POST /__set)
const AK = (id, code, name) => ({ id, code, name });
const KATEGORI = [{ id: 'kc1', name: 'Bahan Baku', is_active: true, is_tracked_as_inventory: true, is_purchasable: true, is_salable: false,
    default_account: { inventory: AK('a5', '114000', 'Persediaan Bahan Baku'), partial_deliveries: AK('a6', '113300', 'Piutang Belum Terbit Faktur'), partial_receipts: AK('a7', '212000', 'Utang Belum Ditagih'), cogs: AK('a8', '510000', 'HPP Bahan Baku'), purchases_return: AK('a9', '540000', 'Retur Pembelian') } },
  { id: 'kc2', name: 'JASA', is_active: true, is_tracked_as_inventory: false, is_purchasable: true, is_salable: true, default_account: { cogs: AK('a8', '510000', 'HPP Bahan Baku') } }];
const STATUS = [{ id: 'ced921ff', name: 'Finished', is_active: true }, { id: '6b76950a', name: 'In Progress', is_active: true }, { id: '7954fc89', name: 'Not Started', is_active: true }, { id: '266212d1', name: 'Pending', is_active: true }];
const AKUN = [{ id: 'a0', code: '600000', name: 'Beban Proyek', is_parent: true }, { id: 'a1', code: '611000', name: 'Beban Upah Tukang', is_parent: false, account_type: 'Expense' }, { id: 'a2', code: '612000', name: 'Beban Sewa Alat', is_parent: false, account_type: 'Expense' }, { id: 'a3', code: '410000', name: 'Pendapatan Proyek', is_parent: false, account_type: 'Revenue' },
  ...[['a5', '114000', 'Persediaan Bahan Baku'], ['a6', '113300', 'Piutang Belum Terbit Faktur'], ['a7', '212000', 'Utang Belum Ditagih'], ['a8', '510000', 'HPP Bahan Baku'], ['a9', '540000', 'Retur Pembelian'], ['a10', '420000', 'Penjualan'], ['a11', '430000', 'Retur Penjualan']].map(([id, code, name]) => ({ id, code, name, is_parent: false }))];
const KONTAK = [{ id: 'k1', code: 'V-001', name: 'CV Bahan Bangunan', is_vendor: true, is_customer: false }, { id: 'k2', code: 'V-002', name: 'CV Mitra Material', is_vendor: true, is_customer: false },
  { id: 'k3', code: 'C-001', name: 'PT Mitra Usaha', is_vendor: false, is_customer: true }, { id: 'k4', code: 'C-002', name: 'PT Industri Jaya', is_vendor: false, is_customer: true },
  { id: 'k5', code: 'AS-00001', name: 'Ari Sentani', is_vendor: false, is_customer: false, is_employee: true }];
const FAKTUR = [{ number: 'PI-2611-001', date: '2026-11-05', supplier: { name: 'CV Bahan Bangunan' }, project: { id: 'zp1', code: 'PRJ-2026-01', name: 'Gedung Kantor Cikarang' },
  line_items: [{ product: { code: 'SMN-PC50', name: 'Semen Portland 50kg' }, quantity: 100, unit_price: 65000, amount: 6500000 }, { product: { code: 'PSR-BTN', name: 'Pasir Beton' }, quantity: 4, unit_price: 250000, amount: 1000000 }] },
  { number: 'PI-2611-002', date: '2026-11-12', supplier: { name: 'CV Mitra Material' }, project: { id: 'zx', code: 'LAIN', name: 'Proyek di luar CMS' }, line_items: [{ product: { code: 'BSI-12', name: 'Besi' }, quantity: 10, amount: 150000 }] }];
const halaman = (arr, q) => { const per = Number(q.get('per_page')) || 20, page = Number(q.get('page')) || 1; return { results: arr.slice((page - 1) * per, page * per), page_context: { page, per_page: per, total_pages: Math.max(1, Math.ceil(arr.length / per)) } }; };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), q = u.searchParams, a = req.headers.authorization || '';
  const J = (code, o) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
  let body = ''; req.on('data', c => body += c); req.on('end', () => {
    if (u.pathname === '/__log') return J(200, { LOG, PO, PROYEK, PROJ_LOG, SI, KAT_LOG, KATEGORI });
    LOG.push(req.method + ' ' + u.pathname);
    if (/^\/api\//.test(u.pathname) && !(a.startsWith('Basic ') || a === 'Bearer tok')) return J(401, { error: { message: 'Token tidak sah' } });
    const p = u.pathname;
    if (p === '/api/v2/me') return a.startsWith('Basic ') ? J(200, { access_token: 'tok', email: 'pm@mega.co.id' }) : J(200, { results: { id: 'u1' } });
    if (p === '/api/v3/user_companies') return J(404, { error: { message: 'not found' } });
    if (p === '/api/v2/user_companies') return J(200, { results: [{ id: 'c1', name: 'PT Mega Konstruksi (DEMO)', slug: '', edition: 'Enterprise', membership: { status: 'ACTIVE', expired_at: '2027-12-31' } }] });
    if (p === '/api/v2/user_companies/c1') return J(200, { access_token: 'tok', id: 'c1' });
    if (p === '/api/v2/accounts') return J(200, halaman(AKUN, q));
    if (p === '/api/v2/taxes') return J(200, halaman([{ id: 'tx1', code: 'PPN', name: 'Pajak Pertambahan Nilai', rate: 11, is_active: true, sales: { is_applicable: true }, purchases: { is_applicable: true, account: { id: 'a12', code: '116200010', name: 'PPN Masukan' } } },
      { id: 'tx2', code: 'PPNK', name: 'PPN Keluaran saja', rate: 11, is_active: true, sales: { is_applicable: true }, purchases: { is_applicable: false } }], q));
    if (p === '/__set' && req.method === 'POST') { const b = JSON.parse(body || '{}'); if (b.receipts) RECEIPTS = b.receipts; if (b.invoices) INVOICES = b.invoices; if (b.cashOuts) CASHOUTS = b.cashOuts; if (b.proyekBaru) PROYEK.push(...b.proyekBaru); if (b.proyekUbah) for (const [code, ubah] of Object.entries(b.proyekUbah)) { const x = PROYEK.find(y => y.code === code); if (x) Object.assign(x, ubah); } return J(200, { ok: true }); }
    for (const [ep, arr] of [['/api/v2/purchases_receipts', () => RECEIPTS], ['/api/v2/purchases_invoices', () => INVOICES], ['/api/v2/cash_outs', () => CASHOUTS]]) {
      if (p === ep) return J(200, halaman(arr().map(({ line_items, ...h }) => ({ ...h, total_item: 0 })), q));
      if (p.startsWith(ep + '/')) { const x = arr().find(r => r.id === decodeURIComponent(p.slice(ep.length + 1))); return x ? J(200, x) : J(404, { error: { message: 'tidak ditemukan' } }); }
    }
    if (p === '/api/v2/product_categories' && req.method === 'POST') { const b = JSON.parse(body || '{}'); KAT_LOG.push(b); if (!b.name) return J(422, { error: { message: 'name wajib' } });
      if (KATEGORI.some(x => x.name.toLowerCase() === b.name.toLowerCase())) return J(422, { error: { message: 'Nama kelompok sudah ada' } }); const x = { ...b, id: 'kc' + (KATEGORI.length + 1) }; KATEGORI.push(x); return J(201, { results: x }); }
    if (p === '/api/v2/product_categories') return J(200, halaman(KATEGORI, q));
    if (p === '/api/v2/products' && req.method === 'POST') { const b = JSON.parse(body || '{}'); KAT_LOG.push(b); if (!b.name || !b.unit?.id || !b.category?.id) return J(422, { error: { message: 'name, unit, category wajib' } });
      const x = { ...b, id: 'zb' + (BARANG.length + 10), code: b.code || 'PRD-' + String(BARANG.length + 1).padStart(4, '0'), quantity: 0 }; BARANG.push(x); return J(201, { results: x }); }
    if (p === '/api/v2/project_statuses') { if (q.get('is_active') !== 'true') return J(400, { error: { message: 'mock: is_active=true diharapkan' } }); return J(200, { count: STATUS.length, ...halaman(STATUS, q) }); }
    if (p === '/api/v2/projects' && req.method === 'POST') {
      const b = JSON.parse(body || '{}'); if (!b.code || !b.name || !b.customer?.id) return J(422, { error: { message: 'code, name, customer wajib' } });
      if (PROYEK.some(x => x.code === b.code)) return J(422, { error: { message: 'Kode proyek sudah ada' } });
      if (b.parent?.id && !PROYEK.some(x => x.id === b.parent.id && x.is_parent === true)) return J(422, { error: { message: 'Parent harus proyek induk (is_parent)' } });
      const x = { ...b, id: 'np' + (PROYEK.length + 1) }; PROYEK.push(x); PROJ_LOG.push(['POST', b]); return J(201, { results: x });
    }
    const mp = p.match(/^\/api\/v2\/projects\/([^/]+)$/);
    if (mp && req.method === 'GET') { const x = PROYEK.find(y => y.id === mp[1]); if (!x) return J(404, { error: { message: 'not found' } }); return J(200, { results: { ...x, other_fields: (x.other_fields || []).map((f, n) => ({ id: f.id || 'of' + n, created: {}, data: { id: x.id }, end_point: 'projects', key: f.key, type: f.type, value: f.value === '' ? null : f.value })) } }); }
    if (mp && req.method === 'PUT' && !(JSON.parse(body || '{}').reason || q.get('reason'))) return J(400, { error: { message: 'Reason wajib diisi.' } });
    if (mp && req.method === 'PUT') { const i = PROYEK.findIndex(x => x.id === mp[1]); if (i < 0) return J(404, { error: { message: 'not found' } }); const b = JSON.parse(body || '{}'); PROYEK[i] = { ...PROYEK[i], ...b, id: mp[1] }; PROJ_LOG.push(['PUT', b, mp[1]]); return J(200, { results: PROYEK[i] }); }
    if (p === '/api/v2/projects') { const sr = (q.get('search') || '').toLowerCase(); return J(200, halaman(PROYEK.filter(x => !sr || (x.code + ' ' + x.name).toLowerCase().includes(sr)), q)); }
    if (p === '/api/v2/products') { const w = q.get('warehouse[id]'); if (!w) return J(200, halaman(BARANG, q)); const st = { g1: { zb1: 420, zb2: 1800, zb4: 300 }, g2: { zb1: 15 } }[w] || {}; return J(200, halaman(BARANG.filter(b => !b.is_service).map(b => { const { quantity, ...r } = b; return { ...r, quantity: st[b.id] ?? 0 }; }), q)); }
    if (p === '/api/v2/warehouses') return J(200, halaman(GUDANG, q));
    if (p === '/api/v2/extras/inventory_by_warehouse' && process.env.MOCK_INV_KOSONG) return J(200, halaman([], q));
    if (p === '/api/v2/extras/inventory_by_warehouse') { const st = { g1: { zb1: 420, zb2: 1800, zb4: 300, zb3: 0 }, g2: { zb1: 15 } }; const pid = q.get('product[id]'); const rows = [];
      for (const [gid, m] of Object.entries(st)) for (const [id, qty] of Object.entries(m)) { if (pid && pid !== id) continue; const b = BARANG.find(x => x.id === id), g = GUDANG.find(x => x.id === gid); rows.push({ warehouse: { id: g.id, code: g.code, name: g.name }, product: { id, code: b.code, name: b.name, is_tracked_as_inventory: true, is_active: true }, category: { name: b.category?.name || 'Umum' }, unit: b.unit, quantity: { on_hand: qty, on_order: 0, on_hold: 0, available: qty }, unit_cost: b.purchase_price, minimum_stock: gid === 'g2' && id === 'zb1' ? 100 : Number(b.minimum_stock || 0) }); }
      return J(200, halaman(rows, q)); }
    if (p === '/api/v2/dashboards/product_stock') return J(200, { ready_stok: 3, less_than_minimum_stock: 0, out_of_stock: 1, warehouse_has_stock: 1 });
    if (p === '/api/v2/reports/general_ledger') { if (q.get('project[code][$gte]') !== 'PRJ-2026-01') return J(200, { results: [], page_context: { total_pages: 1 } });
      return J(200, { results: [
        { account: { code: '611000', name: 'Beban Upah Tukang' }, transactions: [{ transaction: { number: 'JU-2611-01', date: '2026-11-20' }, description: 'Upah tukang minggu 3', debit: 5000000, credit: 0 }] },
        { account: { code: '612000', name: 'Beban Sewa Alat' }, transactions: [{ transaction: { number: 'KK-2611-07', date: '2026-11-22' }, description: 'Sewa molen', debit: 2500000, credit: 0 }] },
        { account: { code: '111000', name: 'Kas' }, transactions: [{ transaction: { number: 'JU-2611-01', date: '2026-11-20' }, description: 'Upah tukang minggu 3', debit: 0, credit: 5000000 }] }], page_context: { total_pages: 1 } }); }
    if (p === '/api/v2/units') return J(200, halaman([{ id: 'u1', code: 'ZAK', name: 'Zak' }, { id: 'u2', code: 'KG', name: 'Kg' }, { id: 'u9', code: 'PCS', name: 'Pcs' }], q));
    if (p === '/api/v2/contacts') return J(200, halaman(KONTAK, q));
    if (p === '/api/v2/purchases_orders') return J(404, { error: { message: 'Route not found' } });
    if (p === '/api/v2/purchase_orders' && req.method === 'POST') {
      const b = JSON.parse(body || '{}');
      if (!b.supplier?.id || !Array.isArray(b.line_items) || !b.line_items.length || b.line_items.some(l => !l.product?.id && !l.account?.id)) return J(422, { error: { message: 'supplier dan line_items wajib' } });
      PO.push(b); return J(201, { results: { id: 'po' + PO.length, number: b.number } });
    }
    const mpo = p.match(/^\/api\/v2\/purchase_orders\/([^/]+)$/);
    if (mpo && req.method === 'PUT' && !(JSON.parse(body || '{}').reason || q.get('reason'))) return J(400, { error: { message: 'Reason wajib diisi.' } });
    if (mpo && req.method === 'PUT') { const i = Number(mpo[1].replace('po', '')) - 1; if (!PO[i] || PO[i].dihapus) return J(404, { error: { message: 'not found' } }); PO[i] = { ...JSON.parse(body || '{}'), diubah: true }; return J(200, { results: { id: mpo[1], number: PO[i].number } }); }
    if (mpo && req.method === 'DELETE' && !(JSON.parse(body || '{}').reason || q.get('reason'))) return J(400, { error: { message: 'Reason wajib diisi.' } });
    if (mpo && req.method === 'DELETE') { const i = Number(mpo[1].replace('po', '')) - 1; if (!PO[i] || PO[i].dihapus) return J(404, { error: { message: 'not found' } }); PO[i].dihapus = true; return J(200, { results: { id: mpo[1] } }); }
    if (p === '/api/v2/reports/purchases_invoice_detail') return J(404, { error: { message: 'Route not found' } });
    if (p === '/api/v2/reports/purchase_invoice_detail') { const d1 = q.get('date[$gte]'), d2 = q.get('date[$lte]'); return J(200, { results: FAKTUR.filter(f => f.date >= d1 && f.date <= d2), page_context: { total_pages: 1 } }); }
    if (p === '/api/v2/sales_invoices' && req.method === 'POST') { const b = JSON.parse(body || '{}'); if (!b.customer?.id || !b.line_items?.length) return J(422, { error: { message: 'customer dan line_items wajib' } }); SI.push(b); return J(201, { results: { id: 'si' + SI.length, number: b.number } }); }
    J(404, { error: { message: 'mock: ' + p } });
  });
}).listen(PORT, '127.0.0.1', () => console.log('mock Zahir di ' + PORT));
