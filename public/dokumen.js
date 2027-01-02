// Cetak dokumen resmi: template HTML dengan isian {field} yang bisa diubah pengguna (seperti desain cetak Zahir).
// Dipakai di browser (window.DOK) dan di server (require) — server memakai sanitasi & daftar jenis; browser merender & mencetak.
//
// Bahasa template:
//   {number}                 isian biasa (otomatis diformat: angka → 1.234.567, tanggal ISO → 02/01/2027)
//   {total|rupiah}           Rp 1.234.567          {total|terbilang}  satu juta … rupiah
//   {date|panjang}           2 Januari 2027         {qty|angka}        1.234,5
//   {company.logo}           gambar logo (atau kosong)
//   Baris tabel (<tr>) yang memuat {items.xxx} diulang untuk setiap baris items (begitu juga {checklist.xxx}).
(function (root) {
  const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const N = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const angka = v => N(v).toLocaleString('id-ID', { maximumFractionDigits: 4 });
  const rupiah = v => (N(v) < 0 ? '-Rp ' : 'Rp ') + Math.abs(Math.round(N(v))).toLocaleString('id-ID');
  const tglPendek = s => ISO.test(s || '') ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : String(s ?? '');
  const tglPanjang = s => ISO.test(s || '') ? `${Number(s.slice(8, 10))} ${BULAN[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}` : String(s ?? '');

  // terbilang bahasa Indonesia (bilangan bulat, sen dibulatkan)
  const SATU = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
  function kata(n) {
    if (n < 12) return SATU[n];
    if (n < 20) return kata(n - 10) + ' belas';
    if (n < 100) return kata(Math.floor(n / 10)) + ' puluh' + (n % 10 ? ' ' + kata(n % 10) : '');
    if (n < 200) return 'seratus' + (n - 100 ? ' ' + kata(n - 100) : '');
    if (n < 1000) return kata(Math.floor(n / 100)) + ' ratus' + (n % 100 ? ' ' + kata(n % 100) : '');
    if (n < 2000) return 'seribu' + (n - 1000 ? ' ' + kata(n - 1000) : '');
    for (const [b, nm] of [[1e12, 'triliun'], [1e9, 'miliar'], [1e6, 'juta'], [1e3, 'ribu']]) if (n >= b) return kata(Math.floor(n / b)) + ' ' + nm + (n % b ? ' ' + kata(n % b) : '');
    return '';
  }
  function terbilang(v) { const n = Math.round(Math.abs(N(v))); if (!n) return 'nol rupiah'; const t = kata(n) + ' rupiah'; return (N(v) < 0 ? 'minus ' : '') + t.charAt(0).toUpperCase() + t.slice(1); }

  // ---- sanitasi template (template ditulis pengguna; nilai isian selalu di-escape) ----
  function bersihkan(html) {
    return String(html || '').slice(0, 300000)
      .replace(/<\s*(script|iframe|object|embed|noscript|template|textarea|select)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/<\s*\/?\s*(script|iframe|object|embed|link|meta|base|form|input|button|textarea|select)\b[^>]*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(href|src|xlink:href|action|formaction)\s*=\s*("|')\s*(javascript|vbscript|data:(?!image\/(png|jpe?g|gif|webp|svg\+xml);base64,))[^"']*\2/gi, '$1=$2#$2')
      .replace(/expression\s*\(|url\s*\(\s*['"]?\s*javascript:/gi, '');
  }

  // ---- ambil nilai isian ----
  const ambil = (data, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), data);
  function format(v, filter, path) {
    if (filter === 'rupiah') return esc(rupiah(v));
    if (filter === 'terbilang') return esc(terbilang(v));
    if (filter === 'panjang') return esc(tglPanjang(v));
    if (filter === 'angka') return esc(angka(v));
    if (filter === 'persen') return esc(angka(v) + '%');
    if (filter === 'besar') return esc(String(v ?? '').toUpperCase());
    if (/(^|\.)logo$/.test(path)) return v ? `<img src="${esc(v)}" alt="" style="max-height:70px;max-width:200px">` : '';
    if (typeof v === 'number') return esc(angka(v));
    if (typeof v === 'string' && ISO.test(v)) return esc(tglPendek(v));
    return esc(v ?? '').replace(/\n/g, '<br>');
  }
  const PH = /\{\s*([a-zA-Z_][\w.]*)\s*(?:\|\s*([a-z]+)\s*)?\}/g;
  function isi(html, data, ctx) { return html.replace(PH, (m, path, filter) => { const v = ctx && path.startsWith(ctx.nama + '.') ? ambil(ctx.baris, path.slice(ctx.nama.length + 1)) : ambil(data, path); return format(v, filter, path); }); }
  const LARIK = ['items', 'checklist'];
  // elemen dengan data-jika="isian" hanya tampil bila isian itu terisi (mis. baris NPWP di kop)
  const kosong = v => v == null || v === '' || (Array.isArray(v) && !v.length);
  const jika = (html, data) => { for (let i = 0; i < 5; i++) { const baru = html.replace(/<(div|p|span|li|tr|td|small|b|i|strong|em|h[1-6])\b([^>]*?)\sdata-jika\s*=\s*"([\w.]+)"([^>]*)>((?:(?!<\1\b)[\s\S])*?)<\/\1\s*>/gi, (m, tag, a, path, b, inner) => kosong(ambil(data, path)) ? '' : `<${tag}${a}${b}>${inner}</${tag}>`); if (baru === html) break; html = baru; } return html; };
  function render(template, data) {
    let html = jika(bersihkan(template), data);
    // baris tabel berulang
    html = html.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, tr => {
      const nama = LARIK.find(a => new RegExp('\\{\\s*' + a + '\\.').test(tr)); if (!nama) return tr;
      const list = Array.isArray(data[nama]) ? data[nama] : [];
      return list.map(baris => isi(tr, data, { nama, baris })).join('');
    });
    return isi(html, data);
  }

  // ---- jenis dokumen & daftar isian (panel kanan editor) ----
  const UMUM = [
    ['company', 'Perusahaan', [['name', 'Nama perusahaan'], ['address', 'Alamat'], ['phone', 'Telepon'], ['email', 'Email'], ['npwp', 'NPWP'], ['city', 'Kota'], ['logo', 'Logo']]],
    ['project', 'Proyek', [['code', 'Kode proyek'], ['name', 'Nama proyek'], ['customer', 'Pelanggan / owner'], ['location', 'Lokasi'], ['manager', 'Manajer proyek']]],
    ['ttd', 'Tanda tangan', [['dibuat.nama', 'Dibuat oleh'], ['dibuat.tanggal', 'Tanggal dibuat'], ['diperiksa.nama', 'Diperiksa oleh (approval tingkat 1)'], ['diperiksa.tanggal', 'Tanggal diperiksa'], ['disetujui.nama', 'Disetujui oleh (approval akhir)'], ['disetujui.tanggal', 'Tanggal disetujui']]],
    ['printed', 'Cetak', [['date', 'Tanggal cetak'], ['user', 'Dicetak oleh']]],
  ];
  const BARIS_BELI = ['items', 'Baris barang / jasa (berulang)', [['no', 'No.'], ['type', 'Jenis'], ['code', 'Kode'], ['name', 'Nama barang / jasa'], ['qty', 'Kuantitas'], ['unit', 'Satuan'], ['price', 'Harga satuan'], ['discount', 'Diskon %'], ['tax_code', 'Kode pajak'], ['tax', 'Pajak'], ['amount', 'Jumlah']]];
  const JENIS = {
    rab: { nama: 'RAB', modul: 'rab', isian: [[null, 'Dokumen', [['number', 'Nomor RAB'], ['date', 'Tanggal'], ['description', 'Keterangan'], ['total_goods', 'Total barang'], ['total_services', 'Total jasa'], ['subtotal', 'Subtotal'], ['tax_total', 'Total pajak'], ['total', 'Total'], ['item_count', 'Jumlah baris']]],
      ['items', 'Baris RAB (berulang)', [['no', 'No.'], ['type', 'Jenis'], ['group', 'Jenis RAB / kelompok'], ['code', 'Kode barang / akun'], ['name', 'Uraian'], ['wbs', 'WBS'], ['qty', 'Volume'], ['unit', 'Satuan'], ['price', 'Harga satuan'], ['tax_code', 'Kode pajak'], ['tax', 'Pajak'], ['amount', 'Jumlah']]]] },
    pr: { nama: 'Purchase Request (PR)', modul: 'procurement', isian: [[null, 'Dokumen', [['number', 'Nomor PR'], ['date', 'Tanggal'], ['needed_date', 'Tanggal dibutuhkan'], ['requester', 'Pemohon'], ['warehouse', 'Gudang'], ['rab', 'No. RAB'], ['notes', 'Catatan'], ['status', 'Status'], ['subtotal', 'Subtotal'], ['tax_total', 'Total pajak'], ['total', 'Total']]],
      ['vendor', 'Pemasok usulan', [['name', 'Nama pemasok']]], BARIS_BELI] },
    po: { nama: 'Purchase Order (PO)', modul: 'po', isian: [[null, 'Dokumen', [['number', 'Nomor PO'], ['date', 'Tanggal PO'], ['pr_number', 'No. PR'], ['zahir_number', 'No. PO Zahir'], ['requester', 'Pemohon'], ['warehouse', 'Dikirim ke gudang'], ['notes', 'Catatan PO'], ['subtotal', 'Subtotal'], ['tax_total', 'Total pajak'], ['total', 'Total']]],
      ['vendor', 'Pemasok', [['name', 'Nama pemasok']]], BARIS_BELI] },
    spk: { nama: 'SPK Subkontraktor', modul: 'subkon', isian: [[null, 'Dokumen', [['number', 'Nomor SPK'], ['date', 'Tanggal'], ['work', 'Pekerjaan'], ['scope', 'Lingkup pekerjaan'], ['start_date', 'Tanggal mulai'], ['end_date', 'Tanggal selesai'], ['contract_value', 'Nilai kontrak'], ['retention_pct', 'Retensi %'], ['retention_value', 'Nilai retensi'], ['status', 'Status']]],
      ['vendor', 'Subkontraktor', [['name', 'Nama subkontraktor']]]] },
    opname: { nama: 'Berita Acara Opname', modul: 'subkon', isian: [[null, 'Dokumen', [['number', 'Nomor opname'], ['date', 'Tanggal'], ['spk_number', 'No. SPK'], ['work', 'Pekerjaan'], ['contract_value', 'Nilai kontrak SPK'], ['progress_pct', 'Progress kumulatif %'], ['value', 'Nilai opname'], ['retention', 'Retensi'], ['paid', 'Dibayar'], ['notes', 'Catatan'], ['status', 'Status']]],
      ['vendor', 'Subkontraktor', [['name', 'Nama subkontraktor']]]] },
    bast: { nama: 'BAST (PHO / FHO)', modul: 'bast', isian: [[null, 'Dokumen', [['number', 'Nomor BAST'], ['type', 'Jenis berita acara'], ['date', 'Tanggal serah terima'], ['spk_number', 'No. SPK'], ['owner', 'Pihak owner'], ['pic', 'PIC kontraktor'], ['retention_days', 'Masa pemeliharaan (hari)'], ['maintenance_start', 'Mulai pemeliharaan'], ['maintenance_end', 'Akhir pemeliharaan'], ['retention_value', 'Nilai retensi'], ['notes', 'Catatan'], ['status', 'Status']]],
      ['vendor', 'Subkontraktor (BAST subkon)', [['name', 'Nama subkontraktor']]], ['checklist', 'Checklist (berulang)', [['no', 'No.'], ['text', 'Butir checklist']]]] },
    invoice: { nama: 'Invoice Termin', modul: 'termin', isian: [[null, 'Dokumen', [['number', 'Nomor termin / invoice'], ['date', 'Tanggal'], ['zahir_number', 'No. faktur Zahir'], ['type', 'Jenis termin'], ['progress_pct', 'Progress %'], ['contract_value', 'Nilai kontrak'], ['gross', 'Nilai bruto'], ['dp_deduction', 'Potongan uang muka'], ['retention_pct', 'Retensi %'], ['retention', 'Retensi'], ['dpp', 'DPP'], ['ppn_pct', 'PPN %'], ['ppn', 'PPN'], ['total', 'Total tagihan'], ['notes', 'Catatan'], ['status', 'Status']]],
      ['customer', 'Kepada', [['name', 'Nama pelanggan / owner']]]] },
    kuitansi: { nama: 'Kuitansi Termin', modul: 'termin', data: 'invoice' },
    kasbon: { nama: 'Bukti Kasbon / Pengeluaran', modul: 'kasbon', isian: [[null, 'Dokumen', [['number', 'Nomor kasbon'], ['date', 'Tanggal'], ['requester', 'Pemohon / penerima dana'], ['category', 'Kategori'], ['description', 'Keperluan'], ['account', 'Akun biaya'], ['amount', 'Nominal kasbon'], ['settled', 'Realisasi nota'], ['return', 'Sisa kembali'], ['settlement_date', 'Tanggal settlement'], ['settlement_notes', 'Catatan nota'], ['status', 'Status']]]] },
  };
  JENIS.kuitansi.isian = JENIS.invoice.isian;
  const isianJenis = j => [...(JENIS[j]?.isian || []), ...UMUM];

  // ---- template bawaan ----
  const KOP = `<table style="width:100%;border-collapse:collapse;border-bottom:2px solid #1B74B5;margin-bottom:14px"><tbody><tr>
<td style="width:30%;vertical-align:middle;padding:0 0 10px 0">{company.logo}</td>
<td style="text-align:right;vertical-align:middle;padding:0 0 10px 0"><div style="font-size:16px;font-weight:bold">{company.name}</div><div data-jika="company.address">{company.address}</div><div data-jika="company.phone">Telp. {company.phone}</div><div data-jika="company.email">{company.email}</div><div data-jika="company.npwp">NPWP {company.npwp}</div></td></tr></tbody></table>`;
  const judul = (t, no) => `<div style="text-align:center;margin:6px 0 14px"><div style="font-size:17px;font-weight:bold;letter-spacing:.5px">${t}</div><div>No. ${no}</div></div>`;
  const info = (kiri, kanan) => `<table style="width:100%;border-collapse:collapse;margin-bottom:12px"><tbody><tr><td style="width:55%;vertical-align:top;padding:0 12px 0 0">${kiri.map(([l, v]) => `<div style="margin-bottom:6px"><span style="color:#555">${l}</span><br><b>${v}</b></div>`).join('')}</td>
<td style="vertical-align:top">${kanan.map(([l, v]) => `<div style="margin-bottom:6px"><span style="color:#555">${l}</span><br><b>${v}</b></div>`).join('')}</td></tr></tbody></table>`;
  const TH = 'style="background:#1B74B5;color:#fff;padding:6px;border:1px solid #1B74B5;text-align:left"', TD = 'style="padding:5px 6px;border:1px solid #cfd8e3"', TDR = 'style="padding:5px 6px;border:1px solid #cfd8e3;text-align:right"';
  const tabelBeli = `<table style="width:100%;border-collapse:collapse;margin-bottom:8px"><thead><tr><th ${TH}>No.</th><th ${TH}>Kode</th><th ${TH}>Nama barang / jasa</th><th ${TH}>Qty</th><th ${TH}>Satuan</th><th ${TH}>Harga</th><th ${TH}>Disc %</th><th ${TH}>Jumlah</th></tr></thead>
<tbody><tr><td ${TD}>{items.no}</td><td ${TD}>{items.code}</td><td ${TD}>{items.name}</td><td ${TDR}>{items.qty}</td><td ${TD}>{items.unit}</td><td ${TDR}>{items.price}</td><td ${TDR}>{items.discount}</td><td ${TDR}>{items.amount}</td></tr></tbody></table>`;
  const total = rows => `<table style="width:45%;margin-left:auto;border-collapse:collapse;margin-bottom:10px"><tbody>${rows.map(([l, v, b]) => `<tr><td style="padding:4px 6px">${b ? '<b>' + l + '</b>' : l}</td><td style="padding:4px 6px;text-align:right">${b ? '<b>' + v + '</b>' : v}</td></tr>`).join('')}</tbody></table>`;
  const terb = f => `<div style="margin:6px 0 12px;padding:6px 8px;background:#f2f6fb;font-style:italic">Terbilang: {${f}|terbilang}</div>`;
  const catatan = (f, teks = '') => `<div style="margin-bottom:14px"><b>Catatan:</b><br>{${f}}${teks ? '<br>' + teks : ''}</div>`;
  const ttd = kol => `<table style="width:100%;border-collapse:collapse;margin-top:18px;text-align:center"><tbody><tr>${kol.map(([p]) => `<td style="width:${Math.floor(100 / kol.length)}%;padding:4px">${p}</td>`).join('')}</tr>
<tr>${kol.map(() => '<td style="height:70px"></td>').join('')}</tr><tr>${kol.map(([, n, j]) => `<td style="padding:4px"><b><u>${n}</u></b><br>${j}</td>`).join('')}</tr></tbody></table>`;
  const TTD3 = ttd([['Dibuat oleh,', '{ttd.dibuat.nama}', 'Staf'], ['Diperiksa oleh,', '{ttd.diperiksa.nama}', 'Manajer Proyek'], ['Disetujui oleh,', '{ttd.disetujui.nama}', 'Direktur']]);
  const BAWAAN = {
    rab: KOP + judul('RENCANA ANGGARAN BIAYA', '{number}') + info([['Proyek', '{project.code} — {project.name}'], ['Pelanggan', '{project.customer}']], [['Tanggal', '{date|panjang}'], ['Keterangan', '{description}']]) +
      `<table style="width:100%;border-collapse:collapse;margin-bottom:8px"><thead><tr><th ${TH}>No.</th><th ${TH}>Jenis</th><th ${TH}>Uraian</th><th ${TH}>WBS</th><th ${TH}>Volume</th><th ${TH}>Satuan</th><th ${TH}>Harga satuan</th><th ${TH}>Jumlah</th></tr></thead>
<tbody><tr><td ${TD}>{items.no}</td><td ${TD}>{items.group}</td><td ${TD}>{items.name}</td><td ${TD}>{items.wbs}</td><td ${TDR}>{items.qty}</td><td ${TD}>{items.unit}</td><td ${TDR}>{items.price}</td><td ${TDR}>{items.amount}</td></tr></tbody></table>` +
      total([['Total barang', '{total_goods|rupiah}'], ['Total jasa', '{total_services|rupiah}'], ['Pajak', '{tax_total|rupiah}'], ['TOTAL RAB', '{total|rupiah}', 1]]) + terb('total') + TTD3,
    pr: KOP + judul('PURCHASE REQUEST', '{number}') + info([['Proyek', '{project.code} — {project.name}'], ['Pemohon', '{requester}'], ['Pemasok usulan', '{vendor.name}']], [['Tanggal', '{date|panjang}'], ['Dibutuhkan', '{needed_date|panjang}'], ['Gudang', '{warehouse}']]) +
      tabelBeli + total([['Subtotal', '{subtotal|rupiah}'], ['Pajak', '{tax_total|rupiah}'], ['TOTAL', '{total|rupiah}', 1]]) + catatan('notes') + ttd([['Diminta oleh,', '{requester}', 'Pemohon'], ['Diperiksa oleh,', '{ttd.diperiksa.nama}', 'Manajer Proyek'], ['Disetujui oleh,', '{ttd.disetujui.nama}', 'Direktur']]),
    po: KOP + judul('PURCHASE ORDER', '{number}') + info([['Kepada', '{vendor.name}'], ['Proyek', '{project.code} — {project.name}'], ['Dikirim ke', '{warehouse}']], [['Tanggal', '{date|panjang}'], ['No. PR', '{pr_number}'], ['No. PO Zahir', '{zahir_number}']]) +
      tabelBeli + total([['Subtotal', '{subtotal|rupiah}'], ['Pajak', '{tax_total|rupiah}'], ['TOTAL', '{total|rupiah}', 1]]) + terb('total') +
      catatan('notes', 'Syarat: barang dikirim sesuai spesifikasi dan jadwal; tagihan dilampiri PO dan surat jalan yang ditandatangani.') + ttd([['Dibuat oleh,', '{ttd.dibuat.nama}', 'Purchasing'], ['Disetujui oleh,', '{ttd.disetujui.nama}', 'Direktur'], ['Diterima oleh,', '{vendor.name}', 'Pemasok']]),
    spk: KOP + judul('SURAT PERINTAH KERJA', '{number}') + info([['Kepada (subkontraktor)', '{vendor.name}'], ['Proyek', '{project.code} — {project.name}'], ['Lokasi', '{project.location}']], [['Tanggal', '{date|panjang}'], ['Masa pelaksanaan', '{start_date|panjang} s.d. {end_date|panjang}']]) +
      `<p>Dengan ini kami menugaskan saudara untuk melaksanakan pekerjaan:</p><table style="width:100%;border-collapse:collapse;margin-bottom:10px"><tbody><tr><td ${TD} style="width:35%">Pekerjaan</td><td ${TD}><b>{work}</b></td></tr><tr><td ${TD}>Lingkup pekerjaan</td><td ${TD}>{scope}</td></tr><tr><td ${TD}>Nilai kontrak</td><td ${TD}><b>{contract_value|rupiah}</b><br><i>{contract_value|terbilang}</i></td></tr><tr><td ${TD}>Retensi</td><td ${TD}>{retention_pct|persen} ({retention_value|rupiah})</td></tr></tbody></table>
<p>Pembayaran dilakukan berdasarkan opname progres pekerjaan yang disetujui. Pekerjaan wajib memenuhi spesifikasi teknis, jadwal, dan ketentuan K3 proyek.</p>` + ttd([['Pemberi kerja,', '{ttd.disetujui.nama}', '{company.name}'], ['Penerima kerja,', '{vendor.name}', 'Subkontraktor']]),
    opname: KOP + judul('BERITA ACARA OPNAME PEKERJAAN', '{number}') + info([['Subkontraktor', '{vendor.name}'], ['No. SPK', '{spk_number}'], ['Proyek', '{project.code} — {project.name}']], [['Tanggal', '{date|panjang}'], ['Pekerjaan', '{work}']]) +
      `<p>Pada hari ini telah dilakukan pemeriksaan bersama atas progres pekerjaan dengan hasil sebagai berikut:</p><table style="width:70%;border-collapse:collapse;margin-bottom:10px"><tbody><tr><td ${TD}>Nilai kontrak SPK</td><td ${TDR}>{contract_value|rupiah}</td></tr><tr><td ${TD}>Progres kumulatif</td><td ${TDR}>{progress_pct|persen}</td></tr><tr><td ${TD}>Nilai opname periode ini</td><td ${TDR}>{value|rupiah}</td></tr><tr><td ${TD}>Retensi</td><td ${TDR}>{retention|rupiah}</td></tr><tr><td ${TD}><b>Dibayarkan</b></td><td ${TDR}><b>{paid|rupiah}</b></td></tr></tbody></table>` +
      terb('paid') + catatan('notes') + ttd([['Subkontraktor,', '{vendor.name}', 'Pelaksana'], ['Diperiksa oleh,', '{ttd.diperiksa.nama}', 'Pengawas Lapangan'], ['Disetujui oleh,', '{ttd.disetujui.nama}', 'Manajer Proyek']]),
    bast: KOP + judul('BERITA ACARA SERAH TERIMA', '{number}') + info([['Jenis', '{type}'], ['Proyek', '{project.code} — {project.name}'], ['Lokasi', '{project.location}']], [['Tanggal serah terima', '{date|panjang}'], ['Masa pemeliharaan', '{retention_days} hari ({maintenance_start|panjang} s.d. {maintenance_end|panjang})'], ['Nilai retensi', '{retention_value|rupiah}']]) +
      `<p>Pekerjaan telah diperiksa bersama dan diserahterimakan dengan butir pemeriksaan berikut:</p><table style="width:100%;border-collapse:collapse;margin-bottom:10px"><thead><tr><th ${TH} style="width:40px">No.</th><th ${TH}>Butir serah terima</th><th ${TH} style="width:90px">Sesuai</th></tr></thead><tbody><tr><td ${TD}>{checklist.no}</td><td ${TD}>{checklist.text}</td><td ${TD}>☐</td></tr></tbody></table>` +
      catatan('notes') + ttd([['Pihak pertama (owner),', '{owner}', '{project.customer}'], ['Pihak kedua (kontraktor),', '{pic}', '{company.name}']]),
    invoice: KOP + judul('INVOICE', '{number}') + info([['Kepada', '{customer.name}'], ['Proyek', '{project.code} — {project.name}']], [['Tanggal', '{date|panjang}'], ['Termin', '{type} {progress_pct|persen}'], ['No. faktur Zahir', '{zahir_number}']]) +
      `<table style="width:100%;border-collapse:collapse;margin-bottom:8px"><thead><tr><th ${TH}>Uraian</th><th ${TH} style="text-align:right">Nilai</th></tr></thead><tbody>
<tr><td ${TD}>Nilai kontrak</td><td ${TDR}>{contract_value|rupiah}</td></tr><tr><td ${TD}>Tagihan {type} (progres {progress_pct|persen})</td><td ${TDR}>{gross|rupiah}</td></tr><tr><td ${TD}>Potongan uang muka</td><td ${TDR}>-{dp_deduction|rupiah}</td></tr><tr><td ${TD}>Retensi {retention_pct|persen}</td><td ${TDR}>-{retention|rupiah}</td></tr><tr><td ${TD}>DPP</td><td ${TDR}>{dpp|rupiah}</td></tr><tr><td ${TD}>PPN {ppn_pct|persen}</td><td ${TDR}>{ppn|rupiah}</td></tr><tr><td ${TD}><b>TOTAL TAGIHAN</b></td><td ${TDR}><b>{total|rupiah}</b></td></tr></tbody></table>` +
      terb('total') + catatan('notes', 'Pembayaran mohon ditransfer ke rekening perusahaan dengan mencantumkan nomor invoice.') + ttd([['Hormat kami,', '{ttd.disetujui.nama}', '{company.name}']]),
    kuitansi: KOP + judul('KUITANSI', '{number}') + `<table style="width:100%;border-collapse:collapse;margin:8px 0 14px"><tbody>
<tr><td style="width:30%;padding:6px 0">Telah terima dari</td><td style="padding:6px 0">: <b>{customer.name}</b></td></tr>
<tr><td style="padding:6px 0">Uang sejumlah</td><td style="padding:6px 0;background:#f2f6fb">: <i><b>{total|terbilang}</b></i></td></tr>
<tr><td style="padding:6px 0">Untuk pembayaran</td><td style="padding:6px 0">: {type} {progress_pct|persen} proyek {project.name} ({project.code})</td></tr></tbody></table>
<table style="width:100%;border-collapse:collapse"><tbody><tr><td style="vertical-align:bottom"><div style="display:inline-block;border:2px solid #1B74B5;padding:8px 18px;font-size:16px;font-weight:bold">{total|rupiah}</div></td>
<td style="width:40%;text-align:center">{company.city}, {date|panjang}<br>Penerima,<div style="height:70px"></div><b><u>{ttd.disetujui.nama}</u></b><br>{company.name}</td></tr></tbody></table>`,
    kasbon: KOP + judul('BUKTI KASBON / PENGELUARAN', '{number}') + info([['Proyek', '{project.code} — {project.name}'], ['Dibayarkan kepada', '{requester}']], [['Tanggal', '{date|panjang}'], ['Kategori', '{category}']]) +
      `<table style="width:100%;border-collapse:collapse;margin-bottom:10px"><tbody><tr><td ${TD} style="width:35%">Keperluan</td><td ${TD}>{description}</td></tr><tr><td ${TD}>Akun biaya</td><td ${TD}>{account}</td></tr><tr><td ${TD}><b>Nominal</b></td><td ${TD}><b>{amount|rupiah}</b></td></tr><tr><td ${TD}>Realisasi nota</td><td ${TD}>{settled|rupiah}</td></tr><tr><td ${TD}>Sisa dikembalikan</td><td ${TD}>{return|rupiah}</td></tr></tbody></table>` +
      terb('amount') + ttd([['Penerima,', '{requester}', 'Pemohon'], ['Diperiksa oleh,', '{ttd.diperiksa.nama}', 'Keuangan'], ['Disetujui oleh,', '{ttd.disetujui.nama}', 'Manajer Proyek']]),
  };

  for (const k of Object.keys(BAWAAN)) BAWAAN[k] = BAWAAN[k].replace(/style="([^"]*)"\s+style="([^"]*)"/g, 'style="$1;$2"');

  // contoh data untuk pratinjau editor
  function contoh(j) {
    const base = { company: { name: 'PT Contoh Konstruksi', address: 'Jl. Merdeka No. 1, Jakarta', phone: '021-555-0101', email: 'info@contoh.co.id', npwp: '01.234.567.8-901.000', city: 'Jakarta', logo: '' },
      project: { code: 'PRJ-0001', name: 'Gedung Kantor A', customer: 'PT Mitra Usaha', location: 'Cikarang', manager: 'Budi' },
      ttd: { dibuat: { nama: 'Andi', tanggal: '2027-01-02' }, diperiksa: { nama: 'Budi', tanggal: '2027-01-03' }, disetujui: { nama: 'Citra', tanggal: '2027-01-04' } }, printed: { date: '2027-01-05', user: 'Andi' },
      number: 'DOK-0001', date: '2027-01-02', notes: 'Contoh catatan.', status: 'Disetujui' };
    const items = [{ no: 1, type: 'Barang', group: 'Struktur', code: 'SMN-PC50', name: 'Semen Portland 50kg', wbs: 'A.01', qty: 100, unit: 'Zak', price: 65000, discount: 0, tax_code: 'PPN', tax: 715000, amount: 6500000 },
      { no: 2, type: 'Barang', group: 'Struktur', code: 'BSI-12', name: 'Besi Beton 12 mm', wbs: 'A.02', qty: 400, unit: 'Kg', price: 15000, discount: 0, tax_code: '', tax: 0, amount: 6000000 }];
    const d = { ...base, items, subtotal: 12500000, tax_total: 715000, total: 13215000, total_goods: 12500000, total_services: 0, item_count: 2, description: 'Struktur lantai 1', requester: 'Andi', warehouse: 'Gudang Proyek A', needed_date: '2027-01-10', rab: 'RAB-0001', vendor: { name: 'CV Bahan Bangunan' }, pr_number: 'PR-0001', zahir_number: 'PO/2027/001',
      work: 'Pekerjaan pasangan bata', scope: 'Pemasangan bata lantai 1–2 termasuk plester aci.', start_date: '2027-01-05', end_date: '2027-03-31', contract_value: 150000000, retention_pct: 5, retention_value: 7500000,
      spk_number: 'SPK-0001', progress_pct: 40, value: 60000000, retention: 3000000, paid: 57000000, type: j === 'bast' ? 'BAST 1 (PHO)' : 'Progress', owner: 'Ir. Darma', pic: 'Eko', retention_days: 90, maintenance_start: '2027-01-02', maintenance_end: '2027-04-02',
      checklist: [{ no: 1, text: 'Pekerjaan struktur selesai 100%' }, { no: 2, text: 'Gambar as-built diserahkan' }], customer: { name: 'PT Mitra Usaha' }, gross: 400000000, dp_deduction: 40000000, dpp: 340000000, ppn_pct: 11, ppn: 37400000,
      category: 'BBM & Transport', account: '620100', amount: 1500000, settled: 1200000, return: 300000, settlement_date: '2027-01-03', settlement_notes: 'Struk SPBU' };
    if (j === 'invoice' || j === 'kuitansi') { d.total = 361400000; d.retention = 20000000; }
    return d;
  }

  const api = { JENIS, UMUM, BAWAAN, isianJenis, render, bersihkan, terbilang, rupiah, tglPanjang, contoh, esc };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.DOK = api;
})(this);
