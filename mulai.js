// npm start: bila DATABASE_URL (atau .env / PGHOST dkk.) diisi → pakai PostgreSQL itu.
// Bila tidak → nyalakan PostgreSQL bawaan (paket @embedded-postgres, atau build/pgsql) di port 5434 dengan data di folder ./data/pgdata,
// sama seperti versi desktop. Tidak perlu memasang atau mengatur PostgreSQL.
'use strict';
const fs = require('fs'), path = require('path');
try { for (const ln of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) { const m = ln.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/i); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2'); } } catch {}
const pakaiLuar = process.env.DATABASE_URL || process.env.PGHOST || process.env.PGPASSWORD;
const gagal = e => { console.error('\nGagal memulai: ' + (e.message || e) + (e.tip ? '\n→ ' + e.tip : '') + '\n'); process.exit(1); };
if (pakaiLuar) { require('./server').start().catch(gagal); }
else (async () => {
  const plat = `${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;   // nama paket: windows-x64, linux-x64, darwin-arm64
  const kand = [process.env.PG_BIN, path.join(__dirname, 'build', 'pgsql', 'bin')];
  kand.push(path.join(__dirname, 'node_modules', '@embedded-postgres', plat, 'native', 'bin'));
  try { kand.push(path.join(path.dirname(require.resolve(`@embedded-postgres/${plat}/package.json`)), 'native', 'bin')); } catch {}
  const exe = process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl';
  const bin = kand.filter(Boolean).find(d => fs.existsSync(path.join(d, exe)));
  if (!bin) throw new Error(`PostgreSQL bawaan untuk ${plat} tidak ditemukan. Jalankan "npm install" lagi (paket @embedded-postgres/${plat} ikut terpasang), atau isi DATABASE_URL di file .env untuk memakai PostgreSQL Anda sendiri.`);
  if (process.platform !== 'win32') for (const f of fs.readdirSync(bin)) try { fs.chmodSync(path.join(bin, f), 0o755); } catch {}
  const { startPostgres } = require('./desktop/pg');
  const port = Number(process.env.KZ_PG_PORT) || 5434, pw = process.env.KZ_PG_PASSWORD || 'z4h1121234!';
  const dataDir = path.join(process.env.DATA_ROOT || __dirname, 'data', 'pgdata');
  console.log(`PostgreSQL bawaan: ${bin}\nData: ${dataDir} (port ${port})`);
  const pg = await startPostgres({ binDir: bin, dataDir, port, password: pw, log: m => console.log('[pg] ' + m) });
  process.env.DATABASE_URL = `postgres://postgres:${encodeURIComponent(pw)}@127.0.0.1:${port}`;
  let berhenti = false; const stop = async () => { if (berhenti) return; berhenti = true; console.log('\nMenghentikan database…'); await pg.stop(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('SIGHUP', stop);
  await require('./server').start();
  console.log('Tekan Ctrl+C untuk berhenti (database ikut dihentikan).');
})().catch(gagal);
