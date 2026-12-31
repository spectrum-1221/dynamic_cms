// Generator Kode Lisensi / Langganan Dynamic CMS (untuk vendor/administrator).
// Contoh:
//   npm run lisensi -- --klien "PT Sinar Konstruksi" --paket Pro --hari 365 --device DCMS-A1B2-C3D4-E5F6 --data DATA-7K2P-Q9MX --nama-data "PT Sinar" --user 15
// Atau jalankan "npm run lisensi" tanpa argumen untuk mode interaktif.
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const LIS = require('../lisensi');

const PRIV_FILE = path.join(__dirname, '..', 'keys', 'license-private.pem');
const LOG_FILE = path.join(__dirname, '..', 'keys', 'issued-licenses.jsonl');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
}

function addDays(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function main() {
  if (!fs.existsSync(PRIV_FILE)) {
    console.error('Private key tidak ditemukan di:', PRIV_FILE);
    process.exit(1);
  }
  const privPem = fs.readFileSync(PRIV_FILE, 'utf8');
  let klien = arg('klien'), paket = arg('paket'), device = arg('device'), hari = arg('hari'), berlaku = arg('berlaku'), data = arg('data'), namaData = arg('nama-data'), user = arg('user'), catatan = arg('catatan');

  if (!klien) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q, def = '') => new Promise(ok => rl.question(def ? `${q} [${def}]: ` : `${q}: `, v => ok(v.trim() || def)));
    console.log('\n=== Generator Lisensi Langganan Dynamic CMS ===');
    klien = await ask('Nama Klien / Perusahaan');
    if (!klien) { console.error('Nama klien wajib diisi.'); rl.close(); process.exit(1); }
    paket = await ask('Nama Paket (Starter / Pro / Enterprise)', 'Pro');
    device = await ask('ID Perangkat Klien (atau * untuk semua perangkat)', '*');
    hari = await ask('Masa aktif dalam hari (0 = selamanya)', '365');
    data = await ask('ID Data CMS klien (DATA-XXXX-XXXX, kosong = semua data di perangkat itu)', '');
    namaData = data ? await ask('Nama Data CMS (untuk catatan)', '') : '';
    user = await ask('Maksimal Pengguna aktif (0 = tak terbatas)', '15');
    catatan = await ask('Catatan (opsional)', '');
    rl.close();
  }

  if (data && !/^DATA-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(String(data).trim())) { console.error('ID Data harus berformat DATA-XXXX-XXXX.'); process.exit(1); }
  const nHari = hari != null ? Math.trunc(Number(hari) || 0) : null;
  if (!berlaku && nHari && nHari > 0) berlaku = addDays(nHari);
  const id = 'LIC-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const payload = {
    id,
    klien,
    paket: paket || 'Pro',
    device: device || '*',
    terbit: LIS.todayIso(),
    berlaku: berlaku || null,
    maxRuang: 0,
    ...(data ? { data: String(data).trim().toUpperCase(), namaData: namaData || '' } : {}),
    maxUser: Math.max(0, Math.trunc(Number(user ?? 15) || 0)),
    catatan: catatan || '',
  };

  const kode = LIS.sign(payload, privPem);
  fs.appendFileSync(LOG_FILE, JSON.stringify({ ...payload, kode }) + '\n', 'utf8');

  console.log('\nLisensi berhasil dibuat:');
  console.log(`  ID         : ${payload.id}`);
  console.log(`  Klien      : ${payload.klien}`);
  console.log(`  Paket      : ${payload.paket}`);
  console.log(`  Perangkat  : ${payload.device}`);
  console.log(`  Berlaku    : ${payload.berlaku || 'Selamanya'}`);
  console.log(`  Data CMS   : ${payload.data ? payload.data + (payload.namaData ? ' (' + payload.namaData + ')' : '') : 'Semua data di perangkat itu'}`);
  console.log(`  Maks User  : ${payload.maxUser || 'Tak terbatas'}`);
  console.log('\n--- KODE LISENSI (salin dan kirim ke klien) ---');
  console.log(kode);
  console.log('-------------------------------------------------\n');
}

main().catch(e => { console.error(e); process.exit(1); });
