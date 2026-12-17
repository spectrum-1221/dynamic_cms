// Aturan hak akses ala Zahir Online (Role Preset + Matriks Hak per Modul & Aksi).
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
    ['procurement', 'Purchase Request (PR)', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['po', 'Purchase Order (PO)', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Kirim PO ke Zahir'],
    ['inventory', 'Inventory & Material', ['lihat', 'tambah', 'hapus', 'proses', 'cetak'], 'Sinkron barang Zahir'],
    ['site', 'Site Management', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['cost', 'Project Costing & Biaya', ['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], 'Tarik GL & faktur Zahir'],
    ['progress', 'Progress Report', ['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ''],
    ['approval', 'Approval Center', ['lihat', 'tambah', 'proses', 'cetak'], 'Setujui / Tolak pengajuan'],
    ['reports', 'Reports & Analytics', ['lihat', 'proses', 'cetak'], 'Tarik Purchase Receipt Zahir'],
    ['integrasi', 'Integrasi Zahir', ['lihat', 'proses'], 'Hubungkan & sinkron master Zahir'],
    ['settings', 'Pengaturan & Pengguna', ['lihat', 'ubah'], ''],
  ];

  const ALL_ON = acts => Object.fromEntries(acts.map(a => [a, true]));
  const SET = (acts, on) => Object.fromEntries(acts.map(a => [a, on.includes(a)]));

  const PRESET_ROLE = {
    'Administrator': {
      ket: 'Akses penuh ke semua modul, master Zahir, approval, dan pengaturan pengguna.',
      jenis: ['Purchase Request', 'Material Budget Override', 'Variation Order', 'Budget Revision', 'Daily Report', 'Progress Claim'],
      batas: 0,
      modul: Object.fromEntries(ATURAN_MODUL.map(([k, , acts]) => [k, ALL_ON(acts)])),
    },
    'Project Manager': {
      ket: 'Kelola tender, proyek, RAB, progress, laporan lapangan, dan approval proyek.',
      jenis: ['Purchase Request', 'Material Budget Override', 'Variation Order', 'Budget Revision', 'Daily Report', 'Progress Claim'],
      batas: 0,
      modul: {
        dashboard: SET(['lihat'], ['lihat']),
        tender: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        project: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        rab: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        procurement: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'tambah', 'ubah', 'cetak']),
        po: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        inventory: SET(['lihat', 'tambah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        site: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        cost: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'proses', 'cetak']),
        progress: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        approval: ALL_ON(['lihat', 'tambah', 'proses', 'cetak']),
        reports: ALL_ON(['lihat', 'proses', 'cetak']),
        integrasi: SET(['lihat', 'proses'], ['lihat']),
        settings: SET(['lihat', 'ubah'], ['lihat']),
      },
    },
    'Purchasing': {
      ket: 'Buat & edit PR, terbitkan/edit PO, kelola stok, dan sinkron master Zahir.',
      jenis: [],
      batas: 0,
      modul: {
        dashboard: SET(['lihat'], ['lihat']),
        tender: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        project: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        rab: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        procurement: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        po: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        inventory: SET(['lihat', 'tambah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah', 'proses', 'cetak']),
        site: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        cost: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        progress: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        approval: SET(['lihat', 'tambah', 'proses', 'cetak'], ['lihat', 'tambah']),
        reports: SET(['lihat', 'proses', 'cetak'], ['lihat', 'proses', 'cetak']),
        integrasi: ALL_ON(['lihat', 'proses']),
        settings: SET(['lihat', 'ubah'], ['lihat']),
      },
    },
    'Finance / Accounting': {
      ket: 'Kelola Project Costing, tarik GL/Faktur/Purchase Receipt Zahir, laporan & approval budget.',
      jenis: ['Purchase Request', 'Material Budget Override', 'Budget Revision', 'Progress Claim'],
      batas: 0,
      modul: {
        dashboard: SET(['lihat'], ['lihat']),
        tender: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'cetak']),
        project: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        rab: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        procurement: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'cetak']),
        po: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        inventory: SET(['lihat', 'tambah', 'hapus', 'proses', 'cetak'], ['lihat', 'cetak']),
        site: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat']),
        cost: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak']),
        progress: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'cetak']),
        approval: ALL_ON(['lihat', 'tambah', 'proses', 'cetak']),
        reports: ALL_ON(['lihat', 'proses', 'cetak']),
        integrasi: ALL_ON(['lihat', 'proses']),
        settings: SET(['lihat', 'ubah'], ['lihat']),
      },
    },
    'Site Supervisor': {
      ket: 'Input laporan harian lapangan, progress proyek, dan pergerakan stok material.',
      jenis: ['Daily Report'],
      batas: 0,
      modul: {
        dashboard: SET(['lihat'], ['lihat']),
        tender: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], []),
        project: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat']),
        rab: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat']),
        procurement: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'tambah']),
        po: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], ['lihat']),
        inventory: SET(['lihat', 'tambah', 'hapus', 'proses', 'cetak'], ['lihat', 'tambah', 'cetak']),
        site: ALL_ON(['lihat', 'tambah', 'ubah', 'hapus', 'cetak']),
        cost: SET(['lihat', 'tambah', 'ubah', 'hapus', 'proses', 'cetak'], []),
        progress: SET(['lihat', 'tambah', 'ubah', 'hapus', 'cetak'], ['lihat', 'tambah', 'ubah', 'cetak']),
        approval: SET(['lihat', 'tambah', 'proses', 'cetak'], ['lihat']),
        reports: SET(['lihat', 'proses', 'cetak'], ['lihat']),
        integrasi: SET(['lihat', 'proses'], []),
        settings: SET(['lihat', 'ubah'], ['lihat']),
      },
    },
    'Viewer': {
      ket: 'Hanya lihat dan cetak/ekspor data serta laporan tanpa mengubah transaksi.',
      jenis: [],
      batas: 0,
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

  function defaultLegacyMod() {
    const out = {};
    for (const [k, , acts] of ATURAN_MODUL) {
      out[k] = {};
      for (const a of acts) out[k][a] = !(k === 'settings' && a === 'ubah');
    }
    return out;
  }

  function normAturan(raw, pemilik = false, jenisApproval = []) {
    const jOk = jenisApproval.length ? jenisApproval : PRESET_ROLE['Administrator'].jenis;
    if (pemilik) {
      return { semua: true, role: 'Administrator', jenis: [...jOk], batas: 0, modul: roleMod('Administrator') };
    }
    const r = raw && typeof raw === 'object' ? raw : {};
    const role = typeof r.role === 'string' && (PRESET_ROLE[r.role] || r.role === 'Custom') ? r.role : (r.modul ? 'Custom' : 'Legacy');
    const jenis = Array.isArray(r.jenis) ? r.jenis.filter(j => jOk.includes(j)) : [];
    const batas = Math.max(0, Number(r.batas) || 0);
    const base = r.modul && typeof r.modul === 'object'
      ? r.modul
      : (PRESET_ROLE[role] ? PRESET_ROLE[role].modul : defaultLegacyMod());
    const modul = {};
    for (const [k, , acts] of ATURAN_MODUL) {
      modul[k] = {};
      for (const a of acts) modul[k][a] = !!base[k]?.[a];
    }
    if (jenis.length && !modul.approval.proses) modul.approval.proses = true;
    return { semua: false, role: role === 'Legacy' ? 'Standar' : role, jenis, batas, modul };
  }

  function bersihAturan(body, jenisApproval = []) {
    const jOk = jenisApproval.length ? jenisApproval : PRESET_ROLE['Administrator'].jenis;
    const b = body && typeof body === 'object' ? body : {};
    const role = typeof b.role === 'string' && (PRESET_ROLE[b.role] || b.role === 'Custom') ? b.role : 'Custom';
    const srcMod = b.modul && typeof b.modul === 'object' ? b.modul : (PRESET_ROLE[role] ? PRESET_ROLE[role].modul : defaultLegacyMod());
    const modul = {};
    for (const [k, , acts] of ATURAN_MODUL) {
      modul[k] = {};
      for (const a of acts) modul[k][a] = !!srcMod[k]?.[a];
    }
    const jenis = (Array.isArray(b.jenis) ? b.jenis : []).filter(j => jOk.includes(j));
    const batas = Math.max(0, Number(b.batas) || 0);
    if (jenis.length) modul.approval.proses = true;
    return { role, jenis, batas, modul };
  }

  function punya(aturan, modul, aksi = 'lihat') {
    if (!aturan || aturan.semua) return true;
    if (!aturan.modul || !aturan.modul[modul]) return true;
    if (!(aksi in aturan.modul[modul])) return !!aturan.modul[modul].lihat;
    return !!aturan.modul[modul][aksi];
  }

  const api = { AKSI, AKSI_LABEL, ATURAN_MODUL, PRESET_ROLE, roleMod, normAturan, bersihAturan, punya };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CMS_RULES = api;
})(typeof window !== 'undefined' ? window : globalThis);
