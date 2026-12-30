// Pembungkus Electron khusus untuk GUI Vendor Generator Lisensi Dynamic CMS (tidak masuk ke build klien).
'use strict';
const { app, BrowserWindow, Menu, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

// Pisahkan nama & userData agar single-instance lock tidak bentrok dengan Dynamic CMS.exe
app.setName('generator-lisensi-dynamic-cms');
app.setPath('userData', path.join(app.getPath('appData'), 'generator-lisensi-dynamic-cms'));
if (process.platform === 'win32') app.setAppUserModelId('id.co.zahir.cms.licensegen');

if (!app.requestSingleInstanceLock()) app.exit(0);

const saveDir = process.env.PORTABLE_EXECUTABLE_DIR || app.getPath('userData');
try { fs.mkdirSync(saveDir, { recursive: true }); } catch {}
process.env.LIC_LOG_FILE = path.join(saveDir, 'issued-licenses.jsonl');

const { createServer } = require('./license-gui');
let srv = null, win = null;

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  srv = createServer();
  srv.listen(0, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${srv.address().port}`;
    win = new BrowserWindow({
      width: 1280,
      height: 840,
      minWidth: 920,
      minHeight: 620,
      title: 'Generator Lisensi — Dynamic CMS',
      icon: path.join(__dirname, '..', 'build-resources', 'icon.ico'),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.loadURL(url);
    win.on('closed', () => { win = null; });
  });
  srv.on('error', e => { dialog.showErrorBox('Generator Lisensi', String(e.message || e)); app.exit(1); });
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { try { srv?.close(); } catch {} app.quit(); });
