# Dynamic CMS — catatan pengembang
- Stack: Node + Express + pg; frontend vanilla di `public/` (CSP `script-src 'self'`, tanpa inline script → event delegation).
- Kerangka (auth lokal, data CMS = database sendiri, keamanan, login Zahir) diambil dari Report Konsolidasi; tampilan dari Zahir Import (`app.css`) + `cms.css`.
- `public/modul.js` = definisi modul bersama server & browser. `logika.js` = aturan bisnis (transaksi). `laporan.js` = normalizer laporan Zahir (sama dengan Zahir Sales Dashboard + kolom proyek/pemasok).
- Semua query data lewat `db.q`/`db.connect()` (search_path/database data CMS aktif), `db.pool.query` hanya untuk tabel global.
- Data dokumen disimpan di tabel `catatan (modul, kode, data jsonb)`; master Zahir di `zmaster`; jejak aktivitas di `jejak`.
- Ke Zahir: GET master & laporan; POST/PUT proyek (proyek dibuat di CMS, tidak diambil dari Zahir); POST pesanan pembelian.
- RAB = dokumen `rabdoc` + baris `rab` (data.rabDoc, type Barang/Jasa, accountCode untuk jasa). PR boleh memilih dokumen RAB (data.rabDoc); baris PR punya type Barang/Jasa (jasa → akun).
