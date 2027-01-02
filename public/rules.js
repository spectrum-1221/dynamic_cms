// Aturan hak akses ala Zahir Online (Role Preset + Matriks Hak per Modul & Aksi + Tingkat Approval).
// Dipakai bersama oleh server (penegakan API HTTP 403) dan browser (navigasi & tombol UI).
(function (root) {
  const AKSI = ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'];
  const AKSI_LABEL = {
    lihat: 'Lihat',
    tambah: 'Tambah',
    ubah: 'Ubah',
    hapus: 'Hapus',
    proses: 'Proses / Zahir',
    cetak: 'Cetak / CSV',
  };

  // [kunci, nama modul, aksi yg relevan, keterangan aksi proses]
  const ATURAN_MODUL = [
    ['dashboard', 'Dashboard', ['lihat'], ''],
    ['tender', 'Tender & Bidding', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['project', 'Project Management', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Kirim proyek ke Zahir'],
    ['rab', 'RAB & Budget Control', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Import Excel/CSV RAB'],
    ['vo', 'Variation Order', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['jadwal', 'Jadwal & Kurva S', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Tarik WBS dari RAB'],
    ['bast', 'Berita Acara & Retensi (BAST)', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['procurement', 'Purchase Request (PR)', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['po', 'Purchase Order (PO)', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Kirim PO ke Zahir & GRN'],
    ['penerimaan', 'Penerimaan Barang (GRN)', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Catat & batalkan penerimaan PO'],
    ['inventory', 'Inventory & Material', ['lihat', 'tambah', 'hapus', 'proses', 'cetak'], 'Sinkron barang Zahir'],
    ['subkon', 'Subkontraktor (SPK & Opname)', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['site', 'Site Management', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['absensi', 'Absensi & Upah Tukang', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Posting upah ke biaya proyek'],
    ['alat', 'Alat Berat & Sewa Peralatan', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Posting sewa ke biaya proyek'],
    ['hse', 'K3 / HSE & Inspeksi Lapangan', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['cost', 'Project Costing & Biaya', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Tarik GL & faktur Zahir'],
    ['kasbon', 'Kasbon / Petty Cash Proyek', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Cairkan & settlement kasbon'],
    ['progress', 'Progress Report & Kurva S', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['termin', 'Termin & Penagihan', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Kirim faktur ke Zahir'],
    ['cashflow', 'Cash Flow Proyek', ['lihat', 'cetak'], ''],
    ['approval', 'Approval Center', ['lihat', 'tambah', 'proses', 'cetak'], 'Setujui / Tolak pengajuan'],
    ['reports', 'Reports & Analytics', ['lihat', 'proses', 'cetak'], 'Tarik Purchase Receipt Zahir'],
    ['integrasi', 'Integrasi Zahir', ['lihat', 'proses'], 'Hubungkan & sinkron master Zahir'],
    ['audit', 'Audit Trail / Log Aktivitas', ['lihat', 'cetak'], ''],
    ['settings', 'Pengaturan & Pengguna', ['lihat', 'ubah'], ''],
  ];

  const ALL_ON = acts => Object.fromEntries(acts.map(a => [a, true]));
  const SET = (acts, on) => Object.fromEntries(acts.map(a => [a, on.includes(a)]));

  const ALL_APPROVALS = ['Purchase Request', 'Material Budget Override', 'Variation Order', 'Budget Revision', 'Daily Report', 'Progress Claim', 'Subkontrak (SPK)', 'Opname Subkon', 'Kasbon Proyek'];

  const PRESET_ROLE = {
    'Administrator': {
      ket: 'Akses penuh ke semua modul, master Zahir, approval tingkat 3, dan pengaturan pengguna.',
      jenis: [...ALL_APPROVALS],
      batas: 0,
      tingkat: 3,
      modul: Object.fromEntries(ATURAN_MODUL.map(([k, , acts]) => [k, ALL_ON(acts)])),
    },
    'Project Manager': {
      ket: 'Kelola tender, proyek, RAB, VO, subkontraktor, progress, laporan lapangan, & approval tingkat 2.',
      jenis: [...ALL_APPROVALS],
      batas: 0,
      tingkat: 2,
      modul: {
        dashboard: SET(['lihat'], ['lihat']),
        tender: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        project: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        rab: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        vo: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        jadwal: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        bast: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        procurement: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        po: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        penerimaan: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        inventory: SET(['lihat', 'tambah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        subkon: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        site: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        absensi: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        alat: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        hse: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        cost: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'proses', 'cetak']),
        kasbon: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        progress: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        termin: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        cashflow: ALL_ON(['lihat', 'cetak']),
        approval: ALL_ON(['lihat', 'tambah', 'proses', 'cetak']),
        reports: ALL_ON(['lihat', 'proses', 'cetak']),
        integrasi: SET(['lihat', 'proses'], ['lihat']),
        audit: ALL_ON(['lihat', 'cetak']),
        settings: SET(['lihat', 'ubah'], ['lihat']),
      },
    },
    'Purchasing': {
      ket: 'Buat & edit PR, terbitkan/edit PO, terima barang (GRN), SPK subkon, kelola stok, & sinkron Zahir.',
      jenis: [],
      batas: 0,
      tingkat: 1,
      modul: {
        dashboard: SET(['lihat'], ['lihat']),
        tender: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        project: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        rab: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        vo: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        jadwal: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat']),
        bast: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        procurement: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        po: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        penerimaan: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        inventory: SET(['lihat', 'tambah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah', 'proses', 'cetak']),
        subkon: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        site: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        absensi: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat']),
        alat: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah', 'ubah', 'cetak']),
        hse: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        cost: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        kasbon: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah']),
        progress: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        termin: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat']),
        cashflow: SET(['lihat', 'cetak'], ['lihat']),
        approval: SET(['lihat', 'tambah', 'proses', 'cetak'], ['lihat', 'tambah']),
        reports: SET(['lihat', 'proses', 'cetak'], ['lihat', 'proses', 'cetak']),
        integrasi: ALL_ON(['lihat', 'proses']),
        audit: SET(['lihat', 'cetak'], ['lihat']),
        settings: SET(['lihat', 'ubah'], ['lihat']),
      },
    },
    'Finance / Accounting': {
      ket: 'Kelola Project Costing, Cash Flow, Kasbon, Termin/Faktur Zahir, tarik GL/Faktur/Purchase Receipt, & approval budget.',
      jenis: ['Purchase Request', 'Material Budget Override', 'Budget Revision', 'Progress Claim', 'Subkontrak (SPK)', 'Opname Subkon', 'Kasbon Proyek'],
      batas: 0,
      tingkat: 2,
      modul: {
        dashboard: SET(['lihat'], ['lihat']),
        tender: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'cetak']),
        project: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        rab: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        vo: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'cetak']),
        jadwal: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        bast: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'cetak']),
        procurement: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'cetak']),
        po: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        penerimaan: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        inventory: SET(['lihat', 'tambah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        subkon: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'cetak']),
        site: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        absensi: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        alat: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        hse: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        cost: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        kasbon: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        progress: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'cetak']),
        termin: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        cashflow: ALL_ON(['lihat', 'cetak']),
        approval: ALL_ON(['lihat', 'tambah', 'proses', 'cetak']),
        reports: ALL_ON(['lihat', 'proses', 'cetak']),
        integrasi: ALL_ON(['lihat', 'proses']),
        audit: ALL_ON(['lihat', 'cetak']),
        settings: SET(['lihat', 'ubah'], ['lihat']),
      },
    },
    'Site Supervisor': {
      ket: 'Input laporan harian lapangan, absensi tukang, alat berat, K3/HSE, penerimaan barang, progress proyek, & opname subkon.',
      jenis: ['Daily Report'],
      batas: 0,
      tingkat: 1,
      modul: {
        dashboard: SET(['lihat'], ['lihat']),
        tender: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], []),
        project: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat']),
        rab: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat']),
        vo: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        jadwal: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah', 'ubah', 'cetak']),
        bast: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'tambah', 'ubah', 'cetak']),
        procurement: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'tambah']),
        po: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat']),
        penerimaan: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah', 'proses', 'cetak']),
        inventory: SET(['lihat', 'tambah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah', 'cetak']),
        subkon: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        site: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        absensi: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah', 'ubah', 'cetak']),
        alat: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah', 'ubah', 'cetak']),
        hse: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        cost: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], []),
        kasbon: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah']),
        progress: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'tambah', 'ubah', 'cetak']),
        termin: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat']),
        cashflow: SET(['lihat', 'cetak'], []),
        approval: SET(['lihat', 'tambah', 'proses', 'cetak'], ['lihat']),
        reports: SET(['lihat', 'proses', 'cetak'], ['lihat']),
        integrasi: SET(['lihat', 'proses'], []),
        audit: SET(['lihat', 'cetak'], []),
        settings: SET(['lihat', 'ubah'], ['lihat']),
      },
    },
    'Viewer': {
      ket: 'Hanya lihat dan cetak/ekspor data serta laporan tanpa mengubah transaksi.',
      jenis: [],
      batas: 0,
      tingkat: 1,
      modul: Object.fromEntries(ATURAN_MODUL.map(([k, , acts]) => [
        k,
        SET(acts, k === 'settings' || k === 'integrasi' ? (acts.includes('lihat') ? ['lihat'] : []) : acts.filter(a => a === 'lihat' || a === 'cetak')),
      ])),
    },
  };

  function roleMod(role) {
    const src = (PRESET_ROLE[role] || PRESET_ROLE['Administrator']).modul;
    const out = {};
    for (const [k, , acts] of ATURAN_MODUL) {
      out[k] = {};
      for (const a of acts) out[k][a] = !!src[k]?.[a];
    }
    return out;
  }

  function defaultLegacyMod(akses) {
    const out = {};
    for (const [k, , acts] of ATURAN_MODUL) {
      out[k] = {};
      const lvl = akses && akses[k];
      for (const a of acts) {
        if (lvl === 'tidak') out[k][a] = false;
        else if (lvl === 'baca') out[k][a] = a === 'lihat' || a === 'cetak';
        else out[k][a] = !(k === 'settings' && a === 'ubah');
      }
    }
    return out;
  }

  function normAturan(raw, pemilik = false, jenisApproval = []) {
    const jOk = jenisApproval.length ? jenisApproval : ALL_APPROVALS;
    if (pemilik) {
      return { semua: true, role: 'Administrator', jenis: [...jOk], batas: 0, tingkat: 3, modul: roleMod('Administrator') };
    }
    const r = raw && typeof raw === 'object' ? raw : {};
    const role = typeof r.role === 'string' && (PRESET_ROLE[r.role] || r.role === 'Custom') ? r.role : (r.modul ? 'Custom' : 'Legacy');
    const jenis = Array.isArray(r.jenis) ? r.jenis.filter(j => jOk.includes(j)) : [];
    const batas = Math.max(0, Number(r.batas) || 0);
    const tingkat = Math.min(3, Math.max(1, Math.trunc(Number(r.tingkat) || PRESET_ROLE[role]?.tingkat || 1)));
    const base = r.modul && typeof r.modul === 'object'
      ? r.modul
      : (PRESET_ROLE[role] ? PRESET_ROLE[role].modul : defaultLegacyMod(r.akses));
    const fallbackPreset = PRESET_ROLE[role]?.modul;
    const modul = {};
    for (const [k, , acts] of ATURAN_MODUL) {
      modul[k] = {};
      const src = (k in base) ? base[k] : (fallbackPreset?.[k] || {});
      for (const a of acts) modul[k][a] = !!src?.[a];
    }
    if (jenis.length && !modul.approval.proses) modul.approval.proses = true;
    return { semua: false, role: role === 'Legacy' ? 'Standar' : role, jenis, batas, tingkat, modul };
  }

  function bersihAturan(body, jenisApproval = []) {
    const jOk = jenisApproval.length ? jenisApproval : ALL_APPROVALS;
    const b = body && typeof body === 'object' ? body : {};
    const role = typeof b.role === 'string' && (PRESET_ROLE[b.role] || b.role === 'Custom') ? b.role : 'Custom';
    const srcMod = b.modul && typeof b.modul === 'object' ? b.modul : (PRESET_ROLE[role] ? PRESET_ROLE[role].modul : defaultLegacyMod(b.akses));
    const modul = {};
    for (const [k, , acts] of ATURAN_MODUL) {
      modul[k] = {};
      for (const a of acts) modul[k][a] = !!srcMod[k]?.[a];
    }
    const jenis = (Array.isArray(b.jenis) ? b.jenis : []).filter(j => jOk.includes(j));
    const batas = Math.max(0, Number(b.batas) || 0);
    const tingkat = Math.min(3, Math.max(1, Math.trunc(Number(b.tingkat) || PRESET_ROLE[role]?.tingkat || 1)));
    if (jenis.length) modul.approval.proses = true;
    return { role, jenis, batas, tingkat, modul };
  }

  function mapMod(m) {
    if (m === 'opname') return 'subkon';
    if (m === 'movement') return 'inventory';
    if (m === 'users') return 'settings';
    return m;
  }

  function punya(aturan, modul, aksi = 'lihat') {
    if (!aturan || aturan.semua) return true;
    const m = mapMod(modul);
    if (!aturan.modul || !aturan.modul[m]) return true;
    if (!(aksi in aturan.modul[m])) return !!aturan.modul[m].lihat;
    return !!aturan.modul[m][aksi];
  }

  function keAksesRingkas(aturan) {
    const m = aturan?.modul || {};
    const out = {};
    for (const [k, , acts] of ATURAN_MODUL) {
      if (!aturan || aturan.semua) { out[k] = 'tulis'; continue; }
      const s = m[k] || {};
      const tulis = acts.some(a => a !== 'lihat' && a !== 'cetak' && s[a]);
      out[k] = tulis ? 'tulis' : s.lihat ? 'baca' : 'tidak';
    }
    return out;
  }

  const api = { AKSI, AKSI_LABEL, ATURAN_MODUL, PRESET_ROLE, roleMod, normAturan, bersihAturan, punya, mapMod, keAksesRingkas };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CMS_RULES = api;
})(typeof window !== 'undefined' ? window : globalThis);
