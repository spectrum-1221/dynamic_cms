// Membaca laporan API Zahir (/api/v2/reports/...) dan menyeragamkan barisnya untuk dasbor.
// Bentuk respons laporan Zahir BELUM TERVERIFIKASI: bisa datar (kunci "customer__name"), bisa bersarang
// (transaksi → baris rincian), bisa dikelompokkan per tanggal. Karena itu setiap catatan "dipecah" sampai baris terdalam,
// kuncinya diratakan (customer.name / customer__name → customer.name), lalu tiap kolom dasbor dicari dari daftar kandidat.
'use strict';

const LAPORAN = {
  penawaran: { ep: '/api/v2/reports/sales_quotation_detail', query: { label_currency: 'Base Currency', display_currency: 'amount' }, period: ['daily', 'this-month', null] },
  penjualan: { ep: '/api/v2/reports/sales_invoice_detail', query: { label_currency: 'Base Currency', display_currency: 'amount' }, period: ['daily', 'this-month', null] },
  pindah: { ep: '/api/v2/reports/inventory_transfer_detail', query: {}, period: ['daily', null] },
  pembelian: { ep: ['/api/v2/reports/purchases_invoice_detail', '/api/v2/reports/purchase_invoice_detail'], query: { label_currency: 'Base Currency', display_currency: 'amount' }, period: ['daily', 'this-month', null] },
  penerimaan: { ep: ['/api/v2/reports/purchases_receipt_detail', '/api/v2/reports/purchase_receipt_detail', '/api/v2/reports/good_receipt_detail', '/api/v2/reports/goods_receipt_detail'], directEp: ['/api/v2/purchases_receipts', '/api/v2/purchase_receipts', '/api/v2/good_receipts', '/api/v2/goods_receipts'], query: { label_currency: 'Base Currency', display_currency: 'amount' }, period: ['daily', 'this-month', null] },
};

const normKunci = k => String(k).toLowerCase().replace(/__/g, '.');
// kunci skalar diratakan; array objek rincian dikembalikan terpisah sebagai "anak".
// Array salesman (employees[].contact) diringkas jadi nama-nama dipisah koma (+ id pertama) — bukan dianggap baris rincian.
const SALES_ARR = /^(employees?|salesm[ae]n|sales_persons?|salespersons?)$/;
const BUKAN_RINCIAN = /^(taxes|attachments?|files?|term_of_payments|payments|others|tags|links|addresses|histories|approvals?|logs)$/;
function ratakan(o, pre, out, anak) {
  for (const [k0, v] of Object.entries(o || {})) {
    const nk = normKunci(k0), k = pre ? pre + '.' + nk : nk;
    if (Array.isArray(v)) {
      const obj = v.filter(x => x && typeof x === 'object');
      if (SALES_ARR.test(nk) && obj.length) {
        const nama = obj.map(x => (x.contact && (x.contact.name || x.contact.company_name)) || x.name || '').filter(Boolean);
        const id = obj.map(x => (x.contact && x.contact.id) || x.contact_id || x.id).find(x => x != null);
        if (nama.length) out[k + '.contact.name'] = [...new Set(nama)].join(', ');
        if (id != null) out[k + '.contact.id'] = id;
        const kode = obj.map(x => x.contact && x.contact.code).filter(Boolean); if (kode.length) out[k + '.contact.code'] = kode[0];
      } else if (obj.length) { if (!BUKAN_RINCIAN.test(nk)) anak.push([k, v]); }
      else if (v.length) out[k] = v.join(', ');
    }
    else if (v && typeof v === 'object') ratakan(v, k, out, anak);
    else out[k] = v;
  }
}
// pecah catatan bersarang menjadi baris terdalam. Kunci level luar disimpan dengan awalan "induk." (leluhur terdekat menang),
// supaya total dokumen (amount/total di header) tidak terbaca sebagai nilai baris rincian.
function pecah(rec, ctx = {}, depth = 0, out = []) {
  const datar = {}, anak = []; ratakan(rec, '', datar, anak);
  const gab = {}; for (const [k, v] of Object.entries(ctx)) gab[k.startsWith('induk.') ? k : 'induk.' + k] = v;
  Object.assign(gab, datar);
  // array rincian: pilih yang paling banyak elemennya (details / line_items / items / data …)
  const pilihan = anak.filter(([, v]) => v.length);
  const arr = pilihan.find(([k]) => /(^|\.)(details?|line_items|items|lines|data|transactions|results)$/.test(k)) || pilihan.sort((a, b) => b[1].length - a[1].length)[0];
  if (!arr || depth > 4) { out.push(gab); return out; }
  for (const x of arr[1]) if (x && typeof x === 'object') pecah(x, gab, depth + 1, out);
  return out;
}

const K = {
  tanggal: ['date', 'transaction_date', 'tanggal', 'transaction.date', 'induk.date', 'induk.transaction_date', 'induk.tanggal'],
  nomor: ['number', 'transaction_number', 'transaction.number', 'nomor', 'nojurnal', 'no', 'document_number', 'induk.number', 'induk.transaction_number', 'induk.nomor', 'induk.nojurnal'],
  status: ['status.name', 'status', 'transaction_status', 'induk.status.name', 'induk.status'],
  customer_id: ['customer.id', 'contact.id', 'induk.customer.id', 'induk.contact.id'],
  kode_pelanggan: ['customer.code', 'contact.code', 'customer_code', 'contact_code', 'induk.customer.code', 'induk.contact.code'],
  nama_pelanggan: ['customer.name', 'contact.name', 'customer_name', 'contact_name', 'customer.company_name', 'nama_pelanggan', 'customer', 'contact', 'induk.customer.name', 'induk.contact.name', 'induk.customer_name', 'induk.contact_name'],
  salesman_id: ['employees.contact.id', 'employee.contact.id', 'salesman.id', 'induk.employees.contact.id', 'induk.employee.contact.id', 'induk.salesman.id'],
  nama_salesman: ['employees.contact.name', 'employee.contact.name', 'induk.employees.contact.name', 'induk.employee.contact.name', 'salesman.name', 'salesmen.name', 'sales_person.name', 'salesperson.name', 'employee.name', 'salesman_name', 'sales_name', 'salesman', 'salesperson', 'induk.salesman.name', 'induk.salesmen.name', 'induk.employee.name', 'induk.salesman_name', 'induk.salesman'],
  kode_area: ['project.code', 'project_code', 'induk.project.code', 'induk.project_code'],
  zid_area: ['project.id', 'project_id', 'induk.project.id', 'induk.project_id'],
  nama_pemasok: ['supplier.name', 'vendor.name', 'contact.name', 'supplier_name', 'induk.supplier.name', 'induk.vendor.name', 'induk.contact.name', 'induk.supplier_name'],
  nama_area: ['project.name', 'project_name', 'nama_proyek', 'project', 'induk.project.name', 'induk.project_name', 'induk.project'],
  nama_dept: ['department.name', 'department_name', 'department', 'induk.department.name', 'induk.department_name'],
  product_id: ['product.id', 'item.id'],
  kode_produk: ['product.code', 'product_code', 'item.code', 'kode_barang', 'kode_produk'],
  nama_produk: ['product.name', 'product_name', 'item.name', 'nama_barang', 'nama_produk', 'product'],
  kelompok: ['product.product_category.name', 'product.category.name', 'product_category.name', 'category.name', 'product_category_name', 'category_name', 'kelompok'],
  satuan: ['unit.name', 'unit.code', 'unit_name', 'unit_code', 'satuan', 'unit'],
  qty: ['jumlah', 'jumlah.value', 'quantity', 'qty', 'quantity_origin', 'qty_origin', 'kuantitas'],
  harga: ['unit_price', 'price', 'harga', 'unit_price_origin'],
  diskon: ['discount.amount', 'discount_amount', 'diskon'],
  nilai: ['amount', 'subtotal', 'sub_total', 'total', 'total_price', 'net_amount', 'amount_origin', 'nilai', 'total_amount', 'line_total'],
  gudang: ['warehouse.name', 'warehouse_name', 'warehouse', 'induk.warehouse.name', 'induk.warehouse_name', 'induk.warehouse'],
  gudang_asal: ['origin_warehouse.name', 'from_warehouse.name', 'source_warehouse.name', 'warehouse_from.name', 'origin_warehouse_name', 'from_warehouse_name', 'origin_warehouse', 'from_warehouse', 'gudang_asal',
    'induk.origin_warehouse.name', 'induk.from_warehouse.name', 'induk.source_warehouse.name', 'induk.origin_warehouse_name', 'induk.from_warehouse_name'],
  gudang_tujuan: ['destination_warehouse.name', 'to_warehouse.name', 'target_warehouse.name', 'warehouse_to.name', 'destination_warehouse_name', 'to_warehouse_name', 'destination_warehouse', 'to_warehouse', 'gudang_tujuan',
    'induk.destination_warehouse.name', 'induk.to_warehouse.name', 'induk.target_warehouse.name', 'induk.destination_warehouse_name', 'induk.to_warehouse_name'],
  keterangan: ['description', 'note', 'notes', 'keterangan', 'memo', 'induk.description', 'induk.note', 'induk.keterangan'],
};
const isi = v => v != null && v !== '' && typeof v !== 'object';
// cadangan bila nama kolom qty/nilai di laporan berbeda dari kandidat: cari kunci baris (bukan induk) yang namanya mengandung kata itu
const POLA = { qty: /(^|[._])(quantity|qty|jumlah|kuantitas)([._]|$)/, nilai: /(^|[._])(amount|subtotal|sub_total|total|nilai)([._]|$)/ };
function cari(row, nama) {
  // qty: kolom "jumlah" laporan Zahir didahulukan; kandidat bernilai 0 dilewati bila ada kandidat lain yang terisi
  if (nama === 'qty') {
    let nol = null;
    const coba = (k, v) => { if (!isi(v)) return null; if (angka(v) !== 0) return { v, k }; if (!nol) nol = { v, k }; return null; };
    for (const c of K.qty) { const x = coba(c, row[c]); if (x) return x; }
    for (const [k, v] of Object.entries(row)) if (!k.startsWith('induk.') && POLA.qty.test(k) && !/(tax|pajak|discount|diskon|price|harga|amount|nilai|total)/.test(k)) { const x = coba(k, v); if (x) return x; }
    return nol || { v: '', k: null };
  }
  for (const c of K[nama]) if (isi(row[c])) return { v: row[c], k: c };
  if (POLA[nama]) for (const [k, v] of Object.entries(row)) if (!k.startsWith('induk.') && POLA[nama].test(k) && isi(v) && !/(tax|pajak|discount|diskon|price|harga)/.test(k)) return { v, k };
  return { v: '', k: null };
}
function angka(v) {
  if (typeof v === 'number') return v; let s = String(v ?? '').replace(/\s/g, '').replace(/^Rp\.?/i, ''); if (!s) return 0;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.'); else s = s.replace(/,/g, '');
  const n = Number(s); return Number.isFinite(n) ? n : 0;
}
const tgl10 = v => { const m = /(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); if (m) return `${m[1]}-${m[2]}-${m[3]}`; const d = /(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(String(v || '')); return d ? `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : ''; };

// baris rincian → kolom dasbor; peta mencatat kunci sumber yang terpakai (untuk layar "Cek respons API")
function seragam(baris, peta) {
  return baris.map(r => {
    const o = {};
    for (const f of Object.keys(K)) { const x = cari(r, f); o[f] = x.v; if (x.k && !peta[f]) peta[f] = x.k; }
    o.tanggal = tgl10(o.tanggal); o.qty = angka(o.qty); o.harga = angka(o.harga); o.diskon = angka(o.diskon);
    o.nilai = isi(o.nilai) ? angka(o.nilai) : o.qty * o.harga - o.diskon;
    for (const f of ['kode_area', 'zid_area', 'nama_pemasok', 'salesman_id', 'customer_id', 'product_id', 'nomor', 'status', 'kode_pelanggan', 'nama_pelanggan', 'nama_salesman', 'nama_area', 'nama_dept', 'kode_produk', 'nama_produk', 'kelompok', 'satuan', 'gudang', 'gudang_asal', 'gudang_tujuan', 'keterangan']) o[f] = String(o[f] ?? '').trim();
    return o;
  }).filter(o => o.nomor || o.kode_produk || o.nama_produk);
}
// penawaran: satu baris per dokumen
function perDokumen(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = r.nomor || (r.tanggal + '|' + r.nama_pelanggan); let d = m.get(k);
    if (!d) { d = { transaction_id: k, tanggal: r.tanggal, nomor: r.nomor, status: r.status, keterangan: r.keterangan, contact_id: r.customer_id || r.kode_pelanggan || r.nama_pelanggan, kode_pelanggan: r.kode_pelanggan, nama_pelanggan: r.nama_pelanggan,
      salesman_id: r.salesman_id || r.nama_salesman, nama_salesman: r.nama_salesman, project_id: r.nama_area, nama_area: r.nama_area, nama_dept: r.nama_dept, qty: 0, jumlah_item: 0, nilai: 0 }; m.set(k, d); }
    d.qty += r.qty; d.jumlah_item++; d.nilai += r.nilai;
  }
  return [...m.values()];
}
// baris barang per dokumen (penawaran / faktur penjualan) untuk top pelanggan & barang per salesman
function penawaranBaris(rows) {
  return rows.filter(r => r.kode_produk || r.nama_produk).map(r => ({ transaction_id: r.nomor, tanggal: r.tanggal, no_invoice: r.nomor, status: r.status,
    contact_id: r.customer_id || r.kode_pelanggan || r.nama_pelanggan, kode_pelanggan: r.kode_pelanggan, nama_pelanggan: r.nama_pelanggan,
    salesman_id: r.salesman_id || r.nama_salesman, nama_salesman: r.nama_salesman, project_id: r.nama_area, nama_area: r.nama_area,
    product_id: r.product_id || r.kode_produk || r.nama_produk, kode_produk: r.kode_produk, nama_produk: r.nama_produk, kelompok: r.kelompok, satuan: r.satuan, qty: r.qty, nilai: r.nilai }));
}
// pindah gudang: satu baris per dokumen × barang (gudang tujuan = tempat barang diminta)
function perBaris(rows) {
  return rows.map(r => ({ transaction_id: r.nomor, tanggal: r.tanggal, nomor: r.nomor, keterangan: r.keterangan, arah: 'masuk',
    gudang_asal: r.gudang_asal, warehouse_id: r.gudang_tujuan, nama_gudang: r.gudang_tujuan, project_id: r.nama_area, nama_area: r.nama_area,
    product_id: r.product_id || r.kode_produk || r.nama_produk, kode_produk: r.kode_produk, nama_produk: r.nama_produk, kelompok: r.kelompok, satuan: r.satuan, qty: r.qty, nilai: r.nilai }));
}
const listOf = j => {
  const a = Array.isArray(j) ? j : (j && (j.results ?? j.data ?? j.items ?? j.rows ?? j.contacts ?? j.records ?? j.list));
  if (Array.isArray(a)) return a;
  if (a && typeof a === 'object') { for (const v of Object.values(a)) if (Array.isArray(v)) return v; }
  if (j && typeof j === 'object') { for (const v of Object.values(j)) if (Array.isArray(v) && (!v.length || typeof v[0] === 'object')) return v; }
  return [];
};

module.exports = { LAPORAN, pecah, seragam, perDokumen, perBaris, penawaranBaris, listOf, angka, K };
