# Dynamic CMS — Contractor Management System v1.15.2

Aplikasi manajemen kontraktor yang terhubung ke Zahir. Dibangun dari prototipe *CMS Contractor Management System*, dengan pola penyimpanan dan login seperti **Report Konsolidasi** dan tampilan seperti **Zahir Import**.

## Cara kerja

| Bagian | Penjelasan |
|---|---|
| Akun aplikasi | Username & password sendiri (bukan akun Zahir), di-hash scrypt di PostgreSQL. Pendaftaran terbuka (`DAFTAR=off` untuk menutup). |
| Data CMS | Setelah masuk, pilih atau buat **data CMS**. Satu data = satu database PostgreSQL (dibuat otomatis), biasanya satu perusahaan kontraktor. Data milik pembuatnya saja. |
| Koneksi Zahir | Menu **Integrasi Zahir**: masuk dengan akun Zahir, lalu pilih perusahaan. Token Zahir hanya disimpan di browser (sessionStorage). |
| Dibaca dari Zahir | Kontak (pelanggan, vendor, karyawan), barang, akun, gudang, status proyek, serta biaya aktual dari laporan faktur pembelian per proyek. |
| Dikirim ke Zahir | **Proyek** (dibuat di CMS → `POST/PUT /api/v2/projects`) dan PR yang sudah disetujui → **pesanan pembelian**. Proyek tidak diambil dari Zahir. |

## Menu

- **Dashboard**: KPI proyek, status material budget (donut), notifikasi (budget kritis/terlampaui, approval, stok rendah), daftar proyek dengan progress dan biaya.
- **Tender & Bidding**: form seperti proyek (nama proyek, pelanggan, manajer, contact person, jenis, lokasi, anggaran pendapatan, estimasi biaya + margin, batas pengajuan, rencana mulai/selesai, status, catatan). Status bisa diubah langsung dari daftar. Tombol **Jadikan proyek** / pilihan **Dari tender** di form proyek baru mengisi otomatis data proyek; hanya tender berstatus **Won** yang bisa dipilih; tender lalu dicatat kode proyeknya (satu tender = satu proyek, statusnya terkunci Won).
- **Project Management**: form seperti form proyek Zahir (kode, nama, pelanggan, manajer, contact person, status, tanggal mulai/selesai/estimasi, aktif, job order, nomor order, budget pendapatan, estimasi biaya).
  - **Impor proyek** dari Excel/CSV (tombol *Impor proyek*): template berisi daftar pelanggan, karyawan, status dan proyek induk. Tiap baris diperiksa dulu (wajib: nama, pelanggan, tanggal mulai, status; pelanggan/manajer/status cocok master Zahir; kode dobel/sudah ada; induk ada di CMS atau di file) lalu dipilih di pratinjau. Proyek induk di file disimpan lebih dulu. Opsi *Kirim juga ke Zahir*.
  - Disimpan di CMS lalu **dibuat/diperbarui di Zahir** (`POST /api/v2/projects`, atau `PUT /api/v2/projects/{id}` bila sudah ada; proyek Zahir dengan kode sama dipakai, tidak dobel).
  - Kolom Zahir di daftar: Terkirim / Belum / Gagal, dengan tombol **Kirim** untuk mengirim ulang.
  - Pemetaan: budget pendapatan = `other_fields[{key:"budget_revenue"}]`, estimasi biaya = `cost_estimation`, job order = `job_order`, nomor order = `order_number` (semua di `other_fields: [{ key, type, value }]`, value berupa teks; saat ubah, id other_fields lama ikut dikirim).
- **RAB & Budget**: RAB diinput seperti transaksi: satu dokumen (nomor, tanggal, proyek, keterangan) berisi banyak baris.
  - Baris **Barang**: barang Zahir (ketik kode atau nama; satuan & harga terisi otomatis), bisa diminta lewat PR.
  - Baris **Jasa**: memilih **akun** Zahir (mis. beban upah) dengan uraian, kuantitas, satuan, dan harga.
  - Total barang, total jasa, total RAB, dan perbandingan dengan estimasi biaya proyek.
  - Tab **Kontrol budget per baris**: actual, committed (PO), reserved, PR tertahan, sisa, dan status Aman / Warning / Critical / Exceeded. Baris yang sudah terpakai tidak bisa dihapus atau dikurangi di bawah pemakaiannya.
  - Tanpa RAB induk / sub-RAB (v1.13): form, daftar, dan detail RAB tidak lagi menampilkan induk maupun sub-RAB. Induk pada RAB lama tetap tersimpan di database; menghapus RAB yang dulu menjadi induk otomatis melepaskan sub-RAB-nya. Proyek induk / sub-proyek tidak berubah.
- **Kunci nilai budget proyek**: "Estimasi biaya / budget" proyek menjadi batas nilai.
  - RAB: total semua RAB proyek tidak boleh melebihi estimasi biaya (tidak bisa disimpan).
  - PR: per baris dicek kuantitas ≤ sisa qty RAB (kunci barang) dan nilai ≤ sisa qty × harga RAB (kunci nilai); total PR + PO proyek dicek terhadap estimasi biaya. Melebihi → approval overbudget, atau diblokir bila kontrol budget ketat aktif.
  - PO: baris PO (barang/jasa, qty, satuan, harga, diskon) bisa diubah, ditambah, atau dihapus saat buat/ubah PO, asal ada di RAB proyek; committed qty RAB ikut disesuaikan dan baris PR asli dikembalikan bila PO dihapus. Dicek ulang hanya untuk baris yang qty/nilainya naik (mengurangi tidak pernah diblokir). Melebihi → konfirmasi pengguna (dicatat di riwayat), atau diblokir bila kontrol budget ketat aktif.
  - Form RAB/PR/PO menampilkan panel nilai budget proyek (estimasi biaya, dokumen lain, dokumen ini, sisa/melebihi). Dashboard menampilkan notifikasi RAB / PR+PO melebihi estimasi biaya.
- **Notifikasi** muncul di kanan atas: hijau (berhasil), merah (galat, termasuk semua pesan galat di form), kuning (peringatan), biru (info); bisa ditutup dengan tombol ×.
- **Jenis baris RAB = kelompok produk Zahir.** Kelompok kontrol stok → baris barang. Kelompok **non-stok** (hanya dibeli/dijual) → baris jasa yang tetap memilih **produk** dari kelompok itu (bukan akun) dan dikirim ke PO Zahir sebagai baris produk. Baris *Jasa (pilih kelompok)* memakai akun Zahir.
- **Satuan** disinkronkan dari `/api/v2/units`; baris jasa di RAB otomatis bersatuan **Pcs** (satuan Zahir), dan baris jasa PO dikirim dengan `unit.id` satuan itu.
- **Dashboard** bisa difilter per proyek (KPI, material budget, notifikasi, dan panel nilai budget proyek).
- **Ubah proyek** wajib alasan (diminta setelah klik Simpan); alasan dicatat dan dikirim ke Zahir (`reason` pada `PUT /api/v2/projects/{id}`, BELUM TERVERIFIKASI apakah Zahir mewajibkannya).
- **Purchase Request** dan **Purchase Order** adalah dua menu terpisah (satu PR → satu PO).
  - **Purchase Request**: PR bisa diubah selama belum ditarik ke PO. Mengubah isi (barang, qty, harga, diskon, RAB, proyek) mengajukan ulang PR ke Approval Center (pengajuan lama yang masih menunggu ditandai *Dibatalkan*); mengubah pemasok, gudang, peminta, tanggal, atau keterangan tidak perlu approval ulang. Status PR: Menunggu Approval / Overbudget / Approved (*siap ditarik ke PO*) / **Sudah ditarik PO** + nomor PO (hanya bisa dilihat; perubahan lewat PO).
  - Kolom **Status budget** (paling kanan) per baris: *Aman* (hijau), *Melebihi qty/nilai* (merah), atau *Sesuai pengajuan* (kuning: tidak naik dari yang sudah diajukan, tapi sisa RAB sudah dipakai dokumen lain), dengan sisa budget RAB (qty & nilai) sebelum dan sesudah dokumen ini. Baris yang melebihi berwarna merah (kuantitas atau jumlah ikut merah) dan menampilkan kelebihannya (qty & rupiah).
  - **Purchase Order**: tombol *Buat PO* → pilih nomor PR yang sudah Approved (*Tarik ke PO*); data PR ikut tertarik dan bisa disesuaikan sebelum disimpan lokal atau dikirim ke Zahir. Daftar PO menampilkan No. PO, No. PR asal, dan status (Terkirim ke Zahir / PO lokal).
- **Pengguna** (menu baru): pemilik data CMS menambah rekan kerja (akun baru, atau username akun yang sudah ada) yang lalu bisa membuka data CMS yang sama (tampil "Dibagikan oleh …" di daftar data). Hak approval per pengguna: jenis pengajuan yang boleh disetujui/ditolak dan batas nilai (kosong = tanpa batas). Pemilik selalu boleh semua. Di Approval Center, pengajuan di luar hak pengguna tampil *Bukan wewenang*, dan server menolak (403) bila tetap dicoba.
- **Procurement**: **Diminta oleh** dipilih dari kontak Zahir bertipe Karyawan dan dikirim ke PO Zahir sebagai `employees: [{ contact: { id, code, name } }]`. Form PR dan PO bertata letak seperti form transaksi Zahir: nomor & tanggal di kanan atas; pemasok, proyek, gudang di atas; tabel rincian barang (kode, nama, kuantitas, satuan, harga, diskon %, jumlah, sisa budget); keterangan dan subtotal/diskon/total di bawah.
  - Satu PR bisa berisi banyak barang. Barang dipilih dari RAB proyek (ketik kode atau nama); satuan dan harga terisi otomatis.
  - Pilihan **RAB** di bagian atas form PR: memilih dokumen RAB mengisi proyek dan semua baris RAB (barang **dan jasa**) yang masih bersisa, dengan qty = sisa budget. Baris jasa dikirim ke PO Zahir sebagai baris akun (`line_items.account.id`, BELUM TERVERIFIKASI).
  - Saat PO dibuat dari PR yang disetujui, kuantitas dikunci, sedangkan harga, diskon, pemasok, gudang, nomor, dan tanggal PO boleh disesuaikan.
  - PO yang sudah terbit bisa **diubah** (`PUT /api/v2/purchase_orders/{id}` di Zahir) dan **dihapus** (`DELETE …/{id}`; committed qty RAB dan biaya komitmen dikembalikan, PR kembali Approved). Bila Zahir menolak, data CMS tidak berubah.
  - PR divalidasi terhadap sisa RAB. Bila melebihi, status menjadi *Overbudget* dan approval khusus dibuat (atau diblokir bila *kontrol budget ketat* aktif).
  - Setelah disetujui, **Terbitkan PO** ke Zahir atau sebagai PO lokal. PO menambah committed qty dan mencatat biaya komitmen.
- **Inventory & Material**: mengikuti Zahir. Tombol **Sinkronkan barang & gudang Zahir** mengambil gudang (`/api/v2/warehouses`), satuan, barang (`/api/v2/products`), lalu stok per barang per gudang dari `/api/v2/extras/inventory_by_warehouse` (qty = `quantity.on_hand`, kelompok produk = `category.name`, satuan, stok minimum, harga pokok). Bila Zahir mewajibkan `product[id]`, stok diambil per barang. Hanya barang persediaan yang aktif (bukan jasa). Item tidak bisa ditambah/diubah manual. Daftar hanya menampilkan gudang Zahir (baris lama seperti "Gudang Proyek" disembunyikan dan dihapus saat sinkron bila belum dipakai). Tampilan All warehouse menjumlah qty semua gudang; min. stok dibaca dari gudang Head Quarter.
- **Gudang** di seluruh aplikasi (PR/PO, transaksi stok, pengaturan) hanya pilihan gudang Zahir; server menolak gudang yang tidak ada di Zahir. Tidak ada lagi gudang bawaan "Gudang Proyek".
- **Site Management**: laporan harian.
- **Project Costing**: satu layar per proyek: Budget → Committed (PO terbuka; nilai PO dikurangi actual pos itu sehingga tidak dobel) → Actual, per pos RAB, dengan perkiraan biaya akhir, selisih terhadap budget, laba kotor perkiraan, biaya vs progress fisik, dan biaya kumulatif per bulan. Klik pos untuk melihat PO, buku besar/faktur Zahir, dan pemakaian material yang membentuk angkanya. **Actual dari buku besar Zahir** `/api/v2/reports/general_ledger` difilter `project[code]` (otomatis saat halaman dibuka bila sudah masuk Zahir dan terakhir ditarik >15 menit, atau tombol Tarik dari Zahir); akun yang dihitung: awalan di Pengaturan (bawaan 5,6) + akun jasa RAB; nilai = debit − kredit; dipetakan ke pos jasa lewat kode akun dan ke pos barang lewat kode barang; sisanya "Biaya tanpa pos RAB". Bila buku besar sudah ditarik, faktur pembelian hasil "Tarik biaya" tidak dihitung lagi (sudah termasuk di buku besar). BELUM TERVERIFIKASI bentuk baris general_ledger. Daftar biaya lama & penyesuaian manual di `#/cost/daftar`. Pilihan proyek tampil berhirarki; untuk proyek induk ada centang **Sertakan sub-proyek**: pos anggaran induk dan seluruh sub-proyek digabung, dikelompokkan per proyek dengan subtotal, dan Tarik dari Zahir menarik buku besar semua proyek itu. Budget gabungan = estimasi biaya proyek induk (bila kosong: jumlah estimasi sub-proyek), sama seperti Rekap induk.
  - Tarik dari Zahir (v1.14): **buku besar** per proyek (otomatis di layar Project Costing) dan tombol **Tarik biaya dari Zahir** (faktur pembelian + **kas keluar** `/api/v2/cash_outs`). Akun biaya bawaan berawalan **5, 6, 7, 9** (Pengaturan; nilai lama "5,6" otomatis diperluas). Transaksi tanpa proyek / proyek **N/A** Zahir tidak dibawa, dan proyek N/A tidak ikut ditarik ke daftar proyek. Buku besar sudah memuat faktur dan kas keluar, jadi saat buku besar ditarik baris *Faktur Zahir* / *Kas Keluar Zahir* proyek itu diganti (tidak dobel). Hasil tarik buku besar merinci jumlah baris per jenis (kas keluar, faktur pembelian, jurnal umum, …). Purchase Receipt Zahir (Actual Receipt di laporan) juga memuat kas keluar berproyek.
- **Progress Report**: rencana vs aktual dan deviasi.
- **Approval Center**: setujui atau tolak (dengan alasan). Status PR ikut berubah.
- **Reports & Analytics**: alur seperti menu Laporan Zahir: kartu kategori (Proyek & Tender, Anggaran, Pengadaan & Stok, Keuangan Proyek) → daftar laporan dengan bintang favorit → dialog filter (periode: hari ini/minggu ini/bulan ini/bulan lalu/3 bulan/tahun ini/tanggal pilihan, proyek, status) → dokumen laporan (keterangan filter, kartu ringkasan, grafik yang bisa dilipat, tabel berheader biru yang bisa diurutkan, total, halaman) dengan tombol muat ulang, filter, unduh CSV, cetak.
  - **Budget per Jenis RAB** (Laporan Anggaran → RAB, juga panel di Dashboard mengikuti filter proyek): total nilai budget RAB per proyek × jenis RAB, dengan jumlah baris (barang/jasa) dan persen terhadap RAB proyeknya; grafik menjumlahkan per jenis untuk proyek yang difilter. Jenis = pilihan **Jenis** di baris RAB (kelompok produk Zahir), atau kelompok produk barangnya (master produk / inventori) bila kosong; baris jasa berakun masuk *(Jasa / akun biaya)*, sisanya *(Tanpa jenis)*.
  - Filter **Proyek** tampil berhirarki (induk → sub-proyek) dengan centang **Sertakan sub-proyek**: memilih proyek induk ikut menampilkan seluruh sub-proyek di bawahnya.
  - Kolom nilai **Sisa budget** (Rp) di Material Budget vs Actual (juga *Nilai terpakai*; keduanya juga tampil sebagai kartu ringkasan beserta persentasenya), RAB Detail, Lacak Persediaan, Project Cost Summary, dan Project Profitability (dengan *Estimasi biaya (budget)*).
- **Kaca pembesar** di setiap kolom isian berdaftar (kode/nama barang, akun, pemasok, gudang, dll.) pada RAB, PR, PO, dan transaksi lain: membuka jendela pencarian berisi seluruh daftar (cari beberapa kata sekaligus, ↑ ↓ lalu Enter). Pintasan **F2** di kolom tersebut. Dropdown saat mengetik tetap ada. Pilihan RAB menampilkan nomor **dan nama RAB** (Nama / keterangan RAB; kosong → nama proyek) plus kode & nama proyek. Pilihan seperti **Proyek**, RAB, RAB induk, Gudang, Tender, PR, kelompok, satuan (dan pilihan lain yang isinya lebih dari 10) juga punya kaca pembesar.
- **Integrasi Zahir**: hubungkan/putuskan perusahaan, sinkron master, dan riwayat aktivitas (siapa mengubah apa, kiriman ke Zahir yang gagal).
- **Pengaturan**: profil, ambang warning/critical, kontrol budget ketat, gudang bawaan PO, **penomoran dokumen** (pola nomor PR & PO dengan token `{YYYY}` `{YY}` `{MM}` `{DD}` `{####}`; form PR/PO langsung terisi nomor berikutnya dan tetap bisa diketik manual; bila tidak diubah, nomor dibuat ulang saat simpan supaya tidak bentrok antar pengguna), ganti password, alamat akses dari komputer lain.

- **Penerimaan barang (GRN)**: tombol *Terima* di daftar Purchase Order. Bisa bertahap; barang masuk stok gudang dan berpindah dari committed ke reserved (dicadangkan untuk proyek), jasa (BAPP) langsung menjadi actual + biaya. Penerimaan bisa dibatalkan selama barangnya belum terpakai. PO yang sudah diterima tidak bisa dihapus atau diturunkan di bawah qty diterima. Pemakaian material mengambil dari reserved lebih dulu.
- **Impor RAB dari Excel/CSV**: tombol *Impor Excel / CSV* di form RAB (.xlsx, .csv, atau teks tab). Kolom dikenali dari judul: Uraian/Nama, Volume/Qty, Satuan, Harga satuan, Kode, Akun, WBS, Jenis. Baris judul kelompok (tanpa volume) menjadi WBS baris di bawahnya; baris Subtotal dilewati. Barang dan akun dicocokkan ke master Zahir.
- **Revisi RAB**: setiap perubahan baris RAB meminta alasan dan menyimpan isi sebelumnya (versi 0 = RAB awal). Tombol *Riwayat revisi* membandingkan qty, harga, dan nilai antar versi.
- **Variation Order**: pekerjaan tambah/kurang. Setelah disetujui di Approval Center, nilai kontrak dan estimasi biaya proyek berubah otomatis (kirim ulang proyek ke Zahir agar sama).
- **Termin & Penagihan**: uang muka (% kontrak), termin progress kumulatif (potongan uang muka proporsional, retensi, PPN), pencairan retensi, pelunasan. Disetujui (*Progress Claim*) lalu *Kirim ke Zahir* sebagai faktur penjualan, atau *Tandai ditagih* / *Lunas* manual. Klaim di atas progress fisik tercatat diberi peringatan di pengajuan.
- **Subkontraktor**: SPK mengikat pos jasa RAB dan menjadi komitmen setelah disetujui. Opname progress kumulatif → biaya actual pos jasa (sumber *Opname subkon* di Project Costing), dipotong retensi.
- **Kurva S** (tab di Progress Report): progress fisik rencana vs aktual tertimbang nilai RAB per WBS (paket pekerjaan = WBS RAB), garis waktu berjalan, dan biaya actual ÷ estimasi biaya.
- **Lampiran**: ikon klip di baris tender, VO, PR/PO, laporan harian, SPK/opname, termin, progress, biaya. Maks. 15 MB per file, disimpan di database data CMS (ikut cadangan).
- **Hak akses per menu**: di menu Pengguna, pemilik data mengatur tiap menu per pengguna: *Ubah*, *Lihat*, atau *Tidak* (menu disembunyikan). Server menolak (403) akses di luar hak.
- **Approval bertingkat**: di Pengaturan isi batas nilai tingkat 2 dan 3; di menu Pengguna atur tingkat approval tiap pengguna. Pengajuan di atas batas perlu disetujui berurutan oleh orang berbeda.
- **Cadangan data** (Pengaturan, khusus pemilik data): buat cadangan sekarang, unduh, atau pulihkan sebagai data CMS baru (tidak pernah menimpa data yang dipakai). Cadangan otomatis harian disimpan di `data/backup/<database>/` (7 file terakhir; `BACKUP_OTOMATIS=off`, `BACKUP_SIMPAN`, `BACKUP_DIR`). Format `.dump` (pg_dump) bila pg_dump tersedia (versi desktop), selain itu `.json.gz`. Di layar *Pilih Data CMS* ada tombol *Pulihkan cadangan* dari file.
- **Daftar besar**: biaya, approval, laporan harian, progress, dan riwayat stok diambil per halaman dari server (filter, cari, urut, total dihitung PostgreSQL). Dashboard memakai ringkasan SQL.
- **Galat**: kesalahan tak terduga tidak lagi menampilkan detail server; pengguna mendapat kode rujukan, detail ada di log server.

Semua aturan bisnis dijalankan di server dalam satu transaksi PostgreSQL (`logika.js`), jadi aman dipakai beberapa orang bersamaan.

## Tampilan Modern & Klasik
- Tombol tampilan (ikon jendela di kanan atas) mengganti **Modern** ↔ **Klasik**; pilihan disimpan per pengguna di browser (bawaan: Modern).
- **Modern**: menu grup di atas (Dasbor, Proyek, Pengadaan, Persediaan & Lapangan, Keuangan, Laporan, Pengaturan), menu samping disembunyikan. Klik grup → halaman **kartu menu** warna-warni dengan angka ringkas (mis. jumlah PR menunggu approval, stok kritis, laporan perlu review; dari `GET /api/ringkas-menu`). Breadcrumb grup bisa diklik untuk kembali ke kartu. Menu pengguna (avatar): ganti data CMS, tampilan Klasik, keluar. Tombol aksi utama halaman (Tambah / Buat …) hijau.
- **Panel detail** (Modern): di semua halaman daftar, klik baris (atau fokus baris + Enter) → detail seluruh isian tampil di kanan beserta tombol aksinya (Ubah, Hapus, Kirim, dll.); klik baris yang sama / ✕ / Esc untuk menutup. Tombol **Panel detail** di bilah filter menyalakan/mematikan fitur (tersimpan per browser). Layar sempit: panel muncul sebagai laci dari kanan.
- Gaya Modern (v1.12): huruf **Plus Jakarta Sans** (dibundel di `public/fonts`, lisensi OFL), palet biru kobalt + hijau zamrud yang diselaraskan untuk terang/gelap, judul halaman besar, kartu statistik beraksen, tabel ringkas & lega, tombol/input/dropdown/modal/toast baru, kerangka berkilau saat memuat, empty state berikon, gerak halus (hormati *reduce motion*), layar masuk & pilih data ikut diperbarui; modal jadi lembar dari bawah di HP. Semua di `public/modern.css`, hanya aktif di mode Modern.
- **Klasik**: tampilan sebelumnya dengan menu samping.

## Cetak dokumen resmi (v1.15)
- Tombol cetak (ikon printer) di baris **RAB, PR, PO, SPK, Opname, BAST, Termin (Invoice & Kuitansi), Kasbon** membuka **pratinjau** dokumen A4 berkop perusahaan dengan kolom tanda tangan (pilih template bila ada beberapa), lalu **Print**, **Export PDF** (jendela cetak → *Simpan sebagai PDF*), atau **Edit desain**. Perlu hak *Cetak* modul dokumennya.
- Desain diubah **per modul**: tombol **Desain cetak** di halaman modul (mis. `#/po/desain-cetak`, Termin → Invoice & Kuitansi, Subkontraktor → SPK & Opname); semua jenis sekaligus tetap ada di Pengaturan → Desain dokumen cetak.
- **Pengaturan → Desain dokumen cetak**: editor template seperti desain cetak Zahir. Kiri: kertas A4 yang bisa diketik langsung (huruf, ukuran, tebal/miring, warna, rata, daftar, tabel, gambar) plus tampilan *Pratinjau* (data contoh) dan *HTML*. Kanan: daftar **isian** per jenis dokumen; klik untuk menyisipkan `{isian}` di posisi kursor (tombol *Rp*, *terbilang*, *2 Januari* menyisipkan format). Tombol **Setel ulang** (kembali ke bawaan), **Hapus**, **Simpan sebagai salinan**, **Simpan**; template terpilih dipakai saat mencetak (beberapa template per jenis boleh, maks. 20).
- Tabel di editor: **geser garis kolom** dengan mouse untuk mengatur lebar (kolom sebelahnya menyesuaikan; tepi kanan kolom terakhir mengubah lebar tabel). Saat kursor di dalam tabel muncul alat **+ Baris ↑/↓, + Kolom ←/→, − Baris, − Kolom, Lebar sama, Hapus tabel**.
- Bahasa template (`public/dokumen.js`): `{number}`, `{vendor.name}`, format `{total|rupiah}`, `{total|terbilang}`, `{date|panjang}`, `{qty|angka}`, `{retention_pct|persen}`, `{x|besar}`; baris tabel yang memuat `{items.…}` / `{checklist.…}` diulang per baris; `data-jika="isian"` menyembunyikan elemen bila isian kosong. Tanda tangan otomatis: `{ttd.dibuat.nama}` (pembuat), `{ttd.diperiksa.nama}` (approval tingkat 1), `{ttd.disetujui.nama}` (approval akhir di Approval Center). Template disanitasi (skrip, atribut `on…`, tautan `javascript:` dibuang).
- **Kop perusahaan** (logo ≤ 500 KB, nama, alamat, telepon, email, NPWP, kota) disimpan per data CMS. API: `GET /api/dok/data/:jenis/:id`, `GET/PUT/DELETE /api/dok/template…`, `PUT /api/dok/kop`.

## Langganan per data CMS
- Tidak ada layar registrasi saat aplikasi pertama dibuka: daftar akun → buat data CMS → langsung dipakai.
- Setiap data CMS punya status langganan sendiri:
  - **Trial** — 30 hari sejak data dibuat (ubah lewat env `TRIAL_HARI`). Tanggal mulai trial juga disimpan di dalam data, jadi data yang dipulihkan dari cadangan tetap membawa tanggal trial aslinya.
  - **Berlangganan** — kode lisensi `DCMS1…` ditempel di **Pengaturan → Langganan data CMS ini** (hanya pemilik data / admin). Satu kode lisensi hanya untuk satu data CMS; kode perpanjangan dengan ID lisensi yang sama boleh ditempel ulang di data yang sama. Kuota pengguna paket (`maxUser`) dihitung per data (pemilik + anggota).
  - **Trial berakhir / Langganan berakhir / Lisensi tidak sah** — data **hanya baca**: semua halaman, laporan, ekspor, dan cadangan tetap bisa dibuka; tambah, ubah, hapus, kirim & tarik Zahir ditolak (HTTP 402 `hanyaBaca`) sampai kode lisensi baru ditempel.
- Pita status di atas halaman (trial biru/kuning, berlangganan hijau saat ≤ 14 hari lagi sebagai pengingat perpanjangan, hanya baca merah) dan kolom **Langganan** (status + nama paket) serta **Masa berakhir** (tanggal akhir trial/langganan + sisa hari) di daftar data CMS.
- Kode lisensi lama (satu untuk seluruh aplikasi, versi 1.6.x) otomatis dipindah ke data CMS yang terakhir dibuka saat pertama dijalankan.
- **ID Data**: setiap data CMS punya pengenal unik `DATA-XXXX-XXXX` (tampil di menu ⋮ → Aktivasi / Detail dan Pengaturan → Langganan). Kode lisensi yang dibuat dengan ID Data hanya bisa diaktifkan di data itu — walau satu server (ID perangkat sama), kode untuk data A ditolak di data B. Kode lama tanpa ID Data tetap diterima (sekali pakai, satu data).
- **Generator Lisensi** (`Generator Lisensi.bat` / exe / `npm run lisensi -- --data DATA-XXXX-XXXX`): isian *ID Data CMS* (wajib, kecuali dicentang "Tanpa ID Data") dan *Nama Data CMS*; kotak **Tempel teks permintaan dari klien** mengisi ID perangkat, ID data, nama data, nama klien, dan paket otomatis dari teks yang disalin klien di CMS. Paket "Trial" dihapus (trial 30 hari sudah otomatis di CMS); isian *Maks. Data CMS* dihapus.
- Daftar data CMS: badge status (Trial kuning, Berlangganan hijau, Berakhir merah) dan menu **⋮** per baris: **Buka**, **Aktivasi** (tempel Kode Aktivasi → *Pratinjau* isi kode → *Kirimkan*, tanpa membuka datanya; tab *Minta Lisensi* berisi teks + ID perangkat untuk dikirim ke penyedia), **Detail** (info data & langganan). API: `POST /api/ruang/:id/lisensi/pratinjau`, `POST /api/ruang/:id/lisensi`.
- Kunci lisensi: `npm run kunci` membuat `keys/license-private.pem` (rahasia, tidak di-commit) dan mengganti kunci publik di `lisensi.js` (di-commit). Hanya sekali; mengganti kunci membuat semua kode lama tidak sah. Data yang kodenya tidak sah tetap dipakai sebagai Trial selama masa trial-nya belum habis.
- Exe Generator Lisensi (portable): `npm run build:lisensi` → `dist-lisensi/Generator Lisensi Dynamic CMS.exe` (butuh `keys/license-private.pem`).

## BELUM TERVERIFIKASI pada Zahir asli

- **Menulis proyek.** Body mengikuti bentuk respons `GET /api/v2/projects` yang diberikan: `code, name, is_active, start_date, finish_date, estimated_finish_date, contact_person, customer{id}, manager{id}, status{id}, other_field{job_order, order_number, cost_estimation, budget_revenue}`. Pencarian kode memakai `?search=`. Daftar status dicoba dari `/api/v2/project_statuses` (bila tidak ada, status dikirim sebagai nama).

- **Endpoint pesanan pembelian.** Dicoba `POST /api/v2/purchases_orders` lalu `/api/v2/purchase_orders`.
  - Body: `status: "approved", date, number, description, supplier{id}, warehouse{id}, project{id}, line_items[{product{id}, quantity, unit_price, discount{rate}, unit{id}, project{id}}]` (mengikuti pola faktur pembelian di Zahir Import).
  - Bila Zahir menolak, pesan Zahir tampil apa adanya dan PR tetap *Approved*.
- **Laporan faktur pembelian.** Dicoba `/api/v2/reports/purchases_invoice_detail` lalu `purchase_invoice_detail`, dibaca dengan normalizer longgar yang sama dengan Zahir Sales Dashboard (`laporan.js`).
- **Faktur penjualan dari termin.** Dicoba `POST /api/v2/sales_invoices` lalu `/api/v2/sales_invoice`; body `date, number, description, customer{id}, project{id}, line_items[{account{id} (akun pendapatan di Pengaturan), description, quantity: 1, unit_price: DPP}]`. PPN belum dikirim sebagai pajak Zahir.
- **Field master.** Bendera vendor/pelanggan pada kontak dan stok pada barang dibaca dari beberapa kemungkinan nama field. Bila tidak ada, semua kontak tampil sebagai pilihan vendor.

## Menjalankan

**Cara paling mudah (tanpa mengatur PostgreSQL):**
```
npm install
npm start
```
Lalu buka http://127.0.0.1:3620 (`PORT`). Bila `DATABASE_URL` tidak diisi, `npm start` menyalakan **PostgreSQL bawaan** (paket `@embedded-postgres`, ikut terpasang saat `npm install`) di port 5434, dengan data di folder `data/pgdata`, sama seperti versi desktop. Ctrl+C menghentikan aplikasi dan database.

**Memakai PostgreSQL sendiri:** isi `DATABASE_URL` di file `.env` (contoh di `.env.contoh`), misalnya `postgres://postgres:sandi@localhost:5432/zahir_cms`.

**Jaringan kantor:** `HOST=0.0.0.0 npm start` (HTTP hanya melayani IP privat). HTTPS: `TLS_CERT` + `TLS_KEY`, atau reverse proxy dengan `TRUST_PROXY=1`.

**Desktop Windows:** `npm run build:desktop`. Installer membawa PostgreSQL sendiri di port 5434 (pola Report Konsolidasi); perlu internet saat build untuk mengunduh PostgreSQL.

Variabel lain: `ZAHIR_CLIENT_B64` (atau `data/client.txt`), `ZAHIR_ALLOWED_HOSTS`, `APP_HOSTS`, `DAFTAR=off`.

## Uji

- `npm test`: unit test (perhitungan budget, termin, kurva S, impor, normalizer Zahir, dll.).
- `npm run test:integrasi`: server sungguhan + PostgreSQL (bawaan di folder sementara, atau `TEST_DATABASE_URL`) + Zahir tiruan; menguji alur proyek → RAB → PR → approval bertingkat → PO → penerimaan → pemakaian, VO, termin, subkon, revisi RAB, kurva S, lampiran, hak akses, cadangan & pemulihan. Dijalankan juga di GitHub Actions (`.github/workflows/ci.yml`).

- `tests/mock-zahir.js`: Zahir tiruan (login, perusahaan, master, PO, laporan faktur pembelian).
- `tests/e2e.js`: Playwright, mencakup daftar → data baru → hubungkan Zahir → impor proyek → RAB → PR → approval → PO ke Zahir → overbudget → stok → tarik biaya → laporan → tampilan HP.
- `tests/jalankan.sh`: menyalakan PostgreSQL uji, mock, server, lalu e2e.
