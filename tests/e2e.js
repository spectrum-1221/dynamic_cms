// Uji antarmuka Dynamic CMS: daftar akun → buat data → masuk Zahir & hubungkan → impor proyek → RAB → PR → approval → PO ke Zahir
// → overbudget → stok → tarik biaya → laporan. Prasyarat: PostgreSQL uji, node tests/mock-zahir.js (MOCK_PORT), server (APP_PORT). SHOT=folder tangkapan layar.
'use strict';
const assert = require('assert'); const path = require('path');
const { chromium } = require('playwright');
const APP = `http://127.0.0.1:${process.env.APP_PORT || 3622}`, Z = `http://127.0.0.1:${process.env.MOCK_PORT || 3398}`;
const SHOT = process.env.SHOT; const shot = async (p, n, full) => { if (SHOT) await p.screenshot({ path: path.join(SHOT, n + '.png'), fullPage: !!full }); };
const U = 'pm' + Date.now().toString(36);
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); global.PG = p;
  const errs = global.ERRS = []; p.on('pageerror', e => errs.push(e.stack || e.message)); p.on('console', m => { if (m.type() === 'error' && !/401|409|Failed to load resource/.test(m.text())) errs.push(m.text()); });
  const toast = async re => { await p.waitForFunction(r => new RegExp(r).test(document.querySelector('#toast').textContent), re.source, { timeout: 20000 }); };
  const isi = async (name, v) => { await p.fill(`#dlgBody [name=${name}]`, String(v)); await p.dispatchEvent(`#dlgBody [name=${name}]`, 'change'); };
  const pilihSemen = () => p.evaluate(() => { const s = document.querySelector('#gRab'); s.value = [...s.options].find(o => /Semen/.test(o.text)).value; });
  const pilih = async (name, v) => { await p.selectOption(`#dlgBody [name=${name}]`, v); };
  await p.goto(APP + '/'); await p.waitForSelector('#login:not(.hide)');
  await shot(p, '01-masuk');
  await p.click('[data-swap]'); await p.fill('#aNama', 'Budi Santoso'); await p.fill('#aUser', U); await p.fill('#aPw', 'rahasia123'); await p.fill('#aPw2', 'rahasia123'); await p.click('#btnAuth');
  await p.waitForSelector('#pilih:not(.hide)'); await p.waitForSelector('#nbNama'); await p.fill('#nbNama', 'PT Mega Konstruksi'); await shot(p, '02-data-baru');
  await p.click('#nbOk'); await p.waitForSelector('#app:not(.hide)'); await p.waitForSelector('.kpis .kpi');
  // Integrasi Zahir
  await p.goto(APP + '/#/integrasi'); await p.click('[data-aksi=masukZahir]'); await p.fill('#zSrv', Z); await p.fill('#zEm', 'pm@mega.co.id'); await p.fill('#zPw', 'x'); await p.click('#zOk');
  await p.waitForSelector('tr[data-co]'); await shot(p, '03-pilih-perusahaan');
  await p.dblclick('tr[data-co]'); await toast(/Sinkron selesai/); await p.waitForSelector('.sync .s');
  assert.match(await p.textContent('.zcard h3'), /Mega Konstruksi/); await shot(p, '04-integrasi', true);
  // Proyek: form seperti Zahir → dikirim ke Zahir (kode sudah ada di Zahir → PUT; kode baru → POST)
  const proyek = async (kode, nama, pel) => {
    await p.goto(APP + '/#/project'); await p.click('[data-aksi=tambah]'); await p.waitForSelector('#pjNama');
    await p.fill('#pjKode', kode); await p.fill('#pjNama', nama); await p.fill('#pjPel', pel); await p.fill('#pjMgr', 'Ari Sentani'); await p.selectOption('#pjSt', 'In Progress');
    await p.fill('#pjOrder', 'SPK-' + kode); await p.fill('#pjRev', '2500000000'); await p.fill('#pjCost', '1800000000'); await p.check('#pjJob');
  };
  await proyek('PRJ-2026-01', 'Gedung Kantor Cikarang', '');
  await p.click('[data-pilih=pjPel]'); await p.waitForSelector('#kList .kc'); assert.strictEqual(await p.locator('#kList .kc').count(), 2);   // tab Pelanggan: hanya pelanggan
  await p.setViewportSize({ width: 1366, height: 680 }); await p.click('#kSync'); await toast(/kontak diambil/);
  assert.ok(await p.evaluate(() => document.querySelector('#toast').matches(':popover-open')), 'notifikasi tidak di top layer');
  assert.ok(await p.evaluate(() => { const r = document.querySelector('.kfoot').getBoundingClientRect(); return r.bottom <= innerHeight; }), 'kaki dialog terpotong');
  await shot(p, '05p-pilih-kontak'); await p.setViewportSize({ width: 1440, height: 900 }); await p.fill('#kQ', 'mitra'); await p.waitForFunction(() => document.querySelectorAll('#kList .kc').length === 1); await shot(p, '05q-cari-kontak'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.querySelector('#pjPel').value === 'PT Mitra Usaha');
  await p.fill('#pjMgr', ''); await p.click('[data-pilih=pjMgr]'); await p.waitForSelector('#kList .kc'); assert.strictEqual(await p.locator('#kList .kc').count(), 1); assert.strictEqual(await p.locator('#kSeg').count(), 0); await shot(p, '05r-pilih-karyawan'); await p.click('#kList .kc:has-text("Ari Sentani")'); await p.waitForFunction(() => document.querySelector('#pjMgr').value === 'Ari Sentani');
  const tampil = sel => p.$eval(sel, el => Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get.call(el));
  assert.strictEqual(await tampil('#pjRev'), '2.500.000.000'); assert.strictEqual(await p.$eval('#pjRev', el => el.value), '2500000000');
  await p.fill('#pjCost', ''); await p.type('#pjCost', '1800000000,5'); assert.strictEqual(await tampil('#pjCost'), '1.800.000.000,5'); assert.strictEqual(await p.$eval('#pjCost', el => el.value), '1800000000.5');
  await p.fill('#pjCost', '1800000000');
  await p.click('#pjSt + .dd-btn'); await p.waitForSelector('#dd .dd-o'); assert.strictEqual(await p.locator('#dd .dd-o').count(), 4); await p.waitForTimeout(250); await shot(p, '05d-dropdown-status');
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('Escape'); assert.strictEqual(await p.$eval('#pjSt', el => el.value), 'In Progress');
  await shot(p, '05a-form-proyek', true); await p.click('#pjSimpan'); await toast(/diperbarui di Zahir/);
  await proyek('PRJ-2026-03', 'Gudang Logistik Karawang', 'PT Industri Jaya'); await p.click('#pjSimpan'); await toast(/dibuat di Zahir/);
  await p.waitForFunction(() => document.querySelectorAll('[data-tabel] tbody tr').length === 2); assert.strictEqual(await p.locator('[data-tabel] .pill:has-text("Terkirim")').count(), 2);
  { const lg = await (await fetch(Z + '/__log')).json(); const put = lg.PROJ_LOG.find(x => x[0] === 'PUT'), post = lg.PROJ_LOG.find(x => x[0] === 'POST');
    assert.strictEqual(put[2], 'zp1'); assert.strictEqual(put[1].customer.id, 'k3'); assert.strictEqual(put[1].manager.id, 'k5'); assert.deepStrictEqual(put[1].status, { id: '6b76950a', name: 'In Progress' });
    const of = Object.fromEntries(put[1].other_fields.map(f => [f.key, f.value])); assert.deepStrictEqual(of, { job_order: 'true', order_number: 'SPK-PRJ-2026-01', cost_estimation: '1800000000', budget_revenue: '2500000000' }); assert.strictEqual(post[1].code, 'PRJ-2026-03'); }
  // ubah proyek: alasan diminta setelah klik Simpan dan ikut dikirim ke Zahir
  { const pid = await p.evaluate(async () => (await (await fetch('/api/m/project')).json()).find(x => x.projectCode === 'PRJ-2026-01').id);
    await p.goto(APP + '/#/project/' + pid); await p.waitForSelector('#pjOrder'); await p.fill('#pjOrder', 'SPK-REV-01'); await p.click('#pjSimpan');
    await p.waitForSelector('#maAlasan'); await p.click('#maOk'); await p.waitForSelector('#maAlasan'); await p.fill('#maAlasan', 'Revisi nomor SPK dari klien'); await shot(p, '05g-alasan-proyek'); await p.click('#maOk'); await toast(/diperbarui di Zahir/);
    const lg = await (await fetch(Z + '/__log')).json(); const put = lg.PROJ_LOG.filter(x => x[0] === 'PUT').pop(); assert.strictEqual(put[1].reason, 'Revisi nomor SPK dari klien'); const of2 = put[1].other_fields; assert.strictEqual(of2.find(f => f.key === 'order_number').value, 'SPK-REV-01'); assert.ok(of2.every(f => f.id), 'id other_fields lama harus ikut dikirim');
    assert.doesNotMatch(await p.textContent('#toast'), /tidak ikut tersimpan/);  }
  // tender (form seperti proyek) → "Jadikan proyek" → form proyek terisi otomatis dari tender
  await p.goto(APP + '/#/tender'); await p.click('[data-aksi=tambah]'); await p.waitForSelector('#tdNama');
  await p.fill('#tdNama', 'Pabrik Pakan Subang'); await p.fill('#tdPel', 'PT Industri Jaya'); await p.fill('#tdMgr', 'Ari Sentani'); await p.fill('#tdCp', 'Bu Rina'); await p.fill('#tdLok', 'Subang');
  await p.fill('#tdDl', '2026-12-20'); await p.fill('#tdMulai', '2027-01-10'); await p.fill('#tdSelesai', '2027-09-30'); await p.fill('#tdRev', '3200000000'); await p.fill('#tdCost', '2600000000'); await p.selectOption('#tdSt', 'Submitted');
  assert.match(await p.textContent('#tdMargin'), /600\.000\.000/); await shot(p, '05h-form-tender', true); await p.click('#tdSimpan'); await toast(/ditambahkan/);
  await p.waitForSelector('[data-tabel] tbody tr:has-text("TND-0001")'); assert.strictEqual(await p.locator('[data-tabel] [data-r=jadikanProyek]').count(), 0);   // belum Won → tidak bisa jadi proyek
  await p.goto(APP + '/#/project/baru'); await p.waitForSelector('#pjTender'); assert.strictEqual(await p.locator('#pjTender option').count(), 1);
  await p.goto(APP + '/#/tender'); await p.waitForSelector('[data-tabel] [data-stbtn]'); await p.click('[data-tabel] tr:has-text("TND-0001") [data-stbtn]'); await p.waitForSelector('.st-menu'); await shot(p, '05k-menu-status-tender'); await p.click('.st-menu [data-pilihst="Won"]'); await toast(/menjadi Won/);   // ubah status langsung dari daftar
  await p.waitForSelector('[data-tabel] [data-r=jadikanProyek]'); await shot(p, '05j-daftar-tender');
  await p.click('[data-tabel] [data-r=jadikanProyek]'); await p.waitForSelector('#pjTender');
  await p.waitForFunction(() => document.querySelector('#pjNama').value === 'Pabrik Pakan Subang');
  assert.strictEqual(await p.$eval('#pjTender', el => el.value), 'TND-0001'); assert.strictEqual(await p.inputValue('#pjPel'), 'PT Industri Jaya'); assert.strictEqual(await p.$eval('#pjRev', el => el.value), '3200000000'); assert.strictEqual(await p.$eval('#pjCost', el => el.value), '2600000000'); assert.strictEqual(await p.inputValue('#pjMulai'), '2027-01-10');
  await p.fill('#pjKode', 'PRJ-2026-04'); await shot(p, '05i-proyek-dari-tender', true); await p.click('#pjSimpan'); await toast(/dibuat di Zahir/);
  await p.goto(APP + '/#/tender'); await p.waitForSelector('[data-tabel] tbody tr:has-text("PRJ-2026-04")'); assert.strictEqual(await p.locator('[data-tabel] [data-r=jadikanProyek]').count(), 0); assert.strictEqual(await p.locator('[data-tabel] [data-stbtn]').count(), 0);
  { const lg = await (await fetch(Z + '/__log')).json(); const post = lg.PROJ_LOG.filter(x => x[0] === 'POST').pop(); assert.strictEqual(post[1].code, 'PRJ-2026-04'); assert.strictEqual(post[1].customer.id, 'k4'); assert.strictEqual(post[1].other_fields.find(f => f.key === 'budget_revenue').value, '3200000000'); }
  await shot(p, '05b-proyek');
  // RAB sebagai transaksi: barang + jasa (akun)
  await p.goto(APP + '/#/rab'); await p.click('[data-aksi=tambah]'); await p.waitForSelector('#rProj'); await p.selectOption('#rProj', 'PRJ-2026-01');
  const rb = async (i, f, v) => { await p.fill(`#rBody tr[data-i="${i}"] [data-f=${f}]`, String(v)); };
  await p.click('#rBody tr[data-i="0"] [data-f=material]'); await p.waitForSelector('#dd .dd-o'); await p.keyboard.type('sem'); await p.waitForFunction(() => document.querySelectorAll('#dd .dd-o').length === 1); await p.waitForTimeout(250); await shot(p, '05e-dropdown-barang'); await p.keyboard.press('Enter');
  assert.strictEqual(await p.inputValue('#rBody tr[data-i="0"] [data-f=material]'), 'Semen Portland 50kg');
  await rb(0, 'material', 'Semen Portland 50kg'); await rb(0, 'wbs', 'B.01 Struktur'); await rb(0, 'budgetQty', 1000);
  assert.strictEqual(await p.inputValue('#rBody tr[data-i="0"] [data-f=unit]'), 'Zak'); assert.strictEqual(await p.$eval('#rBody tr[data-i="0"] [data-f=unitPrice]', el => el.value), '65000');
  await rb(1, 'itemCode', 'BSI-12'); await rb(1, 'wbs', 'B.02 Pembesian'); await rb(1, 'budgetQty', 5000);
  assert.strictEqual(await p.inputValue('#rBody tr[data-i="2"] [data-f=unit]'), 'Pcs'); await rb(2, 'accountCode', '611000'); await p.dispatchEvent('#rBody tr[data-i="2"] [data-f=accountCode]', 'change'); await p.waitForSelector('#rBody tr[data-i="2"] .sub');
  assert.strictEqual(await p.inputValue('#rBody tr[data-i="2"] [data-f=material]'), 'Beban Upah Tukang'); await rb(2, 'material', 'Upah pasang bata & plester'); await rb(2, 'budgetQty', 1); await rb(2, 'unitPrice', 25000000);
  assert.match(await p.textContent('#rTot'), /165\.000\.000/);
  // kunci nilai: total RAB > estimasi biaya proyek (1,8 M) → panel merah dan tidak bisa disimpan
  await p.waitForSelector('#rBud:not([hidden])'); await rb(0, 'budgetQty', 40000); await p.waitForSelector('#rBud.bad'); await shot(p, '05f-rab-lebih-budget', true);
  await p.click('#rSimpan'); await p.waitForFunction(() => /melebihi estimasi biaya/.test(document.querySelector('#rErr').textContent));
  await rb(0, 'budgetQty', 1000); await p.waitForSelector('#rBud.ok');
  await shot(p, '05c-form-rab', true); await p.click('#rSimpan'); await toast(/RAB-0001 disimpan/);
  await p.waitForSelector('[data-tabel] tbody tr'); assert.match(await p.textContent('[data-tabel] tbody'), /RAB-0001/);
  // PR normal (2 barang) → approval → PO ke Zahir
  const baris = async (i, f, v) => { await p.fill(`tr[data-i="${i}"] [data-f=${f}]`, String(v)); };
  await p.goto(APP + '/#/procurement'); await p.click('[data-aksi=tambah]'); await p.waitForSelector('#tProj');
  await p.selectOption('#tProj', 'PRJ-2026-01'); await p.waitForFunction(() => document.querySelectorAll('#dl-tnama option').length === 2);
  await p.fill('#tVen', 'CV Bahan Bangunan'); await p.selectOption('#tGud', 'Gudang Proyek A');
  await p.click('[data-pilih=tMinta]'); await p.waitForSelector('#kList .kc'); assert.strictEqual(await p.locator('#kList .kc').count(), 1); await p.click('#kList .kc:has-text("Ari Sentani")'); await p.waitForFunction(() => document.querySelector('#tMinta').value === 'Ari Sentani');
  await baris(0, 'material', 'Semen Portland 50kg'); await baris(0, 'requestQty', 200);
  await baris(1, 'kode', 'BSI-12'); await baris(1, 'requestQty', 300); await baris(1, 'discount', 5);
  assert.strictEqual(await p.$eval('tr[data-i="0"] [data-f=unitPrice]', el => el.value), '65000'); assert.strictEqual(await p.inputValue('tr[data-i="1"] [data-f=material]'), 'Besi Beton 12 mm');
  assert.match(await p.textContent('#sTot'), /17\.275\.000/);
  /* status budget per baris: Aman (hijau) + sisa budget sebelum & sesudah PR */ await p.waitForSelector('tr[data-i="0"] .bstat.ok .pill:has-text("Aman")'); assert.match(await p.textContent('tr[data-i="0"] .bstat'), /Sisa: 1\.000 Zak · Rp 65 jt/); assert.match(await p.textContent('tr[data-i="0"] .bstat'), /Setelah PR: 800 Zak · Rp 52 jt/);
  await shot(p, '06-form-pr', true); await p.click('#tSimpan'); await toast(/diajukan/);
  // PR overbudget
  await p.waitForSelector('[data-aksi=tambah]'); await p.click('[data-aksi=tambah]'); await p.waitForSelector('#tProj'); await p.selectOption('#tProj', 'PRJ-2026-01'); await p.waitForFunction(() => document.querySelectorAll('#dl-tnama option').length === 2);
  await p.fill('#tVen', 'CV Bahan Bangunan'); await baris(0, 'material', 'Semen Portland 50kg'); await baris(0, 'requestQty', 900);
  await p.waitForSelector('tr[data-i="0"] .bstat.bad .pill:has-text("Melebihi qty")'); assert.match(await p.textContent('tr[data-i="0"] .bstat'), /Lebih: \d/); assert.ok(await p.$eval('tr[data-i="0"]', el => el.classList.contains('lebih'))); assert.ok(await p.$eval('tr[data-i="0"] [data-f=requestQty]', el => el.classList.contains('lebih'))); await shot(p, '06b-pr-lebih', true); await p.click('#tSimpan'); await toast(/Overbudget/);
  await p.waitForSelector('[data-tabel] .pill:has-text("Overbudget")');
  await p.goto(APP + '/#/approval'); await p.waitForSelector('[data-r=setuju]'); await shot(p, '07-approval');
  assert.strictEqual(await p.locator('[data-r=setuju]').count(), 2);
  await p.click('tr:has-text("Purchase Request") [data-r=setuju]'); await toast(/disetujui/);
  // PR yang sudah disetujui tetap bisa diubah: ubah keterangan saja -> tetap Approved; ubah qty -> diajukan ulang & approval lama dibatalkan
  await p.goto(APP + '/#/procurement'); await p.waitForSelector('tr:has-text("PR-0001") [data-r=ubah]'); await p.click('tr:has-text("PR-0001") [data-r=ubah]'); await p.waitForSelector('#tSimpan');
  assert.strictEqual(await p.$eval('tr[data-i="0"] [data-f=requestQty]', el => el.disabled), false); await p.fill('#tKet', 'Untuk pengecoran lantai 2'); await p.click('#tSimpan'); await toast(/Data diperbarui/);
  await p.waitForSelector('tr:has-text("PR-0001") [data-r=po]');
  await p.click('tr:has-text("PR-0001") [data-r=ubah]'); await p.waitForSelector('#tSimpan'); await baris(0, 'requestQty', 190); await p.click('#tSimpan'); await toast(/diajukan ulang/);
  await p.waitForSelector('tr:has-text("PR-0001") .pill:has-text("Menunggu Approval")'); assert.strictEqual(await p.locator('tr:has-text("PR-0001") [data-r=po]').count(), 0);
  await p.goto(APP + '/#/approval'); await p.waitForSelector('tr:has-text("PR-0001"):has-text("Menunggu") [data-r=setuju]'); assert.strictEqual(await p.locator('[data-tabel] tr:has-text("PR-0001")').count(), 2); await p.click('tr:has-text("PR-0001"):has-text("Menunggu") [data-r=setuju]'); await toast(/disetujui/);
  await p.goto(APP + '/#/procurement'); await p.waitForSelector('tr:has-text("PR-0001") .sub:has-text("siap ditarik ke PO")');
  // Purchase Order: menu terpisah, PO dibuat dengan menarik nomor PR
  await p.goto(APP + '/#/po'); await p.waitForSelector('[data-aksi=tambah]'); await p.click('[data-aksi=tambah]'); await p.waitForSelector('a:has-text("Tarik ke PO")'); await shot(p, '07a-pilih-pr');
  await p.click('tr:has-text("PR-0001") a:has-text("Tarik ke PO")'); await p.waitForSelector('#tPoZahir'); assert.strictEqual(await p.$eval('#tPR option:checked', o => o.textContent.startsWith('PR-0001')), true);
  await p.waitForFunction(() => document.querySelector('#tNo')?.value === 'PO-0001'); await baris(1, 'unitPrice', 14500);
  await shot(p, '07b-form-po', true); await p.click('#tPoZahir'); await toast(/terkirim ke Zahir/);
  await p.waitForFunction(() => location.hash === '#/po'); await p.waitForSelector('[data-tabel] tr:has-text("PO-0001"):has-text("PR-0001"):has-text("Terkirim ke Zahir")'); await shot(p, '08-purchase-order');
  await p.goto(APP + '/#/procurement'); await p.waitForSelector('tr:has-text("PR-0001") .pill:has-text("Sudah ditarik PO")'); assert.match(await p.textContent('tr:has-text("PR-0001")'), /PO-0001/); assert.strictEqual(await p.locator('tr:has-text("PR-0001") [data-r=hapus]').count(), 0); await shot(p, '08-procurement');
  await p.goto(APP + '/#/po');
  const log = await (await fetch(Z + '/__log')).json(); assert.strictEqual(log.PO.length, 1); const po = log.PO[0];
  assert.strictEqual(po.status, 'approved'); assert.deepStrictEqual(po.employees, [{ contact: { id: 'k5', code: 'AS-00001', name: 'Ari Sentani' } }]); assert.strictEqual(po.supplier.id, 'k1'); assert.strictEqual(po.project.id, 'zp1'); assert.strictEqual(po.warehouse.id, 'g1'); assert.strictEqual(po.line_items.length, 2);
  assert.strictEqual(po.line_items[0].product.id, 'zb1'); assert.strictEqual(po.line_items[1].product.id, 'zb2'); assert.strictEqual(po.line_items[1].unit_price, 14500); assert.strictEqual(po.line_items[1].discount.rate, 5);
  // ubah PO → PUT ke Zahir (alasan diminta lewat dialog setelah klik simpan)
  await p.click('[data-tabel] tr:has-text("PO-0001") [data-r=po]'); await p.waitForSelector('#tPoUbah'); await p.fill('tr[data-i="1"] [data-f=unitPrice]', '14000'); await p.fill('tr[data-i="0"] [data-f=requestQty]', '150'); await p.fill('#tKet', 'Harga besi dinego');
  assert.strictEqual(await p.locator('#tAdd').count(), 1); assert.strictEqual(await p.$eval('tr[data-i="0"] [data-f=material]', el => el.disabled), false);
  await p.click('#tPoUbah'); await p.waitForSelector('#maAlasan'); await p.click('#maOk'); await p.waitForFunction(() => /wajib/.test(document.querySelector('#maErr').textContent));
  await p.fill('#maAlasan', 'Harga besi dinego ulang'); await shot(p, '08a-ubah-po'); await p.click('#maOk'); await toast(/diperbarui di CMS dan Zahir/);
  { const lg = await (await fetch(Z + '/__log')).json(); assert.ok(lg.PO[0].diubah); assert.strictEqual(lg.PO[0].reason, 'Harga besi dinego ulang'); assert.strictEqual(lg.PO[0].line_items[1].unit_price, 14000); assert.strictEqual(lg.PO[0].line_items[0].quantity, 150); assert.strictEqual(lg.PO[0].status, 'approved'); }
  await p.waitForSelector('[data-tabel] tbody tr');
  await p.click('[data-tabel] tr:has-text("PO-0001") [data-r=po]'); await p.waitForSelector('.trx'); assert.match(await p.textContent('.trx-sub'), /Terkirim ke Zahir/); await shot(p, '08b-lihat-po');
  await p.goto(APP + '/#/procurement'); await p.click('tr:has-text("PR-0001") [data-r=lihat]'); await p.waitForSelector('.trx'); assert.match(await p.textContent('.trx-sub'), /Sudah ditarik PO\s*PO-0001/); assert.strictEqual(await p.locator('#tSimpan').count(), 0);
  // RAB: committed 200
  await p.goto(APP + '/#/rab'); await p.waitForSelector('[data-tab=baris]'); await p.click('[data-tab=baris]'); await p.waitForSelector('[data-tabel] tbody tr:has-text("Jasa")'); assert.match(await p.textContent('[data-tabel] tbody tr:has-text("Semen")'), /150/);   // committed mengikuti qty PO yang diubah (200 → 150)
  await shot(p, '09-rab');
  // stok: impor barang, terima & pakai
  // inventory mengikuti barang Zahir (persediaan saja, jasa tidak ikut); gudang mengikuti Zahir
  await p.goto(APP + '/#/inventory'); await p.waitForSelector('[data-aksi=sinkronBarang]'); assert.strictEqual(await p.locator('[data-aksi=tambah]').count(), 0);
  await p.click('[data-aksi=sinkronBarang]'); await toast(/Barang Zahir disinkronkan.*stok 2 gudang/); await p.waitForFunction(() => document.querySelectorAll('[data-tabel] tbody tr').length === 4);   // Semua gudang: 1 baris per barang
  assert.match(await p.textContent('[data-tabel] tbody tr:has-text("Semen")'), /All warehouse/); assert.strictEqual((await p.textContent('[data-tabel] tbody tr:has-text("Semen") td:nth-child(7)')).trim(), '100');   /* min. stok dari Head Quarter */ assert.match(await p.textContent('[data-tabel] tbody tr:has-text("Semen")'), /435/);
  await p.selectOption('#fg', 'Gudang Proyek A'); await p.waitForFunction(() => /Gudang Proyek A/.test(document.querySelector('[data-tabel] tbody tr')?.textContent || ''));
  assert.match(await p.textContent('[data-tabel] tbody tr:has-text("Semen"):has-text("Gudang Proyek A")'), /420/); await p.selectOption('#fg', 'Head Quarter'); await p.waitForFunction(() => document.querySelectorAll('[data-tabel] tbody tr').length === 1); assert.match(await p.textContent('[data-tabel] tbody tr:has-text("Semen")'), /15/); await p.selectOption('#fg', '');
  assert.doesNotMatch(await p.textContent('[data-tabel] tbody'), /Jasa Angkut/); assert.match(await p.textContent('[data-tabel] tbody tr:has-text("Batu Bata")'), /Material dinding/); assert.match(await p.textContent('[data-tabel] tbody tr:has-text("Batu Bata")'), /500/);
  assert.deepStrictEqual(await p.$$eval('#fg option', o => o.map(x => x.value).filter(Boolean)), ['Gudang Proyek A', 'Head Quarter']);   // hanya gudang Zahir
  await p.click('[data-aksi=gerak]'); await p.waitForSelector('#gRab'); await pilihSemen(); await p.fill('#gQty', '300'); await p.selectOption('#gGud', 'Gudang Proyek A'); await p.click('#gOk'); await toast(/Penerimaan/);
  await p.click('[data-aksi=gerak]'); await p.waitForSelector('#gRab'); await pilihSemen(); await p.selectOption('#gType', 'OUT'); await p.fill('#gQty', '50'); await p.selectOption('#gGud', 'Gudang Proyek A'); await p.click('#gOk'); await toast(/Pemakaian/);
  await p.waitForSelector('[data-tabel] tbody tr'); await p.waitForSelector('[data-tabel] tbody tr:has-text("Semen")'); assert.match(await p.textContent('[data-tabel] tbody tr:has-text("Semen")'), /685/); await shot(p, '10-inventory');
  // biaya dari Zahir
  await p.goto(APP + '/#/cost/daftar'); await p.click('[data-aksi=tarikBiaya]'); await p.fill('#bDari', '2026-11-01'); await p.fill('#bSmp', '2026-11-30'); await p.click('#bOk'); await p.waitForSelector('#bHasil .stat');
  assert.match(await p.textContent('#bHasil'), /1\s*biaya baru/); await p.click('[data-close]'); await p.waitForSelector('text=Faktur pembelian PI-2611-001'); await shot(p, '11-costing');
  // Project Costing: buku besar Zahir per proyek → Actual per pos RAB (akun jasa 611000 → pos upah; 612000 tidak ada di RAB → tanpa pos)
  await p.goto(APP + '/#/cost'); await p.waitForSelector('#cP'); await p.selectOption('#cP', 'PRJ-2026-01'); await p.waitForSelector('.cs-t');
  await p.click('#cTarik'); await toast(/Buku besar Zahir ditarik: 2 baris/); await p.waitForSelector('.cs-row[data-pos="__lain"]');
  await p.click('.cs-row:has-text("Upah pasang")'); await p.waitForSelector('.cs-det .cs-src'); assert.match(await p.textContent('.cs-det'), /Buku besar Zahir/); assert.match(await p.textContent('.cs-det'), /JU-2611-01/);
  await p.click('.cs-row[data-pos="__lain"]'); await p.waitForFunction(() => /KK-2611-07/.test(document.querySelector('.cs-t')?.textContent || ''));
  await p.click('#cTarik'); await toast(/Buku besar Zahir ditarik: 2 baris/); assert.strictEqual(await p.locator('.cs-src tr:has-text("JU-2611-01")').count(), 1);   /* tarik ulang tidak dobel */ assert.doesNotMatch(await p.textContent('.cs-t tbody'), /PI-2611-001/); await shot(p, '11b-project-costing', true);
  // PR dari RAB: pilih RAB-0001 → baris barang & jasa yang masih bersisa terisi otomatis (qty = sisa)
  await p.goto(APP + '/#/procurement/baru'); await p.waitForSelector('#tRab'); await p.selectOption('#tRab', 'RAB-0001');
  await p.waitForFunction(() => document.querySelectorAll('#tBody tr').length === 2);
  assert.strictEqual(await p.$eval('#tProj', el => el.value), 'PRJ-2026-01'); assert.match(await p.textContent('#tBody'), /Jasa/); assert.deepStrictEqual(await p.$$eval('#tBody [data-f=material]', a => a.map(x => x.value)), ['Besi Beton 12 mm', 'Upah pasang bata & plester']);
  await p.fill('#tVen', 'CV Mitra Material'); await shot(p, '08c-pr-dari-rab', true); await p.click('#tSimpan'); await toast(/diajukan/); await p.waitForFunction(() => location.hash === '#/procurement');
  await p.goto(APP + '/#/approval'); await p.waitForSelector('tr:has-text("PR-0003") [data-r=setuju]'); await p.click('tr:has-text("PR-0003") [data-r=setuju]'); await toast(/disetujui/);
  await p.goto(APP + '/#/procurement'); await p.waitForSelector('tr:has-text("PR-0003") [data-r=po]'); await p.click('tr:has-text("PR-0003") [data-r=po]'); await p.waitForSelector('#tPoZahir');
  // harga PO di atas harga RAB → konfirmasi melebihi budget
  await p.waitForSelector('#tBud:not([hidden])'); await baris(0, 'unitPrice', 200000); await p.click('#tPoZahir'); await p.waitForSelector('#dlgAsk[open]');
  assert.match(await p.textContent('#askTxt'), /melebihi sisa nilai budget/); await shot(p, '10b-po-lebih-budget'); await p.click('#dlgAsk [data-yes]'); await toast(/terkirim ke Zahir/);
  { const lg = await (await fetch(Z + '/__log')).json(); const po3 = lg.PO[lg.PO.length - 1]; assert.ok(po3.line_items.some(l => l.account?.id === 'a1' && l.unit?.id === 'u9' && l.description === 'Upah pasang bata & plester')); assert.ok(po3.line_items.some(l => l.product?.id === 'zb2')); }
  // hapus PO → DELETE di Zahir, PR kembali Approved, committed RAB dikembalikan
  await p.goto(APP + '/#/po'); await p.waitForSelector('[data-r=hapusPO]'); await p.click('[data-tabel] tr:has-text("PR-0001") [data-r=hapusPO]'); await p.waitForSelector('#hpAlasan'); await p.click('#hpOk'); await p.waitForFunction(() => /wajib/.test(document.querySelector('#hpErr').textContent)); await p.fill('#hpAlasan', 'Pemasok tidak sanggup kirim'); await shot(p, '11b-hapus-po'); await p.click('#hpOk');
  await toast(/dihapus dari CMS dan Zahir/); { const lg = await (await fetch(Z + '/__log')).json(); assert.ok(lg.PO[0].dihapus); }
  await p.waitForFunction(() => ![...document.querySelectorAll('[data-tabel] tbody tr')].some(x => x.textContent.includes('PR-0001')));
  await p.goto(APP + '/#/procurement'); await p.waitForSelector('tr:has-text("PR-0001") [data-r=po]');   // PR kembali Approved, bisa ditarik lagi
  await p.goto(APP + '/#/rab'); await p.waitForSelector('[data-tab=baris]'); await p.click('[data-tab=baris]'); await p.waitForSelector('[data-tabel] tbody tr:has-text("Besi")');
  assert.doesNotMatch(await p.textContent('[data-tabel] tbody tr:has-text("Besi")'), /\b300\b(?!\.)/);
  // laporan & dashboard
  // laporan: kategori → daftar (favorit) → dialog filter → dokumen laporan
  await p.goto(APP + '/#/reports'); await p.waitForSelector('.lk-card'); assert.strictEqual(await p.locator('.lk-card').count(), 4); await shot(p, '12-laporan', true);
  await p.click('a.lk-card[href="#/reports/k/pengadaan"]'); await p.waitForSelector('[data-buka=procurement]'); await p.click('[data-fav=procurement]'); await p.waitForSelector('[data-fav=procurement].on'); await shot(p, '12b-laporan-kategori');
  await p.click('[data-buka=procurement]'); await p.waitForSelector('#flOk'); await p.selectOption('#flS', 'PO Issued'); await shot(p, '12c-laporan-filter'); await p.click('#flOk');
  await p.waitForFunction(() => /Procurement Status/.test(document.querySelector('.ld-head h2')?.textContent || '') && document.querySelectorAll('.ld-t tbody tr').length);
  assert.ok((await p.$$eval('.ld-t tbody tr', t => t.map(x => x.textContent))).every(x => /PO Issued/.test(x))); assert.match(await p.textContent('.ld-ket'), /PO Issued/);
  await p.click('.ld-t th button[data-sort="Total"]'); await p.waitForSelector('th[aria-sort="ascending"]');
  await p.click('#ldUbah'); await p.waitForSelector('#flOk'); await p.selectOption('#flS', ''); await p.selectOption('#flPer', 'kustom'); await p.waitForSelector('#flDari:visible'); await p.fill('#flDari', '2000-01-01'); await p.click('#flOk');
  await p.waitForFunction(() => document.querySelectorAll('.ld-t tbody tr').length >= 3); assert.match(await p.textContent('.ld-ket'), /01 Jan 2000/); await shot(p, '13-laporan-procurement', true);
  await p.goto(APP + '/#/reports'); await p.waitForSelector('.lf-item[data-buka=procurement]');
  await p.goto(APP + '/#/reports/budget'); await p.waitForFunction(() => /Material Budget/.test(document.querySelector('.ld-head h2')?.textContent || '') && document.querySelector('.lg-trk s')); await shot(p, '13b-laporan-budget', true);
  await p.goto(APP + '/#/reports/profit'); await p.waitForFunction(() => /Profitability/.test(document.querySelector('.ld-head h2')?.textContent || '') && document.querySelector('.lg-leg'));
  await p.goto(APP + '/#/dashboard'); await p.waitForSelector('.donut'); await p.waitForTimeout(300); await shot(p, '14-dashboard', true);
  await p.selectOption('#dP', 'PRJ-2026-01'); await p.waitForSelector('#dBud .bud-k'); assert.match(await p.textContent('.phead h2'), /Gedung Kantor Cikarang/); await shot(p, '14b-dashboard-proyek', true);
  await p.selectOption('#dP', ''); await p.waitForFunction(() => !document.querySelector('#dBud'));
  // penomoran: pola PR per bulan → form PR baru langsung terisi nomor berikutnya
  await p.goto(APP + '/#/settings'); await p.waitForSelector('#sNoPR'); await p.click('[data-pola=sNoPR][data-v="PR/{YYYY}/{MM}/{###}"]');
  const d = new Date(), ym = d.getFullYear() + '/' + String(d.getMonth() + 1).padStart(2, '0');
  assert.strictEqual(await p.textContent('#cNoPR'), `PR/${ym}/001`); await p.fill('#sNoPO', 'PO-{YY}'); assert.match(await p.textContent('#cNoPO'), /harus/);
  await p.fill('#sNoPO', 'PO-{####}'); await shot(p, '15-pengaturan'); await p.click('[data-aksi=simpanSet]'); await toast(/Pengaturan disimpan/);
  await p.goto(APP + '/#/procurement/baru'); await p.waitForFunction(v => document.querySelector('#tNo')?.value === v, `PR/${ym}/001`);
  // menu Pengguna: tambah akun dengan hak approval Purchase Request maks. Rp 20 juta -> akun itu membuka data yang sama, hanya bisa approve sesuai haknya
  await p.goto(APP + '/#/users'); await p.waitForSelector('#uTambah'); assert.match(await p.textContent('[data-nav=users]'), /Pengguna/); await p.click('#uTambah'); await p.waitForSelector('#uUser');
  const BU = 'budi.' + (Date.now() % 1e6); await p.fill('#uUser', BU); await p.fill('#uNama', 'Budi Purchasing'); await p.fill('#uPw', 'rahasia456'); await p.check('[data-jenis="Purchase Request"]'); await p.fill('#uBatas', '20000000'); await shot(p, '15b-tambah-pengguna'); await p.click('#uOk'); await toast(/dibuat/);
  await p.waitForSelector('tr:has-text("Budi Purchasing"):has-text("Purchase Request")'); assert.match(await p.textContent('tr:has-text("Budi Purchasing")'), /maks\. Rp\s*20\.000\.000/); await shot(p, '15c-pengguna');
  { // Budi hanya punya hak Purchase Request: pengajuan overbudget bukan wewenangnya (tombol disembunyikan, API menolak 403).
    // Setelah pemilik menambah hak Overbudget dengan batas Rp 400 ribu, Budi bisa menyetujui overbudget kecil (5 sak = Rp 325 ribu).
    await p.goto(APP + '/#/procurement/baru'); await p.waitForSelector('#tProj'); await p.selectOption('#tProj', 'PRJ-2026-01'); await p.waitForFunction(() => document.querySelectorAll('#dl-tnama option').length >= 1);
    await p.fill('#tVen', 'CV Bahan Bangunan'); await baris(0, 'material', 'Semen Portland 50kg'); await baris(0, 'requestQty', 5); await p.click('#tSimpan'); await toast(/diajukan|Overbudget/);
    const prKecil = await p.evaluate(async () => (await (await fetch('/api/m/procurement')).json()).sort((a, b) => b.id - a.id)[0].kode);
    const c2 = await b.newContext({ viewport: { width: 1440, height: 900 } }); const q = await c2.newPage();
    await q.goto(APP + '/'); await q.waitForSelector('#login:not(.hide)'); await q.fill('#aUser', BU); await q.fill('#aPw', 'rahasia456'); await q.click('#btnAuth');
    await q.waitForSelector('#pilih:not(.hide) #pBody tr.r'); assert.match(await q.textContent('#pBody'), /Dibagikan oleh/); await q.click('#pBody tr.r'); await q.waitForSelector('#app:not(.hide) .kpis .kpi');
    await q.goto(APP + '/#/approval'); await q.waitForSelector(`tr:has-text("${prKecil}"):has-text("Bukan wewenang")`); await q.screenshot({ path: SHOT ? path.join(SHOT, '15d-approval-tanpa-hak.png') : '/dev/null' }).catch(() => {});
    const coba = () => q.evaluate(async kode => { const a = (await (await fetch('/api/m/approval')).json()).find(x => x.status === 'Menunggu' && x.referenceId === kode); const r = await fetch(`/api/approval/${a.id}/putus`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ setuju: true }) }); return [r.status, (await r.json()).error || '']; }, prKecil);
    const t1 = await coba(); assert.strictEqual(t1[0], 403); assert.match(t1[1], /tidak punya hak approval/);
    await p.goto(APP + '/#/users'); await p.click('tr:has-text("Budi Purchasing") [data-uubah]'); await p.waitForSelector('#uBatas'); await p.check('[data-jenis="Material Budget Override"]'); await p.fill('#uBatas', '400000'); await p.click('#uOk'); await toast(/disimpan/);
    await q.reload(); await q.waitForSelector(`tr:has-text("${prKecil}") [data-r=setuju]`); await q.click(`tr:has-text("${prKecil}") [data-r=setuju]`); await q.waitForFunction(() => /disetujui/.test(document.querySelector('#toast')?.textContent || ''));
    await q.goto(APP + '/#/users'); await q.waitForSelector('.hint'); assert.strictEqual(await q.locator('#uTambah').count(), 0); await c2.close();
  }
  // tampilan HP
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto(APP + '/#/dashboard'); await p.waitForSelector('.donut'); await shot(p, '16-hp');
  // ganti data → layar pilih
  // tur tampilan (TOUR=folder): semua halaman di 1920 dan 1366
  if (process.env.TOUR) { const fs = require('fs'); fs.mkdirSync(process.env.TOUR, { recursive: true });
    const rute = ['dashboard', 'tender', 'project', 'rab', 'procurement', 'po', 'po/baru', 'users', 'inventory', 'site', 'cost', 'progress', 'approval', 'reports', 'reports/k/keuangan', 'reports/procurement', 'reports/cost', 'integrasi', 'settings', 'tender/baru', 'project/baru', 'rab/RAB-0001', 'procurement/baru'];
    const prs = await p.evaluate(async () => (await (await fetch('/api/m/procurement')).json()).map(x => [x.kode, x.id, x.status]));
    for (const [k, id, st] of prs) { rute.push(`procurement/${id}`); if (st === 'PO Issued') rute.push(`po/${id}`); }
    for (const w of [1920, 1366]) { await p.setViewportSize({ width: w, height: w === 1920 ? 1000 : 720 });
      for (const r of rute) { await p.goto(APP + '/#/' + r); await p.waitForTimeout(900); await p.screenshot({ path: path.join(process.env.TOUR, `${w}-${r.replace(/\//g, '_')}.png`), fullPage: true }); } } }
  await p.setViewportSize({ width: 1440, height: 900 }); await p.goto(APP + '/#/ganti'); await p.waitForSelector('#pBody tr.r'); await shot(p, '17-pilih-data');
  // keluar → masuk lagi → satu klik pada baris membuka data
  await p.click('#pBody tr.r'); await p.waitForSelector('#app:not(.hide) .kpis .kpi');
  await p.click('#btnLogout'); await p.waitForSelector('#login:not(.hide)'); await p.fill('#aUser', U); await p.fill('#aPw', 'rahasia123'); await p.click('#btnAuth');
  await p.waitForSelector('#pilih:not(.hide) #pBody tr.r'); assert.doesNotMatch(await p.textContent('#pilih'), /Klik dua kali/); await p.click('#pBody tr.r'); await p.waitForSelector('#app:not(.hide) .kpis .kpi');
  assert.deepStrictEqual(errs, []);
  await b.close(); console.log('e2e lulus');
})().catch(async e => { console.error(e); console.error('ERRS:', JSON.stringify(global.ERRS || [])); try { const p = global.PG; console.error('TOAST:', await p.textContent('#toast'), '| ERR:', await p.evaluate(() => [...document.querySelectorAll('.err')].map(x => x.textContent).filter(Boolean).join(' / '))); if (SHOT) await p.screenshot({ path: path.join(SHOT, 'gagal.png') }); } catch {} process.exit(1); });
