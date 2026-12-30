// Naikkan nomor build otomatis di package.json sebelum mengemas .exe agar setiap build punya nama & tanda build unik.
'use strict';
const fs = require('fs'), path = require('path');
const file = path.join(__dirname, '..', 'package.json');
const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
const next = (Number(pkg.buildNumber) || 0) + 1;
pkg.buildNumber = next;
pkg.build = pkg.build || {};
pkg.build.nsis = pkg.build.nsis || {};
pkg.build.nsis.artifactName = `\${productName} Setup \${version}-build.${next}.\${ext}`;
fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
console.log(`Build #${next} → ${pkg.build.productName || pkg.name} Setup ${pkg.version}-build.${next}.exe`);
