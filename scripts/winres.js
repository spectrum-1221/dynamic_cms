// Menyematkan ikon Zahir + info versi ke "Dynamic CMS.exe" tanpa wine/rcedit (murni JS, jalan di Windows/Linux/mac)
const fs = require('fs'), path = require('path');
module.exports = function tanam(exe) {
  const ResEdit = require('resedit');
  const ico = path.join(__dirname, '..', 'build-resources', 'icon.ico');
  const pkg = require('../package.json');
  const base = (pkg.version + '.0.0').split('.').slice(0, 3).map(n => parseInt(n, 10) || 0);
  const ver = [...base, Number(pkg.buildNumber) || 0];
  const verLabel = pkg.buildNumber ? `${pkg.version} (build ${pkg.buildNumber})` : pkg.version;
  const pe = ResEdit.NtExecutable.from(fs.readFileSync(exe)); const res = ResEdit.NtExecutableResource.from(pe);
  const icons = ResEdit.Data.IconFile.from(fs.readFileSync(ico)).icons.map(i => i.data);
  const grp = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries); const id = grp.length ? grp[0].id : 1, lang = grp.length ? grp[0].lang : 1033;
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, id, lang, icons);
  const vis = ResEdit.Resource.VersionInfo.fromEntries(res.entries); const vi = vis[0] || ResEdit.Resource.VersionInfo.createEmpty();
  vi.setFileVersion(ver[0], ver[1], ver[2], ver[3], 1033); vi.setProductVersion(ver[0], ver[1], ver[2], ver[3], 1033);
  vi.setStringValues({ lang: 1033, codepage: 1200 }, { ProductName: 'Dynamic CMS', FileDescription: 'Dynamic CMS — Contractor Management System', CompanyName: 'Dynamic CMS', OriginalFilename: 'Dynamic CMS.exe', InternalName: 'Dynamic CMS', FileVersion: verLabel, ProductVersion: verLabel });
  vi.outputToResourceEntries(res.entries); res.outputResource(pe);
  fs.writeFileSync(exe, Buffer.from(pe.generate()));
};
if (require.main === module) { module.exports(process.argv[2]); console.log('ikon ditanam'); }
