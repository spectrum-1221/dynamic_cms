// Lapisan akses data relasional untuk Dynamic CMS: memetakan tabel PostgreSQL per modul/master ke objek dokumen CMS.
'use strict';
const db = require('./db');
const cx = c => (c && typeof c.query === 'function') ? c : { query: (t, p) => db.q(t, p) };

const N = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const S = v => String(v ?? '');
const D = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : null;
const TS = v => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
const DSTR = v => v ? String(v).slice(0, 10) : '';

const MASTER_TBL = {
  status: 'master_project_statuses',
  akun: 'master_accounts',
  gudang: 'master_warehouses',
  satuan: 'master_units',
  barang: 'master_products',
  kontak: 'master_contacts',
  kelompok: 'master_product_categories',
  pajak: 'master_taxes',
};

const MODUL_TBL = {
  tender: 'tenders',
  project: 'projects',
  rabdoc: 'rab_docs',
  rab: 'rab_items',
  procurement: 'purchase_requests',
  inventory: 'inventory_items',
  movement: 'stock_movements',
  site: 'site_reports',
  cost: 'project_costs',
  progress: 'progress_reports',
  approval: 'approvals',
  vo: 'variation_orders',
  termin: 'termins',
  subkon: 'subcontracts',
  opname: 'subcontract_opnames',
  kasbon: 'petty_cashes',
  bast: 'project_basts',
  jadwal: 'project_schedules',
  absensi: 'worker_attendances',
  alat: 'equipment_rentals',
  hse: 'hse_inspections',
};

// ---- master Zahir ----
function mapMasterRow(jenis, r) {
  let data = {};
  if (jenis === 'status') data = { ket: r.ket || '', aktif: r.aktif !== false };
  else if (jenis === 'akun') data = { tipe: r.tipe || '', induk: !!r.induk };
  else if (jenis === 'barang') data = {
    unit: r.unit || '', unit_id: r.unit_id || null,
    harga: r.harga == null ? null : N(r.harga), stok: r.stok == null ? null : N(r.stok),
    kategori: r.kategori || '', minStok: N(r.min_stok),
    persediaan: r.persediaan !== false, aktif: r.aktif !== false,
  };
  else if (jenis === 'pajak') data = { rate: N(r.rate), beli: r.beli !== false, jual: r.jual !== false, aktif: r.aktif !== false, akun: r.akun || {} };
  else if (jenis === 'kelompok') data = { stok: r.stok !== false, beli: r.beli !== false, jual: r.jual !== false, aktif: r.aktif !== false, akun: r.akun || {} };
  else if (jenis === 'kontak') data = {
    vendor: typeof r.is_vendor === 'boolean' ? r.is_vendor : null,
    pelanggan: typeof r.is_customer === 'boolean' ? r.is_customer : null,
    karyawan: typeof r.is_employee === 'boolean' ? r.is_employee : null,
  };
  return { zid: r.zid, kode: r.kode, nama: r.nama, data };
}

async function listMaster(c, jenis) {
  c = cx(c); const tbl = MASTER_TBL[jenis]; if (!tbl) throw new Error('Jenis master tidak dikenal: ' + jenis);
  return (await c.query(`SELECT * FROM ${tbl} ORDER BY nama`)).rows.map(r => mapMasterRow(jenis, r));
}

async function masterCounts(c) {
  c = cx(c);
  const sql = Object.entries(MASTER_TBL).map(([j, tbl]) => `SELECT '${j}' AS j, count(*)::int AS n FROM ${tbl}`).join(' UNION ALL ');
  const out = {};
  for (const r of (await c.query(sql)).rows) if (r.n > 0) out[r.j] = r.n;
  return out;
}

async function clearAllMasters(c) {
  c = cx(c);
  for (const tbl of Object.values(MASTER_TBL)) await c.query(`DELETE FROM ${tbl}`);
}

async function simpanMasterBaris(c, jenis, tbl, zid, x, d) {
    const kode = S(x.code).slice(0, 120), nama = S(x.name ?? x.company_name ?? x.code).slice(0, 300);
    if (jenis === 'status') {
      await c.query(`INSERT INTO master_project_statuses (zid, kode, nama, ket, aktif) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (zid) DO UPDATE SET kode=EXCLUDED.kode, nama=EXCLUDED.nama, ket=EXCLUDED.ket, aktif=EXCLUDED.aktif, diambil=now()`,
        [String(zid), kode, nama, S(d.ket), d.aktif !== false]);
    } else if (jenis === 'akun') {
      await c.query(`INSERT INTO master_accounts (zid, kode, nama, tipe, induk) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (zid) DO UPDATE SET kode=EXCLUDED.kode, nama=EXCLUDED.nama, tipe=EXCLUDED.tipe, induk=EXCLUDED.induk, diambil=now()`,
        [String(zid), kode, nama, S(d.tipe), !!d.induk]);
    } else if (jenis === 'gudang' || jenis === 'satuan') {
      await c.query(`INSERT INTO ${tbl} (zid, kode, nama) VALUES ($1,$2,$3) ON CONFLICT (zid) DO UPDATE SET kode=EXCLUDED.kode, nama=EXCLUDED.nama, diambil=now()`,
        [String(zid), kode, nama]);
    } else if (jenis === 'barang') {
      await c.query(`INSERT INTO master_products (zid, kode, nama, unit, unit_id, harga, stok, kategori, min_stok, persediaan, aktif) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (zid) DO UPDATE SET kode=EXCLUDED.kode, nama=EXCLUDED.nama, unit=EXCLUDED.unit, unit_id=EXCLUDED.unit_id, harga=EXCLUDED.harga, stok=EXCLUDED.stok, kategori=EXCLUDED.kategori, min_stok=EXCLUDED.min_stok, persediaan=EXCLUDED.persediaan, aktif=EXCLUDED.aktif, diambil=now()`,
        [String(zid), kode, nama, S(d.unit), d.unit_id ? S(d.unit_id) : null, d.harga == null ? null : N(d.harga), d.stok == null ? null : N(d.stok), S(d.kategori), N(d.minStok), d.persediaan !== false, d.aktif !== false]);
    } else if (jenis === 'pajak') {
      await c.query(`INSERT INTO master_taxes (zid, kode, nama, rate, beli, jual, aktif, akun) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (zid) DO UPDATE SET kode=EXCLUDED.kode, nama=EXCLUDED.nama, rate=EXCLUDED.rate, beli=EXCLUDED.beli, jual=EXCLUDED.jual, aktif=EXCLUDED.aktif, akun=EXCLUDED.akun, diambil=now()`,
        [String(zid), kode, nama, N(d.rate), d.beli !== false, d.jual !== false, d.aktif !== false, JSON.stringify(d.akun || {})]);
    } else if (jenis === 'kelompok') {
      await c.query(`INSERT INTO master_product_categories (zid, kode, nama, stok, beli, jual, aktif, akun) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (zid) DO UPDATE SET kode=EXCLUDED.kode, nama=EXCLUDED.nama, stok=EXCLUDED.stok, beli=EXCLUDED.beli, jual=EXCLUDED.jual, aktif=EXCLUDED.aktif, akun=EXCLUDED.akun, diambil=now()`,
        [String(zid), kode, nama, d.stok !== false, d.beli !== false, d.jual !== false, d.aktif !== false, JSON.stringify(d.akun || {})]);
    } else if (jenis === 'kontak') {
      await c.query(`INSERT INTO master_contacts (zid, kode, nama, is_vendor, is_customer, is_employee) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (zid) DO UPDATE SET kode=EXCLUDED.kode, nama=EXCLUDED.nama, is_vendor=EXCLUDED.is_vendor, is_customer=EXCLUDED.is_customer, is_employee=EXCLUDED.is_employee, diambil=now()`,
        [String(zid), kode, nama, typeof d.vendor === 'boolean' ? d.vendor : null, typeof d.pelanggan === 'boolean' ? d.pelanggan : null, typeof d.karyawan === 'boolean' ? d.karyawan : null]);
    }
}
// satu baris master (mis. kelompok/produk yang baru dibuat dari CMS) tanpa menghapus yang lain
async function replaceMasterSatu(c, jenis, x, mapped) {
  c = cx(c); const tbl = MASTER_TBL[jenis]; if (!tbl) throw new Error('Jenis master tidak dikenal: ' + jenis);
  await simpanMasterBaris(c, jenis, tbl, x.id, x, (mapped && mapped.data) || {});
}

async function replaceMaster(c, jenis, rows, mapFn) {
  c = cx(c); const tbl = MASTER_TBL[jenis]; if (!tbl) throw new Error('Jenis master tidak dikenal: ' + jenis);
  await c.query(`DELETE FROM ${tbl}`);
  let n = 0;
  for (const x of rows) {
    const zid = x.id ?? x.uuid ?? x.code; if (zid == null) continue;
    await simpanMasterBaris(c, jenis, tbl, zid, x, mapFn(x).data || {});
    n++;
  }
  return n;
}

async function cocokMaster(c, jenis, cands) {
  c = cx(c); const tbl = MASTER_TBL[jenis]; if (!tbl) return null;
  for (const v of cands.filter(x => x != null && String(x).trim())) {
    const r = (await c.query(`SELECT * FROM ${tbl} WHERE zid = $1 OR lower(kode) = lower($1) OR lower(nama) = lower($1) ORDER BY (zid = $1) DESC, (lower(kode) = lower($1)) DESC LIMIT 1`, [String(v).trim()])).rows[0];
    if (r) return mapMasterRow(jenis, r);
  }
  return null;
}

// ---- pemetaan tabel modul <-> objek dokumen CMS ----
const mapItemRow = i => ({
  type: i.type === 'Jasa' ? 'Jasa' : 'Barang',
  itemCode: i.item_code || '',
  material: i.material || '',
  accountCode: i.account_code || '',
  zahirAccountId: i.zahir_account_id || '',
  zahirProductId: i.zahir_product_id || '',
  requestQty: N(i.request_qty),
  unit: i.unit || '',
  unitPrice: N(i.unit_price),
  discount: N(i.discount),
  taxCode: i.tax_code || '', taxRate: N(i.tax_rate), zahirTaxId: i.zahir_tax_id || '',
});

function rowToDoc(modul, r) {
  const base = { id: String(r.id), kode: r.kode, dibuat: r.dibuat, diubah: r.diubah, oleh: r.oleh };
  switch (modul) {
    case 'tender': return { ...base, tenderNo: r.kode, projectName: r.project_name, customer: r.customer, manager: r.manager, contactPerson: r.contact_person, projectType: r.project_type, location: r.location, estimatedValue: N(r.estimated_value), estimatedCost: N(r.estimated_cost), deadline: DSTR(r.deadline), startDate: DSTR(r.start_date), endDate: DSTR(r.end_date), status: r.status, notes: r.notes, projectCode: r.project_code || '', zahirCustomerId: r.zahir_customer_id || '', zahirManagerId: r.zahir_manager_id || '' };
    case 'project': return { ...base, projectCode: r.kode, projectName: r.project_name, customer: r.customer, manager: r.manager, contactPerson: r.contact_person, projectType: r.project_type, location: r.location, startDate: DSTR(r.start_date), endDate: DSTR(r.end_date), estFinishDate: DSTR(r.est_finish_date), status: r.status, jobOrder: !!r.job_order, orderNumber: r.order_number, contractValue: N(r.contract_value), budget: N(r.budget), isActive: r.is_active !== false, tenderNo: r.tender_no || '', zahirId: r.zahir_id || '', zahirCustomerId: r.zahir_customer_id || '', zahirManagerId: r.zahir_manager_id || '', zahirStatusId: r.zahir_status_id || '', isParent: !!r.is_parent, parentCode: r.parent_code || '', ...(r.zahir_error ? { zahirError: r.zahir_error } : {}), ...(r.zahir_tried ? { zahirTried: r.zahir_tried } : {}), ...(r.zahir_sync ? { zahirSync: r.zahir_sync } : {}) };
    case 'rabdoc': return { ...base, projectCode: r.project_code, date: DSTR(r.date), description: r.description, parentRab: r.parent_rab || '' };
    case 'rab': return { ...base, rabDoc: r.rab_doc, projectCode: r.project_code, line: N(r.line), type: r.type || 'Barang', kelompok: r.kelompok || '', taxCode: r.tax_code || '', taxRate: N(r.tax_rate), zahirTaxId: r.zahir_tax_id || '', itemCode: r.item_code, material: r.material, accountCode: r.account_code, accountName: r.account_name, wbs: r.wbs, budgetQty: N(r.budget_qty), unit: r.unit, unitPrice: N(r.unit_price), actualQty: N(r.actual_qty), committedQty: N(r.committed_qty), reservedQty: N(r.reserved_qty), warningAt: N(r.warning_at || 80), zahirProductId: r.zahir_product_id || '', zahirAccountId: r.zahir_account_id || '' };
    case 'inventory': return { ...base, itemCode: r.item_code, material: r.material, kategori: r.kategori, warehouse: r.warehouse, stock: N(r.stock), unit: r.unit, minStock: N(r.min_stock), zahirProductId: r.zahir_product_id || '', zahirCode: r.zahir_code || '', zahirWarehouseId: r.zahir_warehouse_id || '', zahirNonaktif: !!r.zahir_nonaktif, ...(r.stok_zahir ? { stokZahir: r.stok_zahir } : {}) };
    case 'movement': return { ...base, type: r.type, projectCode: r.project_code, material: r.material, warehouse: r.warehouse, qty: N(r.qty), unit: r.unit, date: DSTR(r.date), reference: r.reference, notes: r.notes };
    case 'site': return { ...base, reportNo: r.kode, projectCode: r.project_code, date: DSTR(r.date), author: r.author, activity: r.activity, workerCount: N(r.worker_count), equipment: r.equipment, status: r.status };
    case 'cost': return { ...base, costNo: r.kode, projectCode: r.project_code, costCode: r.cost_code, accountCode: r.account_code, description: r.description, costType: r.cost_type, amount: N(r.amount), date: DSTR(r.date), status: r.status, source: r.source, ...(r.rab_line != null ? { rabLine: String(r.rab_line) } : {}), ...(r.zahir_ref ? { zahirRef: r.zahir_ref } : {}), ...(r.zahir_number ? { zahirNumber: r.zahir_number } : {}) };
    case 'progress': return { ...base, progressNo: r.kode, projectCode: r.project_code, workPackage: r.work_package, planPct: N(r.plan_pct), actualPct: N(r.actual_pct), date: DSTR(r.date), notes: r.notes, status: r.status };
    case 'approval': return { ...base, approvalNo: r.kode, docType: r.doc_type, referenceId: r.reference_id, projectCode: r.project_code, requester: r.requester, amount: N(r.amount), reason: r.reason, createdAt: DSTR(r.created_at), status: r.status, decidedAt: DSTR(r.decided_at), decidedBy: r.decided_by || '', decisionNote: r.decision_note || '', level: N(r.level) || 1, levels: N(r.levels) || 1, riwayat: Array.isArray(r.riwayat) ? r.riwayat : [] };
    case 'vo': return { ...base, voNo: r.kode, projectCode: r.project_code, date: DSTR(r.date), title: r.title, voType: r.vo_type, contractChange: N(r.contract_change), costChange: N(r.cost_change), reason: r.reason, status: r.status };
    case 'termin': return { ...base, terminNo: r.kode, projectCode: r.project_code, date: DSTR(r.date), jenis: r.jenis, progressPct: N(r.progress_pct), dpPct: N(r.dp_pct), retensiPct: N(r.retensi_pct), ppnPct: N(r.ppn_pct), bruto: N(r.bruto), potDp: N(r.pot_dp), retensi: N(r.retensi), dpp: N(r.dpp), ppn: N(r.ppn), tagihan: N(r.tagihan), notes: r.notes, status: r.status, zahirInvoiceId: r.zahir_invoice_id || '', zahirInvoiceNo: r.zahir_invoice_no || '' };
    case 'subkon': return { ...base, spkNo: r.kode, projectCode: r.project_code, vendor: r.vendor, zahirVendorId: r.zahir_vendor_id || '', material: r.material, rabId: r.rab_id != null ? String(r.rab_id) : '', contractValue: N(r.contract_value), retensiPct: N(r.retensi_pct), startDate: DSTR(r.start_date), endDate: DSTR(r.end_date), scope: r.scope, status: r.status };
    case 'opname': return { ...base, opnameNo: r.kode, spkNo: r.spk_kode, projectCode: r.project_code, date: DSTR(r.date), progressPct: N(r.progress_pct), nilai: N(r.nilai), retensi: N(r.retensi), bayar: N(r.bayar), notes: r.notes, status: r.status, costKode: r.cost_kode || '' };
    case 'kasbon': return { ...base, kasbonNo: r.kode, projectCode: r.project_code, date: DSTR(r.date), requester: r.requester, category: r.category, description: r.description, amount: N(r.amount), settledAmount: N(r.settled_amount), returnAmount: N(r.return_amount), settlementDate: DSTR(r.settlement_date), settlementNotes: r.settlement_notes || '', accountCode: r.account_code || '', status: r.status, costKode: r.cost_kode || '' };
    case 'bast': return { ...base, bastNo: r.kode, projectCode: r.project_code, jenis: r.jenis, spkNo: r.spk_no || '', date: DSTR(r.date), retentionDays: N(r.retention_days), maintenanceStart: DSTR(r.maintenance_start), maintenanceEnd: DSTR(r.maintenance_end), retentionAmount: N(r.retention_amount), checklist: r.checklist || '', picOwner: r.pic_owner || '', picContractor: r.pic_contractor || '', status: r.status, notes: r.notes || '' };
    case 'jadwal': return { ...base, jadwalNo: r.kode, projectCode: r.project_code, workPackage: r.work_package, startDate: DSTR(r.start_date), endDate: DSTR(r.end_date), weightPct: N(r.weight_pct), planPct: N(r.plan_pct), actualPct: N(r.actual_pct), pic: r.pic || '', status: r.status, notes: r.notes || '' };
    case 'absensi': return { ...base, absensiNo: r.kode, projectCode: r.project_code, date: DSTR(r.date), workerName: r.worker_name, role: r.role, mandor: r.mandor || '', hok: N(r.hok), overtimeHours: N(r.overtime_hours), dailyRate: N(r.daily_rate), overtimeRate: N(r.overtime_rate), kasbonDeduction: N(r.kasbon_deduction), grossWage: N(r.gross_wage), netWage: N(r.net_wage), status: r.status, costKode: r.cost_kode || '', notes: r.notes || '' };
    case 'alat': return { ...base, alatNo: r.kode, projectCode: r.project_code, equipmentName: r.equipment_name, unitCode: r.unit_code || '', ownership: r.ownership, vendor: r.vendor || '', startDate: DSTR(r.start_date), endDate: DSTR(r.end_date), rateUnit: r.rate_unit, rate: N(r.rate), usageQty: N(r.usage_qty), totalCost: N(r.total_cost), operatorName: r.operator_name || '', status: r.status, costKode: r.cost_kode || '', notes: r.notes || '' };
    case 'hse': return { ...base, hseNo: r.kode, projectCode: r.project_code, date: DSTR(r.date), jenis: r.jenis, location: r.location || '', inspector: r.inspector || '', participants: N(r.participants), apdCompliant: r.apd_compliant, riskLevel: r.risk_level, findings: r.findings || '', correctiveAction: r.corrective_action || '', status: r.status };
    default: return base;
  }
}

async function attachProcurement(c, prs) {
  c = cx(c); if (!prs.length) return [];
  const ids = prs.map(r => r.id);
  const prItemsRes = await c.query(`SELECT * FROM purchase_request_items WHERE pr_id = ANY($1) ORDER BY pr_id, line_no, id`, [ids]);
  const posRes = await c.query(`SELECT * FROM purchase_orders WHERE pr_id = ANY($1)`, [ids]);
  const poIds = posRes.rows.map(p => p.id);
  const poItemsRes = poIds.length ? await c.query(`SELECT * FROM purchase_order_items WHERE po_id = ANY($1) ORDER BY po_id, line_no, id`, [poIds]) : { rows: [] };

  const prMap = new Map();
  for (const it of prItemsRes.rows) { const a = prMap.get(it.pr_id) || []; a.push(mapItemRow(it)); prMap.set(it.pr_id, a); }
  const poByPr = new Map(posRes.rows.map(p => [p.pr_id, p]));
  const poItemMap = new Map();
  for (const it of poItemsRes.rows) { const a = poItemMap.get(it.po_id) || []; a.push(mapItemRow(it)); poItemMap.set(it.po_id, a); }

  return prs.map(r => {
    const prItems = prMap.get(r.id) || [];
    const po = poByPr.get(r.id);
    const base = {
      id: String(r.id), kode: r.kode, docNo: r.kode, dibuat: r.dibuat, diubah: r.diubah, oleh: r.oleh,
      projectCode: r.project_code, rabDoc: r.rab_doc || '',
      vendor: po ? po.vendor : r.vendor, warehouse: po ? po.warehouse : r.warehouse,
      requestDate: DSTR(r.request_date), neededDate: DSTR(r.needed_date),
      requester: po ? po.requester : r.requester, requestedBy: r.requested_by || '',
      notes: r.notes || '', overReason: po ? (po.over_reason || r.over_reason || '') : (r.over_reason || ''),
      prVendor: r.vendor, prWarehouse: r.warehouse, prRequester: r.requester, prOverReason: r.over_reason || '',
      status: r.status,
      zahirVendorId: po ? (po.zahir_vendor_id || '') : (r.zahir_vendor_id || ''),
      zahirWarehouseId: po ? (po.zahir_warehouse_id || '') : (r.zahir_warehouse_id || ''),
      zahirRequesterId: po ? (po.zahir_requester_id || '') : (r.zahir_requester_id || ''),
      items: po ? (poItemMap.get(po.id) || prItems) : prItems,
    };
    if (po) {
      base.prItems = prItems;
      base.poNumber = po.po_number;
      base.poDate = DSTR(po.po_date);
      base.poNotes = po.po_notes || '';
      base.poOverReason = po.over_reason || '';
      base.poBy = po.po_by || '';
      base.poCostKode = po.po_cost_kode || '';
      base.zahirPoNumber = po.zahir_po_number || '';
      base.zahirPoId = po.zahir_po_id || '';
      base.zahirPoEp = po.zahir_po_ep || '';
    }
    return base;
  });
}

async function fetchModul(c, modul, { projectCode = '', rabDoc = '', status = '', orderBy = 'dibuat DESC, id DESC' } = {}) {
  c = cx(c); const tbl = MODUL_TBL[modul]; if (!tbl) throw new Error('Modul tidak dikenal: ' + modul);
  const conds = [], params = [];
  const add = (col, val) => { params.push(val); conds.push(`${col} = $${params.length}`); };
  if (projectCode) add(modul === 'project' ? 'kode' : 'project_code', projectCode);
  if (rabDoc) add('rab_doc', rabDoc);
  if (status) add('status', status);
  const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
  const rows = (await c.query(`SELECT * FROM ${tbl}${where} ORDER BY ${orderBy}`, params)).rows;
  if (modul === 'procurement') return attachProcurement(c, rows);
  return rows.map(r => rowToDoc(modul, r));
}

function toLegacyRow(modul, doc) {
  return { id: Number(doc.id), kode: doc.kode, data: doc, dibuat: doc.dibuat, diubah: doc.diubah, oleh: doc.oleh };
}

async function findById(c, modul, id, lock = false) {
  c = cx(c); const tbl = MODUL_TBL[modul]; if (!tbl) return null;
  const r = (await c.query(`SELECT * FROM ${tbl} WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [Number(id) || 0])).rows[0];
  if (!r) return null;
  const doc = modul === 'procurement' ? (await attachProcurement(c, [r]))[0] : rowToDoc(modul, r);
  return toLegacyRow(modul, doc);
}

async function findByKode(c, modul, kode, lock = false) {
  c = cx(c); const tbl = MODUL_TBL[modul]; if (!tbl) return null;
  const r = (await c.query(`SELECT * FROM ${tbl} WHERE kode = $1${lock ? ' FOR UPDATE' : ''}`, [kode])).rows[0];
  if (!r) return null;
  const doc = modul === 'procurement' ? (await attachProcurement(c, [r]))[0] : rowToDoc(modul, r);
  return toLegacyRow(modul, doc);
}

async function insertItems(c, tbl, fkCol, parentId, items) {
  for (let i = 0; i < (items || []).length; i++) {
    const it = items[i];
    await c.query(
      `INSERT INTO ${tbl} (${fkCol}, line_no, type, item_code, material, account_code, zahir_account_id, zahir_product_id, request_qty, unit, unit_price, discount, tax_code, tax_rate, zahir_tax_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [parentId, i + 1, it.type === 'Jasa' ? 'Jasa' : 'Barang', S(it.itemCode), S(it.material), S(it.accountCode), S(it.zahirAccountId), S(it.zahirProductId), N(it.requestQty), S(it.unit), N(it.unitPrice), N(it.discount), S(it.taxCode), N(it.taxRate), S(it.zahirTaxId)]
    );
  }
}

function valsFor(modul, d) {
  switch (modul) {
    case 'tender': return ['tenderNo', ['project_name', S(d.projectName)], ['customer', S(d.customer)], ['manager', S(d.manager)], ['contact_person', S(d.contactPerson)], ['project_type', S(d.projectType)], ['location', S(d.location)], ['estimated_value', N(d.estimatedValue)], ['estimated_cost', N(d.estimatedCost)], ['deadline', D(d.deadline)], ['start_date', D(d.startDate)], ['end_date', D(d.endDate)], ['status', S(d.status || 'Draft')], ['notes', S(d.notes)], ['project_code', S(d.projectCode)], ['zahir_customer_id', S(d.zahirCustomerId)], ['zahir_manager_id', S(d.zahirManagerId)]];
    case 'project': return ['projectCode', ['project_name', S(d.projectName)], ['customer', S(d.customer)], ['manager', S(d.manager)], ['contact_person', S(d.contactPerson)], ['project_type', S(d.projectType)], ['location', S(d.location)], ['start_date', D(d.startDate)], ['end_date', D(d.endDate)], ['est_finish_date', D(d.estFinishDate)], ['status', S(d.status || 'Not Started')], ['job_order', !!d.jobOrder], ['order_number', S(d.orderNumber)], ['contract_value', N(d.contractValue)], ['budget', N(d.budget)], ['is_active', d.isActive !== false], ['tender_no', S(d.tenderNo)], ['zahir_id', S(d.zahirId)], ['zahir_customer_id', S(d.zahirCustomerId)], ['zahir_manager_id', S(d.zahirManagerId)], ['zahir_status_id', S(d.zahirStatusId)], ['is_parent', !!d.isParent], ['parent_code', S(d.parentCode)], ['zahir_error', S(d.zahirError)], ['zahir_tried', TS(d.zahirTried)], ['zahir_sync', TS(d.zahirSync)]];
    case 'rabdoc': return [null, ['project_code', S(d.projectCode)], ['date', D(d.date)], ['description', S(d.description)], ['parent_rab', S(d.parentRab)]];
    case 'rab': return [null, ['rab_doc', S(d.rabDoc)], ['project_code', S(d.projectCode)], ['line', Math.trunc(N(d.line))], ['type', d.type === 'Jasa' ? 'Jasa' : 'Barang'], ['kelompok', S(d.kelompok)], ['tax_code', S(d.taxCode)], ['tax_rate', N(d.taxRate)], ['zahir_tax_id', S(d.zahirTaxId)], ['item_code', S(d.itemCode)], ['material', S(d.material)], ['account_code', S(d.accountCode)], ['account_name', S(d.accountName)], ['wbs', S(d.wbs)], ['budget_qty', N(d.budgetQty)], ['unit', S(d.unit)], ['unit_price', N(d.unitPrice)], ['actual_qty', N(d.actualQty)], ['committed_qty', N(d.committedQty)], ['reserved_qty', N(d.reservedQty)], ['warning_at', N(d.warningAt || 80)], ['zahir_product_id', S(d.zahirProductId)], ['zahir_account_id', S(d.zahirAccountId)]];
    case 'procurement': return ['docNo', ['project_code', S(d.projectCode)], ['rab_doc', S(d.rabDoc)], ['vendor', S(d.vendor)], ['warehouse', S(d.warehouse)], ['request_date', D(d.requestDate)], ['needed_date', D(d.neededDate)], ['requester', S(d.requester)], ['requested_by', S(d.requestedBy)], ['notes', S(d.notes)], ['over_reason', S(d.overReason)], ['status', S(d.status || 'Menunggu Approval')], ['zahir_vendor_id', S(d.zahirVendorId)], ['zahir_warehouse_id', S(d.zahirWarehouseId)], ['zahir_requester_id', S(d.zahirRequesterId)]];
    case 'inventory': return [null, ['item_code', S(d.itemCode)], ['material', S(d.material)], ['kategori', S(d.kategori)], ['warehouse', S(d.warehouse)], ['stock', N(d.stock)], ['unit', S(d.unit)], ['min_stock', N(d.minStock)], ['zahir_product_id', S(d.zahirProductId)], ['zahir_code', S(d.zahirCode)], ['zahir_warehouse_id', S(d.zahirWarehouseId)], ['zahir_nonaktif', !!d.zahirNonaktif], ['stok_zahir', TS(d.stokZahir)]];
    case 'movement': return [null, ['type', S(d.type || 'Penerimaan')], ['project_code', S(d.projectCode)], ['material', S(d.material)], ['warehouse', S(d.warehouse)], ['qty', N(d.qty)], ['unit', S(d.unit)], ['date', D(d.date)], ['reference', S(d.reference)], ['notes', S(d.notes)]];
    case 'site': return ['reportNo', ['project_code', S(d.projectCode)], ['date', D(d.date)], ['author', S(d.author)], ['activity', S(d.activity)], ['worker_count', N(d.workerCount)], ['equipment', S(d.equipment)], ['status', S(d.status || 'Draft')]];
    case 'cost': return ['costNo', ['project_code', S(d.projectCode)], ['cost_code', S(d.costCode)], ['account_code', S(d.accountCode)], ['description', S(d.description)], ['cost_type', S(d.costType || 'Actual')], ['amount', N(d.amount)], ['date', D(d.date)], ['status', S(d.status || 'Posted')], ['source', S(d.source || 'CMS')], ['rab_line', d.rabLine ? Number(d.rabLine) || null : null], ['zahir_ref', S(d.zahirRef)], ['zahir_number', S(d.zahirNumber)]];
    case 'progress': return ['progressNo', ['project_code', S(d.projectCode)], ['work_package', S(d.workPackage)], ['plan_pct', N(d.planPct)], ['actual_pct', N(d.actualPct)], ['date', D(d.date)], ['notes', S(d.notes)], ['status', S(d.status || 'Draft')]];
    case 'approval': return ['approvalNo', ['doc_type', S(d.docType)], ['reference_id', S(d.referenceId)], ['project_code', S(d.projectCode)], ['requester', S(d.requester)], ['amount', N(d.amount)], ['reason', S(d.reason)], ['created_at', D(d.createdAt)], ['status', S(d.status || 'Menunggu')], ['decided_at', D(d.decidedAt)], ['decided_by', S(d.decidedBy)], ['decision_note', S(d.decisionNote)], ['level', Math.max(1, Math.trunc(N(d.level)) || 1)], ['levels', Math.max(1, Math.trunc(N(d.levels)) || 1)], ['riwayat', JSON.stringify(Array.isArray(d.riwayat) ? d.riwayat : [])]];
    case 'vo': return ['voNo', ['project_code', S(d.projectCode)], ['date', D(d.date)], ['title', S(d.title)], ['vo_type', S(d.voType || 'Pekerjaan tambah')], ['contract_change', N(d.contractChange)], ['cost_change', N(d.costChange)], ['reason', S(d.reason)], ['status', S(d.status || 'Menunggu Approval')]];
    case 'termin': return ['terminNo', ['project_code', S(d.projectCode)], ['date', D(d.date)], ['jenis', S(d.jenis || 'Progress')], ['progress_pct', N(d.progressPct)], ['dp_pct', N(d.dpPct)], ['retensi_pct', N(d.retensiPct)], ['ppn_pct', N(d.ppnPct)], ['bruto', N(d.bruto)], ['pot_dp', N(d.potDp)], ['retensi', N(d.retensi)], ['dpp', N(d.dpp)], ['ppn', N(d.ppn)], ['tagihan', N(d.tagihan)], ['notes', S(d.notes)], ['status', S(d.status || 'Menunggu Approval')], ['zahir_invoice_id', S(d.zahirInvoiceId)], ['zahir_invoice_no', S(d.zahirInvoiceNo)]];
    case 'subkon': return ['spkNo', ['project_code', S(d.projectCode)], ['vendor', S(d.vendor)], ['zahir_vendor_id', S(d.zahirVendorId)], ['material', S(d.material)], ['rab_id', d.rabId ? Number(d.rabId) || null : null], ['contract_value', N(d.contractValue)], ['retensi_pct', N(d.retensiPct)], ['start_date', D(d.startDate)], ['end_date', D(d.endDate)], ['scope', S(d.scope)], ['status', S(d.status || 'Menunggu Approval')]];
    case 'opname': return ['opnameNo', ['spk_kode', S(d.spkNo)], ['project_code', S(d.projectCode)], ['date', D(d.date)], ['progress_pct', N(d.progressPct)], ['nilai', N(d.nilai)], ['retensi', N(d.retensi)], ['bayar', N(d.bayar)], ['notes', S(d.notes)], ['status', S(d.status || 'Menunggu Approval')], ['cost_kode', S(d.costKode)]];
    case 'kasbon': return ['kasbonNo', ['project_code', S(d.projectCode)], ['date', D(d.date)], ['requester', S(d.requester)], ['category', S(d.category || 'Operasional Lapangan')], ['description', S(d.description)], ['amount', N(d.amount)], ['settled_amount', N(d.settledAmount)], ['return_amount', N(d.returnAmount)], ['settlement_date', D(d.settlementDate)], ['settlement_notes', S(d.settlementNotes)], ['account_code', S(d.accountCode)], ['status', S(d.status || 'Menunggu Approval')], ['cost_kode', S(d.costKode)]];
    case 'bast': return ['bastNo', ['project_code', S(d.projectCode)], ['jenis', S(d.jenis || 'BAST 1 (PHO)')], ['spk_no', S(d.spkNo)], ['date', D(d.date)], ['retention_days', Math.max(0, Math.trunc(N(d.retentionDays)))], ['maintenance_start', D(d.maintenanceStart)], ['maintenance_end', D(d.maintenanceEnd)], ['retention_amount', N(d.retentionAmount)], ['checklist', S(d.checklist)], ['pic_owner', S(d.picOwner)], ['pic_contractor', S(d.picContractor)], ['status', S(d.status || 'BAST 1 (PHO)')], ['notes', S(d.notes)]];
    case 'jadwal': return ['jadwalNo', ['project_code', S(d.projectCode)], ['work_package', S(d.workPackage)], ['start_date', D(d.startDate)], ['end_date', D(d.endDate)], ['weight_pct', N(d.weightPct)], ['plan_pct', N(d.planPct)], ['actual_pct', N(d.actualPct)], ['pic', S(d.pic)], ['status', S(d.status || 'Belum Mulai')], ['notes', S(d.notes)]];
    case 'absensi': return ['absensiNo', ['project_code', S(d.projectCode)], ['date', D(d.date)], ['worker_name', S(d.workerName)], ['role', S(d.role || 'Tukang Batu')], ['mandor', S(d.mandor)], ['hok', N(d.hok)], ['overtime_hours', N(d.overtimeHours)], ['daily_rate', N(d.dailyRate)], ['overtime_rate', N(d.overtimeRate)], ['kasbon_deduction', N(d.kasbonDeduction)], ['gross_wage', N(d.grossWage)], ['net_wage', N(d.netWage)], ['status', S(d.status || 'Draft')], ['cost_kode', S(d.costKode)], ['notes', S(d.notes)]];
    case 'alat': return ['alatNo', ['project_code', S(d.projectCode)], ['equipment_name', S(d.equipmentName)], ['unit_code', S(d.unitCode)], ['ownership', S(d.ownership || 'Sewa')], ['vendor', S(d.vendor)], ['start_date', D(d.startDate)], ['end_date', D(d.endDate)], ['rate_unit', S(d.rateUnit || 'Hari')], ['rate', N(d.rate)], ['usage_qty', N(d.usageQty)], ['total_cost', N(d.totalCost)], ['operator_name', S(d.operatorName)], ['status', S(d.status || 'Aktif Dipakai')], ['cost_kode', S(d.costKode)], ['notes', S(d.notes)]];
    case 'hse': return ['hseNo', ['project_code', S(d.projectCode)], ['date', D(d.date)], ['jenis', S(d.jenis || 'Toolbox Meeting')], ['location', S(d.location)], ['inspector', S(d.inspector)], ['participants', Math.max(0, Math.trunc(N(d.participants)))], ['apd_compliant', S(d.apdCompliant || 'Patuh')], ['risk_level', S(d.riskLevel || 'Rendah')], ['findings', S(d.findings)], ['corrective_action', S(d.correctiveAction)], ['status', S(d.status || 'Open')]];
    default: throw new Error('Modul tidak dikenal: ' + modul);
  }
}

async function insertModul(c, modul, kode, data, oleh) {
  c = cx(c); const tbl = MODUL_TBL[modul];
  const [, ...pairs] = valsFor(modul, data);
  const cols = ['kode', 'oleh', ...pairs.map(p => p[0])];
  const vals = [kode, oleh || '', ...pairs.map(p => p[1])];
  const ph = cols.map((_, i) => `$${i + 1}`).join(',');
  const r = (await c.query(`INSERT INTO ${tbl} (${cols.join(',')}) VALUES (${ph}) RETURNING *`, vals)).rows[0];
  if (modul === 'procurement') {
    await insertItems(c, 'purchase_request_items', 'pr_id', r.id, data.items);
    return (await attachProcurement(c, [r]))[0];
  }
  return rowToDoc(modul, r);
}

async function updateModul(c, modul, id, data, newKode = '') {
  c = cx(c); const tbl = MODUL_TBL[modul];
  const [, ...pairs] = valsFor(modul, data);
  const allPairs = newKode ? [['kode', S(newKode)], ...pairs] : pairs;
  const sets = allPairs.map(([col], i) => `${col} = $${i + 2}`).join(', ');
  const vals = [Number(id), ...allPairs.map(p => p[1])];
  const r = (await c.query(`UPDATE ${tbl} SET ${sets}, diubah = now() WHERE id = $1 RETURNING *`, vals)).rows[0];
  if (modul === 'procurement') {
    if (Array.isArray(data.items) && !data._keepPrItems) {
      await c.query(`DELETE FROM purchase_request_items WHERE pr_id = $1`, [Number(id)]);
      await insertItems(c, 'purchase_request_items', 'pr_id', Number(id), data.items);
    }
    return (await attachProcurement(c, [r]))[0];
  }
  return rowToDoc(modul, r);
}

async function deleteModul(c, modul, id) {
  c = cx(c); const tbl = MODUL_TBL[modul];
  await c.query(`DELETE FROM ${tbl} WHERE id = $1`, [Number(id)]);
}

async function upsertPO(c, prId, d, items, isNew) {
  c = cx(c);
  const vals = [
    Number(prId), S(d.poNumber), D(d.poDate), S(d.projectCode), S(d.rabDoc),
    S(d.vendor), S(d.warehouse), S(d.requester), S(d.poNotes), S(d.overReason), S(d.poBy), S(d.poCostKode),
    S(d.zahirVendorId), S(d.zahirWarehouseId), S(d.zahirRequesterId),
    S(d.zahirPoNumber), S(d.zahirPoId), S(d.zahirPoEp),
  ];
  let poId;
  if (isNew) {
    poId = (await c.query(`INSERT INTO purchase_orders (pr_id,po_number,po_date,project_code,rab_doc,vendor,warehouse,requester,po_notes,over_reason,po_by,po_cost_kode,zahir_vendor_id,zahir_warehouse_id,zahir_requester_id,zahir_po_number,zahir_po_id,zahir_po_ep) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`, vals)).rows[0].id;
    await c.query(`UPDATE purchase_requests SET status = 'PO Issued', diubah = now() WHERE id = $1`, [Number(prId)]);
  } else {
    poId = (await c.query(`UPDATE purchase_orders SET po_number=$2,po_date=$3,project_code=$4,rab_doc=$5,vendor=$6,warehouse=$7,requester=$8,po_notes=$9,over_reason=$10,po_by=$11,po_cost_kode=$12,zahir_vendor_id=$13,zahir_warehouse_id=$14,zahir_requester_id=$15,zahir_po_number=$16,zahir_po_id=$17,zahir_po_ep=$18,diubah=now() WHERE pr_id=$1 RETURNING id`, vals)).rows[0].id;
    await c.query(`DELETE FROM purchase_order_items WHERE po_id = $1`, [poId]);
  }
  await insertItems(c, 'purchase_order_items', 'po_id', poId, items);
}

async function listPurchaseReceipts(c, { projectCode = '' } = {}) {
  c = cx(c);
  const rows = (await c.query(
    `SELECT * FROM zahir_purchase_receipts${projectCode ? ' WHERE project_code = $1' : ''} ORDER BY receipt_date DESC NULLS LAST, id DESC`,
    projectCode ? [projectCode] : []
  )).rows;
  return rows.map(r => ({
    id: String(r.id), kode: r.kode, receiptNumber: r.receipt_number, receiptDate: DSTR(r.receipt_date),
    projectCode: r.project_code, vendor: r.vendor, warehouse: r.warehouse,
    itemCode: r.item_code, material: r.material, qty: N(r.qty), unit: r.unit,
    unitPrice: N(r.unit_price), amount: N(r.amount),
    zahirProductId: r.zahir_product_id || '', zahirId: r.zahir_id || '', status: r.status || 'Posted', sumber: r.sumber || 'receipt', poNumber: r.po_number || '',
  }));
}

async function upsertPurchaseReceipts(c, rows) {
  c = cx(c);
  let baru = 0, ubah = 0;
  for (const r of rows) {
    const res = await c.query(
      `INSERT INTO zahir_purchase_receipts (kode, receipt_number, receipt_date, project_code, vendor, warehouse, item_code, material, qty, unit, unit_price, amount, zahir_product_id, zahir_id, status, sumber, po_number)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       ON CONFLICT (kode) DO UPDATE SET receipt_number=EXCLUDED.receipt_number, receipt_date=EXCLUDED.receipt_date, project_code=EXCLUDED.project_code, vendor=EXCLUDED.vendor, warehouse=EXCLUDED.warehouse, item_code=EXCLUDED.item_code, material=EXCLUDED.material, qty=EXCLUDED.qty, unit=EXCLUDED.unit, unit_price=EXCLUDED.unit_price, amount=EXCLUDED.amount, zahir_product_id=EXCLUDED.zahir_product_id, zahir_id=EXCLUDED.zahir_id, status=EXCLUDED.status, sumber=EXCLUDED.sumber, po_number=EXCLUDED.po_number, diambil=now()
       RETURNING (xmax = 0) AS inserted`,
      [S(r.kode), S(r.receiptNumber), D(r.receiptDate), S(r.projectCode), S(r.vendor), S(r.warehouse), S(r.itemCode), S(r.material), N(r.qty), S(r.unit), N(r.unitPrice), N(r.amount), S(r.zahirProductId), S(r.zahirId), S(r.status || 'Posted'), ['invoice', 'kaskeluar'].includes(r.sumber) ? r.sumber : 'receipt', S(r.poNumber)]
    );
    if (res.rows[0]?.inserted) baru++; else ubah++;
  }
  return { baru, ubah };
}

async function removePO(c, prId) {
  c = cx(c);
  await c.query(`DELETE FROM purchase_orders WHERE pr_id = $1`, [Number(prId)]);
  await c.query(`UPDATE purchase_requests SET status = 'Approved', diubah = now() WHERE id = $1`, [Number(prId)]);
}

module.exports = { replaceMasterSatu,
  MASTER_TBL, MODUL_TBL, mapMasterRow, listMaster, masterCounts, clearAllMasters, replaceMaster, cocokMaster,
  rowToDoc, fetchModul, findById, findByKode, insertModul, updateModul, deleteModul, upsertPO, removePO, toLegacyRow,
  listPurchaseReceipts, upsertPurchaseReceipts,
};
