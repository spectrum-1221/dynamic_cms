// Dijalankan electron-builder setelah aplikasi dikemas: pastikan PostgreSQL bawaan benar-benar ikut (resources/pgsql/bin/pg_ctl.exe);
// bila belum ada, salin dari build/pgsql; bila tetap tidak ada, build dihentikan supaya tidak menghasilkan installer rusak.
const fs = require('fs'), path = require('path');
exports.default = async ctx => {
  const res = path.join(ctx.appOutDir, 'resources'), tujuan = path.join(res, 'pgsql'), sumber = path.join(__dirname, '..', 'build', 'pgsql');
  const ok = () => fs.existsSync(path.join(tujuan, 'bin', 'pg_ctl.exe'));
  if (!ok()) {
    if (!fs.existsSync(path.join(sumber, 'bin', 'pg_ctl.exe'))) throw new Error(`PostgreSQL belum ada di ${sumber}. Hapus folder build\\pgsql lalu jalankan lagi: npm run build:desktop`);
    console.log('  • menyalin PostgreSQL ke resources/pgsql'); fs.cpSync(sumber, tujuan, { recursive: true });
  }
  if (!ok()) throw new Error(`pg_ctl.exe tidak ada di ${tujuan}\\bin setelah dikemas.`);
  console.log('  • PostgreSQL bawaan ikut terkemas: ' + path.join(tujuan, 'bin'));
  // ikon .exe: build tanpa winCodeSign tidak menanam ikon, jadi ditanam di sini (rcedit mengunduh satu .exe dari GitHub, tanpa symlink/administrator)
  if (ctx.electronPlatformName === 'win32') {
    const exe = path.join(ctx.appOutDir, ctx.packager.appInfo.productFilename + '.exe'), ico = path.join(__dirname, '..', 'build-resources', 'icon.ico');
    try { require('./winres')(exe); console.log('  • ikon dan info .exe ditanam'); }
    catch (e) { console.warn('  • peringatan: ikon .exe gagal ditanam (' + (e.message || e) + '); aplikasi tetap berfungsi, ikon bawaan Electron.'); }
  }
};
