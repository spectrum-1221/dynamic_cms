// Pembuat .xlsx minimal untuk uji (zip tanpa kompresi, CRC diisi 0: pembaca impor.js tidak memeriksa CRC).
'use strict';
function zip(files) {
  const lokal = [], pusat = []; let off = 0;
  for (const [nama, isi] of Object.entries(files)) {
    const n = Buffer.from(nama), d = Buffer.from(isi);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    lokal.push(h, n, d);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    pusat.push(c, n); off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(pusat), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(pusat.length / 2, 8); e.writeUInt16LE(pusat.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...lokal, cd, e]);
}
const xe = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function buatXlsx(rows) {
  const ss = []; const idx = s => { let i = ss.indexOf(s); if (i < 0) { ss.push(s); i = ss.length - 1; } return i; };
  const kol = i => String.fromCharCode(65 + i);
  const sheet = rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => typeof v === 'number' ? `<c r="${kol(x)}${y + 1}"><v>${v}</v></c>` : `<c r="${kol(x)}${y + 1}" t="s"><v>${idx(String(v))}</v></c>`).join('')}</row>`).join('');
  return zip({
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="RAB" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<sst>${ss.map(s => `<si><t>${xe(s)}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
  });
}
module.exports = { buatXlsx, zip };
