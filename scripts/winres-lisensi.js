const fs = require('fs'), path = require('path');
exports.default = async ctx => {
  if (ctx.electronPlatformName !== 'win32') return;
  const exe = path.join(ctx.appOutDir, ctx.packager.appInfo.productFilename + '.exe');
  try {
    const ResEdit = require('resedit');
    const ico = path.join(__dirname, '..', 'build-resources', 'icon.ico');
    const pkg = require('../package.json');
    const base = (pkg.version + '.0.0').split('.').slice(0, 3).map(n => parseInt(n, 10) || 0);
    const ver = [...base, Number(pkg.buildNumber) || 0];
    const pe = ResEdit.NtExecutable.from(fs.readFileSync(exe));
    const res = ResEdit.NtExecutableResource.from(pe);
    const icons = ResEdit.Data.IconFile.from(fs.readFileSync(ico)).icons.map(i => i.data);
    const grp = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
    const id = grp.length ? grp[0].id : 1, lang = grp.length ? grp[0].lang : 1033;
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, id, lang, icons);
    const vis = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
    const vi = vis[0] || ResEdit.Resource.VersionInfo.createEmpty();
    vi.setFileVersion(ver[0], ver[1], ver[2], ver[3], 1033);
    vi.setProductVersion(ver[0], ver[1], ver[2], ver[3], 1033);
    vi.setStringValues({ lang: 1033, codepage: 1200 }, {
      ProductName: 'Generator Lisensi Dynamic CMS',
      FileDescription: 'Vendor License Generator — Dynamic CMS',
      CompanyName: 'Dynamic CMS',
      OriginalFilename: 'Generator Lisensi Dynamic CMS.exe',
      InternalName: 'Generator Lisensi Dynamic CMS',
      FileVersion: pkg.version,
      ProductVersion: pkg.version,
    });
    vi.outputToResourceEntries(res.entries);
    res.outputResource(pe);
    fs.writeFileSync(exe, Buffer.from(pe.generate()));
    console.log('  • ikon & metadata .exe generator lisensi ditanam');
  } catch (e) {
    console.warn('  • peringatan ikon:', e.message || e);
  }
};
