// Definisi modul CMS — dipakai bersama oleh server (validasi) dan browser (formulir & tabel).
// field: [kunci, label, jenis, wajib, pilihan]. jenis: text | number | date | textarea | select | list (isian bebas + saran).
// pilihan berupa array teks, atau sumber dinamis: '@proyek' (proyek CMS), '@barang' (barang Zahir + item stok), '@vendor', '@gudang', '@pelanggan', '@rabMaterial'.
(function (root) {
  const JENIS_KONTRAKTOR = ['General Contractor', 'Sipil & Infrastruktur', 'Interior & Fit Out', 'MEP', 'Maintenance', 'Lainnya'];
  const STATUS_TENDER = ['Draft', 'Evaluasi', 'Disetujui Ikut Tender', 'Submitted', 'Won', 'Lost', 'Cancelled'];
  const M = {
    tender: { title: 'Tender & Bidding', desc: 'Peluang proyek, evaluasi tender, dan penawaran awal.', action: 'Tambah tender', prefix: 'TND', kode: 'tenderNo',
      // form seperti proyek; tender Won dipilih saat membuat proyek → nama, pelanggan, nilai, tanggal terisi otomatis (data.projectCode = proyek hasilnya)
      fields: [['tenderNo', 'Nomor tender', 'text', 0], ['projectName', 'Nama proyek', 'text', 1], ['customer', 'Pelanggan', 'list', 1, '@pelanggan'], ['manager', 'Manajer proyek', 'list', 0, '@karyawan'],
        ['contactPerson', 'Contact person', 'text', 0], ['projectType', 'Jenis kontraktor', 'select', 1, JENIS_KONTRAKTOR], ['location', 'Lokasi', 'text', 0],
        ['estimatedValue', 'Anggaran pendapatan (Rp)', 'number', 1], ['estimatedCost', 'Estimasi biaya (Rp)', 'number', 0], ['deadline', 'Batas pengajuan', 'date', 1],
        ['startDate', 'Rencana mulai', 'date', 0], ['endDate', 'Rencana selesai', 'date', 0], ['status', 'Status', 'select', 1, STATUS_TENDER], ['notes', 'Catatan', 'textarea', 0]],
      columns: ['tenderNo', 'projectName', 'customer', 'estimatedValue', 'estimatedCost', 'deadline', 'status', 'projectCode'],
      labels: { tenderNo: 'No. tender', projectName: 'Nama proyek', customer: 'Pelanggan', projectType: 'Jenis', estimatedValue: 'Anggaran pendapatan', estimatedCost: 'Estimasi biaya', deadline: 'Deadline', status: 'Status', projectCode: 'Proyek' } },
    project: { title: 'Project Management', desc: 'Data proyek mengikuti form proyek Zahir. Proyek yang disimpan ikut dibuat/diperbarui di Zahir.', action: 'Tambah proyek', prefix: 'PRJ', kode: 'projectCode',
      // field mengikuti /api/v2/projects Zahir: code, name, customer, manager, contact_person, start/finish/estimated_finish_date, status, is_active,
      // Zahir other_fields[{key,type,value}]: job_order / order_number / cost_estimation (= budget) / budget_revenue (= nilai kontrak)
      fields: [['projectCode', 'Kode proyek', 'text', 0], ['projectName', 'Nama proyek', 'text', 1], ['customer', 'Pelanggan', 'list', 1, '@pelanggan'], ['manager', 'Manajer proyek', 'list', 0, '@karyawan'],
        ['contactPerson', 'Contact person', 'text', 0], ['projectType', 'Jenis kontraktor', 'select', 0, JENIS_KONTRAKTOR], ['location', 'Lokasi', 'text', 0],
        ['startDate', 'Tanggal mulai', 'date', 1], ['endDate', 'Tanggal selesai', 'date', 0], ['estFinishDate', 'Estimasi selesai', 'date', 0], ['status', 'Status', 'select', 1, '@statusProyek'],
        ['jobOrder', 'Job order', 'bool', 0], ['orderNumber', 'Nomor order', 'text', 0], ['contractValue', 'Budget pendapatan / nilai kontrak (Rp)', 'number', 0], ['budget', 'Estimasi biaya / budget (Rp)', 'number', 0],
        ['isActive', 'Aktif', 'bool', 0], ['isParent', 'Proyek induk', 'bool', 0], ['parentCode', 'Induk proyek', 'text', 0]],
      columns: ['projectCode', 'projectName', 'parentCode', 'customer', 'manager', 'startDate', 'contractValue', 'budget', 'progress', 'status', 'zahir'],
      labels: { projectCode: 'Kode', projectName: 'Nama proyek', parentCode: 'Struktur', customer: 'Pelanggan', manager: 'Manajer', startDate: 'Mulai', contractValue: 'Nilai kontrak', budget: 'Estimasi biaya', progress: 'Progress', status: 'Status', zahir: 'Zahir' } },
    rab: { title: 'RAB & Budget Control', desc: 'RAB diinput seperti transaksi: satu dokumen berisi banyak baris barang dan jasa (akun). Kontrol budget per baris: actual, komitmen PO, reservasi, dan sisa.', action: 'Buat RAB', prefix: 'RAB', kode: 'rabNo',
      // baris RAB (kontrol budget). Dokumen RAB disimpan terpisah (modul 'rabdoc'); tiap baris punya data.rabDoc
      fields: [['projectCode', 'Proyek', 'select', 1, '@proyek'], ['type', 'Jenis', 'select', 0, ['Barang', 'Jasa']], ['material', 'Barang / uraian jasa', 'list', 1, '@barang'], ['accountCode', 'Akun', 'text', 0], ['wbs', 'WBS / pekerjaan', 'text', 0], ['budgetQty', 'Budget qty', 'number', 1], ['unit', 'Satuan', 'text', 1],
        ['unitPrice', 'Harga budget / unit (Rp)', 'number', 1], ['actualQty', 'Actual / terpakai qty', 'number', 0], ['committedQty', 'Committed qty (PO)', 'number', 0], ['reservedQty', 'Reserved qty', 'number', 0], ['warningAt', 'Peringatan (%)', 'number', 0]],
      columns: ['rabDoc', 'projectCode', 'type', 'material', 'wbs', 'budgetQty', 'unit', 'unitPrice', 'actualQty', 'committedQty', 'availableQty', 'budgetAmount', 'status'],
      labels: { rabDoc: 'No. RAB', projectCode: 'Proyek', type: 'Jenis', material: 'Barang / jasa', wbs: 'WBS', budgetQty: 'Budget qty', unit: 'Satuan', unitPrice: 'Harga budget', actualQty: 'Actual', committedQty: 'Committed', reservedQty: 'Reserved', availableQty: 'Sisa', budgetAmount: 'Nilai budget', status: 'Status' } },
    procurement: { title: 'Purchase Request', desc: 'Permintaan pembelian multi-barang divalidasi terhadap RAB dan disetujui di Approval Center. PR yang sudah disetujui ditarik menjadi PO di menu Purchase Order.', action: 'Buat purchase request', prefix: 'PR', kode: 'docNo',
      // baris barang disimpan di data.items: [{ itemCode, material, requestQty, unit, unitPrice, discount, zahirProductId }]
      fields: [['docNo', 'Nomor PR', 'text', 0], ['projectCode', 'Proyek', 'select', 1, '@proyek'], ['vendor', 'Pemasok', 'list', 1, '@vendor'], ['warehouse', 'Gudang penerimaan', 'list', 0, '@gudang'],
        ['requestDate', 'Tanggal', 'date', 1], ['neededDate', 'Tanggal dibutuhkan', 'date', 0], ['requester', 'Diminta oleh', 'list', 0, '@karyawan'], ['notes', 'Keterangan', 'textarea', 0]],
      columns: ['docNo', 'projectCode', 'vendor', 'material', 'totalAmount', 'status'],
      labels: { docNo: 'No. PR', requestDate: 'Tanggal', rabDoc: 'RAB', projectCode: 'Proyek', vendor: 'Pemasok', material: 'Barang', itemCount: 'Baris', totalAmount: 'Total', zahirPo: 'PO Zahir', status: 'Status' } },
    inventory: { title: 'Inventory & Material', desc: '', action: '', prefix: 'MAT', kode: 'itemCode',
      fields: [['itemCode', 'Kode item (kode barang Zahir)', 'list', 0, '@barang'], ['material', 'Nama material', 'text', 1], ['warehouse', 'Gudang', 'list', 1, '@gudang'], ['stock', 'Saldo stok', 'number', 1], ['unit', 'Satuan', 'text', 1], ['minStock', 'Minimum stok', 'number', 1]],
      columns: ['itemCode', 'material', 'kategori', 'warehouse', 'stock', 'unit', 'minStock', 'stockStatus'],
      labels: { itemCode: 'Kode item', material: 'Material', kategori: 'Kategori', warehouse: 'Gudang', stock: 'Stok', unit: 'Satuan', minStock: 'Min. stok', stockStatus: 'Status stok' } },
    site: { title: 'Site Management', desc: 'Laporan harian: aktivitas, tenaga kerja, peralatan, dan review pekerjaan lapangan.', action: 'Buat laporan harian', prefix: 'DR', kode: 'reportNo',
      fields: [['reportNo', 'Nomor laporan', 'text', 0], ['projectCode', 'Proyek', 'select', 1, '@proyek'], ['date', 'Tanggal', 'date', 1], ['author', 'Dibuat oleh', 'text', 1], ['activity', 'Aktivitas pekerjaan', 'textarea', 1],
        ['workerCount', 'Jumlah pekerja', 'number', 0], ['equipment', 'Peralatan', 'text', 0], ['status', 'Status', 'select', 1, ['Draft', 'Menunggu Review', 'Disetujui', 'Perlu Revisi']]],
      columns: ['reportNo', 'projectCode', 'date', 'author', 'activity', 'workerCount', 'status'],
      labels: { reportNo: 'No. laporan', projectCode: 'Proyek', date: 'Tanggal', author: 'Dibuat oleh', activity: 'Aktivitas', workerCount: 'Pekerja', status: 'Status' } },
    cost: { title: 'Project Costing', desc: 'Biaya aktual & komitmen per proyek dibanding budget. Biaya aktual bisa ditarik dari faktur pembelian Zahir.', action: 'Tambah biaya', prefix: 'CST', kode: 'costNo',
      fields: [['costNo', 'Nomor biaya', 'text', 0], ['projectCode', 'Proyek', 'select', 1, '@proyek'], ['costCode', 'Cost code', 'text', 1], ['description', 'Deskripsi biaya', 'text', 1], ['costType', 'Jenis biaya', 'select', 1, ['Actual', 'Commitment', 'Accrual']],
        ['amount', 'Nilai (Rp)', 'number', 1], ['date', 'Tanggal', 'date', 1], ['status', 'Status', 'select', 1, ['Draft', 'Posted', 'Cancelled']]],
      columns: ['costNo', 'projectCode', 'costCode', 'description', 'costType', 'amount', 'date', 'source', 'status'],
      labels: { costNo: 'No. biaya', projectCode: 'Proyek', costCode: 'Cost code', description: 'Deskripsi', costType: 'Jenis', amount: 'Nilai', date: 'Tanggal', source: 'Sumber', status: 'Status' } },
    progress: { title: 'Progress Report', desc: 'Progress rencana dan aktual per pekerjaan/WBS.', action: 'Input progress', prefix: 'PG', kode: 'progressNo',
      fields: [['progressNo', 'Nomor progress', 'text', 0], ['projectCode', 'Proyek', 'select', 1, '@proyek'], ['workPackage', 'Paket pekerjaan / WBS', 'text', 1], ['planPct', 'Progress rencana (%)', 'number', 1], ['actualPct', 'Progress aktual (%)', 'number', 1],
        ['date', 'Tanggal pengukuran', 'date', 1], ['notes', 'Catatan', 'textarea', 0], ['status', 'Status', 'select', 1, ['Draft', 'Menunggu Verifikasi', 'Disetujui', 'Perlu Revisi']]],
      columns: ['progressNo', 'projectCode', 'workPackage', 'planPct', 'actualPct', 'variance', 'date', 'status'],
      labels: { progressNo: 'No. progress', projectCode: 'Proyek', workPackage: 'Pekerjaan', planPct: 'Rencana (%)', actualPct: 'Aktual (%)', variance: 'Deviasi', date: 'Tanggal', status: 'Status' } },
    approval: { title: 'Approval Center', desc: 'Tinjau purchase request, budget override, variation order, dan dokumen lain yang perlu persetujuan.', action: 'Buat pengajuan', prefix: 'APR', kode: 'approvalNo',
      fields: [['approvalNo', 'Nomor approval', 'text', 0], ['docType', 'Jenis transaksi', 'select', 1, ['Purchase Request', 'Material Budget Override', 'Variation Order', 'Budget Revision', 'Daily Report', 'Progress Claim', 'Subkontrak (SPK)', 'Opname Subkon']],
        ['referenceId', 'Referensi dokumen', 'text', 1], ['projectCode', 'Proyek', 'select', 1, '@proyek'], ['amount', 'Nilai (Rp)', 'number', 1], ['reason', 'Alasan', 'textarea', 1], ['createdAt', 'Tanggal pengajuan', 'date', 1]],
      columns: ['approvalNo', 'docType', 'referenceId', 'projectCode', 'requester', 'amount', 'createdAt', 'status'],
      labels: { approvalNo: 'No. approval', docType: 'Jenis', referenceId: 'Referensi', projectCode: 'Proyek', requester: 'Pemohon', amount: 'Nilai', createdAt: 'Tanggal', status: 'Status' } },
    // ---- Variation Order: pekerjaan tambah/kurang → disetujui di Approval Center → nilai kontrak & estimasi biaya proyek berubah ----
    vo: { title: 'Variation Order', desc: 'Pekerjaan tambah/kurang. Setelah disetujui, nilai kontrak dan estimasi biaya proyek ikut berubah (RAB bisa direvisi sesuai batas baru).', action: 'Buat VO', prefix: 'VO', kode: 'voNo',
      fields: [['voNo', 'Nomor VO', 'text', 0], ['projectCode', 'Proyek', 'select', 1, '@proyek'], ['date', 'Tanggal', 'date', 1], ['title', 'Judul perubahan', 'text', 1], ['voType', 'Jenis', 'select', 1, ['Pekerjaan tambah', 'Pekerjaan kurang']],
        ['contractChange', 'Perubahan nilai kontrak (Rp)', 'number', 1], ['costChange', 'Perubahan estimasi biaya (Rp)', 'number', 1], ['reason', 'Alasan / dasar perubahan', 'textarea', 1]],
      columns: ['voNo', 'projectCode', 'date', 'title', 'voType', 'contractChange', 'costChange', 'status'],
      labels: { voNo: 'No. VO', projectCode: 'Proyek', date: 'Tanggal', title: 'Judul', voType: 'Jenis', contractChange: 'Nilai kontrak', costChange: 'Estimasi biaya', status: 'Status' } },
    // ---- Termin / progress billing ke pelanggan ----
    termin: { title: 'Termin & Penagihan', desc: 'Penagihan ke pelanggan: uang muka, termin progress (kumulatif), retensi, dan pelunasan. Nilai dihitung dari nilai kontrak proyek; disetujui di Approval Center lalu dikirim ke Zahir sebagai faktur penjualan.', action: 'Buat termin', prefix: 'TRM', kode: 'terminNo',
      fields: [['terminNo', 'Nomor termin', 'text', 0], ['projectCode', 'Proyek', 'select', 1, '@proyek'], ['date', 'Tanggal', 'date', 1], ['jenis', 'Jenis tagihan', 'select', 1, ['Uang Muka', 'Progress', 'Retensi', 'Pelunasan']],
        ['progressPct', 'Progress kumulatif yang ditagih (%)', 'number', 0], ['dpPct', 'Uang muka (% kontrak)', 'number', 0], ['retensiPct', 'Retensi (%)', 'number', 0], ['ppnPct', 'PPN (%)', 'number', 0], ['notes', 'Catatan', 'textarea', 0]],
      columns: ['terminNo', 'projectCode', 'date', 'jenis', 'progressPct', 'bruto', 'retensi', 'tagihan', 'status'],
      labels: { terminNo: 'No. termin', projectCode: 'Proyek', date: 'Tanggal', jenis: 'Jenis', progressPct: 'Progress %', bruto: 'Nilai bruto', potDp: 'Potongan UM', retensi: 'Retensi', dpp: 'DPP', ppn: 'PPN', tagihan: 'Total tagihan', status: 'Status' } },
    // ---- Subkontraktor: SPK (mengikat pos jasa RAB) + opname progress ----
    subkon: { title: 'Subkontraktor', desc: 'SPK subkontraktor mengikat pos jasa RAB (menjadi komitmen setelah disetujui). Opname progress menjadi biaya actual, dipotong retensi.', action: 'Buat SPK', prefix: 'SPK', kode: 'spkNo',
      fields: [['spkNo', 'Nomor SPK', 'text', 0], ['projectCode', 'Proyek', 'select', 1, '@proyek'], ['vendor', 'Subkontraktor', 'list', 1, '@vendor'], ['material', 'Pos jasa RAB', 'list', 1, '@rabJasa'],
        ['contractValue', 'Nilai SPK (Rp)', 'number', 1], ['retensiPct', 'Retensi (%)', 'number', 0], ['startDate', 'Mulai', 'date', 0], ['endDate', 'Selesai', 'date', 0], ['scope', 'Lingkup pekerjaan', 'textarea', 0]],
      columns: ['spkNo', 'projectCode', 'vendor', 'material', 'contractValue', 'opnamePct', 'dibayar', 'status'],
      labels: { spkNo: 'No. SPK', projectCode: 'Proyek', vendor: 'Subkontraktor', material: 'Pos jasa', contractValue: 'Nilai SPK', opnamePct: 'Opname %', dibayar: 'Opname disetujui', status: 'Status' } },
    opname: { title: 'Opname Subkon', desc: '', action: 'Buat opname', prefix: 'OPN', kode: 'opnameNo',
      fields: [['opnameNo', 'Nomor opname', 'text', 0], ['spkNo', 'SPK', 'select', 1, '@spk'], ['date', 'Tanggal', 'date', 1], ['progressPct', 'Progress kumulatif (%)', 'number', 1], ['notes', 'Catatan', 'textarea', 0]],
      columns: ['opnameNo', 'spkNo', 'projectCode', 'date', 'progressPct', 'nilai', 'retensi', 'bayar', 'status'],
      labels: { opnameNo: 'No. opname', spkNo: 'SPK', projectCode: 'Proyek', date: 'Tanggal', progressPct: 'Progress %', nilai: 'Nilai opname', retensi: 'Retensi', bayar: 'Dibayar', status: 'Status' } },
  };
  // laporan (menu Reports & Analytics)
  const LAPORAN = [
    ['tender', 'Tender Pipeline', 'Tender', 'Daftar tender menurut status dan deadline.'],
    ['rab', 'RAB Detail', 'Estimasi', 'Rincian anggaran material per proyek dan WBS.'],
    ['budget', 'Material Budget vs Actual', 'Budget control', 'Budget, actual, komitmen, reservasi, dan sisa per material.'],
    ['procurement', 'Procurement Status', 'Procurement', 'PR, PO, vendor, dan status kirim ke Zahir.'],
    ['inventory', 'Material Stock', 'Inventory', 'Saldo item, gudang, dan stok minimum.'],
    ['jejak', 'Lacak Persediaan', 'Inventory', 'Per barang dan proyek: anggaran RAB, diminta (PR), sudah PO, diterima, dipakai, stok, serta sisa yang belum PO atau belum diterima.'],
    ['site', 'Daily Site Report', 'Operasional', 'Laporan harian dan aktivitas lapangan.'],
    ['progress', 'Project Progress', 'Proyek', 'Rencana dibanding progress aktual.'],
    ['cost', 'Project Cost Summary', 'Keuangan', 'Biaya actual, komitmen, accrual, dan actual Purchase Receipt Zahir per proyek.'],
    ['receipt', 'Purchase Receipt (Actual Zahir)', 'Keuangan', 'Nilai actual penerimaan pembelian (Purchase Receipt) dari Zahir per proyek, pemasok, dan material.'],
    ['profit', 'Project Profitability', 'Keuangan', 'Nilai kontrak dibanding biaya proyek.'],
  ];
  // hak akses per modul untuk anggota data CMS (menu Pengguna): 'tulis' = lihat & ubah, 'baca' = lihat saja, 'tidak' = menu disembunyikan & ditolak server
  const AKSES = [['tender', 'Tender & Bidding'], ['project', 'Project Management'], ['rab', 'RAB & Budget'], ['vo', 'Variation Order'], ['procurement', 'Purchase Request'], ['po', 'Purchase Order'],
    ['inventory', 'Inventory & Material'], ['subkon', 'Subkontraktor'], ['site', 'Site Management'], ['cost', 'Project Costing'], ['progress', 'Progress Report'], ['termin', 'Termin & Penagihan'],
    ['approval', 'Approval Center'], ['reports', 'Reports & Analytics'], ['integrasi', 'Integrasi Zahir'], ['settings', 'Pengaturan']];
  const STATUS_PROYEK = ['Not Started', 'In Progress', 'Pending', 'Finished'];   // cadangan bila status Zahir belum disinkronkan
  const api = { MODUL: M, AKSES, LAPORAN, JENIS_KONTRAKTOR, STATUS_PROYEK, STATUS_TENDER };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.CMS = api;
})(typeof window !== 'undefined' ? window : globalThis);
