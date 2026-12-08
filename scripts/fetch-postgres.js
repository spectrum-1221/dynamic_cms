// Mengunduh PostgreSQL portabel untuk Windows (zip "binaries" resmi EDB) ke build/pgsql, lalu membuang bagian yang tidak perlu.
// Dipanggil otomatis oleh `npm run build:desktop`. Versi: env PG_VERSION (bawaan 16.9-1) atau PG_ZIP=/path/ke/zip jika sudah diunduh manual.
const fs = require('fs'); const path = require('path'); const https = require('https'); const { execFileSync } = require('child_process');
const VER = process.env.PG_VERSION || '16.9-1', OUT = path.join(__dirname, '..', 'build'), ZIP = process.env.PG_ZIP || path.join(OUT, `pg-${VER}.zip`);
const URL_ = `https://get.enterprisedb.com/postgresql/postgresql-${VER}-windows-x64-binaries.zip`;
const get = (u, f) => new Promise((ok, no) => https.get(u, r => { if ([301, 302].includes(r.statusCode)) return get(r.headers.location, f).then(ok, no); if (r.statusCode !== 200) return no(new Error(`Unduh gagal (${r.statusCode}) dari ${u}. Unduh manual lalu set PG_ZIP=path-zip.`)); r.pipe(fs.createWriteStream(f)).on('finish', ok).on('error', no); }).on('error', no));
const PGDIR = path.join(OUT, 'pgsql'), perlu = ['pg_ctl.exe', 'initdb.exe', 'postgres.exe'];
const lengkap = () => perlu.every(f => fs.existsSync(path.join(PGDIR, 'bin', f)));
const isi = d => { try { return fs.readdirSync(d).join(', ') || '(kosong)'; } catch { return '(tidak ada)'; } };
// cadangan: salin program PostgreSQL yang sudah terpasang di komputer ini (bin, lib, share) bila unduhan/ekstrak gagal
function dariTerpasang() {
  const akar = [process.env.PG_SRC, ...['ProgramFiles', 'ProgramFiles(x86)'].map(k => process.env[k] && path.join(process.env[k], 'PostgreSQL')), 'C:\\Program Files\\PostgreSQL'].filter(Boolean);
  const kand = []; for (const a of akar) { if (fs.existsSync(path.join(a, 'bin', 'pg_ctl.exe'))) kand.push(a); else { try { for (const v of fs.readdirSync(a).sort((x, y) => Number(y) - Number(x))) kand.push(path.join(a, v)); } catch {} } }
  const src = kand.find(d => fs.existsSync(path.join(d, 'bin', 'pg_ctl.exe')) && fs.existsSync(path.join(d, 'share')));
  if (!src) return false;
  console.log('Memakai PostgreSQL yang sudah terpasang: ' + src); fs.rmSync(PGDIR, { recursive: true, force: true });
  for (const d of ['bin', 'lib', 'share']) if (fs.existsSync(path.join(src, d))) fs.cpSync(path.join(src, d), path.join(PGDIR, d), { recursive: true });
  return lengkap();
}
// ekstrak memakai alat bawaan Windows (tar/bsdtar, lalu PowerShell) — extract-zip bisa berhenti diam-diam di Node terbaru dan meninggalkan folder setengah jadi
function ekstrak(zip, dir) {
  const jalan = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'inherit', windowsHide: true, maxBuffer: 1 << 28 }); return true; } catch (e) { console.log(`  (${cmd} gagal: ${String(e.message).split('\n')[0]})`); return false; } };
  fs.rmSync(PGDIR, { recursive: true, force: true });
  if (jalan('tar', ['-xf', zip, '-C', dir]) && lengkapAwal()) return;
  fs.rmSync(PGDIR, { recursive: true, force: true });
  if (process.platform === 'win32' && jalan('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dir}' -Force`]) && lengkapAwal()) return;
  fs.rmSync(PGDIR, { recursive: true, force: true });
  return require('extract-zip')(zip, { dir: path.resolve(dir) });
}
const lengkapAwal = () => lengkap();
async function siapkan() {
  if (lengkap()) return console.log('PostgreSQL sudah ada di build/pgsql');
  if (fs.existsSync(PGDIR)) { console.log('Folder build/pgsql tidak lengkap (isi: ' + isi(PGDIR) + '); dibuat ulang.'); fs.rmSync(PGDIR, { recursive: true, force: true }); }
  fs.mkdirSync(OUT, { recursive: true });
  if (!fs.existsSync(ZIP)) { console.log('Mengunduh ' + URL_); await get(URL_, ZIP); }
  else console.log('Memakai zip yang sudah ada: ' + ZIP + ' (' + Math.round(fs.statSync(ZIP).size / 1048576) + ' MB)');
  console.log('Mengekstrak… (beberapa menit)'); await ekstrak(ZIP, OUT);
  for (const d of ['pgAdmin 4', 'StackBuilder', 'doc', 'include', 'symbols']) fs.rmSync(path.join(PGDIR, d), { recursive: true, force: true });   // ±400 MB → ±120 MB
  if (!lengkap()) { fs.rmSync(ZIP, { force: true }); throw new Error(`PostgreSQL tidak lengkap setelah ekstrak. Isi build/pgsql: ${isi(PGDIR)}; isi build/pgsql/bin: ${isi(path.join(PGDIR, 'bin'))}. Jika ada antivirus yang menghapus file .exe, kecualikan folder proyek ini lalu jalankan lagi (zip sudah dihapus, akan diunduh ulang).`); }
  console.log('PostgreSQL siap di build/pgsql');
}
let selesai = false;
process.on('exit', () => { if (!selesai) { console.error('⨯ Skrip berhenti sebelum selesai (build dihentikan).'); process.exitCode = 1; } });
siapkan().then(() => { selesai = true; }).catch(e => { console.error('⨯ ' + e.message); selesai = true; if (dariTerpasang()) return console.log('PostgreSQL siap di build/pgsql (dari yang terpasang)'); process.exit(1); });
