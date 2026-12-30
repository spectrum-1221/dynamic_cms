// Membuat pasangan kunci lisensi baru (Ed25519) untuk Dynamic CMS. Jalankan SEKALI di komputer vendor:  npm run kunci
// - keys/license-private.pem : kunci privat untuk Generator Lisensi. RAHASIA: jangan dikirim / di-commit (sudah di .gitignore).
// - lisensi.js               : kunci publik di dalamnya diganti otomatis. File ini perlu di-commit & aplikasi CMS di-build/di-update ulang.
// Akibat: semua kode lisensi yang dibuat dengan kunci lama tidak sah lagi dan perlu dibuat ulang.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const KEYS = path.join(ROOT, 'keys');
const PRIV = path.join(KEYS, 'license-private.pem');
const PUB = path.join(KEYS, 'license-public.pem');
const LIS = path.join(ROOT, 'lisensi.js');

if (fs.existsSync(PRIV) && !process.argv.includes('--paksa')) {
  console.error(`Kunci privat sudah ada: ${PRIV}\nTidak dibuat ulang supaya kode lisensi yang sudah terbit tetap sah.\nBila memang ingin mengganti kunci (semua kode lama jadi tidak sah), jalankan:  npm run kunci -- --paksa`);
  process.exit(1);
}
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
fs.mkdirSync(KEYS, { recursive: true });
if (fs.existsSync(PRIV)) fs.copyFileSync(PRIV, PRIV + '.lama-' + Date.now());
fs.writeFileSync(PRIV, privateKey, { mode: 0o600 });
fs.writeFileSync(PUB, publicKey);

const src = fs.readFileSync(LIS, 'utf8');
const pola = /const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----`;/;
if (!pola.test(src)) { console.error('Tidak menemukan PUBLIC_KEY_PEM di lisensi.js. Kunci publik ada di ' + PUB + '; salin manual ke lisensi.js.'); process.exit(1); }
fs.writeFileSync(LIS, src.replace(pola, 'const PUBLIC_KEY_PEM = `' + publicKey.trim() + '`;'));

// uji cepat: tanda tangan dengan kunci privat baru harus lolos verifikasi kunci publik baru
delete require.cache[require.resolve(LIS)];
const L = require(LIS);
const uji = L.sign({ klien: 'Uji', paket: 'Pro', device: '*' }, privateKey);
if (!L.verify(uji, L.PUBLIC_KEY_PEM, L.deviceId()).valid) { console.error('Uji tanda tangan gagal.'); process.exit(1); }

console.log(`
Kunci lisensi baru dibuat.
  Kunci privat : ${PRIV}
  Kunci publik : ${PUB} (juga sudah ditanam di lisensi.js)

Langkah berikutnya:
  1. SIMPAN CADANGAN keys\\license-private.pem di tempat aman (flashdisk / password manager). Kalau hilang, semua lisensi harus dibuat ulang.
  2. Commit & push lisensi.js (kunci privat TIDAK ikut karena ada di .gitignore), lalu update aplikasi CMS di komputer klien.
  3. Buat Generator Lisensi: npm run build:lisensi   (atau klik "Generator Lisensi.bat")
  4. Kode lisensi lama tidak sah lagi: buat ulang kodenya untuk tiap data CMS dan tempel di Pengaturan > Langganan.
`);
