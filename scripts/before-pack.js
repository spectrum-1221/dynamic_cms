// Workaround bug app-builder node-dep-tree (--flatten): paket di root node_modules yang namanya berawalan
// sama dengan induknya (mis. call-bind-apply-helpers di bawah call-bind, side-channel-map di bawah side-channel,
// pg-pool di bawah pg) keliru dimasukkan ke conflictDependency alih-alih root node_modules, sehingga require() gagal.
const path = require('path');

function hoistFlatDeps(deps, appDir) {
  if (!Array.isArray(deps)) return deps;
  const topNm = path.resolve(appDir, 'node_modules');
  const seen = new Set(deps.map(d => d.name));
  const extra = [];
  const norm = p => path.resolve(p).toLowerCase();
  const clean = item => {
    if (!Array.isArray(item.conflictDependency)) return;
    const keep = [];
    for (const c of item.conflictDependency) {
      clean(c);
      if (norm(c.dir) === norm(path.join(topNm, c.name))) {
        if (!seen.has(c.name)) {
          seen.add(c.name);
          extra.push(c);
        }
      } else {
        keep.push(c);
      }
    }
    item.conflictDependency = keep.length ? keep : undefined;
  };
  for (const d of deps) clean(d);
  return deps.concat(extra);
}

exports.default = async ctx => {
  const info = ctx.packager?.info;
  if (!info || info._hoistPatched) return;
  info._hoistPatched = true;
  const appDir = info.appDir;
  const orig = info.getNodeDependencyInfo.bind(info);
  info.getNodeDependencyInfo = (platform, flatten = true) => {
    const lazy = orig(platform, flatten);
    if (!lazy._hoistWrapped) {
      lazy._hoistWrapped = true;
      if (typeof lazy.creator === 'function') {
        const origCreator = lazy.creator;
        lazy.creator = () => Promise.resolve(origCreator()).then(deps => hoistFlatDeps(deps, appDir));
      } else if (lazy.hasValue) {
        lazy._value = Promise.resolve(lazy._value).then(deps => hoistFlatDeps(deps, appDir));
      }
    }
    return lazy;
  };
};
