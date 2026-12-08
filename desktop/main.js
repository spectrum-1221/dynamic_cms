// Pembungkus desktop (Electron): menyalakan PostgreSQL tertanam (port 5434), lalu server aplikasi, lalu membuka jendela.
// Database data CMS TIDAK dibuat otomatis: pengguna membuat sendiri saat pertama kali memakai aplikasi.
const { app, BrowserWindow, dialog, shell, Menu, safeStorage } = require('electron'); global.KZ_SAFE_STORAGE = safeStorage; const path = require('path'); const fs = require('fs');
const { startPostgres, portFree, stopSync } = require('./pg');
// pindah nama: data versi lama ada di %APPDATA%\zahir-cms → dipindah sekali ke folder data baru (%APPDATA%\dynamic-cms) (sebelum apa pun menulis ke folder baru)
(function pindahDataLama() {
  try {
    const baru = app.getPath('userData');
    const lama = ['zahir-cms', 'Zahir CMS'].map(n => path.join(app.getPath('appData'), n)).find(d => path.resolve(d) !== path.resolve(baru) && fs.existsSync(path.join(d, 'pgdata')));
    if (!lama || fs.existsSync(path.join(baru, 'pgdata'))) return;
    if (!fs.existsSync(baru)) { fs.renameSync(lama, baru); return; }
    for (const n of fs.readdirSync(lama)) { const t = path.join(baru, n); if (!fs.existsSync(t)) fs.renameSync(path.join(lama, n), t); }
  } catch (e) {
    try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), `${new Date().toISOString()}  [pindah data lama] ${e && e.stack || e}\n`); } catch {}
    // jangan lanjut dengan database kosong: biasanya karena aplikasi lama (Zahir CMS) masih terbuka
    dialog.showErrorBox('Dynamic CMS', 'Data dari versi lama (Zahir CMS) belum bisa dipindahkan.\n\nTutup aplikasi Zahir CMS yang lama (cek juga di system tray / Task Manager), lalu buka Dynamic CMS lagi.\n\nDetail: ' + (e && e.message || e));
    app.exit(1);
  }
})();
const PG_PORT = Number(process.env.KZ_PG_PORT) || 5434;
const PG_PASSWORD = process.env.KZ_PG_PASSWORD || 'z4h1121234!';   // bawaan; hanya mendengarkan 127.0.0.1. Bisa diganti lewat KZ_PG_PASSWORD (sebelum pertama kali dijalankan).
let pg = null, win = null, quitting = false;
// pengaturan akses (disimpan di folder data pengguna): izinkan komputer lain di jaringan + port
const aksesFile = () => path.join(app.getPath('userData'), 'akses.json');
const bacaAkses = () => { try { const j = JSON.parse(fs.readFileSync(aksesFile(), 'utf8')); return { lan: !!j.lan, port: Number(j.port) || 3620 }; } catch { return { lan: false, port: 3620 }; } };
// buat aturan Windows Firewall (butuh izin administrator → muncul satu kali dialog UAC, lalu ingat)
function bukaFirewall(port) {
  if (process.platform !== 'win32') return Promise.resolve();
  const nama = `Dynamic CMS (port ${port})`;
  const ps = `Start-Process -FilePath netsh -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList 'advfirewall firewall add rule name=\"${nama}\" dir=in action=allow protocol=TCP localport=${port} profile=private,domain'`;
  return new Promise(ok => require('child_process').execFile('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 120000 }, () => ok()));
}
global.KZ_DESKTOP = { async setAkses(o) { const cur = bacaAkses(), n = { ...cur, ...o }; fs.writeFileSync(aksesFile(), JSON.stringify(n)); if (n.lan) await bukaFirewall(n.port); quitting = false; app.relaunch(); app.quit(); } };
// Hanya satu instance: bila aplikasi diklik lagi saat sudah/ sedang berjalan, instance kedua langsung keluar TANPA membuat jendela
// (sebelumnya app.quit() saja — whenReady tetap sempat memanggil boot(), membuat jendela sekilas lalu gagal memuat → error palsu "ERR_FAILED").
const UTAMA = app.requestSingleInstanceLock();
if (!UTAMA) app.exit(0);
else app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });

// cari folder bin PostgreSQL: (1) PG_BIN, (2) bawaan installer, (3) cadangan: PostgreSQL yang sudah terpasang di Windows (hanya program-nya dipakai;
// aplikasi tetap membuat klaster sendiri di port 5434, jadi PostgreSQL Anda di port 5432 tidak tersentuh)
function binDir() {
  const ada = d => d && fs.existsSync(path.join(d, process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl'));
  const kand = [process.env.PG_BIN, app.isPackaged ? path.join(process.resourcesPath, 'pgsql', 'bin') : path.join(__dirname, '..', 'build', 'pgsql', 'bin')];
  if (process.platform === 'win32') for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files']) { if (!root) continue; const dir = path.join(root, 'PostgreSQL'); try { for (const v of fs.readdirSync(dir).sort((x, y) => Number(y) - Number(x))) kand.push(path.join(dir, v, 'bin')); } catch {} }
  return kand.find(ada) || kand[1];
}

// catatan waktu tiap tahap peluncuran → %APPDATA%\dynamic-cms\startup.log (untuk menelusuri peluncuran yang lambat)
const T0 = Date.now(); let logf = null;
function tahap(nama) { const ln = `${new Date().toISOString()} +${String(Date.now() - T0).padStart(6)} ms  ${nama}`; console.log(ln); try { if (!logf) { logf = path.join(app.getPath('userData'), 'startup.log'); fs.mkdirSync(path.dirname(logf), { recursive: true }); fs.appendFileSync(logf, `\n--- ${new Date().toISOString()} (proses mulai ${new Date(T0).toISOString()}, uptime proses ${Math.round(process.uptime() * 1000)} ms)\n`); } fs.appendFileSync(logf, ln + '\n'); } catch {} }
// semua error (termasuk yang hanya sekilas) dicatat ke %APPDATA%\dynamic-cms\error.log
function catatError(asal, e) { const t = `${new Date().toISOString()}  [${asal}] ${e && e.stack || e && e.message || String(e)}`; console.error(t); try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), t + '\n'); } catch {} }
process.on('uncaughtException', e => catatError('uncaughtException', e)); process.on('unhandledRejection', e => catatError('unhandledRejection', e));
const _ce = console.error; console.error = (...a) => { _ce(...a); try { fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), `${new Date().toISOString()}  [console] ${a.map(x => x && x.stack || String(x)).join(' ')}\n`); } catch {} };
const _cw = console.warn; console.warn = (...a) => { _cw(...a); try { fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), `${new Date().toISOString()}  [warn] ${a.map(String).join(' ')}\n`); } catch {} };
app.on('render-process-gone', (ev, wc, d) => catatError('render-process-gone', JSON.stringify(d))); app.on('child-process-gone', (ev, d) => catatError('child-process-gone', JSON.stringify(d)));
async function boot() {
  tahap('app ready');
  win = new BrowserWindow({ width: 1360, height: 860, minWidth: 980, minHeight: 640, show: false, title: 'Dynamic CMS', icon: path.join(__dirname, '..', 'public', 'icon.png'), webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  Menu.setApplicationMenu(null); win.show();
  // layar pembuka: dibaca sebagai teks lalu dimuat sebagai data-URL (memuat file:// langsung dari app.asar kadang gagal ERR_FAILED di Windows); kegagalan apa pun di sini tidak boleh menghentikan peluncuran
  try { let html = fs.readFileSync(path.join(__dirname, 'splash.html'), 'utf8'); let logo = ''; try { logo = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(__dirname, '..', 'public', 'mark.svg')).toString('base64'); } catch (e) { catatError('splash logo', e); } html = html.replace('{{LOGO}}', logo); await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)); }
  catch (e) { catatError('splash', e); try { await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><title>Dynamic CMS</title><body style="font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0"><p>Sedang menyiapkan semuanya untuk Anda…</p>')); } catch {} }
  tahap('layar pembuka tampil');
  win.webContents.on('did-fail-load', (ev, code, desc, url) => catatError('did-fail-load', `${code} ${desc} ${url}`)); win.webContents.on('console-message', (ev, lvl, msg, line, src) => { if (lvl >= 2) catatError('halaman', `${msg} (${src}:${line})`); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  const data = app.getPath('userData');
  const dataDir = path.join(data, 'pgdata'), opsiPg = { binDir: binDir(), dataDir, port: PG_PORT, password: PG_PASSWORD, log: m => tahap('[pg] ' + m) };
  try { pg = await startPostgres(opsiPg); }
  catch (e) {
    if (!e.rusak) throw e;
    catatError('database rusak', e);
    // berkas database rusak (umumnya komputer mati mendadak / dipaksa mati saat aplikasi terbuka): tawarkan membuat database baru, yang lama disimpan sebagai cadangan
    const cad = 'pgdata-rusak-' + new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const { response } = await dialog.showMessageBox(win, { type: 'warning', title: 'Dynamic CMS', buttons: ['Buat database baru', 'Tutup'], defaultId: 0, cancelId: 1, noLink: true,
      message: 'Berkas database Dynamic CMS rusak',
      detail: 'Biasanya terjadi bila komputer mati mendadak (baterai habis, tombol power ditahan, atau dimatikan paksa) saat Dynamic CMS masih terbuka.\n\n' +
        '"Buat database baru" menyiapkan database kosong supaya aplikasi bisa dipakai lagi. Database yang rusak TIDAK dihapus: disimpan sebagai folder\n' + path.join(data, cad) + '\n\nData yang sudah dikirim ke Zahir (proyek, PO) tetap aman di Zahir.\n\nDetail teknis:\n' + String(e.message).slice(-500) });
    if (response !== 0) throw Object.assign(new Error('Database rusak; aplikasi ditutup tanpa perubahan.'), { tip: 'Buka lagi Dynamic CMS lalu pilih "Buat database baru", atau hubungi IT.' });
    stopSync(opsiPg.binDir, dataDir); fs.renameSync(dataDir, path.join(data, cad)); tahap('database rusak dipindah ke ' + cad);
    pg = await startPostgres(opsiPg);
  }
  tahap('database siap');
  // Windows log off / shutdown: hentikan database dengan rapi agar berkasnya tidak rusak
  win.on('session-end', () => { quitting = true; stopSync(opsiPg.binDir, dataDir); });
  try { require('electron').powerMonitor.on('shutdown', () => { quitting = true; stopSync(opsiPg.binDir, dataDir); }); } catch {}
  // env untuk server: tanpa nama database di URL → aplikasi menyimpan daftar akun/ruangnya sendiri; data CMS dibuat pengguna.
  const ak = bacaAkses(); const port = (await portFree(ak.port)) ? ak.port : 0;
  process.env.DATABASE_URL = `postgres://postgres:${encodeURIComponent(PG_PASSWORD)}@127.0.0.1:${PG_PORT}`;
  process.env.DATA_ROOT = data; process.env.HOST = process.env.HOST || (ak.lan ? '0.0.0.0' : '127.0.0.1'); process.env.PORT = String(port || ak.port);
  if (!port) throw new Error(`Port ${ak.port} sudah dipakai program lain. Tutup program itu atau jalankan dengan PORT lain.`);
  const srv = await require('../server.js').start(); tahap('server siap'); const url = `http://127.0.0.1:${srv.address().port}/`; await win.loadURL(url); tahap('halaman aplikasi tampil');
}
if (UTAMA) app.whenReady().then(() => boot().catch(async e => { catatError('boot', e); await dialog.showMessageBox({ type: 'error', title: 'Dynamic CMS', message: 'Aplikasi gagal dimulai', detail: String(e.message || e) + (e.tip ? '\n\n' + e.tip : '') }); quitting = true; if (pg) await pg.stop(); app.exit(1); }));
app.on('before-quit', async e => { if (quitting || !pg) return; e.preventDefault(); quitting = true; await pg.stop(); app.exit(0); });
app.on('window-all-closed', () => app.quit());
