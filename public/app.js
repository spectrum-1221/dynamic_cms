'use strict';
/* Dynamic CMS — antarmuka. Data CMS di PostgreSQL server; token Zahir hanya di sessionStorage browser ini. */
const { MODUL, LAPORAN } = window.CMS;
const RULES = window.CMS_RULES;
const boleh = (m, a = 'lihat') => !S.boot?.pengguna?.hak || !RULES || RULES.punya(S.boot.pengguna.hak, m, a);
const navMod = k => k === 'users' ? 'settings' : k;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const N = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const angka = v => N(v).toLocaleString('id-ID', { maximumFractionDigits: 2 });
const rp = v => 'Rp ' + (Math.round(N(v) * 100) / 100).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const debounce = (fn, ms = 150) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* ---------- isian angka dengan pemisah ribuan & desimal format Indonesia (1.250.000,50) ----------
   Semua <input type="number"> otomatis diubah menjadi isian teks berformat. Properti .value tetap mengembalikan angka
   mentah ("1250000.5"), jadi kode lain tidak perlu berubah; mengisi .value = 65000 menampilkan "65.000". */
const VAL = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
const angkaMentah = t => { t = String(t ?? '').trim(); if (!t) return ''; const neg = /^-/.test(t); t = t.replace(/[^\d,]/g, ''); const i = t.indexOf(','); if (i >= 0) t = t.slice(0, i).replace(/,/g, '') + '.' + t.slice(i + 1).replace(/,/g, ''); if (t === '' || t === '.') return neg ? '-' : ''; return (neg ? '-' : '') + t.replace(/^0+(?=\d)/, ''); };
const angkaTampil = (raw, ketik = false) => {
  const s = String(raw ?? ''); if (s === '' || s === '-') return s; const neg = s.startsWith('-'); const [i, d] = s.replace('-', '').split('.');
  const ribu = (i || '0').replace(/\B(?=(\d{3})+(?!\d))/g, '.'); return (neg ? '-' : '') + ribu + (d !== undefined && (d !== '' || ketik) ? ',' + d : '');
};
function jadikanAngka(el) {
  if (el.dataset.angka) return; el.dataset.angka = '1';
  const awal = VAL.get.call(el); el.type = 'text'; el.inputMode = 'decimal'; el.autocomplete = 'off'; el.classList.add('in-angka');
  Object.defineProperty(el, 'value', { configurable: true, get() { const r = angkaMentah(VAL.get.call(this)); return r === '-' ? '' : r; }, set(v) { const n = v === '' || v == null ? '' : String(v).includes(',') ? angkaMentah(v) : String(Number(v)) === 'NaN' ? angkaMentah(v) : String(v); VAL.set.call(this, angkaTampil(n)); } });
  el.value = awal;
}
document.addEventListener('input', e => {
  const el = e.target; if (!el.dataset || !el.dataset.angka) return;
  const teks = VAL.get.call(el), pos = el.selectionStart ?? teks.length;
  const sebelum = teks.slice(0, pos).replace(/[^\d,-]/g, '').length;             // jumlah karakter bermakna sebelum kursor
  const baru = angkaTampil(angkaMentah(teks), /,\d*$/.test(teks.replace(/[^\d,]/g, '')) && teks.includes(','));
  VAL.set.call(el, baru);
  let n = 0, p2 = 0; while (p2 < baru.length && n < sebelum) { if (/[\d,-]/.test(baru[p2])) n++; p2++; }
  try { el.setSelectionRange(p2, p2); } catch {}
}, true);
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches?.('input[type=number]')) jadikanAngka(n); n.querySelectorAll?.('input[type=number]').forEach(jadikanAngka); } }).observe(document.documentElement, { childList: true, subtree: true });
document.querySelectorAll('input[type=number]').forEach(jadikanAngka);

/* ---------- dropdown modern: semua <select> dan isian dengan daftar saran (datalist) ----------
   <select> asli tetap ada (tersembunyi) sebagai sumber nilai, jadi .value dan event "change" tetap bekerja.
   Daftar pilihan tampil di "top layer" (Popover API) sehingga juga muncul di atas dialog. */
const DD = { el: null, anchor: null, items: [], aktif: 0, onPick: null, auto: false, q: '' };
const CHEV = '<svg class="dd-chev" viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg>';
function ddEl() {
  if (DD.el) return DD.el;
  const d = document.createElement('div'); d.id = 'dd'; d.className = 'dd-pop'; d.setAttribute('popover', 'manual'); d.setAttribute('role', 'listbox');
  document.body.appendChild(d); DD.el = d;
  d.addEventListener('pointerdown', e => { if (!e.target.closest('.dd-q')) e.preventDefault(); });   // jangan curi fokus dari isian
  d.addEventListener('click', e => { const o = e.target.closest('.dd-o'); if (o) pilihDD(+o.dataset.i); });
  d.addEventListener('mousemove', e => { const o = e.target.closest('.dd-o'); if (o && +o.dataset.i !== DD.aktif) sorotDD(+o.dataset.i, false); });
  d.addEventListener('input', e => { if (e.target.classList.contains('dd-q')) { DD.q = e.target.value.trim().toLowerCase(); DD.aktif = 0; isiDD(); } });
  d.addEventListener('keydown', e => kunciDD(e));
  return d;
}
// dialog modal membuat elemen di luarnya inert (tidak bisa digulir/diklik), jadi popover ditaruh di dalam dialog yang sedang terbuka
const tuanPopover = el => { const host = [...document.querySelectorAll('dialog[open]')].pop() || document.body; if (el.parentNode !== host) { try { if (el.matches(':popover-open')) el.hidePopover(); } catch {} host.appendChild(el); } };
// dialog ditutup: kembalikan notifikasi yang masih tampil ke halaman supaya tidak ikut hilang
document.addEventListener('close', e => { const t = $('#toast'); if (e.target.contains?.(t)) { const tampil = t.classList.contains('show'); document.body.appendChild(t); if (tampil) try { t.showPopover(); } catch {} } if (DD.el && e.target.contains?.(DD.el)) { tutupDD(); document.body.appendChild(DD.el); } }, true);
const tampilDD = () => { const d = ddEl(); tuanPopover(d); try { if (!d.matches(':popover-open')) d.showPopover(); else { d.hidePopover(); d.showPopover(); } } catch { d.classList.add('dd-fallback'); } };
function tutupDD() { const d = DD.el; if (!d) return; try { if (d.matches(':popover-open')) d.hidePopover(); } catch {} d.classList.remove('dd-fallback'); if (DD.anchor) DD.anchor.classList.remove('dd-open'); DD.anchor = null; }
function posisiDD() {
  const d = DD.el, a = DD.anchor; if (!d || !a) return; const r = a.getBoundingClientRect(); const lebar = Math.max(r.width, 220);
  d.style.width = Math.min(lebar, innerWidth - 16) + 'px'; d.style.left = Math.max(8, Math.min(r.left, innerWidth - lebar - 8)) + 'px';
  const bawah = innerHeight - r.bottom, tinggi = Math.min(d.scrollHeight, 340);
  if (bawah < tinggi + 12 && r.top > bawah) { d.style.top = ''; d.style.bottom = (innerHeight - r.top + 6) + 'px'; d.style.maxHeight = Math.min(340, r.top - 12) + 'px'; }
  else { d.style.bottom = ''; d.style.top = (r.bottom + 6) + 'px'; d.style.maxHeight = Math.min(340, bawah - 12) + 'px'; }
}
function itemDD() { const q = DD.auto ? String(VAL.get.call(DD.anchor) || '').trim().toLowerCase() : DD.q; return DD.items.filter(x => !q || (x.v + ' ' + x.l).toLowerCase().includes(q)); }
function isiDD() {
  const d = ddEl(); const daftar = itemDD(); DD.lihat = daftar; if (DD.aktif >= daftar.length) DD.aktif = 0;
  const q = DD.auto ? '' : DD.q;
  const cari = !DD.auto && DD.items.length > 7 ? `<div class="dd-s"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg><input class="dd-q" placeholder="Cari…" value="${esc(q)}" aria-label="Cari pilihan"></div>` : '';
  const ul = daftar.length ? daftar.slice(0, 200).map((x, i) => `<button type="button" class="dd-o${i === DD.aktif ? ' on' : ''}${x.v === DD.kini ? ' pilih' : ''}" data-i="${i}" role="option" aria-selected="${x.v === DD.kini}"><span class="dd-t"><b>${esc(x.t || x.v || '—')}</b>${x.l && x.l !== x.t ? `<small>${esc(x.l)}</small>` : ''}</span><svg class="dd-ck" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>`).join('')
    : `<div class="dd-kosong">${DD.items.length ? 'Tidak ada yang cocok' : 'Belum ada pilihan'}</div>`;
  const keepQ = d.querySelector('.dd-q') && document.activeElement === d.querySelector('.dd-q');
  const posQ = keepQ ? d.querySelector('.dd-q').selectionStart : null;
  d.innerHTML = cari + `<div class="dd-l">${ul}</div>`;
  if (keepQ) { const qi = d.querySelector('.dd-q'); qi.focus(); qi.setSelectionRange(posQ, posQ); }
  posisiDD();
}
function sorotDD(i, gulir = true) { const n = (DD.lihat || []).length; if (!n) return; DD.aktif = (i + n) % n; for (const o of DD.el.querySelectorAll('.dd-o')) { const on = +o.dataset.i === DD.aktif; o.classList.toggle('on', on); if (on && gulir) o.scrollIntoView({ block: 'nearest' }); } }
function pilihDD(i) { const x = (DD.lihat || [])[i]; const f = DD.onPick; const a = DD.anchor; tutupDD(); if (x && f) f(x.v); if (a && !DD.auto) a.focus(); }
function kunciDD(e) {
  if (!DD.anchor) return false;
  if (e.key === 'ArrowDown') { e.preventDefault(); sorotDD(DD.aktif + 1); return true; }
  if (e.key === 'ArrowUp') { e.preventDefault(); sorotDD(DD.aktif - 1); return true; }
  if (e.key === 'Enter' && (DD.lihat || []).length) { e.preventDefault(); e.stopPropagation(); pilihDD(DD.aktif); return true; }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const a = DD.anchor; tutupDD(); a?.focus(); return true; }
  if (e.key === 'Tab') tutupDD();
  return false;
}
function bukaDD(anchor, items, kini, onPick, auto = false) {
  if (DD.anchor && DD.anchor !== anchor) DD.anchor.classList.remove('dd-open');
  Object.assign(DD, { anchor, items, kini, onPick, auto, q: '', aktif: Math.max(0, auto ? 0 : items.findIndex(x => x.v === kini)) });
  anchor.classList.add('dd-open'); tampilDD(); isiDD(); if (!auto) { sorotDD(DD.aktif); setTimeout(() => DD.el.querySelector('.dd-q')?.focus(), 0); }
}
document.addEventListener('pointerdown', e => { if (DD.anchor && !e.target.closest('#dd') && e.target !== DD.anchor && !DD.anchor.contains(e.target)) tutupDD(); }, true);
addEventListener('resize', () => DD.anchor && posisiDD()); document.addEventListener('scroll', e => { if (DD.anchor && !(e.target.closest && e.target.closest('#dd'))) posisiDD(); }, true);

function jadikanSelect(sel) {
  if (sel.dataset.dd || sel.multiple) return; sel.dataset.dd = '1';
  const w = document.createElement('span'); w.className = 'dd-wrap' + (sel.classList.contains('s') ? ' dd-kecil' : '');
  sel.parentNode.insertBefore(w, sel); w.appendChild(sel); sel.classList.add('dd-native'); sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');
  const b = document.createElement('button'); b.type = 'button'; b.className = 'dd-btn'; b.innerHTML = `<span class="dd-lbl"></span>${CHEV}`; w.appendChild(b);
  if (sel.id) b.setAttribute('aria-label', (sel.closest('label,.f')?.querySelector('span')?.textContent || sel.id).replace('*', '').trim());
  const upd = () => { const o = sel.options[sel.selectedIndex]; b.querySelector('.dd-lbl').textContent = o ? o.text : ''; b.classList.toggle('ph', !sel.value); b.disabled = sel.disabled; };
  const VS = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(sel, 'value', { configurable: true, get() { return VS.get.call(this); }, set(v) { VS.set.call(this, v); upd(); } });
  sel.addEventListener('change', upd); new MutationObserver(upd).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  b.addEventListener('click', () => {
    if (DD.anchor === b) return tutupDD();
    const items = [...sel.options].map(o => ({ v: o.value, t: o.text, l: '' }));
    bukaDD(b, items, sel.value, v => { if (v === sel.value) return; VS.set.call(sel, v); upd(); sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); });
  });
  b.addEventListener('keydown', e => { if (DD.anchor === b && kunciDD(e)) return; if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key) && DD.anchor !== b) { e.preventDefault(); b.click(); } });
  if (perluCariSel(sel)) {   // kaca pembesar untuk pilihan proyek, RAB, gudang, dll.
    w.classList.add('dd-sel-cari'); const c = document.createElement('button'); c.type = 'button'; c.className = 'dd-cari'; c.tabIndex = -1; c.title = 'Cari (F2)'; c.setAttribute('aria-label', 'Cari ' + judulCari(sel));
    c.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>'; w.appendChild(c);
    const cari = () => { if (sel.disabled) return; tutupDD();
      const items = [...sel.options].filter(o => o.value !== '').map(o => { const tx = o.text, k = tx.indexOf(' — '); return k > 0 ? { v: o.value, t: tx.slice(0, k), l: tx.slice(k + 3) } : { v: o.value, t: tx, l: '' }; });
      bukaCari(sel, items, { kini: sel.value, fokus: b, pakai: v => { if (v === sel.value) return; VS.set.call(sel, v); upd(); sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); } }); };
    c.addEventListener('pointerdown', e => e.preventDefault()); c.addEventListener('click', cari);
    b.addEventListener('keydown', e => { if (e.key === 'F2') { e.preventDefault(); cari(); } });
  }
  upd();
}
// select yang diberi kaca pembesar: pilihan master (proyek, RAB, gudang, tender, PR, kelompok, satuan, …) atau yang pilihannya banyak; tidak untuk select kecil di dalam baris tabel
const ID_CARI = /^(cP|dP|fp|fg|flP|jjProyek|kvP|tPR|tProj|rProj|tRab|gRab|pjParent|pjTender|kgSalin|pdKel|pdSat|pdSatL|rvPilih)$/;
function perluCariSel(sel) {
  if ('nocari' in sel.dataset || sel.closest('td')) return false;
  if (ID_CARI.test(sel.id || '')) return true;
  const teks = [sel.name, sel.getAttribute('aria-label'), sel.closest('label,.f')?.querySelector(':scope > span')?.textContent].filter(Boolean).join(' ');
  return /proyek|project|\brab\b|gudang|warehouse|tender|pemasok|vendor|pelanggan|customer|karyawan|akun|kelompok|barang|produk|subkon|\bspk\b|\bpo\b|\bpr\b/i.test(teks) || sel.options.length > 10;
}
function jadikanAuto(inp) {
  if (inp.dataset.dl) return; const id = inp.getAttribute('list'); if (!id) return;
  inp.dataset.dl = id; inp.removeAttribute('list'); inp.setAttribute('autocomplete', 'off'); inp.setAttribute('role', 'combobox'); inp.setAttribute('aria-autocomplete', 'list');
  const w = document.createElement('span'); w.className = 'dd-wrap dd-auto'; inp.parentNode.insertBefore(w, inp); w.appendChild(inp);
  const ch = document.createElement('span'); ch.className = 'dd-ikon'; ch.innerHTML = CHEV; w.appendChild(ch);
  const daftar = () => [...(document.getElementById(id)?.options || [])].map(o => ({ v: o.value, t: o.value, l: o.textContent.trim() }));
  const buka = () => { if (inp.disabled || inp.readOnly) return; bukaDD(inp, daftar(), inp.value, v => { VAL.set.call(inp, v); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); }, true); };
  inp.addEventListener('focus', buka); inp.addEventListener('click', () => { if (DD.anchor !== inp) buka(); });
  inp.addEventListener('input', () => { if (DD.anchor === inp) { DD.items = daftar(); DD.aktif = 0; isiDD(); } else if (document.activeElement === inp) buka(); });
  inp.addEventListener('keydown', e => { if (DD.anchor === inp) kunciDD(e); else if (e.key === 'ArrowDown') { e.preventDefault(); buka(); } });
  inp.addEventListener('blur', () => setTimeout(() => { if (DD.anchor === inp && document.activeElement !== inp) tutupDD(); }, 120));
  // tombol kaca pembesar: buka jendela pencarian (selain dropdown) — tidak dipasang bila kolom sudah punya tombol pilih sendiri atau berada di bilah filter
  if (!inp.closest('.pick')?.querySelector('.pick-btn') && !inp.closest('.tools') && !('nocari' in inp.dataset)) {
    w.classList.add('dd-ada-cari'); const b = document.createElement('button'); b.type = 'button'; b.className = 'dd-cari'; b.tabIndex = -1;
    b.title = 'Cari (F2)'; b.setAttribute('aria-label', 'Cari ' + judulCari(inp)); b.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>';
    b.addEventListener('pointerdown', e => e.preventDefault());
    const cari = () => { if (inp.disabled || inp.readOnly) return; tutupDD(); bukaCari(inp, daftar(), { kini: String(VAL.get.call(inp) || ''), bebas: true,
      pakai: v => { VAL.set.call(inp, v); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); setTimeout(tutupDD, 0); } }); };
    b.addEventListener('click', cari); inp.addEventListener('keydown', e => { if (e.key === 'F2') { e.preventDefault(); cari(); } });
    w.appendChild(b);
  }
}
// judul jendela pencarian: label isian, judul kolom tabel, atau placeholder
// label pilihan RAB: "RAB-0001 — Struktur lantai 1–3 · PRJ-A Gedung A" (nama RAB = keterangan; kosong → nama proyek).
// Pemisah " — " membuat jendela kaca pembesar menampilkan nomor RAB dan namanya di dua kolom.
function labelRab(d) {
  const kode = d.rabNo || d.kode, pj = (S.rows.project || []).find(p => p.projectCode === d.projectCode);
  const nama = (d.description || '').trim() || (pj ? 'RAB ' + pj.projectName : '(tanpa nama)');
  return `${kode} — ${nama} · ${d.projectCode || ''}${pj && (d.description || '').trim() ? ' ' + pj.projectName : ''}`;
}
function judulCari(inp) {
  const aria = inp.tagName === 'SELECT' && inp.getAttribute('aria-label'); if (aria) return aria.replace(/^(Pilih|Filter)\s+/i, '');
  const lbl = inp.closest('label,.f')?.querySelector(':scope > span')?.textContent; if (lbl) return lbl.replace('*', '').trim();
  const td = inp.closest('td'), th = td && td.closest('table')?.tHead?.rows[0]?.cells[td.cellIndex]?.textContent; if (th && th.trim()) return th.trim();
  return (inp.placeholder || 'pilihan').replace(/^(Cari|Ketik atau pilih|Pilih)\s+/i, '');
}
/* ---------- jendela pencarian (kaca pembesar) untuk isian berdaftar ---------- */
const CARI = { el: null, inp: null, items: [], lihat: [], aktif: 0, opt: {} };
function cariEl() {
  if (CARI.el) return CARI.el;
  const d = document.createElement('dialog'); d.className = 'dlg cari-dlg'; d.innerHTML = `<div class="dlg-h"><h3 class="cari-j">Cari</h3><button class="icon-btn" type="button" data-tutup aria-label="Tutup"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <div class="cari-q"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg><input type="search" autocomplete="off" placeholder="Ketik kode atau nama, boleh beberapa kata" aria-label="Kata pencarian"><span class="cari-n muted small"></span></div>
    <div class="cari-b"><table class="tbl cari-t"><thead><tr><th>Pilihan</th><th>Keterangan</th></tr></thead><tbody></tbody></table></div>
    <div class="dlg-f"><span class="muted small cari-tip">↑ ↓ pilih baris · Enter gunakan · Esc tutup</span><button class="btn ghost" type="button" data-tutup>Batal</button><button class="btn primary" type="button" data-pakai>Gunakan</button></div>`;
  document.body.appendChild(d); CARI.el = d;
  const q = d.querySelector('.cari-q input');
  q.addEventListener('input', () => { CARI.aktif = 0; isiCari(); });
  q.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sorotCari(CARI.aktif + (e.key === 'ArrowDown' ? 1 : -1)); }
    else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); sorotCari(CARI.aktif + (e.key === 'PageDown' ? 10 : -10), true); }
    else if (e.key === 'Enter') { e.preventDefault(); pakaiCari(CARI.aktif); } });
  d.addEventListener('click', e => { if (e.target.closest('[data-tutup]')) return d.close(); if (e.target.closest('[data-pakai]')) return pakaiCari(CARI.aktif);
    const tr = e.target.closest('tr[data-i]'); if (tr) { if (e.detail > 1 || CARI.aktif === +tr.dataset.i) pakaiCari(+tr.dataset.i); else sorotCari(+tr.dataset.i); } });
  d.addEventListener('close', () => { const a = CARI.inp; CARI.inp = null; if (a && document.contains(a)) a.focus({ preventScroll: true }); });
  return d;
}
function isiCari() {
  const d = CARI.el, kata = d.querySelector('.cari-q input').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const daftar = CARI.items.filter(x => { const t = ((x.t || x.v) + ' ' + x.v + ' ' + x.l).toLowerCase(); return kata.every(k => t.includes(k)); }); CARI.lihat = daftar;
  const MAKS = 300; if (CARI.aktif >= daftar.length) CARI.aktif = 0;
  const kini = CARI.opt.kini ?? '';
  d.querySelector('.cari-n').textContent = !CARI.items.length ? '' : daftar.length > MAKS ? `${angka(MAKS)} dari ${angka(daftar.length)} — persempit kata pencarian` : `${angka(daftar.length)} dari ${angka(CARI.items.length)}`;
  d.querySelector('tbody').innerHTML = daftar.length ? daftar.slice(0, MAKS).map((x, i) => `<tr data-i="${i}" class="${i === CARI.aktif ? 'on' : ''}${x.v === kini ? ' pilih' : ''}" aria-selected="${i === CARI.aktif}"><td><b>${esc(x.t || x.v)}</b></td><td>${esc(x.l && x.l !== (x.t || x.v) ? x.l : '')}</td></tr>`).join('')
    : `<tr><td colspan="2" class="cari-kosong">${CARI.items.length ? 'Tidak ada yang cocok. Coba kata lain atau lebih pendek.' : 'Belum ada pilihan untuk kolom ini.'}</td></tr>`;
  d.querySelector('[data-pakai]').disabled = !daftar.length;
  d.querySelector('tbody tr.on')?.scrollIntoView({ block: 'nearest' });
}
function sorotCari(i, jepit = false) { const n = Math.min(CARI.lihat.length, 300); if (!n) return; CARI.aktif = jepit ? Math.max(0, Math.min(n - 1, i)) : (i + n) % n;
  for (const tr of CARI.el.querySelectorAll('tbody tr[data-i]')) { const on = +tr.dataset.i === CARI.aktif; tr.classList.toggle('on', on); tr.setAttribute('aria-selected', String(on)); if (on) tr.scrollIntoView({ block: 'nearest' }); } }
function pakaiCari(i) { const x = CARI.lihat[i], f = CARI.opt.pakai; if (!x || !CARI.inp) return; CARI.el.close(); if (f) f(x.v); }
// buka jendela pencarian; opt: { kini: nilai sekarang, pakai(v): saat dipilih, fokus: elemen yang difokuskan kembali, bebas: teks ketikan boleh jadi kata cari }
function bukaCari(inp, items, opt = {}) {
  const d = cariEl(); CARI.inp = opt.fokus || inp; CARI.items = items; CARI.opt = opt; const kini = opt.kini ?? '';
  d.querySelector('.cari-j').textContent = 'Cari ' + judulCari(inp).split(/\s+/).map(w => /^[A-Z0-9./-]{2,}$/.test(w) ? w : w.toLowerCase()).join(' ');   // singkatan (RAB, PR, PO) tetap huruf besar
  const q = d.querySelector('.cari-q input'); q.value = opt.bebas && kini && !items.some(x => x.v === kini) ? kini : '';   // teks yang sudah diketik (belum cocok) langsung jadi kata pencarian
  CARI.aktif = 0; isiCari(); const j = CARI.lihat.findIndex(x => x.v === kini); if (j > 0) sorotCari(j, true);
  if (!d.open) d.showModal(); q.focus();
}
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) {
  if (n.matches?.('select')) jadikanSelect(n); n.querySelectorAll?.('select').forEach(jadikanSelect);
  if (n.matches?.('input[list]')) jadikanAuto(n); n.querySelectorAll?.('input[list]').forEach(jadikanAuto);
} }).observe(document.documentElement, { childList: true, subtree: true });
document.querySelectorAll('select').forEach(jadikanSelect); document.querySelectorAll('input[list]').forEach(jadikanAuto);
const rpPendek = v => { const n = N(v), a = Math.abs(n); return a >= 1e12 ? 'Rp ' + (n / 1e12).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' T' : a >= 1e9 ? 'Rp ' + (n / 1e9).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' M' : a >= 1e6 ? 'Rp ' + (n / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' jt' : rp(n); };
const tgl = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : ''; };
const waktu = d => d ? new Date(d).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const hariIni = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
// notifikasi selalu tampil paling depan, juga di atas dialog yang sedang terbuka (memakai "top layer" lewat Popover API)
// notifikasi di kanan atas: hijau (berhasil), merah (galat), kuning (peringatan), biru (info). Jenis ditebak dari isi pesan bila tidak diberikan.
const jenisToast = m => /overbudget|peringatan|perlu konfirmasi|approval khusus/i.test(m) ? 'warn' : /gagal|tidak bisa|tidak dapat|tidak ditemukan|tidak ada|wajib|ditolak|diblokir|harus|melebihi|tidak boleh|sudah dipakai|sudah menjadi|sudah dijadikan|error|kesalahan|izinkan|berakhir|salah|belum|tidak cocok|tidak dikenal|HTTP \d/i.test(m) ? 'galat' : /disimpan|ditambahkan|diperbarui|dihapus|terkirim|disetujui|berhasil|selesai|dibuat|menjadi|diajukan|diganti|dikirim|diambil|terhubung|tersimpan|diunduh/i.test(m) ? 'sukses' : 'info';
const IK_TOAST = { sukses: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', galat: '<path d="M12 7.5v6M12 16.6v.4"/>', warn: '<path d="M12 8v5M12 16.2v.4"/>', info: '<path d="M12 11v6M12 7.6v.4"/>' };
const toast = (m, jenis) => {
  const t = $('#toast'), j = jenis || jenisToast(String(m)); m = String(m ?? ''); if (!m) return;
  if (toast.akhir === m && Date.now() - toast.waktu < 1200) return; toast.akhir = m; toast.waktu = Date.now();
  t.className = 'toast t-' + j; t.setAttribute('role', j === 'galat' ? 'alert' : 'status');
  t.innerHTML = `<span class="t-ik" aria-hidden="true"><svg viewBox="0 0 24 24">${IK_TOAST[j]}</svg></span><span class="t-msg">${esc(m)}</span><button type="button" class="t-x" data-tutup-toast aria-label="Tutup notifikasi"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
  clearTimeout(toast.t); clearTimeout(toast.h);
  tuanPopover(t);
  if (t.showPopover) { try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch {} }
  requestAnimationFrame(() => t.classList.add('show'));
  const tutup = () => { t.classList.remove('show'); toast.h = setTimeout(() => { try { if (t.hidePopover && t.matches(':popover-open')) t.hidePopover(); } catch {} }, 250); };
  toast.tutup = tutup; toast.t = setTimeout(tutup, j === 'galat' ? 7000 : j === 'warn' ? 6000 : 4000);
};
document.addEventListener('click', e => { if (e.target.closest('[data-tutup-toast]')) { clearTimeout(toast.t); toast.tutup?.(); } });
$('#toast').addEventListener('pointerenter', () => clearTimeout(toast.t));
$('#toast').addEventListener('pointerleave', () => { if ($('#toast').classList.contains('show')) toast.t = setTimeout(() => toast.tutup?.(), 2500); });
// semua pesan galat di form (elemen .err) juga muncul sebagai notifikasi merah di atas
new MutationObserver(ms => { const seen = new Set(); for (const m of ms) { const el = (m.target.nodeType === 3 ? m.target.parentElement : m.target)?.closest?.('.err'); if (!el || seen.has(el)) continue; seen.add(el); const tx = el.textContent.trim(); if (tx) toast(tx, 'galat'); } })
  .observe(document.body, { subtree: true, childList: true, characterData: true });
const zs = { get() { try { return JSON.parse(sessionStorage.getItem('zcms.z')); } catch { return null; } }, set(v) { try { v ? sessionStorage.setItem('zcms.z', JSON.stringify(v)) : sessionStorage.removeItem('zcms.z'); } catch {} } };
const keep = { get(k) { try { return JSON.parse(localStorage.getItem('zcms.' + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem('zcms.' + k, JSON.stringify(v)); } catch {} } };
const S = { rows: {}, boot: null, auth: null, q: '' };

/* ---------- enkripsi password (RSA-OAEP, kunci publik server) ---------- */
let _jwk = null, _pk = null, _forgeP = null;
const loadForge = () => _forgeP || (_forgeP = new Promise((ok, no) => { const x = document.createElement('script'); x.src = 'vendor/forge.min.js'; x.onload = ok; x.onerror = () => no(new Error('Modul enkripsi gagal dimuat. Muat ulang halaman.')); document.head.appendChild(x); }));
const b64uHex = b => { b = b.replace(/-/g, '+').replace(/_/g, '/'); b += '='.repeat((4 - b.length % 4) % 4); return [...atob(b)].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join(''); };
async function encPw(text) {
  if (!_jwk) _jwk = (await (await fetch('/auth/pubkey')).json()).jwk;
  if (globalThis.crypto?.subtle) { if (!_pk) _pk = await crypto.subtle.importKey('jwk', _jwk, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']); return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, _pk, new TextEncoder().encode(text))))); }
  await loadForge(); const BI = forge.jsbn.BigInteger; const pub = forge.pki.setRsaPublicKey(new BI(b64uHex(_jwk.n), 16), new BI(b64uHex(_jwk.e), 16));
  return forge.util.encode64(pub.encrypt(forge.util.encodeUtf8(text), 'RSA-OAEP', { md: forge.md.sha256.create(), mgf1: { md: forge.md.sha256.create() } }));
}

/* ---------- API ---------- */
async function api(url, opt = {}) {
  const h = {}; if (opt.body) h['Content-Type'] = 'application/json';
  const z = zs.get(); if (z) { h['x-zahir-server'] = z.server; h['x-zahir-token'] = z.token; if (z.client) h['x-zahir-client'] = z.client; }
  const r = await fetch(url, { method: opt.method || (opt.body ? 'POST' : 'GET'), headers: h, body: opt.body ? JSON.stringify(opt.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.error || 'HTTP ' + r.status); e.j = j; e.status = r.status;
    if (j.hanyaBaca && S.boot) { S.boot.lisensi = j.lisensi; gambarLangganan(); }
    if (j.login) { tampilkan('login'); } else if (j.pilihRuang) { muatPilih(j.error); }
    if (j.zahirLogin) e.zahirLogin = true;
    throw e;
  }
  return j;
}
// jalankan aksi yang butuh Zahir; bila sesi Zahir belum ada/berakhir → minta masuk Zahir lalu ulangi sekali
async function denganZahir(fn) {
  try { return await fn(); } catch (e) { if (!e.zahirLogin) throw e; toast(e.message, 'galat'); if (!(await dlgMasukZahir())) throw new Error('Dibatalkan: belum masuk ke Zahir.'); return fn(); }
}

/* ---------- dialog ---------- */
const dlg = $('#dlg');
function bukaDlg(judul, isi, kaki = '', lebar = false) { dlg.classList.remove('dlg-k', 'dlg-jj', 'dlg-akt'); $('#dlgTitle').textContent = judul; $('#dlgBody').innerHTML = isi; $('#dlgFoot').innerHTML = kaki; dlg.classList.toggle('wide', !!lebar); if (!dlg.open) dlg.showModal(); }
const tutupDlg = () => { if (dlg.open) dlg.close(); };
dlg.addEventListener('click', e => { if (e.target.closest('[data-close]')) tutupDlg(); });
function ask(teks, yaLabel = 'Lanjutkan') {
  const d = $('#dlgAsk'); $('#askTxt').textContent = teks; const y = d.querySelector('[data-yes]'); y.textContent = yaLabel; y.classList.toggle('merah', /hapus|putuskan|tolak/i.test(yaLabel));
  return new Promise(ok => { const done = v => { d.close(); d.onclick = null; ok(v); }; d.onclick = e => { if (e.target.closest('[data-yes]')) done(true); else if (e.target.closest('[data-no]')) done(false); }; d.oncancel = () => ok(false); d.showModal(); });
}
const busy = (btn, on, label) => { if (!btn) return; if (on) { btn.dataset.l = btn.innerHTML; btn.disabled = true; btn.textContent = label || 'Memproses…'; } else { btn.disabled = false; if (btn.dataset.l) btn.innerHTML = btn.dataset.l; } };

/* ---------- ikon ---------- */
const P = {
  dashboard: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  tender: '<path d="M6.5 3.5h8l3 3v14h-11z"/><path d="M9 11h6M9 14.5h6M9 18h3"/><path d="M14.5 3.5v3h3"/>',
  project: '<path d="M3.5 20.5h17M5.5 20.5V9l6.5-4.5L18.5 9v11.5"/><path d="M9.5 20.5v-5h5v5M9 11h1.5M13.5 11H15"/>',
  rab: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M8 8h8M8 12h3M13 12h3M8 16h3M13 16h3"/>',
  procurement: '<path d="M3.5 4.5h2.5l2.2 10.5h10.3l2-7.5H7"/><circle cx="9.5" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
  po: '<rect x="4.5" y="3.5" width="15" height="17" rx="2"/><path d="M8 8h8M8 11.5h8M8 15h4"/><path d="M14.5 16.5l1.5 1.5 3-3"/>',
  users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8"/><path d="M15.5 5.6a3 3 0 0 1 0 5.8M17.5 14.9c1.6.7 2.6 2.4 3 4.6"/>',
  inventory: '<path d="M12 3.5l8 4v9l-8 4-8-4v-9z"/><path d="M4 7.5l8 4 8-4M12 11.5v9"/>',
  site: '<path d="M4 18.5h16M6 18.5V13a6 6 0 0 1 12 0v5.5"/><path d="M12 7V4.5M9 13h6"/>',
  cost: '<circle cx="12" cy="12" r="8.5"/><path d="M14.8 9.2c-.5-.9-1.6-1.4-2.8-1.4-1.6 0-2.8.8-2.8 2s1.2 1.7 2.8 2.1 2.8.9 2.8 2.1-1.2 2.1-2.8 2.1c-1.3 0-2.4-.6-2.9-1.5M12 6v1.8M12 16.2V18"/>',
  progress: '<path d="M4 19.5h16"/><path d="M6.5 16v-4M11 16V8M15.5 16v-6M20 16V5"/>',
  approval: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.4 2.4 4.6-5"/>',
  reports: '<path d="M4 20.5V4.5M4 20.5h16"/><path d="M8 16l3.5-4 3 2.5L19.5 8"/>',
  integrasi: '<path d="M8 7.5H5.5a3 3 0 0 0 0 6H8M16 7.5h2.5a3 3 0 0 1 0 6H16M8.5 10.5h7"/><path d="M9 17.5l3 3 3-3M12 20.5v-6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6"/>',
  cari: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  peringatan: '<path d="M12 4 2.5 20h19L12 4Z"/><path d="M12 10v4.5M12 17.5v.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', dpane: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M14.5 4.5v15"/>', unduh: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 19.5h14"/>', zahir: '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
  sinkron: '<path d="M19.5 12a7.5 7.5 0 0 1-13.1 5M4.5 12a7.5 7.5 0 0 1 13.1-5"/><path d="M17.8 3.5v3.7h-3.7M6.2 20.5v-3.7h3.7"/>', cetak: '<path d="M7 8.5V3.5h10v5M7 16.5H4.5v-7h15v7H17"/><rect x="7" y="13.5" width="10" height="7"/>',
  stok: '<path d="M4 8.5l8-4 8 4-8 4z"/><path d="M4 12.5l8 4 8-4M4 16.5l8 4 8-4"/>',
  vo: '<path d="M6.5 3.5h8l3 3v14h-11z"/><path d="M12 10v6M9 13h6"/>', subkon: '<circle cx="8" cy="8" r="3"/><path d="M3.5 19.5c.5-3 2.3-4.5 4.5-4.5s4 1.5 4.5 4.5"/><path d="M14 9.5h6.5M14 13h6.5M16.5 16.5h4"/>',
  termin: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M3.5 9.5h17M7 14.5h4"/>', klip: '<path d="M15.5 7.5l-6.8 6.8a2 2 0 0 0 2.8 2.8l7.1-7.1a4 4 0 0 0-5.7-5.7L5.8 11.4a6 6 0 0 0 8.5 8.5l5-5"/>',
  kasbon: '<rect x="3.5" y="6" width="17" height="12.5" rx="2"/><path d="M3.5 10h17M15.5 14h2"/>',
  bast: '<path d="M6.5 3.5h8l3 3v14h-11z"/><path d="M9.5 13l2 2 4-4"/>',
  cashflow: '<path d="M4 17l5-5 4 4 7-8"/><path d="M15 8h5v5"/>',
  jadwal: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M7.5 13h6M10.5 16.5h6"/>',
  absensi: '<circle cx="9.5" cy="8.5" r="3"/><path d="M4 19.5c.6-3 2.6-4.5 5.5-4.5s4.9 1.5 5.5 4.5"/><circle cx="17.5" cy="14" r="3.2"/><path d="M17.5 12.6v1.4l1 .7"/>',
  alat: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4.5 16.5 7.5 19.5l4.7-4.7a4 4 0 0 0 5.3-5.3l-2.2 2.2-2-2z"/>',
  hse: '<path d="M12 3.5l7 3v5.5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6.5z"/><path d="M12 8.5v7M8.5 12h7"/>',
  penerimaan: '<path d="M3.5 7.5h11v9h-11zM14.5 10h3.5l2.5 2.5v4h-6z"/><circle cx="7.5" cy="18" r="1.5"/><circle cx="17.5" cy="18" r="1.5"/>',
  audit: '<path d="M12 4.5a7.5 7.5 0 1 1-7.2 5.4"/><path d="M4.5 4.5v4.5h4.5"/><path d="M12 8v4l2.8 1.6"/>',
};
const ik = k => `<svg viewBox="0 0 24 24">${P[k] || ''}</svg>`;
const NAV = [['sec', 'RINGKASAN'], ['dashboard', 'Dashboard'], ['tender', 'Tender & Bidding'], ['sec', 'OPERASIONAL PROYEK'], ['project', 'Project Management'], ['rab', 'RAB & Budget'], ['vo', 'Variation Order'], ['jadwal', 'Jadwal & Kurva S'], ['bast', 'Berita Acara & Retensi'], ['procurement', 'Purchase Request'], ['po', 'Purchase Order'], ['penerimaan', 'Penerimaan Barang'],
  ['inventory', 'Inventory & Material'], ['subkon', 'Subkontraktor'], ['site', 'Site Management'], ['absensi', 'Absensi & Upah'], ['alat', 'Alat & Sewa'], ['hse', 'K3 / HSE Lapangan'], ['cost', 'Project Costing'], ['kasbon', 'Kasbon / Petty Cash'], ['progress', 'Progress Report'], ['termin', 'Termin & Penagihan'], ['cashflow', 'Cash Flow Proyek'], ['approval', 'Approval Center'], ['sec', 'MANAJEMEN'], ['reports', 'Reports & Analytics'], ['integrasi', 'Integrasi Zahir'], ['audit', 'Audit Trail'], ['users', 'Pengguna'], ['settings', 'Pengaturan']];
// Purchase Order: daftar terpisah dari Purchase Request. Datanya tetap dokumen procurement yang sudah ditarik menjadi PO (satu PR → satu PO).
MODUL.po = { title: 'Purchase Order', desc: 'PO dibuat dengan menarik nomor purchase request yang sudah disetujui, lalu disimpan lokal atau dikirim ke Zahir sebagai pesanan pembelian.', action: 'Buat PO', kode: 'poNumber',
  fields: [['projectCode', 'Proyek', 'select', 1, '@proyek']], columns: ['poNumber', 'poDate', 'docNo', 'projectCode', 'vendor', 'material', 'totalAmount', 'poStatus'],
  labels: { poNumber: 'No. PO', poDate: 'Tanggal PO', docNo: 'No. PR', projectCode: 'Proyek', vendor: 'Pemasok', material: 'Barang', totalAmount: 'Total', poStatus: 'Status' } };
const JUDUL = Object.fromEntries(NAV.filter(x => x[0] !== 'sec'));
/* ---------- tampilan Modern: grup menu atas + kartu menu ---------- */
// ke = langsung membuka halaman itu; items = kartu di halaman grup
const GRUP = [
  { id: 'dasbor', label: 'Dasbor', ke: 'dashboard', ik: 'dashboard' },
  { id: 'proyek', label: 'Proyek', ik: 'project', desc: 'Dari tender, RAB, jadwal & Kurva S, progres lapangan, sampai BAST & masa retensi.', items: ['tender', 'project', 'rab', 'vo', 'jadwal', 'progress', 'bast'] },
  { id: 'pengadaan', label: 'Pengadaan', ik: 'procurement', desc: 'Permintaan pembelian, pesanan ke pemasok, penerimaan surat jalan (GRN), persetujuan, dan kontrak subkontraktor.', items: ['procurement', 'po', 'penerimaan', 'approval', 'subkon'] },
  { id: 'lapangan', label: 'Persediaan & Lapangan', ik: 'inventory', desc: 'Stok material per gudang, laporan harian, absensi & upah tukang, alat berat/sewa, dan inspeksi K3/HSE.', items: ['inventory', 'site', 'absensi', 'alat', 'hse'] },
  { id: 'keuangan', label: 'Keuangan', ik: 'cost', desc: 'Biaya proyek terhadap anggaran, kasbon / petty cash lapangan, termin penagihan, dan arus kas (Cash Flow) proyek.', items: ['cost', 'kasbon', 'termin', 'cashflow'] },
  { id: 'laporan', label: 'Laporan', ke: 'reports', ik: 'reports' },
  { id: 'pengaturan', label: 'Pengaturan', ik: 'settings', desc: 'Koneksi Zahir, pengguna dan hak akses, audit trail aktivitas, pengaturan data CMS, dan cadangan.', items: ['integrasi', 'users', 'settings', 'audit', 'ganti'] },
];
const GRUP_OF = Object.fromEntries(GRUP.flatMap(g => g.ke ? [[g.ke, g]] : g.items.map(k => [k, g])));
// warna & keterangan kartu; st(r) = baris angka dari /api/ringkas-menu, sorot = chip penting (mis. menunggu approval)
const KARTU = {
  tender: { w: '#E8590C', ket: 'Peluang proyek & penawaran', st: r => [`${angka(r.total)} tender`] },
  project: { w: '#1C7ED6', ket: 'Data proyek & sub-proyek', st: r => [`${angka(r.total)} proyek`, r.berjalan ? `${angka(r.berjalan)} berjalan` : ''] },
  rab: { w: '#F08C00', ket: 'Anggaran material & jasa', st: r => [`${angka(r.total)} dokumen RAB`] },
  vo: { w: '#7048E8', ket: 'Pekerjaan tambah / kurang', st: r => [`${angka(r.total)} VO`], sorot: r => r.menunggu && `${angka(r.menunggu)} menunggu` },
  jadwal: { w: '#0B7285', ket: 'Timeline WBS, Gantt & Kurva S', st: r => [`${angka(r.total)} paket`], sorot: r => r.terlambat && `${angka(r.terlambat)} terlambat` },
  progress: { w: '#2F9E44', ket: 'Kemajuan fisik vs rencana', st: r => [`${angka(r.total)} laporan`], sorot: r => r.terlambat && `${angka(r.terlambat)} terlambat` },
  bast: { w: '#5C940D', ket: 'BAST PHO–FHO & pengingat retensi', st: r => [`${angka(r.total)} BAST`], sorot: r => r.jatuh && `${angka(r.jatuh)} jatuh tempo` },
  procurement: { w: '#0C8599', ket: 'Permintaan pembelian dari RAB', st: r => [`${angka(r.total)} PR`], sorot: r => r.menunggu && `${angka(r.menunggu)} menunggu approval` },
  po: { w: '#3B5BDB', ket: 'Pesanan ke pemasok & Zahir', st: r => [`${angka(r.total)} PO`] },
  penerimaan: { w: '#1098AD', ket: 'Goods receipt & foto surat jalan PO', st: r => [`${angka(r.total)} surat jalan`] },
  approval: { w: '#D6336C', ket: 'Persetujuan yang menunggu Anda', st: r => [`${angka(r.total)} pengajuan`], sorot: r => r.menunggu && `${angka(r.menunggu)} menunggu` },
  subkon: { w: '#AE3EC9', ket: 'Kontrak & opname subkon', st: r => [`${angka(r.total)} kontrak`] },
  inventory: { w: '#E03131', ket: 'Stok material per gudang', st: r => [`${angka(r.total)} barang`], sorot: r => r.kritis && `${angka(r.kritis)} stok kritis` },
  site: { w: '#8C6239', ket: 'Laporan harian lapangan', st: r => [`${angka(r.total)} laporan`], sorot: r => r.review && `${angka(r.review)} perlu review` },
  absensi: { w: '#D9480F', ket: 'Absensi HOK, lembur & upah tukang', st: r => [`${angka(r.total)} catatan`], sorot: r => r.belum && `${angka(r.belum)} belum dibayar` },
  alat: { w: '#495057', ket: 'Alat berat, sewa & jatuh tempo', st: r => [`${angka(r.total)} unit`], sorot: r => r.jatuh && `${angka(r.jatuh)} segera berakhir` },
  hse: { w: '#2B8A3E', ket: 'Safety briefing, APD, izin kerja & insiden', st: r => [`${angka(r.total)} inspeksi`], sorot: r => r.terbuka && `${angka(r.terbuka)} terbuka` },
  cost: { w: '#2B8A3E', ket: 'Biaya vs budget per proyek', st: r => [`${angka(r.total)} catatan biaya`] },
  kasbon: { w: '#E67700', ket: 'Uang muka operasional & settlement nota', st: r => [`${angka(r.total)} kasbon`], sorot: r => r.terbuka && `${angka(r.terbuka)} belum settle` },
  termin: { w: '#F59F00', ket: 'Tagihan ke pelanggan', st: r => [`${angka(r.total)} termin`, r.belum ? `${angka(r.belum)} belum lunas` : ''] },
  cashflow: { w: '#1864AB', ket: 'Arus kas masuk vs keluar & deteksi defisit' },
  integrasi: { w: '#1971C2', ket: 'Koneksi & sinkron master Zahir' },
  users: { w: '#5F3DC4', ket: 'Pengguna, peran & hak akses' },
  settings: { w: '#495057', ket: 'Ambang budget, langganan, cadangan' },
  audit: { w: '#364FC7', ket: 'Log aktivitas pengguna & perubahan data', st: r => [`${angka(r.total)} aktivitas`], sorot: r => r.gagal && `${angka(r.gagal)} gagal` },
  ganti: { w: '#0CA678', ket: 'Buka data CMS lain', judul: 'Ganti Data' },
};
// kerangka berkilau saat halaman dimuat (tampilan Modern)
const SKEL_HAL = '<div class="mx-skel" role="status" aria-label="Memuat"><div class="sk sk-h"></div><div class="sk sk-p"></div><div class="sk-kartu"><div class="sk"></div><div class="sk"></div><div class="sk"></div><div class="sk"></div></div><div class="sk sk-isi"></div></div>';
const modeUI = () => keep.get('ui') === 'klasik' ? 'klasik' : 'modern';
function terapkanUI(m, segarkan = true) {
  const modern = m === 'modern'; document.documentElement.classList.toggle('ui-modern', modern); keep.set('ui', m);
  $('#mnav').hidden = !modern; const b = $('#btnMode'); if (b) b.title = modern ? 'Ganti ke tampilan Klasik (menu samping)' : 'Ganti ke tampilan Modern (menu atas)';
  if (segarkan && !$('#app').classList.contains('hide')) { gambarMnav(); rute(); }
}
function gambarMnav() {
  const el = $('#mnavTabs'); if (!el || !S.boot) return;
  const bisa = k => k === 'ganti' || boleh(navMod(k), 'lihat');
  el.innerHTML = GRUP.filter(g => g.ke ? bisa(g.ke) : g.items.some(bisa)).map(g => `<a href="#/${g.ke || 'g/' + g.id}" data-grup="${g.id}">${ik(g.ik)}<span>${esc(g.label)}</span>${g.id === 'pengadaan' && S.boot.menunggu ? `<i class="mnav-n">${angka(S.boot.menunggu)}</i>` : ''}</a>`).join('');
  $('#mnavDataNm').textContent = S.boot.ruang?.nama || '—'; $('#mnavAvatar').textContent = $('#avatar').textContent;
  tandaiMnav();
}
function tandaiMnav() { const g = HAL.startsWith('g:') ? HAL.slice(2) : GRUP_OF[HAL]?.id; for (const a of document.querySelectorAll('#mnavTabs [data-grup]')) { const on = a.dataset.grup === g; a.classList.toggle('on', on); a.toggleAttribute('aria-current', on); } }
// halaman grup: kartu warna-warni + angka ringkas
async function pgGrup(g) {
  const bisa = k => k === 'ganti' || boleh(navMod(k), 'lihat'), items = g.items.filter(bisa);
  $('#page').innerHTML = `<div class="grp-h"><div><h2>${esc(g.label)}</h2><p>${esc(g.desc || '')}</p></div></div>
    <div class="grp-grid">${items.map(k => { const c = KARTU[k] || {}; return `<a class="grp-k" href="#/${k}" data-k="${k}" style="--k:${c.w || '#1C7ED6'}">
      <span class="grp-t">${esc(c.judul || JUDUL[k] || k)}</span><span class="grp-ket">${esc(c.ket || '')}</span><span class="grp-st" data-st></span><span class="grp-s" data-sorot hidden></span>
      <span class="grp-ik" aria-hidden="true">${k === 'ganti' ? '<svg viewBox="0 0 24 24"><path d="M4 20.5V8l8-4.5L20 8v12.5"/><path d="M9 20.5v-6h6v6M4 20.5h16"/></svg>' : ik(k)}</span></a>`; }).join('')}</div>`;
  if (!items.some(k => KARTU[k]?.st)) return;
  let r; try { r = await api('/api/ringkas-menu'); } catch { return; }
  if (HAL !== 'g:' + g.id) return;
  for (const a of document.querySelectorAll('.grp-k[data-k]')) { const c = KARTU[a.dataset.k], d = r[a.dataset.k]; if (!c?.st || !d) continue;
    a.querySelector('[data-st]').textContent = c.st(d).filter(Boolean).join(' · ');
    const so = c.sorot && c.sorot(d); if (so) { const e = a.querySelector('[data-sorot]'); e.textContent = so; e.hidden = false; } }
}
// menu pengguna (tampilan Modern)
function menuPengguna(btn) {
  document.querySelector('.menu-pop')?.remove(); const u = S.boot?.pengguna || {};
  const m = document.createElement('div'); m.className = 'menu-pop menu-user'; m.setAttribute('role', 'menu');
  m.innerHTML = `<div class="mu-h"><b>${esc(u.nama || u.username || '')}</b><small>@${esc(u.username || '')} · ${esc(S.boot?.ruang?.nama || '')}</small></div>
    <button type="button" role="menuitem" data-u="ganti"><svg viewBox="0 0 24 24"><path d="M4 20.5V8l8-4.5L20 8v12.5"/><path d="M9 20.5v-6h6v6M4 20.5h16"/></svg>Ganti data CMS</button>
    <button type="button" role="menuitem" data-u="klasik"><svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 4.5v15"/></svg>Tampilan Klasik (menu samping)</button>
    <button type="button" role="menuitem" data-u="keluar"><svg viewBox="0 0 24 24"><path d="M14 4.5h4.5v15H14M10 8l-4 4 4 4M6 12h9"/></svg>Keluar</button>`;
  document.body.appendChild(m); const b = btn.getBoundingClientRect(); m.style.left = Math.max(8, b.right - m.offsetWidth) + 'px'; m.style.top = b.bottom + 6 + 'px';
  m.querySelector('button').focus({ preventScroll: true });
  const tutup = () => { m.remove(); document.removeEventListener('pointerdown', luar, true); };
  const luar = e => { if (!m.contains(e.target) && !btn.contains(e.target)) tutup(); }; document.addEventListener('pointerdown', luar, true);
  m.addEventListener('keydown', e => { const bs = [...m.querySelectorAll('button')], i = bs.indexOf(document.activeElement); if (e.key === 'Escape') { tutup(); btn.focus(); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus(); } });
  m.addEventListener('click', e => { const x = e.target.closest('[data-u]'); if (!x) return; tutup(); if (x.dataset.u === 'ganti') location.hash = '#/ganti'; else if (x.dataset.u === 'klasik') { terapkanUI('klasik'); toast('Tampilan Klasik aktif. Kembali ke Modern lewat tombol tampilan di kanan atas.'); } else keluar(); });
}
const SEC_OF = (() => { let s = 'Ringkasan'; const m = {}; for (const [k, l] of NAV) { if (k === 'sec') s = l.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()); else m[k] = s; } return m; })();

/* ---------- layar: aktivasi / masuk / pilih data / aplikasi ---------- */
function tampilkan(layar) { for (const id of ['login', 'pilih', 'app']) $('#' + id).classList.toggle('hide', id !== layar); if (layar === 'login') siapkanLogin(); }
let modeDaftar = false, regMenunggu = '';
async function siapkanLogin(pesan) {
  $('#authErr').textContent = pesan || '';
  const st = S.status || {}; $('#ver').textContent = st.versi || '—';
  const bolehDaftar = st.daftar !== false;
  if (!bolehDaftar) modeDaftar = false;
  $('#authTabs')?.classList.toggle('hide', !bolehDaftar);
  for (const b of document.querySelectorAll('[data-authmode]')) { const on = (b.dataset.authmode === 'daftar') === modeDaftar; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); }
  $('#authFormWrap').classList.toggle('hide', !!regMenunggu);
  $('#regDone').classList.toggle('hide', !regMenunggu);
  if (regMenunggu) $('#regDoneTxt').textContent = regMenunggu;
  $('#authJudul').textContent = modeDaftar ? 'Registrasi Akun' : 'Masuk';
  $('#authSub').textContent = modeDaftar ? (st.perluVerifikasi ? 'Daftarkan akun Anda. Admin / pemilik data CMS akan memverifikasi pendaftaran sebelum bisa masuk.' : 'Buat akun admin pertama untuk Dynamic CMS.') : 'Masuk dengan akun Dynamic CMS Anda.';
  $('#lNama').classList.toggle('hide', !modeDaftar); $('#uReq').classList.toggle('hide', !modeDaftar); $('#regExtra').classList.toggle('hide', !modeDaftar); $('#lPw2').classList.toggle('hide', !modeDaftar);
  $('#regHint').classList.toggle('hide', !(modeDaftar && st.perluVerifikasi));
  $('#aNama').required = modeDaftar; $('#aEmail').required = modeDaftar; $('#aHp').required = modeDaftar; $('#aPw2').required = modeDaftar;
  $('#aPw').autocomplete = modeDaftar ? 'new-password' : 'current-password';
  $('#btnAuth').textContent = modeDaftar ? 'Daftar Sekarang' : 'Masuk';
  $('#authSwap').innerHTML = !bolehDaftar ? '' : modeDaftar ? 'Sudah punya akun? <a data-swap>Masuk</a>' : 'Belum punya akun? <a data-swap>Daftar akun baru</a>';
  try { const a = await (await fetch('/api/auth/akses')).json(); const box = $('#aksesBox'); if (a && a.lan && a.alamat?.length) { box.classList.remove('hide'); box.innerHTML = `<span class="srv-lbl">Buka dari komputer lain</span>${a.alamat.slice(0, 2).map(x => `<div class="srv-url"><code>${esc(x.url)}</code><span class="srv-dot">●</span></div>`).join('')}${a.tanpa_enkripsi ? '<small>HTTP di jaringan lokal (tanpa enkripsi). Pakai hanya di jaringan kantor tepercaya.</small>' : ''}`; } } catch {}
}
$('#authTabs')?.addEventListener('click', e => { const b = e.target.closest('[data-authmode]'); if (!b) return; regMenunggu = ''; modeDaftar = b.dataset.authmode === 'daftar'; siapkanLogin(); });
$('#authSwap').addEventListener('click', e => { if (e.target.closest('[data-swap]')) { regMenunggu = ''; modeDaftar = !modeDaftar; siapkanLogin(); } });
$('#btnBackLogin')?.addEventListener('click', () => { regMenunggu = ''; modeDaftar = false; siapkanLogin(); });
$('#fAuth').addEventListener('submit', async e => {
  e.preventDefault(); const btn = $('#btnAuth'); $('#authErr').textContent = '';
  const u = $('#aUser').value.trim().toLowerCase(), pw = $('#aPw').value;
  if (modeDaftar) {
    if (!$('#aNama').value.trim()) { $('#authErr').textContent = 'Nama lengkap wajib diisi.'; return; }
    if (!$('#aEmail').value.trim()) { $('#authErr').textContent = 'Email wajib diisi.'; return; }
    if (!$('#aHp').value.trim()) { $('#authErr').textContent = 'No. HP / WhatsApp wajib diisi.'; return; }
    if (pw.length < 8) { $('#authErr').textContent = 'Password minimal 8 karakter.'; return; }
    if (pw !== $('#aPw2').value) { $('#authErr').textContent = 'Ulangi password tidak sama.'; return; }
  }
  busy(btn, true, modeDaftar ? 'Mendaftar…' : 'Masuk…');
  try {
    if (modeDaftar) {
      const r = await api('/api/auth/daftar', { body: { username: u, nama: $('#aNama').value.trim(), email: $('#aEmail').value.trim(), hp: $('#aHp').value.trim(), jabatan: $('#aJabatan').value.trim(), catatan: $('#aCatDaftar').value.trim(), password_enc: await encPw(pw) } });
      keep.set('user', u); $('#aPw').value = ''; $('#aPw2').value = '';
      if (r.menunggu) { regMenunggu = `Akun @${u} (${$('#aNama').value.trim()}) terdaftar dan sedang menunggu persetujuan admin / pemilik data CMS.`; siapkanLogin(); return; }
    } else {
      await api('/api/auth/login', { body: { username: u, password_enc: await encPw(pw) } });
      keep.set('user', u); $('#aPw').value = ''; $('#aPw2').value = '';
    }
    await mulai();
  } catch (x) { $('#authErr').textContent = x.message; } finally { busy(btn, false); }
});

let PILIH = [], pSel = -1, PILIH_INFO = {};
async function muatPilih(pesan) {
  tampilkan('pilih'); $('#pErr').textContent = pesan || ''; const a = S.status?.pengguna || {};
  $('#pNama').textContent = a.nama || a.username || ''; $('#pUser').textContent = a.username ? '@' + a.username : '';
  $('#btnKembali').classList.toggle('hide', !S.status?.ruang);
  $('#pBody').innerHTML = '<tr><td colspan="8" class="muted">Memuat…</td></tr>';
  try { PILIH_INFO = await api('/api/ruang'); PILIH = PILIH_INFO.ruang; } catch (e) { PILIH = []; $('#pErr').textContent = e.message; }
  gambarPilih(); if (!PILIH.length) dlgDataBaru(true);
}
/* ---------- langganan per data CMS: trial → berlangganan → berakhir (hanya baca) ---------- */
const LANG_PILL = { trial: 'info', langganan: 'ok', trial_berakhir: 'bad', berakhir: 'bad', tidak_valid: 'bad' };
function chipLangganan(l) {
  if (!l || !l.status || l.status === 'tanpa_data') return '<span class="muted">—</span>';
  const lv = l.status === 'trial' && l.sisaHari <= 7 ? 'warn' : LANG_PILL[l.status] || 'abu';   // berlangganan selalu hijau
  const ket = l.status === 'langganan' ? (l.paket ? `Paket ${l.paket}` : '') : l.status === 'trial' ? 'Belum berlangganan' : 'Hanya baca';
  return `<span class="lgb ${lv}">${esc(l.label || l.status)}</span>${ket ? `<span class="sub">${esc(ket)}</span>` : ''}`;
}
/* ---------- menu ⋮ per data CMS: Buka · Aktivasi · Detail ---------- */
const hariKe = iso => iso ? Math.round((Date.parse(iso + 'T00:00:00') - new Date(new Date().toDateString()).getTime()) / 864e5) : null;
function menuData(btn, r) {
  document.querySelector('.menu-pop')?.remove(); if (!r) return;
  const m = document.createElement('div'); m.className = 'menu-pop'; m.setAttribute('role', 'menu');
  const ik = { buka: '<path d="M9 6l6 6-6 6"/>', akt: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>', det: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>' };
  const item = (k, t, ket = '', mati = false) => `<button type="button" role="menuitem" data-m="${k}"${mati ? ' disabled' : ''}${ket ? ` title="${esc(ket)}"` : ''}><svg viewBox="0 0 24 24">${ik[k]}</svg>${t}</button>`;
  m.innerHTML = item('buka', 'Buka') + item('akt', 'Aktivasi', r.bisaLisensi ? '' : 'Hanya pemilik data CMS ini (atau admin) yang bisa mengaktifkan', !r.bisaLisensi) + item('det', 'Detail');
  document.body.appendChild(m);
  const b = btn.getBoundingClientRect(), w = m.offsetWidth, hgt = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.right - w)) + 'px'; m.style.top = (b.bottom + hgt + 8 > innerHeight ? b.top - hgt - 4 : b.bottom + 4) + 'px';
  m.querySelector('button:not([disabled])').focus({ preventScroll: true });
  const tutup = () => { m.remove(); document.removeEventListener('pointerdown', luar, true); removeEventListener('scroll', tutup, true); btn.focus({ preventScroll: true }); };
  const luar = e => { if (!m.contains(e.target)) tutup(); };
  document.addEventListener('pointerdown', luar, true); setTimeout(() => { if (m.isConnected) addEventListener('scroll', tutup, true); }, 150);
  m.addEventListener('keydown', e => { const bs = [...m.querySelectorAll('button:not([disabled])')], i = bs.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); tutup(); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus(); } });
  m.addEventListener('click', e => { const x = e.target.closest('[data-m]'); if (!x || x.disabled) return; tutup();
    if (x.dataset.m === 'buka') bukaData(r.id); else if (x.dataset.m === 'akt') dlgAktivasi(r); else dlgDetailData(r); });
}
// kalimat masa berlaku seperti di Zahir: "berakhir dalam 13 hari (13 Jan 2027)" / "-5 hari"
function kalimatMasa(l) {
  if (!l) return '';
  const lisensi = ['langganan', 'berakhir', 'tidak_valid'].includes(l.status), akhir = lisensi ? l.berlaku : l.trialSampai;
  if (lisensi && !akhir) return `<span class="ok-t">Langganan tanpa batas waktu</span>`;
  const habis = ['berakhir', 'trial_berakhir'].includes(l.status), n = !habis && l.sisaHari != null ? l.sisaHari : Math.min(-1, hariKe(akhir) ?? -1), nama = lisensi ? 'Langganan' : 'Trial';   // sisa hari sama dengan di daftar (dari server)
  return `${nama} ${n < 0 ? 'sudah berakhir' : 'akan habis dalam'} <b class="${n < 0 ? 'neg' : n <= 7 ? 'warn-t' : lisensi ? 'ok-t' : ''}">${n < 0 ? angka(n) + ' hari' : n === 0 ? 'hari ini' : angka(n) + ' hari'} (${esc(tgl(akhir))})</b>`;
}
// teks permintaan lisensi yang dikirim klien ke penyedia; Generator Lisensi bisa membaca teks ini untuk mengisi form otomatis
function teksMintaLisensi({ nama, zahir, dev, kodeData, l }) {
  return `Permintaan kode lisensi Dynamic CMS\nData CMS : ${nama}\nPerusahaan Zahir : ${zahir || '-'}\nID perangkat : ${dev}\nID data : ${kodeData}\nStatus sekarang : ${l?.label || '-'}${l?.paket ? ' (paket ' + l.paket + ')' : ''}\nPaket diminta : `;
}
function dlgAktivasi(r) {
  const l = r.langganan || {}, dev = PILIH_INFO.deviceId || '', kd = l.kodeData || r.kode_data || '';
  const minta = teksMintaLisensi({ nama: r.nama, zahir: r.zahir, dev, kodeData: kd, l });
  bukaDlg('Aktivasi', `<div class="akt-info"><div>Data CMS <b class="biru">'${esc(r.nama)}'</b></div><div>${kalimatMasa(l)}</div><div class="akt-id">ID Data <b class="mono">${esc(kd)}</b> · ID perangkat <b class="mono">${esc(dev)}</b></div><div class="muted">${l.status === 'langganan' ? 'Tempel kode baru untuk memperpanjang atau mengganti paket.' : 'Tempel kode aktivasi dari penyedia Dynamic CMS untuk terus menggunakan data ini.'}</div></div>
    <div class="akt-tab" role="tablist"><button type="button" role="tab" class="on" data-t="a" aria-selected="true">Aktivasi</button><button type="button" role="tab" data-t="m" aria-selected="false">Minta Lisensi</button></div>
    <div data-p="a"><label class="f"><span>Kode Aktivasi</span><div class="akt-row"><input id="akKode" class="mono" placeholder="DCMS1.…" autocomplete="off" spellcheck="false"><button class="btn" type="button" id="akPra" disabled>Pratinjau</button></div></label>
      <div id="akHasil" class="akt-hasil"></div><p class="err" id="akErr"></p></div>
    <div data-p="m" hidden><p class="muted" style="margin-top:0">Kirim teks berikut ke penyedia Dynamic CMS (WhatsApp / email). Penyedia membuat kode khusus untuk data ini (ID Data) di server ini (ID perangkat), jadi kodenya tidak bisa tertukar dengan data lain.</p>
      <textarea id="akMinta" rows="8" class="mono" readonly>${esc(minta.replace(/\\n/g, '\n'))}</textarea><div class="row" style="margin-top:8px"><button class="btn" type="button" id="akSalin">Salin teks</button><span class="muted small">Kode yang dibuat untuk ID Data <b class="mono">${esc(kd)}</b> hanya bisa diaktifkan di data ini.</span></div></div>`,
    `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="akKirim" disabled>Kirimkan</button>`);
  dlg.classList.add('dlg-akt');
  const kode = $('#akKode'), pra = $('#akPra'), kirim = $('#akKirim'); let ok = '';
  $('#akMinta').value = minta;
  dlg.querySelector('.akt-tab').onclick = e => { const t = e.target.closest('[data-t]'); if (!t) return; for (const b of dlg.querySelectorAll('.akt-tab button')) { const on = b === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
    for (const p of dlg.querySelectorAll('[data-p]')) p.hidden = p.dataset.p !== t.dataset.t; kirim.style.display = t.dataset.t === 'a' ? '' : 'none'; };
  kode.oninput = () => { pra.disabled = !kode.value.trim(); kirim.disabled = true; ok = ''; $('#akHasil').innerHTML = ''; $('#akErr').textContent = ''; };
  kode.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); (ok ? kirim : pra).click(); } };
  pra.onclick = async () => { $('#akErr').textContent = ''; busy(pra, true, 'Memeriksa…');
    try { const x = (await api(`/api/ruang/${r.id}/lisensi/pratinjau`, { body: { kode: kode.value.trim() } })).kode; ok = kode.value.trim(); kirim.disabled = false;
      $('#akHasil').innerHTML = `<div class="akt-ok"><b>Kode sah</b> — siap diaktifkan untuk '${esc(r.nama)}'</div><dl>${[['Atas nama', x.klien], ['Paket', x.paket], ['ID lisensi', x.id], ['Berlaku sampai', x.berlaku ? `${tgl(x.berlaku)} (${angka(x.sisaHari)} hari lagi)` : 'Tanpa batas waktu'], ['Kuota pengguna', x.maxUser ? x.maxUser + ' pengguna' : 'Tak terbatas'], ['Untuk data', x.data ? `${x.namaData ? x.namaData + ' — ' : ''}${x.data}` : 'Semua data di perangkat ini (kode tanpa ID Data)'], ['Perangkat', x.device === '*' ? 'Semua perangkat' : x.device], ...(x.catatan ? [['Catatan', x.catatan]] : [])].map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('')}</dl>`; }
    catch (e) { $('#akErr').textContent = e.message; } finally { busy(pra, false); pra.disabled = !kode.value.trim(); } };
  kirim.onclick = async () => { if (!ok) return; busy(kirim, true, 'Mengaktifkan…');
    try { const x = await api(`/api/ruang/${r.id}/lisensi`, { body: { kode: ok } }); tutupDlg(); toast(x.pesan, 'sukses'); if (S.status?.ruang?.id === r.id && S.boot) S.boot.lisensi = x.lisensi; await muatPilih(); }
    catch (e) { $('#akErr').textContent = e.message; } finally { busy(kirim, false); } };
  $('#akSalin').onclick = async () => { try { await navigator.clipboard.writeText($('#akMinta').value); toast('Teks permintaan lisensi disalin.', 'sukses'); } catch { $('#akMinta').select(); } };
  setTimeout(() => kode.focus(), 50);
}
function dlgDetailData(r) {
  const l = r.langganan || {}, lisensi = !!l.id;
  const baris = [['Nama data CMS', esc(r.nama)], ['ID Data', `<span class="mono">${esc(l.kodeData || '-')}</span>`], ['Database', `<span class="mono">${esc(r.db_name || '-')}</span>`], ['Perusahaan Zahir', r.zahir ? esc(r.zahir) : '<span class="muted">Belum terhubung</span>'],
    ['Pemilik', esc(r.pembuat || '-') + (r.dibagikan ? ' <span class="muted">(dibagikan ke Anda)</span>' : '')], ['Dibuat', esc(waktu(r.dibuat) || '-')], ['Terakhir dibuka', esc(waktu(r.terakhir_dibuka) || '-')],
    ['Proyek', angka(r.proyek || 0)], ['Menunggu approval', angka(r.menunggu || 0)],
    ['Status langganan', `<span class="lgb ${LANG_PILL[l.status] || 'abu'}">${esc(l.label || '-')}</span>`], ['Masa berlaku', kalimatMasa(l)], ['Masa trial', l.trialMulai ? `${esc(tgl(l.trialMulai))} s.d. ${esc(tgl(l.trialSampai))}` : '-'],
    ...(lisensi ? [['Atas nama', esc(l.klien || '-')], ['Paket', esc(l.paket || '-')], ['ID lisensi', `<span class="mono">${esc(l.id)}</span>`], ['Kuota pengguna', l.maxUser ? l.maxUser + ' pengguna' : 'Tak terbatas'], ['Diaktifkan', esc(waktu(l.diaktifkan) || '-')]] : []),
    ...(l.kodeTidakSah ? [['Catatan', '<span class="neg">Kode lisensi yang tersimpan tidak sah; data memakai masa trial.</span>']] : [])];
  bukaDlg('Detail data CMS', `<dl class="det-dl">${baris.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>`,
    `${r.bisaLisensi ? '<button class="btn" type="button" id="dtAkt">Aktivasi</button>' : ''}<button class="btn ghost" type="button" data-close>Tutup</button><button class="btn primary" type="button" id="dtBuka">Buka</button>`);
  $('#dtBuka').onclick = () => { tutupDlg(); bukaData(r.id); }; if ($('#dtAkt')) $('#dtAkt').onclick = () => dlgAktivasi(r);
}
// kolom Masa berakhir: tanggal akhir trial atau akhir langganan, dengan sisa hari
function akhirLangganan(l) {
  if (!l || !l.status || l.status === 'tanpa_data') return '<span class="muted">—</span>';
  const pakaiLisensi = ['langganan', 'berakhir', 'tidak_valid'].includes(l.status);
  const akhir = pakaiLisensi ? l.berlaku : l.trialSampai;
  if (pakaiLisensi && !akhir) return 'Tanpa batas';
  const sisa = l.sisaHari, lewat = (sisa != null && sisa < 0) || ['berakhir', 'trial_berakhir'].includes(l.status);
  return `<b>${esc(tgl(akhir))}</b><span class="sub${lewat ? ' neg' : l.status === 'trial' && sisa != null && sisa <= 7 ? ' warn-t' : ''}">${lewat ? 'sudah berakhir' : sisa != null ? (sisa === 0 ? 'berakhir hari ini' : `${angka(sisa)} hari lagi`) : ''}</span>`;
}
// pita di atas halaman: trial (sisa hari), langganan hampir habis, atau data hanya baca
function gambarLangganan() {
  const bar = $('#langBar'), l = S.boot?.lisensi; if (!bar) return;
  if (!l || l.status === 'tanpa_data' || (l.status === 'langganan' && (l.sisaHari == null || l.sisaHari > 14))) { bar.hidden = true; return; }
  const bisa = S.boot.pengguna?.pemilik || S.boot.pengguna?.peran === 'admin';
  const aksi = bisa ? `<a class="btn small" href="#/settings" data-langganan>${l.status === 'langganan' ? 'Perpanjang' : l.aktif ? 'Tempel kode lisensi' : 'Aktifkan langganan'}</a>` : '<span class="small">Minta pemilik data CMS ini menempel kode lisensi.</span>';
  const teks = l.status === 'trial' ? `<b>Trial</b> · tersisa ${angka(l.sisaHari)} hari (sampai ${tgl(l.trialSampai)}). Setelah itu data ini hanya bisa dibaca sampai kode lisensi ditempel.`
    : l.status === 'langganan' ? `<b>Berlangganan</b>${l.paket ? ` · Paket ${esc(l.paket)}` : ''} — aktif sampai ${tgl(l.berlaku)} (${l.sisaHari === 0 ? 'hari ini terakhir' : angka(l.sisaHari) + ' hari lagi'}). Untuk perpanjangan, minta kode baru ke penyedia Dynamic CMS sebelum tanggal tersebut.`
    : `<b>${esc(l.label)} — data hanya baca.</b> ${esc(l.pesan.replace(/ Data hanya bisa dibaca.*$/, ''))} Data, laporan, ekspor, dan cadangan tetap bisa dibuka; tambah, ubah, hapus, dan kirim/tarik Zahir dinonaktifkan.`;
  bar.className = 'lang-bar ' + (l.status === 'langganan' ? 'ok' : l.aktif ? (l.sisaHari > 7 ? 'info' : 'warn') : 'bad');
  bar.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${l.status === 'langganan' ? '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 10"/>' : l.aktif ? '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' : '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'}</svg><span class="lb-t">${teks}</span>${aksi}`;
  bar.hidden = false;
}
document.addEventListener('click', e => { if (e.target.closest('[data-langganan]')) setTimeout(() => $('#langPanel')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 350); });
function gambarPilih() {
  const q = $('#pQ').value.trim().toLowerCase(); const rows = PILIH.filter(r => !q || (r.nama + ' ' + (r.zahir || '')).toLowerCase().includes(q));
  $('#pCnt').textContent = `${PILIH.length} data CMS`;
  $('#pBody').innerHTML = rows.length ? rows.map(r => `<tr class="r${PILIH.indexOf(r) === pSel ? ' sel' : ''}" data-id="${r.id}" data-i="${PILIH.indexOf(r)}" tabindex="0"><td><div class="nm">${esc(r.nama)}</div><div class="sl">${r.dibagikan ? `Dibagikan oleh ${esc(r.pembuat || '-')}` : esc(r.db_name || '')}</div></td><td>${r.zahir ? esc(r.zahir) : '<span class="muted">Belum terhubung</span>'}</td><td class="num">${r.proyek ?? '—'}</td><td class="num">${r.menunggu ? `<span class="badge expired">${r.menunggu}</span>` : '0'}</td><td>${chipLangganan(r.langganan)}</td><td>${akhirLangganan(r.langganan)}</td><td>${waktu(r.terakhir_dibuka) || '—'}</td><td class="aksi"><button class="icon-btn kebab" type="button" data-menu aria-haspopup="menu" aria-label="Menu ${esc(r.nama)}"><svg viewBox="0 0 24 24"><circle cx="12" cy="5.5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="18.5" r="1.6"/></svg></button></td></tr>`).join('')
    : `<tr><td colspan="8"><div class="empty">${PILIH.length ? 'Tidak ada yang cocok.' : 'Belum ada data CMS. Buat data pertama Anda.'}</div></td></tr>`;
}
$('#pQ').addEventListener('input', gambarPilih);
// satu klik langsung membuka data (sebelumnya klik pertama menggambar ulang tabel sehingga klik dua kali tidak pernah sampai)
$('#pBody').addEventListener('click', e => { const tr = e.target.closest('tr.r'); const m = e.target.closest('[data-menu]'); if (m && tr) { e.stopPropagation(); menuData(m, PILIH[+tr.dataset.i]); return; } if (!tr || tr.classList.contains('buka')) return; pSel = +tr.dataset.i; for (const x of $('#pBody').querySelectorAll('tr.r')) x.classList.toggle('sel', x === tr); tr.classList.add('buka'); bukaData(tr.dataset.id).finally(() => tr.classList.remove('buka')); });
$('#pBody').addEventListener('keydown', e => { const tr = e.target.closest('tr.r'); if (tr && e.key === 'Enter') bukaData(tr.dataset.id); });
$('#btnBaru').addEventListener('click', () => dlgDataBaru());
$('#btnPulih').addEventListener('click', () => dlgPulihkan());
$('#btnKeluarP').addEventListener('click', keluar);
$('#btnKembali').addEventListener('click', () => mulai());
async function bukaData(id) { $('#pErr').textContent = ''; try { await api('/api/ruang/pilih', { body: { id: Number(id) } }); S.rows = {}; await mulai(); } catch (e) { $('#pErr').textContent = e.message; } }
function dlgDataBaru(pertama) {
  bukaDlg('Buat data CMS baru', `<p class="muted" style="margin-top:0">${pertama ? 'Mulai dengan membuat data CMS pertama. ' : ''}Satu data CMS punya database PostgreSQL sendiri (dibuat otomatis) dan bisa dihubungkan ke satu perusahaan Zahir.</p>
    <label class="f"><span>Nama data <i>*</i></span><input id="nbNama" placeholder="mis. PT Mega Konstruksi" maxlength="80"></label><p class="err" id="nbErr"></p>`,
  `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="nbOk">Buat & buka</button>`);
  setTimeout(() => $('#nbNama').focus(), 50);
  $('#nbOk').onclick = async () => { const b = $('#nbOk'); const nama = $('#nbNama').value.trim(); if (!nama) { $('#nbErr').textContent = 'Nama wajib diisi.'; return; } busy(b, true, 'Membuat database…'); try { await api('/api/ruang', { body: { nama } }); tutupDlg(); S.rows = {}; await mulai(); } catch (e) { $('#nbErr').textContent = e.message; } finally { busy(b, false); } };
}
async function keluar() { try { await api('/api/auth/logout', { body: {} }); } catch {} zs.set(null); S.status = null; S.rows = {}; modeDaftar = false; await mulai(); }

/* ---------- aplikasi ---------- */
async function mulai() {
  try { S.status = await (await fetch('/api/auth/status')).json(); } catch { S.status = {}; }
  if (!S.status.masuk) { $('#aUser').value = keep.get('user') || ''; return tampilkan('login'); }
  if (!S.status.ruang) return muatPilih();
  tampilkan('app'); await muatBoot(); gambarNav(); terapkanUI(modeUI(), false); gambarMnav(); gambarLangganan(); mulaiAutoProyek(); if (!location.hash || location.hash === '#/ganti') location.hash = '#/dashboard'; else rute();
}
async function muatBoot() {
  S.boot = await api('/api/boot'); const b = S.boot, u = b.pengguna || {};
  if (b.versi) document.title = 'Dynamic CMS · v' + b.versi;
  $('#whoName').textContent = u.nama || u.username; $('#whoData').textContent = b.ruang.nama; $('#avatar').textContent = (u.nama || u.username || '?').trim().split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
  $('#bellN').textContent = b.menunggu || ''; const mn = $('#mnavTabs [data-grup="pengadaan"] .mnav-n'); if (mn) mn.textContent = b.menunggu || ''; const c = $('#nav [data-nav="approval"] .cnt'); if (c) c.textContent = b.menunggu || '';
  const cu = $('#nav [data-nav="users"] .cnt'); if (cu) cu.textContent = b.menungguDaftar || '';
  chipZahir();
}
function chipZahir() {
  const b = S.boot, z = zs.get(), el = $('#zChip');
  if (!b?.zahir) { el.className = 'zchip off'; el.textContent = 'Zahir belum terhubung'; }
  else if (!z) { el.className = 'zchip half'; el.textContent = b.zahir.nama + ' · belum masuk'; }
  else { el.className = 'zchip on'; el.textContent = b.zahir.nama; }
}
const aksesKu = k => S.boot?.pengguna?.akses?.[k] || 'tulis';
function gambarNav() {
  $('#nav').innerHTML = NAV.filter(([k]) => k === 'sec' || boleh(navMod(k), 'lihat')).filter((x, i, a) => !(x[0] === 'sec' && (!a[i + 1] || a[i + 1][0] === 'sec'))).map(([k, l]) => k === 'sec' ? `<span class="sec">${l}</span>` : `<a href="#/${k}" data-nav="${k}">${ik(k)}<span>${esc(l)}</span>${k === 'approval' ? `<b class="cnt">${S.boot?.menunggu || ''}</b>` : k === 'users' ? `<b class="cnt">${S.boot?.menungguDaftar || ''}</b>` : ''}</a>`).join('');
}
$('#btnSide').addEventListener('click', () => { $('#app').classList.toggle('mini'); keep.set('mini', $('#app').classList.contains('mini')); });
if (keep.get('mini')) $('#app').classList.add('mini');
const terapkanTema = t => { const d = t === 'dark'; document.documentElement.classList.toggle('dark', d); keep.set('theme', d ? 'dark' : 'light'); const b = $('#btnTheme'); if (b) b.title = d ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Gelap'; };
terapkanTema(keep.get('theme') === 'dark' ? 'dark' : 'light');
$('#btnTheme')?.addEventListener('click', () => terapkanTema(document.documentElement.classList.contains('dark') ? 'light' : 'dark'));
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !$('#app').classList.contains('hide')) { e.preventDefault(); $('#cari')?.focus(); $('#cari')?.select(); } });
$('#btnLogout').addEventListener('click', keluar);
$('#btnMode').addEventListener('click', () => { const m = modeUI() === 'modern' ? 'klasik' : 'modern'; terapkanUI(m); toast(m === 'modern' ? 'Tampilan Modern aktif: menu di atas.' : 'Tampilan Klasik aktif: menu di samping.'); });
$('#mnavUser').addEventListener('click', e => menuPengguna(e.currentTarget));
document.documentElement.classList.toggle('ui-modern', modeUI() === 'modern');
const cariTabel = debounce(() => { if ($('#page [data-tabel]')) { TAB.hal = 1; if (modeServer(HAL)) segarHal(); else gambarTabel(); } }, 150);
$('#cari').addEventListener('input', e => { S.q = e.target.value.trim().toLowerCase(); const fq = $('#fq'); if (fq) fq.value = e.target.value; cariTabel(); });
window.addEventListener('hashchange', rute);

let HAL = 'dashboard';
async function rute() {
  if ($('#app').classList.contains('hide')) return;
  const seg = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('?')[0].split('/'); const k = seg[0];
  if (k === 'ganti') return muatPilih();
  if (k === 'g') {   // halaman grup (kartu menu); di tampilan Klasik tetap bisa dibuka lewat alamat
    const g = GRUP.find(x => x.id === seg[1] && x.items); if (!g) { location.hash = '#/dashboard'; return; }
    HAL = 'g:' + g.id; S.q = ''; const c = $('#cari'); if (c) c.value = ''; tutupDD();
    for (const a of document.querySelectorAll('[data-nav]')) a.classList.remove('on');
    $('#pageTitle').textContent = g.label; $('.top-crumb').classList.add('no-sec'); tandaiMnav();
    const pg = $('#page'); pg.oninput = pg.onclick = pg.onchange = null; pg.classList.remove('baca-saja'); return pgGrup(g);
  }
  const halLama = HAL; HAL = JUDUL[k] ? k : 'dashboard';
  // kata pencarian milik satu menu: pindah menu → kotak cari dikosongkan (tidak terbawa dari PR ke PO, dst.)
  if (halLama !== HAL) { S.q = ''; const c = $('#cari'); if (c) c.value = ''; }
  for (const a of document.querySelectorAll('[data-nav]')) a.classList.toggle('on', a.dataset.nav === HAL);
  $('#pageTitle').textContent = JUDUL[HAL]; tandaiMnav();
  if ($('#pageSec')) { const g = GRUP_OF[HAL], mod = modeUI() === 'modern'; $('.top-crumb').classList.toggle('no-sec', mod && !!g?.ke);   // Dasbor / Laporan: cukup satu tingkat
    if (mod && g?.items) $('#pageSec').innerHTML = `<a href="#/g/${g.id}">${esc(g.label)}</a>`; else $('#pageSec').textContent = SEC_OF[HAL] || 'Ringkasan'; } const pg = $('#page'); pg.oninput = pg.onclick = pg.onchange = null; tutupDD();
  if (!boleh(navMod(HAL), 'lihat')) { pg.innerHTML = `<div class="hint bad">Akses ditolak: peran "${esc(S.boot?.pengguna?.hak?.role || '')}" tidak punya izin melihat ${esc(JUDUL[HAL])}. Minta pemilik data CMS mengaturnya di menu Pengguna.</div>`; return; }
  pg.classList.toggle('baca-saja', !boleh(navMod(HAL), 'ubah') && !boleh(navMod(HAL), 'tambah') && aksesKu(HAL) === 'baca');
  pg.innerHTML = modeUI() === 'modern' ? SKEL_HAL : '<div class="empty">Memuat…</div>';
  try {
    if (seg[1] === 'desain-cetak' && DOK_MODUL[HAL]) { await pgDesainDok(HAL); return; }
    if (HAL === 'procurement' && seg[1] && seg[2] === 'po') { location.hash = `#/po/${seg[1]}`; return; }
    if (HAL === 'procurement' && seg[1]) await pgTransaksi(seg[1], false); else if (HAL === 'po' && seg[1] === 'baru') await pgPilihPR(); else if (HAL === 'po' && seg[1]) await pgTransaksi(seg[1], true); else if (HAL === 'users') await pgPengguna(); else if (HAL === 'project' && seg[1]) await pgProyek(seg[1]); else if (HAL === 'tender' && seg[1]) await pgTender(seg[1]); else if (HAL === 'rab' && seg[1]) await pgRab(decodeURIComponent(seg[1])); else if (HAL === 'dashboard') await pgDasbor(); else if (HAL === 'cost' && seg[1] !== 'daftar') await pgCosting(); else if (HAL === 'cashflow') await pgCashflow(); else if (HAL === 'penerimaan') await pgPenerimaan(); else if (HAL === 'audit') await pgAudit(); else if (MODUL[HAL]) await pgModul(HAL); else if (HAL === 'reports') await pgLaporan(seg[1], seg[2]); else if (HAL === 'integrasi') await pgIntegrasi(); else if (HAL === 'settings' && seg[1] === 'dokumen') await pgDesainDok(null); else if (HAL === 'settings') await pgSetelan();
  } catch (e) { pg.innerHTML = `<div class="hint bad">${esc(e.message)}</div>`; }
}

/* ---------- data bantu ---------- */
async function muat(m, segar) {
  if (m === 'po') { const pr = await muat('procurement', segar); return (S.rows.po = pr.filter(r => r.status === 'PO Issued').map(r => ({ ...r, docNo: r.kode, poStatus: r.zahirPoNumber || r.zahirPoId ? 'Terkirim ke Zahir' : 'PO lokal' }))); }
  if (segar || !S.rows[m]) S.rows[m] = await api('/api/m/' + m); return S.rows[m]; }
const MASTER = {};
async function master(j, segar) { if (segar || !MASTER[j]) { try { MASTER[j] = await api('/api/zahir/master/' + j); } catch { MASTER[j] = []; } } return MASTER[j]; }
const kosongkanMaster = () => { for (const k of Object.keys(MASTER)) delete MASTER[k]; };
const namaProyek = k => (S.rows.project || []).find(p => p.projectCode === k)?.projectName || '';
const UANG = new Set(['barang', 'jasa', 'total', 'estimatedValue', 'estimatedCost', 'contractValue', 'budget', 'unitPrice', 'budgetAmount', 'totalAmount', 'amount', 'contractChange', 'costChange', 'bruto', 'potDp', 'retensi', 'dpp', 'ppn', 'tagihan', 'nilai', 'bayar', 'dibayar', 'settledAmount', 'returnAmount', 'retentionAmount', 'dailyRate', 'overtimeRate', 'kasbonDeduction', 'grossWage', 'netWage', 'rate', 'totalCost']);
const QTY = new Set(['itemCount', 'budgetQty', 'actualQty', 'committedQty', 'reservedQty', 'availableQty', 'requestQty', 'stock', 'minStock', 'workerCount', 'qty', 'retentionDays', 'weightPct', 'hok', 'overtimeHours', 'usageQty', 'participants', 'totalQty']);
const TGL = new Set(['deadline', 'startDate', 'endDate', 'requestDate', 'date', 'createdAt', 'poDate', 'settlementDate', 'maintenanceStart', 'maintenanceEnd']);
const PILL = { 'Not Started': 'abu', 'In Progress': 'ok', Finished: 'info', Pending: 'warn', Completed: 'info', 'On Progress': 'ok', Aman: 'ok', Warning: 'warn', Critical: 'bad', Exceeded: 'bad', Berjalan: 'ok', Selesai: 'info', 'On Hold': 'warn', Cancelled: 'bad', Draft: '', Won: 'ok', Lost: 'bad', Evaluasi: 'info', Submitted: 'info', 'Disetujui Ikut Tender': 'ok',
  'Menunggu Approval': 'warn', 'Overbudget - Menunggu Approval': 'bad', Approved: 'ok', 'PO Issued': 'info', 'Sudah PO': 'info', 'Terkirim ke Zahir': 'ok', 'PO lokal': '', Dibatalkan: 'abu', Ditolak: 'bad', Menunggu: 'warn', Disetujui: 'ok', 'Menunggu Review': 'warn', 'Perlu Revisi': 'bad', 'Menunggu Verifikasi': 'warn',
  Aktif: 'ok', Ditagih: 'info', Lunas: 'ok', 'Pekerjaan tambah': 'ok', 'Pekerjaan kurang': 'warn',
  Dicairkan: 'info', Dipertanggungjawabkan: 'info', 'BAST 1 (PHO)': 'info', 'BAST 2 (FHO)': 'ok', 'BAST Subkon': 'info', 'Masa Pemeliharaan': 'warn', 'Siap FHO / Retensi': 'ok', 'Selesai (FHO)': 'ok', 'Jatuh Tempo': 'bad',
  'Belum Mulai': 'abu', Terlambat: 'bad', Terverifikasi: 'info', Dibayar: 'ok', 'Aktif Dipakai': 'ok', Maintenance: 'warn', 'Selesai / Kembali': 'abu', Sewa: 'info', 'Milik Sendiri': 'ok',
  Patuh: 'ok', 'Perlu Perbaikan': 'warn', 'Pelanggaran Berat': 'bad', Rendah: 'ok', Sedang: 'warn', Tinggi: 'bad', Kritis: 'bad', Open: 'warn', 'Dalam Perbaikan': 'info', Closed: 'ok',
  Posted: 'ok', Tersedia: 'ok', 'Stok Rendah': 'bad', Actual: 'info', Commitment: 'warn', Accrual: '' };
const pill = v => v ? `<span class="pill ${PILL[v] ?? ''}">${esc(v)}</span>` : '';
function sel(m, k, r) {
  const v = r[k];
  if (m === 'tender' && k === 'status' && !r.projectCode) return `<button type="button" class="pill st-pill ${PILL[v] ?? ''}" data-stbtn="${r.id}" data-v="${esc(v || '')}" aria-haspopup="menu" title="Ubah status">${esc(v || 'Draft')}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg></button>`;
  if (m === 'tender' && k === 'status' && r.projectCode) return pill(v) + `<span class="sub">terkunci: sudah proyek</span>`;
  if (m === 'procurement' && k === 'status' && v === 'PO Issued') return `<span class="pill info">Sudah ditarik PO</span><span class="sub">${esc(r.poNumber || '')}</span>`;
  if (m === 'procurement' && k === 'status' && v === 'Approved') return `<span class="pill ok">Approved</span><span class="sub">siap ditarik ke PO</span>`;
  if (m === 'approval' && k === 'status' && N(r.levels) > 1) return pill(v) + `<span class="sub">${v === 'Menunggu' ? `tingkat ${N(r.level)} dari ${N(r.levels)}` : `${N(r.levels)} tingkat`}${(r.riwayat || []).filter(x => x.setuju).length ? ' · ' + esc(r.riwayat.filter(x => x.setuju).map(x => x.oleh).join(', ')) : ''}</span>`;
  if (m === 'po' && k === 'poStatus') return pill(v) + (r.zahirPoNumber ? `<span class="sub">Zahir: ${esc(r.zahirPoNumber)}</span>` : '');
  if (m === 'po' && k === 'docNo') return `<a href="#/procurement/${esc(r.id)}">${esc(v || r.kode || '')}</a>`;
  if (m === 'procurement' && k === 'status' && /^Overbudget/.test(v || '')) return `<span class="pill bad">Overbudget</span><span class="sub">menunggu approval</span>`;
  if (m === 'procurement' && k === 'status') return pill(v) + (r.poNumber ? `<span class="sub">${esc(r.poNumber)}${r.zahirPoNumber ? ' · di Zahir' : ''}</span>` : '');
  if (m === 'inventory' && k === 'stockStatus' && r.zahirNonaktif) return pill(v) + '<span class="sub">tidak aktif di Zahir</span>';
  if (k === 'status' || k === 'stockStatus') return pill(v);
  if (k === 'costType') return pill(v);
  if (UANG.has(k)) return rp(v);
  if (m === 'inventory' && k === 'stock') { const max = Math.max(N(r.minStock) * 2, N(v), 1), seg = N(v) <= 0 ? 0 : Math.min(5, Math.max(1, Math.round((N(v) / max) * 5))), cls = r.stockStatus === 'Stok Rendah' || N(v) <= 0 ? 'low' : 'ok'; return `<span class="stk-cell"><b>${angka(v)}</b><i class="stk-bar ${cls}" aria-hidden="true">${[1, 2, 3, 4, 5].map(i => `<s${i <= seg ? ' class="on"' : ''}></s>`).join('')}</i></span>`; }
  if (QTY.has(k)) return angka(v);
  if (TGL.has(k)) return tgl(v);
  if (k === 'planPct' || k === 'actualPct') return angka(v) + '%';
  if (k === 'variance') return `<span style="color:${N(v) < 0 ? 'var(--red)' : 'var(--green)'};font-weight:700">${N(v) > 0 ? '+' : ''}${angka(v)}%</span>`;
  if (k === 'progress') return `<div class="bar sm" style="min-width:90px"><i class="${N(v) >= 100 ? 'g' : ''}" style="width:${Math.min(100, N(v))}%"></i></div><span class="sub">${angka(v)}%</span>`;
  if (m === 'procurement' && k === 'docNo') return `${esc(v || r.kode)}<span class="sub">${tgl(r.requestDate)}${r.rabDoc ? ' · ' + esc(r.rabDoc) : ''}</span>`;
  if (m === 'procurement' && k === 'material') return `${esc(v)}<span class="sub">${angka(r.itemCount)} baris</span>`;
  if (k === 'projectCode' && v && m === 'project' && r._lv != null) { const n = (S.rows.project || []).filter(x => x.parentCode === r.projectCode).length;
    return `<span class="pj-tree" style="--lv:${r._lv}">${r._lv ? '<i class="pj-sik" aria-hidden="true"></i>' : ''}${r.isParent && n ? `<button type="button" class="pj-lipat" data-aksi="pjLipat" data-k="${esc(v)}" aria-expanded="${!PJV.tutup.has(v)}" title="${PJV.tutup.has(v) ? 'Tampilkan' : 'Sembunyikan'} ${n} sub-proyek"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>` : ''}<b>${esc(v)}</b></span>`; }
  if (k === 'projectCode' && v) return m === 'project' ? esc(v) : `<span class="nw">${esc(v)}</span><span class="sub">${esc(namaProyek(v))}</span>`;
  if (m === 'rab' && TAB.tab === 'data' && k === 'rabNo') return `<b>${esc(v)}</b>`;
  if (m === 'project' && k === 'parentCode') { const n = (S.rows.project || []).filter(x => x.parentCode === r.projectCode).length;
    return r.isParent ? `<span class="pill info">Induk</span><span class="sub">${n} sub-proyek</span>` : v ? `<span class="pj-anak">↳ ${esc(v)}</span><span class="sub">${esc(namaProyek(v))}</span>` : '<span class="muted">—</span>'; }
  if (k === 'zahir') return v === 'Terkirim' ? `<span class="pill ok" title="Zahir ID ${esc(r.zahirId)}">Terkirim</span>` : v === 'Gagal' ? `<span class="pill bad" title="${esc(r.zahirError)}">Gagal</span>` : '<span class="pill">Belum</span>';
  if (k === 'type') return v === 'Jasa' ? '<span class="pill info">Jasa</span>' : '<span class="pill">Barang</span>';
  if (k === 'description' && HAL === 'rab') return `<span class="wrap" style="display:block;max-width:280px">${esc(v)}</span>`;
  if (k === 'zahirPo') return v ? `<span class="pill info">${esc(v)}</span>` : r.status === 'PO Issued' ? '<span class="muted small">lokal</span>' : '';
  if (k === 'source') return v === 'CMS' ? '<span class="muted">CMS</span>' : `<span class="pill info">${esc(v)}</span>`;
  if (m === 'bast' && k === 'retentionDue') return v === 'Jatuh Tempo' ? '<span class="pill bad">Jatuh Tempo</span>' : String(v || '').startsWith('Segera') ? `<span class="pill warn">${esc(v)}</span>` : v === 'Selesai' ? '<span class="pill ok">Selesai</span>' : `<span class="muted">${esc(v || '—')}</span>`;
  if (m === 'alat' && k === 'daysLeft') return String(v || '').startsWith('Lewat') || v === 'Hari ini' ? `<span class="pill bad">${esc(v)}</span>` : esc(v || '—');
  if (k === 'apdCompliant' || k === 'riskLevel' || k === 'ownership') return pill(v);
  if (k === 'activity' || k === 'description' || k === 'reason' || k === 'findings') return `<span class="wrap" style="display:block;min-width:200px;max-width:340px">${esc(v)}</span>`;
  return esc(v);
}
const numKol = k => UANG.has(k) || QTY.has(k) || ['planPct', 'actualPct', 'variance', 'progressPct', 'opnamePct', 'dpPct', 'retensiPct', 'ppnPct'].includes(k);
function unduhCSV(nama, kolom, rows) {
  const c = v => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const isi = '﻿' + [kolom.map(x => c(x[1])).join(';'), ...rows.map(r => kolom.map(([k]) => c(typeof r[k] === 'number' ? String(r[k]).replace('.', ',') : r[k])).join(';'))].join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([isi], { type: 'text/csv;charset=utf-8' })); a.download = nama + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function cetak(judul, html) {
  const w = window.open('', '_blank'); if (!w) { toast('Izinkan pop-up untuk mencetak.'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(judul)}</title><style>body{font:12px "Segoe UI",sans-serif;color:#222;margin:24px}h1{font-size:18px;margin:0 0 4px}p{margin:0 0 14px;color:#666}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:5px 7px;text-align:left}th{background:#f2f5f8}td.n{text-align:right}tfoot td{font-weight:700;background:#f7f9fb}.k{display:flex;gap:10px;margin:0 0 14px}.k div{border:1px solid #ddd;border-radius:6px;padding:6px 10px}.k span{display:block;color:#666;font-size:11px}.k b{font-size:14px}</style></head><body><h1>${esc(judul)}</h1><p>${esc(S.boot?.pengaturan?.companyName || S.boot?.ruang?.nama || '')} · dicetak ${esc(waktu(new Date()))}</p>${html}</body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

/* ---------- dashboard ---------- */
const kpi = (label, nilai, sub, warna, ikon) => `<div class="kpi k-${warna}"><span class="ki">${ik(ikon)}</span><div style="min-width:0"><span>${esc(label)}</span><b title="${esc(nilai)}">${esc(nilai)}</b><small>${esc(sub)}</small></div></div>`;
async function pgDasbor() {
  const fp = TAB.filterP || ''; const [d, , bud] = await Promise.all([api('/api/dasbor' + (fp ? '?proyek=' + encodeURIComponent(fp) : '')), muat('project', true), fp ? muatBudget(fp) : null]); const b = d.budget;
  const pj = fp ? (S.rows.project || []).find(p => p.projectCode === fp) : null;
  const warnaBudget = b.persen >= (S.boot.pengaturan.criticalAt || 90) ? 'var(--red)' : b.persen >= (S.boot.pengaturan.warningAt || 80) ? '#E39220' : 'var(--blue)';
  $('#page').innerHTML = `
  <div class="phead"><div><h2>${pj ? esc(pj.projectName) : 'Ringkasan proyek'}</h2><p>${pj ? `${esc(pj.projectCode)} · ${esc(pj.customer || '')} · material budget, nilai budget, dan approval proyek ini.` : `Material budget, approval, dan status proyek ${esc(S.boot.pengaturan.companyName || S.boot.ruang.nama)}.`}</p></div><div class="row"><select id="dP" class="dsb-f" aria-label="Filter proyek"><option value="">Semua proyek</option>${(S.rows.project || []).map(p => `<option value="${esc(p.projectCode)}"${p.projectCode === fp ? ' selected' : ''}>${esc(p.projectCode)} — ${esc(p.projectName)}</option>`).join('')}</select><a class="btn" href="#/project">${ik('project')}Kelola proyek</a><a class="btn primary" href="#/procurement">${ik('plus')}Purchase request</a></div></div>
  <div class="kpis">${kpi('Total proyek', d.kpi.total, `${d.kpi.selesai} selesai`, 'blue', 'project')}${kpi('Proyek berjalan', d.kpi.aktif, 'Sedang dikerjakan', 'green', 'progress')}${kpi('Menunggu approval', d.kpi.menunggu, `${d.kpi.notif} notifikasi aktif`, 'amber', 'approval')}${kpi('Nilai kontrak', rpPendek(d.kpi.kontrak), `${d.tender.aktif} tender aktif · ${rpPendek(d.tender.nilai)}`, 'purple', 'cost')}</div>
  ${bud ? `<div class="panel bud-panel"><div class="panel-h"><h3>Nilai budget proyek</h3><a href="#/project/${esc(pj?.id || '')}">Ubah estimasi</a></div><div class="bud" id="dBud"></div>
    <div class="bud-k" style="margin-top:12px"><div><span>Budget pendapatan / nilai kontrak</span><b>${rp(bud.pendapatan)}</b></div><div><span>Total RAB</span><b>${rp(bud.rab)}</b></div><div><span>PR menunggu / disetujui</span><b>${rp(bud.pr)}</b></div><div><span>PO terbit</span><b>${rp(bud.po)}</b></div></div></div>` : ''}
  <div class="grid2">
    <div class="panel"><div class="panel-h"><h3>Status material budget</h3><a href="#/rab">Detail budget</a></div>
      <div class="donut-w"><div class="donut" style="--p:${b.persen.toFixed(1)}%;--dc:${warnaBudget}"><div><b>${Math.round(b.persen)}%</b><span>terpakai</span></div></div>
      <div class="legend"><div><span>Total budget material</span><b>${rp(b.total)}</b></div><div><span>Actual + komitmen</span><b>${rp(b.terpakai)}</b></div><div><span>Sisa budget</span><b style="color:${b.sisa < 0 ? 'var(--red)' : 'inherit'}">${rp(b.sisa)}</b></div></div></div></div>
    <div class="panel"><div class="panel-h"><h3>Notifikasi & approval</h3><a href="#/approval">Lihat semua</a></div>
      <div class="alerts">${d.alerts.length ? d.alerts.map(a => `<div class="alert ${a.level}"><span class="ai">${a.level === 'bad' ? '⛔' : a.level === 'warn' ? '⚠️' : 'ℹ️'}</span><div><b>${esc(a.title)}</b><p>${esc(a.text)}</p></div><a class="btn small" href="#/${a.route}">Buka</a></div>`).join('') : '<div class="empty">Tidak ada notifikasi aktif.</div>'}</div></div>
  </div>
  <div class="grid2 even">
    <div class="panel"><div class="panel-h"><h3>Proyek</h3><a href="#/project">Lihat semua</a></div><div class="plist">${d.proyek.length ? d.proyek.slice(0, 6).map(p => `<div class="pi"><div class="t"><a class="pi-link" href="#/cost" data-dash-proj="${esc(p.projectCode)}"><b>${esc(p.projectName)}</b></a>${pill(p.status)}</div><small>${esc(p.projectCode)} · ${esc(p.customer)} · biaya ${rpPendek(p.actualCost)} dari budget ${rpPendek(p.budget)}</small><div class="bar sm"><i class="${p.progress >= 100 ? 'g' : ''}" style="width:${Math.min(100, p.progress)}%"></i></div></div>`).join('') : '<div class="empty">Belum ada proyek. <a href="#/project">Tambah proyek</a> atau ambil dari Zahir.</div>'}</div></div>
    <div class="panel"><div class="panel-h"><h3>Budget per jenis RAB</h3><a href="#/reports/kelompok">Lihat laporan</a></div>${panelJenisRab(d.jenisRab || [])}</div>
  </div>
  <div>
    <div class="panel"><div class="panel-h"><h3>Material budget per item</h3><a href="#/rab">Kelola material</a></div>${d.material.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Material</th><th class="num">Budget</th><th class="num">Terpakai</th><th class="num">Sisa</th><th>Status</th></tr></thead><tbody>${d.material.map(r => `<tr><td>${esc(r.material)}<span class="sub">${esc(r.projectCode)}</span></td><td class="num">${angka(r.budgetQty)} ${esc(r.unit)}</td><td class="num">${Math.round(r.utilized)}%</td><td class="num${r.availableQty < 0 ? ' neg' : ''}">${angka(r.availableQty)}</td><td>${pill(r.status)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Belum ada budget material.</div>'}</div>
  </div>`;
  if (bud) gambarBudget($('#dBud'), bud, 'dasbor', 0);
  $('#dP').onchange = e => { TAB.filterP = e.target.value; pgDasbor(); };
  $('#page').onclick = e => { const a = e.target.closest('[data-dash-proj]'); if (a) TAB = { ...TAB, m: 'cost', filterP: a.dataset.dashProj }; };
}

// panel dasbor: nilai budget RAB per jenis (kelompok baris RAB) untuk proyek yang difilter — angka sama dengan laporan Budget per Jenis RAB
function panelJenisRab(rows) {
  if (!rows.length) return '<div class="empty">Belum ada RAB. <a href="#/rab">Buat RAB</a> untuk melihat nilai budget per jenis.</div>';
  const per = new Map(); for (const x of rows) { const o = per.get(x['Jenis RAB']) || { v: 0, n: 0 }; o.v += N(x['Nilai budget']); o.n += N(x['Baris RAB']); per.set(x['Jenis RAB'], o); }
  const tot = [...per.values()].reduce((s, o) => s + o.v, 0), top = [...per].sort((a, b) => b[1].v - a[1].v)[0];
  return `<div class="bud-k" style="margin-bottom:12px"><div><span>Total nilai budget RAB</span><b>${rp(tot)}</b></div><div><span>Jenis RAB</span><b>${angka(per.size)}</b></div><div><span>Terbesar</span><b title="${esc(top[0])}">${esc(top[0])}</b><small class="muted" style="display:block">${tot ? angka(Math.round(top[1].v / tot * 1000) / 10) + '%' : ''}</small></div></div>
    ${grafikBatang(rows, { grup: 'Jenis RAB', seri: ['Nilai budget'] })}`;
}

/* ---------- halaman modul ---------- */
function statistik(m, rows) {
  const jml = (f) => rows.filter(f).length, sum = (k, f = () => true) => rows.filter(f).reduce((s, r) => s + N(r[k]), 0);
  switch (m) {
    case 'tender': return [['Total tender', rows.length, 'Semua tender', 'blue', 'tender'], ['Aktif', jml(r => ['Draft', 'Evaluasi', 'Disetujui Ikut Tender', 'Submitted'].includes(r.status)), 'Belum diputuskan', 'amber', 'progress'], ['Menang', jml(r => r.status === 'Won'), 'Won', 'green', 'approval'], ['Nilai pipeline', rpPendek(sum('estimatedValue', r => !['Lost', 'Cancelled'].includes(r.status))), 'Estimasi nilai', 'purple', 'cost']];
    case 'project': return [['Total proyek', rows.length, 'Seluruh proyek', 'blue', 'project'], ['Berjalan', jml(r => /berjalan|progress|aktif/i.test(r.status || '')), 'Proyek aktif', 'green', 'progress'], ['Belum di Zahir', jml(r => r.zahir !== 'Terkirim'), 'Perlu dikirim', 'amber', 'zahir'], ['Nilai kontrak', rpPendek(sum('contractValue')), 'Portofolio kontrak', 'purple', 'cost']];
    case 'rab': { if (TAB.tab === 'data') rows = S.rows.rab || []; const tot = sum('budgetAmount'), used = rows.reduce((s, r) => s + (N(r.actualQty) + N(r.committedQty) + N(r.reservedQty)) * N(r.unitPrice), 0); return [['Total RAB', rpPendek(tot), `${rows.length} baris barang & jasa`, 'blue', 'rab'], ['Terpakai + komitmen', rpPendek(used), 'Actual, PO, reservasi', 'green', 'progress'], ['Sisa budget', rpPendek(tot - used), 'Belum dialokasikan', 'purple', 'cost'], ['Perlu perhatian', rows.filter(r => ['Exceeded', 'Critical', 'Warning'].includes(r.status)).length + ' baris', 'Warning / kritis / lewat', 'amber', 'approval']]; }
    case 'po': return [['Total PO', rows.length, 'PO dari purchase request', 'blue', 'po'], ['Terkirim ke Zahir', jml(r => r.poStatus === 'Terkirim ke Zahir'), 'Pesanan pembelian Zahir', 'green', 'zahir'], ['PO lokal', jml(r => r.poStatus === 'PO lokal'), 'Belum dikirim ke Zahir', 'amber', 'po'], ['Nilai PO', rpPendek(sum('totalAmount')), 'Total komitmen', 'blue', 'cost']];
    case 'procurement': return [['Total PR', rows.length, 'Semua purchase request', 'blue', 'procurement'], ['Menunggu approval', jml(r => /Menunggu/.test(r.status)), 'Perlu keputusan', 'amber', 'approval'], ['PO terbit', jml(r => r.status === 'PO Issued'), `${jml(r => r.zahirPoNumber)} terkirim ke Zahir`, 'green', 'zahir'], ['Nilai permintaan', rpPendek(sum('totalAmount')), 'Seluruh dokumen', 'purple', 'cost']];
    case 'inventory': { rows = invZahir(rows); const g = gabungGudang(rows); return [['Total item', g.length, 'Barang Zahir', 'blue', 'inventory'], ['Stok rendah', g.filter(r => r.stockStatus === 'Stok Rendah').length, 'Total semua gudang di bawah minimum', 'red', 'approval'], ['Gudang', new Set(rows.map(r => r.warehouse)).size, 'Lokasi stok', 'green', 'project'], ['Total qty', angka(sum('stock')), 'Semua gudang, semua satuan', 'purple', 'stok']]; }
    case 'site': return [['Laporan harian', rows.length, 'Semua laporan', 'blue', 'site'], ['Menunggu review', jml(r => r.status === 'Menunggu Review'), 'Perlu dicek', 'amber', 'approval'], ['Disetujui', jml(r => r.status === 'Disetujui'), 'Selesai direview', 'green', 'approval'], ['Tenaga kerja', angka(sum('workerCount')), 'Total orang-hari', 'purple', 'project']];
    case 'cost': return [['Biaya actual', rpPendek(sum('amount', r => r.costType === 'Actual' && r.status !== 'Cancelled')), 'Sudah terjadi', 'blue', 'cost'], ['Komitmen', rpPendek(sum('amount', r => r.costType === 'Commitment' && r.status !== 'Cancelled')), 'PO terbit', 'amber', 'procurement'], ['Accrual', rpPendek(sum('amount', r => r.costType === 'Accrual' && r.status !== 'Cancelled')), 'Belum ditagih', 'purple', 'rab'], ['Dari Zahir', jml(r => r.source === 'Faktur Zahir'), 'Baris faktur pembelian', 'green', 'zahir']];
    case 'progress': { const dev = rows.filter(r => r.variance < 0).length; return [['Catatan progress', rows.length, 'Semua pengukuran', 'blue', 'progress'], ['Terlambat', dev, 'Aktual < rencana', dev ? 'red' : 'green', 'approval'], ['Rata-rata aktual', angka(rows.length ? sum('actualPct') / rows.length : 0) + '%', 'Semua pekerjaan', 'green', 'progress'], ['Menunggu verifikasi', jml(r => r.status === 'Menunggu Verifikasi'), 'Perlu dicek', 'amber', 'approval']]; }
    case 'vo': { const ok = rows.filter(r => r.status === 'Disetujui'), sg = r => r.voType === 'Pekerjaan kurang' ? -1 : 1; return [['Total VO', rows.length, 'Semua perubahan', 'blue', 'vo'], ['Menunggu approval', jml(r => r.status === 'Menunggu Approval'), 'Belum diputuskan', 'amber', 'approval'], ['Perubahan kontrak', rpPendek(ok.reduce((s, r) => s + sg(r) * N(r.contractChange), 0)), 'VO disetujui', 'green', 'cost'], ['Perubahan biaya', rpPendek(ok.reduce((s, r) => s + sg(r) * N(r.costChange), 0)), 'VO disetujui', 'purple', 'rab']]; }
    case 'termin': return [['Total ditagih', rpPendek(sum('tagihan', r => ['Ditagih', 'Lunas'].includes(r.status))), 'Sudah ke pelanggan', 'blue', 'termin'], ['Lunas', rpPendek(sum('tagihan', r => r.status === 'Lunas')), 'Sudah dibayar', 'green', 'termin'], ['Piutang', rpPendek(sum('tagihan', r => r.status === 'Ditagih')), 'Ditagih, belum lunas', 'amber', 'cost'], ['Retensi ditahan', rpPendek(sum('retensi', r => r.jenis !== 'Retensi' && ['Disetujui', 'Ditagih', 'Lunas'].includes(r.status)) - sum('bruto', r => r.jenis === 'Retensi' && ['Disetujui', 'Ditagih', 'Lunas'].includes(r.status))), 'Belum dicairkan', 'purple', 'approval']];
    case 'subkon': return [['SPK', rows.length, 'Semua SPK', 'blue', 'subkon'], ['Aktif', jml(r => r.status === 'Aktif'), 'Sedang berjalan', 'green', 'project'], ['Nilai SPK aktif', rpPendek(sum('contractValue', r => ['Aktif', 'Selesai'].includes(r.status))), 'Komitmen subkon', 'amber', 'cost'], ['Opname disetujui', rpPendek(sum('dibayar')), 'Sudah jadi biaya', 'purple', 'cost']];
    case 'approval': return [['Menunggu', jml(r => r.status === 'Menunggu'), 'Perlu keputusan', 'amber', 'approval'], ['Disetujui', jml(r => r.status === 'Disetujui'), 'Selesai', 'green', 'approval'], ['Ditolak', jml(r => r.status === 'Ditolak'), 'Perlu tindak lanjut', 'red', 'approval'], ['Nilai menunggu', rpPendek(sum('amount', r => r.status === 'Menunggu')), 'Total pengajuan', 'purple', 'cost']];
    case 'kasbon': return [['Total kasbon', rows.length, 'Semua pengajuan', 'blue', 'kasbon'], ['Dicairkan (terbuka)', jml(r => r.status === 'Dicairkan'), 'Menunggu nota settlement', jml(r => r.status === 'Dicairkan') ? 'amber' : 'green', 'approval'], ['Dana diajukan', rpPendek(sum('amount', r => r.status !== 'Ditolak')), 'Selain ditolak', 'purple', 'cost'], ['Realisasi nota', rpPendek(sum('settledAmount', r => r.status === 'Selesai')), 'Masuk ke biaya proyek', 'green', 'cost']];
    case 'bast': { const j = jml(r => r.retentionDue === 'Jatuh Tempo' || String(r.retentionDue || '').startsWith('Segera')); return [['Total BAST', rows.length, 'PHO, FHO & subkon', 'blue', 'bast'], ['Masa pemeliharaan', jml(r => r.status === 'Masa Pemeliharaan' || r.status === 'BAST 1 (PHO)'), 'Menunggu FHO', 'amber', 'jadwal'], ['Jatuh tempo / segera', j, 'Dalam <= 14 hari', j ? 'red' : 'green', 'approval'], ['Total nilai retensi', rpPendek(sum('retentionAmount')), 'Seluruh dokumen BAST', 'purple', 'termin']]; }
    case 'jadwal': { const tl = jml(r => r.status === 'Terlambat' || r.variance < 0); return [['Paket pekerjaan', rows.length, 'Semua jadwal WBS', 'blue', 'jadwal'], ['Total bobot', angka(sum('weightPct')) + '%', 'Distribusi pekerjaan', 'purple', 'rab'], ['Rata-rata aktual', angka(rows.length ? sum('actualPct') / rows.length : 0) + '%', 'Kemajuan jadwal', 'green', 'progress'], ['Terlambat', tl, 'Aktual < rencana / terlambat', tl ? 'red' : 'green', 'approval']]; }
    case 'absensi': return [['Catatan kerja', rows.length, 'Semua absensi', 'blue', 'absensi'], ['Total HOK', angka(sum('hok')), `${angka(sum('overtimeHours'))} jam lembur`, 'purple', 'site'], ['Belum dibayar', rpPendek(sum('netWage', r => r.status !== 'Dibayar')), `${jml(r => r.status !== 'Dibayar')} catatan terbuka`, 'amber', 'kasbon'], ['Sudah dibayar', rpPendek(sum('netWage', r => r.status === 'Dibayar')), 'Masuk ke Project Costing', 'green', 'cost']];
    case 'alat': { const jt = jml(r => String(r.daysLeft || '').startsWith('Lewat') || r.daysLeft === 'Hari ini' || r.status === 'Jatuh Tempo'); return [['Unit tercatat', rows.length, 'Alat sewa & milik', 'blue', 'alat'], ['Aktif dipakai', jml(r => r.status === 'Aktif Dipakai'), 'Sedang beroperasi', 'green', 'project'], ['Jatuh tempo / lewat', jt, 'Perlu perpanjangan/kembali', jt ? 'red' : 'green', 'approval'], ['Total biaya alat', rpPendek(sum('totalCost')), 'Akumulasi pemakaian', 'purple', 'cost']]; }
    case 'hse': return [['Total inspeksi', rows.length, 'Semua laporan K3', 'blue', 'hse'], ['Belum ditutup', jml(r => r.status !== 'Closed'), 'Open / dalam perbaikan', jml(r => r.status !== 'Closed') ? 'amber' : 'green', 'approval'], ['Risiko tinggi/kritis', jml(r => ['Tinggi', 'Kritis'].includes(r.riskLevel)), 'Perlu mitigasi segera', jml(r => ['Tinggi', 'Kritis'].includes(r.riskLevel)) ? 'red' : 'green', 'peringatan'], ['Total peserta K3', angka(sum('participants')), 'Toolbox & inspeksi', 'purple', 'users']];
  }
  return [];
}
const tDesainCetak = m => DOK_MODUL[m] && boleh({ po: 'po' }[m] || m, 'cetak') ? `<a class="btn" href="#/${m}/desain-cetak" title="Ubah tampilan dokumen cetak modul ini">${ik('cetak')}Desain cetak</a>` : '';
const TOMBOL_EKSTRA = {
  project: () => `<div class="vw-seg" role="group" aria-label="Tampilan daftar proyek"><button type="button" data-aksi="pjTampil" data-v="tabel" aria-pressed="${PJV.v !== 'pohon'}">${ik('reports')}Tabel</button><button type="button" data-aksi="pjTampil" data-v="pohon" aria-pressed="${PJV.v === 'pohon'}">${ik('project')}Hirarki</button></div>${boleh('project', 'tambah') ? `<button class="btn" type="button" data-aksi="imporProyek" title="Tambah banyak proyek sekaligus dari file Excel / CSV">${ik('unduh')}Impor proyek</button>` : ''}${boleh('project', 'tambah') && S.boot?.zahir ? `<button class="btn" type="button" data-aksi="tarikProyek" title="Ambil proyek yang dibuat/diubah di Zahir. Berjalan otomatis tiap 5 menit selama CMS terbuka dan Anda masuk Zahir.">${ik('zahir')}Tarik dari Zahir</button>` : ''}`,
  rab: () => boleh('rab', 'tambah') ? `<button class="btn" type="button" data-aksi="imporRabDok">${ik('unduh')}Impor RAB</button>` : '',
  inventory: () => `<button class="btn" type="button" data-aksi="daftarKelompok">${ik('rab')}Kelompok produk</button>${boleh('inventory', 'tambah') ? `<button class="btn primary" type="button" data-aksi="produkBaru">${ik('plus')}Produk baru</button>` : ''}<button class="btn" type="button" data-aksi="lacakBarang">${ik('cari')}Lacak barang</button>${boleh('inventory', 'proses') ? `<button class="btn" type="button" data-aksi="sinkronBarang">${ik('sinkron')}Sinkronkan barang & gudang Zahir</button>` : ''}${boleh('inventory', 'tambah') ? `<button class="btn" type="button" data-aksi="gerak">${ik('stok')}Transaksi stok</button>` : ''}`,
  cost: () => `<a class="btn" href="#/cost">${ik('cost')}Ringkasan biaya</a>${boleh('cost', 'proses') ? `<button class="btn" type="button" data-aksi="tarikBiaya">${ik('zahir')}Tarik biaya dari Zahir</button>` : ''}`,
  jadwal: () => boleh('jadwal', 'proses') ? `<button class="btn" type="button" data-aksi="tarikJadwalRab" title="Buat paket jadwal WBS otomatis dari RAB proyek terpilih">${ik('rab')}Tarik WBS dari RAB</button>` : '',
  absensi: () => boleh('absensi', 'proses') ? `<button class="btn" type="button" data-aksi="postUpahSemua" title="Posting upah tukang yang belum dibayar ke Project Costing">${ik('cost')}Posting upah ke biaya</button>` : '',
};
// modul yang barisnya bisa sangat banyak: diambil per halaman dari server (filter, cari, urut, total di PostgreSQL)
const SRV_HAL = new Set(['cost', 'approval', 'site', 'progress']);
const modeServer = m => SRV_HAL.has(m) || (m === 'inventory' && TAB.tab === 'gerak');
const kunciServer = m => m === 'inventory' ? 'movement' : m;
function qsHal(extra = {}) { const q = new URLSearchParams({ hal: TAB.hal, per: TAB.per || 50, ...extra }); if (TAB.filterP) q.set('proyek', TAB.filterP); if (TAB.filterS) q.set('status', TAB.filterS); const cari = ($('#fq')?.value ?? S.q ?? '').trim(); if (cari) q.set('q', cari); if (TAB.sort) { q.set('urut', TAB.sort); q.set('arah', TAB.dir > 0 ? 'asc' : 'desc'); } return q; }
async function muatHal() { const m = kunciServer(HAL); const r = await api(`/api/m/${m}?${qsHal()}`); S.rows[m] = r.rows; TAB.srv = r; return r; }
async function semuaHal() { return (await api(`/api/m/${kunciServer(HAL)}?${qsHal({ semua: '1', hal: 1 })}`)).rows; }
const segarHal = debounce(async () => { try { await muatHal(); gambarTabel(); } catch (x) { toast(x.message, 'galat'); } }, 200);
function statistikSrv(m, s) {
  switch (m) {
    case 'cost': return [['Biaya actual', rpPendek(s.actual), 'Sudah terjadi', 'blue', 'cost'], ['Komitmen', rpPendek(s.komitmen), 'PO terbit', 'amber', 'procurement'], ['Accrual', rpPendek(s.accrual), 'Belum ditagih', 'purple', 'rab'], ['Dari Zahir', angka(s.zahir), 'Baris faktur & buku besar', 'green', 'zahir']];
    case 'approval': return [['Menunggu', s.menunggu, 'Perlu keputusan', 'amber', 'approval'], ['Disetujui', s.disetujui, 'Selesai', 'green', 'approval'], ['Ditolak', s.ditolak, 'Perlu tindak lanjut', 'red', 'approval'], ['Nilai menunggu', rpPendek(s.nilai), 'Total pengajuan', 'purple', 'cost']];
    case 'site': return [['Laporan harian', s.total, 'Semua laporan', 'blue', 'site'], ['Menunggu review', s.review, 'Perlu dicek', 'amber', 'approval'], ['Disetujui', s.disetujui, 'Selesai direview', 'green', 'approval'], ['Tenaga kerja', angka(s.pekerja), 'Total orang-hari', 'purple', 'project']];
    case 'progress': return [['Catatan progress', s.total, 'Semua pengukuran', 'blue', 'progress'], ['Terlambat', s.terlambat, 'Aktual < rencana', s.terlambat ? 'red' : 'green', 'approval'], ['Rata-rata aktual', angka(s.rata) + '%', 'Semua pekerjaan', 'green', 'progress'], ['Menunggu verifikasi', s.verifikasi, 'Perlu dicek', 'amber', 'approval']];
  }
  return [];
}
const modE = () => HAL === 'subkon' && TAB.tab === 'opname' ? 'opname' : HAL;   // modul baris yang sedang tampil (tab Opname di halaman Subkontraktor)
const MODUL_LAMPIRAN = new Set(['tender', 'vo', 'procurement', 'po', 'site', 'subkon', 'opname', 'termin', 'progress', 'cost', 'kasbon', 'bast', 'alat', 'hse', 'penerimaan']);
const AWAL_FORM = { termin: { ppnPct: 11, retensiPct: 5 }, subkon: { retensiPct: 5 }, bast: { jenis: 'BAST 1 (PHO)', status: 'BAST 1 (PHO)', retentionDays: 90 }, jadwal: { status: 'Belum Mulai' }, absensi: { hok: 1, role: 'Tukang Batu', status: 'Draft' }, alat: { ownership: 'Sewa', rateUnit: 'Hari', status: 'Aktif Dipakai' }, hse: { jenis: 'Toolbox Meeting', apdCompliant: 'Patuh', riskLevel: 'Rendah', status: 'Open' } };
let TAB = { m: '', filterP: '', filterS: '', filterG: '', tab: 'data', sort: null, dir: 1, hal: 1, per: 50, semua: false };
async function pgModul(m) {
  const def = MODUL[m]; if (TAB.m !== m) TAB = { m, filterP: '', filterS: '', filterG: '', tab: 'data', sort: null, dir: 1, hal: 1, per: 50, semua: false };
  const pakaiProyek = def.fields.some(f => f[0] === 'projectCode');
  const srv = SRV_HAL.has(m);
  const [r0] = await Promise.all([srv ? muatHal() : muat(m, true), m !== 'project' ? muat('project') : null, m === 'inventory' ? master('gudang') : null]);
  const rows = srv ? r0.rows : r0;
  const statusOpt = srv ? r0.status : [...new Set((m === 'subkon' && TAB.tab === 'opname' ? S.rows.opname || [] : rows).map(r => r.status || r.stockStatus).filter(Boolean))];
  const modAct = m === 'subkon' && TAB.tab === 'opname' ? 'subkon' : m;
  const tTambah = m === 'po' ? boleh('po', 'tambah') : boleh(modAct, 'tambah');
  const tCetak = boleh(modAct, 'cetak');
  const eks = (typeof TOMBOL_EKSTRA[m] === 'function' ? TOMBOL_EKSTRA[m]() : (TOMBOL_EKSTRA[m] || '')) + tDesainCetak(m);
  const stats = srv ? statistikSrv(m, r0.stat) : statistik(m, rows);
  const statHtml = stats.map(([label, nilai, sub, warna], idx) => `<div class="m-stat k-${warna}${idx === 0 ? ' act' : ''}"><span class="m-stat-l">${esc(label)}</span><div class="m-stat-v"><b title="${esc(nilai)}">${esc(nilai)}</b>${idx > 0 ? '<i class="dot-st" aria-hidden="true"></i>' : ''}</div><small>${esc(sub)}</small></div>`).join('');
  const kurvaTab = (m === 'progress' || m === 'jadwal') && TAB.tab === 'kurva';
  $('#page').innerHTML = `
    <div class="m-box">
      <div class="m-box-head"><div class="m-box-title"><h2>${esc(def.title)}</h2>${def.desc ? `<p>${esc(def.desc)}</p>` : ''}</div><div class="row">${eks}${tCetak ? `<button class="btn" type="button" data-aksi="csv">${ik('unduh')}CSV</button><button class="btn" type="button" data-aksi="cetak">${ik('cetak')}Cetak</button>` : ''}${!def.action || !tTambah ? '' : `<button class="btn ${m === 'approval' ? '' : 'primary'}" type="button" data-aksi="tambah">${ik('plus')}${esc(m === 'subkon' && TAB.tab === 'opname' ? MODUL.opname.action : def.action)}</button>`}</div></div>
      ${stats.length ? `<div class="m-stats">${statHtml}</div>` : ''}
      <div class="m-box-body">
        ${m === 'rab' ? `<div class="tabs page-tabs"><button type="button" data-tab="data" class="${TAB.tab === 'data' ? 'on' : ''}">Dokumen RAB</button><button type="button" data-tab="baris" class="${TAB.tab === 'baris' ? 'on' : ''}">Kontrol budget per baris</button></div>` : ''}
        ${m === 'subkon' ? `<div class="tabs page-tabs"><button type="button" data-tab="data" class="${TAB.tab === 'data' ? 'on' : ''}">SPK</button><button type="button" data-tab="opname" class="${TAB.tab === 'opname' ? 'on' : ''}">Opname</button></div>` : ''}
        ${m === 'progress' ? `<div class="tabs page-tabs"><button type="button" data-tab="data" class="${TAB.tab === 'data' ? 'on' : ''}">Catatan progress</button><button type="button" data-tab="kurva" class="${TAB.tab === 'kurva' ? 'on' : ''}">Kurva S</button></div>` : ''}
        ${m === 'jadwal' ? `<div class="tabs page-tabs"><button type="button" data-tab="data" class="${TAB.tab === 'data' ? 'on' : ''}">Timeline &amp; Gantt</button><button type="button" data-tab="kurva" class="${TAB.tab === 'kurva' ? 'on' : ''}">Grafik Kurva S</button></div>` : ''}
        ${kurvaTab ? `<div class="panel"></div>` : `
        <div class="tools"><input type="search" autocomplete="off" id="fq" placeholder="Cari di ${esc(def.title)}…" value="${esc(S.q)}">
          ${m === 'inventory' && TAB.tab !== 'gerak' ? `<select id="fg" aria-label="Filter gudang"><option value="">All warehouse</option>${[...new Set(invZahir(S.rows.inventory || []).map(r => r.warehouse).filter(Boolean))].sort().map(g => `<option${TAB.filterG === g ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select>` : ''}
          ${pakaiProyek ? `<select id="fp"><option value="">Semua proyek</option>${(S.rows.project || []).map(p => `<option value="${esc(p.projectCode)}"${TAB.filterP === p.projectCode ? ' selected' : ''}>${esc(p.projectCode)} — ${esc(p.projectName)}</option>`).join('')}</select>` : ''}
          ${statusOpt.length ? `<select id="fs"><option value="">Semua status</option>${statusOpt.map(s => `<option${TAB.filterS === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>` : ''}
          <button class="btn small ghost hide" type="button" id="tReset" data-aksi="resetFilter">Reset filter</button>
          <span class="sp"></span><span class="t-showing" id="tShowing"></span>
          <button class="btn small dp-tog" type="button" data-aksi="dpane" aria-pressed="${dpAktif()}" title="Tampilkan/sembunyikan panel detail di kanan">${ik('dpane')}Panel detail</button></div>
        ${m === 'jadwal' ? '<div id="jdwGantt"></div>' : ''}
        <div class="dp-wrap" id="dpWrap"><div class="dp-main"><div class="tbl-wrap m-card" data-tabel></div><div class="tbl-foot"><p class="muted small" id="tInfo"></p><div class="lap-pg" id="tPg"></div></div></div>
          <aside class="dpane" id="dpane" aria-label="Detail" hidden></aside></div>`}
      </div>
    </div>`;
  if (m === 'inventory' && TAB.tab === 'gerak') await muatHal();
  if (m === 'rab' && TAB.tab === 'data') S.rows.rabdoc = await api('/api/rabdoc');
  if (m === 'subkon') S.rows.opname = await api('/api/m/opname');
  if (kurvaTab) await pgKurva(); else gambarTabel();
  if (m === 'project') autoProyek();
}
// inventory "Semua gudang": satu baris per barang, qty = total semua gudang
// min. stok untuk tampilan All warehouse dibaca dari gudang Head Quarter (bila barang ada di sana)
const HQ = w => /head\s*qua?rt?er|^hq$|kantor pusat/i.test(String(w || ''));
function gabungGudang(rows) {
  const peta = new Map();
  for (const r of rows) { const k = r.zahirProductId || String(r.material || '').toLowerCase(); const o = peta.get(k);
    if (!o) peta.set(k, { ...r, warehouse: 'All warehouse', stock: N(r.stock), _gabung: 1, minStock: N(r.minStock), _hq: HQ(r.warehouse) });
    else { o.stock += N(r.stock); o._gabung++; if (HQ(r.warehouse) && !o._hq) { o.minStock = N(r.minStock); o._hq = true; } else if (!o._hq) o.minStock = Math.max(o.minStock, N(r.minStock)); } }
  return [...peta.values()].map(o => ({ ...o, stockStatus: o.stock < o.minStock ? 'Stok Rendah' : 'Tersedia' }));
}
// hanya gudang Zahir yang ditampilkan (baris lama seperti "Gudang Proyek" disembunyikan)
const invZahir = rows => { const gz = new Set((MASTER.gudang || []).map(g => g.nama)); return gz.size ? rows.filter(r => gz.has(r.warehouse)) : rows; };
function barisTersaring() {
  const m = HAL, def = MODUL[m]; const gerak = m === 'inventory' && TAB.tab === 'gerak';
  if (modeServer(m)) return S.rows[kunciServer(m)] || [];   // sudah disaring & diurutkan server
  const q = ($('#fq')?.value || S.q || '').trim().toLowerCase(); let rows = (gerak ? S.rows.movement : m === 'rab' && TAB.tab === 'data' ? S.rows.rabdoc : S.rows[modE()]) || [];
  if (m === 'inventory' && !gerak) { rows = invZahir(rows); rows = TAB.filterG ? rows.filter(r => r.warehouse === TAB.filterG) : gabungGudang(rows); }
  return rows.filter(r => (!TAB.filterP || r.projectCode === TAB.filterP) && (!TAB.filterS || (r.status || r.stockStatus) === TAB.filterS) && (!q || Object.values(r).some(v => String(v ?? '').toLowerCase().includes(q)) || namaProyek(r.projectCode).toLowerCase().includes(q)));
}
const KOL_GERAK = [['date', 'Tanggal'], ['type', 'Jenis'], ['projectCode', 'Proyek'], ['material', 'Material'], ['warehouse', 'Gudang'], ['qty', 'Qty'], ['unit', 'Satuan'], ['reference', 'Referensi'], ['oleh', 'Oleh']];
const KOL_RABDOC = [['rabNo', 'No. RAB'], ['date', 'Tanggal'], ['projectCode', 'Proyek'], ['description', 'Keterangan'], ['itemCount', 'Baris'], ['barang', 'Barang'], ['jasa', 'Jasa'], ['total', 'Total RAB'], ['status', 'Status budget']];
function kolomAktif() { const m = HAL, def = MODUL[m]; if (m === 'subkon' && TAB.tab === 'opname') return MODUL.opname.columns.map(k => [k, MODUL.opname.labels[k] || k]); return m === 'inventory' && TAB.tab === 'gerak' ? KOL_GERAK : m === 'rab' && TAB.tab === 'data' ? KOL_RABDOC : def.columns.map(k => [k, def.labels[k] || k]); }
const TONG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 11v6M14 11v6M6 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5L18 7M9 7V4.5h6V7"/></svg>';
const tHapus = (r, id, label) => `<button class="btn small danger ikon" type="button" data-r="${r}" data-id="${id}" title="${label}" aria-label="${label}">${TONG}</button>`;
const tLacak = r => `<button class="btn small" type="button" data-r="lacak" data-mat="${esc(r.material || '')}" data-ic="${esc(r.itemCode || '')}" title="Lihat barang ini ada di PR, PO, penerimaan dan pemakaian mana saja">${ik('cari')}Lacak</button>`;
const infoSinkronBarang = k => !k ? '' : k.barang === 0 ? ' Zahir tidak mengirim satu pun barang: cek apakah perusahaan Zahir yang terhubung sudah benar dan akun Anda boleh melihat data barang.'
  : k.persediaan === 0 ? ` Dari ${k.barang} barang di Zahir tidak ada yang bertipe persediaan aktif (semua jasa / non-persediaan / tidak aktif), jadi tidak masuk Inventory.` : '';
/* ---------- panel detail di kanan (tampilan Modern) ---------- */
const dpAktif = () => modeUI() === 'modern' && keep.get('dpane') !== false;
const idBaris = r => String(r.id ?? r.kode ?? r[def0(HAL)] ?? '');
function segarPanel() {
  const ap = $('#dpane'), w = $('#dpWrap'); if (!ap || !w) return;
  const r = dpAktif() && TAB.dpPilih ? (TAB.dpRows || []).find(x => idBaris(x) === TAB.dpPilih) : null;
  if (!r) { ap.hidden = true; w.classList.remove('buka'); return; }
  gambarPanel(r); ap.hidden = false; w.classList.add('buka');
}
function gambarPanel(r) {
  const m = HAL, def = MODUL[m] || {}, opn = m === 'subkon' && TAB.tab === 'opname', gerak = m === 'inventory' && TAB.tab === 'gerak';
  const kol = kolomAktif(), lab = Object.fromEntries(kol);
  for (const f of (opn ? MODUL.opname : def).fields || []) if (!lab[f[0]] && f[2] !== 'hidden') lab[f[0]] = f[1];
  for (const [k, l] of Object.entries((opn ? MODUL.opname : def).labels || {})) if (!lab[k]) lab[k] = l;
  const kosong = v => v == null || v === '' || (Array.isArray(v) && !v.length);
  const judulK = kol[0]?.[0], judul = r.kode || r[def0(m)] || (judulK ? r[judulK] : '') || '—';
  const nama = r.projectName || r.material || r.vendor || r.customer || r.description || '';
  const st = r.status || r.poStatus || r.stockStatus;
  const baris = Object.entries(lab).filter(([k]) => !kosong(r[k]) && typeof r[k] !== 'object').map(([k, l]) => {
    let v; try { v = gerak && k === 'date' ? tgl(r[k]) : sel(m, k, r); } catch { v = esc(String(r[k])); }
    return `<div class="dp-f${numKol(k) ? ' num' : ''}"><dt>${esc(l)}</dt><dd>${v}</dd></div>`; }).join('');
  $('#dpane').innerHTML = `<div class="dp-h"><div class="dp-ht"><span class="dp-k">${esc(String(judul))}</span>${nama && nama !== judul ? `<b>${esc(nama)}</b>` : ''}${r.projectCode && !r.projectName ? `<small>${esc(r.projectCode)}${namaProyek(r.projectCode) ? ' — ' + esc(namaProyek(r.projectCode)) : ''}</small>` : ''}</div>
      <button class="icon-btn" type="button" data-aksi="dpTutup" aria-label="Tutup panel detail"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    ${st ? `<div class="dp-st"><span class="pill ${PILL[st] ?? ''}">${esc(st)}</span></div>` : ''}
    <dl class="dp-dl">${baris || '<p class="muted">Tidak ada isian.</p>'}</dl>
    ${gerak ? '' : `<div class="dp-act">${aksiBaris(modE(), r)}</div>`}`;
}
function pilihBaris(tr) {
  const r = (TAB.dpRows || [])[+tr.dataset.i]; if (!r) return;
  const k = idBaris(r); TAB.dpPilih = TAB.dpPilih === k && !$('#dpane').hidden ? '' : k;   // klik baris yang sama lagi = tutup
  for (const x of document.querySelectorAll('#page tr.dp-r')) x.classList.toggle('dp-sel', x === tr && !!TAB.dpPilih);
  segarPanel();
}
$('#page').addEventListener('click', e => {
  if (!dpAktif()) return; const tr = e.target.closest('[data-tabel] tbody tr.dp-r'); if (!tr) return;
  if (e.target.closest('button, a, input, select, textarea, label, [data-stbtn], .act')) return;   // tombol di baris tetap bekerja seperti biasa
  pilihBaris(tr);
});
$('#page').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('[data-tabel] tbody tr.dp-r')) { e.preventDefault(); pilihBaris(e.target); }
  if (e.key === 'Escape' && TAB.dpPilih && !$('#dpane')?.hidden) { TAB.dpPilih = ''; for (const x of document.querySelectorAll('#page tr.dp-sel')) x.classList.remove('dp-sel'); segarPanel(); } });
// tombol cetak dokumen resmi per baris (template di Pengaturan → Desain dokumen cetak)
// jenis dokumen cetak per modul (editor desain dibuka dari modulnya: #/po/desain-cetak)
const DOK_MODUL = { rab: ['rab'], procurement: ['pr'], po: ['po'], subkon: ['spk', 'opname'], bast: ['bast'], termin: ['invoice', 'kuitansi'], kasbon: ['kasbon'] };
const modulDok = j => Object.keys(DOK_MODUL).find(m => DOK_MODUL[m].includes(j));
const CETAK_MODUL = { procurement: [['pr', 'Cetak PR']], po: [['po', 'Cetak PO']], subkon: [['spk', 'Cetak SPK']], opname: [['opname', 'Cetak berita acara opname']], bast: [['bast', 'Cetak BAST']], termin: [['invoice', 'Cetak invoice'], ['kuitansi', 'Cetak kuitansi']], kasbon: [['kasbon', 'Cetak bukti kasbon']] };
const tCetakDok = (j, id, judul, teks) => `<button class="btn small${teks ? '' : ' ikon'}" type="button" data-r="cetakDok" data-j="${j}" data-id="${esc(id)}" title="${esc(judul)}" aria-label="${esc(judul)}">${ik('cetak')}${teks ? esc(teks) : ''}</button>`;
function aksiBaris(m, r) {
  const b = [];
  const modCetak = m === 'procurement' && r.poNumber ? 'procurement' : m, izinCetak = { po: 'po', opname: 'subkon' }[m] || m;
  if (m === 'rab' && TAB.tab === 'data' && boleh('rab', 'cetak')) b.push(tCetakDok('rab', r.kode, 'Cetak RAB'));
  else if (CETAK_MODUL[modCetak] && boleh(izinCetak, 'cetak')) for (const [j, judul] of CETAK_MODUL[modCetak]) b.push(tCetakDok(j, r.id, judul, m === 'termin' ? (j === 'invoice' ? 'Invoice' : 'Kuitansi') : ''));
  if (m === 'rab' && TAB.tab === 'data') {
    b.push(`<button class="btn small" type="button" data-r="bukaRab" data-k="${esc(r.kode)}">${boleh('rab', 'ubah') ? 'Edit' : 'Buka'}</button>`);
    if (boleh('rab', 'hapus')) b.push(`<button class="btn small danger ikon" type="button" data-r="hapusRab" data-k="${esc(r.kode)}" title="Hapus ${esc(r.kode)}" aria-label="Hapus ${esc(r.kode)}">${TONG}</button>`);
    return b.join('');
  }
  if (m === 'rab') return `<button class="btn small" type="button" data-r="bukaRab" data-k="${esc(r.rabDoc || '')}"${r.rabDoc ? '' : ' disabled'}>Buka RAB</button>`;
  const klip = (mod, ref) => `<button class="btn small ikon" type="button" data-r="lampiran" data-lm="${mod}" data-lr="${esc(ref)}" title="Lampiran" aria-label="Lampiran ${esc(ref)}">${ik('klip')}</button>`;
  const kunciSt = { vo: ['Disetujui'], termin: ['Disetujui', 'Ditagih', 'Lunas'], subkon: ['Aktif', 'Selesai'], opname: ['Disetujui'] }[m];
  if (kunciSt) {
    if (m === 'termin' && r.status === 'Disetujui' && boleh('termin', 'proses')) b.push(`<button class="btn small primary" type="button" data-r="terminZahir" data-id="${r.id}">${ik('zahir')}Kirim ke Zahir</button><button class="btn small" type="button" data-r="terminStatus" data-st="Ditagih" data-id="${r.id}" title="Faktur dibuat manual di Zahir">Tandai ditagih</button>`);
    if (m === 'termin' && ['Disetujui', 'Ditagih'].includes(r.status) && boleh('termin', 'proses')) b.push(`<button class="btn small ok" type="button" data-r="terminStatus" data-st="Lunas" data-id="${r.id}">Lunas</button>`);
    if (m === 'termin' && r.zahirInvoiceNo) b.push(`<span class="putus">Zahir<small>${esc(r.zahirInvoiceNo)}</small></span>`);
    if (m === 'subkon' && r.status === 'Aktif' && boleh('subkon', 'tambah')) b.push(`<button class="btn small primary" type="button" data-r="opname" data-id="${r.id}">Opname</button>`);
    b.push(klip(m, r.kode));
    if (!kunciSt.includes(r.status)) {
      if (boleh(m, 'ubah')) b.push(`<button class="btn small" type="button" data-r="ubah" data-id="${r.id}">Ubah</button>`);
      if (boleh(m, 'hapus')) b.push(tHapus('hapus', r.id, 'Hapus ' + esc(r.kode)));
    }
    return b.join('');
  }
  if (m === 'tender' && !r.projectCode && r.status === 'Won' && boleh('project', 'tambah')) b.push(`<button class="btn small primary" type="button" data-r="jadikanProyek" data-id="${r.id}">Jadikan proyek</button>`);
  if (m === 'project' && r.isParent) { b.push(`<button class="btn small" type="button" data-r="rekapInduk" data-k="${esc(r.projectCode)}" title="Rekap anggaran semua sub-proyek">${ik('rab')}Rekap</button>`); if (boleh('project', 'tambah')) b.push(`<a class="btn small ghost" href="#/project/baru?induk=${encodeURIComponent(r.projectCode)}" title="Tambah sub-proyek di bawah ${esc(r.projectCode)}">${ik('plus')}Sub</a>`); }
  if (m === 'project' && r.zahir !== 'Terkirim' && boleh('project', 'proses')) b.push(`<button class="btn small" type="button" data-r="kirimProyek" data-id="${r.id}" title="${esc(r.zahirError || 'Belum dikirim ke Zahir')}">${ik('zahir')}Kirim</button>`);
  if (m === 'approval') { if (r.status === 'Menunggu') { const alasan = tanpaHak(r); b.push(alasan ? `<span class="putus muted" title="Bukan wewenang Anda: ${esc(alasan)}">Bukan wewenang<small>${esc(alasan.startsWith('di atas') ? 'di atas batas' : alasan.startsWith('menunggu') ? alasan : alasan.startsWith('tanpa izin') ? 'tanpa izin proses' : 'tanpa hak jenis ini')}</small></span>` : `<button class="btn small ok" type="button" data-r="setuju" data-id="${r.id}">Setujui</button><button class="btn small danger" type="button" data-r="tolak" data-id="${r.id}">Tolak</button>`); } else b.push(`<span class="putus">${esc(r.decidedBy || '')}<small>${tgl(r.decidedAt)}</small></span>`); return b.join(''); }
  if (m === 'po') {
    if (boleh('po', 'ubah')) b.push(`<button class="btn small" type="button" data-r="po" data-id="${r.id}">Edit PO</button>`);
    else b.push(`<button class="btn small" type="button" data-r="po" data-id="${r.id}">Lihat PO</button>`);
    if (boleh('procurement', 'ubah')) b.push(`<a class="btn small ghost" href="#/procurement/${esc(r.id)}">Edit PR</a>`);
    if (boleh('po', 'proses')) b.push(`<button class="btn small" type="button" data-r="terima" data-id="${r.id}" title="Penerimaan barang / BAPP jasa">${ik('stok')}Terima</button>`);
    b.push(klip('procurement', r.kode));
    if (boleh('po', 'hapus')) b.push(tHapus('hapusPO', r.id, 'Hapus PO ' + esc(r.poNumber || '')));
    return b.join('');
  }
  if (m === 'procurement') {
    if (r.status === 'PO Issued') {
      if (boleh('procurement', 'ubah')) b.push(`<button class="btn small" type="button" data-r="ubah" data-id="${r.id}">Edit PR</button>`);
      b.push(`<button class="btn small" type="button" data-r="po" data-id="${r.id}">${boleh('po', 'ubah') ? 'Edit PO' : 'Buka PO'}</button>`);
      b.push(klip('procurement', r.kode));
      return b.join('');
    }
    if (r.status === 'Approved' && boleh('po', 'tambah')) b.push(`<button class="btn small primary" type="button" data-r="po" data-id="${r.id}">Tarik ke PO</button>`);
    if (boleh('procurement', 'ubah')) b.push(`<button class="btn small" type="button" data-r="ubah" data-id="${r.id}">Edit</button>`);
    b.push(klip('procurement', r.kode));
    if (boleh('procurement', 'hapus')) b.push(tHapus('hapus', r.id, 'Hapus ' + esc(r.kode)));
    return b.join('');
  }
  const kunci = (m === 'absensi' && (r.status === 'Dibayar' || !!r.costKode)) || (m === 'alat' && !!r.costKode) || (m === 'kasbon' && ['Disetujui', 'Dicairkan', 'Dipertanggungjawabkan', 'Selesai'].includes(r.status));
  if (m === 'kasbon' && r.status === 'Disetujui' && boleh('kasbon', 'proses')) b.push(`<button class="btn small primary" type="button" data-r="cairkanKasbon" data-id="${r.id}">Cairkan</button>`);
  if (m === 'kasbon' && ['Disetujui', 'Dicairkan'].includes(r.status) && boleh('kasbon', 'proses')) b.push(`<button class="btn small ok" type="button" data-r="settleKasbon" data-id="${r.id}">Settlement</button>`);
  if (m === 'kasbon' && r.costKode) b.push(`<span class="putus">Biaya<small>${esc(r.costKode)}</small></span>`);
  if (m === 'bast' && ['Siap FHO / Retensi', 'Selesai (FHO)'].includes(r.status)) b.push(`<a class="btn small ghost" href="#/termin">Termin retensi</a>`);
  if (m === 'absensi' && !r.costKode && r.status !== 'Dibayar' && boleh('absensi', 'proses')) b.push(`<button class="btn small" type="button" data-r="postAbsensi" data-id="${r.id}">Post biaya</button>`);
  if (m === 'absensi' && r.costKode) b.push(`<span class="putus">Biaya<small>${esc(r.costKode)}</small></span>`);
  if (m === 'alat' && !r.costKode && boleh('alat', 'proses')) b.push(`<button class="btn small" type="button" data-r="postAlat" data-id="${r.id}">Post biaya</button>`);
  if (m === 'alat' && r.costKode) b.push(`<span class="putus">Biaya<small>${esc(r.costKode)}</small></span>`);
  if (m === 'inventory' && r._gabung) return `${tLacak(r)}<span class="muted small">${r._gabung} gudang</span>`;
  if (m === 'inventory') b.push(tLacak(r));
  if (m === 'inventory' && r.zahirProductId) { if (boleh('inventory', 'hapus')) b.push(tHapus('hapus', r.id, 'Hapus ' + esc(r.material))); return b.join(''); }   // data barang mengikuti Zahir: tidak diubah di CMS
  if (MODUL_LAMPIRAN.has(m) && r.kode) b.push(klip(m, r.kode));
  if (!kunci && boleh(m, 'ubah')) b.push(`<button class="btn small" type="button" data-r="ubah" data-id="${r.id}">Ubah</button>`);
  if (!kunci && boleh(m, 'hapus')) b.push(tHapus('hapus', r.id, 'Hapus ' + esc(r.kode)));
  return b.join('');
}
const def0 = m => MODUL[m]?.kode || '';
// hak approval & modul pengguna yang sedang masuk (diatur pemilik data di menu Pengguna); '' = boleh
function tanpaHak(r) { if (!boleh('approval', 'proses')) return 'tanpa izin approval'; const h = S.boot?.pengguna?.hak; if (!h || h.semua) return ''; if (!(h.jenis || []).includes(r.docType)) return `tidak punya hak ${r.docType}`; if (N(h.batas) > 0 && N(r.amount) > N(h.batas)) return `di atas batas ${rp(h.batas)}`; if ((N(h.tingkat) || 1) < (N(r.level) || 1)) return `menunggu tingkat ${N(r.level)}`; return ''; }
function urutBaris(rows, k, dir) {
  if (!k) return rows;
  const num = numKol(k);
  return [...rows].sort((a, b) => {
    const va = a[k], vb = b[k];
    if (num) return (N(va) - N(vb)) * dir;
    return String(va ?? '').localeCompare(String(vb ?? ''), 'id', { numeric: true, sensitivity: 'base' }) * dir;
  });
}
function gambarTabel() {
  const wrap = $('#page [data-tabel]'); if (!wrap) return; const m = HAL; const gerak = m === 'inventory' && TAB.tab === 'gerak';
  const srv = modeServer(m) && TAB.srv;
  if (m === 'project' && PJV.v === 'pohon' && !srv) return gambarPohon(wrap, barisTersaring());
  const kol = kolomAktif(), tersaring = srv ? barisTersaring() : m === 'project' && !TAB.sort ? urutPohon(barisTersaring()) : urutBaris(barisTersaring(), TAB.sort, TAB.dir); const uang = kol.filter(([k]) => UANG.has(k) && !['unitPrice'].includes(k));
  const per = TAB.per || 50, nTotal = srv ? TAB.srv.total : tersaring.length, totalH = Math.max(1, Math.ceil(nTotal / per));
  if (!srv && TAB.hal > totalH) TAB.hal = totalH;
  const tampilSemua = !srv && (TAB.semua || tersaring.length <= per);
  const start = srv ? (TAB.hal - 1) * per : tampilSemua ? 0 : (TAB.hal - 1) * per;
  const rows = srv || tampilSemua ? tersaring : tersaring.slice(start, start + per);
  const jumlahKol = k => srv && TAB.srv.jumlah && k in TAB.srv.jumlah ? TAB.srv.jumlah[k] : tersaring.reduce((s, r) => s + N(r[k]), 0);
  const thSort = (k, l) => `<th class="${numKol(k) ? 'num ' : ''}sort"${TAB.sort === k ? ` aria-sort="${TAB.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-msort="${esc(k)}">${esc(l)}<i>${TAB.sort === k ? (TAB.dir > 0 ? '▲' : '▼') : '↕'}</i></button></th>`;
  wrap.innerHTML = rows.length ? `<table class="tbl"><thead><tr>${kol.map(([k, l]) => thSort(k, l)).join('')}${gerak ? '' : '<th class="act"></th>'}</tr></thead>
    <tbody>${(TAB.dpRows = rows, rows).map((r, i) => `<tr data-i="${i}"${dpAktif() ? ` tabindex="0" class="dp-r${TAB.dpPilih && idBaris(r) === TAB.dpPilih ? ' dp-sel' : ''}"` : ''}>${kol.map(([k]) => `<td class="${numKol(k) ? 'num' : TGL.has(k) || k === def0(m) ? 'nw' : ''}${(k === 'availableQty' && N(r[k]) < 0) ? ' neg' : ''}">${gerak && k === 'date' ? tgl(r[k]) : sel(m, k, r)}</td>`).join('')}${gerak ? '' : `<td class="act">${aksiBaris(modE(), r)}</td>`}</tr>`).join('')}</tbody>
    ${uang.length ? `<tfoot><tr>${kol.map(([k], i) => `<td class="${numKol(k) ? 'num' : ''}">${i === 0 ? 'Total' : uang.some(u => u[0] === k) && (!srv || k in (TAB.srv.jumlah || {})) ? rp(jumlahKol(k)) : ''}</td>`).join('')}${gerak ? '' : '<td class="act"></td>'}</tr></tfoot>` : ''}</table>`
    : `<div class="empty">${srv ? (S.q || TAB.filterP || TAB.filterS ? 'Tidak ada data yang cocok dengan filter.' : gerak ? 'Belum ada pergerakan stok.' : (m === 'inventory' ? 'Belum ada barang. Klik "Sinkronkan barang & gudang Zahir" untuk mengambil barang persediaan dari Zahir.' : MODUL[m].action ? `Belum ada data. Klik "${esc(MODUL[m].action)}" untuk memulai.` : 'Belum ada data.')) : (S.rows[m] || []).length ? 'Tidak ada data yang cocok dengan filter.' : gerak ? 'Belum ada pergerakan stok.' : (m === 'inventory' ? 'Belum ada barang. Klik "Sinkronkan barang & gudang Zahir" untuk mengambil barang persediaan dari Zahir.' : MODUL[m].action ? `Belum ada data. Klik "${esc(MODUL[m].action)}" untuk memulai.` : 'Belum ada data.')}</div>`;
  const adaFilter = !!(S.q || TAB.filterP || TAB.filterS || TAB.filterG);
  $('#tReset')?.classList.toggle('hide', !adaFilter);
  if (m === 'jadwal') gambarGantt(tersaring);
  segarPanel();
  const infoTxt = nTotal ? (tampilSemua ? `Menampilkan ${nTotal} dari ${nTotal}` : `Menampilkan ${start + 1}–${start + rows.length} dari ${nTotal}`) : '';
  if ($('#tShowing')) $('#tShowing').textContent = infoTxt;
  $('#tInfo').textContent = nTotal ? (tampilSemua ? `${nTotal} baris` : `Menampilkan ${start + 1}–${start + rows.length} dari ${nTotal} baris`) : '';
  const pgNums = () => { const arr = [], lo = Math.max(1, TAB.hal - 2), hi = Math.min(totalH, lo + 4); for (let i = Math.max(1, hi - 4); i <= hi; i++) arr.push(`<button class="btn small${i === TAB.hal ? ' pg-on' : ''}" type="button" data-mhal="page" data-hal="${i}">${i}</button>`); return arr.join(''); };
  const pg = $('#tPg');
  if (pg && srv) pg.innerHTML = nTotal > per ? `<button class="btn small" type="button" data-mhal="prev"${TAB.hal <= 1 ? ' disabled' : ''}>‹</button>${pgNums()}<button class="btn small" type="button" data-mhal="next"${TAB.hal >= totalH ? ' disabled' : ''}>›</button>` : '';
  else if (pg) pg.innerHTML = tersaring.length > per ? (TAB.semua ? `<button class="btn small ghost" type="button" data-mhal="paged">Per ${per} baris</button>`
    : `<button class="btn small" type="button" data-mhal="prev"${TAB.hal <= 1 ? ' disabled' : ''}>‹</button>${pgNums()}<button class="btn small" type="button" data-mhal="next"${TAB.hal >= totalH ? ' disabled' : ''}>›</button><button class="btn small ghost" type="button" data-mhal="all">Semua</button>`) : '';
}
$('#page').addEventListener('input', e => { if (e.target.id === 'fq') { S.q = e.target.value.trim().toLowerCase(); $('#cari').value = e.target.value; cariTabel(); } });
// status tender langsung dari daftar: klik label status → menu pilihan status
function tutupMenuStatus() { document.querySelector('.st-menu')?.remove(); document.removeEventListener('pointerdown', luarMenuStatus, true); }
function luarMenuStatus(e) { if (!e.target.closest('.st-menu') && !e.target.closest('[data-stbtn]')) tutupMenuStatus(); }
function bukaMenuStatus(btn) {
  const lama = document.querySelector('.st-menu'); tutupMenuStatus(); if (lama && lama.dataset.for === btn.dataset.stbtn) return;
  const m = document.createElement('div'); m.className = 'st-menu'; m.setAttribute('role', 'menu'); m.dataset.for = btn.dataset.stbtn;
  m.innerHTML = `<div class="st-h">Ubah status</div>` + window.CMS.STATUS_TENDER.map(x => `<button type="button" role="menuitemradio" aria-checked="${x === btn.dataset.v}" data-pilihst="${esc(x)}"><span class="pill ${PILL[x] ?? ''}">${esc(x)}</span>${x === btn.dataset.v ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : ''}</button>`).join('');
  document.body.appendChild(m); const r = btn.getBoundingClientRect(), h = m.offsetHeight;
  m.style.left = Math.min(r.left, innerWidth - m.offsetWidth - 8) + 'px'; m.style.top = (r.bottom + 6 + h > innerHeight ? r.top - h - 6 : r.bottom + 6) + 'px';
  m.onclick = async e => { const b = e.target.closest('[data-pilihst]'); if (!b) return; const v = b.dataset.pilihst; tutupMenuStatus(); if (v === btn.dataset.v) return;
    btn.classList.add('memuat'); try { const x = await api(`/api/m/tender/${btn.dataset.stbtn}/status`, { body: { status: v } }); toast(x.pesan); } catch (x) { toast(x.message, 'galat'); } delete S.rows.tender; await segarkan(); };
  m.onkeydown = e => { if (e.key === 'Escape') { tutupMenuStatus(); btn.focus(); } };
  setTimeout(() => document.addEventListener('pointerdown', luarMenuStatus, true)); m.querySelector('[aria-checked="true"]')?.focus() || m.querySelector('button')?.focus();
}
$('#page').addEventListener('click', e => { const b = e.target.closest('[data-stbtn]'); if (b) bukaMenuStatus(b); });
window.addEventListener('hashchange', tutupMenuStatus); window.addEventListener('scroll', tutupMenuStatus, true);
$('#page').addEventListener('change', async e => {
  if (e.target.id === 'fp') { TAB.filterP = e.target.value; TAB.hal = 1; modeServer(HAL) ? segarHal() : gambarTabel(); } if (e.target.id === 'fs') { TAB.filterS = e.target.value; TAB.hal = 1; modeServer(HAL) ? segarHal() : gambarTabel(); } if (e.target.id === 'fg') { TAB.filterG = e.target.value; TAB.hal = 1; gambarTabel(); } });
$('#page').addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  try {
    if (t.dataset.msort) { const k = t.dataset.msort; TAB.dir = TAB.sort === k ? -TAB.dir : 1; TAB.sort = k; TAB.hal = 1; if (modeServer(HAL)) await muatHal(); gambarTabel(); return; }
    if (t.dataset.mhal) { const v = t.dataset.mhal; if (v === 'all') TAB.semua = true; else if (v === 'paged') { TAB.semua = false; TAB.hal = 1; } else if (v === 'page') TAB.hal = Math.max(1, +t.dataset.hal || 1); else if (v === 'prev') TAB.hal = Math.max(1, TAB.hal - 1); else if (v === 'next') TAB.hal++; if (modeServer(HAL)) await muatHal(); gambarTabel(); return; }
    if (t.dataset.tab) { TAB.tab = t.dataset.tab; TAB.sort = null; TAB.hal = 1; await pgModul(HAL); return; }
    const a = t.dataset.aksi, r = t.dataset.r;
    if (a === 'resetFilter') { S.q = ''; TAB.filterP = ''; TAB.filterS = ''; TAB.filterG = ''; TAB.hal = 1; $('#cari').value = ''; if ($('#fq')) $('#fq').value = ''; if ($('#fp')) $('#fp').value = ''; if ($('#fs')) $('#fs').value = ''; if ($('#fg')) $('#fg').value = ''; if (modeServer(HAL)) await muatHal(); gambarTabel(); return; }
    if (a === 'dpane') { const on = !dpAktif(); keep.set('dpane', on); t.setAttribute('aria-pressed', on); if (!on) TAB.dpPilih = ''; gambarTabel(); toast(on ? 'Panel detail aktif: klik baris untuk melihat detailnya.' : 'Panel detail disembunyikan.'); return; }
    if (a === 'dpTutup') { TAB.dpPilih = ''; for (const x of document.querySelectorAll('#page tr.dp-sel')) x.classList.remove('dp-sel'); segarPanel(); return; }
    if (a === 'tambah' && HAL === 'subkon' && TAB.tab === 'opname') return formModul('opname');
    if (a === 'tambah') { if (['procurement', 'po', 'project', 'rab', 'tender'].includes(HAL)) { location.hash = `#/${HAL}/baru`; return; } return formModul(HAL, null, AWAL_FORM[HAL] || {}); }
    if (a === 'csv') { const rows = modeServer(HAL) ? await semuaHal() : barisTersaring(), kol = kolomAktif(); return unduhCSV(`${HAL}-${hariIni()}`, kol, rows.map(x => ({ ...x, projectCode: x.projectCode ? `${x.projectCode}${namaProyek(x.projectCode) ? ' — ' + namaProyek(x.projectCode) : ''}` : x.projectCode }))); }
    if (a === 'cetak') { const kol = kolomAktif(), rows = modeServer(HAL) ? await semuaHal() : barisTersaring(); return cetak(MODUL[HAL].title, `<table><thead><tr>${kol.map(([, l]) => `<th>${esc(l)}</th>`).join('')}</tr></thead><tbody>${rows.map(x => `<tr>${kol.map(([k]) => `<td class="${numKol(k) ? 'n' : ''}">${UANG.has(k) ? rp(x[k]) : QTY.has(k) ? angka(x[k]) : TGL.has(k) ? tgl(x[k]) : esc(x[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`); }
    if (a === 'imporRabDok') return imprPilih();
    if (a === 'imporProyek') return ipjPilih();
    if (a === 'imporProyek') return dlgImpor('proyek');
    if (a === 'imporBarang') return dlgImpor('barang');
    if (a === 'sinkronBarang') { busy(t, true, 'Mengambil dari Zahir…'); try { const r = await denganZahir(() => api('/api/zahir/sinkron', { body: { jenis: ['gudang', 'satuan', 'kelompok', 'barang'] } })); kosongkanMaster(); const g = Object.entries(r.galat || {}); const iv = r.inventori;
      toast(g.length ? 'Gagal mengambil ' + g.map(([k, v]) => `${k}: ${v}`).join('; ') : `Barang Zahir disinkronkan: ${r.hasil.barang} barang, ${r.hasil.gudang} gudang${iv ? ` · ${iv.baru} item baru, ${iv.ubah} diperbarui${iv.nonaktif ? `, ${iv.nonaktif} tidak aktif di Zahir` : ''}` : ''}${r.stok ? ` · stok ${r.stok.gudang} gudang diperbarui` : ''}.${infoSinkronBarang(r.ringkas)}`, g.length ? 'galat' : (r.ringkas && !r.ringkas.inventory ? 'warn' : 'sukses')); delete S.rows.inventory; } catch (x) { toast(x.message, 'galat'); } finally { busy(t, false); } return segarkan(); }
    if (a === 'gerak') return dlgGerak();
    if (a === 'pjTampil') { PJV.v = t.dataset.v; try { localStorage.setItem('cms.pjView', PJV.v); } catch { } document.querySelectorAll('[data-aksi="pjTampil"]').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === PJV.v)); return gambarTabel(); }
    if (a === 'pjSemua') { PJV.tutup = new Set(t.dataset.v === 'tutup' ? (S.rows.project || []).filter(x => x.isParent).map(x => x.projectCode) : []); return gambarTabel(); }
    if (a === 'pjLipat') { const k = t.dataset.k; PJV.tutup.has(k) ? PJV.tutup.delete(k) : PJV.tutup.add(k); return gambarTabel(); }
    if (a === 'lacakBarang') return pilihLacak();
    if (a === 'kelompokBaru') return dlgKelompok();
    if (a === 'daftarKelompok') return dlgDaftarKelompok();
    if (a === 'produkBaru') return dlgProduk();
    if (r === 'lacak') return dlgJejak(t.dataset.mat, t.dataset.ic);
    if (a === 'tarikBiaya') return dlgBiaya();
    if (a === 'tarikJadwalRab') return tarikJadwalRab(t);
    if (a === 'postUpahSemua') return postUpahDialog(t);
    if (a === 'tarikProyek') return tarikProyek(false, t);
    if (a === 'sinkronSemua') return sinkron(Object.keys(JML_LABEL), t);
    if (a === 'sinkron') return sinkron([t.dataset.j], t);
    if (a === 'cekMaster') return cekMaster(t.dataset.j, t);
    if (a === 'masukZahir') { if (await dlgMasukZahir()) await pgIntegrasi(); return; }
    if (a === 'keluarZahir') { zs.set(null); chipZahir(); toast('Keluar dari Zahir di browser ini.'); return pgIntegrasi(); }
    if (a === 'gantiCo') { INT.ganti = true; return pgIntegrasi(); }
    if (a === 'batalCo') { INT.ganti = false; return pgIntegrasi(); }
    if (a === 'putuskan') { if (!(await ask('Putuskan data CMS ini dari perusahaan Zahir? Salinan master Zahir (proyek, barang, gudang, kontak) dihapus dari CMS. Dokumen CMS tetap ada.', 'Putuskan'))) return; await api('/api/zahir/hubungkan', { method: 'DELETE' }); kosongkanMaster(); await muatBoot(); return pgIntegrasi(); }
    if (a === 'muatCo') return muatPerusahaan(t);
    if (a === 'hubungkan') return hubungkan(t);
    if (a === 'simpanSet') return simpanSetelan(t);
    if (a === 'gantiPw') return gantiPassword(t);
    if (!r) return;
    if (r === 'lampiran') return dlgLampiran(t.dataset.lm, t.dataset.lr);
    if (r === 'cetakDok') { busy(t, true, '…'); try { await cetakDok(t.dataset.j, t.dataset.id); } finally { busy(t, false); } return; }
    const m = modE(), row = (S.rows[m] || []).find(x => x.id === t.dataset.id);
    if (r === 'opname') return formModul('opname', null, { spkNo: row.spkNo });
    if (r === 'cairkanKasbon') { if (!(await ask(`Tandai kasbon ${row.kode} (${rp(row.amount)}) sudah dicairkan?`, 'Cairkan'))) return; busy(t, true, '…'); const x = await api(`/api/kasbon/${row.id}/cairkan`, { body: {} }); toast(x.pesan, 'sukses'); return segarkan(); }
    if (r === 'settleKasbon') return dlgSettleKasbon(row);
    if (r === 'postAbsensi') { if (!(await ask(`Posting upah bersih ${row.kode} (${rp(row.netWage)}) ke Project Costing dan tandai Dibayar?`, 'Posting'))) return; busy(t, true, '…'); const x = await api('/api/absensi/post-biaya', { body: { ids: [row.id] } }); toast(x.pesan, 'sukses'); return segarkan(); }
    if (r === 'postAlat') { if (!(await ask(`Catat biaya alat ${row.kode} (${rp(row.totalCost)}) ke Project Costing?`, 'Posting'))) return; busy(t, true, '…'); const x = await api(`/api/alat/${row.id}/post-biaya`, { body: {} }); toast(x.pesan, 'sukses'); return segarkan(); }
    if (r === 'terminZahir') { busy(t, true, 'Mengirim…'); const x = await denganZahir(() => api(`/api/termin/${row.id}/zahir`, { body: {} })); toast(x.pesan, 'sukses'); return segarkan(); }
    if (r === 'terminStatus') { if (!(await ask(`Tandai ${row.kode} sebagai ${t.dataset.st.toLowerCase()}?`, 'Tandai'))) return; const x = await api(`/api/termin/${row.id}/status`, { body: { status: t.dataset.st } }); toast(x.pesan, 'sukses'); return segarkan(); }
    if (r === 'bukaRab') { location.hash = `#/rab/${encodeURIComponent(t.dataset.k)}`; return; }
    if (r === 'rekapInduk') return dlgRekapInduk(t.dataset.k);
    if (r === 'hapusRab') { if (!(await ask(`Hapus dokumen ${t.dataset.k} beserta seluruh barisnya?`, 'Hapus'))) return; await api('/api/rabdoc/' + encodeURIComponent(t.dataset.k), { method: 'DELETE' }); toast(t.dataset.k + ' dihapus.'); return segarkan(); }
    if (r === 'hapusPO') { if (await hapusPOdlg(row)) await segarkan(); return; }
    if (r === 'kirimProyek') { busy(t, true, 'Mengirim…'); const x = await denganZahir(() => api(`/api/m/project/${row.id}/zahir`, { body: {} })); toast(x.pesan); return segarkan(); }
    if (r === 'ubah' && (m === 'project' || m === 'tender')) { location.hash = `#/${m}/${row.id}`; return; }
    if (r === 'jadikanProyek') { location.hash = `#/project/baru?tender=${encodeURIComponent(row.kode)}`; return; }
    if (r === 'ubah') { if (m === 'procurement') { location.hash = `#/procurement/${row.id}`; return; } return formModul(m, row); }
    if (r === 'lihat') { location.hash = `#/procurement/${row.id}`; return; }
    if (r === 'hapus') { if (!(await ask(`Hapus ${row.kode}? Tindakan ini tidak bisa dibatalkan.`, 'Hapus'))) return; await api(`/api/m/${m}/${row.id}`, { method: 'DELETE' }); toast(row.kode + ' dihapus.'); return segarkan(); }
    if (r === 'setuju') { busy(t, true, '…'); const x = await api(`/api/approval/${row.id}/putus`, { body: { setuju: true } }); toast(x.pesan || `${row.kode} disetujui.`, 'sukses'); return segarkan(); }
    if (r === 'tolak') return dlgTolak(row);
    if (r === 'po') { location.hash = `#/po/${row.id}`; return; }
    if (r === 'terima') return dlgTerima(row.id);
  } catch (x) { busy(t, false); toast(x.message, 'galat'); }
});
async function segarkan() { delete S.rows.rab; delete S.rows.approval; delete S.rows.procurement; delete S.rows.po; delete S.rows.cost; delete S.rows.inventory; delete S.rows.kasbon; delete S.rows.bast; delete S.rows.jadwal; delete S.rows.absensi; delete S.rows.alat; delete S.rows.hse; await muatBoot(); await rute(); }

/* ---------- formulir modul ---------- */
// kontak menurut tipe Zahir (is_customer / is_supplier / is_employee). Bila data kontak sama sekali tidak membawa penanda tipe, semua kontak ditampilkan.
async function kontakTipe(f) { const k = await master('kontak'); const ada = k.some(x => ['pelanggan', 'vendor', 'karyawan'].some(t => typeof x.data[t] === 'boolean')); return k.filter(x => !ada || x.data[f] === true).map(x => ({ v: x.nama, l: `${x.kode} · Zahir`, zid: x.zid })); }
async function sumber(src, form) {
  if (src === '@proyek') return (await muat('project')).map(p => ({ v: p.projectCode, l: `${p.projectCode} — ${p.projectName}` }));
  if (src === '@barang') { const [z, inv] = await Promise.all([master('barang'), muat('inventory')]); const seen = new Set(); const out = []; for (const b of z) { seen.add(b.nama.toLowerCase()); out.push({ v: b.nama, l: `${b.kode}${b.data.unit ? ' · ' + b.data.unit : ''} · Zahir`, zid: b.zid, unit: b.data.unit, harga: b.data.harga, kode: b.kode }); } for (const i of inv) if (!seen.has(String(i.material).toLowerCase())) { seen.add(String(i.material).toLowerCase()); out.push({ v: i.material, l: `${i.kode} · stok CMS`, unit: i.unit, kode: i.kode }); } return out; }
  if (src === '@karyawan') return kontakTipe('karyawan');
  if (src === '@statusProyek') { const st = await master('status'); return st.length ? st.map(x => ({ v: x.nama, l: 'Zahir', zid: x.zid })) : window.CMS.STATUS_PROYEK.map(x => ({ v: x, l: '' })); }
  if (src === '@akun') { const a = await master('akun'); return a.filter(x => !x.data.induk).map(x => ({ v: x.kode, l: x.nama, nama: x.nama, zid: x.zid, tipe: x.data.tipe })); }
  if (src === '@vendor' || src === '@pelanggan') return kontakTipe(src === '@vendor' ? 'vendor' : 'pelanggan');
  if (src === '@gudang') { const [g, inv] = await Promise.all([master('gudang'), muat('inventory')]); const out = g.map(x => ({ v: x.nama, l: `${x.kode} · Zahir`, zid: x.zid })); if (out.length) return out; /* gudang mengikuti Zahir; nama gudang CMS hanya dipakai bila gudang Zahir belum disinkronkan */ for (const w of new Set(inv.map(i => i.warehouse))) if (w) out.push({ v: w, l: 'gudang CMS' }); return out; }
  if (src === '@rabJasa') { const rab = await muat('rab', true); const p = form?.querySelector('[name=projectCode]')?.value; return rab.filter(r => r.type === 'Jasa' && (!p || r.projectCode === p)).map(r => ({ v: r.material, l: `${r.projectCode} · sisa ${rp(N(r.availableQty) * N(r.unitPrice))}` })); }
  if (src === '@spk') { const s = await api('/api/m/subkon'); return s.filter(x => HAL === 'bast' ? ['Aktif', 'Selesai'].includes(x.status) : x.status === 'Aktif').map(x => ({ v: x.spkNo, l: `${x.spkNo} — ${x.vendor} · ${x.material} (opname ${angka(x.opnamePct)}%)` })); }
  if (src === '@rabMaterial') { const rab = await muat('rab'); const p = form?.querySelector('[name=projectCode]')?.value; return rab.filter(r => !p || r.projectCode === p).map(r => ({ v: r.material, l: `${r.projectCode} · sisa ${angka(r.availableQty)} ${r.unit}`, unit: r.unit, harga: r.unitPrice })); }
  if (src === '@rabWbs') { const rab = await muat('rab'); const p = form?.querySelector('[name=projectCode]')?.value; const u = [...new Set(rab.filter(r => (!p || r.projectCode === p) && r.wbs).map(r => r.wbs))]; const def = ['Persiapan', 'Struktur', 'Arsitektur', 'MEP', 'Finishing']; return [...new Set([...u, ...def])].map(x => ({ v: x, l: u.includes(x) ? 'WBS dari RAB' : 'Saran umum' })); }
  return [];
}
const SRC = {};
// pilihan gudang = gudang Zahir saja (nilai lama yang bukan gudang Zahir tetap ditampilkan agar terlihat & bisa diganti)
const pilihGudang = (id, gud, kini, kosong, extra = '') => { const ada = !kini || gud.some(o => o.v === kini); return `<select id="${id}"${extra}>${kosong ? `<option value="">${esc(kosong)}</option>` : ''}${ada ? '' : `<option value="${esc(kini)}" selected>${esc(kini)} (bukan gudang Zahir)</option>`}${gud.map(o => `<option value="${esc(o.v)}"${o.v === kini ? ' selected' : ''}>${esc(o.v)}</option>`).join('')}</select>${gud.length ? '' : '<small>Gudang Zahir belum disinkronkan (Integrasi Zahir).</small>'}`; };
const gudangBawaan = gud => gud.some(o => o.v === S.boot.pengaturan.poGudang) ? S.boot.pengaturan.poGudang : gud[0]?.v || '';
async function formModul(m, row, awal = {}) {
  const def = MODUL[m]; const ubah = !!row;
  const isi = []; for (const [k, label, jenis, wajib, pil] of def.fields) {
    const v = row ? row[k] ?? '' : awal[k] != null ? awal[k] : (jenis === 'date' ? hariIni() : k === 'warningAt' ? S.boot.pengaturan.warningAt : k === 'author' ? (S.boot.pengguna.nama || '') : '');
    const kunci = k === def.kode; const full = jenis === 'textarea' ? ' full' : '';
    const lbl = `<span>${esc(label)}${wajib ? ' <i>*</i>' : ''}</span>`;
    if (kunci) { isi.push(`<label class="f"><span>${esc(label)}</span><input name="${k}" value="${esc(row ? row.kode : '')}" ${ubah ? 'disabled' : `placeholder="Otomatis (${def.prefix}-0001)"`} maxlength="60"></label>`); continue; }
    if (jenis === 'select') {
      const opts = typeof pil === 'string' ? (SRC[pil] = await sumber(pil)) : pil.map(x => ({ v: x, l: x }));
      isi.push(`<label class="f${full}">${lbl}<select name="${k}"${wajib ? ' required' : ''}><option value="">— pilih —</option>${opts.map(o => `<option value="${esc(o.v)}"${String(o.v) === String(v) ? ' selected' : ''}>${esc(o.l)}</option>`).join('')}</select></label>`);
    } else if (jenis === 'list') {
      const opts = SRC[pil + k] = await sumber(pil); isi.push(`<label class="f${full}">${lbl}<input name="${k}" list="dl-${k}" value="${esc(v)}" autocomplete="off"${wajib ? ' required' : ''}><datalist id="dl-${k}">${opts.map(o => `<option value="${esc(o.v)}">${esc(o.l)}</option>`).join('')}</datalist>${pil === '@barang' && !opts.some(o => o.zid) ? '<small>Belum ada barang Zahir. Sinkronkan di Integrasi Zahir agar bisa dipilih.</small>' : ''}</label>`);
    } else if (jenis === 'textarea') isi.push(`<label class="f full">${lbl}<textarea name="${k}"${wajib ? ' required' : ''}>${esc(v)}</textarea></label>`);
    else isi.push(`<label class="f">${lbl}<input name="${k}" type="${jenis === 'number' ? 'number' : jenis === 'date' ? 'date' : 'text'}" value="${esc(v)}"${jenis === 'number' ? ' step="any"' : ''}${wajib ? ' required' : ''}></label>`);
  }
  const catatanBaru = { vo: '<p class="hint">Isi nilai sebagai angka positif; jenis menentukan tambah/kurang. Setelah disetujui di Approval Center, nilai kontrak dan estimasi biaya proyek berubah otomatis.</p>',
    termin: '<p class="hint">Uang muka: isi % uang muka. Progress: isi progress <b>kumulatif</b> (mis. 30, lalu 55); potongan uang muka dan retensi dihitung otomatis dari nilai kontrak. Retensi: mencairkan semua retensi yang ditahan.</p>',
    subkon: '<p class="hint">Pos jasa RAB proyek yang dikerjakan subkontraktor. Setelah disetujui, nilai SPK menjadi komitmen pos itu.</p>', opname: '<p class="hint">Isi progress <b>kumulatif</b> subkontraktor. Nilai opname = nilai SPK × kenaikan progress, dipotong retensi SPK.</p>' }[m] || '';
  const catatan = catatanBaru || (m === 'procurement' && !ubah ? '<p class="hint">Permintaan dicek terhadap sisa budget RAB. Bila melebihi, status menjadi <b>Overbudget</b> dan pengajuan approval khusus dibuat otomatis.</p>' : m === 'approval' ? '<p class="hint">Pengajuan dibuat atas nama Anda dan masuk ke daftar yang menunggu keputusan.</p>' : '');
  bukaDlg((ubah ? 'Ubah — ' : '') + (ubah ? row.kode : def.action), `<div class="fgrid">${isi.join('')}</div>${catatan}<p class="err" id="fErr"></p>`, `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="fOk">${ubah ? 'Simpan perubahan' : 'Simpan'}</button>`);
  const form = $('#dlgBody'); const tautan = {};
  const isiOtomatis = (k, val) => {
    const f = def.fields.find(x => x[0] === k); if (!f || typeof f[4] !== 'string') return; const o = (SRC[f[4] + k] || []).find(x => x.v === val); if (!o) return;
    const set = (n, v) => { const el = form.querySelector(`[name=${n}]`); if (el && v != null && v !== '' && (!el.value || el.value === '0')) el.value = v; };
    if (f[4] === '@barang' || f[4] === '@rabMaterial') { set('unit', o.unit); set('unitPrice', o.harga); if (o.zid) tautan.zahirProductId = o.zid; if (m === 'inventory' && k === 'itemCode') { set('material', o.v); } }
    if (f[4] === '@vendor') tautan.zahirVendorId = o.zid || ''; if (f[4] === '@gudang') tautan.zahirWarehouseId = o.zid || '';
  };
  form.addEventListener('change', async e => { const n = e.target.name; if (!n) return; isiOtomatis(n, e.target.value);
    if (n === 'projectCode') for (const f of def.fields.filter(f => f[4] === '@rabJasa')) { const o = SRC[f[4] + f[0]] = await sumber(f[4], form); const dl = $('#dl-' + f[0]); if (dl) dl.innerHTML = o.map(x => `<option value="${esc(x.v)}">${esc(x.l)}</option>`).join(''); } if (n === 'projectCode' && form.querySelector('[name=material][data-dl]') && def.fields.some(f => f[4] === '@rabMaterial')) { const o = SRC['@rabMaterialmaterial'] = await sumber('@rabMaterial', form); $('#dl-material').innerHTML = o.map(x => `<option value="${esc(x.v)}">${esc(x.l)}</option>`).join(''); } });
  // inventory: kode item dari daftar barang → pakai kode Zahir
  if (m === 'inventory') { const o = SRC['@barangitemCode'] || []; $('#dl-itemCode').innerHTML = o.filter(x => x.kode).map(x => `<option value="${esc(x.kode)}">${esc(x.v)}</option>`).join(''); form.querySelector('[name=itemCode]')?.addEventListener('change', e => { const b = o.find(x => x.kode === e.target.value); if (b) { const el = form.querySelector('[name=material]'); if (!el.value) el.value = b.v; const u = form.querySelector('[name=unit]'); if (!u.value) u.value = b.unit || ''; if (b.zid) tautan.zahirProductId = b.zid; } }); }
  $('#fOk').onclick = async () => {
    const btn = $('#fOk'); const body = { ...tautan }; let kurang = '';
    for (const el of form.querySelectorAll('[name]')) { body[el.name] = el.value; if (el.required && !el.value.trim() && !kurang) kurang = el.closest('.f').querySelector('span').textContent.replace('*', '').trim(); }
    if (kurang) { $('#fErr').textContent = `${kurang} wajib diisi.`; return; }
    busy(btn, true, 'Menyimpan…');
    try { const r = await api(`/api/m/${m}${ubah ? '/' + row.id : ''}`, { method: ubah ? 'PUT' : 'POST', body }); tutupDlg(); toast(r.pesan || 'Tersimpan.'); await segarkan(); }
    catch (x) { $('#fErr').textContent = x.message; } finally { busy(btn, false); }
  };
}
// penerimaan barang (masuk stok gudang, committed → reserved) / BAPP jasa (committed → actual) dari PO
async function dlgTerima(prId) {
  const [t, gud] = await Promise.all([api('/api/grn/' + prId), sumber('@gudang')]);
  const adaBarang = t.baris.some(b => b.type !== 'Jasa' && b.sisa > 0);
  bukaDlg(`Penerimaan PO ${t.poNumber}`, `<p class="muted" style="margin-top:0">${esc(t.projectCode)} · ${esc(t.vendor)}. Barang masuk ke stok gudang dan dicadangkan untuk proyek; jasa (BAPP) langsung tercatat sebagai biaya actual.</p>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Jenis</th><th>Barang / jasa</th><th class="num">Dipesan</th><th class="num">Diterima</th><th class="num">Sisa</th><th class="num">Terima sekarang</th></tr></thead><tbody>
    ${t.baris.map((b, i) => `<tr><td>${esc(b.type)}</td><td>${esc(b.material)}<span class="sub">${esc(b.itemCode)}</span></td><td class="num">${angka(b.dipesan)} ${esc(b.unit)}</td><td class="num">${angka(b.diterima)}</td><td class="num">${angka(b.sisa)}</td><td class="num">${b.sisa > 0 ? `<input type="number" min="0" step="any" max="${b.sisa}" data-gi="${i}" value="${b.sisa}" style="width:110px">` : '<span class="pill ok">Lengkap</span>'}</td></tr>`).join('')}</tbody></table></div>
    ${t.selesai ? '<p class="hint">Semua baris PO sudah diterima.</p>' : `<div class="fgrid" style="margin-top:12px">${adaBarang ? `<label class="f"><span>Gudang <i>*</i></span>${pilihGudang('gGud', gud, t.warehouse || gudangBawaan(gud))}</label>` : ''}
      <label class="f"><span>Tanggal <i>*</i></span><input id="gTgl" type="date" value="${hariIni()}"></label><label class="f"><span>No. surat jalan / BAPP</span><input id="gSj" maxlength="120"></label><label class="f full"><span>Catatan</span><textarea id="gNote"></textarea></label></div>`}
    ${t.penerimaan.length ? `<h4 style="margin:16px 0 6px">Riwayat penerimaan</h4><div class="tbl-wrap"><table class="tbl"><thead><tr><th>No.</th><th>Tanggal</th><th>Gudang</th><th>Isi</th><th>Oleh</th><th></th></tr></thead><tbody>${t.penerimaan.map(g => `<tr><td class="nw">${esc(g.kode)}${g.deliveryNo ? `<span class="sub">SJ ${esc(g.deliveryNo)}</span>` : ''}</td><td>${tgl(g.date)}</td><td>${esc(g.warehouse || '—')}</td><td>${g.items.map(x => `${esc(x.material)} ${angka(x.qty)} ${esc(x.unit)}`).join('<br>')}</td><td>${esc(g.oleh)}</td><td class="act"><button class="btn small ikon" type="button" data-glamp="${esc(g.kode)}" title="Foto surat jalan / lampiran">${ik('klip')}</button><button class="btn small danger" type="button" data-gbatal="${g.id}">Batalkan</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    <p class="err" id="gErr"></p>`, `<button class="btn ghost" type="button" data-close>Tutup</button>${t.selesai ? '' : '<button class="btn primary" type="button" id="gOk">Simpan penerimaan</button>'}`, true);
  $('#dlgBody').onclick = async e => {
    const gl = e.target.closest('[data-glamp]'); if (gl) return dlgLampiran('penerimaan', gl.dataset.glamp);
    const b = e.target.closest('[data-gbatal]'); if (!b) return; if (!(await ask('Batalkan penerimaan ini? Stok dan budget dikembalikan seperti sebelum diterima.', 'Batalkan'))) return; try { toast((await api(`/api/grn/${prId}/${b.dataset.gbatal}`, { method: 'DELETE' })).pesan); await dlgTerima(prId); if (HAL === 'penerimaan') await segarkan(); } catch (x) { toast(x.message, 'galat'); }
  };
  const ok = $('#gOk'); if (!ok) return;
  ok.onclick = async () => {
    const items = [...document.querySelectorAll('#dlgBody [data-gi]')].map(el => ({ ...t.baris[+el.dataset.gi], qty: N(el.value) })).filter(x => x.qty > 0).map(x => ({ type: x.type, material: x.material, qty: x.qty }));
    if (!items.length) return void ($('#gErr').textContent = 'Isi qty diterima minimal satu baris.');
    busy(ok, true, 'Menyimpan…');
    try { const r = await api('/api/grn/' + prId, { body: { items, warehouse: $('#gGud')?.value || '', date: $('#gTgl').value, deliveryNo: $('#gSj').value, notes: $('#gNote').value } }); toast(r.pesan, 'sukses'); delete S.rows.rab; delete S.rows.inventory; await dlgTerima(prId); if (HAL === 'penerimaan') pgPenerimaan(); }
    catch (x) { $('#gErr').textContent = x.message; } finally { busy(ok, false); }
  };
}
// ---------- lampiran file per dokumen ----------
async function dlgLampiran(modul, ref) {
  const l = await api(`/api/lampiran?modul=${encodeURIComponent(modul)}&ref=${encodeURIComponent(ref)}`);
  const bisaUbah = aksesKu({ opname: 'subkon' }[modul] || modul) === 'tulis';
  bukaDlg('Lampiran ' + ref, `${l.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>File</th><th class="num">Ukuran</th><th>Diunggah</th><th></th></tr></thead><tbody>${l.map(f => `<tr><td>${/^image\//.test(f.mime) ? `<a href="/api/lampiran/${f.id}" target="_blank" rel="noopener">${esc(f.nama)}</a>` : esc(f.nama)}</td><td class="num">${ukuranTeks(f.ukuran)}</td><td>${esc(f.oleh)}<span class="sub">${waktu(f.dibuat)}</span></td><td class="act"><a class="btn small" href="/api/lampiran/${f.id}?unduh=1" download>Unduh</a>${bisaUbah ? `<button class="btn small danger ikon" type="button" data-lhapus="${f.id}" aria-label="Hapus ${esc(f.nama)}">${TONG}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Belum ada lampiran.</div>'}
    ${bisaUbah ? `<label class="f" style="margin-top:12px"><span>Tambah file (maks. 15 MB per file)</span><input type="file" id="lFile" multiple></label>` : ''}<p class="err" id="lErr"></p>`, `<button class="btn ghost" type="button" data-close>Tutup</button>`);
  $('#dlgBody').onclick = async e => { const b = e.target.closest('[data-lhapus]'); if (!b) return; if (!(await ask('Hapus lampiran ini?', 'Hapus'))) return dlgLampiran(modul, ref); try { await api('/api/lampiran/' + b.dataset.lhapus, { method: 'DELETE' }); toast('Lampiran dihapus.'); } catch (x) { toast(x.message, 'galat'); } dlgLampiran(modul, ref); };
  const inp = $('#lFile'); if (!inp) return;
  inp.onchange = async () => {
    for (const f of inp.files) {
      if (f.size > 15 * 1048576) { $('#lErr').textContent = `${f.name} lebih dari 15 MB.`; continue; }
      try { const x = await fetch(`/api/lampiran?modul=${encodeURIComponent(modul)}&ref=${encodeURIComponent(ref)}`, { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream', 'x-nama-file': encodeURIComponent(f.name) }, body: f }); const r = await x.json().catch(() => ({})); if (!x.ok) throw new Error(r.error || 'HTTP ' + x.status); toast(r.pesan, 'sukses'); }
      catch (x) { $('#lErr').textContent = x.message; return; }
    }
    dlgLampiran(modul, ref);
  };
}
// ---------- riwayat revisi RAB: versi lama dibanding isi saat ini ----------
async function dlgRevisi(kode, kini) {
  const rev = await api(`/api/rabdoc/${encodeURIComponent(kode)}/revisi`);
  if (!rev.length) { bukaDlg('Riwayat revisi ' + kode, '<div class="empty">Belum ada revisi. Isi RAB saat ini adalah RAB awal.</div>', '<button class="btn ghost" type="button" data-close>Tutup</button>'); return; }
  const banding = i => {
    const lama = rev[i].lines, baru = i + 1 < rev.length ? rev[i + 1].lines : kini, kunci = x => (x.type || 'Barang') + '|' + String(x.material || '').toLowerCase();
    const semua = [...new Map([...lama, ...baru].filter(x => x.material).map(x => [kunci(x), x])).values()];
    let tl = 0, tb = 0;
    const baris = semua.map(x => { const a = lama.find(y => kunci(y) === kunci(x)), b = baru.find(y => kunci(y) === kunci(x)); const nl = a ? N(a.budgetQty) * N(a.unitPrice) : 0, nb = b ? N(b.budgetQty) * N(b.unitPrice) : 0; tl += nl; tb += nb;
      const ubah = !a ? 'baru' : !b ? 'dihapus' : N(a.budgetQty) !== N(b.budgetQty) || N(a.unitPrice) !== N(b.unitPrice) ? 'ubah' : '';
      return `<tr class="${ubah ? 'rev-' + ubah : ''}"><td>${esc(x.material)}${ubah ? `<span class="sub">${ubah}</span>` : ''}</td><td class="num">${a ? angka(a.budgetQty) : '—'}</td><td class="num">${b ? angka(b.budgetQty) : '—'}</td><td class="num">${a ? rp(a.unitPrice) : '—'}</td><td class="num">${b ? rp(b.unitPrice) : '—'}</td><td class="num">${rp(nb - nl)}</td></tr>`; }).join('');
    return `<p class="muted small">Versi ${rev[i].revisi}${rev[i].revisi === 0 ? ' (RAB awal)' : ''} · ${tgl(rev[i].date)} · ${esc(rev[i].oleh)}${i + 1 < rev.length ? ` → versi ${rev[i + 1].revisi}` : ' → isi saat ini'}. Alasan perubahan: <b>${esc(rev[i].alasan || '-')}</b></p>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Barang / jasa</th><th class="num">Qty lama</th><th class="num">Qty baru</th><th class="num">Harga lama</th><th class="num">Harga baru</th><th class="num">Selisih nilai</th></tr></thead><tbody>${baris}</tbody>
      <tfoot><tr><td>Total</td><td></td><td></td><td class="num">${rp(tl)}</td><td class="num">${rp(tb)}</td><td class="num">${rp(tb - tl)}</td></tr></tfoot></table></div>`;
  };
  bukaDlg('Riwayat revisi ' + kode, `<label class="f" style="max-width:360px"><span>Perubahan</span><select id="rvPilih">${rev.map((r, i) => `<option value="${i}">Versi ${r.revisi}${r.revisi === 0 ? ' (awal)' : ''} → ${i + 1 < rev.length ? 'versi ' + rev[i + 1].revisi : 'saat ini'} · ${tgl(r.date)}</option>`).join('')}</select></label><div id="rvIsi">${banding(0)}</div>`, '<button class="btn ghost" type="button" data-close>Tutup</button>', true);
  $('#rvPilih').onchange = e => { $('#rvIsi').innerHTML = banding(+e.target.value); };
}
// ---------- Kurva S (tab di Progress Report) ----------
let KURVA_P = '';
async function pgKurva() {
  const panel = $('#page .panel'); if (!panel) return; const proy = S.rows.project || [];
  KURVA_P = proy.some(p => p.projectCode === KURVA_P) ? KURVA_P : TAB.filterP || proy[0]?.projectCode || '';
  panel.innerHTML = `<div class="tools"><select id="kvP">${proy.map(p => `<option value="${esc(p.projectCode)}"${p.projectCode === KURVA_P ? ' selected' : ''}>${esc(p.projectCode)} — ${esc(p.projectName)}</option>`).join('')}</select><span class="sp"></span><span class="muted small">Progress fisik tertimbang nilai RAB per WBS (paket pekerjaan = WBS RAB), dibanding rencana, waktu berjalan, dan biaya actual.</span></div><div id="kvIsi" class="muted">Memuat…</div>`;
  $('#kvP').onchange = e => { KURVA_P = e.target.value; gambarKurva(); };
  await gambarKurva();
}
async function gambarKurva() {
  const el = $('#kvIsi'); if (!KURVA_P) { el.innerHTML = '<div class="empty">Belum ada proyek.</div>'; return; }
  let k; try { k = await api('/api/kurva-s/' + encodeURIComponent(KURVA_P)); } catch (x) { el.innerHTML = `<p class="hint bad">${esc(x.message)}</p>`; return; }
  if (!k.titik.length && !k.biaya.length) { el.innerHTML = '<div class="empty">Belum ada catatan progress atau biaya untuk proyek ini.</div>'; return; }
  const akhirBulan = b => { const [y, m] = b.split('-').map(Number); return new Date(y, m, 0).toISOString().slice(0, 10); };
  const seri = [['Rencana', '#1B74B5', k.titik.map(t => [t.tanggal, t.rencana]), '6 4'], ['Aktual', '#2E9E5B', k.titik.map(t => [t.tanggal, t.aktual]), ''], ['Biaya actual / estimasi biaya', '#E39220', k.biaya.map(b => [akhirBulan(b.bulan), b.pct]), ''], ['Waktu berjalan', '#9AA5B1', k.waktu.map(w => [w.tanggal, w.pct]), '2 4']].filter(s => s[2].length);
  const semua = seri.flatMap(s => s[2].map(x => Date.parse(x[0]))); const t0 = Math.min(...semua), t1 = Math.max(...semua, t0 + 864e5);
  const W = 760, H = 300, L0 = 44, B = 28, x = t => L0 + (Date.parse(t) - t0) / (t1 - t0) * (W - L0 - 12), y = v => 10 + (1 - Math.min(110, Math.max(0, v)) / 110) * (H - B - 10);
  const grid = [0, 25, 50, 75, 100].map(v => `<line x1="${L0}" x2="${W - 12}" y1="${y(v)}" y2="${y(v)}" class="kv-grid"/><text x="${L0 - 6}" y="${y(v) + 4}" text-anchor="end" class="kv-ax">${v}%</text>`).join('');
  const label = [t0, (t0 + t1) / 2, t1].map(t => { const d = new Date(t).toISOString().slice(0, 10); return `<text x="${x(d)}" y="${H - 8}" text-anchor="middle" class="kv-ax">${esc(tgl(d))}</text>`; }).join('');
  const garis = seri.map(([n, w, p, d]) => `<polyline fill="none" stroke="${w}" stroke-width="2.5"${d ? ` stroke-dasharray="${d}"` : ''} points="${p.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"><title>${esc(n)}</title></polyline>${p.map(([t, v]) => `<circle cx="${x(t).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3" fill="${w}"><title>${esc(n)} ${esc(tgl(t))}: ${angka(v)}%</title></circle>`).join('')}`).join('');
  const t = k.titik.at(-1);
  el.innerHTML = `<div class="kpis" style="margin:8px 0">${kpi('Progress aktual', angka(t?.aktual || 0) + '%', t ? 'per ' + tgl(t.tanggal) : 'belum ada', 'green', 'progress')}${kpi('Progress rencana', angka(t?.rencana || 0) + '%', 'tanggal yang sama', 'blue', 'progress')}${kpi('Deviasi', angka((t?.aktual || 0) - (t?.rencana || 0)) + '%', (t?.aktual || 0) < (t?.rencana || 0) ? 'terlambat' : 'sesuai/lebih cepat', (t?.aktual || 0) < (t?.rencana || 0) ? 'red' : 'green', 'approval')}${kpi('Biaya actual', angka(k.biaya.at(-1)?.pct || 0) + '%', 'dari estimasi biaya ' + rpPendek(k.budget), 'amber', 'cost')}</div>
    <svg class="kurva" viewBox="0 0 ${W} ${H}" role="img" aria-label="Kurva S ${esc(KURVA_P)}">${grid}${label}${garis}</svg>
    <div class="kv-leg">${seri.map(([n, w, , d]) => `<span><svg width="22" height="8"><line x1="0" x2="22" y1="4" y2="4" stroke="${w}" stroke-width="2.5"${d ? ` stroke-dasharray="${d}"` : ''}/></svg>${esc(n)}</span>`).join('')}</div>
    ${k.paket.length ? `<p class="muted small">Bobot paket pekerjaan: ${k.paket.map(p => `${esc(p.nama || '(tanpa nama)')} ${angka(p.bobot)}%`).join(' · ')}</p>` : ''}`;
}
function dlgTolak(row) {
  bukaDlg('Tolak ' + row.kode, `<p style="margin-top:0">${esc(row.docType)} · ${esc(row.referenceId)} · ${rp(row.amount)}</p><label class="f"><span>Alasan penolakan</span><textarea id="tlk" placeholder="Opsional, tampil di riwayat"></textarea></label><p class="err" id="tErr"></p>`,
    `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn danger" type="button" id="tOk">Tolak pengajuan</button>`);
  $('#tOk').onclick = async () => { try { await api(`/api/approval/${row.id}/putus`, { body: { setuju: false, catatan: $('#tlk').value } }); tutupDlg(); toast(row.kode + ' ditolak.'); await segarkan(); } catch (x) { $('#tErr').textContent = x.message; } };
}
async function dlgGerak() {
  const rab = await muat('rab', true); if (!rab.length) { toast('Belum ada RAB. Transaksi stok mengacu ke budget material.'); return; }
  const gud = await sumber('@gudang');
  bukaDlg('Transaksi stok material', `<div class="fgrid">
    <label class="f"><span>Jenis transaksi <i>*</i></span><select id="gType"><option value="IN">Penerimaan material (masuk)</option><option value="OUT">Pemakaian proyek (keluar)</option></select></label>
    <label class="f"><span>Material budget <i>*</i></span><select id="gRab">${rab.map(r => `<option value="${r.id}">${esc(r.projectCode)} — ${esc(r.material)} (sisa ${angka(r.availableQty)} ${esc(r.unit)})</option>`).join('')}</select></label>
    <label class="f"><span>Gudang <i>*</i></span>${pilihGudang('gGud', gud, gudangBawaan(gud))}</label>
    <label class="f"><span>Qty <i>*</i></span><input id="gQty" type="number" min="0" step="any"></label>
    <label class="f"><span>Tanggal <i>*</i></span><input id="gTgl" type="date" value="${hariIni()}"></label>
    <label class="f"><span>Referensi</span><input id="gRef" placeholder="No. surat jalan / bon"></label>
    <label class="f full"><span>Catatan</span><textarea id="gNote"></textarea></label></div>
    <p class="hint">Pemakaian mengurangi stok, menambah actual qty di RAB, dan mencatat biaya actual. Bila melebihi sisa budget, approval khusus dibuat otomatis.</p><p class="err" id="gErr"></p>`,
  `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="gOk">Simpan transaksi</button>`);
  $('#gOk').onclick = async () => { const btn = $('#gOk'); busy(btn, true); try { const r = await api('/api/stok', { body: { type: $('#gType').value, rabId: $('#gRab').value, warehouse: $('#gGud').value, qty: $('#gQty').value, date: $('#gTgl').value, reference: $('#gRef').value, notes: $('#gNote').value } }); tutupDlg(); toast(r.pesan); await segarkan(); } catch (x) { $('#gErr').textContent = x.message; } finally { busy(btn, false); } };
}
async function dlgImpor(jenis) {
  let rows = await master(jenis, true);
  const judul = jenis === 'proyek' ? 'Ambil proyek dari Zahir' : 'Ambil barang dari Zahir';
  const gambar = () => {
    const q = ($('#iQ')?.value || '').toLowerCase(); const f = rows.filter(r => !q || (r.kode + ' ' + r.nama).toLowerCase().includes(q));
    return f.length ? `<table class="tbl"><thead><tr><th><input type="checkbox" id="iAll" aria-label="Pilih semua"></th><th>Kode</th><th>Nama</th><th>${jenis === 'proyek' ? 'Pelanggan' : 'Satuan'}</th>${jenis === 'barang' ? '<th class="num">Stok Zahir</th>' : ''}</tr></thead><tbody>${f.slice(0, 1000).map(r => `<tr><td><input type="checkbox" data-zid="${esc(r.zid)}"></td><td>${esc(r.kode)}</td><td>${esc(r.nama)}</td><td>${esc(jenis === 'proyek' ? r.data.customer : r.data.unit)}</td>${jenis === 'barang' ? `<td class="num">${r.data.stok == null ? '—' : angka(r.data.stok)}</td>` : ''}</tr>`).join('')}</tbody></table>` : '<div class="empty">Tidak ada data.</div>';
  };
  if (!rows.length) {
    bukaDlg(judul, `<p style="margin-top:0">Daftar ${jenis} Zahir belum diambil ke CMS.</p><p class="err" id="iErr"></p>`, `<button class="btn ghost" type="button" data-close>Tutup</button><button class="btn primary" type="button" id="iSync">${ik('sinkron')}Sinkronkan ${jenis} sekarang</button>`);
    $('#iSync').onclick = async () => { const b = $('#iSync'); busy(b, true, 'Mengambil dari Zahir…'); try { const r = await denganZahir(() => api('/api/zahir/sinkron', { body: { jenis: [jenis] } })); if (r.galat?.[jenis]) throw new Error(r.galat[jenis]); await muatBoot(); await dlgImpor(jenis); } catch (x) { $('#iErr').textContent = x.message; busy(b, false); } };
    return;
  }
  bukaDlg(judul, `<div class="tools"><input type="search" autocomplete="off" id="iQ" placeholder="Cari kode atau nama">${jenis === 'barang' ? `<input id="iGud" list="dl-ig" placeholder="Gudang tujuan" value="${esc(S.boot.pengaturan.poGudang || 'Gudang Proyek')}" style="max-width:220px;height:38px"><datalist id="dl-ig">${(await sumber('@gudang')).map(o => `<option value="${esc(o.v)}">`).join('')}</datalist><label class="chk small"><input type="checkbox" id="iStok"><span>Pakai stok Zahir sebagai saldo awal</span></label>` : ''}</div>
    <div class="tbl-wrap pickt" id="iT">${gambar()}</div><p class="muted small">${rows.length} ${jenis} Zahir · yang sudah ada di CMS dilewati.</p><p class="err" id="iErr"></p>`,
  `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="iOk">Tambahkan ke CMS</button>`, true);
  const body = $('#dlgBody');
  body.oninput = e => { if (e.target.id === 'iQ') $('#iT').innerHTML = gambar(); };
  body.onchange = e => { if (e.target.id === 'iAll') for (const c of body.querySelectorAll('[data-zid]')) c.checked = e.target.checked; };
  $('#iOk').onclick = async () => {
    const zids = [...body.querySelectorAll('[data-zid]:checked')].map(c => c.dataset.zid); if (!zids.length) { $('#iErr').textContent = 'Centang minimal satu baris.'; return; }
    const b = $('#iOk'); busy(b, true);
    try { const r = await api('/api/zahir/impor/' + jenis, { body: { zids, warehouse: $('#iGud')?.value, pakaiStok: $('#iStok')?.checked } }); tutupDlg(); toast(`${r.ditambah} ditambahkan${r.sudahAda ? `, ${r.sudahAda} sudah ada` : ''}.`); await segarkan(); } catch (x) { $('#iErr').textContent = x.message; } finally { busy(b, false); }
  };
}
function dlgBiaya() {
  const d = new Date(), awal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  bukaDlg('Tarik biaya aktual dari Zahir', `<p style="margin-top:0"><b>Faktur pembelian</b> dan <b>kas keluar</b> Zahir yang memakai <b>proyek</b> dijumlahkan per bukti × proyek lalu dicatat sebagai biaya <b>Actual</b>. Kas keluar dihitung pada akun biaya (awalan ${esc(String(S.boot.pengaturan.akunBiaya || '5,6,7,9').replace(/^5,6$/, '5,6,7,9'))}). Menarik ulang periode yang sama memperbarui baris yang ada, tidak menggandakan.</p>
    <div class="fgrid"><label class="f"><span>Dari</span><input type="date" id="bDari" value="${awal}"></label><label class="f"><span>Sampai</span><input type="date" id="bSmp" value="${hariIni()}"></label></div>
    <p class="hint">Proyek dicocokkan lewat proyek Zahir yang diambil ke CMS (ID), lalu kode, lalu nama proyek. Transaksi tanpa proyek (proyek <b>N/A</b>) tidak dibawa.</p><div id="bHasil"></div><p class="err" id="bErr"></p>`,
  `<button class="btn ghost" type="button" data-close>Tutup</button><button class="btn primary" type="button" id="bOk">Tarik biaya</button>`);
  $('#bOk').onclick = async () => {
    const b = $('#bOk'); busy(b, true, 'Mengambil dari Zahir…'); $('#bErr').textContent = '';
    try { const r = await denganZahir(() => api('/api/zahir/biaya', { body: { dari: $('#bDari').value, sampai: $('#bSmp').value } }));
      $('#bHasil').innerHTML = `<div class="stats"><div class="stat ok"><b>${r.baru}</b><span>biaya baru</span></div><div class="stat"><b>${r.ubah}</b><span>diperbarui</span></div><div class="stat"><b>${r.faktur}</b><span>faktur dibaca</span></div><div class="stat"><b>${r.kasKeluar ?? 0}</b><span>kas keluar berproyek</span></div><div class="stat ${r.tanpaProyek ? 'warn' : ''}"><b>${r.tanpaProyek}</b><span>baris tanpa proyek / N/A (dilewati)</span></div></div>${/tidak tersedia/.test(r.kasKeluarEp || '') ? '<p class="hint bad">Endpoint kas keluar Zahir (/api/v2/cash_outs) tidak tersedia di server Zahir ini; hanya faktur pembelian yang ditarik.</p>' : ''}`;
      S.rows.cost = null; await pgModul('cost');
    } catch (x) { $('#bErr').textContent = x.message; } finally { busy(b, false); }
  };
}

/* ---------- laporan ---------- */
/* ---------- Project Costing: Budget → Committed → Actual per pos RAB ---------- */
const CST = { buka: new Set(), tarik: {}, sub: true };
const subCosting = fp => CST.sub && turunanProyek(fp).size > 1;
async function pgCosting() {
  const proyek = await muat('project', true);
  const fp = proyek.some(p => p.projectCode === TAB.filterP) ? TAB.filterP : proyek[0]?.projectCode || ''; TAB.filterP = fp;
  $('#page').innerHTML = `<div class="phead"><div><h2>Project Costing</h2><p>Budget, komitmen PO, dan biaya actual per pos anggaran (RAB). Actual diambil dari buku besar Zahir per proyek dan pemakaian material.</p></div>
    <div class="row"><select id="cP" class="dsb-f" aria-label="Pilih proyek">${opsiProyekPohon(fp)}</select>${fp && turunanProyek(fp).size > 1 ? `<label class="chk cs-subw"><input type="checkbox" id="cSub"${CST.sub ? ' checked' : ''}><span>Sertakan sub-proyek <small class="muted">(${turunanProyek(fp).size - 1})</small></span></label>` : ''}
    <button class="btn" type="button" id="cTarik"${fp ? '' : ' disabled'}>${ik('zahir')}Tarik dari Zahir</button><button class="btn small" type="button" id="cCsv"${fp ? '' : ' disabled'}>${ik('unduh')}CSV</button><button class="btn small" type="button" id="cCetak"${fp ? '' : ' disabled'}>${ik('cetak')}Cetak</button><a class="btn ghost" href="#/cost/daftar">Daftar biaya & penyesuaian</a></div></div>
    <div id="cIsi">${fp ? '<div class="lap-load"><span class="spin"></span>Menghitung biaya proyek…</div>' : '<div class="empty">Belum ada proyek. Buat proyek di Project Management.</div>'}</div>`;
  $('#cP').onchange = e => { TAB.filterP = e.target.value; pgCosting(); };
  if ($('#cSub')) $('#cSub').onchange = e => { CST.sub = e.target.checked; pgCosting(); };
  $('#cTarik').onclick = () => tarikGL(fp, true);
  $('#cCsv').onclick = () => { const d = CST.data; if (!d) return; const kol = [...(d.gabung ? [['proyek', 'Proyek']] : []), ['rabDoc', 'No. RAB'], ['kode', 'Kode'], ['material', 'Pos anggaran'], ['type', 'Jenis'], ['wbs', 'WBS'], ['budget', 'Budget'], ['committed', 'Committed'], ['actual', 'Actual'], ['sisa', 'Sisa'], ['pakai', 'Terpakai %'], ['status', 'Status']];
    const rows = [...d.pos.map(x => ({ ...x, pakai: Math.round(x.pakai * 10) / 10 })), ...(d.lain.length ? [{ proyek: '', rabDoc: '', kode: '', material: 'Biaya tanpa pos RAB', type: '', wbs: '', budget: 0, committed: 0, actual: d.ringkas.lain, sisa: 0, pakai: 0, status: 'Perlu dipetakan' }] : [])];
    unduhCSV(`costing-${fp}-${hariIni()}`, kol, rows); };
  $('#cCetak').onclick = () => { const d = CST.data, t = $('#cIsi .cs-t'); if (!d || !t) return; cetak(`Project Costing — ${d.proyek.kode} ${d.proyek.nama}${d.gabung ? ' (termasuk sub-proyek)' : ''}`, t.outerHTML); };
  if (!fp) return;
  await gambarCosting(fp);
  // tarik otomatis bila sudah masuk Zahir dan terakhir ditarik > 15 menit lalu
  const d = CST.data; const lama = !d?.sinkron || (d.gabung && !d.sinkronSemua) || Date.now() - Date.parse(d.sinkron.waktu) > 15 * 60e3;
  if (lama && S.boot.zahir && zs.get() && !CST.tarik[fp]) tarikGL(fp, false);
}
async function tarikGL(fp, manual) {
  const st = $('#cSync'); CST.tarik[fp] = true; if (st) st.innerHTML = '<span class="spin kecil"></span>Menarik buku besar Zahir…';
  try {
    const daftar = subCosting(fp) ? [...turunanProyek(fp)] : [fp]; let n = 0, pesan = '';
    for (const k of daftar) { if (st && daftar.length > 1) st.innerHTML = `<span class="spin kecil"></span>Menarik buku besar Zahir ${++n}/${daftar.length} (${esc(k)})…`;
      const f = () => api(`/api/costing/${encodeURIComponent(k)}/tarik`, { body: {} }); const r = manual ? await denganZahir(f) : await f(); pesan = daftar.length > 1 ? `Buku besar ${daftar.length} proyek (induk + sub-proyek) sudah ditarik.` : r.pesan; }
    if (manual) toast(pesan, 'sukses'); if (TAB.filterP === fp && HAL === 'cost') await gambarCosting(fp); }
  catch (x) { if (manual) toast(x.message, 'galat'); else if ($('#cSync')) $('#cSync').innerHTML = `<span class="neg">Gagal menarik otomatis: ${esc(x.message)}</span>`; }
  finally { setTimeout(() => { delete CST.tarik[fp]; }, 15 * 60e3); }
}
async function gambarCosting(fp) {
  let d; try { d = CST.data = await api('/api/costing/' + encodeURIComponent(fp) + (subCosting(fp) ? '?sub=1' : '')); } catch (x) { $('#cIsi').innerHTML = `<div class="hint bad">${esc(x.message)}</div>`; return; }
  const r = d.ringkas, set = S.boot.pengaturan; const selisihNeg = r.selisih < -0.5;
  const gap = r.pctBiaya - r.progres; const kpi = [['Budget', r.budget, d.gabung ? (d.budgetDari === 'induk' ? 'Estimasi biaya proyek induk' : 'Jumlah budget sub-proyek') : d.proyek.budget ? 'Estimasi biaya proyek' : 'Total RAB (estimasi biaya kosong)'], ['Committed', r.committed, 'PO terbuka (belum jadi actual)'], ['Actual', r.actual, r.lain ? `termasuk ${rpRingkas(r.lain)} tanpa pos RAB` : 'Sudah menjadi biaya'],
    ['Sisa budget', r.sisa, `${angka(Math.round(r.pctPakai))}% terpakai`, r.sisa < 0 ? 'bad' : r.pctPakai >= N(set.criticalAt || 90) ? 'warn' : ''], ['Perkiraan biaya akhir', r.akhir, 'Actual + committed + sisa pos'], [selisihNeg ? 'Perkiraan over budget' : 'Perkiraan di bawah budget', Math.abs(r.selisih), d.proyek.kontrak ? `Laba kotor perkiraan ${rpRingkas(r.laba)}` : '', selisihNeg ? 'bad' : 'ok']];
  const baris = (x, i) => `<tr class="cs-row${CST.buka.has(x.id) ? ' open' : ''}" data-pos="${esc(x.id)}" tabindex="0" aria-expanded="${CST.buka.has(x.id)}"><td><span class="cs-car" aria-hidden="true">▸</span><b>${esc(x.material)}</b><span class="sub">${esc([x.rabDoc && x.rabDoc + '/' + x.line, x.kode, x.wbs].filter(Boolean).join(' · '))}</span></td>
    <td>${x.type === 'Jasa' ? '<span class="pill info">Jasa</span>' : '<span class="pill abu">Barang</span>'}</td><td class="num">${rp(x.budget)}</td><td class="num">${rp(x.committed)}</td><td class="num">${rp(x.actual)}</td><td class="num${x.sisa < 0 ? ' neg' : ''}">${rp(x.sisa)}</td>
    <td class="cs-pct"><div class="cs-pw"><div class="cs-bar"><i class="a" style="width:${Math.min(100, x.budget ? x.actual / x.budget * 100 : 0)}%"></i><i class="c" style="width:${Math.min(100, x.budget ? x.committed / x.budget * 100 : 0)}%"></i></div><span>${x.pakai >= 999 ? '—' : angka(Math.round(x.pakai)) + '%'}</span></div></td><td>${pill(x.status)}</td></tr>
    ${CST.buka.has(x.id) ? `<tr class="cs-det"><td colspan="8">${sumberTabel(x.sumber)}</td></tr>` : ''}`;
  const lainRow = d.lain.length ? `<tr class="cs-row${CST.buka.has('__lain') ? ' open' : ''}" data-pos="__lain" tabindex="0"><td><span class="cs-car" aria-hidden="true">▸</span><b>Biaya tanpa pos RAB</b><span class="sub">akun/barang yang tidak ada di RAB proyek ini</span></td><td></td><td class="num">—</td><td class="num">—</td><td class="num">${rp(r.lain)}</td><td class="num">—</td><td></td><td><span class="pill warn">Perlu dipetakan</span></td></tr>${CST.buka.has('__lain') ? `<tr class="cs-det"><td colspan="8">${sumberTabel(d.lain)}</td></tr>` : ''}` : '';
  $('#cIsi').innerHTML = `
    ${d.gabung ? `<div class="hint cs-gab">Gabungan <b>${esc(d.proyek.kode)}</b> dan ${angka(d.kodeProyek.length - 1)} sub-proyek di bawahnya. Pos anggaran dikelompokkan per proyek.</div>` : ''}
    <div class="cs-sync" id="cSync">${d.gabung && !d.sinkronSemua && S.boot.zahir ? 'Sebagian proyek belum pernah ditarik dari buku besar Zahir. Klik "Tarik dari Zahir" untuk menarik semuanya.' : d.sinkron ? `Buku besar Zahir terakhir ditarik ${waktu(d.sinkron.waktu)} (${tgl(d.sinkron.dari)} s.d. ${tgl(d.sinkron.sampai)}, ${angka(d.sinkron.baris)} baris).` : S.boot.zahir ? 'Buku besar Zahir belum pernah ditarik untuk proyek ini. Klik "Tarik dari Zahir".' : 'Zahir belum terhubung: Actual hanya dari pemakaian material dan input manual.'}</div>
    <div class="lap-kpi cs-kpi">${kpi.map(([l, v, sub, lv]) => `<div class="lk ${lv || ''}"><span>${esc(l)}</span><b title="${esc(rp(v))}">${rpRingkas(v)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`).join('')}</div>
    <div class="grid2 even">
      <div class="panel"><div class="panel-h"><h3>Biaya vs progress fisik</h3></div>
        <div class="cs-vs"><div><span>Biaya terealisasi</span><div class="cs-bar lg"><i class="a" style="width:${Math.min(100, r.pctBiaya)}%"></i></div><b>${angka(Math.round(r.pctBiaya))}%</b></div>
        <div><span>Progress fisik</span><div class="cs-bar lg"><i class="p" style="width:${Math.min(100, r.progres)}%"></i></div><b>${angka(Math.round(r.progres))}%</b></div></div>
        <p class="bud-m ${gap > 15 ? 'neg' : 'muted'}" style="margin:12px 0 0">${gap > 15 ? `Pengeluaran mendahului progress sebesar ${angka(Math.round(gap))} poin. Periksa pos yang terpakai besar.` : 'Biaya terealisasi (Actual ÷ perkiraan biaya akhir) dibanding progress fisik terakhir dari Progress Report.'}</p></div>
      <div class="panel"><div class="panel-h"><h3>Biaya kumulatif per bulan</h3></div>${d.bulan.length ? grafikBatang(d.bulan.map(b => ({ Bulan: new Date(b.bulan + '-01').toLocaleDateString('id-ID', { month: 'short', year: 'numeric' }), 'Actual kumulatif': b.actual, 'PO kumulatif': b.po })), { grup: 'Bulan', seri: ['Actual kumulatif', 'PO kumulatif'], urut: false }) : '<div class="empty">Belum ada biaya.</div>'}</div>
    </div>
    <div class="panel"><div class="panel-h"><h3>Pos anggaran (RAB)</h3><span class="muted small">Klik baris untuk melihat PO, faktur/buku besar, dan pemakaian yang membentuk angkanya</span></div>
      ${d.pos.length || d.lain.length ? `<div class="tbl-wrap"><table class="tbl cs-t"><thead><tr><th>Pos anggaran</th><th>Jenis</th><th class="num">Budget</th><th class="num">Committed</th><th class="num">Actual</th><th class="num">Sisa</th><th>Terpakai</th><th>Status</th></tr></thead>
        <tbody>${d.gabung ? grupCosting(d, baris) : d.pos.map(baris).join('')}${lainRow}</tbody>
        <tfoot><tr><td>Total</td><td></td><td class="num">${rp(r.rab)}</td><td class="num">${rp(r.committed)}</td><td class="num">${rp(r.actual)}</td><td class="num${r.rab - r.committed - r.actual < 0 ? ' neg' : ''}">${rp(r.rab - r.committed - r.actual)}</td><td></td><td></td></tr></tfoot></table></div>
        <div class="cs-leg"><span><i class="a"></i>Actual</span><span><i class="c"></i>Committed</span></div>` : '<div class="empty">Proyek ini belum punya RAB. Buat RAB di menu RAB & Budget.</div>'}
    </div>`;
  const t = $('#cIsi .cs-t'); if (t) { t.onclick = e => { const tr = e.target.closest('.cs-row'); if (tr) toggleCostingRow(tr); }; t.onkeydown = e => { const tr = e.target.closest('.cs-row'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleCostingRow(tr); } }; }
}
// tabel costing gabungan: satu kelompok per proyek (induk → sub) dengan subtotal
function grupCosting(d, baris) {
  return d.proyekList.map(p => { const isi = d.pos.filter(x => x.proyek === p.kode); if (!isi.length && !p.lain) return '';
    return `<tr class="cs-grp"><td colspan="2">${'\u00a0\u00a0\u00a0'.repeat(p.tingkat)}${p.tingkat ? '└ ' : ''}<b>${esc(p.kode)}</b> — ${esc(p.nama)}${!isi.length ? ' <span class="muted small">(tanpa RAB)</span>' : ''}</td><td class="num">${rp(p.rab)}</td><td class="num">${rp(p.committed)}</td><td class="num">${rp(p.actual)}</td><td class="num${p.rab - p.committed - p.actual < 0 ? ' neg' : ''}">${rp(p.rab - p.committed - p.actual)}</td><td colspan="2" class="muted small">${[p.budget && p.budget !== p.rab ? `Estimasi biaya ${rpRingkas(p.budget)}` : '', p.lain ? `${rpRingkas(p.lain)} tanpa pos RAB` : ''].filter(Boolean).join(' · ')}</td></tr>${isi.map(baris).join('')}`; }).join('');
}
function toggleCostingRow(tr) {
  const k = tr.dataset.pos, d = CST.data; if (!k || !d) return;
  const buka = !CST.buka.has(k);
  if (buka) CST.buka.add(k); else CST.buka.delete(k);
  tr.classList.toggle('open', buka); tr.setAttribute('aria-expanded', String(buka));
  const next = tr.nextElementSibling;
  if (next && next.classList.contains('cs-det')) next.remove();
  if (buka) {
    const src = k === '__lain' ? d.lain : (d.pos.find(x => String(x.id) === k)?.sumber || []);
    const det = document.createElement('tr'); det.className = 'cs-det';
    det.innerHTML = `<td colspan="8">${sumberTabel(src)}</td>`;
    tr.after(det);
  }
}
function sumberTabel(src) {
  if (!src.length) return '<div class="muted small" style="padding:6px 0">Belum ada PO atau biaya untuk pos ini.</div>';
  const w = { 'PO': 'info', 'Buku besar Zahir': 'ok', 'Faktur Zahir': 'ok', 'Pemakaian material': 'abu', 'Accrual': 'warn', 'Manual': '' };
  return `<table class="cs-src"><tbody>${src.map(s => `<tr><td><span class="pill ${w[s.jenis] ?? ''}">${esc(s.jenis)}</span></td><td class="nw">${esc(s.no || '')}</td><td class="nw">${tgl(s.tgl)}</td><td>${esc(s.ket)}${s.akun ? `<span class="sub">akun ${esc(s.akun)}</span>` : ''}</td><td class="num">${rp(s.nilai)}</td></tr>`).join('')}</tbody></table>`;
}

/* ---------- laporan: halaman analitik ala SaaS (daftar laporan, filter, ringkasan, grafik, tabel) ---------- */
const IK_LAP = { tender: 'tender', rab: 'rab', budget: 'progress', procurement: 'procurement', inventory: 'inventory', site: 'site', progress: 'progress', cost: 'cost', profit: 'reports' };
const LAP = { j: '', rows: {}, f: { proyek: '', sub: true, periode: 'semua', dari: '', sampai: '', status: '', q: '' }, sort: null, dir: 1, hal: 1 };
const LAP_PER = 25;
const rpRingkas = v => { const n = N(v), a = Math.abs(n), f = (x, s) => 'Rp ' + x.toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' ' + s; return a >= 1e12 ? f(n / 1e12, 'T') : a >= 1e9 ? f(n / 1e9, 'M') : a >= 1e6 ? f(n / 1e6, 'jt') : rp(n); };
// kategori laporan (seperti menu Laporan di Zahir: kartu kategori → daftar laporan → filter → laporan)
const LAP_GRUP = [
  { k: 'proyek', nama: 'Laporan Proyek & Tender', ket: 'Pipeline tender, progress pekerjaan, dan laporan harian lapangan.', ik: 'project', w: '#2F6FAE', bg: '#E6EFF8', daftar: [['Tender', ['tender']], ['Pelaksanaan', ['progress', 'site']]] },
  { k: 'anggaran', nama: 'Laporan Anggaran', ket: 'RAB proyek dan kontrol material budget terhadap pemakaian.', ik: 'rab', w: '#1E8C82', bg: '#E1F2F0', daftar: [['RAB', ['rab', 'kelompok']], ['Budget control', ['budget']]] },
  { k: 'pengadaan', nama: 'Laporan Pengadaan & Stok', ket: 'Purchase request, pesanan pembelian, purchase receipt, dan saldo material.', ik: 'procurement', w: '#C26A1E', bg: '#FBEBDD', daftar: [['Pembelian', ['procurement', 'receipt']], ['Persediaan', ['jejak', 'inventory']]] },
  { k: 'keuangan', nama: 'Laporan Keuangan Proyek', ket: 'Biaya actual, purchase receipt, komitmen, accrual, dan profitabilitas proyek.', ik: 'cost', w: '#8A4FA0', bg: '#F1E6F5', daftar: [['Biaya & Receipt', ['cost', 'receipt']], ['Profitabilitas', ['profit']]] },
];
const grupLap = j => LAP_GRUP.find(g => g.daftar.some(([, ks]) => ks.includes(j)));
const favLap = () => keep.get('lapFav') || [];
const lapUang = k => /nilai|budget|biaya|kontrak|laba|^actual$|actual receipt|commitment|accrual|^total$|^harga$|anggaran|margin$|sisa budget/i.test(k) && !/qty|%/i.test(k);
const lapPersen = k => /%/.test(k);
const lapTgl = k => /^(tanggal|deadline|mulai|tanggal po)$/i.test(k);
const lapFmt = (k, v) => typeof v === 'number' ? (lapUang(k) ? rp(v) : lapPersen(k) ? angka(v) + '%' : angka(v)) : lapTgl(k) ? tgl(v) : esc(v ?? '');
const jml = (rows, k) => rows.reduce((t, r) => t + N(r[k]), 0);
const hitungBy = (rows, f) => rows.filter(f).length;
// ringkasan (KPI) dan grafik per laporan
const LAP_CFG = {
  tender: { kpi: r => { const won = hitungBy(r, x => x.Status === 'Won'), lost = hitungBy(r, x => x.Status === 'Lost'); return [['Jumlah tender', angka(r.length)], ['Nilai pipeline', rp(jml(r.filter(x => !['Lost', 'Cancelled', 'Won'].includes(x.Status)), 'Anggaran pendapatan'))], ['Menang', angka(won), rp(jml(r.filter(x => x.Status === 'Won'), 'Anggaran pendapatan'))], ['Win rate', won + lost ? Math.round(won / (won + lost) * 100) + '%' : '—', `${won} menang · ${lost} kalah`]]; },
    chart: { judul: 'Anggaran pendapatan per status', grup: 'Status', seri: ['Anggaran pendapatan'] } },
  rab: { kpi: r => [['Baris RAB', angka(r.length)], ['Total nilai budget', rp(jml(r, 'Nilai budget'))], ['Barang', angka(hitungBy(r, x => x.Jenis !== 'Jasa'))], ['Jasa', angka(hitungBy(r, x => x.Jenis === 'Jasa'))]],
    chart: { judul: 'Nilai RAB per proyek', grup: 'Proyek', seri: ['Nilai budget'] } },
  kelompok: { kpi: r => { const nb = jml(r, 'Nilai budget'), per = new Map(); for (const x of r) per.set(x['Jenis RAB'], (per.get(x['Jenis RAB']) || 0) + N(x['Nilai budget']));
      const top = [...per].sort((a, b) => b[1] - a[1])[0];
      return [['Total nilai budget', rp(nb), `${angka(jml(r, 'Baris RAB'))} baris RAB`], ['Jenis RAB', angka(per.size)], ['Proyek', angka(new Set(r.map(x => x.Proyek)).size)],
        ['Jenis terbesar', top ? esc(top[0]) : '—', top && nb ? `${rp(top[1])} · ${angka(Math.round(top[1] / nb * 1000) / 10)}%` : '']]; },
    chart: { judul: 'Nilai budget per jenis RAB', grup: 'Jenis RAB', seri: ['Nilai budget'] } },
  budget: { kpi: r => { const nb = jml(r, 'Nilai budget'), sisa = jml(r, 'Sisa budget'), pakai = jml(r, 'Nilai terpakai'), pct = nb ? pakai / nb * 100 : 0;
    return [['Total nilai budget', rp(nb), `${angka(r.length)} material`], ['Actual Purchase Receipt', rp(jml(r, 'Actual Receipt'))], ['Sisa budget', rp(sisa), nb ? `${angka(Math.round((sisa / nb) * 1000) / 10)}% tersisa` : '', sisa < 0 ? 'bad' : 'ok'],
      ['Nilai terpakai', rp(pakai), `${angka(Math.round(pct * 10) / 10)}% dari nilai budget`, pct >= N(S.boot.pengaturan.criticalAt || 90) ? 'warn' : ''], ['Rata-rata terpakai', r.length ? angka(Math.round(jml(r, 'Terpakai %') / r.length * 10) / 10) + '%' : '—', 'per material'], ['Terlampaui', angka(hitungBy(r, x => x.Status === 'Exceeded')), 'material', 'bad']]; },
    chart: { judul: 'Pemakaian budget per material (%)', grup: 'Material', seri: ['Terpakai %'], batas: 100 } },
  procurement: { kpi: r => [['Jumlah PR', angka(r.length)], ['Nilai permintaan', rp(jml(r, 'Total'))], ['PO terbit', angka(hitungBy(r, x => x.Status === 'PO Issued')), rp(jml(r.filter(x => x.Status === 'PO Issued'), 'Total'))], ['Menunggu approval', angka(hitungBy(r, x => /Menunggu/.test(x.Status))), '', 'warn']],
    chart: { judul: 'Nilai per status', grup: 'Status', seri: ['Total'] } },
  receipt: { kpi: r => [['Baris Receipt', angka(r.length)], ['Total Actual Receipt', rp(jml(r, 'Nilai'))], ['Total qty', angka(jml(r, 'Qty'))], ['Pemasok', angka(new Set(r.map(x => x.Pemasok).filter(Boolean)).size)]],
    chart: { judul: 'Nilai Actual Purchase Receipt per proyek', grup: 'Proyek', seri: ['Nilai'] } },
  inventory: { kpi: r => [['Item', angka(r.length)], ['Total qty', angka(jml(r, 'Stok'))], ['Stok rendah', angka(hitungBy(r, x => x['Status stok'] === 'Stok Rendah')), '', 'bad'], ['Gudang', angka(new Set(r.map(x => x.Gudang)).size)]],
    chart: { judul: 'Stok per material', grup: 'Material', seri: ['Stok'] } },
  site: { kpi: r => [['Laporan harian', angka(r.length)], ['Total pekerja', angka(jml(r, 'Pekerja'))], ['Proyek', angka(new Set(r.map(x => x.Proyek)).size)], ['Rata-rata pekerja', r.length ? angka(Math.round(jml(r, 'Pekerja') / r.length)) : '—']],
    chart: { judul: 'Jumlah laporan per proyek', grup: 'Proyek', seri: ['__count'] } },
  progress: { kpi: r => [['Paket pekerjaan', angka(r.length)], ['Rata-rata rencana', r.length ? angka(Math.round(jml(r, 'Rencana (%)') / r.length)) + '%' : '—'], ['Rata-rata aktual', r.length ? angka(Math.round(jml(r, 'Aktual (%)') / r.length)) + '%' : '—'], ['Terlambat', angka(hitungBy(r, x => N(x.Deviasi) < 0)), 'deviasi negatif', 'bad']],
    chart: { judul: 'Rencana vs aktual (%)', grup: 'Pekerjaan', seri: ['Rencana (%)', 'Aktual (%)'], batas: 100 } },
  cost: { kpi: r => [['Budget', rp(jml(r, 'Budget'))], ['Actual Receipt', rp(jml(r, 'Actual Receipt'))], ['Actual (Biaya/GL)', rp(jml(r, 'Actual'))], ['Commitment', rp(jml(r, 'Commitment'))], ['Sisa budget', rp(jml(r, 'Sisa budget')), '', jml(r, 'Sisa budget') < 0 ? 'bad' : '']],
    chart: { judul: 'Biaya per proyek', grup: 'Proyek', seri: ['Actual Receipt', 'Actual', 'Commitment'] } },
  profit: { kpi: r => { const k = jml(r, 'Nilai kontrak'), b = jml(r, 'Biaya (actual + accrual)'), rec = jml(r, 'Actual Receipt'); return [['Nilai kontrak', rp(k)], ['Actual Receipt', rp(rec)], ['Biaya (actual + accrual)', rp(b)], ['Laba kotor', rp(k - b), '', k - b < 0 ? 'bad' : 'ok']]; },
    chart: { judul: 'Nilai kontrak vs biaya & receipt per proyek', grup: 'Proyek', seri: ['Nilai kontrak', 'Actual Receipt', 'Biaya (actual + accrual)'] } },
};
const WARNA_SERI = ['#1B74B5', '#E39220', '#2E9E5B'];
function grafikBatang(rows, c) {
  const peta = new Map();
  for (const r of rows) { const g = String(r[c.grup] ?? '—').split(' — ')[0] || '—'; const o = peta.get(g) || { g, nama: String(r[c.grup] ?? ''), v: c.seri.map(() => 0), n: 0 }; o.n++; c.seri.forEach((k, i) => { o.v[i] += k === '__count' ? 1 : N(r[k]); }); peta.set(g, o); }
  let data = [...peta.values()]; if (c.batas) data.forEach(o => { o.v = o.v.map(v => c.seri.length && rows.length ? v / o.n : v); });
  let lebih = 0; if (c.urut === false) { lebih = Math.max(0, data.length - 12); data = data.slice(-12); } else { data.sort((a, b) => b.v[0] - a.v[0]); lebih = data.length - 10; data = data.slice(0, 10); }
  if (!data.length) return '<div class="empty">Tidak ada data untuk grafik.</div>';
  const maks = Math.max(c.batas || 0, ...data.flatMap(o => o.v), 1); const uang = c.seri.some(lapUang), pers = c.seri.some(lapPersen);
  const f = v => uang ? rpPendek(v) : pers ? angka(Math.round(v * 10) / 10) + '%' : angka(Math.round(v * 10) / 10);
  return `${c.seri.length > 1 ? `<div class="lg-leg">${c.seri.map((k, i) => `<span><i style="background:${WARNA_SERI[i]}"></i>${esc(k)}</span>`).join('')}</div>` : ''}
    <div class="lg-bars">${data.map(o => `<div class="lg-row"><div class="lg-lbl" title="${esc(o.nama)}">${esc(o.g)}</div><div class="lg-trk">${c.batas ? `<s style="left:${c.batas / maks * 100}%"></s>` : ''}${o.v.map((v, i) => `<div class="lg-bar" style="width:${Math.max(0.5, v / maks * 100)}%;background:${WARNA_SERI[i]}${c.batas && v > c.batas ? ';background:#D64535' : ''}"></div>`).join('')}</div><div class="lg-val">${o.v.map((v, i) => `<span${c.seri.length > 1 ? ` style="color:${WARNA_SERI[i]}"` : ''}>${f(v)}</span>`).join('')}</div></div>`).join('')}</div>
    ${lebih > 0 ? `<p class="muted small" style="margin:8px 0 0">${lebih} lainnya tidak ditampilkan. Gunakan filter untuk mempersempit.</p>` : ''}`;
}
function kolomTgl(rows) { return rows.length ? Object.keys(rows[0]).find(lapTgl) : null; }
function rentang(periode) {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth(), iso = x => new Date(x.getTime() - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  if (periode === 'hariIni') return [iso(d), iso(d)];
  if (periode === 'mingguIni') { const s0 = new Date(y, m, d.getDate() - ((d.getDay() + 6) % 7)); return [iso(s0), iso(new Date(s0.getFullYear(), s0.getMonth(), s0.getDate() + 6))]; }
  if (periode === 'bulanIni') return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
  if (periode === 'bulanLalu') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
  if (periode === '3bulan') return [iso(new Date(y, m - 2, 1)), iso(new Date(y, m + 1, 0))];
  if (periode === 'tahunIni') return [`${y}-01-01`, `${y}-12-31`];
  if (periode === 'kustom') return [LAP.f.dari || '0000-01-01', LAP.f.sampai || '9999-12-31'];
  return null;
}
// proyek berurutan menurut hirarki (induk → sub) untuk pilihan filter, dan kumpulan kode proyek beserta seluruh turunannya
function pohonDatar() {
  const semua = S.rows.project || [], byK = new Map(semua.map(r => [r.projectCode, r])), urut = (a, b) => String(a.projectCode).localeCompare(String(b.projectCode), 'id', { numeric: true });
  const anak = k => semua.filter(x => x.parentCode === k && x.projectCode !== k).sort(urut), out = [], seen = new Set();
  const jalan = (r, lv) => { if (seen.has(r.projectCode) || lv > 20) return; seen.add(r.projectCode); out.push({ p: r, lv }); for (const c of anak(r.projectCode)) jalan(c, lv + 1); };
  for (const r of semua.filter(r => !r.parentCode || !byK.has(r.parentCode)).sort((a, b) => (b.isParent - a.isParent) || urut(a, b))) jalan(r, 0);
  for (const r of semua) if (!seen.has(r.projectCode)) out.push({ p: r, lv: 0 });   // data induk melingkar: tetap tampil
  return out;
}
function turunanProyek(kode) { const semua = S.rows.project || [], hasil = new Set([kode]); let baru = [kode]; for (let n = 0; baru.length && n < 20; n++) { baru = semua.filter(x => baru.includes(x.parentCode) && !hasil.has(x.projectCode)).map(x => x.projectCode); baru.forEach(k => hasil.add(k)); } return hasil; }
const opsiProyekPohon = pilih => pohonDatar().map(({ p, lv }) => `<option value="${esc(p.projectCode)}"${p.projectCode === pilih ? ' selected' : ''}>${'\u00a0\u00a0\u00a0'.repeat(lv)}${lv ? '└ ' : ''}${esc(p.projectCode)} — ${esc(p.projectName)}${p.isParent ? ' (induk)' : ''}</option>`).join('');
function lapTersaring() {
  const rows = LAP.rows[LAP.j] || [], f = LAP.f, kt = kolomTgl(rows), rg = kt ? rentang(f.periode) : null, q = f.q.trim().toLowerCase();
  const kStatus = rows.length ? Object.keys(rows[0]).find(k => /^status( stok)?$/i.test(k)) : null;
  const kodeP = f.proyek ? (f.sub ? turunanProyek(f.proyek) : new Set([f.proyek])) : null;
  let out = rows.filter(r => (!kodeP || kodeP.has(String(r.Proyek || '').split(' — ')[0])) && (!rg || (r[kt] && r[kt] >= rg[0] && r[kt] <= rg[1])) && (!f.status || r[kStatus] === f.status) && (!q || Object.values(r).some(v => String(v ?? '').toLowerCase().includes(q))));
  if (LAP.sort) { const k = LAP.sort; out = [...out].sort((a, b) => (typeof a[k] === 'number' && typeof b[k] === 'number' ? a[k] - b[k] : String(a[k] ?? '').localeCompare(String(b[k] ?? ''), 'id', { numeric: true })) * LAP.dir); }
  return out;
}
async function pgLaporan(a, b) {
  if (!a) return pgLapBeranda();
  if (a === 'k') return pgLapKategori(b);
  return pgLapLihat(a);
}
const lapCrumb = (...x) => `<nav class="crumb"><a href="#/reports">Laporan</a>${x.map(([l, h]) => `<span>/</span>${h ? `<a href="${h}">${esc(l)}</a>` : `<b>${esc(l)}</b>`}`).join('')}</nav>`;
function pgLapBeranda() {
  const fav = favLap().map(k => LAPORAN.find(x => x[0] === k)).filter(Boolean);
  $('#page').innerHTML = `<div class="phead"><div><h2>Laporan</h2><p>Pilih kategori, lalu pilih laporan dan atur filternya.</p></div></div>
    <div class="lap-kat">${LAP_GRUP.map(g => { const n = g.daftar.reduce((t, [, ks]) => t + ks.length, 0); return `<a class="lk-card" href="#/reports/k/${g.k}" style="--w:${g.w};--bg:${g.bg}"><span class="lk-ic">${ik(g.ik)}</span><b>${esc(g.nama)}</b><span class="lk-ket">${esc(g.ket)}</span><span class="lk-n">${n} laporan</span></a>`; }).join('')}</div>
    <div class="panel lap-fav"><div class="panel-h"><h3>Laporan favorit</h3><span class="muted small">Tandai bintang di daftar laporan agar muncul di sini</span></div>
      ${fav.length ? `<div class="lf-list">${fav.map(([k, nama, , ket]) => `<button type="button" class="lf-item" data-buka="${k}"><span class="lk-dot" style="background:${grupLap(k)?.w}"></span><span><b>${esc(nama)}</b><small>${esc(ket)}</small></span></button>`).join('')}</div>` : '<div class="empty">Belum ada laporan favorit.</div>'}</div>`;
  $('#page').onclick = e => { const x = e.target.closest('[data-buka]'); if (x) dlgFilterLap(x.dataset.buka); };
}
function pgLapKategori(k) {
  const g = LAP_GRUP.find(x => x.k === k); if (!g) { location.hash = '#/reports'; return; }
  const fav = new Set(favLap());
  $('#page').innerHTML = `${lapCrumb([g.nama])}
    <div class="lap-kol">${g.daftar.map(([sub, ks]) => `<section class="lk-grp" style="--w:${g.w}"><h3>${esc(sub)}</h3>${ks.map(j => { const d = LAPORAN.find(x => x[0] === j); return d ? `<div class="lk-row"><button type="button" class="lk-star${fav.has(j) ? ' on' : ''}" data-fav="${j}" aria-pressed="${fav.has(j)}" title="${fav.has(j) ? 'Hapus dari favorit' : 'Jadikan favorit'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg></button><button type="button" class="lk-nm" data-buka="${j}"><b>${esc(d[1])}</b><small>${esc(d[3])}</small></button></div>` : ''; }).join('')}</section>`).join('')}</div>`;
  $('#page').onclick = e => {
    const f = e.target.closest('[data-fav]'); if (f) { const l = favLap(), j = f.dataset.fav; keep.set('lapFav', l.includes(j) ? l.filter(x => x !== j) : [...l, j]); return pgLapKategori(k); }
    const x = e.target.closest('[data-buka]'); if (x) dlgFilterLap(x.dataset.buka);
  };
}
// dialog filter sebelum laporan ditampilkan (Tanggal, Proyek, Status)
async function dlgFilterLap(j, diLaporan = false) {
  const d = LAPORAN.find(x => x[0] === j); if (!d) return; await muat('project');
  if (LAP.j !== j) { LAP.sort = null; LAP.dir = 1; LAP.f.status = ''; LAP.f.q = ''; }
  let rows = LAP.rows[j]; if (!rows) { try { rows = LAP.rows[j] = await api('/api/laporan/' + j); } catch (x) { return toast(x.message, 'galat'); } }
  const f = { ...LAP.f }, kol = rows.length ? Object.keys(rows[0]) : [], kt = kolomTgl(rows), kS = kol.find(k => /^status( stok)?$/i.test(k));
  const st = kS ? [...new Set(rows.map(r => r[kS]).filter(Boolean))].sort() : [];
  const adaProyek = kol.includes('Proyek') || !rows.length;
  bukaDlg(d[1], `<p class="muted" style="margin:4px 0 16px">${esc(d[3])}</p><div class="fl-grid">
    ${kt || !rows.length ? `<label class="f full"><span>${kt ? 'Periode (' + esc(kt.toLowerCase()) + ')' : 'Periode'}</span><select id="flPer">${[['semua', 'Semua waktu'], ['hariIni', 'Hari ini'], ['mingguIni', 'Minggu ini'], ['bulanIni', 'Bulan ini'], ['bulanLalu', 'Bulan lalu'], ['3bulan', '3 bulan terakhir'], ['tahunIni', 'Tahun ini'], ['kustom', 'Pilih tanggal…']].map(([v, l]) => `<option value="${v}"${v === f.periode ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="fl-rng full" id="flRng"${f.periode === 'kustom' ? '' : ' hidden'}><label class="f"><span>Dari</span><input type="date" id="flDari" value="${esc(f.dari)}"></label><span class="fl-ar" aria-hidden="true">→</span><label class="f"><span>Sampai</span><input type="date" id="flSampai" value="${esc(f.sampai)}"></label></div>` : '<p class="muted small full" style="margin:0">Laporan ini berupa posisi saat ini (tanpa periode).</p>'}
    ${adaProyek ? `<label class="f full"><span>Proyek</span><select id="flP"><option value="">Semua proyek</option>${opsiProyekPohon(f.proyek)}</select></label>
      <label class="chk full" id="flSubW"${f.proyek ? '' : ' hidden'}><input type="checkbox" id="flSub"${f.sub !== false ? ' checked' : ''}><span>Sertakan sub-proyek <small class="muted" id="flSubN"></small></span></label>` : ''}
    ${st.length ? `<label class="f full"><span>Status</span><select id="flS"><option value="">Semua status</option>${st.map(x => `<option${x === f.status ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : ''}
    </div>`, `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="flOk">Tampilkan laporan</button>`);
  dlg.classList.add('dlg-k');
  const per = $('#flPer'); if (per) per.onchange = () => { $('#flRng').hidden = per.value !== 'kustom'; };
  const flP = $('#flP'), subInfo = () => { if (!flP) return; const n = flP.value ? turunanProyek(flP.value).size - 1 : 0; $('#flSubW').hidden = !flP.value; $('#flSubN').textContent = n ? `(${n} sub-proyek di bawahnya)` : '(proyek ini tidak punya sub-proyek)'; $('#flSub').disabled = !n; };
  if (flP) { flP.onchange = subInfo; subInfo(); }
  $('#flOk').onclick = () => {
    Object.assign(LAP.f, { periode: $('#flPer')?.value || 'semua', dari: $('#flDari')?.value || '', sampai: $('#flSampai')?.value || '', proyek: $('#flP')?.value || '', sub: $('#flSub') ? $('#flSub').checked : LAP.f.sub, status: $('#flS')?.value || '' });
    if (LAP.f.periode === 'kustom' && LAP.f.dari && LAP.f.sampai && LAP.f.dari > LAP.f.sampai) { toast('Tanggal "dari" harus sebelum "sampai".'); return; }
    tutupDlg(); LAP.j = j; LAP.hal = 1;
    if (diLaporan || location.hash === '#/reports/' + j) gambarLaporan(); else location.hash = '#/reports/' + j;
  };
}
async function pgLapLihat(j) {
  if (!LAPORAN.some(x => x[0] === j)) { location.hash = '#/reports'; return; }
  if (LAP.j !== j) { LAP.sort = null; LAP.dir = 1; LAP.f.status = ''; LAP.f.q = ''; LAP.hal = 1; } LAP.j = j;
  await muat('project'); const g = grupLap(j), d = LAPORAN.find(x => x[0] === j);
  const recLap = ['receipt', 'cost', 'budget', 'profit', 'jejak'].includes(j), cCetak = boleh('reports', 'cetak');
  $('#page').innerHTML = `<div class="lap-top">${lapCrumb([g.nama, '#/reports/k/' + g.k], [d[1]])}
    <div class="lap-tools">${recLap && boleh('reports', 'proses') ? `<button class="btn small" type="button" id="lTarikRec">${ik('zahir')}Tarik Receipt & Faktur Zahir</button>` : ''}<button class="ib" type="button" id="lMuat" title="Muat ulang" aria-label="Muat ulang">${ik('sinkron')}</button><button class="ib" type="button" id="lFilter" title="Filter" aria-label="Filter"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg></button>${cCetak ? `<button class="ib" type="button" id="lCsv" title="Unduh CSV" aria-label="Unduh CSV">${ik('unduh')}</button><button class="ib" type="button" id="lPrint" title="Cetak" aria-label="Cetak">${ik('cetak')}</button>` : ''}</div></div>
    <section class="lap-main" id="lapMain"><div class="lap-load"><span class="spin"></span>Menyiapkan laporan…</div></section>`;
  $('#lFilter').onclick = () => dlgFilterLap(j, true);
  $('#lMuat').onclick = async () => { delete LAP.rows[j]; $('#lapMain').innerHTML = '<div class="lap-load"><span class="spin"></span>Memuat ulang…</div>'; try { LAP.rows[j] = await api('/api/laporan/' + j); gambarLaporan(); toast('Laporan diperbarui.'); } catch (x) { toast(x.message, 'galat'); } };
  const tarikRec = async (manual) => {
    const b = $('#lTarikRec'); if (manual) busy(b, true, 'Menarik Receipt & Faktur…');
    try {
      const f = () => api('/api/zahir/receipt', { body: {} });
      const r = manual ? await denganZahir(f) : await f();
      await muatBoot();
      for (const k of ['receipt', 'cost', 'budget', 'profit', 'jejak']) delete LAP.rows[k];
      LAP.rows[j] = await api('/api/laporan/' + j);
      if (LAP.j === j) gambarLaporan();
      if (manual) toast(r.pesan, 'sukses');
    } catch (x) { if (manual) toast(x.message, 'galat'); }
    finally { if (manual) busy(b, false); }
  };
  if ($('#lTarikRec')) $('#lTarikRec').onclick = () => tarikRec(true);
  try { if (!LAP.rows[j]) LAP.rows[j] = await api('/api/laporan/' + j); } catch (x) { $('#lapMain').innerHTML = `<div class="hint bad">${esc(x.message)}</div>`; return; }
  gambarLaporan();
  const rs = S.boot?.receiptSinkron;
  const lamaRec = !rs || Date.now() - Date.parse(rs.waktu) > 15 * 60e3;
  if (recLap && lamaRec && S.boot?.zahir && zs.get() && boleh('reports', 'proses') && !LAP._tarikRecAt) {
    LAP._tarikRecAt = Date.now();
    tarikRec(false);
  }
}
function ketFilter(rows) {
  const f = LAP.f, kt = kolomTgl(rows), rg = kt ? rentang(f.periode) : null, pj = f.proyek ? (S.rows.project || []).find(p => p.projectCode === f.proyek) : null;
  return [['Periode', !kt ? 'Posisi saat ini' : rg ? (f.periode === 'kustom' && !f.dari && !f.sampai ? 'Semua waktu' : `${f.periode === 'kustom' && !f.dari ? '…' : tgl(rg[0])} s.d. ${f.periode === 'kustom' && !f.sampai ? '…' : tgl(rg[1])}`) : 'Semua waktu'], ['Proyek', pj ? `${pj.projectCode} — ${pj.projectName}${f.sub && turunanProyek(pj.projectCode).size > 1 ? ` + ${turunanProyek(pj.projectCode).size - 1} sub-proyek` : ''}` : 'Semua proyek'], ...(f.status ? [['Status', f.status]] : [])];
}
function gambarLaporan() {
  const def = LAPORAN.find(x => x[0] === LAP.j), cfg = LAP_CFG[LAP.j] || {}, semua = LAP.rows[LAP.j] || [], rows = lapTersaring(), f = LAP.f;
  const kol = semua.length ? Object.keys(semua[0]) : []; const kStatus = kol.find(k => /^status( stok)?$/i.test(k));
  const nHal = Math.max(1, Math.ceil(rows.length / LAP_PER)); LAP.hal = Math.min(LAP.hal, nHal);
  const tampil = rows.slice((LAP.hal - 1) * LAP_PER, LAP.hal * LAP_PER); const sumKol = kol.filter(k => typeof semua[0]?.[k] === 'number' && lapUang(k));
  const kpi = cfg.kpi ? cfg.kpi(rows) : [], ket = ketFilter(semua);
  const sel1 = (k, r) => kStatus === k ? pill(r[k]) : k === 'Proyek' && String(r[k]).includes(' — ') ? `${esc(String(r[k]).split(' — ')[0])}<span class="sub">${esc(String(r[k]).split(' — ').slice(1).join(' — '))}</span>` : lapFmt(k, r[k]);
  $('#lapMain').innerHTML = `<article class="lap-doc">
    <header class="ld-head"><div><span class="ld-co">${esc(S.boot.pengaturan.companyName || S.boot.ruang.nama)}</span><h2>${esc(def[1])}</h2>
      <dl class="ld-ket">${ket.map(([a, b]) => `<div><dt>${a}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl></div>
      <div class="ld-side"><button class="btn small" type="button" id="ldUbah">Ubah filter</button><label class="ld-q"><span class="sr">Cari di laporan</span><input type="search" autocomplete="off" id="lfQ" value="${esc(f.q)}" placeholder="Cari di laporan"></label></div></header>
    ${kpi.length ? `<div class="lap-kpi">${kpi.map(([l, v, sub, lv]) => `<div class="lk ${lv || ''}"><span>${esc(l)}</span><b title="${esc(v)}">${/^-?Rp /.test(v) && v.length > 14 ? rpRingkas(angkaMentah(v.replace(/^-?Rp /, ''))) : v}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`).join('')}</div>` : ''}
    ${cfg.chart && rows.length ? `<details class="ld-chart"${keep.get('lapGrafik') === false ? '' : ' open'}><summary>${esc(cfg.chart.judul)}</summary><div class="ld-chart-b">${grafikBatang(rows, cfg.chart)}</div></details>` : ''}
    ${rows.length ? `<div class="tbl-wrap ld-wrap"><table class="tbl lap-t ld-t"><thead><tr>${kol.map(k => `<th class="${typeof semua[0][k] === 'number' ? 'num' : ''}" aria-sort="${LAP.sort === k ? (LAP.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-sort="${esc(k)}">${esc(k)}<i>${LAP.sort === k ? (LAP.dir > 0 ? '▲' : '▼') : '↕'}</i></button></th>`).join('')}</tr></thead>
        <tbody>${tampil.map(r => `<tr>${kol.map(k => `<td class="${typeof r[k] === 'number' ? 'num' : lapTgl(k) ? 'nw' : ''}${typeof r[k] === 'number' && r[k] < 0 ? ' neg' : ''}">${sel1(k, r)}</td>`).join('')}</tr>`).join('')}</tbody>
        ${sumKol.length ? `<tfoot><tr>${kol.map((k, i) => `<td class="${sumKol.includes(k) ? 'num' : ''}">${i === 0 ? 'Total' : sumKol.includes(k) ? rp(jml(rows, k)) : ''}</td>`).join('')}</tr></tfoot>` : ''}</table></div>`
      : `<div class="empty">${semua.length ? 'Tidak ada data yang cocok dengan filter. <button class="btn small" type="button" id="ldUbah2">Ubah filter</button>' : 'Belum ada data untuk laporan ini.'}</div>`}
    <footer class="ld-foot"><span>${rows.length ? `${(LAP.hal - 1) * LAP_PER + 1}–${Math.min(LAP.hal * LAP_PER, rows.length)} dari ${rows.length} baris` : '0 baris'}${rows.length !== semua.length ? ` · ${semua.length} baris tanpa filter` : ''}</span>
      ${nHal > 1 ? `<span class="lap-pg"><button class="btn small" type="button" data-hal="${LAP.hal - 1}"${LAP.hal <= 1 ? ' disabled' : ''}>Sebelumnya</button><span>Halaman ${LAP.hal} dari ${nHal}</span><button class="btn small" type="button" data-hal="${LAP.hal + 1}"${LAP.hal >= nHal ? ' disabled' : ''}>Berikutnya</button></span>` : ''}
      <span>Dibuat ${waktu(new Date().toISOString())}</span></footer>
  </article>`;
  const m = $('#lapMain');
  m.oninput = e => { if (e.target.id === 'lfQ') { f.q = e.target.value; clearTimeout(LAP.t); LAP.t = setTimeout(() => { LAP.hal = 1; gambarLaporan(); const q = $('#lfQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 250); } };
  m.ontoggle = null; const dt = m.querySelector('.ld-chart'); if (dt) dt.ontoggle = () => keep.set('lapGrafik', dt.open);
  m.onclick = e => {
    if (e.target.closest('#ldUbah, #ldUbah2')) return dlgFilterLap(LAP.j, true);
    const so = e.target.closest('[data-sort]'); if (so) { const k = so.dataset.sort; LAP.dir = LAP.sort === k ? -LAP.dir : 1; LAP.sort = k; return gambarLaporan(); }
    const h = e.target.closest('[data-hal]'); if (h) { LAP.hal = +h.dataset.hal; gambarLaporan(); m.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  };
  const lCsv = $('#lCsv'), lPrint = $('#lPrint');
  if (lCsv) lCsv.onclick = () => unduhCSV(`${LAP.j}-${hariIni()}`, kol.map(k => [k, k]), rows);
  if (lPrint) lPrint.onclick = () => cetak(def[1], `<p>${esc(S.boot.pengaturan.companyName || S.boot.ruang.nama)} · ${ket.map(([a, b]) => `${a}: ${esc(b)}`).join(' · ')}${f.q ? ` · Cari "${esc(f.q)}"` : ''} · ${rows.length} baris · dicetak ${tgl(hariIni())}</p><div class="k">${kpi.map(([l, v]) => `<div><span>${esc(l)}</span><b>${v}</b></div>`).join('')}</div><table><thead><tr>${kol.map(k => `<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${kol.map(k => `<td class="${typeof r[k] === 'number' ? 'n' : ''}">${lapFmt(k, r[k])}</td>`).join('')}</tr>`).join('')}</tbody>${sumKol.length ? `<tfoot><tr>${kol.map((k, i) => `<td class="n">${i === 0 ? 'Total' : sumKol.includes(k) ? rp(jml(rows, k)) : ''}</td>`).join('')}</tr></tfoot>` : ''}</table>`);
}

/* ---------- integrasi Zahir ---------- */
const JML_LABEL = { kontak: 'Kontak (pelanggan, vendor, karyawan)', barang: 'Barang', kelompok: 'Kelompok produk', pajak: 'Pajak', akun: 'Akun (untuk jasa)', gudang: 'Gudang', satuan: 'Satuan', status: 'Status proyek' };
const INT = { ganti: false, co: null, coMsg: '' };
async function pgIntegrasi() {
  await muatBoot(); const b = S.boot, z = zs.get(), ik0 = b.zahir; const log = await api('/api/jejak?n=80');
  const perluPilih = z && (!ik0 || INT.ganti);
  $('#page').innerHTML = `
  <div class="phead"><div><h2>Integrasi Zahir</h2><p>Proyek, barang, gudang, kontak, dan biaya aktual dibaca dari Zahir. Purchase request yang disetujui dikirim ke Zahir sebagai pesanan pembelian. Login Zahir hanya tersimpan di browser ini.</p></div></div>
  <div class="panel"><div class="zcard"><span class="zi">${ik('zahir')}</span><div><h3>${ik0 ? esc(ik0.nama) : 'Belum terhubung ke perusahaan Zahir'}</h3>
    <div class="muted">${ik0 ? `${esc(ik0.server.replace(/^https?:\/\//, ''))}${ik0.slug ? ' · ' + esc(ik0.slug) : ''} · dihubungkan ${waktu(ik0.dihubungkan)} oleh ${esc(ik0.oleh || '')}` : 'Masuk ke Zahir lalu pilih perusahaan yang dipakai data CMS ini.'}</div>
    <div class="small" style="margin-top:4px">${z ? `<span class="pill ok">Masuk Zahir</span> ${esc(z.email || '')}` : '<span class="pill warn">Belum masuk Zahir di browser ini</span>'}</div></div>
    <div class="row">${z ? `<button class="btn" type="button" data-aksi="keluarZahir">Keluar Zahir</button>${ik0 && !INT.ganti ? '<button class="btn" type="button" data-aksi="gantiCo">Ganti perusahaan</button>' : ''}` : `<button class="btn primary" type="button" data-aksi="masukZahir">Masuk Zahir</button>`}${ik0 ? '<button class="btn danger" type="button" data-aksi="putuskan">Putuskan</button>' : ''}</div></div></div>
  ${perluPilih ? `<div class="panel" style="margin-top:16px"><div class="panel-h"><h3>Pilih perusahaan Zahir</h3><div class="row" style="margin:0">${INT.ganti ? '<button class="btn ghost" type="button" data-aksi="batalCo">Batal</button>' : ''}<button class="btn" type="button" data-aksi="muatCo">${ik('sinkron')}Muat daftar</button></div></div><div id="coWrap">${tabelCo()}</div></div>` : ''}
  ${ik0 ? `<div class="sync">${Object.entries(JML_LABEL).map(([j, l]) => { const s = b.sinkron[j]; return `<div class="s"><span>${esc(l)}</span><b>${angka(b.master[j] || 0)}</b><small>${s ? 'Sinkron ' + waktu(s.waktu) : 'Belum pernah disinkronkan'}</small><div class="row" style="margin-top:10px;gap:6px"><button class="btn small" type="button" data-aksi="sinkron" data-j="${j}">${ik('sinkron')}Sinkronkan</button><button class="btn small ghost" type="button" data-aksi="cekMaster" data-j="${j}">Cek</button></div></div>`; }).join('')}</div>
    <div class="row"><button class="btn primary" type="button" data-aksi="sinkronSemua">${ik('sinkron')}Sinkronkan semua master</button><span class="muted small">Ambil ulang daftar dari Zahir. Dokumen CMS tidak berubah.</span></div>
    <div class="panel pj-auto" style="margin-top:16px"><div class="panel-h"><h3>Proyek dari Zahir</h3><button class="btn small" type="button" data-aksi="tarikProyek">${ik('sinkron')}Tarik sekarang</button></div>
      <p class="muted small" style="margin:0">Proyek yang dibuat atau diubah di Zahir otomatis masuk ke CMS — dicek tiap 5 menit selama CMS terbuka oleh pengguna yang sudah masuk Zahir, dan setiap membuka menu Project Management. Proyek yang diubah di CMS tetapi belum dikirim ke Zahir tidak ditimpa.</p>
      <p class="small" style="margin:6px 0 0">${b.proyekTarik ? `Terakhir ${waktu(b.proyekTarik.waktu)} oleh ${esc(b.proyekTarik.oleh || '')}: ${angka(b.proyekTarik.zahir)} proyek di Zahir · ${angka(b.proyekTarik.baru)} baru · ${angka(b.proyekTarik.ubah)} diperbarui${b.proyekTarik.ditahan ? ` · ${angka(b.proyekTarik.ditahan)} ditahan` : ''}` : 'Belum pernah ditarik.'}</p></div>` : ''}
  <div class="panel" style="margin-top:16px"><div class="panel-h"><h3>Riwayat aktivitas</h3><span class="muted small">80 terakhir</span></div>
    ${log.length ? `<div class="tbl-wrap" style="max-height:420px"><table class="tbl"><thead><tr><th>Waktu</th><th>Oleh</th><th>Aktivitas</th><th>Dokumen</th><th>Keterangan</th></tr></thead><tbody>${log.map(x => `<tr><td style="white-space:nowrap">${waktu(x.waktu)}</td><td>${esc(x.oleh)}</td><td>${x.ok ? '' : '<span class="pill bad">gagal</span> '}${esc(x.aksi)}</td><td>${esc(x.kode || '')}</td><td class="wrap">${esc(x.ket || '')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Belum ada aktivitas.</div>'}</div>`;
  if (perluPilih && !INT.co) muatPerusahaan(); else if (perluPilih) saringCo();
}
function tabelCo() {
  if (INT.coMsg) return `<p class="${INT.co ? 'muted' : 'err'}">${esc(INT.coMsg)}</p>`;
  if (!INT.co) return '<div class="empty">Memuat daftar perusahaan…</div>';
  return `<div class="co-cari"><input type="search" autocomplete="off" id="coCari" placeholder="Cari perusahaan (nama atau alamat database)…" aria-label="Cari perusahaan" value="${esc(INT.cari || '')}"><span class="muted small" id="coJml"></span></div><div class="tbl-wrap"><table class="tbl co"><thead><tr><th>Perusahaan</th><th>Edisi</th><th>Kedaluwarsa</th><th>Status</th></tr></thead><tbody>${INT.co.map((c, i) => `<tr class="r${INT.sel === i ? ' sel' : ''}" data-co="${i}"><td><div class="nm">${esc(c.name)}</div><div class="sl">${esc(c.slug)}</div></td><td>${esc(c.edition || '—')}</td><td>${c.expired ? tgl(c.expired) : '—'}</td><td>${c.status ? `<span class="badge ${/active/i.test(c.status) && !/inactive/i.test(c.status) ? 'active' : /trial/i.test(c.status) ? 'trial' : /expire|inactive/i.test(c.status) ? 'expired' : ''}">${esc(c.status)}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>
    <div class="row"><button class="btn primary" type="button" data-aksi="hubungkan"${INT.sel == null ? ' disabled' : ''}>Hubungkan perusahaan terpilih</button><span class="muted small">Klik dua kali baris untuk langsung menghubungkan.</span></div><p class="err" id="coErr"></p>`;
}
async function muatPerusahaan(btn) {
  const z = zs.get(); if (!z || INT.memuat) return; INT.memuat = true; INT.co = null; INT.coMsg = ''; INT.sel = null; const w = $('#coWrap'); if (w) w.innerHTML = tabelCo(); busy(btn, true, 'Memuat…');
  try {
    const r = await api('/auth/companies', { body: { server: z.server, token: z.token, client: z.client } });
    const pick = (o, ks) => { for (const k of ks) { const v = o?.[k]; if (v !== undefined && v !== null && v !== '') return v; } };
    INT.endpoint = r.endpoint;
    INT.co = (r.results || []).map(c => { const mem = c.membership || c.company?.membership || {}; const exp = pick(mem, ['expired_at', 'expired_date', 'expiry_date', 'end_date']) ?? pick(c, ['expired_at', 'expired_date', 'expiry_date', 'end_date']) ?? '';
      return { id: c.company?.id || c.id || c.company_id, name: c.company?.name || c.name || c.company_name || '(tanpa nama)', slug: c.slug || c.company?.slug || '', edition: String(pick(c, ['edition', 'product_type', 'product', 'package']) ?? ''), expired: exp ? String(exp).slice(0, 10) : '', status: String(mem.status ?? pick(c, ['membership_status', 'status']) ?? '') }; })
      .sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
    if (!INT.co.length) INT.coMsg = 'Tidak ada perusahaan pada akun Zahir ini.' + (r.notes ? ' (' + r.notes.join('; ') + ')' : '');
  } catch (e) { INT.coMsg = e.message; if (e.status === 401) { zs.set(null); chipZahir(); } }
  INT.memuat = false; busy(btn, false); const w2 = $('#coWrap'); if (w2) { w2.innerHTML = tabelCo(); saringCo(); }
}
$('#page').addEventListener('click', e => { const tr = e.target.closest('tr[data-co]'); if (!tr) return; INT.sel = +tr.dataset.co; for (const x of document.querySelectorAll('tr[data-co]')) x.classList.toggle('sel', x === tr); const b = $('[data-aksi=hubungkan]'); if (b) b.disabled = false; });
$('#page').addEventListener('dblclick', e => { const tr = e.target.closest('tr[data-co]'); if (!tr) return; INT.sel = +tr.dataset.co; hubungkan(); });
// pencarian perusahaan: saring baris berdasarkan nama / alamat database (slug); Enter = pilih hasil pertama
function saringCo() {
  const inp = $('#coCari'); if (!inp || !INT.co) return; const q = inp.value.trim().toLowerCase(); INT.cari = inp.value; let n = 0;
  for (const tr of document.querySelectorAll('tr[data-co]')) { const c = INT.co[+tr.dataset.co]; const ok = !q || `${c.name} ${c.slug} ${c.edition} ${c.status}`.toLowerCase().includes(q); tr.classList.toggle('hide', !ok); if (ok) n++; }
  const j = $('#coJml'); if (j) j.textContent = q ? `${n} dari ${INT.co.length} perusahaan` : `${INT.co.length} perusahaan`;
}
$('#page').addEventListener('input', e => { if (e.target.id === 'coCari') saringCo(); });
$('#page').addEventListener('keydown', e => {
  if (e.target.id !== 'coCari' || e.key !== 'Enter') return; e.preventDefault();
  const tr = [...document.querySelectorAll('tr[data-co]')].find(x => !x.classList.contains('hide')); if (!tr) return;
  INT.sel = +tr.dataset.co; for (const x of document.querySelectorAll('tr[data-co]')) x.classList.toggle('sel', x === tr); const b = $('[data-aksi="hubungkan"]'); if (b) b.disabled = false; tr.scrollIntoView({ block: 'nearest' });
});
async function hubungkan(btn) {
  const c = INT.co?.[INT.sel]; if (!c) return; busy(btn, true, 'Menghubungkan…');
  try { await api('/api/zahir/hubungkan', { body: { company_id: c.id, endpoint: INT.endpoint, slug: c.slug, nama: c.name } }); kosongkanMaster(); INT.ganti = false; INT.co = null; toast('Terhubung ke ' + c.name + '. Mengambil data master…'); await pgIntegrasi(); await sinkron(Object.keys(JML_LABEL)); }
  catch (x) { const el = $('#coErr'); if (el) el.textContent = x.message; else toast(x.message, 'galat'); busy(btn, false); }
}
// ---- proyek dari Zahir → CMS: manual (tombol) & otomatis (tiap 5 menit / saat membuka Project Management) ----
const PJA = { jalan: false, terakhir: 0, timer: null };
function ringkasTarik(r) {
  const b = []; if (r.baru) b.push(`${r.baru} proyek baru${r.kodeBaru?.length ? ' (' + r.kodeBaru.slice(0, 5).join(', ') + (r.kodeBaru.length > 5 ? ', …' : '') + ')' : ''}`); if (r.ubah) b.push(`${r.ubah} diperbarui`);
  if (r.ditahan) b.push(`${r.ditahan} ditahan karena ada perubahan CMS yang belum dikirim ke Zahir (${(r.kodeDitahan || []).slice(0, 5).join(', ')})`);
  if (r.indukBelumAda?.length) b.push(`induk belum ada di CMS: ${r.indukBelumAda.slice(0, 3).join(', ')}`);
  return b.join(' · ');
}
async function setelahTarik(r) {
  if (!(r.baru || r.ubah)) return;
  S.rows.project = null; await muatBoot().catch(() => {});
  if (HAL === 'project' && /^#\/?project\/?$/.test(location.hash) && !dlg.open && !document.querySelector('#page .m-box input:focus')) await pgModul('project');
}
async function tarikProyek(auto, btn) {
  if (PJA.jalan) return; PJA.jalan = true; if (btn) busy(btn, true, 'Menarik…');
  try {
    const r = auto ? await api('/api/zahir/tarik-proyek', { body: { auto: true } }) : await denganZahir(() => api('/api/zahir/tarik-proyek', { body: {} }));
    PJA.terakhir = Date.now();
    const t = ringkasTarik(r);
    if (!auto) toast(t ? 'Dari Zahir: ' + t : `Proyek sudah sama dengan Zahir (${angka(r.zahir || 0)} proyek).`);
    else if (r.baru || r.ubah) toast('Proyek dari Zahir: ' + t);
    await setelahTarik(r);
    if (!auto && HAL === 'integrasi') await pgIntegrasi();
  } catch (x) { if (!auto) toast(x.message, 'galat'); else if (x.status === 403) PJA.mati = true; }
  finally { PJA.jalan = false; if (btn) busy(btn, false); }
}
function autoProyek() {
  if (PJA.mati || PJA.jalan || !zs.get() || !S.boot?.zahir || !boleh('project', 'tambah')) return;
  if (document.visibilityState === 'hidden' || Date.now() - PJA.terakhir < 120000) return;
  tarikProyek(true);
}
function mulaiAutoProyek() { if (PJA.timer) return; PJA.timer = setInterval(autoProyek, 5 * 60 * 1000); setTimeout(autoProyek, 15000); }

async function sinkron(jenis, btn) {
  busy(btn, true, 'Mengambil…');
  try { const r = await denganZahir(() => api('/api/zahir/sinkron', { body: { jenis } })); kosongkanMaster(); const ok = Object.entries(r.hasil).map(([j, n]) => `${n} ${j}`).join(', '); const gagal = Object.entries(r.galat); toast(gagal.length ? `Sebagian gagal: ${gagal.map(([j, m]) => j + ' — ' + m).join('; ')}` : `Sinkron selesai: ${ok}.`); }
  catch (x) { toast(x.message, 'galat'); }
  busy(btn, false); if (HAL === 'integrasi') await pgIntegrasi(); else await muatBoot();
}
async function cekMaster(j, btn) {
  busy(btn, true, 'Cek…');
  try {
    const r = await denganZahir(() => api('/api/zahir/cek', { body: { jenis: j } }));
    const label = JML_LABEL[j] || j;
    const baris = [
      ['HTTP Status', r.status],
      ['Baris Terbaca', angka(r.count)],
      ['Base URL', r.base],
      ['Slug', r.slug || '—'],
      ['Header X-Company-Id', r.hasCompanyId ? 'Ada' : 'Tidak ada'],
      ['Keys JSON', (r.keys || []).join(', ') || '—'],
    ].map(([k, v]) => `<tr><th style="width:165px">${esc(k)}</th><td class="mono">${esc(v)}</td></tr>`).join('');
    bukaDlg('Cek API Zahir — ' + label,
      `<div class="tbl-wrap"><table class="tbl"><tbody>${baris}</tbody></table></div>
      <div class="f" style="margin-top:10px"><span>URL Request</span><pre class="mono small" style="white-space:pre-wrap;word-break:break-all;margin:4px 0;padding:8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px">${esc(r.url)}</pre></div>
      <div class="f" style="margin-top:10px"><span>Preview Respons Zahir</span><pre class="mono small" style="max-height:280px;overflow:auto;white-space:pre-wrap;word-break:break-all;margin:4px 0;padding:8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px">${esc(r.raw)}</pre></div>`,
      `<button class="btn primary" type="button" data-close>Tutup</button>`, true);
  } catch (x) { toast(x.message, 'galat'); }
  busy(btn, false);
}
// dialog masuk ke Zahir (server, email, password) — token disimpan di sessionStorage browser ini saja
function dlgMasukZahir() {
  const ik0 = S.boot?.zahir; const lama = keep.get('zserver') || (ik0 ? ik0.server.replace(/^https?:\/\//, '') : '');
  return new Promise(ok => {
    let selesai = false;
    bukaDlg('Masuk Zahir', `<p class="muted" style="margin-top:0">${ik0 ? `Data ini terhubung ke <b>${esc(ik0.nama)}</b>. Masuk dengan akun Zahir yang punya akses ke perusahaan itu.` : 'Masuk dengan akun Zahir Anda, lalu pilih perusahaan.'}</p>
      <div class="fgrid"><label class="f full"><span>Server</span><input id="zSrv" value="${esc(lama)}" placeholder="demo.zahirerp.com atau http://192.168.1.10:8989"></label>
      <label class="f"><span>Email</span><input id="zEm" type="email" autocomplete="username" value="${esc(keep.get('zemail') || '')}"></label><label class="f"><span>Password</span><input id="zPw" type="password" autocomplete="current-password"></label>
      <label class="f full ${keep.get('zclient') ? '' : 'hide'}" id="zClW"><span>Client API Zahir (opsional)</span><input id="zCl" placeholder="client_id:client_secret" autocomplete="off"><small>Isi hanya bila Zahir menolak login tanpa kredensial client.</small></label></div><p class="err" id="zErr"></p>`,
    `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="zOk">Masuk</button>`);
    dlg.addEventListener('close', () => { if (!selesai) ok(false); }, { once: true });
    setTimeout(() => (lama ? $('#zEm').value ? $('#zPw') : $('#zEm') : $('#zSrv')).focus(), 50);
    const kirim = async (extra = {}) => {
      const btn = $('#zOk'); busy(btn, true, 'Masuk…'); $('#zErr').textContent = '';
      const body = { server: $('#zSrv').value.trim(), username: $('#zEm').value.trim(), client: $('#zCl').value.trim(), ...extra };
      try {
        body.password_enc = await encPw($('#zPw').value);
        const r = await api('/auth/login', { body });
        zs.set({ server: r.server, token: r.me.access_token, client: r.clientSaved ? '' : body.client, email: body.username });
        keep.set('zserver', body.server); keep.set('zemail', body.username); selesai = true; tutupDlg(); chipZahir(); toast('Masuk Zahir berhasil.'); ok(true);
      } catch (x) {
        busy(btn, false);
        if (x.j?.needHostOk && !extra.allowHost && await ask(x.message + ' Tetap lanjutkan ke alamat ini?')) return kirim({ ...extra, allowHost: true });
        if (x.j?.needHttpOk && !extra.allowHttp && await ask('Alamat memakai http:// (tanpa enkripsi). Tetap lanjutkan?')) return kirim({ ...extra, allowHttp: true });
        if (x.j?.noClient) { $('#zClW').classList.remove('hide'); keep.set('zclient', true); }
        $('#zErr').textContent = x.message;
      }
    };
    $('#zOk').onclick = () => kirim();
    $('#dlgBody').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); kirim(); } };
  });
}

/* ---------- form transaksi PR / PO (tata letak seperti form transaksi Zahir) ---------- */
const TRX = { baris: [], src: [], mode: '', row: null };
// baris yang bisa diminta: dari RAB terpilih (barang + jasa), atau tanpa RAB: semua baris barang RAB proyek
async function sumberBarisPR(projectCode, rabDoc) {
  const [rab, brg] = await Promise.all([muat('rab', true), master('barang')]);
  return rab.filter(r => r.projectCode === projectCode && (rabDoc ? r.rabDoc === rabDoc : r.type !== 'Jasa')).map(r => { const jasa = r.type === 'Jasa'; const z = jasa ? null : brg.find(b => (r.zahirProductId && b.zid === r.zahirProductId) || b.nama.toLowerCase() === String(r.material).toLowerCase());
    return { type: jasa ? 'Jasa' : 'Barang', material: r.material, kode: jasa ? r.accountCode || '' : r.itemCode || z?.kode || '', accountCode: r.accountCode || '', zahirAccountId: r.zahirAccountId || '', unit: r.unit, harga: N(r.unitPrice), taxCode: r.taxCode || '', taxRate: N(r.taxRate), zahirTaxId: r.zahirTaxId || '', sisa: N(r.availableQty), zid: jasa ? '' : r.zahirProductId || z?.zid || '', wbs: r.wbs || '', line: N(r.line) }; }).sort((a, b) => a.line - b.line);
}
// isi baris PR dari RAB: semua baris yang masih punya sisa, qty = sisa budget
function barisDariRab() { return TRX.src.filter(x => x.sisa > 0).map(x => ({ type: x.type, kode: x.kode, material: x.material, accountCode: x.accountCode, zahirAccountId: x.zahirAccountId, zahirProductId: x.zid, unit: x.unit, unitPrice: x.harga, requestQty: x.sisa, taxCode: x.taxCode, taxRate: x.taxRate, zahirTaxId: x.zahirTaxId, _src: x })); }
const nilaiB = b => N(b.requestQty) * N(b.unitPrice) * (1 - Math.min(100, Math.max(0, N(b.discount))) / 100);
async function pgTransaksi(id, modePO) {
  const baru = id === 'baru'; await muat('project');
  const row = baru ? null : (await muat('procurement', true)).find(x => x.id === id); if (!baru && !row) throw new Error('Dokumen tidak ditemukan.');
  const st = row?.status || '';
  const mode = modePO ? (st === 'PO Issued' ? 'poUbah' : 'po') : baru ? 'baru' : st === 'Ditolak' ? 'ulang' : 'ubah';
  if (modePO && !['Approved', 'PO Issued'].includes(st)) { toast(`${row?.kode || 'PR'} belum disetujui, jadi belum bisa ditarik ke PO.`, 'galat'); location.hash = `#/procurement/${id}`; return; }
  const PO = mode === 'po' || mode === 'poUbah';
  const bolehEdit = PO ? boleh('po', mode === 'poUbah' ? 'ubah' : 'tambah') : boleh('procurement', baru ? 'tambah' : 'ubah');
  const kunciBaris = !bolehEdit;
  const srcItems = row ? (!PO && st === 'PO Issued' && Array.isArray(row.prItems) && row.prItems.length ? row.prItems : row.items) : null;
  TRX.mode = mode; TRX.row = row; TRX.milik = {}; if (row && row.status !== 'Ditolak') for (const i of (srcItems || [])) { const k = (i.type === 'Jasa' ? 'Jasa|' : 'Barang|') + i.material; TRX.milik[k] = (TRX.milik[k] || 0) + N(i.requestQty); TRX.milik['v|' + k] = (TRX.milik['v|' + k] || 0) + nilaiB(i); } TRX.bud = null; TRX.nilai = 0; TRX.jenisBud = PO ? 'po' : 'pr'; TRX.baris = srcItems ? srcItems.map(i => ({ ...i })) : [{}, {}, {}];
  const prSiap = PO && mode === 'po' ? (await muat('procurement')).filter(x => x.status === 'Approved') : [];
  const pr = row ? (!PO && st === 'PO Issued' ? { ...row, vendor: row.prVendor ?? row.vendor, warehouse: row.prWarehouse ?? row.warehouse, requester: row.prRequester ?? row.requester, overReason: row.prOverReason ?? row.overReason ?? '' } : { ...row, overReason: row.poOverReason ?? row.overReason ?? '' }) : { requestDate: hariIni(), projectCode: TAB.filterP || '', warehouse: '', overReason: '' };
  const [ven, gud, kar] = await Promise.all([sumber('@vendor'), sumber('@gudang'), sumber('@karyawan')]); SRC.ven = ven; SRC.gud = gud; SRC.kar = kar;
  const docs = (await api('/api/rabdoc').catch(() => [])); TRX.docs = docs;
  await muatPajak(); TRX.src = pr.projectCode ? await sumberBarisPR(pr.projectCode, pr.rabDoc) : [];
  TRX.rabDoc = pr.rabDoc || '';
  const isPO = PO;   // halaman PR (termasuk PR yang sudah ditarik PO) selalu tampil sebagai PR
  const judul = isPO ? 'Pesanan Pembelian' : 'Purchase Request';
  const dis = b => b ? ' disabled' : '';
  $('#pageTitle').textContent = judul;
  $('#page').innerHTML = `
  <nav class="crumb">${isPO ? '<a href="#/po">Purchase Order</a>' : '<a href="#/procurement">Purchase Request</a>'}<span>/</span><b>${baru ? 'Purchase Request Baru' : isPO ? (mode === 'po' ? 'PO baru dari ' + esc(row.kode) : esc(row.poNumber)) : esc(row.kode)}</b></nav>
  <div class="trx">
    <div class="trx-top"><div><h2>${judul}</h2>${row ? `<div class="trx-sub">${isPO ? (st === 'PO Issued' ? pill(row.zahirPoNumber || row.zahirPoId ? 'Terkirim ke Zahir' : 'PO lokal') : '<span class="pill">Draft PO</span>') : st === 'PO Issued' ? `<span class="pill info">Sudah ditarik PO</span> <a href="#/po/${esc(row.id)}">${esc(row.poNumber || '')}</a>` : pill(st)}${row.zahirPoNumber ? ' <span class="pill info">Terkirim ke Zahir</span>' : ''}</div>` : '<div class="trx-sub muted">Diajukan untuk approval saat disimpan</div>'}</div>
      <div class="trx-no"><label><span>${isPO ? 'Nomor PO' : 'Nomor PR'}</span><input id="tNo" value="${esc(isPO ? (row.poNumber || '') : row?.kode || '')}" placeholder="Mengambil nomor…"${dis(kunciBaris)}></label>
        <label><span>Tanggal</span><input id="tTgl" type="date" value="${esc(isPO ? (row.poDate || hariIni()) : pr.requestDate)}"${dis(kunciBaris)}></label></div></div>
    <div class="trx-fields">
      ${isPO ? `<label class="f"><span>Nomor PR <i>*</i></span>${mode === 'po' ? `<select id="tPR">${prSiap.map(x => `<option value="${esc(x.id)}"${x.id === row.id ? ' selected' : ''}>${esc(x.kode)} · ${esc(x.projectCode)}${x.vendor ? ' · ' + esc(x.vendor) : ''}</option>`).join('')}</select>` : `<input value="${esc(row.kode)}" disabled>`}</label>` : ''}
      ${isPO ? '' : `<label class="f"><span>RAB</span><select id="tRab"${dis(kunciBaris)}><option value="">— tanpa RAB (pilih barang manual) —</option>${docs.map(d => `<option value="${esc(d.rabNo)}"${d.rabNo === pr.rabDoc ? ' selected' : ''}>${esc(labelRab(d))}</option>`).join('')}</select></label>`}
      <label class="f"><span>Proyek <i>*</i></span><select id="tProj"${dis(kunciBaris || PO || !!pr.rabDoc)}><option value="">— pilih proyek —</option>${(S.rows.project || []).map(p => `<option value="${esc(p.projectCode)}"${p.projectCode === pr.projectCode ? ' selected' : ''}>${esc(p.projectCode)} — ${esc(p.projectName)}</option>`).join('')}</select></label>
      <div class="f"><span>Pemasok <i>*</i></span><div class="pick"><input id="tVen" list="dl-tven" value="${esc(pr.vendor || '')}" autocomplete="off" placeholder="Ketik atau pilih pemasok"${dis(kunciBaris)}>${kunciBaris ? '' : tombolPilih('tVen', 'vendor', 'Pilih pemasok')}</div><datalist id="dl-tven">${ven.map(o => `<option value="${esc(o.v)}">${esc(o.l)}</option>`).join('')}</datalist></div>
      <label class="f"><span>Gudang penerimaan</span>${pilihGudang('tGud', gud, pr.warehouse || (row ? '' : gudangBawaan(gud)), '— pilih gudang Zahir —', dis(kunciBaris))}</label>
      <div class="f"><span>Diminta oleh</span><div class="pick"><input id="tMinta" list="dl-tkar" value="${esc(pr.requester || '')}" autocomplete="off" placeholder="Pilih karyawan (kontak Zahir)"${dis(kunciBaris)}>${kunciBaris ? '' : tombolPilih('tMinta', 'karyawan', 'Pilih karyawan')}</div><datalist id="dl-tkar">${kar.map(o => `<option value="${esc(o.v)}">${esc(o.l)}</option>`).join('')}</datalist></div>
      ${isPO ? '' : `<label class="f"><span>Tanggal dibutuhkan</span><input id="tButuh" type="date" value="${esc(pr.neededDate || '')}"${dis(kunciBaris)}></label>`}
    </div>
    <div class="bud" id="tBud" hidden></div>
    <div class="trx-grid tbl-wrap"><table class="tbl"><thead><tr><th class="no">#</th><th>Jenis</th><th>Kode barang / akun</th><th>Nama barang / uraian jasa</th><th class="num">Kuantitas</th><th>Satuan</th><th class="num">Harga satuan</th><th class="num">Diskon %</th><th>Pajak</th><th class="num">Jumlah</th><th class="bcol">Status budget</th><th class="x"></th></tr></thead><tbody id="tBody"></tbody>
      ${kunciBaris ? '' : '<tfoot><tr><td colspan="12"><button class="btn ghost small" type="button" id="tAdd">' + ik('plus') + 'Tambah baris</button></td></tr></tfoot>'}</table>
      <datalist id="dl-tkode"></datalist><datalist id="dl-tnama"></datalist></div>
    <div class="hint warn" id="tOverWrap" style="margin-top:12px" hidden>
      <b id="tOverTitle">Peringatan: Harga atau nilai material melebihi RAB</b>
      <div id="tOverList" class="small" style="margin:4px 0 8px"></div>
      <label class="f" style="margin:0"><span>Alasan mengapa melewati harga/budget RAB <i>*</i></span><textarea id="tOverAlasan" rows="2" placeholder="Jelaskan alasan kenaikan harga atau pembelian di atas RAB..."${dis(kunciBaris)}>${esc(pr.overReason || '')}</textarea></label>
    </div>
    <div class="trx-bot">
      <div><label class="f"><span>Keterangan</span><textarea id="tKet" rows="4"${dis(kunciBaris)}>${esc(isPO ? (row.poNotes || '') : pr.notes || '')}</textarea></label>
      ${mode === 'ubah' ? `<small class="muted" style="display:block;margin-top:6px">${st === 'PO Issued' ? `PR ini sudah terkait PO ${esc(row.poNumber || '')}. Anda tetap dapat mengubah data & baris PR; baris PO dapat diubah lewat menu Purchase Order.` : st === 'Approved' ? 'PR ini sudah disetujui. Mengubah isi barang/qty/harga/RAB akan mengajukan ulang ke Approval Center; mengubah nomor PR, pemasok, gudang, atau catatan tidak memerlukan approval ulang.' : 'Anda dapat mengubah nomor PR, header, maupun baris barang.'}</small>` : PO ? '<small class="muted" style="display:block;margin-top:6px">Nomor PO, tanggal, pemasok, gudang, barang/jasa, qty, harga, dan diskon dapat diedit. Jika harga di atas RAB, cukup beri alasan di kotak peringatan.</small>' : ''}</div>
      <div class="trx-sum"><div><span>Subtotal</span><b id="sSub">0</b></div><div><span>Diskon</span><b id="sDisk">0</b></div><div class="tot"><span>Total (sebelum pajak)</span><b id="sTot">0</b></div><div><span>Pajak</span><b id="sPj">0</b></div><div class="tot pj-tot"><span>Total termasuk pajak</span><b id="sTotPj">0</b></div></div>
    </div>
    <p class="err" id="tErr"></p>
  </div>
  <div class="trx-act"><a class="btn ghost" href="${isPO ? '#/po' : '#/procurement'}">${kunciBaris ? 'Kembali' : 'Batal'}</a><span class="sp"></span>
    ${kunciBaris ? (st === 'PO Issued' && !isPO ? `<a class="btn primary" href="#/po/${row.id}">Buka PO ${esc(row.poNumber || '')}</a>` : '')
      : mode === 'poUbah' ? `${boleh('po', 'hapus') ? `<button class="btn danger" type="button" id="tHapusPO">Hapus PO${row.zahirPoId ? ' (juga di Zahir)' : ''}</button>` : ''}${row.zahirPoId ? `<button class="btn" type="button" id="tPoUbahLokal">Simpan lokal saja</button>` : ''}${(!row.zahirPoId || boleh('po', 'proses')) ? `<button class="btn primary" type="button" id="tPoUbah">${row.zahirPoId ? ik('zahir') + 'Simpan & perbarui di Zahir' : 'Simpan perubahan PO'}</button>` : ''}`
      : mode === 'po' ? `<button class="btn" type="button" id="tPoLokal">Simpan PO lokal</button>${boleh('po', 'proses') ? `<button class="btn primary" type="button" id="tPoZahir"${S.boot.zahir ? '' : ' disabled title="Zahir belum terhubung"'}>${ik('zahir')}Simpan & kirim ke Zahir</button>` : ''}`
      : `${st === 'Approved' && boleh('po', 'tambah') ? `<a class="btn" href="#/po/${row.id}">Tarik ke PO</a>` : ''}${st === 'PO Issued' ? `<a class="btn" href="#/po/${row.id}">Edit PO ${esc(row.poNumber || '')}</a>` : ''}<button class="btn primary" type="button" id="tSimpan">${mode === 'ubah' ? 'Simpan perubahan PR' : mode === 'ulang' ? 'Simpan & ajukan ulang' : 'Simpan & ajukan'}</button>`}</div>`;
  gambarBaris(); isiDaftarBarang();
  TRX.saran = ''; if (baru || mode === 'po') isiNomor(baru ? 'pr' : 'po');
  muatBudgetTrx(pr.projectCode);
  const pg = $('#page');
  pg.oninput = e => { if (e.target.id === 'tAlasan' || e.target.id === 'tVen' || e.target.id === 'tOverAlasan') $('#tErr').textContent = ''; const tr = e.target.closest('tr[data-i]'); if (!tr) return; const b = TRX.baris[+tr.dataset.i]; const f = e.target.dataset.f; if (f === 'taxCode') pasangPajak(b, e.target.value); else b[f] = e.target.value; if (f === 'kode' || f === 'material') cocokkanBaris(b, f, tr); hitungBaris(tr, b); hitungTotal(); };
  pg.onclick = async e => {
    const pk = e.target.closest('[data-pilih]'); if (pk) { const x = await pilihKontak(pk.dataset.jenis, pk.title); if (x) { const daftar = pk.dataset.pilih === 'tMinta' ? SRC.kar : SRC.ven; $('#' + pk.dataset.pilih).value = x.nama; if (!daftar.some(o => o.zid === x.zid)) daftar.push({ v: x.nama, zid: x.zid }); } return; }
    if (e.target.closest('#tAdd')) { TRX.baris.push({}); gambarBaris(); return; }
    const del = e.target.closest('[data-del]'); if (del) { TRX.baris.splice(+del.dataset.del, 1); if (!TRX.baris.length) TRX.baris.push({}); gambarBaris(); return; }
    if (e.target.closest('#tSimpan')) return simpanPR(e.target.closest('#tSimpan'));
    if (e.target.closest('#tHapusPO')) { if (await hapusPOdlg(TRX.row)) location.hash = '#/po'; return; }
    if (e.target.closest('#tPoLokal')) return simpanPO(e.target.closest('#tPoLokal'), false);
    if (e.target.closest('#tPoZahir')) return simpanPO(e.target.closest('#tPoZahir'), true);
    if (e.target.closest('#tPoUbahLokal')) return simpanPO(e.target.closest('#tPoUbahLokal'), false, true);
    if (e.target.closest('#tPoUbah')) return simpanPO(e.target.closest('#tPoUbah'), !!TRX.row.zahirPoId, true);
  };
  pg.onchange = async e => {
    if (e.target.id === 'tPR') { location.hash = `#/po/${e.target.value}`; return; }
    if (e.target.id === 'tTgl' && (baru || mode === 'po') && $('#tNo').value.trim() === TRX.saran) isiNomor(baru ? 'pr' : 'po');
    if (e.target.id === 'tProj') { muatBudgetTrx(e.target.value); TRX.src = await sumberBarisPR(e.target.value, ''); isiDaftarBarang(); for (const b of TRX.baris) if (b.material) cocokkanBaris(b, 'material'); gambarBaris(); }
    if (e.target.id === 'tRab') {
      const kode = e.target.value, d = (TRX.docs || []).find(x => x.rabNo === kode), proj = $('#tProj');
      const terisi = TRX.baris.some(b => String(b.material || '').trim());
      if (kode && terisi && !(await ask(`Ganti semua baris dengan isi ${kode}?`, 'Ganti baris'))) { e.target.value = TRX.rabDoc || ''; return; }
      TRX.rabDoc = kode;
      if (d) { proj.value = d.projectCode; proj.disabled = true; } else proj.disabled = false;
      muatBudgetTrx(proj.value);
      TRX.src = await sumberBarisPR(proj.value, kode); isiDaftarBarang();
      if (kode) { TRX.baris = barisDariRab(); if (!TRX.baris.length) { TRX.baris = [{}]; toast(`Semua baris ${kode} sudah habis terpakai/dipesan.`); } else toast(`${TRX.baris.length} baris diambil dari ${kode}. Ubah kuantitas atau hapus baris yang belum perlu.`); }
      else for (const b of TRX.baris) if (b.material) cocokkanBaris(b, 'material');
      gambarBaris();
    }
  };
}
// PO baru: pilih nomor purchase request yang sudah disetujui (belum ditarik ke PO)
async function pgPilihPR() {
  await muat('project'); const siap = (await muat('procurement', true)).filter(x => x.status === 'Approved');
  $('#pageTitle').textContent = 'Purchase Order';
  $('#page').innerHTML = `<nav class="crumb"><a href="#/po">Purchase Order</a><span>/</span><b>PO baru</b></nav>
    <div class="phead"><div><h2>Buat PO</h2><p>Pilih nomor purchase request yang sudah disetujui. Barang, proyek, pemasok, dan gudang ikut tertarik ke PO dan masih bisa diubah sebelum disimpan.</p></div></div>
    <div class="panel">${siap.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>No. PR</th><th>Tanggal</th><th>Proyek</th><th>Pemasok</th><th>Barang</th><th class="num">Total</th><th></th></tr></thead><tbody>
      ${siap.map(r => `<tr><td class="nw"><b>${esc(r.kode)}</b></td><td class="nw">${tgl(r.requestDate)}</td><td>${sel('procurement', 'projectCode', r)}</td><td>${esc(r.vendor || '')}</td><td>${sel('procurement', 'material', r)}</td><td class="num">${rp(r.totalAmount)}</td><td class="act"><a class="btn small primary" href="#/po/${esc(r.id)}">Tarik ke PO</a></td></tr>`).join('')}</tbody></table></div>`
      : `<div class="empty">Belum ada purchase request yang disetujui. PR muncul di sini setelah disetujui di Approval Center.<br><a class="btn small" href="#/procurement" style="margin-top:10px">Buka Purchase Request</a></div>`}</div>`;
}
// nomor berikutnya dari pola di Pengaturan → Penomoran dokumen. Tetap bisa diketik manual;
// bila tidak diubah, server membuat ulang nomornya saat simpan supaya tidak bentrok dengan pengguna lain.
async function isiNomor(jenis) {
  const el = $('#tNo'); if (!el) return;
  try { const { nomor } = await api(`/api/nomor/${jenis}?tgl=${encodeURIComponent($('#tTgl')?.value || '')}`); if (!el.isConnected) return; if (!el.value.trim() || el.value.trim() === TRX.saran) el.value = nomor; TRX.saran = nomor; }
  catch { if (!el.value) el.placeholder = 'Otomatis'; }
}
function isiDaftarBarang() {
  $('#dl-tkode').innerHTML = TRX.src.filter(x => x.kode).map(x => `<option value="${esc(x.kode)}">${esc(x.material)}</option>`).join('');
  $('#dl-tnama').innerHTML = TRX.src.map(x => `<option value="${esc(x.material)}">${esc((x.type === 'Jasa' ? 'Jasa · ' : '') + (x.kode ? x.kode + ' · ' : '') + 'sisa ' + angka(x.sisa) + ' ' + x.unit)}</option>`).join('');
}
function cocokkanBaris(b, dari, tr) {
  const v = String(b[dari === 'kode' ? 'kode' : 'material'] || '').toLowerCase(); const s = TRX.src.find(x => (dari === 'kode' ? x.kode : x.material).toLowerCase() === v); b._src = s || null; if (!s) return;
  if (dari === 'kode') b.material = s.material; else b.kode = s.kode;
  b.type = s.type; b.accountCode = s.accountCode; b.zahirAccountId = s.zahirAccountId;
  if (!b.unit) b.unit = s.unit; if (!N(b.unitPrice)) b.unitPrice = s.harga; b.zahirProductId = s.zid;
  if (!b.taxCode && s.taxCode) { b.taxCode = s.taxCode; b.taxRate = s.taxRate; b.zahirTaxId = s.zahirTaxId; if (tr) { const ps = tr.querySelector('[data-f=taxCode]'); if (ps) ps.value = s.taxCode; } }   // pajak ikut dari baris RAB
  if (tr) for (const k of ['kode', 'material', 'unit', 'unitPrice']) { const el = tr.querySelector(`[data-f=${k}]`); if (el && el !== document.activeElement) el.value = b[k] ?? ''; }
}
function gambarBaris() {
  const PO = TRX.mode === 'po' || TRX.mode === 'poUbah';
  const kunci = !(PO ? boleh('po', TRX.mode === 'poUbah' ? 'ubah' : 'tambah') : boleh('procurement', TRX.mode === 'baru' ? 'tambah' : 'ubah'));
  const harga = kunci;
  for (const b of TRX.baris) { if (b.itemCode && !b.kode) b.kode = b.itemCode; if (b.material && !b._src) b._src = TRX.src.find(x => x.material === b.material) || null; }
  $('#tBody').innerHTML = TRX.baris.map((b, i) => `<tr data-i="${i}"><td class="no">${i + 1}</td><td class="jenis">${b.type === 'Jasa' ? '<span class="pill info">Jasa</span>' : b.material ? '<span class="pill">Barang</span>' : ''}</td>
    <td><input data-f="kode" list="dl-tkode" value="${esc(b.kode || '')}" placeholder="Kode"${kunci ? ' disabled' : ''}></td>
    <td><input data-f="material" list="dl-tnama" value="${esc(b.material || '')}" placeholder="${TRX.rabDoc ? 'Cari dari ' + esc(TRX.rabDoc) : 'Cari barang dari RAB proyek'}"${kunci ? ' disabled' : ''} class="w"></td>
    <td class="num"><input data-f="requestQty" type="number" step="any" min="0" value="${esc(b.requestQty ?? '')}"${kunci ? ' disabled' : ''}></td>
    <td><input data-f="unit" value="${esc(b.unit || '')}" class="s"${kunci ? ' disabled' : ''}></td>
    <td class="num"><input data-f="unitPrice" type="number" step="any" min="0" value="${esc(b.unitPrice ?? '')}"${harga ? ' disabled' : ''}></td>
    <td class="num"><input data-f="discount" type="number" step="any" min="0" max="100" value="${esc(b.discount || '')}" class="s"${harga ? ' disabled' : ''}></td>
    <td>${selPajak(b, harga)}</td>
    <td class="num jml">${jmlHtml(nilaiB(b), b)}</td><td class="sisa bcol">${sisaTeks(b)}</td>
    <td class="x">${kunci ? '' : `<button type="button" class="icon-btn" data-del="${i}" aria-label="Hapus baris"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`}</td></tr>`).join('');
  for (const tr of $('#tBody').querySelectorAll('tr[data-i]')) warnaLebih(tr, TRX.baris[+tr.dataset.i]);
  hitungTotal();
}
// status budget per baris: Aman (hijau) / Peringatan Harga > RAB (kuning) / Melebihi Qty/Nilai (merah)
function sisaTeks(b) {
  b._hargaLebih = false; b._lebihTeks = '';
  if (!b._src) return b.material ? '<div class="bstat bad"><span class="pill bad">Tidak ada di RAB</span><span class="bl">Tambahkan barang ini di RAB proyek dulu</span></div>' : '';
  const kk = (b._src.type === 'Jasa' ? 'Jasa|' : 'Barang|') + b._src.material;
  /* sisa RAB + qty milik dokumen ini sendiri, dikurangi baris lain di dokumen ini untuk barang yang sama */
  const sisa = b._src.sisa + (TRX.milik[kk] || 0) - TRX.baris.filter(x => x !== b && x._src === b._src).reduce((t, x) => t + N(x.requestQty), 0);
  const asliQ = TRX.mode === 'ulang' ? 0 : (TRX.milik[kk] || 0), asliV = TRX.mode === 'ulang' ? 0 : (TRX.milik['v|' + kk] || 0);
  const lebih = N(b.requestQty) > sisa + 1e-9 && N(b.requestQty) > asliQ; const sn = Math.max(0, sisa) * N(b._src.harga), lebihN = !lebih && nilaiB(b) > sn + 0.5 && nilaiB(b) > asliV + 0.5;
  const hargaRab = N(b._src.harga), hargaLebih = hargaRab > 0 && N(b.unitPrice) > hargaRab + 0.5;
  const u = esc(b._src.unit || ''), dok = TRX.jenisBud === 'po' ? 'PO' : 'PR', isi = N(b.requestQty) > 0;
  const sesQ = sisa - N(b.requestQty), sesV = sn - nilaiB(b);
  b._lebih = lebih ? 'q' : lebihN ? 'v' : '';
  b._hargaLebih = hargaLebih;
  const lbQ = N(b.requestQty) - Math.max(0, sisa), lbV = nilaiB(b) - sn;
  if (hargaLebih) b._lebihTeks = `${b.material}: harga satuan ${rp(N(b.unitPrice))} di atas harga RAB ${rp(hargaRab)}`;
  else if (lebihN) b._lebihTeks = `${b.material}: nilai melebihi sisa RAB (${rp(lbV)})`;
  else if (lebih) b._lebihTeks = `${b.material}: qty melebihi sisa RAB (${angka(lbQ)} ${b._src.unit || ''})`;
  const infoHarga = hargaLebih ? `<span class="bl lb" title="Harga melebihi harga satuan RAB">RAB: <b>${esc(rp(hargaRab))}</b> (+${rpPendek(N(b.unitPrice) - hargaRab)})</span>` : '';
  const infoLebih = lebih ? `<span class="bl lb" title="Kelebihan dari sisa budget RAB">Lebih: <b>${angka(lbQ)} ${u}</b> <i>· ${rpPendek(Math.max(0, lbV))}</i></span>` : lebihN ? `<span class="bl lb" title="Kelebihan nilai dari sisa nilai budget RAB">Lebih nilai: <b>${rpPendek(lbV)}</b></span>` : '';
  const pillH = lebih ? `<span class="pill bad" title="Kuantitas melebihi sisa budget RAB">Melebihi qty</span>` : lebihN ? `<span class="pill bad" title="Nilai baris melebihi sisa nilai budget (harga RAB ${esc(rp(hargaRab))})">Melebihi nilai</span>` : hargaLebih ? `<span class="pill warn" title="Harga input melebihi harga RAB (warning)">Harga &gt; RAB</span>` : !isi ? '<span class="pill abu">Isi kuantitas</span>' : sesQ < -1e-9 || sesV < -0.5 ? '<span class="pill warn" title="Tidak melebihi qty/nilai yang sudah diajukan sebelumnya, tetapi sisa RAB sudah terpakai dokumen lain">Sesuai pengajuan</span>' : '<span class="pill ok">Aman</span>';
  return `<div class="bstat ${lebih || lebihN ? 'bad' : hargaLebih ? 'warn' : !isi ? '' : sesQ < -1e-9 || sesV < -0.5 ? 'warn' : 'ok'}">${pillH}<span class="bl" title="Sisa budget RAB: ${angka(Math.max(0, sisa))} ${u} · ${esc(rp(sn))}">Sisa: <b>${angka(Math.max(0, sisa))} ${u}</b> <i>· ${rpPendek(sn)}</i></span>${infoHarga || infoLebih}${isi && !infoLebih && !infoHarga ? `<span class="bl" title="Sisa budget setelah ${dok} ini: ${angka(sesQ)} ${u} · ${esc(rp(sesV))}">Setelah ${dok}: <b class="${sesQ < -1e-9 || sesV < -0.5 ? 'neg' : ''}">${angka(sesQ)} ${u}</b> <i>· ${rpPendek(sesV)}</i></span>` : ''}</div>`;
}
function hitungBaris(tr, b) { tr.querySelector('.jml').innerHTML = jmlHtml(nilaiB(b), b); const j = tr.querySelector('.jenis'); if (j) j.innerHTML = b.type === 'Jasa' ? '<span class="pill info">Jasa</span>' : b.material ? '<span class="pill">Barang</span>' : ''; const s = tr.querySelector('.sisa'); if (s) s.innerHTML = sisaTeks(b); warnaLebih(tr, b); }
function warnaLebih(tr, b) { tr.classList.toggle('lebih', !!b._lebih); tr.classList.toggle('warn-row', !b._lebih && !!b._hargaLebih); tr.querySelector('[data-f=requestQty]')?.classList.toggle('lebih', b._lebih === 'q'); tr.querySelector('[data-f=unitPrice]')?.classList.toggle('warn-in', !!b._hargaLebih); tr.querySelector('.jml')?.classList.toggle('lebih', b._lebih === 'v'); }
function updateOverBox() {
  const wrap = $('#tOverWrap'); if (!wrap) return;
  const msgs = TRX.baris.filter(b => b._lebihTeks).map(b => b._lebihTeks);
  const existing = String($('#tOverAlasan')?.value || '').trim();
  wrap.hidden = !msgs.length && !existing;
  if ($('#tOverList')) $('#tOverList').innerHTML = msgs.length ? msgs.map(m => `<div>• ${esc(m)}</div>`).join('') : '';
}
function hitungTotal() { let sub = 0, disk = 0, pj = 0; for (const b of TRX.baris) { const k = N(b.requestQty) * N(b.unitPrice); sub += k; disk += k - nilaiB(b); pj += pajakNilai(nilaiB(b), b); } $('#sSub').textContent = rp(sub); $('#sDisk').textContent = disk ? '− ' + rp(disk) : rp(0); $('#sTot').textContent = rp(sub - disk);
  if ($('#sPj')) { $('#sPj').textContent = rp(pj); $('#sTotPj').textContent = rp(sub - disk + pj); } TRX.nilai = sub - disk; gambarBudget($('#tBud'), TRX.bud, TRX.jenisBud, TRX.nilai); updateOverBox(); }
// ---- informasi nilai budget proyek (estimasi biaya) di form RAB / PR / PO ----
async function muatBudget(projectCode, q = {}) { if (!projectCode) return null; try { return await api(`/api/budget/${encodeURIComponent(projectCode)}?${new URLSearchParams(q)}`); } catch { return null; } }
async function muatBudgetTrx(projectCode) { TRX.bud = await muatBudget(projectCode, TRX.row ? { kecualiPR: TRX.row.id } : {}); gambarBudget($('#tBud'), TRX.bud, TRX.jenisBud, N(TRX.nilai)); }
function gambarBudget(el, info, jenis, nilai) {
  if (!el) return; if (!info) { el.hidden = true; return; } el.hidden = false;
  const label = { rab: 'RAB ini', pr: 'PR ini', po: 'PO ini', dasbor: 'dokumen' }[jenis], dsb = jenis === 'dasbor';
  if (!(info.budget > 0)) { el.className = 'bud'; el.innerHTML = `<div class="bud-h"><b>Nilai budget proyek ${esc(info.projectCode)}</b></div><p class="bud-m">Estimasi biaya proyek belum diisi, jadi nilai ${label} tidak dibatasi. Isi "Estimasi biaya / budget" di data proyek untuk mengaktifkan kunci nilai.</p>`; return; }
  const set = S.boot.pengaturan, dasar = jenis === 'rab' ? info.rab : info.komitmen, total = dasar + nilai, b = info.budget, pct = total / b * 100, lebih = total - b, skala = Math.max(b, total);
  const lv = lebih > 0.5 ? 'bad' : pct >= N(set.criticalAt || 90) ? 'warn' : pct >= N(set.warningAt || 80) ? 'warn' : 'ok';
  const akibat = dsb ? 'PR baru akan ' + (set.strictBudget ? 'diblokir.' : 'masuk approval overbudget.') : jenis === 'rab' ? 'RAB tidak bisa disimpan sampai totalnya diturunkan atau estimasi biaya proyek dinaikkan.' : jenis === 'pr' ? (set.strictBudget ? 'PR akan diblokir karena kontrol budget ketat aktif.' : 'PR akan masuk approval overbudget.') : (set.strictBudget ? 'PO akan diblokir karena kontrol budget ketat aktif.' : 'Anda akan diminta konfirmasi saat menyimpan PO.');
  el.className = 'bud ' + lv + (dsb ? ' dsb' : '');
  el.innerHTML = `<div class="bud-h"><b>Nilai budget proyek ${esc(info.projectCode)}</b><span>${Math.round(pct)}% dari estimasi biaya</span></div>
    <div class="bud-bar"><i style="width:${dasar / skala * 100}%"></i><i class="ini" style="width:${Math.max(0, nilai) / skala * 100}%"></i>${total > b ? `<s style="left:${b / skala * 100}%"></s>` : ''}</div>
    <div class="bud-k"><div><span>Estimasi biaya</span><b>${rp(b)}</b></div><div><span>${jenis === 'rab' ? 'RAB lain di proyek' : dsb ? 'PR + PO' : 'PR + PO lain'}</span><b>${rp(dasar)}</b></div>${dsb ? '' : `<div><span>${label}</span><b>${rp(nilai)}</b></div>`}<div><span>${lebih > 0.5 ? 'Melebihi' : 'Sisa'}</span><b>${rp(Math.abs(b - total))}</b></div></div>
    ${lebih > 0.5 ? `<p class="bud-m">Melebihi estimasi biaya sebesar <b>${rp(lebih)}</b>. ${akibat}</p>` : lv === 'warn' ? `<p class="bud-m">Sudah ${Math.round(pct)}% dari estimasi biaya proyek.</p>` : ''}
    ${jenis === 'rab' && info.pendapatan > 0 && total > info.pendapatan ? `<p class="bud-m">Total RAB juga melebihi budget pendapatan / nilai kontrak ${rp(info.pendapatan)}.</p>` : ''}`;
}
const barisIsi = () => TRX.baris.filter(b => String(b.material || '').trim()).map(b => ({ type: b.type || 'Barang', accountCode: b.type === 'Jasa' ? (b.accountCode || b.kode || '') : '', zahirAccountId: b.zahirAccountId || '', itemCode: b.type === 'Jasa' ? '' : (b.kode || ''), material: b.material, requestQty: b.requestQty, unit: b.unit, unitPrice: b.unitPrice || 0, discount: b.discount || 0, zahirProductId: b.zahirProductId || '', taxCode: b.taxCode || '', taxRate: N(b.taxRate), zahirTaxId: b.zahirTaxId || '' }));
const zidDari = (list, v) => (list || []).find(o => o.v === v)?.zid || '';
async function simpanPR(btn) {
  const row = TRX.row; $('#tErr').textContent = '';
  const overReason = String($('#tOverAlasan')?.value || '').trim();
  const adaLebihHarga = TRX.baris.some(b => b._hargaLebih || b._lebih === 'v');
  if (adaLebihHarga && !overReason) { $('#tOverWrap').hidden = false; $('#tOverAlasan')?.focus(); return void ($('#tErr').textContent = 'Isi alasan mengapa harga/nilai material melebihi RAB.'); }
  const body = { docNo: $('#tNo').value.trim(), nomorSaran: TRX.saran || '', rabDoc: $('#tRab')?.value || '', projectCode: $('#tProj').value, vendor: $('#tVen').value.trim(), warehouse: $('#tGud').value.trim(), requestDate: $('#tTgl').value, neededDate: $('#tButuh')?.value || '', notes: $('#tKet').value, overReason,
    requester: $('#tMinta').value.trim(), zahirRequesterId: zidDari(SRC.kar, $('#tMinta').value.trim()),
    zahirVendorId: zidDari(SRC.ven, $('#tVen').value.trim()), zahirWarehouseId: zidDari(SRC.gud, $('#tGud').value.trim()), items: barisIsi() };
  if (!body.projectCode) return void ($('#tErr').textContent = 'Pilih proyek.');
  if (!body.vendor) return void ($('#tErr').textContent = 'Pemasok wajib diisi.');
  if (!body.items.length) return void ($('#tErr').textContent = 'Isi minimal satu baris barang.');
  busy(btn, true, 'Menyimpan…');
  try { const r = await api(`/api/m/procurement${row ? '/' + row.id : ''}`, { method: row ? 'PUT' : 'POST', body }); toast(r.pesan || 'Tersimpan.', r.warning?.length ? 'warn' : 'sukses'); await muatBoot(); delete S.rows.rab; delete S.rows.procurement; location.hash = '#/procurement'; }
  catch (x) { $('#tErr').textContent = x.message; } finally { busy(btn, false); }
}
async function simpanPO(btn, keZahir, ubah = false) {
  const row = TRX.row; $('#tErr').textContent = '';
  const overReason = String($('#tOverAlasan')?.value || '').trim();
  const adaLebihHarga = TRX.baris.some(b => b._hargaLebih || b._lebih);
  if (adaLebihHarga && !overReason) { $('#tOverWrap').hidden = false; $('#tOverAlasan')?.focus(); return void ($('#tErr').textContent = 'Isi alasan mengapa harga/nilai material melebihi RAB.'); }
  let alasan = '';
  if (ubah) { alasan = await mintaAlasan(`Simpan perubahan ${row.poNumber}`, keZahir && row.zahirPoId ? 'Alasan ini dikirim ke Zahir bersama perubahan PO (wajib di Zahir) dan dicatat di riwayat aktivitas.' : 'Alasan ini dicatat di riwayat aktivitas.', keZahir && row.zahirPoId ? 'Simpan & perbarui di Zahir' : 'Simpan perubahan'); if (!alasan) return; }
  const po = { poNumber: $('#tNo').value.trim(), nomorSaran: ubah ? '' : (TRX.saran || ''), poDate: $('#tTgl').value, vendor: $('#tVen').value.trim(), warehouse: $('#tGud').value.trim(), notes: $('#tKet').value, overReason, ...(overReason ? { lewatiBudget: true } : {}),
    requester: $('#tMinta').value.trim(), zahirRequesterId: zidDari(SRC.kar, $('#tMinta').value.trim()),
    zahirVendorId: zidDari(SRC.ven, $('#tVen').value.trim()), zahirWarehouseId: zidDari(SRC.gud, $('#tGud').value.trim()), items: barisIsi() };
  if (!po.items.length) return void ($('#tErr').textContent = 'Isi minimal satu baris barang.');
  if (!po.vendor) return void ($('#tErr').textContent = 'Pemasok wajib diisi.');
  busy(btn, true, keZahir ? 'Mengirim ke Zahir…' : 'Menyimpan…');
  const kirimPO = () => denganZahir(() => api(`/api/m/procurement/${row.id}/po`, { method: ubah ? 'PUT' : 'POST', body: { zahir: keZahir, po, alasan } }));
  try { let r;
    try { r = await kirimPO(); }
    catch (x) { if (!x.j?.lebihBudget) throw x; busy(btn, false);
      if (!(await ask('PO ini melebihi budget:\n• ' + x.j.lebihBudget.join('\n• ') + '\n\nTetap simpan? Persetujuan Anda dicatat di riwayat aktivitas.', 'Tetap simpan PO'))) return;
      busy(btn, true, keZahir ? 'Mengirim ke Zahir…' : 'Menyimpan…'); po.lewatiBudget = true; r = await kirimPO(); } toast(r.pesan || (r.zahir ? `PO ${r.poNumber} terkirim ke Zahir.` : `PO ${r.poNumber} disimpan.`)); await muatBoot(); delete S.rows.rab; delete S.rows.procurement; location.hash = '#/po'; }
  catch (x) { $('#tErr').textContent = x.message; } finally { busy(btn, false); }
}

/* ---------- pilih kontak Zahir (dialog lookup seperti di Zahir) ---------- */
const JENIS_KONTAK = { pelanggan: 'Pelanggan', karyawan: 'Karyawan', vendor: 'Pemasok', semua: 'Semua' };
async function pilihKontak(awal = 'semua', judul = 'Pilih kontak') {
  // pelanggan / karyawan / pemasok: daftar dikunci ke tipe itu (penanda is_customer / is_employee / is_supplier di kontak Zahir)
  const kunci = awal !== 'semua';
  let k = await master('kontak', true); let jenis = awal, q = '', aktif = 0, rows = [];
  const warna = t => { let h = 0; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const inisial = t => String(t || '?').replace(/^(PT|CV|UD|TB)\.?\s+/i, '').trim().split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
  const tandai = (t, q) => { const e = esc(t); if (!q) return e; const i = String(t).toLowerCase().indexOf(q); return i < 0 ? e : esc(String(t).slice(0, i)) + '<mark>' + esc(String(t).slice(i, i + q.length)) + '</mark>' + esc(String(t).slice(i + q.length)); };
  return new Promise(ok => {
    let dipilih = null;
    const ada = f => k.some(x => x.data[f] === true);
    const adaPenanda = () => k.some(x => ['pelanggan', 'vendor', 'karyawan'].some(f => typeof x.data[f] === 'boolean'));
    const cocokJenis = (x, j) => j === 'semua' || (adaPenanda() ? x.data[j] === true : true);
    const isi = () => {
      rows = k.filter(x => cocokJenis(x, jenis) && (!q || (x.kode + ' ' + x.nama).toLowerCase().includes(q))).slice(0, 300); if (aktif >= rows.length) aktif = 0;
      $('#kList').innerHTML = rows.length ? rows.map((x, i) => `<button type="button" class="kc${i === aktif ? ' on' : ''}" data-zid="${esc(x.zid)}" data-i="${i}" role="option" aria-selected="${i === aktif}">
          <span class="av" style="--h:${warna(x.nama)}">${esc(inisial(x.nama))}</span>
          <span class="kt"><b>${tandai(x.nama, q)}</b><small>${tandai(x.kode, q)}</small></span>
          <span class="kg">${['pelanggan', 'vendor', 'karyawan'].filter(f => x.data[f] === true).map(f => `<i class="t-${f}">${JENIS_KONTAK[f]}</i>`).join('')}</span>
          <svg class="ck" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>`).join('')
        : `<div class="kempty"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg><b>${!k.length ? 'Daftar kontak belum diambil' : q ? 'Tidak ada kontak yang cocok' : `Belum ada kontak bertipe ${JENIS_KONTAK[jenis]}`}</b><span>${!k.length ? 'Klik "Ambil dari Zahir" untuk memuat kontak.' : q ? 'Coba kata lain.' : `Centang tipe ${JENIS_KONTAK[jenis]} pada kontak di Zahir, lalu klik "Ambil dari Zahir".`}</span></div>`;
      if ($('#kJml')) $('#kJml').textContent = `· ${k.filter(x => cocokJenis(x, jenis)).length} kontak`;
      for (const b of document.querySelectorAll('#kSeg button')) { b.classList.toggle('on', b.dataset.j === jenis); b.querySelector('em').textContent = k.filter(x => cocokJenis(x, b.dataset.j)).length; }
      $('#kInfo').textContent = rows.length ? `${rows.length}${rows.length === 300 ? '+' : ''} kontak` : '';
    };
    const sorot = i => { aktif = Math.max(0, Math.min(rows.length - 1, i)); for (const el of document.querySelectorAll('#kList .kc')) { const on = +el.dataset.i === aktif; el.classList.toggle('on', on); el.setAttribute('aria-selected', on); if (on) el.scrollIntoView({ block: 'nearest' }); } };
    bukaDlg(judul, `<div class="kpick">
      <div class="ksearch"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg><input type="search" autocomplete="off" id="kQ" placeholder="Cari nama atau kode kontak…" aria-label="Cari kontak"><button type="button" class="ksync" id="kSync" title="Ambil ulang kontak dari Zahir">${ik('sinkron')}<span>Ambil dari Zahir</span></button></div>
      ${kunci ? `<div class="kjenis">Hanya kontak bertipe <i class="t-${awal}">${JENIS_KONTAK[awal]}</i> <span id="kJml"></span></div>` : `<div class="kseg" id="kSeg" role="tablist">${Object.entries(JENIS_KONTAK).map(([j, l]) => `<button type="button" data-j="${j}" role="tab">${l}<em>0</em></button>`).join('')}</div>`}
      <div class="klist" id="kList" role="listbox"></div>
      <div class="kfoot"><span id="kInfo"></span><span><kbd>↑</kbd><kbd>↓</kbd> pilih · <kbd>Enter</kbd> pakai · <kbd>Esc</kbd> tutup</span></div><p class="err" id="kErr"></p></div>`, '');
    $('#dlg').classList.add('dlg-k');
    dlg.addEventListener('close', () => { $('#dlg').classList.remove('dlg-k'); ok(dipilih); }, { once: true });
    const pakai = zid => { dipilih = k.find(x => x.zid === zid) || null; if (dipilih) tutupDlg(); };
    const body = $('#dlgBody');
    body.oninput = e => { if (e.target.id === 'kQ') { q = e.target.value.trim().toLowerCase(); aktif = 0; isi(); } };
    body.onkeydown = e => { if (e.key === 'ArrowDown') { e.preventDefault(); sorot(aktif + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); sorot(aktif - 1); } else if (e.key === 'Enter' && rows[aktif]) { e.preventDefault(); pakai(rows[aktif].zid); } };
    body.onclick = async e => {
      const sb = e.target.closest('#kSeg button'); if (sb) { jenis = sb.dataset.j; aktif = 0; isi(); $('#kQ').focus(); return; }
      const kc = e.target.closest('.kc'); if (kc) return pakai(kc.dataset.zid);
      if (e.target.closest('#kSync')) { const b = $('#kSync'); b.classList.add('spin'); b.disabled = true; try { const r = await denganZahir(() => api('/api/zahir/sinkron', { body: { jenis: ['kontak'] } })); if (r.galat?.kontak) throw new Error(r.galat.kontak); k = await master('kontak', true); isi(); toast(`${k.length} kontak diambil dari Zahir.`); } catch (x) { $('#kErr').textContent = x.message; } b.classList.remove('spin'); b.disabled = false; }
    };
    body.onmousemove = e => { const kc = e.target.closest('.kc'); if (kc && +kc.dataset.i !== aktif) sorot(+kc.dataset.i); };
    isi(); setTimeout(() => $('#kQ')?.focus(), 50);
  });
}
const tombolPilih = (target, jenis, label) => `<button type="button" class="icon-btn pick-btn" data-pilih="${target}" data-jenis="${jenis}" title="${esc(label)}" aria-label="${esc(label)}"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg></button>`;

// dialog alasan (muncul setelah tombol simpan diklik). Hasil: teks alasan, atau '' bila dibatalkan.
function mintaAlasan(judul, info, tombol = 'Simpan') {
  return new Promise(ok => {
    let hasil = '';
    bukaDlg(judul, `<label class="f"><span>Alasan perubahan <i>*</i></span><textarea id="maAlasan" rows="3" maxlength="500" placeholder="mis. Harga hasil negosiasi ulang dengan pemasok"></textarea><small>${esc(info)}</small></label><p class="err" id="maErr"></p>`,
      `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="maOk">${esc(tombol)}</button>`);
    dlg.addEventListener('close', () => ok(hasil), { once: true });
    setTimeout(() => $('#maAlasan')?.focus(), 50);
    const kirim = () => { const v = $('#maAlasan').value.trim(); if (!v) { $('#maErr').textContent = 'Alasan perubahan wajib diisi.'; $('#maAlasan').focus(); return; } hasil = v; tutupDlg(); };
    $('#maOk').onclick = kirim;
    $('#maAlasan').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); kirim(); } };
    $('#maAlasan').oninput = () => { $('#maErr').textContent = ''; };
  });
}
function hapusPOdlg(row) {
  const keZ = !!row.zahirPoId;
  return new Promise(ok => {
    let hasil = false;
    bukaDlg(`Hapus PO ${row.poNumber}`, `<p style="margin-top:0">Committed qty di RAB dikembalikan dan biaya komitmen dihapus. <b>${esc(row.kode)}</b> kembali berstatus Approved sehingga PO bisa diterbitkan ulang.</p>
      <label class="f"><span>Alasan penghapusan <i>*</i></span><textarea id="hpAlasan" rows="3" placeholder="mis. Pemasok tidak sanggup kirim, ganti pemasok" maxlength="500"></textarea>${keZ ? '<small>Alasan ini juga dikirim ke Zahir (wajib di Zahir).</small>' : ''}</label>
      ${keZ ? `<label class="chk" style="margin-top:12px"><input type="checkbox" id="hpZahir" checked><span>Hapus juga PO <b>${esc(row.zahirPoNumber || row.poNumber)}</b> di Zahir</span></label><p class="muted small" style="margin:6px 0 0 28px">Kosongkan centang bila PO sudah Anda hapus langsung di Zahir.</p>` : ''}
      <p class="err" id="hpErr"></p>`,
      `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary merah" type="button" id="hpOk">${keZ ? 'Hapus PO' : 'Hapus PO'}</button>`);
    dlg.addEventListener('close', () => ok(hasil), { once: true });
    setTimeout(() => $('#hpAlasan')?.focus(), 50);
    $('#hpOk').onclick = async () => {
      const b = $('#hpOk'), alasan = $('#hpAlasan').value.trim(), keZahir = keZ && $('#hpZahir').checked; $('#hpErr').textContent = '';
      if (!alasan) { $('#hpErr').textContent = 'Alasan penghapusan wajib diisi.'; $('#hpAlasan').focus(); return; }
      busy(b, true, keZahir ? 'Menghapus di Zahir…' : 'Menghapus…');
      try { const r = await denganZahir(() => api(`/api/m/procurement/${row.id}/po`, { method: 'DELETE', body: { alasan, keZahir } })); hasil = true; tutupDlg(); toast(r.pesan); await muatBoot(); delete S.rows.rab; delete S.rows.procurement; }
      catch (x) { $('#hpErr').textContent = x.message + (keZahir ? ' — Bila PO sudah dihapus di Zahir, kosongkan centang "Hapus juga di Zahir".' : ''); busy(b, false); }
    };
  });
}

/* ---------- form proyek (seperti form proyek Zahir) ---------- */
// ---------- tender: form seperti proyek; tender dipilih saat membuat proyek ----------
async function pgTender(id) {
  const baru = id === 'baru'; const rows = await muat('tender', true); await muat('project');
  const t = baru ? { status: 'Draft', projectType: 'General Contractor' } : rows.find(x => x.id === id); if (!t) throw new Error('Tender tidak ditemukan.');
  const [pel, kar] = await Promise.all([sumber('@pelanggan'), sumber('@karyawan')]); SRC.pel = pel; SRC.kar = kar;
  const inp = (id, v, extra = '') => `<input id="${id}" value="${esc(v ?? '')}" ${extra}>`;
  const dl = (id, list) => `<datalist id="${id}">${list.map(o => `<option value="${esc(o.v)}">${esc(o.l)}</option>`).join('')}</datalist>`;
  const pj = t.projectCode ? (S.rows.project || []).find(p => p.projectCode === t.projectCode) : null;
  $('#pageTitle').textContent = 'Tender';
  $('#page').innerHTML = `
  <nav class="crumb"><a href="#/tender">Tender & Bidding</a><span>/</span><b>${baru ? 'Tender baru' : esc(t.kode)}</b></nav>
  <div class="trx">
    <div class="trx-top"><div><h2>${baru ? 'Tender baru' : esc(t.projectName)}</h2><div class="trx-sub">${baru ? '<span class="muted">Setelah berstatus Won, tender bisa dijadikan proyek dan datanya terisi otomatis</span>' : pill(t.status) + (t.projectCode ? ` <span class="muted">sudah jadi proyek</span> <a href="#/project/${esc(pj?.id || '')}">${esc(t.projectCode)}</a>` : '')}</div></div>
      <div class="trx-no"><label><span>Nomor tender</span>${inp('tdNo', baru ? '' : t.kode, (baru ? 'placeholder="Otomatis (TND-0001)"' : 'disabled') + ' maxlength="40"')}</label>
        <label><span>Status <i>*</i></span><select id="tdSt"${t.projectCode ? ' disabled title="Tender sudah menjadi proyek; status terkunci Won"' : ''}>${window.CMS.STATUS_TENDER.map(x => `<option${x === (t.projectCode ? 'Won' : t.status) ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label></div></div>
    <h3 class="sec-h">Umum</h3>
    <div class="trx-fields">
      <label class="f" style="grid-column:span 2"><span>Nama proyek <i>*</i></span>${inp('tdNama', t.projectName, 'maxlength="200"')}</label>
      <div class="f"><span>Pelanggan <i>*</i></span><div class="pick">${inp('tdPel', t.customer, 'list="dl-tpel" autocomplete="off" placeholder="Ketik atau pilih kontak"')}${tombolPilih('tdPel', 'pelanggan', 'Pilih pelanggan')}</div>${dl('dl-tpel', pel)}</div>
      <div class="f"><span>Manajer proyek</span><div class="pick">${inp('tdMgr', t.manager, 'list="dl-tkar2" autocomplete="off" placeholder="Ketik atau pilih karyawan"')}${tombolPilih('tdMgr', 'karyawan', 'Pilih manajer proyek')}</div>${dl('dl-tkar2', kar)}</div>
      <div class="f"><span>Contact person</span><div class="pick">${inp('tdCp', t.contactPerson, 'placeholder="Nama atau pilih kontak"')}${tombolPilih('tdCp', 'semua', 'Pilih contact person')}</div></div>
      <label class="f"><span>Jenis kontraktor <i>*</i></span><select id="tdJenis">${window.CMS.JENIS_KONTRAKTOR.map(x => `<option${x === t.projectType ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label class="f"><span>Lokasi</span>${inp('tdLok', t.location)}</label>
      <label class="f"><span>Batas pengajuan <i>*</i></span>${inp('tdDl', t.deadline, 'type="date"')}</label>
      <label class="f"><span>Rencana mulai</span>${inp('tdMulai', t.startDate, 'type="date"')}</label>
      <label class="f"><span>Rencana selesai</span>${inp('tdSelesai', t.endDate, 'type="date"')}</label>
    </div>
    <h3 class="sec-h">Nilai</h3>
    <div class="trx-fields">
      <label class="f"><span>Anggaran pendapatan (Rp) <i>*</i></span>${inp('tdRev', t.estimatedValue || '', 'type="number" step="any" min="0"')}</label>
      <label class="f"><span>Estimasi biaya (Rp)</span>${inp('tdCost', t.estimatedCost || '', 'type="number" step="any" min="0"')}</label>
      <div class="f"><span>Estimasi margin</span><div class="ro" id="tdMargin">—</div></div>
      <label class="f" style="grid-column:1/-1"><span>Catatan</span><textarea id="tdKet" rows="3">${esc(t.notes || '')}</textarea></label>
    </div>
    <p class="err" id="tdErr"></p>
  </div>
  <div class="trx-act"><a class="btn ghost" href="#/tender">Batal</a><span class="sp"></span>
    ${!baru && !t.projectCode && t.status === 'Won' ? `<a class="btn" href="#/project/baru?tender=${encodeURIComponent(t.kode)}">Jadikan proyek</a>` : ''}
    <button class="btn primary" type="button" id="tdSimpan">${baru ? 'Simpan tender' : 'Simpan perubahan'}</button></div>`;
  const margin = () => { const r = N($('#tdRev').value), c = N($('#tdCost').value); $('#tdMargin').textContent = r && c ? `${rp(r - c)} (${angka(Math.round((r - c) / r * 1000) / 10)}%)` : '—'; $('#tdMargin').classList.toggle('neg', r && c && c > r); };
  margin(); const dipilih = {};
  $('#page').oninput = e => { if (e.target.id === 'tdRev' || e.target.id === 'tdCost') margin(); };
  $('#page').onclick = async e => {
    const b = e.target.closest('[data-pilih]'); if (!b) return;
    const x = await pilihKontak(b.dataset.jenis, b.title); if (!x) return;
    $('#' + b.dataset.pilih).value = x.nama; dipilih[b.dataset.pilih] = x.zid;
  };
  $('#tdSimpan').onclick = async () => {
    const btn = $('#tdSimpan'); $('#tdErr').textContent = ''; const v = id => $('#' + id).value.trim();
    const body = { tenderNo: baru ? v('tdNo') : t.kode, projectName: v('tdNama'), customer: v('tdPel'), manager: v('tdMgr'), contactPerson: v('tdCp'), projectType: $('#tdJenis').value, location: v('tdLok'),
      deadline: v('tdDl'), startDate: v('tdMulai'), endDate: v('tdSelesai'), estimatedValue: v('tdRev'), estimatedCost: v('tdCost'), status: $('#tdSt').value, notes: $('#tdKet').value,
      zahirCustomerId: zidDari(SRC.pel, v('tdPel')) || dipilih.tdPel || '', zahirManagerId: zidDari(SRC.kar, v('tdMgr')) || dipilih.tdMgr || '' };
    for (const [k, l] of [['projectName', 'Nama proyek'], ['customer', 'Pelanggan'], ['deadline', 'Batas pengajuan'], ['estimatedValue', 'Anggaran pendapatan']]) if (!body[k]) return void ($('#tdErr').textContent = `${l} wajib diisi.`);
    busy(btn, true, 'Menyimpan…');
    try { const r = await api(`/api/m/tender${baru ? '' : '/' + t.id}`, { method: baru ? 'POST' : 'PUT', body }); delete S.rows.tender; toast(r.pesan || 'Tender disimpan.'); location.hash = '#/tender'; }
    catch (x) { $('#tdErr').textContent = x.message; } finally { busy(btn, false); }
  };
}
async function pgProyek(id) {
  const baru = id === 'baru'; const rows = await muat('project', true); const p = baru ? { startDate: hariIni(), isActive: true, status: '', projectType: 'General Contractor' } : rows.find(x => x.id === id);
  const tenders = baru ? (await muat('tender', true)).filter(t => !t.projectCode && t.status === 'Won') : [];
  const tenderAwal = baru ? decodeURIComponent((location.hash.split('?')[1] || '').replace(/^.*tender=([^&]*).*$/, '$1') || '') : '';
  if (!p) throw new Error('Proyek tidak ditemukan.');
  const indukAwal = baru ? (new URLSearchParams(location.hash.split('?')[1] || '').get('induk') || '') : '';
  // induk yang boleh dipilih: proyek bertanda induk, bukan diri sendiri dan bukan turunannya (mencegah lingkaran)
  const turunan = new Set(); if (!baru) { const cari = k => rows.filter(x => x.parentCode === k).forEach(x => { if (!turunan.has(x.projectCode)) { turunan.add(x.projectCode); cari(x.projectCode); } }); cari(p.projectCode); }
  const anakP = baru ? [] : rows.filter(x => x.parentCode === p.projectCode);
  const pilihanInduk = rows.filter(x => x.isParent && x.projectCode !== p.projectCode && !turunan.has(x.projectCode));
  const [pel, kar, st] = await Promise.all([sumber('@pelanggan'), sumber('@karyawan'), sumber('@statusProyek')]); SRC.pel = pel; SRC.kar = kar; SRC.st = st;
  if (baru && !p.status) p.status = (st.find(o => /not started|belum/i.test(o.v)) || st.find(o => /progress|berjalan/i.test(o.v)) || st[0])?.v || 'Not Started';
  const z = S.boot.zahir; $('#pageTitle').textContent = 'Proyek';
  const inp = (id, v, extra = '') => `<input id="${id}" value="${esc(v ?? '')}" ${extra}>`;
  const dl = (id, list) => `<datalist id="${id}">${list.map(o => `<option value="${esc(o.v)}">${esc(o.l)}</option>`).join('')}</datalist>`;
  $('#page').innerHTML = `
  <nav class="crumb"><a href="#/project">Project Management</a><span>/</span><b>${baru ? 'Proyek baru' : esc(p.projectCode)}</b></nav>
  <div class="trx">
    <div class="trx-top"><div><h2>${baru ? 'Proyek baru' : esc(p.projectName)}</h2><div class="trx-sub">${baru ? '<span class="muted">Disimpan di CMS dan dibuat di Zahir</span>' : sel('project', 'zahir', p) + (p.zahirSync ? ` <span class="muted">sinkron ${waktu(p.zahirSync)}</span>` : '')}</div></div>
      <div class="trx-no"><label><span>Kode proyek</span>${inp('pjKode', baru ? '' : p.projectCode, (baru ? 'placeholder="Otomatis (PRJ-0001)"' : 'disabled') + ' maxlength="40"')}</label>
        <label class="cek" style="flex-direction:row;align-self:flex-end;height:40px"><input type="checkbox" id="pjAktif" class="switch"${p.isActive !== false ? ' checked' : ''}><span>Aktif</span></label></div></div>
    ${p.zahirError ? `<p class="hint bad">Gagal dikirim ke Zahir terakhir kali: ${esc(p.zahirError)}</p>` : ''}
    <h3 class="sec-h">Umum</h3>
    <div class="trx-fields">
      ${baru ? `<label class="f" style="grid-column:span 2"><span>Dari tender</span><select id="pjTender"><option value="">— tanpa tender —</option>${tenders.map(t => `<option value="${esc(t.kode)}"${t.kode === tenderAwal ? ' selected' : ''}>${esc(t.kode)} · ${esc(t.projectName)} · ${esc(t.customer || '')}</option>`).join('')}</select>${tenders.length ? '' : '<small>Belum ada tender berstatus Won yang belum dijadikan proyek.</small>'}</label>` : p.tenderNo ? `<div class="f" style="grid-column:span 2"><span>Dari tender</span><div class="ro"><a href="#/tender/${esc((S.rows.tender || []).find(t => t.kode === p.tenderNo)?.id || '')}">${esc(p.tenderNo)}</a></div></div>` : ''}
      <label class="f" style="grid-column:span 2"><span>Nama proyek <i>*</i></span>${inp('pjNama', p.projectName, 'maxlength="200"')}</label>
      <div class="f"><span>Pelanggan <i>*</i></span><div class="pick">${inp('pjPel', p.customer, 'list="dl-pel" autocomplete="off" placeholder="Ketik atau pilih kontak"')}${tombolPilih('pjPel', 'pelanggan', 'Pilih pelanggan')}</div>${dl('dl-pel', pel)}</div>
      <div class="f"><span>Manajer proyek</span><div class="pick">${inp('pjMgr', p.manager, 'list="dl-kar" autocomplete="off" placeholder="Ketik atau pilih karyawan"')}${tombolPilih('pjMgr', 'karyawan', 'Pilih manajer proyek')}</div>${dl('dl-kar', kar)}</div>
      <div class="f"><span>Contact person</span><div class="pick">${inp('pjCp', p.contactPerson, 'placeholder="Nama atau pilih kontak"')}${tombolPilih('pjCp', 'semua', 'Pilih contact person')}</div></div>
      <label class="f"><span>Status <i>*</i></span><select id="pjSt">${(st.some(o => o.v === p.status) || !p.status ? st : [{ v: p.status, l: '' }, ...st]).map(o => `<option value="${esc(o.v)}"${o.v === p.status ? ' selected' : ''}>${esc(o.v)}</option>`).join('')}</select>${st.some(o => o.zid) ? '' : '<small>Status Zahir belum disinkronkan (Integrasi Zahir).</small>'}</label>
      <label class="f"><span>Jenis kontraktor</span><select id="pjJenis">${window.CMS.JENIS_KONTRAKTOR.map(x => `<option${x === p.projectType ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label class="f"><span>Lokasi</span>${inp('pjLok', p.location)}</label>
      <label class="f"><span>Tanggal mulai <i>*</i></span>${inp('pjMulai', p.startDate, 'type="date"')}</label>
      <label class="f"><span>Tanggal selesai</span>${inp('pjSelesai', p.endDate, 'type="date"')}</label>
      <label class="f"><span>Estimasi selesai</span>${inp('pjEst', p.estFinishDate, 'type="date"')}</label>
    </div>
    <h3 class="sec-h">Struktur proyek</h3>
    <div class="trx-fields pj-struktur">
      <label class="f cek" style="flex-direction:row;align-items:center;margin-top:24px"><input type="checkbox" id="pjInduk" class="switch"${p.isParent ? ' checked' : ''}${anakP.length ? ' disabled' : ''}><span>Proyek induk<small class="muted" style="display:block">${anakP.length ? `Membawahi ${anakP.length} sub-proyek` : 'Bisa membawahi sub-proyek'}</small></span></label>
      <label class="f" style="grid-column:span 2"><span>Induk proyek</span><select id="pjParent"><option value="">— bukan sub-proyek —</option>${pilihanInduk.map(x => `<option value="${esc(x.projectCode)}"${x.projectCode === (p.parentCode || indukAwal) ? ' selected' : ''}>${esc(x.projectCode)} — ${esc(x.projectName)}</option>`).join('')}</select>
        <small>${pilihanInduk.length ? 'Hanya proyek yang ditandai "Proyek induk". Induk ikut dikirim ke Zahir sebagai parent.' : 'Belum ada proyek induk. Nyalakan "Proyek induk" di proyek yang akan membawahi.'}</small></label>
    </div>
    <h3 class="sec-h">Lainnya</h3>
    <div class="trx-fields">
      <label class="f"><span>Nomor order</span>${inp('pjOrder', p.orderNumber)}</label>
      <label class="f"><span>Budget pendapatan / nilai kontrak (Rp)</span>${inp('pjRev', p.contractValue || '', 'type="number" step="any" min="0"')}</label>
      <label class="f"><span>Estimasi biaya / budget (Rp)</span>${inp('pjCost', p.budget || '', 'type="number" step="any" min="0"')}</label>
      <label class="f cek" style="flex-direction:row;align-items:center;margin-top:24px"><input type="checkbox" id="pjJob" class="switch"${p.jobOrder ? ' checked' : ''}><span>Job order</span></label>
    </div>
    <p class="err" id="pjErr"></p>
  </div>
  <div class="trx-act"><a class="btn ghost" href="#/project">Batal</a><span class="sp"></span>
    <label class="chk"><input type="checkbox" id="pjKeZ"${z ? ' checked' : ' disabled'}><span>${z ? `Simpan juga ke Zahir (${esc(z.nama)})` : 'Zahir belum terhubung — hanya disimpan di CMS'}</span></label>
    <button class="btn primary" type="button" id="pjSimpan">Simpan proyek</button></div>`;
  const dipilih = {};
  // pilih tender → isi otomatis dari data tender (tetap bisa diubah)
  const isiDariTender = kode => { const t = tenders.find(x => x.kode === kode); if (!t) return;
    const set = (id, v) => { const el = $('#' + id); if (el && v != null && v !== '') el.value = v; };
    set('pjNama', t.projectName); set('pjPel', t.customer); set('pjMgr', t.manager); set('pjCp', t.contactPerson); set('pjLok', t.location); set('pjMulai', t.startDate); set('pjEst', t.endDate);
    set('pjRev', t.estimatedValue || ''); set('pjCost', t.estimatedCost || ''); if (t.projectType) { $('#pjJenis').value = t.projectType; $('#pjJenis').dispatchEvent(new Event('change')); }
    if (t.zahirCustomerId) { dipilih.pjPel = t.zahirCustomerId; if (!SRC.pel.some(o => o.zid === t.zahirCustomerId)) SRC.pel.push({ v: t.customer, zid: t.zahirCustomerId }); }
    if (t.zahirManagerId) { dipilih.pjMgr = t.zahirManagerId; if (!SRC.kar.some(o => o.zid === t.zahirManagerId)) SRC.kar.push({ v: t.manager, zid: t.zahirManagerId }); }
    toast(`Data diisi dari tender ${t.kode}. Periksa lalu simpan.`); };
  if (baru) { $('#pjTender').onchange = e => isiDariTender(e.target.value); if (tenderAwal) isiDariTender(tenderAwal); }
  $('#page').onclick = async e => {
    const b = e.target.closest('[data-pilih]'); if (!b) return;
    const x = await pilihKontak(b.dataset.jenis, b.title); if (!x) return;
    $('#' + b.dataset.pilih).value = x.nama; dipilih[b.dataset.pilih] = x.zid;
    if (b.dataset.pilih === 'pjPel' && !SRC.pel.some(o => o.zid === x.zid)) SRC.pel.push({ v: x.nama, zid: x.zid });
    if (b.dataset.pilih === 'pjMgr' && !SRC.kar.some(o => o.zid === x.zid)) SRC.kar.push({ v: x.nama, zid: x.zid });
  };
  $('#pjSimpan').onclick = async () => {
    const btn = $('#pjSimpan'); $('#pjErr').textContent = ''; const v = id => $('#' + id).value.trim();
    const body = { projectCode: baru ? v('pjKode') : p.projectCode, projectName: v('pjNama'), customer: v('pjPel'), manager: v('pjMgr'), contactPerson: v('pjCp'), status: v('pjSt'), projectType: $('#pjJenis').value, location: v('pjLok'),
      startDate: v('pjMulai'), endDate: v('pjSelesai'), estFinishDate: v('pjEst'), orderNumber: v('pjOrder'), contractValue: v('pjRev'), budget: v('pjCost'), jobOrder: $('#pjJob').checked, isActive: $('#pjAktif').checked,
      zahirCustomerId: zidDari(SRC.pel, v('pjPel')) || dipilih.pjPel || '', zahirManagerId: zidDari(SRC.kar, v('pjMgr')) || dipilih.pjMgr || '', zahirStatusId: zidDari(SRC.st, v('pjSt')), isParent: $('#pjInduk').checked, parentCode: $('#pjParent').value, keZahir: $('#pjKeZ').checked, tenderNo: baru ? ($('#pjTender')?.value || '') : undefined };
    for (const [k, l] of [['projectName', 'Nama proyek'], ['customer', 'Pelanggan'], ['status', 'Status'], ['startDate', 'Tanggal mulai']]) if (!body[k]) return void ($('#pjErr').textContent = `${l} wajib diisi.`);
    if (!baru) { const alasan = await mintaAlasan(`Simpan perubahan ${p.projectCode}`, p.zahirId && body.keZahir ? 'Alasan ini dikirim ke Zahir bersama perubahan proyek dan dicatat di riwayat aktivitas.' : 'Alasan ini dicatat di riwayat aktivitas.', p.zahirId && body.keZahir ? 'Simpan & perbarui di Zahir' : 'Simpan perubahan'); if (!alasan) return; body.alasan = alasan; }
    busy(btn, true, body.keZahir ? 'Menyimpan & mengirim ke Zahir…' : 'Menyimpan…');
    try { const r = await denganZahir(() => api(`/api/m/project${baru ? '' : '/' + p.id}`, { method: baru ? 'POST' : 'PUT', body })); delete S.rows.project; delete S.rows.tender;
      if (r.zahirGagal) { $('#pjErr').textContent = r.pesan; busy(btn, false); if (baru) location.hash = `#/project/${r.row.id}`; return; }
      toast(r.pesan || 'Proyek disimpan.'); location.hash = '#/project'; }
    catch (x) { $('#pjErr').textContent = x.message; } finally { busy(btn, false); }
  };
}

/* ---------- RAB sebagai transaksi: header + baris barang / jasa (akun) ---------- */
const RAB = { baris: [], doc: null };
// satuan Zahir (/api/v2/units); baris jasa otomatis memakai satuan "Pcs"
let SATUAN = [];
const SAT_JASA = () => (SATUAN.find(x => /^pcs$/i.test(x.nama) || /^pcs$/i.test(x.kode)) || {}).nama || 'Pcs';
async function pgRab(kode) {
  const baru = kode === 'baru'; await muat('project');
  const doc = baru ? { date: hariIni(), projectCode: TAB.filterP || '', description: '', items: [] } : await api('/api/rabdoc/' + encodeURIComponent(kode));
  const [brg, akun, sat, kelAll, mb] = await Promise.all([sumber('@barang'), sumber('@akun'), master('satuan'), master('kelompok'), master('barang'), muatPajak()]); SATUAN = sat; SRC.rbrg = brg; SRC.rakun = akun;
  // kolom Jenis = kelompok produk Zahir: kelompok kontrol stok → baris barang, kelompok non-stok (hanya dibeli/dijual) → baris jasa yang tetap memilih
  // PRODUK dari kelompok itu. Baris jasa tanpa kelompok ("Jasa (pilih kelompok)") memakai akun Zahir.
  const KEL = kelAll.filter(k => k.data.aktif !== false), katBrg = new Map(mb.map(x => [x.nama.toLowerCase(), x.data.kategori || '']));
  const kelDari = nama => KEL.find(k => k.nama.toLowerCase() === String(nama || '').toLowerCase());
  const dlKel = k => 'dl-rbn-k' + KEL.indexOf(k), dlKelK = k => 'dl-rbk-k' + KEL.indexOf(k);
  const pilihJenis = (b, used) => !KEL.length ? `<select data-f="type" class="s"${used ? ' disabled' : ''}><option${b.type !== 'Jasa' ? ' selected' : ''}>Barang</option><option${b.type === 'Jasa' ? ' selected' : ''}>Jasa</option></select>`
    : `<select data-f="type" class="s jenis-kel"${used ? ' disabled' : ''} title="${esc(b.kelompok ? `${b.kelompok}: ${b.type === 'Jasa' ? 'baris jasa (produk non-stok)' : 'baris barang (stok)'}` : 'Pilih kelompok produk')}">${kelDari(b.kelompok) ? '' : `<option value="__${b.type === 'Jasa' ? 'Jasa' : 'Barang'}" selected>${b.type === 'Jasa' ? 'Jasa' : 'Barang'} (pilih kelompok)</option>`}${KEL.map(k => `<option value="${esc(k.nama)}"${kelDari(b.kelompok) === k ? ' selected' : ''}>${esc(k.nama)}</option>`).join('')}</select>`;
  RAB.bud = null; RAB.doc = doc; RAB.baris = doc.items.length ? doc.items.map(i => ({ ...i })) : [{ type: 'Barang' }, { type: 'Barang' }, { type: 'Jasa', unit: SAT_JASA() }];
  $('#pageTitle').textContent = 'RAB';
  $('#page').innerHTML = `
  <nav class="crumb"><a href="#/rab">RAB & Budget</a><span>/</span><b>${baru ? 'RAB baru' : esc(doc.rabNo)}</b>${baru ? '' : `<span class="sp"></span><button class="btn small" type="button" id="rRev">Riwayat revisi</button>`}</nav>
  <div class="trx">
    <div class="trx-top"><div><h2>Rencana Anggaran Biaya</h2><div class="trx-sub muted">Baris <b>Barang</b> memakai barang Zahir dan bisa diminta lewat PR. Baris <b>Jasa</b> memakai akun Zahir, atau produk Zahir bila Jenis-nya kelompok produk non-stok (hanya dibeli/dijual).</div></div>
      <div class="trx-no"><label><span>Nomor RAB</span><input id="rNo" value="${esc(baru ? '' : doc.rabNo)}" placeholder="Otomatis (RAB-0001)"${baru ? '' : ' disabled'} maxlength="40"></label>
        <label><span>Tanggal</span><input id="rTgl" type="date" value="${esc(doc.date)}"></label></div></div>
    <div class="trx-fields">
      <label class="f"><span>Proyek <i>*</i></span><select id="rProj"${baru ? '' : ' disabled'}><option value="">— pilih proyek —</option>${(S.rows.project || []).map(p => `<option value="${esc(p.projectCode)}"${p.projectCode === doc.projectCode ? ' selected' : ''}>${esc(p.projectCode)} — ${esc(p.projectName)}</option>`).join('')}</select></label>
      <label class="f" style="grid-column:span 2"><span>Nama / keterangan RAB</span><input id="rKet" value="${esc(doc.description)}" placeholder="mis. RAB struktur lantai 1–3"></label>
    </div>
    <div class="trx-grid tbl-wrap"><table class="tbl"><thead><tr><th class="no">#</th><th>Jenis</th><th>Kode barang / akun</th><th>Nama barang / uraian jasa</th><th>WBS / pekerjaan</th><th class="num">Kuantitas</th><th>Satuan</th><th class="num">Harga satuan</th><th>Pajak</th><th class="num">Jumlah</th>${baru ? '' : '<th class="num">Terpakai</th>'}<th class="x"></th></tr></thead><tbody id="rBody"></tbody>
      <tfoot><tr><td colspan="12"><div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn ghost small" type="button" data-tambah="Barang">${ik('plus')}Baris barang</button> <button class="btn ghost small" type="button" data-tambah="Jasa">${ik('plus')}Baris jasa</button>${boleh('rab', 'proses') ? `<span class="sp"></span><a class="btn ghost small" href="/api/rab/template?format=xlsx" download="template-rab.xlsx">${ik('unduh')}Template Excel</a><a class="btn ghost small" href="/api/rab/template?format=csv" download="template-rab.csv">${ik('unduh')}Template CSV</a><button class="btn small" type="button" id="rImpBtn" title="Kolom yang dikenali: Jenis, Kode, Nama/Uraian, WBS, Qty, Satuan, Harga satuan">${ik('plus')}Import Excel / CSV</button><input type="file" id="rImpFile" accept=".xlsx,.csv,.txt,.tsv" hidden>` : ''}</div></td></tr></tfoot></table>
      <datalist id="dl-rbk">${brg.filter(o => o.kode).map(o => `<option value="${esc(o.kode)}">${esc(o.v)}</option>`).join('')}</datalist><datalist id="dl-rbn">${brg.map(o => `<option value="${esc(o.v)}">${esc(o.l)}</option>`).join('')}</datalist>${KEL.map(k => { const isi = brg.filter(o => (katBrg.get(o.v.toLowerCase()) || '').toLowerCase() === k.nama.toLowerCase());
        return `<datalist id="${dlKel(k)}">${isi.map(o => `<option value="${esc(o.v)}">${esc(o.l)}</option>`).join('')}</datalist><datalist id="${dlKelK(k)}">${isi.filter(o => o.kode).map(o => `<option value="${esc(o.kode)}">${esc(o.v)}</option>`).join('')}</datalist>`; }).join('')}
      <datalist id="dl-rsat">${sat.map(o => `<option value="${esc(o.nama)}">${esc(o.kode && o.kode !== o.nama ? o.kode : '')}</option>`).join('')}</datalist><datalist id="dl-rak">${akun.map(o => `<option value="${esc(o.v)}">${esc(o.nama)}${o.tipe ? ' · ' + esc(o.tipe) : ''}</option>`).join('')}</datalist></div>
    <div class="trx-bot">
      <div>${!akun.length ? '<p class="hint warn">Daftar akun Zahir belum disinkronkan. Buka Integrasi Zahir → Sinkronkan "Akun" agar baris jasa bisa memilih akun.</p>' : ''}<div class="bud" id="rBud" hidden></div></div>
      <div class="trx-sum"><div><span>Total barang</span><b id="rTB">0</b></div><div><span>Total jasa</span><b id="rTJ">0</b></div><div class="tot"><span>Total RAB (sebelum pajak)</span><b id="rTot">0</b></div><div><span>Pajak</span><b id="rTP">0</b></div><div class="tot pj-tot"><span>Total termasuk pajak</span><b id="rTPT">0</b></div></div>
    </div>
    <p class="err" id="rErr"></p>
  </div>
  <div class="trx-act"><a class="btn ghost" href="#/rab">Batal</a><span class="sp"></span><button class="btn primary" type="button" id="rSimpan">${baru ? 'Simpan RAB' : 'Simpan perubahan'}</button></div>`;
  const gambar = () => {
    $('#rBody').innerHTML = RAB.baris.map((b, i) => { const kel = kelDari(b.kelompok), jasa = b.type === 'Jasa' && !kel, used = N(b.used);   // jasa = mode akun; jasa berkelompok memakai produk
      return `<tr data-i="${i}"><td class="no">${i + 1}</td>
      <td>${pilihJenis(b, used)}</td>
      <td><input data-f="${jasa ? 'accountCode' : 'itemCode'}" list="${jasa ? 'dl-rak' : kel ? dlKelK(kel) : 'dl-rbk'}" value="${esc(jasa ? b.accountCode || '' : b.itemCode || '')}" placeholder="${jasa ? 'Kode akun' : b.type === 'Jasa' ? 'Kode produk jasa' : 'Kode barang'}"${used ? ' disabled' : ''}>${jasa && b.accountName ? `<span class="sub">${esc(b.accountName)}</span>` : ''}</td>
      <td><input data-f="material" class="w" ${jasa ? '' : `list="${kel ? dlKel(kel) : 'dl-rbn'}"`} value="${esc(b.material || '')}" placeholder="${jasa ? 'Uraian jasa, mis. Upah pasang bata' : b.type === 'Jasa' ? `Cari produk ${kel.nama}` : 'Cari barang Zahir'}"${used ? ' disabled' : ''}></td>
      <td><input data-f="wbs" value="${esc(b.wbs || '')}" placeholder="mis. B.01"></td>
      <td class="num"><input data-f="budgetQty" type="number" step="any" min="0" value="${esc(b.budgetQty ?? '')}"></td>
      <td><input data-f="unit" class="s" list="dl-rsat" data-nocari value="${esc(b.unit || '')}"></td>
      <td class="num"><input data-f="unitPrice" type="number" step="any" min="0" value="${esc(b.unitPrice ?? '')}"></td>
      <td>${selPajak(b, false)}</td>
      <td class="num jml">${jmlHtml(N(b.budgetQty) * N(b.unitPrice), b)}</td>${baru ? '' : `<td class="num">${used ? `${angka(used)} ${esc(b.unit || '')}` : '—'}</td>`}
      <td class="x">${used ? '' : `<button type="button" class="icon-btn" data-del="${i}" aria-label="Hapus baris"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`}</td></tr>`; }).join('');
    total();
  };
  const total = () => { let tb = 0, tj = 0, tp = 0; for (const b of RAB.baris) { const j = N(b.budgetQty) * N(b.unitPrice); tp += pajakNilai(j, b); if (b.type === 'Jasa') tj += j; else tb += j; } $('#rTB').textContent = rp(tb); $('#rTJ').textContent = rp(tj); $('#rTot').textContent = rp(tb + tj);
    $('#rTP').textContent = rp(tp); $('#rTPT').textContent = rp(tb + tj + tp);
    RAB.nilai = tb + tj; gambarBudget($('#rBud'), RAB.bud, 'rab', RAB.nilai); };
  const muatBud = async () => { RAB.bud = await muatBudget($('#rProj').value, baru ? {} : { kecualiRab: doc.rabNo }); total(); };
  const cocok = (b, f, tr) => {
    if (b.type === 'Jasa' && !kelDari(b.kelompok)) { if (f === 'accountCode') { const a = akun.find(x => x.v.toLowerCase() === String(b.accountCode).toLowerCase()); b.accountName = a?.nama || ''; b.zahirAccountId = a?.zid || ''; if (a && !b.material) b.material = a.nama; } }
    else { const o = f === 'itemCode' ? brg.find(x => x.kode && x.kode.toLowerCase() === String(b.itemCode).toLowerCase()) : f === 'material' ? brg.find(x => x.v.toLowerCase() === String(b.material).toLowerCase()) : null;
      if (o) { if (f === 'itemCode') b.material = o.v; else if (o.kode) b.itemCode = o.kode; if (!b.unit || (b.type === 'Jasa' && b.unit === SAT_JASA())) b.unit = o.unit || b.unit || ''; if (!N(b.unitPrice) && o.harga) b.unitPrice = o.harga; b.zahirProductId = o.zid || '';
        const kk = kelDari(katBrg.get(o.v.toLowerCase())); if (kk && !b.kelompok) { b.kelompok = kk.nama; const sl = tr?.querySelector('[data-f=type]'); if (sl) { sl.querySelector('option[value^="__"]')?.remove(); sl.value = kk.nama; } } } }
    if (tr) for (const k of ['itemCode', 'accountCode', 'material', 'unit', 'unitPrice']) { const el = tr.querySelector(`[data-f=${k}]`); if (el && el !== document.activeElement) el.value = b[k] ?? ''; }
  };
  // impor dari Excel/CSV: baris ditambahkan ke form (belum tersimpan), dicocokkan ke barang & akun Zahir di server
  const imporRab = async f => {
    if (!f) return; const b = $('#rImpor'); busy(b, true, 'Membaca file…');
    try {
      const x = await fetch('/api/rabdoc/impor', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-nama-file': encodeURIComponent(f.name) }, body: f }); const r = await x.json().catch(() => ({})); if (!x.ok) throw new Error(r.error || 'HTTP ' + x.status);
      RAB.baris = RAB.baris.filter(b0 => String(b0.material || '').trim()).concat(r.items); gambar();
      toast(`${r.items.length} baris diimpor (${r.cocok} cocok dengan Zahir). Periksa lalu klik Simpan.` + (r.peringatan.length ? ' ' + r.peringatan.slice(0, 3).join(' ') + (r.peringatan.length > 3 ? ` (+${r.peringatan.length - 3} peringatan lain)` : '') : ''), r.peringatan.length ? 'warn' : 'sukses');
    } catch (x) { toast(x.message, 'galat'); } finally { busy(b, false); }
  };
  gambar(); total(); muatBud();
  const pg = $('#page');
  pg.oninput = e => { const tr = e.target.closest('tr[data-i]'); if (!tr) return; const b = RAB.baris[+tr.dataset.i], f = e.target.dataset.f; if (!f || f === 'type') return; if (f === 'taxCode') pasangPajak(b, e.target.value); else b[f] = e.target.value; if (['itemCode', 'accountCode', 'material'].includes(f)) cocok(b, f, tr); tr.querySelector('.jml').innerHTML = jmlHtml(N(b.budgetQty) * N(b.unitPrice), b); total(); };
  pg.onchange = async e => {
    if (e.target.id === 'rProj') { return muatBud(); }
    if (e.target.id === 'rImpFile') {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
      const btn = $('#rImpBtn'); busy(btn, true, 'Mengimpor…'); $('#rErr').textContent = '';
      try {
        const ab = await f.arrayBuffer(); let bin = ''; const u8 = new Uint8Array(ab);
        for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
        const res = await api('/api/rab/import', { body: { filename: f.name, contentBase64: btoa(bin) } });
        const terisi = RAB.baris.some(b => String(b.material || '').trim());
        const ganti = terisi ? await ask(`Berhasil membaca ${res.totalBaris} baris dari "${f.name}". Ganti semua baris yang belum terpakai, atau tambahkan di bawah?`, 'Ganti baris') : true;
        if (ganti) RAB.baris = [...RAB.baris.filter(b => N(b.used) > 0), ...res.rows];
        else RAB.baris.push(...res.rows);
        gambar();
        toast(`${res.totalBaris} baris RAB diimpor.${res.warnings?.length ? ' ' + res.warnings[0] : ''}`, res.warnings?.length ? 'warn' : 'sukses');
      } catch (x) { $('#rErr').textContent = x.message; toast(x.message, 'galat'); } finally { busy(btn, false); }
      return;
    }
    const tr = e.target.closest('tr[data-i]'); if (tr && e.target.dataset.f === 'type') { const b = RAB.baris[+tr.dataset.i], v = e.target.value, lama = b.type;
      if (v.startsWith('__')) { b.type = v.slice(2); b.kelompok = ''; } else if (KEL.length) { const k = kelDari(v); b.kelompok = k ? k.nama : ''; b.type = k && !k.data.stok ? 'Jasa' : 'Barang'; } else { b.type = v; b.kelompok = ''; }
      if (b.type !== lama) { b.itemCode = b.accountCode = b.accountName = ''; b.zahirProductId = b.zahirAccountId = ''; if (b.type === 'Jasa') b.unit = SAT_JASA(); }
      else if (b.material && kelDari(b.kelompok) && (katBrg.get(String(b.material).toLowerCase()) || '').toLowerCase() !== b.kelompok.toLowerCase()) { b.material = b.itemCode = ''; b.zahirProductId = ''; }   // produk lama bukan anggota kelompok baru
      gambar(); } if (tr && e.target.dataset.f === 'accountCode') gambar();
  };
  pg.onclick = async e => {
    if (e.target.closest('#rImpBtn')) { $('#rImpFile')?.click(); return; }
    const t = e.target.closest('[data-tambah]'); if (t) { RAB.baris.push({ type: t.dataset.tambah, unit: t.dataset.tambah === 'Jasa' ? SAT_JASA() : '' }); gambar(); return; }
    const d = e.target.closest('[data-del]'); if (d) { RAB.baris.splice(+d.dataset.del, 1); if (!RAB.baris.length) RAB.baris.push({ type: 'Barang' }); gambar(); return; }
    if (e.target.closest('#rImpor')) { $('#rFile').value = ''; $('#rFile').click(); return; }
    if (e.target.closest('#rRev')) return dlgRevisi(doc.rabNo, RAB.baris);
    if (e.target.closest('#rSimpan')) {
      const btn = $('#rSimpan'); $('#rErr').textContent = '';
      const body = { rabNo: $('#rNo').value.trim(), date: $('#rTgl').value, projectCode: $('#rProj').value, description: $('#rKet').value, items: RAB.baris.filter(b => String(b.material || '').trim()).map(b => ({ id: b.id || '', type: b.type || 'Barang', kelompok: b.kelompok || '', taxCode: b.taxCode || '', taxRate: N(b.taxRate), zahirTaxId: b.zahirTaxId || '', itemCode: b.itemCode || '', material: b.material, accountCode: b.accountCode || '', accountName: b.accountName || '', wbs: b.wbs || '', budgetQty: b.budgetQty, unit: b.unit || '', unitPrice: b.unitPrice || 0, zahirProductId: b.zahirProductId || '', zahirAccountId: b.zahirAccountId || '' })) };
      if (!body.projectCode) return void ($('#rErr').textContent = 'Pilih proyek.'); if (!body.items.length) return void ($('#rErr').textContent = 'Isi minimal satu baris.');
      if (!baru) { body.alasan = await mintaAlasan('Alasan revisi RAB', 'Bila baris berubah, isi RAB sebelumnya disimpan di Riwayat revisi beserta alasan ini.'); if (!body.alasan) return; }
      busy(btn, true, 'Menyimpan…');
      try { const r = await api(baru ? '/api/rabdoc' : '/api/rabdoc/' + encodeURIComponent(doc.rabNo), { method: baru ? 'POST' : 'PUT', body }); toast(r.pesan); delete S.rows.rab; TAB.tab = 'data'; location.hash = '#/rab'; }
      catch (x) { $('#rErr').textContent = x.message; } finally { busy(btn, false); }
    }
  };
}

/* ---------- pengaturan ---------- */
/* ---------- Pengguna: akses data CMS bersama & hak approval per pengguna ---------- */
const LABEL_JENIS = { 'Material Budget Override': 'Overbudget (Material Budget Override)' };
const batasTeks = b => N(b) > 0 ? 'maks. ' + rp(b) : 'tanpa batas';
async function pgPengguna() {
  const t = await api('/api/tim'); TIM = t;
  const ringkasMod = h => {
    const m = h?.modul || {}; const meta = t.modulMeta || RULES.ATURAN_MODUL;
    const n = meta.filter(([k]) => m[k]?.lihat).length;
    const ubah = meta.filter(([k]) => m[k]?.tambah || m[k]?.ubah || m[k]?.hapus).length;
    return `<span class="pill info">${esc(h.role || 'Standar')}</span><span class="sub">${n}/${meta.length} modul · ${ubah} tulis</span>`;
  };
  const hakTeks = h => h.jenis.length ? h.jenis.map(j => `<span class="pill info">${esc(LABEL_JENIS[j] || j)}</span>`).join(' ') + `<span class="sub">${batasTeks(h.batas)} · tingkat ${N(h.tingkat) || 1}</span>` : '<span class="muted">Tidak bisa approve</span>';
  const pendaftar = t.pendaftar || [];
  const pendHtml = pendaftar.length ? `<div class="panel" style="margin-bottom:16px">
    <div class="panel-h"><h3>Pendaftaran Akun Menunggu Persetujuan <span class="pill warn">${pendaftar.length} menunggu</span></h3></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Nama &amp; Jabatan</th><th>Username</th><th>Kontak</th><th>Catatan &amp; Tanggal</th><th></th></tr></thead><tbody>
      ${pendaftar.map(p => `<tr><td><b>${esc(p.nama)}</b>${p.jabatan ? `<span class="sub">${esc(p.jabatan)}</span>` : ''}</td><td>@${esc(p.username)}</td><td>${esc(p.email || '—')}${p.hp ? `<span class="sub">${esc(p.hp)}</span>` : ''}</td><td>${p.catatan_daftar ? esc(p.catatan_daftar) : '<span class="muted">—</span>'}<span class="sub">${waktu(p.dibuat)}</span></td>
        <td class="act"><button class="btn small primary" type="button" data-terima="${p.id}">Setujui &amp; Atur Rules</button><button class="btn small danger" type="button" data-tolak="${p.id}">Tolak</button></td></tr>`).join('')}
    </tbody></table></div></div>` : '';
  const kontakSub = u => [u.jabatan, u.email, u.hp].filter(Boolean).map(esc).join(' · ');
  $('#page').innerHTML = `
    <div class="phead"><div><h2>Pengguna & Rules Akses</h2><p>Atur role ala Zahir Online, verifikasi pendaftaran akun, dan matriks hak akses per modul untuk data CMS <b>${esc(S.boot.ruang?.nama || '')}</b>.</p></div>
      <div class="row">${t.kelola ? `<button class="btn primary" type="button" id="uTambah">${ik('plus')}Tambah pengguna</button>` : ''}</div></div>
    ${t.kelola ? '' : '<div class="hint">Hanya pemilik data CMS ini yang bisa menambah pengguna dan mengatur rules hak akses.</div>'}
    ${pendHtml}
    <div class="panel"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Nama</th><th>Username &amp; Kontak</th><th>Role & Hak Modul</th><th>Hak Approval</th><th></th></tr></thead><tbody>
      ${t.pemilik ? `<tr><td><b>${esc(t.pemilik.nama)}</b>${t.pemilik.id === t.saya ? ' <span class="muted small">(Anda)</span>' : ''}</td><td>@${esc(t.pemilik.username)}${kontakSub(t.pemilik) ? `<span class="sub">${kontakSub(t.pemilik)}</span>` : ''}</td><td><span class="pill ok">Administrator</span><span class="sub">Pemilik data · akses penuh semua modul</span></td><td><span class="pill ok">Semua jenis</span><span class="sub">tanpa batas · tingkat 3 · kelola pengguna</span></td><td></td></tr>` : ''}
      ${t.anggota.map(a => `<tr><td><b>${esc(a.nama)}</b>${a.id === t.saya ? ' <span class="muted small">(Anda)</span>' : ''}${a.aktif ? '' : ' <span class="pill bad">Nonaktif</span>'}</td><td>@${esc(a.username)}${kontakSub(a) ? `<span class="sub">${kontakSub(a)}</span>` : ''}</td><td>${ringkasMod(a.approval)}</td><td>${hakTeks(a.approval)}</td>
        <td class="act">${t.kelola ? `<button class="btn small" type="button" data-uubah="${a.id}">Atur Rules</button><button class="btn small danger ikon" type="button" data-uhapus="${a.id}" title="Keluarkan ${esc(a.nama)}" aria-label="Keluarkan ${esc(a.nama)}">${TONG}</button>` : ''}</td></tr>`).join('')}
      ${t.anggota.length ? '' : `<tr><td colspan="5"><div class="empty">Belum ada pengguna lain. ${t.kelola ? 'Klik "Tambah pengguna" untuk memberi akses ke rekan kerja.' : ''}</div></td></tr>`}
    </tbody></table></div></div>`;
  const pg = $('#page');
  pg.onclick = async e => {
    if (e.target.closest('#uTambah')) return dlgPengguna();
    const trm = e.target.closest('[data-terima]'); if (trm) return dlgPengguna(pendaftar.find(p => String(p.id) === trm.dataset.terima), true);
    const tlk = e.target.closest('[data-tolak]'); if (tlk) { const p = pendaftar.find(x => String(x.id) === tlk.dataset.tolak);
      if (!(await ask(`Tolak pendaftaran ${p.nama} (@${p.username})?`, 'Tolak'))) return;
      try { const r = await api('/api/tim/tolak/' + p.id, { body: {} }); toast(r.pesan); await muatBoot(); pgPengguna(); } catch (x) { toast(x.message, 'galat'); } return; }
    const u = e.target.closest('[data-uubah]'); if (u) return dlgPengguna(TIM.anggota.find(a => String(a.id) === u.dataset.uubah));
    const h = e.target.closest('[data-uhapus]'); if (h) { const a = TIM.anggota.find(x => String(x.id) === h.dataset.uhapus);
      if (!(await ask(`Keluarkan ${a.nama} (@${a.username}) dari data CMS ini? ${a.dibuat_di_sini ? 'Akunnya ikut dihapus bila tidak dipakai di data CMS lain.' : 'Akunnya tetap ada, hanya aksesnya ke data ini yang dicabut.'}`, 'Keluarkan'))) return;
      try { await api('/api/tim/' + a.id, { method: 'DELETE' }); toast(`${a.nama} dikeluarkan.`); pgPengguna(); } catch (x) { toast(x.message, 'galat'); } }
  };
}
let TIM = null;
function dlgPengguna(a, verif = false) {
  const baru = !a, h = a?.approval || RULES.normAturan({ role: 'Purchasing' }, false, TIM.jenis), bisaAkun = baru || verif || a.dibuat_di_sini;
  const presets = TIM.presets || RULES.PRESET_ROLE, meta = TIM.modulMeta || RULES.ATURAN_MODUL, aksi = RULES.AKSI;
  const roleNow = presets[h.role] ? h.role : 'Custom';
  const modRows = meta.map(([k, nama, acts, procKet]) => `<tr>
    <td><b>${esc(nama)}</b>${procKet ? `<span class="sub">${esc(procKet)}</span>` : ''}</td>
    ${aksi.map(ac => `<td style="text-align:center">${acts.includes(ac) ? `<input type="checkbox" data-mod="${esc(k)}" data-ak="${ac}"${h.modul?.[k]?.[ac] ? ' checked' : ''}>` : '<span class="muted">—</span>'}</td>`).join('')}
    <td><button class="btn ghost small" type="button" data-modall="${esc(k)}">Semua</button></td></tr>`).join('');
  bukaDlg(verif ? `Setujui Pendaftaran — ${a.nama}` : baru ? 'Tambah pengguna' : 'Atur Rules — ' + a.nama, `
    ${verif ? `<p class="hint" style="margin-top:0;margin-bottom:12px">Akun <b>@${esc(a.username)}</b> mendaftar mandiri${a.catatan_daftar ? ` (${esc(a.catatan_daftar)})` : ''}. Tentukan role preset &amp; hak akses modulnya lalu klik <b>Setujui &amp; Simpan</b>.</p>` : baru ? `<p class="muted" style="margin-top:0">Buat akun baru atau hubungkan akun yang sudah ada, lalu pilih Role Preset ala Zahir Online atau atur centang per modul.</p>` : ''}
    <div class="fgrid">
      <label class="f"><span>Username <i>*</i></span><input id="uUser" value="${esc(a?.username || '')}" autocomplete="off" placeholder="mis. budi.purchasing"${baru ? '' : ' disabled'}></label>
      <label class="f"><span>Nama lengkap${baru || verif ? ' <i>*</i>' : ''}</span><input id="uNama" value="${esc(a?.nama || '')}"${bisaAkun ? '' : ' disabled'}></label>
      ${bisaAkun ? `<label class="f"><span>Email</span><input id="uEmail" type="email" value="${esc(a?.email || '')}" placeholder="opsional"></label>
      <label class="f"><span>No. HP / WhatsApp</span><input id="uHp" type="tel" value="${esc(a?.hp || '')}" placeholder="opsional"></label>
      <label class="f"><span>Jabatan / Bagian</span><input id="uJabatan" value="${esc(a?.jabatan || '')}" placeholder="opsional"></label>` : ''}
      ${bisaAkun && !verif ? `<label class="f"><span>${baru ? 'Password' : 'Password baru'}</span><input id="uPw" type="password" autocomplete="new-password" placeholder="${baru ? 'Minimal 8 karakter' : 'Kosongkan bila tidak diganti'}"></label>` : ''}
      ${!baru && !verif && a.dibuat_di_sini ? `<label class="f chk"><input type="checkbox" id="uAktif"${a.aktif ? ' checked' : ''}><span>Akun aktif (bisa masuk)</span></label>` : ''}
    </div>
    <h4 style="margin:16px 0 6px">Preset Role (Zahir Online)</h4>
    <div class="fgrid"><label class="f"><span>Role</span><select id="uRole">${Object.keys(presets).map(r => `<option value="${esc(r)}"${r === roleNow ? ' selected' : ''}>${esc(r)}</option>`).join('')}<option value="Custom"${roleNow === 'Custom' ? ' selected' : ''}>Custom (diatur manual)</option></select><small id="uRoleKet">${esc(presets[roleNow]?.ket || 'Hak akses disesuaikan secara manual.')}</small></label>
      <label class="f"><span>Batas nilai approval (Rp)</span><input id="uBatas" type="number" min="0" step="any" value="${N(h.batas) || ''}" placeholder="Kosongkan = tanpa batas"><small>Pengajuan di atas nilai ini tidak bisa di-approve.</small></label>
      <label class="f"><span>Tingkat approval</span><select id="uTingkat">${[1, 2, 3].map(t => `<option value="${t}"${N(h.tingkat || 1) === t ? ' selected' : ''}>Tingkat ${t}${t === 1 ? ' (mis. Site/Project Manager)' : t === 2 ? ' (mis. Manajer Proyek senior)' : ' (mis. Direktur)'}</option>`).join('')}</select><small>Pengajuan bernilai besar perlu persetujuan berurutan sesuai tingkat.</small></label></div>
    <h4 style="margin:14px 0 6px">Matriks Hak Akses per Modul</h4>
    <div class="tbl-wrap" style="max-height:260px;overflow:auto"><table class="tbl rules-tbl"><thead><tr><th>Modul</th><th style="text-align:center">Lihat</th><th style="text-align:center">Tambah</th><th style="text-align:center">Ubah</th><th style="text-align:center">Hapus</th><th style="text-align:center">Proses</th><th style="text-align:center">Cetak</th><th></th></tr></thead><tbody>${modRows}</tbody></table></div>
    <h4 style="margin:14px 0 6px">Hak approval (Approval Center)</h4>
    <div class="cekgrid">${TIM.jenis.map(j => `<label class="chk"><input type="checkbox" data-jenis="${esc(j)}"${h.jenis.includes(j) ? ' checked' : ''}><span>${esc(LABEL_JENIS[j] || j)}</span></label>`).join('')}</div>
    <p class="err" id="uErr"></p>`,
    `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="uOk">${verif ? 'Setujui &amp; Simpan' : baru ? 'Tambah pengguna' : 'Simpan rules'}</button>`, true);
  const bd = $('#dlgBody');
  $('#uRole').onchange = () => {
    const r = $('#uRole').value, p = presets[r];
    $('#uRoleKet').textContent = p ? p.ket : 'Hak akses disesuaikan secara manual.';
    if (!p) return;
    for (const c of bd.querySelectorAll('[data-mod]')) c.checked = !!p.modul[c.dataset.mod]?.[c.dataset.ak];
    for (const c of bd.querySelectorAll('[data-jenis]')) c.checked = p.jenis.includes(c.dataset.jenis);
    $('#uBatas').value = p.batas ? String(p.batas) : '';
  };
  bd.onchange = e => { if (e.target.matches('[data-mod],[data-jenis]')) { $('#uRole').value = 'Custom'; $('#uRoleKet').textContent = 'Hak akses disesuaikan secara manual.'; } };
  bd.onclick = e => {
    const b = e.target.closest('[data-modall]'); if (!b) return;
    const cs = [...bd.querySelectorAll(`[data-mod="${CSS.escape(b.dataset.modall)}"]`)];
    const next = !cs.every(c => c.checked); cs.forEach(c => { c.checked = next; });
    $('#uRole').value = 'Custom'; $('#uRoleKet').textContent = 'Hak akses disesuaikan secara manual.';
  };
  $('#uOk').onclick = async () => {
    const btn = $('#uOk'); $('#uErr').textContent = '';
    const modul = {};
    for (const c of bd.querySelectorAll('[data-mod]')) { modul[c.dataset.mod] = modul[c.dataset.mod] || {}; modul[c.dataset.mod][c.dataset.ak] = c.checked; }
    const approval = { role: $('#uRole').value, modul, jenis: [...bd.querySelectorAll('[data-jenis]:checked')].map(x => x.dataset.jenis), batas: N($('#uBatas').value), tingkat: N($('#uTingkat').value) || 1 };
    const body = { approval }; const pw = $('#uPw')?.value || '';
    if (bisaAkun) { body.nama = $('#uNama').value.trim(); body.email = $('#uEmail')?.value.trim() || ''; body.hp = $('#uHp')?.value.trim() || ''; body.jabatan = $('#uJabatan')?.value.trim() || ''; }
    if (baru) { body.username = $('#uUser').value.trim().toLowerCase(); if (!body.username) return void ($('#uErr').textContent = 'Username wajib diisi.'); }
    else if (!verif && a.dibuat_di_sini) { body.aktif = $('#uAktif').checked; }
    if (pw) { if (pw.length < 8) return void ($('#uErr').textContent = 'Password minimal 8 karakter.'); }
    busy(btn, true, 'Menyimpan…');
    try {
      if (pw) body.password_enc = await encPw(pw);
      const url = verif ? '/api/tim/terima/' + a.id : '/api/tim' + (baru ? '' : '/' + a.id);
      const r = await api(url, { method: verif || baru ? 'POST' : 'PUT', body });
      tutupDlg(); toast(r.pesan || 'Tersimpan.', 'sukses'); await muatBoot(); pgPengguna();
    } catch (x) { $('#uErr').textContent = x.message; } finally { busy(btn, false); }
  };
}
function panelLangganan(lic, bisa) {
  const pill = `<span class="pill ${LANG_PILL[lic.status] || 'abu'}">${esc(lic.label || '—')}${lic.status === 'langganan' && lic.paket ? ' · Paket ' + esc(lic.paket) : ''}</span>`;
  const baris = [['Status', lic.status === 'trial' ? `Trial — tersisa ${angka(lic.sisaHari)} hari` : lic.aktif ? 'Berlangganan' : `${lic.label} — hanya baca`],
    ['Masa trial', lic.trialMulai ? `${tgl(lic.trialMulai)} s.d. ${tgl(lic.trialSampai)} (${lic.trialHari} hari)` : '—'],
    ...(lic.id ? [['Atas nama', lic.klien || '—'], ['Paket', lic.paket || '—'], ['ID lisensi', `<span class="mono">${esc(lic.id)}</span>`, true], ['Berlaku sampai', lic.berlaku ? `${tgl(lic.berlaku)}${lic.sisaHari != null ? ` (${lic.sisaHari >= 0 ? angka(lic.sisaHari) + ' hari lagi' : 'sudah lewat'})` : ''}` : 'Tanpa batas waktu'], ['Kuota pengguna', lic.maxUser ? `${lic.maxUser} pengguna untuk data ini` : 'Tak terbatas'], ['Diaktifkan', waktu(lic.diaktifkan) || '—']] : [])];
  return `<div class="panel" id="langPanel"><div class="panel-h"><h3>Langganan data CMS ini</h3>${pill}</div>
    <p class="hint ${lic.aktif ? (lic.status === 'trial' ? 'info' : 'ok') : 'bad'}" style="margin:0 0 14px">${esc(lic.pesan || '')}${lic.aktif ? '' : ' Data, laporan, ekspor, dan cadangan tetap bisa dibuka.'}</p>
    <div class="fgrid">${baris.map(([l, v, html]) => `<div class="f"><span>${esc(l)}</span><div class="ro">${html ? v : esc(v)}</div></div>`).join('')}
      <div class="f"><span>ID Data (khusus data CMS "${esc(S.boot.ruang.nama)}")</span><div class="lic-dev-row"><code>${esc(lic.kodeData || '—')}</code></div></div>
      <div class="f"><span>ID perangkat (server CMS ini)</span><div class="lic-dev-row"><code>${esc(lic.deviceId || '—')}</code></div></div>
      <div class="f full"><div class="row"><button class="btn" type="button" id="btnSalinDev">Salin teks permintaan lisensi</button><span class="muted small">Kirim ke penyedia Dynamic CMS. Kode yang dibuat untuk ID Data ini hanya bisa dipakai di data ini.</span></div></div></div>
    ${bisa ? `<label class="f full" style="margin-top:14px"><span>${lic.id ? 'Ganti / perpanjang kode lisensi' : 'Kode lisensi langganan'}</span><textarea id="licKode" rows="3" class="mono" placeholder="Tempel kode lisensi DCMS1.... dari penyedia Dynamic CMS"></textarea><small>Satu kode lisensi hanya untuk satu data CMS. Kode perpanjangan dengan ID lisensi yang sama boleh ditempel ulang di data ini.</small></label>
      <div class="row" style="margin-top:10px"><button class="btn primary" type="button" id="btnAktifLic">Aktifkan kode lisensi</button><p class="err" id="licErr" style="margin:0"></p></div>`
      : '<p class="muted small" style="margin:14px 0 0">Hanya pemilik data CMS ini (atau admin) yang bisa menempel kode lisensi.</p>'}
  </div>`;
}
async function pgSetelan() {
  const s = await api('/api/pengaturan'); const gud = await sumber('@gudang'); let akses = null; try { akses = await api('/api/auth/akses'); } catch {}
  const lic = S.boot.lisensi || {}, bisaLic = S.boot.pengguna.pemilik || S.boot.pengguna.peran === 'admin';
  const licHtml = panelLangganan(lic, bisaLic);
  $('#page').innerHTML = `<div class="phead"><div><h2>Pengaturan</h2><p>Profil perusahaan, kebijakan kontrol anggaran, dan bawaan PO untuk data <b>${esc(S.boot.ruang.nama)}</b>.</p></div><div class="row"><a class="btn" href="#/settings/dokumen">${ik('cetak')}Desain dokumen cetak</a>${boleh('settings', 'ubah') ? '<button class="btn primary" type="button" data-aksi="simpanSet">Simpan pengaturan</button>' : ''}</div></div>
  ${licHtml}
  <div class="grid2 even">
    <div class="panel"><h3 style="margin-bottom:12px">Profil perusahaan</h3><div class="fgrid">
      <label class="f full"><span>Nama perusahaan</span><input id="sNama" value="${esc(s.companyName)}" placeholder="Tampil di laporan cetak"></label>
      <label class="f"><span>Mata uang</span><select id="sCur"><option value="IDR"${s.currency === 'IDR' ? ' selected' : ''}>IDR — Rupiah</option><option value="USD"${s.currency === 'USD' ? ' selected' : ''}>USD — US Dollar</option></select></label>
      <label class="f"><span>Approver bawaan</span><input id="sAppr" value="${esc(s.defaultApprover)}"></label>
      <label class="f full"><span>Gudang bawaan PO & penerimaan</span>${pilihGudang('sGud', gud, s.poGudang, '— gudang Zahir pertama —')}<small>Gudang Zahir yang otomatis terisi di PR, PO, dan transaksi stok.</small></label></div></div>
    <div class="panel"><h3 style="margin-bottom:12px">Kontrol material budget</h3><div class="fgrid">
      <label class="f"><span>Ambang peringatan (%)</span><input id="sWarn" type="number" min="1" max="200" value="${N(s.warningAt)}"></label>
      <label class="f"><span>Ambang kritis (%)</span><input id="sCrit" type="number" min="1" max="200" value="${N(s.criticalAt)}"></label>
      <label class="f full"><span>Akun pendapatan termin (kode akun Zahir)</span><input id="sAkunP" value="${esc(s.akunPendapatan || '')}" placeholder="mis. 410000" autocomplete="off"><small>Dipakai saat termin dikirim ke Zahir sebagai faktur penjualan.</small></label>
      <label class="f full"><span>Akun biaya proyek (awalan kode akun Zahir)</span><input id="sAkun" value="${esc(!s.akunBiaya || s.akunBiaya === '5,6' ? '5,6,7,9' : s.akunBiaya)}" placeholder="5,6,7,9" autocomplete="off"><small>Baris buku besar proyek dengan akun berawalan ini (pisahkan dengan koma) dihitung sebagai Actual di Project Costing. Akun jasa di RAB selalu ikut.</small></label></div>
      <div class="fgrid" style="margin-top:8px"><label class="f"><span>Approval tingkat 2 mulai (Rp)</span><input id="sT2" type="number" min="0" step="any" value="${N(s.tingkat2) || ''}" placeholder="0 = tidak dipakai"></label><label class="f"><span>Approval tingkat 3 mulai (Rp)</span><input id="sT3" type="number" min="0" step="any" value="${N(s.tingkat3) || ''}" placeholder="0 = tidak dipakai"></label></div>
      <p class="muted small" style="margin:0">Pengajuan senilai batas ini atau lebih perlu disetujui berurutan oleh pengguna dengan tingkat approval yang cukup (menu Pengguna), dan tiap tingkat oleh orang berbeda.</p>
      <div class="set-row" style="margin-top:8px"><div><b>Kontrol budget ketat</b><small>Blokir PR dan pemakaian material yang melebihi sisa budget. Bila mati, transaksi overbudget diteruskan lewat approval khusus.</small></div><input id="sStrict" class="switch" type="checkbox"${s.strictBudget ? ' checked' : ''}></div></div>
  </div>
  <div class="panel"><h3 style="margin-bottom:4px">Penomoran dokumen</h3><p class="muted small" style="margin:0 0 12px">Nomor PR dan PO terisi otomatis di form dengan pola ini, dan masih bisa diganti manual. Token: <code>{YYYY}</code> tahun, <code>{YY}</code> 2 digit tahun, <code>{MM}</code> bulan, <code>{DD}</code> tanggal, <code>{####}</code> nomor urut (jumlah # = jumlah digit). Bila pola memuat tahun/bulan, nomor urut mulai lagi dari 1 tiap periode.</p>
    <div class="fgrid">
      <label class="f"><span>Pola nomor Purchase Request</span><input id="sNoPR" value="${esc(s.nomorPR || 'PR-{####}')}" maxlength="60" autocomplete="off"><small>Contoh nomor: <b id="cNoPR"></b></small></label>
      <label class="f"><span>Pola nomor Pesanan Pembelian (PO)</span><input id="sNoPO" value="${esc(s.nomorPO || 'PO-{####}')}" maxlength="60" autocomplete="off"><small>Contoh nomor: <b id="cNoPO"></b></small></label></div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:4px">${['PR-{####}', 'PR/{YYYY}/{MM}/{###}', 'PR{YY}{MM}-{####}'].map(p => `<button class="btn ghost small" type="button" data-pola="sNoPR" data-v="${esc(p)}">${esc(p)}</button>`).join('')}${['PO-{####}', 'PO/{YYYY}/{MM}/{###}', 'PO{YY}{MM}-{####}'].map(p => `<button class="btn ghost small" type="button" data-pola="sNoPO" data-v="${esc(p)}">${esc(p)}</button>`).join('')}</div></div>
  <div class="grid2 even">
    <div class="panel"><h3 style="margin-bottom:12px">Akun saya</h3><p class="muted" style="margin-top:0">${esc(S.boot.pengguna.nama)} · @${esc(S.boot.pengguna.username)}</p><div class="fgrid">
      <label class="f"><span>Password lama</span><input id="pwL" type="password" autocomplete="current-password"></label><label class="f"><span>Password baru (min. 8)</span><input id="pwB" type="password" autocomplete="new-password"></label></div>
      <div class="row"><button class="btn" type="button" data-aksi="gantiPw">Ganti password</button></div></div>
    <div class="panel"><h3 style="margin-bottom:12px">Akses dari komputer lain</h3>${akses ? (akses.lan ? `<p style="margin-top:0">Buka salah satu alamat ini dari komputer lain di jaringan kantor:</p>${akses.alamat.map(a => `<div class="srv-url" style="margin-bottom:6px"><code>${esc(a.url)}</code></div>`).join('') || '<p class="muted">Tidak ada alamat jaringan terdeteksi.</p>'}${akses.tanpa_enkripsi ? '<p class="hint warn">HTTP tanpa enkripsi: pakai hanya di jaringan kantor tepercaya, atau pasang TLS_CERT/TLS_KEY.</p>' : ''}` : `<p class="muted" style="margin-top:0">Aplikasi hanya bisa dibuka dari komputer ini (${esc(akses.lokal_url)}). Untuk server bersama, jalankan dengan <code>HOST=0.0.0.0</code>.</p>`) : ''}</div>
  </div>
  ${S.boot.pengguna.pemilik ? `<div class="panel" id="cadPanel"><h3 style="margin-bottom:4px">Cadangan data</h3><p class="muted small" style="margin:0 0 12px">Cadangan berisi seluruh isi data CMS ini (proyek, RAB, PR/PO, stok, biaya, approval, lampiran). Pemulihan selalu dibuat sebagai <b>data CMS baru</b>, data yang sedang dipakai tidak pernah ditimpa. Hanya pemilik data yang bisa membuat dan mengunduh cadangan.</p><div id="cadIsi" class="muted">Memuat…</div></div>` : ''}`;
  const contoh = () => { for (const [i, c] of [['#sNoPR', '#cNoPR'], ['#sNoPO', '#cNoPO']]) { const p = $(i).value.trim(); const ok = /\{#+\}/.test(p) && (p.match(/\{#+\}/g) || []).length === 1; $(c).textContent = ok ? contohNomor(p) : 'pola harus memuat satu {####}'; $(c).classList.toggle('neg', !ok); } };
  contoh(); $('#page').oninput = e => { if (e.target.id === 'sNoPR' || e.target.id === 'sNoPO') contoh(); };
  $('#page').onclick = async e => {
    if (e.target.closest('#btnSalinDev')) { const t = teksMintaLisensi({ nama: S.boot.ruang.nama, zahir: S.boot.zahirNama || S.boot.pengaturan?.companyName || '', dev: lic.deviceId || '', kodeData: lic.kodeData || '', l: lic }); try { await navigator.clipboard.writeText(t); toast('Teks permintaan lisensi disalin.', 'sukses'); } catch { toast('ID Data ' + lic.kodeData + ' · ID perangkat ' + lic.deviceId); } return; }
    const ak = e.target.closest('#btnAktifLic'); if (ak) { const kode = $('#licKode').value.trim(); $('#licErr').textContent = ''; if (!kode) { $('#licErr').textContent = 'Tempel kode lisensi (DCMS1…) dulu.'; return; }
      busy(ak, true, 'Memverifikasi…'); try { const r = await api('/api/lisensi/aktivasi', { body: { kode } }); S.boot.lisensi = r.lisensi; toast(r.pesan, 'sukses'); gambarLangganan(); pgSetelan(); } catch (x) { $('#licErr').textContent = x.message; } finally { busy(ak, false); } return; }
    const b = e.target.closest('[data-pola]'); if (b) { $('#' + b.dataset.pola).value = b.dataset.v; contoh(); }
    const c = e.target.closest('[data-cad]'); if (!c) return;
    if (c.dataset.cad === 'buat') { busy(c, true, 'Membuat cadangan…'); try { toast((await api('/api/cadangan', { body: {} })).pesan, 'sukses'); await gambarCadangan(); } catch (x) { toast(x.message, 'galat'); } finally { busy(c, false); } }
    if (c.dataset.cad === 'pulih') dlgPulihkan(c.dataset.n);
  };
  if (S.boot.pengguna.pemilik) gambarCadangan();
}
const ukuranTeks = b => b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
async function gambarCadangan() {
  const el = $('#cadIsi'); if (!el) return; let c;
  try { c = await api('/api/cadangan'); } catch (x) { el.innerHTML = `<p class="hint bad">${esc(x.message)}</p>`; return; }
  el.innerHTML = `<div class="row" style="margin-bottom:10px"><button class="btn primary" type="button" data-cad="buat">${ik('unduh')}Buat cadangan sekarang</button><span class="muted small">${c.otomatis ? `Cadangan otomatis harian aktif · ${c.simpan} file terakhir disimpan di <code>${esc(c.folder)}</code>` : 'Cadangan otomatis dimatikan (BACKUP_OTOMATIS=off).'}</span></div>
    ${c.galat ? `<p class="hint bad">Cadangan otomatis terakhir gagal: ${esc(c.galat)}</p>` : ''}
    ${c.daftar.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>File</th><th>Waktu</th><th class="num">Ukuran</th><th></th></tr></thead><tbody>${c.daftar.map(f => `<tr><td class="nw">${esc(f.nama)}</td><td>${waktu(f.waktu)}</td><td class="num">${ukuranTeks(f.ukuran)}</td><td class="act"><a class="btn small" href="/api/cadangan/${encodeURIComponent(f.nama)}" download>Unduh</a><button class="btn small" type="button" data-cad="pulih" data-n="${esc(f.nama)}">Pulihkan sebagai data baru</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Belum ada cadangan.</div>'}`;
}
function dlgPulihkan(sumber) {
  bukaDlg(sumber ? 'Pulihkan cadangan' : 'Pulihkan dari file cadangan', `<p class="muted" style="margin-top:0">${sumber ? `Isi cadangan <b>${esc(sumber)}</b>` : 'Isi file cadangan (.dump)'} dipulihkan ke <b>data CMS baru</b>. Data yang ada tidak berubah.</p>
    ${sumber ? '' : '<label class="f"><span>File cadangan <i>*</i></span><input id="plFile" type="file" accept=".dump"></label>'}
    <label class="f"><span>Nama data CMS baru <i>*</i></span><input id="plNama" maxlength="80" value="${esc((S.boot?.ruang?.nama || 'Data') + ' (pulihan)')}"></label><p class="err" id="plErr"></p>`,
  `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="plOk">Pulihkan</button>`);
  $('#plOk').onclick = async () => {
    const b = $('#plOk'), nama = $('#plNama').value.trim(); if (!nama) return void ($('#plErr').textContent = 'Nama wajib diisi.');
    busy(b, true, 'Memulihkan…');
    try {
      let r;
      if (sumber) r = await api('/api/ruang/pulihkan', { body: { sumber, nama } });
      else { const f = $('#plFile').files[0]; if (!f) throw new Error('Pilih file cadangan.'); const x = await fetch('/api/ruang/pulihkan', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-nama-data': encodeURIComponent(nama) }, body: f }); r = await x.json().catch(() => ({})); if (!x.ok) throw new Error(r.error || 'HTTP ' + x.status); }
      tutupDlg(); toast(r.pesan, 'sukses'); if (!sumber) muatPilih();
    } catch (x) { $('#plErr').textContent = x.message; } finally { busy(b, false); }
  };
}
function contohNomor(p) { const [Y, M, D] = hariIni().split('-'); return p.replace(/\{YYYY\}/g, Y).replace(/\{YY\}/g, Y.slice(2)).replace(/\{MM\}/g, M).replace(/\{DD\}/g, D).replace(/\{(#+)\}/, (_, h) => '1'.padStart(h.length, '0')); }
async function simpanSetelan(btn) {
  busy(btn, true, 'Menyimpan…');
  try { await api('/api/pengaturan', { method: 'PUT', body: { companyName: $('#sNama').value, currency: $('#sCur').value, defaultApprover: $('#sAppr').value, poGudang: $('#sGud').value, nomorPR: $('#sNoPR').value, nomorPO: $('#sNoPO').value, akunBiaya: $('#sAkun').value, akunPendapatan: $('#sAkunP').value, warningAt: $('#sWarn').value, criticalAt: $('#sCrit').value, strictBudget: $('#sStrict').checked, tingkat2: N($('#sT2').value), tingkat3: N($('#sT3').value) } }); await muatBoot(); toast('Pengaturan disimpan.'); }
  catch (x) { toast(x.message, 'galat'); } finally { busy(btn, false); }
}
async function gantiPassword(btn) {
  busy(btn, true); try { await api('/api/auth/password', { body: { lama_enc: await encPw($('#pwL').value), baru_enc: await encPw($('#pwB').value) } }); $('#pwL').value = $('#pwB').value = ''; toast('Password diganti. Sesi di perangkat lain dikeluarkan.'); } catch (x) { toast(x.message, 'galat'); } finally { busy(btn, false); }
}

mulai();

/* ---------- impor dokumen RAB dari Excel/CSV (banyak dokumen sekaligus) ---------- */
// alur: pilih file → proses (unggah, baca, cocokkan Zahir, uji simpan per dokumen) → pratinjau & pilih → simpan per dokumen → ringkasan.
// Kemajuan dibaca dari jawaban NDJSON server secara bertahap (XHR onprogress), jadi tampilan mengikuti pekerjaan yang sebenarnya.
const IMPR = { docs: [], peringatan: [], nama: '' };
function aliranXhr(url, body, headers, onPesan, onUnggah) {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest(); let dibaca = 0, akhir = null;
    x.open('POST', url); for (const [k, v] of Object.entries(headers || {})) x.setRequestHeader(k, v);
    const z = zs.get(); if (z) { x.setRequestHeader('x-zahir-server', z.server); x.setRequestHeader('x-zahir-token', z.token); if (z.client) x.setRequestHeader('x-zahir-client', z.client); }   // sesi Zahir, seperti api()
    const olah = () => { const t = x.responseText; let i; while ((i = t.indexOf('\n', dibaca)) >= 0) { const baris = t.slice(dibaca, i).trim(); dibaca = i + 1; if (!baris) continue; try { const o = JSON.parse(baris); akhir = o; onPesan(o); } catch {} } };
    if (onUnggah && x.upload) x.upload.onprogress = e => { if (e.lengthComputable) onUnggah(e.loaded / e.total); };
    x.onprogress = () => { if (x.status === 200) olah(); };
    x.onload = () => { if (x.status !== 200) { let m = 'HTTP ' + x.status; try { const j = JSON.parse(x.responseText); m = j.error || m; if (j.login) tampilkan('login'); } catch {} return no(new Error(m)); } olah(); ok(akhir); };
    x.onerror = () => no(new Error('Koneksi ke server terputus.'));
    x.send(body);
  });
}
const IMPR_LANGKAH = { pcek: [['unggah', 'Mengunggah file'], ['baca', 'Membaca isi file'], ['cek', 'Memeriksa pelanggan, status & induk']], psimpan: [['simpan', 'Menyimpan proyek'], ['selesai', 'Merapikan daftar proyek']], cek: [['unggah', 'Mengunggah file'], ['baca', 'Membaca isi file'], ['cocok', 'Mencocokkan barang & akun Zahir'], ['cek', 'Memeriksa proyek & budget']], simpan: [['simpan', 'Menyimpan dokumen RAB'], ['selesai', 'Merapikan daftar RAB']] };
function imprLoader(jenis, judul) {
  return `<div class="imp-load" role="status" aria-live="polite">
    <div class="imp-ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="trk" cx="60" cy="60" r="52"/><circle class="val" id="ipArc" cx="60" cy="60" r="52" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg><div class="pct"><b id="ipPct">0%</b><span>${esc(judul)}</span></div></div>
    <div class="imp-info"><h3 id="ipJudul">${esc(judul)}…</h3><p class="muted" id="ipSub">${esc(IMPR.nama)}</p>
      <ol class="imp-steps">${IMPR_LANGKAH[jenis].map(([k, l]) => `<li data-st="${k}"><i></i><span>${esc(l)}</span><em></em></li>`).join('')}</ol>
      <div class="imp-bar"><span id="ipBar"></span></div></div></div>`;
}
function imprMaju(pct, sub, aktif, ket) {
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  const arc = $('#ipArc'); if (arc) arc.style.strokeDashoffset = String(100 - p); const t = $('#ipPct'); if (t) t.textContent = p + '%'; const b = $('#ipBar'); if (b) b.style.width = p + '%';
  if (sub != null && $('#ipSub')) $('#ipSub').textContent = sub;
  if (aktif) { let lewat = true; for (const li of document.querySelectorAll('.imp-steps li')) { if (li.dataset.st === aktif) { lewat = false; li.className = 'on'; if (ket != null) li.querySelector('em').textContent = ket; } else li.className = lewat ? 'done' : ''; } }
}
function imprPilih(pesan) {
  bukaDlg('Impor RAB dari Excel', `<div class="imp-drop" id="ipDrop" tabindex="0" role="button" aria-label="Pilih file Excel atau CSV RAB">
      <div class="imp-ic">${ik('unduh')}</div><b>Tarik file Excel / CSV ke sini</b><span>atau klik untuk memilih file (.xlsx, .csv) — maks. 100 dokumen, 300 baris per dokumen</span>
      <input type="file" id="ipFile" accept=".xlsx,.csv,.txt,text/csv" hidden></div>
    <div class="imp-help"><div><b>Satu file, banyak dokumen RAB.</b> Baris dengan <b>No. RAB</b> sama menjadi satu dokumen; tanpa No. RAB, baris dikelompokkan per <b>Kode Proyek</b> dan nomor dibuat otomatis. Barang & akun jasa dicocokkan ke master Zahir, lalu tiap dokumen diperiksa (proyek terdaftar, baris dobel, batas estimasi biaya) sebelum disimpan.</div>
      <div class="imp-dl"><a class="btn" href="/api/rabdoc/impor-dok/template" download>${ik('unduh')}Template kosong</a><a class="btn" href="/api/rabdoc/impor-dok/contoh" download>${ik('unduh')}Contoh terisi</a></div></div>
    <p class="err" id="ipErr">${esc(pesan || '')}</p>`, `<button class="btn ghost" type="button" data-close>Batal</button>`, true);
  const drop = $('#ipDrop'), inp = $('#ipFile');
  drop.onclick = () => inp.click(); drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } };
  inp.onchange = () => inp.files[0] && imprCek(inp.files[0]);
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); }; drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) imprCek(f); };
}
async function imprCek(f) {
  if (!/\.(xlsx|csv|txt)$/i.test(f.name)) return imprPilih('Format file belum didukung. Pakai .xlsx atau .csv (file .xls lama: simpan ulang sebagai .xlsx).');
  if (f.size > 20 * 1024 * 1024) return imprPilih('File lebih dari 20 MB.');
  IMPR.nama = f.name; bukaDlg('Impor RAB dari Excel', imprLoader('cek', 'Memeriksa file'), '', true); imprMaju(2, f.name, 'unggah');
  try {
    let n = 1; const akhir = await aliranXhr('/api/rabdoc/impor-dok/cek', f, { 'Content-Type': 'application/octet-stream', 'x-nama-file': encodeURIComponent(f.name) }, o => {
      if (o.tahap === 'baca') { n = Math.max(1, o.n); imprMaju(15, `${o.n} dokumen · ${o.baris} baris ditemukan`, 'cocok'); }
      else if (o.tahap === 'cocok') imprMaju(15 + (o.i / n) * 80, `${o.label} (${o.i + 1} dari ${n})`, 'cocok', `${o.i + 1}/${n}`);
      else if (o.tahap === 'cek') imprMaju(15 + ((o.i + .5) / n) * 80, `${o.label} (${o.i + 1} dari ${n})`, 'cek', `${o.i + 1}/${n}`);
      else if (o.tahap === 'selesai') imprMaju(100, 'Selesai diperiksa', 'cek', `${n}/${n}`);
    }, p => imprMaju(p * 12, `Mengunggah ${f.name}`, 'unggah', Math.round(p * 100) + '%'));
    if (!akhir || akhir.tahap !== 'selesai') throw new Error(akhir?.error || 'Pemeriksaan tidak selesai. Coba lagi.');
    IMPR.docs = akhir.docs.map((d, i) => ({ ...d, _i: i, _pilih: d.status === 'siap', _buka: false })); IMPR.peringatan = akhir.peringatan || [];
    setTimeout(imprPratinjau, 350);
  } catch (e) { imprPilih(e.message); }
}
function imprPratinjau() {
  const D = IMPR.docs, siap = D.filter(d => d.status === 'siap'), galat = D.filter(d => d.status !== 'siap');
  const pr = D.reduce((s, d) => s + d.peringatan.length, 0) + IMPR.peringatan.length;
  const isi = () => { const pilih = D.filter(d => d._pilih); return `
    <div class="imp-sum"><div class="ok"><b>${siap.length}</b><span>dokumen siap</span></div><div class="${galat.length ? 'bad' : ''}"><b>${galat.length}</b><span>tidak bisa disimpan</span></div><div><b>${D.reduce((s, d) => s + d.items.length, 0)}</b><span>baris RAB</span></div><div><b>${esc(rpPendek(siap.reduce((s, d) => s + N(d.total), 0)))}</b><span>nilai siap disimpan</span></div></div>
    <div class="tbl-wrap imp-tbl"><table class="tbl"><thead><tr><th><input type="checkbox" id="ipAll" aria-label="Pilih semua dokumen siap"${siap.length && siap.every(d => d._pilih) ? ' checked' : ''}></th><th>No. RAB</th><th>Proyek</th><th>Tanggal</th><th class="num">Baris</th><th class="num">Cocok Zahir</th><th class="num">Total</th><th>Status</th><th></th></tr></thead><tbody>
    ${D.map(d => `<tr class="${d.status !== 'siap' ? 'x' : ''}"><td><input type="checkbox" data-ip="${d._i}"${d._pilih ? ' checked' : ''}${d.status !== 'siap' ? ' disabled' : ''} aria-label="Pilih ${esc(d.rabNo || d.projectCode)}"></td>
      <td>${d.rabNo ? `<b>${esc(d.rabNo)}</b>` : '<span class="muted">(otomatis)</span>'}</td><td>${esc(d.projectCode)}${d.description ? `<div class="muted small">${esc(d.description)}</div>` : ''}</td><td>${esc(d.date ? tgl(d.date) : 'Hari ini')}</td>
      <td class="num">${d.items.length}</td><td class="num">${d.cocok}/${d.items.length}</td><td class="num">${esc(rp(d.total))}</td>
      <td>${d.status === 'siap' ? `<span class="imp-badge ${d.peringatan.length ? 'w' : 'g'}">${d.peringatan.length ? d.peringatan.length + ' catatan' : 'Siap'}</span>` : `<span class="imp-badge r">Tidak bisa disimpan</span><div class="imp-why">${esc(d.pesan)}</div>`}</td>
      <td><button class="btn small ghost" type="button" data-ipb="${d._i}" aria-expanded="${d._buka}">${d._buka ? 'Tutup' : 'Rincian'}</button></td></tr>
      ${d._buka ? `<tr class="imp-det"><td></td><td colspan="8">${d.peringatan.length ? `<ul class="imp-notes">${d.peringatan.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}<table class="tbl mini"><thead><tr><th>Jenis</th><th>Kode</th><th>Uraian</th><th>WBS</th><th class="num">Volume</th><th>Satuan</th><th class="num">Harga</th><th class="num">Jumlah</th></tr></thead><tbody>${d.items.map(it => `<tr><td>${esc(it.type)}</td><td>${esc(it.type === 'Jasa' ? it.accountCode : it.itemCode)}</td><td>${esc(it.material)}</td><td>${esc(it.wbs)}</td><td class="num">${esc(N(it.budgetQty).toLocaleString('id-ID'))}</td><td>${esc(it.unit)}</td><td class="num">${esc(rp(it.unitPrice))}</td><td class="num">${esc(rp(N(it.budgetQty) * N(it.unitPrice)))}</td></tr>`).join('')}</tbody></table></td></tr>` : ''}`).join('')}
    </tbody></table></div>
    ${IMPR.peringatan.length ? `<details class="imp-gen"><summary>${IMPR.peringatan.length} catatan saat membaca file</summary><ul class="imp-notes">${IMPR.peringatan.map(p => `<li>${esc(p)}</li>`).join('')}</ul></details>` : ''}
    <p class="muted small" style="margin:10px 0 0">${esc(IMPR.nama)} · ${pr ? pr + ' catatan perlu dicek, tetapi tidak menghalangi penyimpanan.' : 'Tidak ada catatan.'} Dokumen yang tidak bisa disimpan: perbaiki di file lalu impor ulang.</p>
    <p class="err" id="ipErr"></p>`; };
  const kaki = () => { const n = D.filter(d => d._pilih).length; return `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn" type="button" id="ipLain">Pilih file lain</button><button class="btn primary" type="button" id="ipOk"${n ? '' : ' disabled'}>Simpan ${n} dokumen RAB</button>`; };
  bukaDlg('Pratinjau impor RAB', isi(), kaki(), true);
  const segar = () => { const y = $('#dlgBody').scrollTop; $('#dlgBody').innerHTML = isi(); $('#dlgFoot').innerHTML = kaki(); $('#dlgBody').scrollTop = y; ikat(); };
  const ikat = () => { $('#ipLain').onclick = () => imprPilih(); $('#ipOk').onclick = imprSimpan; };
  $('#dlgBody').onchange = e => { const t = e.target; if (t.id === 'ipAll') { for (const d of D) if (d.status === 'siap') d._pilih = t.checked; segar(); } else if (t.dataset.ip != null) { D[+t.dataset.ip]._pilih = t.checked; segar(); } };
  $('#dlgBody').onclick = e => { const b = e.target.closest('[data-ipb]'); if (b) { const d = D[+b.dataset.ipb]; d._buka = !d._buka; segar(); } };
  ikat();
}
async function imprSimpan() {
  const pilih = IMPR.docs.filter(d => d._pilih); if (!pilih.length) return;
  bukaDlg('Impor RAB dari Excel', imprLoader('simpan', 'Menyimpan') + `<ul class="imp-live" id="ipLive">${pilih.map((d, i) => `<li data-li="${i}"><i></i><span>${esc(d.rabNo || d.projectCode + ' (nomor otomatis)')}</span><em>Menunggu</em></li>`).join('')}</ul>`, '', true);
  $('#dlgBody').onchange = null; $('#dlgBody').onclick = null; imprMaju(3, `${pilih.length} dokumen`, 'simpan');
  const n = pilih.length, li = i => document.querySelector(`[data-li="${i}"]`);
  try {
    const akhir = await aliranXhr('/api/rabdoc/impor-dok/simpan', JSON.stringify({ docs: pilih.map(({ _i, _pilih, _buka, cocok, total, status, pesan, peringatan, baris, ...d }) => d) }), { 'Content-Type': 'application/json' }, o => {
      if (o.tahap === 'simpan') { imprMaju(3 + (o.i / n) * 92, `${o.label} (${o.i + 1} dari ${n})`, 'simpan', `${o.i + 1}/${n}`); const l = li(o.i); if (l) { l.className = 'on'; l.querySelector('em').textContent = 'Menyimpan…'; l.scrollIntoView({ block: 'nearest' }); } }
      else if (o.tahap === 'hasil') { const l = li(o.i); if (l) { l.className = o.ok ? 'done' : 'bad'; l.querySelector('em').textContent = o.ok ? o.kode : o.pesan; } imprMaju(3 + ((o.i + 1) / n) * 92); }
      else if (o.tahap === 'selesai') imprMaju(100, 'Selesai', 'selesai');
    });
    if (!akhir || akhir.tahap !== 'selesai') throw new Error('Penyimpanan terputus. Periksa daftar RAB sebelum mengimpor ulang.');
    await new Promise(r => setTimeout(r, 300));
    const okL = akhir.hasil.filter(h => h.ok), galL = akhir.hasil.filter(h => !h.ok);
    bukaDlg('Impor RAB selesai', `<div class="imp-done"><div class="imp-check ${galL.length && !okL.length ? 'bad' : ''}">${galL.length && !okL.length ? '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7 7 17"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'}</div>
      <h3>${okL.length} dokumen RAB tersimpan${galL.length ? `, ${galL.length} gagal` : ''}</h3><p class="muted">${esc(IMPR.nama)}</p></div>
      ${okL.length ? `<div class="imp-codes">${okL.map(h => `<button class="chip" type="button" data-r="bukaRab" data-k="${esc(h.kode)}">${esc(h.kode)}</button>`).join('')}</div>` : ''}
      ${galL.length ? `<ul class="imp-notes bad">${galL.map(h => `<li><b>${esc(h.label)}</b>: ${esc(h.pesan)}</li>`).join('')}</ul>` : ''}`,
    `<button class="btn primary" type="button" data-close>Tutup</button>`);
    $('#dlgBody').onclick = e => { const b = e.target.closest('[data-r="bukaRab"]'); if (b) { tutupDlg(); location.hash = '#/rab/' + encodeURIComponent(b.dataset.k); } };
    toast(`${okL.length} dokumen RAB diimpor${galL.length ? `, ${galL.length} gagal` : ''}.`, galL.length ? 'warn' : 'sukses');
    await segarkan();
  } catch (e) { toast(e.message, 'galat'); imprPratinjau(); }
}


/* ---------- impor proyek dari Excel/CSV ---------- */
// alur sama dengan impor RAB: pilih file → periksa per baris (NDJSON) → pratinjau & pilih → simpan per proyek (opsional kirim ke Zahir) → ringkasan.
const IPJ = { rows: [], peringatan: [], keZahir: false };
function ipjPilih(pesan) {
  bukaDlg('Impor proyek dari Excel', `<div class="imp-drop" id="ipDrop" tabindex="0" role="button" aria-label="Pilih file Excel atau CSV proyek">
      <div class="imp-ic">${ik('unduh')}</div><b>Tarik file Excel / CSV ke sini</b><span>atau klik untuk memilih file (.xlsx, .csv) — maks. 500 proyek</span>
      <input type="file" id="ipFile" accept=".xlsx,.csv,.txt,text/csv" hidden></div>
    <div class="imp-help"><div><b>Satu baris = satu proyek.</b> Wajib: Nama Proyek, Pelanggan, Tanggal Mulai, Status. Pelanggan, manajer dan status dicocokkan ke master Zahir; proyek induk di file disimpan lebih dulu sehingga sub-proyek bisa menunjuk kodenya. Kode yang sudah ada di CMS tidak diimpor ulang.</div>
      <div class="imp-dl"><a class="btn" href="/api/project/impor/template" download>${ik('unduh')}Template + daftar pelanggan & status</a></div></div>
    <p class="err" id="ipErr">${esc(pesan || '')}</p>`, `<button class="btn ghost" type="button" data-close>Batal</button>`, true);
  const drop = $('#ipDrop'), inp = $('#ipFile');
  drop.onclick = () => inp.click(); drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } };
  inp.onchange = () => inp.files[0] && ipjCek(inp.files[0]);
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); }; drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) ipjCek(f); };
}
async function ipjCek(f) {
  if (!/\.(xlsx|csv|txt)$/i.test(f.name)) return ipjPilih('Format file belum didukung. Pakai .xlsx atau .csv (file .xls lama: simpan ulang sebagai .xlsx).');
  if (f.size > 20 * 1024 * 1024) return ipjPilih('File lebih dari 20 MB.');
  IMPR.nama = f.name; bukaDlg('Impor proyek dari Excel', imprLoader('pcek', 'Memeriksa file'), '', true); imprMaju(2, f.name, 'unggah');
  try {
    let n = 1; const akhir = await aliranXhr('/api/project/impor/cek', f, { 'Content-Type': 'application/octet-stream', 'x-nama-file': encodeURIComponent(f.name) }, o => {
      if (o.tahap === 'baca') { n = Math.max(1, o.n); imprMaju(20, `${o.n} proyek ditemukan`, 'cek'); }
      else if (o.tahap === 'cek') imprMaju(20 + (o.i / n) * 78, `${o.label} (${o.i + 1} dari ${n})`, 'cek', `${o.i + 1}/${n}`);
      else if (o.tahap === 'selesai') imprMaju(100, 'Selesai diperiksa', 'cek', `${n}/${n}`);
    }, p => imprMaju(p * 15, `Mengunggah ${f.name}`, 'unggah', Math.round(p * 100) + '%'));
    if (!akhir || akhir.tahap !== 'selesai') throw new Error(akhir?.error || 'Pemeriksaan tidak selesai. Coba lagi.');
    IPJ.rows = akhir.rows.map((r, i) => ({ ...r, _i: i, _pilih: r.status === 'siap' })); IPJ.peringatan = akhir.peringatan || [];
    setTimeout(ipjPratinjau, 300);
  } catch (e) { ipjPilih(e.message); }
}
function ipjPratinjau() {
  const R = IPJ.rows, siap = R.filter(r => r.status === 'siap'), galat = R.filter(r => r.status !== 'siap'), bisaZ = boleh('project', 'proses') && S.boot?.zahir;
  const isi = () => `
    <div class="imp-sum"><div class="ok"><b>${siap.length}</b><span>proyek siap</span></div><div class="${galat.length ? 'bad' : ''}"><b>${galat.length}</b><span>tidak bisa disimpan</span></div><div><b>${siap.filter(r => r.data.isParent).length}</b><span>proyek induk</span></div><div><b>${esc(rpPendek(siap.reduce((s, r) => s + N(r.data.contractValue), 0)))}</b><span>nilai kontrak</span></div></div>
    <div class="tbl-wrap imp-tbl"><table class="tbl"><thead><tr><th><input type="checkbox" id="ipAll" aria-label="Pilih semua proyek siap"${siap.length && siap.every(r => r._pilih) ? ' checked' : ''}></th><th>Baris</th><th>Kode</th><th>Nama proyek</th><th>Pelanggan</th><th>Mulai</th><th>Status</th><th class="num">Nilai kontrak</th><th class="num">Estimasi biaya</th><th>Hasil cek</th></tr></thead><tbody>
    ${R.map(r => { const d = r.data; return `<tr class="${r.status !== 'siap' ? 'x' : ''}"><td><input type="checkbox" data-ip="${r._i}"${r._pilih ? ' checked' : ''}${r.status !== 'siap' ? ' disabled' : ''} aria-label="Pilih ${esc(d.projectCode || d.projectName)}"></td>
      <td class="muted">${r.baris}</td><td>${d.projectCode ? `<b>${esc(d.projectCode)}</b>` : '<span class="muted">(otomatis)</span>'}</td>
      <td>${d.parentCode ? `<span class="muted small">${esc(d.parentCode)} ›</span> ` : ''}${esc(d.projectName)}${d.isParent ? ' <span class="imp-badge g">Induk</span>' : ''}</td><td>${esc(d.customer)}</td><td>${esc(d.startDate ? tgl(d.startDate) : '')}</td><td>${esc(d.status)}</td>
      <td class="num">${esc(rp(d.contractValue))}</td><td class="num">${esc(rp(d.budget))}</td>
      <td>${r.status === 'siap' ? `<span class="imp-badge ${r.peringatan.length ? 'w' : 'g'}">${r.peringatan.length ? 'Siap · catatan' : 'Siap'}</span>${r.peringatan.length ? `<div class="imp-why">${esc(r.peringatan.join(' '))}</div>` : ''}` : `<span class="imp-badge r">Tidak bisa disimpan</span><div class="imp-why">${esc(r.pesan)}</div>`}</td></tr>`; }).join('')}
    </tbody></table></div>
    ${IPJ.peringatan.length ? `<details class="imp-gen"><summary>${IPJ.peringatan.length} catatan saat membaca file</summary><ul class="imp-notes">${IPJ.peringatan.map(p => `<li>${esc(p)}</li>`).join('')}</ul></details>` : ''}
    ${bisaZ ? `<label class="chk" style="margin-top:12px"><input type="checkbox" id="ipZ"${IPJ.keZahir ? ' checked' : ''}><span>Kirim juga ke Zahir (proyek dibuat di Zahir setelah tersimpan di CMS)</span></label>` : ''}
    <p class="muted small" style="margin:10px 0 0">${esc(IMPR.nama)} · Proyek yang tidak bisa disimpan: perbaiki di file lalu impor ulang.</p><p class="err" id="ipErr"></p>`;
  const kaki = () => { const n = R.filter(r => r._pilih).length; return `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn" type="button" id="ipLain">Pilih file lain</button><button class="btn primary" type="button" id="ipOk"${n ? '' : ' disabled'}>Simpan ${n} proyek</button>`; };
  bukaDlg('Pratinjau impor proyek', isi(), kaki(), true);
  const segar = () => { const y = $('#dlgBody').scrollTop; $('#dlgBody').innerHTML = isi(); $('#dlgFoot').innerHTML = kaki(); $('#dlgBody').scrollTop = y; ikat(); };
  const ikat = () => { $('#ipLain').onclick = () => ipjPilih(); $('#ipOk').onclick = ipjSimpan; };
  $('#dlgBody').onchange = e => { const t = e.target; if (t.id === 'ipZ') IPJ.keZahir = t.checked; else if (t.id === 'ipAll') { for (const r of R) if (r.status === 'siap') r._pilih = t.checked; segar(); } else if (t.dataset.ip != null) { R[+t.dataset.ip]._pilih = t.checked; segar(); } };
  $('#dlgBody').onclick = null; ikat();
}
async function ipjSimpan() {
  const pilih = IPJ.rows.filter(r => r._pilih); if (!pilih.length) return;
  const keZ = IPJ.keZahir && boleh('project', 'proses') && S.boot?.zahir;
  if (keZ) { try { await denganZahir(() => api('/api/project/impor/zahir', { body: {} })); } catch (e) { const er = $('#ipErr'); if (er) er.textContent = e.message; return; } }
  bukaDlg('Impor proyek dari Excel', imprLoader('psimpan', 'Menyimpan') + `<ul class="imp-live" id="ipLive">${pilih.map((r, i) => `<li data-li="${i}"><i></i><span>${esc(r.data.projectCode || r.data.projectName)}</span><em>Menunggu</em></li>`).join('')}</ul>`, '', true);
  $('#dlgBody').onchange = null; $('#dlgBody').onclick = null; imprMaju(3, `${pilih.length} proyek`, 'simpan');
  const n = pilih.length, li = i => document.querySelector(`[data-li="${i}"]`); let k = 0;
  try {
    const akhir = await aliranXhr('/api/project/impor/simpan', JSON.stringify({ keZahir: !!keZ, rows: pilih.map(r => r.data) }), { 'Content-Type': 'application/json' }, o => {
      if (o.tahap === 'simpan') { imprMaju(3 + (k / n) * 92, `${o.label} (${k + 1} dari ${n})`, 'simpan', `${k + 1}/${n}`); const l = li(o.i); if (l) { l.className = 'on'; l.querySelector('em').textContent = keZ ? 'Menyimpan & mengirim…' : 'Menyimpan…'; l.scrollIntoView({ block: 'nearest' }); } }
      else if (o.tahap === 'hasil') { k++; const l = li(o.i); if (l) { l.className = o.ok ? (o.zahirGagal ? 'warn done' : 'done') : 'bad'; l.querySelector('em').textContent = o.ok ? o.kode + (o.zahir ? ' · ' + o.zahir : '') + (o.zahirGagal ? ' · Zahir gagal: ' + o.zahirGagal : '') : o.pesan; } imprMaju(3 + (k / n) * 92); }
      else if (o.tahap === 'selesai') imprMaju(100, 'Selesai', 'selesai');
    });
    if (!akhir || akhir.tahap !== 'selesai') throw new Error('Penyimpanan terputus. Periksa daftar proyek sebelum mengimpor ulang.');
    await new Promise(r => setTimeout(r, 300));
    const okL = akhir.hasil.filter(h => h.ok), galL = akhir.hasil.filter(h => !h.ok), zG = okL.filter(h => h.zahirGagal);
    bukaDlg('Impor proyek selesai', `<div class="imp-done"><div class="imp-check ${galL.length && !okL.length ? 'bad' : ''}">${galL.length && !okL.length ? '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7 7 17"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'}</div>
      <h3>${okL.length} proyek tersimpan${galL.length ? `, ${galL.length} gagal` : ''}</h3><p class="muted">${esc(IMPR.nama)}${keZ ? ` · ${okL.length - zG.length} terkirim ke Zahir` : ''}</p></div>
      ${okL.length ? `<div class="imp-codes">${okL.map(h => `<span class="chip">${esc(h.kode)}</span>`).join('')}</div>` : ''}
      ${zG.length ? `<ul class="imp-notes">${zG.map(h => `<li><b>${esc(h.kode)}</b>: tersimpan di CMS, gagal dikirim ke Zahir — ${esc(h.zahirGagal)}. Kirim ulang dari daftar proyek.</li>`).join('')}</ul>` : ''}
      ${galL.length ? `<ul class="imp-notes bad">${galL.map(h => `<li><b>${esc(h.label)}</b>: ${esc(h.pesan)}</li>`).join('')}</ul>` : ''}`,
    `<button class="btn primary" type="button" data-close>Tutup</button>`);
    toast(`${okL.length} proyek diimpor${galL.length ? `, ${galL.length} gagal` : ''}.`, galL.length || zG.length ? 'warn' : 'sukses');
    await segarkan();
  } catch (e) { toast(e.message, 'galat'); ipjPratinjau(); }
}


// ---------- Lacak barang: satu barang ada di RAB, PR, PO, penerimaan dan pemakaian mana saja ----------
const JJ = { data: null, jenis: '', proyek: '' };
const jq = v => (Math.round(N(v) * 10000) / 10000).toLocaleString('id-ID', { maximumFractionDigits: 4 });
function pilihLacak() {
  const brg = [...new Map((S.rows.inventory || []).map(r => [String(r.material || '').toLowerCase(), r])).values()].filter(r => r.material).sort((a, b) => a.material.localeCompare(b.material));
  bukaDlg('Lacak barang', `<label class="fld"><span>Barang</span><input id="jjCari" list="jjDaftar" placeholder="Ketik nama atau kode barang" autocomplete="off"></label>
    <datalist id="jjDaftar">${brg.map(r => `<option value="${esc(r.material)}">${esc(r.itemCode || '')}</option>`).join('')}</datalist>
    <p class="muted small">Menampilkan semua transaksi barang ini: anggaran RAB, PR, PO, penerimaan dan pemakaian proyek.</p>`,
    `<button class="btn" type="button" onclick="tutupDlg()">Batal</button><button class="btn primary" type="button" id="jjGo">Lacak</button>`);
  const go = () => { const v = $('#jjCari').value.trim(); if (!v) return toast('Pilih barang dulu.', 'err'); const r = brg.find(x => x.material.toLowerCase() === v.toLowerCase() || String(x.itemCode || '').toLowerCase() === v.toLowerCase()); dlgJejak(r ? r.material : v, r ? r.itemCode : ''); };
  $('#jjGo').onclick = go; $('#jjCari').onkeydown = e => { if (e.key === 'Enter') go(); }; setTimeout(() => $('#jjCari').focus(), 30);
}
async function dlgJejak(material, kode, proyek = '') {
  JJ.jenis = ''; JJ.proyek = proyek;
  bukaDlg('Lacak barang', `<div class="jj-muat"><span class="spin"></span>Mengumpulkan transaksi ${esc(material || kode)}…</div>`, '', true); dlg.classList.add('dlg-jj');
  try {
    JJ.data = await api(`/api/stok/jejak?material=${encodeURIComponent(material || '')}&kode=${encodeURIComponent(kode || '')}&proyek=${encodeURIComponent(proyek)}`);
  } catch (e) { $('#dlgBody').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  gambarJejak();
}
const JJ_TAHAP = [['RAB', 'Anggaran RAB', 'rab'], ['PR', 'Diminta (PR)', 'procurement'], ['PO', 'Sudah PO', 'po'], ['Penerimaan', 'Diterima', 'inventory'], ['Pemakaian', 'Dipakai proyek', 'site']];
function gambarJejak() {
  const d = JJ.data, k = d.ringkas, sat = esc(k.satuan || '');
  const proyekAda = [...new Set(d.baris.map(x => x.proyek).filter(Boolean))].sort();
  const pct = (a, b) => b > 0 ? Math.min(100, Math.round(a / b * 100)) : 0;
  const nilai = { RAB: k.rab, PR: k.pr, PO: k.po, Penerimaan: k.diterima, Pemakaian: k.dipakai };
  const dasar = { RAB: [k.rab, k.rab, ''], PR: [k.pr, k.rab, 'dari RAB'], PO: [k.po, k.pr, 'dari PR'], Penerimaan: [k.diterima, k.po, 'dari PO'], Pemakaian: [k.dipakai, k.diterima, 'dari diterima'] };
  const cnt = j => d.baris.filter(x => x.jenis === j).length;
  const baris = d.baris.filter(x => !JJ.jenis || x.jenis === JJ.jenis);
  const sisa = [];
  if (k.rab > 0 && k.pr > k.rab) sisa.push(['merah', `PR melebihi RAB <b>${jq(k.pr - k.rab)} ${sat}</b>`]);
  if (k.prBelumPo > 0) sisa.push(['kuning', `<b>${jq(k.prBelumPo)} ${sat}</b> masih di PR, belum dibuat PO`]);
  if (k.poBelumDiterima > 0) sisa.push(['biru', `<b>${jq(k.poBelumDiterima)} ${sat}</b> sudah PO, menunggu diterima`]);
  if (k.rab > 0 && k.pr < k.rab) sisa.push(['abu', `<b>${jq(k.rab - k.pr)} ${sat}</b> anggaran belum diminta`]);
  // kelompokkan per tanggal untuk linimasa
  const grup = []; for (const x of baris) { const g = grup[grup.length - 1]; if (g && g.t === x.tanggal) g.isi.push(x); else grup.push({ t: x.tanggal, isi: [x] }); }
  const ikJ = j => ik((JJ_TAHAP.find(t => t[0] === j) || [])[2] || 'stok');
  $('#dlgTitle').textContent = 'Lacak barang';
  $('#dlgBody').innerHTML = `<div class="jj">
    <header class="jj-kepala">
      <div class="jj-id"><span class="jj-ikon">${ik('inventory')}</span><div><h3>${esc(d.material || d.kode)}</h3>
        <div class="jj-meta">${d.kode ? `<span class="jj-kode">${esc(d.kode)}</span>` : ''}<span>${d.baris.length} transaksi</span>${proyekAda.length ? `<span>${proyekAda.length} proyek</span>` : ''}</div></div></div>
      <a class="btn small ghost" href="#/reports/jejak" onclick="tutupDlg()" title="Semua barang dalam satu laporan">${ik('reports')}Laporan semua barang</a>
      <label class="jj-filter"><select id="jjProyek" aria-label="Filter proyek"><option value="">Semua proyek</option>${proyekAda.concat(JJ.proyek && !proyekAda.includes(JJ.proyek) ? [JJ.proyek] : []).map(p => `<option value="${esc(p)}"${p === JJ.proyek ? ' selected' : ''}>${esc(p)}${namaProyek(p) ? ' — ' + esc(namaProyek(p)) : ''}</option>`).join('')}</select></label>
    </header>
    <div class="jj-atas">
      <ol class="jj-alur" aria-label="Alur barang">${JJ_TAHAP.map(([j, l]) => { const [a, b, ket] = dasar[j], p = j === 'RAB' ? (k.rab > 0 ? 100 : 0) : pct(a, b), aktif = N(nilai[j]) > 0;
        return `<li class="jj-t jj-${j.toLowerCase()}${aktif ? ' isi' : ''}${JJ.jenis === j ? ' on' : ''}" data-jj="${j}" tabindex="0" role="button" aria-pressed="${JJ.jenis === j}">
          <span class="jj-dot">${ik((JJ_TAHAP.find(t => t[0] === j))[2])}</span>
          <span class="jj-l">${l}</span><span class="jj-v"><b>${jq(nilai[j])}</b> ${sat}</span>
          <span class="jj-bar"><i style="width:${p}%"></i></span><span class="jj-p">${ket && b > 0 ? `${p}% ${ket}` : j === 'RAB' ? (k.rab > 0 ? 'batas anggaran' : 'tidak ada di RAB') : '&nbsp;'}</span></li>`; }).join('')}</ol>
      <aside class="jj-stok"><span class="jj-l">Stok sekarang</span><span class="jj-v"><b>${jq(k.stok)}</b> ${sat}</span>
        ${k.gudang.length ? `<ul>${k.gudang.slice(0, 4).map(g => `<li><span>${esc(g.gudang || '-')}</span><b>${jq(g.qty)}</b></li>`).join('')}${k.gudang.length > 4 ? `<li class="muted">+${k.gudang.length - 4} gudang lain</li>` : ''}</ul>` : '<p class="muted small">Belum ada di gudang mana pun</p>'}</aside>
    </div>
    ${sisa.length ? `<div class="jj-sisa">${sisa.map(([w, t]) => `<span class="jj-chip ${w}">${t}</span>`).join('')}</div>` : (d.baris.length ? `<div class="jj-sisa"><span class="jj-chip hijau">${ik('sukses')}Semua permintaan sudah PO dan diterima</span></div>` : '')}
    <div class="jj-seg" role="tablist"><button type="button" role="tab" data-jj="" class="${JJ.jenis ? '' : 'on'}">Semua<small>${d.baris.length}</small></button>${JJ_TAHAP.map(([j]) => `<button type="button" role="tab" data-jj="${j}" class="${JJ.jenis === j ? 'on' : ''}"${cnt(j) ? '' : ' disabled'}>${j}<small>${cnt(j)}</small></button>`).join('')}</div>
    ${grup.length ? `<div class="jj-lini">${grup.map(g => `<section><h4>${g.t ? tgl(g.t) : 'Tanpa tanggal'}</h4>${g.isi.map(x => `
      <article class="jj-item jj-${x.jenis.toLowerCase()}${x.mati ? ' mati' : ''}">
        <span class="jj-dot kecil">${ikJ(x.jenis)}</span>
        <div class="jj-isi"><div class="jj-baris1"><span class="jj-jenis">${esc(x.jenis)}</span><b class="jj-no">${esc(x.nomor || '')}</b>${x.status ? pill(x.status) : ''}</div>
          <div class="jj-baris2">${[x.proyek ? esc(x.proyek) + (namaProyek(x.proyek) ? ' · ' + esc(namaProyek(x.proyek)) : '') : '', x.gudang ? esc(x.gudang) : '', x.ket ? esc(x.ket) : ''].filter(Boolean).map(t => `<span>${t}</span>`).join('')}</div></div>
        <div class="jj-qty"><b>${jq(x.qty)}</b><span>${esc(x.satuan || '')}</span></div>
      </article>`).join('')}</section>`).join('')}</div>`
    : `<div class="jj-kosong">${ik('cari')}<p>${d.baris.length ? 'Tidak ada transaksi jenis ini.' : 'Barang ini belum muncul di RAB, PR, PO, penerimaan maupun pemakaian.'}</p></div>`}
  </div>`;
  $('#dlgBody').querySelectorAll('[data-jj]').forEach(b => { const f = () => { if (b.disabled) return; JJ.jenis = JJ.jenis === b.dataset.jj && b.tagName === 'LI' ? '' : b.dataset.jj; gambarJejak(); }; b.onclick = f; b.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); f(); } }; });
  $('#jjProyek').onchange = e => dlgJejak(d.material, d.kode, e.target.value);
}

// ---------- Lihat password: tombol mata di setiap kolom password (login awal, Masuk Zahir, pengguna, ganti password) ----------
const MATA = { buka: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>', tutup: '<path d="M3 3l18 18M10.6 6a9.6 9.6 0 0 1 1.4-.1c6 0 9.5 6.1 9.5 6.1a16 16 0 0 1-2.6 3.3M6.6 6.7C4 8.4 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.6 0 3-.4 4.2-1.1"/><path d="M9.9 9.9a2.8 2.8 0 0 0 4.1 3.9"/>' };
function pasangMata(root = document) {
  root.querySelectorAll('input[type="password"]:not([data-mata])').forEach(inp => {
    inp.dataset.mata = '1';
    const w = document.createElement('span'); w.className = 'pw-wrap';
    inp.parentNode.insertBefore(w, inp); w.appendChild(inp);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pw-mata'; b.tabIndex = 0;
    const atur = lihat => { inp.type = lihat ? 'text' : 'password'; b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${lihat ? MATA.tutup : MATA.buka}</svg>`; b.title = lihat ? 'Sembunyikan password' : 'Lihat password'; b.setAttribute('aria-label', b.title); b.setAttribute('aria-pressed', lihat); };
    atur(false);
    b.addEventListener('mousedown', e => e.preventDefault());   // kursor tetap di kolom password
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); atur(inp.type === 'password'); inp.focus(); try { const n = inp.value.length; inp.setSelectionRange(n, n); } catch { } });
    inp.form?.addEventListener('submit', () => atur(false));    // kembali tersembunyi saat dikirim
    w.appendChild(b);
  });
}
pasangMata();
new MutationObserver(ms => { if (ms.some(m => m.addedNodes.length)) pasangMata(); }).observe(document.body, { childList: true, subtree: true });


// ---------- Rekap proyek induk: anggaran, RAB, PO, actual dan sisa semua sub-proyek ----------
async function dlgRekapInduk(kode) {
  bukaDlg('Rekap proyek induk', `<div class="jj-muat"><span class="spin"></span>Menghitung sub-proyek ${esc(kode)}…</div>`, '', true); dlg.classList.add('dlg-jj');
  let d; try { d = await api('/api/project/' + encodeURIComponent(kode) + '/rekap'); } catch (e) { $('#dlgBody').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const t = d.total, pct = v => `${Math.round(v)}%`;
  const bar = (a, b) => { const p = b > 0 ? Math.min(100, a / b * 100) : 0; return `<span class="rk-bar${p >= 100 ? ' lebih' : p >= 80 ? ' awas' : ''}"><i style="width:${p}%"></i></span>`; };
  $('#dlgBody').innerHTML = `<div class="rk">
    <header class="jj-kepala"><div class="jj-id"><span class="jj-ikon">${ik('project')}</span><div><h3>${esc(d.induk.nama)}</h3>
      <div class="jj-meta"><span class="jj-kode">${esc(d.induk.kode)}</span><span>${d.subProyek} sub-proyek</span>${d.induk.pelanggan ? `<span>${esc(d.induk.pelanggan)}</span>` : ''}</div></div></div></header>
    <div class="rk-kartu">
      <div><span>Nilai kontrak</span><b>${rp(t.kontrak)}</b>${t.subKontrak && t.subKontrak !== t.kontrak ? `<small>sub-proyek ${rp(t.subKontrak)}</small>` : ''}</div>
      <div class="${t.lebihAnggaran ? 'minus' : ''}"><span>Estimasi biaya</span><b>${rp(t.budget)}</b>${t.subBudget && t.subBudget !== t.budget ? `<small>${t.lebihAnggaran ? `sub-proyek ${rp(t.subBudget)}, lebih ${rp(t.lebihAnggaran)}` : `sub-proyek ${rp(t.subBudget)}`}</small>` : ''}</div>
      <div><span>Total RAB</span><b>${rp(t.rab)}</b></div>
      <div><span>Komitmen PO</span><b>${rp(t.committed)}</b></div>
      <div><span>Actual</span><b>${rp(t.actual)}</b></div>
      <div class="${t.sisa < 0 ? 'minus' : ''}"><span>Sisa anggaran</span><b>${rp(t.sisa)}</b><small>${pct(t.pctPakai)} terpakai</small></div>
    </div>
    ${d.baris.length ? `<div class="tbl-wrap"><table class="tbl rk-tbl"><thead><tr><th>Proyek</th><th class="num">Kontrak</th><th class="num">Estimasi biaya</th><th class="num">RAB</th><th class="num">PO</th><th class="num">Actual</th><th class="num">Sisa</th><th>Pemakaian</th><th class="num">Progres</th></tr></thead><tbody>
      ${d.baris.map(x => `<tr><td class="rk-pj" style="padding-left:${12 + x.tingkat * 18}px">${x.tingkat ? '<span class="muted">↳ </span>' : ''}<b>${esc(x.kode)}</b>${x.isParent ? ' <span class="pill info">Induk</span>' : ''}<span class="sub">${esc(x.nama)} · ${x.rabDok} RAB</span></td>
        <td class="num">${rp(x.kontrak)}</td><td class="num">${rp(x.budget)}</td><td class="num">${rp(x.rab)}</td><td class="num">${rp(x.committed)}</td><td class="num">${rp(x.actual)}</td><td class="num${x.sisa < 0 ? ' bad' : ''}">${rp(x.sisa)}</td>
        <td>${bar(x.committed + x.actual, x.budget)}</td><td class="num">${pct(x.progres)}</td></tr>`).join('')}
      </tbody><tfoot><tr><td><b>Total</b><span class="sub">kontrak & estimasi: angka induk</span></td><td class="num">${rp(t.kontrak)}</td><td class="num">${rp(t.budget)}</td><td class="num">${rp(t.rab)}</td><td class="num">${rp(t.committed)}</td><td class="num">${rp(t.actual)}</td><td class="num${t.sisa < 0 ? ' bad' : ''}">${rp(t.sisa)}</td><td>${bar(t.committed + t.actual, t.budget)}</td><td></td></tr></tfoot></table></div>`
    : `<div class="jj-kosong">${ik('project')}<p>Belum ada sub-proyek di bawah ${esc(d.induk.kode)}. Tambahkan lewat tombol "Sub" di daftar proyek.</p></div>`}
  </div>`;
}


// ---------- Kelompok produk & produk baru: dibuat dari CMS lalu dikirim ke Zahir ----------
// akun wajib per saklar, sama seperti form Kelompok Produk Zahir (validasi juga dilakukan server)
const AKUN_KEL = [
  ['stok', 'Kontrol stok untuk produk dalam kelompok ini', 'Stok barang dilacak per gudang dan muncul di Inventory', [['inventory', 'Akun Persediaan'], ['partial_deliveries', 'Akun Pengiriman Barang'], ['partial_receipts', 'Akun Penerimaan Barang']]],
  ['beli', 'Saya membeli produk dalam kelompok ini', 'Dipakai di PR, PO dan faktur pembelian', [['cogs', 'Akun COGS'], ['purchases_return', 'Akun Retur Pembelian']]],
  ['jual', 'Saya menjual produk dalam kelompok ini', 'Dipakai di faktur penjualan', [['sales', 'Akun Penjualan'], ['sales_return', 'Akun Retur Penjualan']]],
];
const kelKurang = k => AKUN_KEL.filter(([sw]) => k.data[sw]).flatMap(x => x[3]).filter(([key]) => !k.data.akun?.[key]?.id).map(x => x[1]);
const kelSifat = k => [k.data.stok && 'Kontrol stok', k.data.beli && 'Dibeli', k.data.jual && 'Dijual'].filter(Boolean).join(' · ') || 'Tanpa saklar';
async function dlgKelompok(selesai) {
  const [akun, kel] = await Promise.all([master('akun'), master('kelompok', true)]); const det = akun.filter(a => !a.data.induk);
  const label = a => `${a.kode} — ${a.nama}`;
  bukaDlg('Kelompok produk baru', `<div class="fk">
    <label class="f fk-nama"><span>Nama kelompok <i>*</i></span><input id="kgNama" maxlength="120" placeholder="mis. Besi & Baja" autocomplete="off"><em class="fk-err" data-g="nama"></em></label>
    ${kel.length ? `<label class="f fk-salin"><span>Salin akun dari kelompok</span><select id="kgSalin"><option value="">— isi sendiri —</option>${kel.map(k => `<option value="${esc(k.zid)}">${esc(k.nama)} · ${esc(kelSifat(k))}</option>`).join('')}</select></label>` : ''}
    <em class="fk-err" data-g="saklar"></em>
    ${AKUN_KEL.map(([sw, judul, ket, list]) => `<section class="fk-sec on" data-s="${sw}">
      <label class="fk-tog"><input type="checkbox" class="switch" data-sw="${sw}" checked><span><b>${judul}</b><small>${ket}</small></span></label>
      <div class="fk-akun">${list.map(([key, l]) => `<label class="f"><span>${l} <i>*</i></span><input data-akun="${key}" list="dl-kak" placeholder="Ketik kode atau nama akun" autocomplete="off"><small class="fk-nm" data-nm="${key}"></small><em class="fk-err" data-g="${key}"></em></label>`).join('')}</div>
    </section>`).join('')}
    <label class="fk-tog fk-aktif"><input type="checkbox" class="switch" id="kgAktif" checked><span><b>Aktif</b></span></label>
    <datalist id="dl-kak">${det.map(a => `<option value="${esc(a.kode)}">${esc(a.nama)}</option>`).join('')}</datalist>
    ${det.length ? '' : '<p class="hint warn">Daftar akun Zahir belum disinkronkan. Buka Integrasi Zahir lalu sinkronkan "Akun".</p>'}
    <p class="err" id="kgErr"></p></div>`,
    `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="kgOk">${ik('zahir')}Simpan ke Zahir</button>`);
  const bd = $('#dlgBody');
  const cariAkun = v => { v = String(v || '').trim().toLowerCase(); return v ? det.find(a => a.kode.toLowerCase() === v || a.nama.toLowerCase() === v || label(a).toLowerCase() === v) : null; };
  const nm = inp => { const a = cariAkun(inp.value), el = bd.querySelector(`[data-nm="${inp.dataset.akun}"]`); el.textContent = a ? a.nama : inp.value.trim() ? 'Akun tidak ditemukan' : ''; el.classList.toggle('bad', !a && !!inp.value.trim()); };
  const tandai = (g = {}) => { bd.querySelectorAll('[data-g]').forEach(el => { el.textContent = g[el.dataset.g] || ''; el.closest('label')?.classList.toggle('salah', !!g[el.dataset.g]); }); };
  const bersih = el => { const l = el.closest('label'); if (!l) return; l.classList.remove('salah'); const g = l.querySelector('[data-g]'); if (g) g.textContent = ''; };
  bd.oninput = e => { if (e.target.dataset.akun) { nm(e.target); bersih(e.target); } if (e.target.id === 'kgNama') bersih(e.target); };
  bd.onchange = e => {
    if (e.target.dataset.sw) { e.target.closest('.fk-sec').classList.toggle('on', e.target.checked); bd.querySelector('[data-g="saklar"]').textContent = ''; }
    if (e.target.id === 'kgSalin') { const k = kel.find(x => x.zid === e.target.value); if (!k) return;
      for (const [sw] of AKUN_KEL) { const c = bd.querySelector(`[data-sw="${sw}"]`); c.checked = !!k.data[sw]; c.closest('.fk-sec').classList.toggle('on', c.checked); }
      bd.querySelectorAll('[data-akun]').forEach(i => { const a = k.data.akun?.[i.dataset.akun]; i.value = a ? (det.find(x => x.zid === a.id)?.kode || a.code || '') : ''; nm(i); }); tandai({}); $('#kgErr').textContent = ''; }
  };
  setTimeout(() => $('#kgNama').focus(), 30);
  $('#kgOk').onclick = async () => {
    const btn = $('#kgOk'); $('#kgErr').textContent = '';
    const body = { nama: $('#kgNama').value.trim(), aktif: $('#kgAktif').checked, akun: {} }; const g = {};
    for (const [sw, , , list] of AKUN_KEL) { body[sw] = bd.querySelector(`[data-sw="${sw}"]`).checked; if (!body[sw]) continue;
      for (const [key, l] of list) { const inp = bd.querySelector(`[data-akun="${key}"]`), a = cariAkun(inp.value); if (!inp.value.trim()) g[key] = `${l} wajib diisi.`; else if (!a) g[key] = `Akun "${inp.value.trim()}" tidak ditemukan.`; else body.akun[key] = a.kode; } }
    if (!body.nama) g.nama = 'Nama kelompok wajib diisi.';
    if (!body.stok && !body.beli && !body.jual) g.saklar = 'Nyalakan minimal satu saklar.';
    tandai(g);
    if (Object.keys(g).length) { $('#kgErr').textContent = `Belum lengkap: ${Object.keys(g).length} isian perlu diperbaiki.`; bd.querySelector('.salah input, .salah select')?.focus(); return; }
    busy(btn, true, 'Mengirim ke Zahir…');
    try { const r = await denganZahir(() => api('/api/zahir/kelompok', { body })); delete MASTER.kelompok; toast(r.pesan);
      if (selesai) return selesai(r.kelompok); tutupDlg(); }
    catch (x) { if (!$('#kgErr')) return toast(x.message, 'galat'); tandai(x.j?.galat || {}); $('#kgErr').textContent = x.message; busy(btn, false); }
  };
}
async function dlgProduk(awal = {}) {
  const [kel, sat, ven] = await Promise.all([master('kelompok', true), master('satuan'), sumber('@vendor')]); const kelAktif = kel.filter(k => k.data.aktif !== false);
  const opsi = (arr, v, f = x => x.nama) => arr.map(x => `<option value="${esc(x.zid)}"${x.zid === v ? ' selected' : ''}>${esc(f(x))}</option>`).join('');
  bukaDlg('Produk baru', `<div class="fk fp">
    <label class="f fk-nama"><span>Nama produk <i>*</i></span><input id="pdNama" maxlength="200" value="${esc(awal.nama || '')}" autocomplete="off"><em class="fk-err" data-g="nama"></em></label>
    <div class="fp-grid">
      <label class="f"><span>Kode produk</span><input id="pdKode" maxlength="120" placeholder="Kosongkan: dibuat otomatis oleh Zahir"><em class="fk-err" data-g="kode"></em></label>
      <label class="f"><span>Satuan dasar <i>*</i></span><select id="pdSat"><option value="">— pilih satuan —</option>${opsi(sat, '', x => x.kode && x.kode !== x.nama ? `${x.nama} (${x.kode})` : x.nama)}</select><em class="fk-err" data-g="satuan"></em></label>
      <div class="f"><span>Kelompok produk <i>*</i></span><div class="pick"><select id="pdKel"><option value="">— pilih kelompok —</option>${opsi(kelAktif, awal.kelompok || '')}</select>${boleh('inventory', 'tambah') ? `<button type="button" class="btn ghost small" id="pdKelBaru" title="Buat kelompok produk baru">${ik('plus')}Baru</button>` : ''}</div><div id="pdKelInfo" class="fp-kel"></div><em class="fk-err" data-g="kelompok"></em></div>
      <label class="f"><span>Satuan laporan</span><select id="pdSatL"><option value="">Sama dengan satuan dasar</option>${opsi(sat, '')}</select><em class="fk-err" data-g="satuanLaporan"></em></label>
      <label class="f"><span>Harga jual</span><input id="pdJual" type="number" min="0" step="any" placeholder="0"><em class="fk-err" data-g="hargaJual"></em></label>
      <label class="f"><span>Harga beli</span><input id="pdBeli" type="number" min="0" step="any" placeholder="0"><em class="fk-err" data-g="hargaBeli"></em></label>
      <label class="f"><span>Pemasok utama</span><input id="pdPem" list="dl-ppem" placeholder="Ketik nama pemasok" autocomplete="off"><em class="fk-err" data-g="pemasok"></em></label>
      <label class="f"><span>Stok minimum</span><input id="pdMin" type="number" min="0" step="any" placeholder="0"><em class="fk-err" data-g="minStok"></em></label>
    </div>
    <datalist id="dl-ppem">${ven.map(o => `<option value="${esc(o.v)}">${esc(o.l || '')}</option>`).join('')}</datalist>
    ${kel.length ? '' : '<p class="hint warn">Kelompok produk Zahir belum disinkronkan. Klik "Sinkronkan barang & gudang Zahir" atau buat kelompok baru.</p>'}
    <p class="muted small">Saklar stok/beli/jual dan akun produk mengikuti kelompoknya. Pajak penjualan dan pembelian diatur di Zahir.</p>
    <p class="err" id="pdErr"></p></div>`,
    `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="pdOk">${ik('zahir')}Simpan ke Zahir</button>`, true);
  const bd = $('#dlgBody');
  const tandai = (g = {}) => bd.querySelectorAll('[data-g]').forEach(el => { el.textContent = g[el.dataset.g] || ''; el.closest('.f')?.classList.toggle('salah', !!g[el.dataset.g]); });
  const info = () => { const k = kel.find(x => x.zid === $('#pdKel').value), el = $('#pdKelInfo'); if (!k) { el.innerHTML = ''; return; }
    const kurang = kelKurang(k);
    el.innerHTML = `<span class="pill ${k.data.stok ? 'info' : ''}">${esc(kelSifat(k))}</span>${kurang.length ? `<span class="fp-kurang">${ik('peringatan')}Akun belum lengkap: ${esc(kurang.join(', '))}</span>` : '<span class="fp-ok">Akun lengkap</span>'}`; };
  bd.onchange = e => { if (e.target.id === 'pdKel') { info(); e.target.closest('.f').classList.remove('salah'); } };
  bd.oninput = e => { const f = e.target.closest('.f'); if (!f) return; f.classList.remove('salah'); const g = f.querySelector('[data-g]'); if (g) g.textContent = ''; };
  info(); setTimeout(() => $('#pdNama').focus(), 30);
  // simpan isian lalu buka form kelompok; setelah kelompok dibuat, kembali ke form produk dengan kelompok terpilih
  $('#pdKelBaru')?.addEventListener('click', () => { const nama = $('#pdNama').value; dlgKelompok(k => dlgProduk({ nama, kelompok: k.zid })); });
  $('#pdOk').onclick = async () => {
    const btn = $('#pdOk'); $('#pdErr').textContent = ''; const v = id => $('#' + id).value.trim();
    const satuan = sat.find(x => x.zid === v('pdSat')), satL = sat.find(x => x.zid === v('pdSatL')), k = kel.find(x => x.zid === v('pdKel'));
    const body = { nama: v('pdNama'), kode: v('pdKode'), satuan: satuan?.zid || '', satuanLaporan: satL?.zid || '', kelompok: k?.zid || '', hargaJual: v('pdJual'), hargaBeli: v('pdBeli'), pemasok: v('pdPem'), minStok: v('pdMin') };
    const g = {}; if (!body.nama) g.nama = 'Nama produk wajib diisi.'; if (!satuan) g.satuan = 'Satuan dasar wajib dipilih.';
    if (!k) g.kelompok = 'Kelompok produk wajib dipilih.'; else { const kurang = kelKurang(k); if (kurang.length) g.kelompok = 'Kelompok ini belum lengkap. Lengkapi akunnya di Zahir (Data Lain → Kelompok Produk) lalu sinkronkan, atau pilih/buat kelompok lain.'; }
    if (body.pemasok && !ven.some(o => o.v.toLowerCase() === body.pemasok.toLowerCase())) g.pemasok = 'Pilih pemasok dari daftar kontak Zahir.';
    tandai(g); if (Object.keys(g).length) { $('#pdErr').textContent = `Belum lengkap: ${Object.keys(g).length} isian perlu diperbaiki.`; return; }
    busy(btn, true, 'Mengirim ke Zahir…');
    try { const r = await denganZahir(() => api('/api/zahir/produk', { body })); delete MASTER.barang; delete S.rows.inventory; toast(r.pesan); tutupDlg(); if (HAL === 'inventory') await pgModul('inventory'); }
    catch (x) { if (!$('#pdErr')) return toast(x.message, 'galat'); tandai(x.j?.galat || {}); $('#pdErr').textContent = x.message; busy(btn, false); }
  };
}


// ---------- Hirarki proyek: urutan pohon di tabel + tampilan Hirarki (kartu induk → sub-proyek) ----------
const PJV = { v: (() => { try { return localStorage.getItem('cms.pjView') || 'tabel'; } catch { return 'tabel'; } })(), tutup: new Set() };
// urutkan induk lalu sub-proyeknya (bertingkat); bila sedang dicari/difilter, baris yang cocok tetap ditampilkan berikut jalurnya
function urutPohon(rows) {
  const semua = S.rows.project || [], ada = new Set(rows.map(r => r.projectCode)), byK = new Map(semua.map(r => [r.projectCode, r]));
  const anak = k => semua.filter(x => x.parentCode === k && byK.has(x.projectCode)).sort((a, b) => String(a.projectCode).localeCompare(String(b.projectCode), 'id', { numeric: true }));
  const tampil = new Set(); for (const r of rows) { let k = r.projectCode, n = 0; while (k && n++ < 20) { tampil.add(k); k = byK.get(k)?.parentCode || ''; } }
  const akar = semua.filter(r => tampil.has(r.projectCode) && (!r.parentCode || !byK.has(r.parentCode))).sort((a, b) => (b.isParent - a.isParent) || String(a.projectCode).localeCompare(String(b.projectCode), 'id', { numeric: true }));
  const out = [], seen = new Set();
  const jalan = (r, lv) => { if (seen.has(r.projectCode) || lv > 20) return; seen.add(r.projectCode); if (!tampil.has(r.projectCode)) return;
    out.push({ ...r, _lv: lv, _jalur: !ada.has(r.projectCode) }); if (PJV.tutup.has(r.projectCode)) return; for (const c of anak(r.projectCode)) jalan(c, lv + 1); };
  for (const r of akar) jalan(r, 0);
  return out;
}
function gambarPohon(wrap, rows) {
  const semua = S.rows.project || [], byK = new Map(semua.map(r => [r.projectCode, r]));
  const cocok = new Set(rows.map(r => r.projectCode)), tampil = new Set();
  for (const r of rows) { let k = r.projectCode, n = 0; while (k && n++ < 20) { tampil.add(k); k = byK.get(k)?.parentCode || ''; } }
  const anak = k => semua.filter(x => x.parentCode === k && tampil.has(x.projectCode)).sort((a, b) => String(a.projectCode).localeCompare(String(b.projectCode), 'id', { numeric: true }));
  const turunan = k => { let n = 0; for (const c of semua.filter(x => x.parentCode === k)) n += 1 + turunan(c.projectCode); return n; };
  const jml = (k, f) => anak(k).reduce((s, c) => s + N(c[f]) + (c.isParent ? jml(c.projectCode, f) : 0), 0);
  const uang = v => rpPendek ? rpPendek(v) : rp(v);
  const pil = r => `${pill(r.status)}${r.zahir === 'Terkirim' ? '<span class="pill ok">Zahir</span>' : r.zahir === 'Gagal' ? `<span class="pill bad" title="${esc(r.zahirError || '')}">Zahir gagal</span>` : ''}`;
  const bar = v => `<span class="ph-bar"><i style="width:${Math.min(100, N(v))}%"></i></span><span class="ph-pct">${angka(v)}%</span>`;
  const aksi = r => `<a class="btn small ghost" href="#/project/${esc(r.id)}">Buka</a>${r.isParent ? `<button class="btn small" type="button" data-r="rekapInduk" data-k="${esc(r.projectCode)}">${ik('rab')}Rekap</button>${boleh('project', 'tambah') ? `<a class="btn small ghost" href="#/project/baru?induk=${encodeURIComponent(r.projectCode)}">${ik('plus')}Sub</a>` : ''}` : ''}`;
  const kartu = (r, lv) => { const ch = anak(r.projectCode), tutup = PJV.tutup.has(r.projectCode);
    return `<article class="ph-n${r.isParent ? ' induk' : ''}${cocok.has(r.projectCode) ? '' : ' jalur'}" style="--lv:${lv}">
      <div class="ph-k">
        ${r.isParent && ch.length ? `<button type="button" class="pj-lipat" data-aksi="pjLipat" data-k="${esc(r.projectCode)}" aria-expanded="${!tutup}" title="${tutup ? 'Tampilkan' : 'Sembunyikan'} sub-proyek"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>` : `<span class="ph-dot${r.isParent ? ' induk' : ''}" aria-hidden="true"></span>`}
        <div class="ph-id"><div class="ph-t"><span class="ph-kode">${esc(r.projectCode)}</span>${r.isParent ? `<span class="ph-tag">Induk · ${turunan(r.projectCode)} sub</span>` : ''}${pil(r)}</div>
          <h4>${esc(r.projectName || '')}</h4><div class="ph-m">${[r.customer, r.manager ? 'PM ' + r.manager : '', r.startDate ? tgl(r.startDate) : ''].filter(Boolean).map(esc).join('<i></i>')}</div></div>
        <dl class="ph-st"><div><dt>Kontrak</dt><dd>${uang(r.contractValue)}</dd></div><div><dt>Estimasi biaya</dt><dd>${uang(r.budget)}</dd></div>
          ${r.isParent && ch.length ? `<div><dt>Σ sub-proyek</dt><dd>${uang(jml(r.projectCode, 'contractValue'))}</dd></div>` : `<div class="ph-prog"><dt>Progres</dt><dd>${bar(r.progress)}</dd></div>`}</dl>
        <div class="ph-act">${aksi(r)}</div>
      </div>
      ${ch.length && !tutup ? `<div class="ph-anak">${ch.map(c => kartu(c, lv + 1)).join('')}</div>` : ch.length ? `<button type="button" class="ph-lagi" data-aksi="pjLipat" data-k="${esc(r.projectCode)}">${ch.length} sub-proyek disembunyikan · tampilkan</button>` : ''}
    </article>`; };
  const akar = semua.filter(r => tampil.has(r.projectCode) && (!r.parentCode || !byK.has(r.parentCode)));
  const induk = akar.filter(r => r.isParent), mandiri = akar.filter(r => !r.isParent);
  const nInduk = semua.filter(r => r.isParent).length, nSub = semua.filter(r => r.parentCode).length;
  wrap.innerHTML = akar.length ? `<div class="pohon">
    <div class="ph-ring"><span><b>${nInduk}</b> proyek induk</span><span><b>${nSub}</b> sub-proyek</span><span><b>${semua.filter(r => !r.isParent && !r.parentCode).length}</b> proyek mandiri</span>
      ${nInduk ? `<span class="sp"></span><button type="button" class="btn small ghost" data-aksi="pjSemua" data-v="${PJV.tutup.size ? 'buka' : 'tutup'}">${PJV.tutup.size ? 'Buka semua' : 'Lipat semua'}</button>` : ''}</div>
    ${induk.map(r => `<section class="ph-pohon">${kartu(r, 0)}</section>`).join('')}
    ${mandiri.length ? `<section class="ph-mandiri"><h3>Proyek mandiri <span>${mandiri.length}</span></h3><div class="ph-grid">${mandiri.map(r => kartu(r, 0)).join('')}</div></section>` : ''}
  </div>` : `<div class="empty">${(S.rows.project || []).length ? 'Tidak ada proyek yang cocok dengan filter.' : 'Belum ada proyek. Klik "Tambah proyek" untuk memulai.'}</div>`;
  const n = rows.length; if ($('#tShowing')) $('#tShowing').textContent = n ? `Menampilkan ${n} dari ${semua.length}` : ''; if ($('#tInfo')) $('#tInfo').textContent = n ? `${n} proyek` : ''; if ($('#tPg')) $('#tPg').innerHTML = '';
  $('#tReset')?.classList.toggle('hide', !(S.q || TAB.filterP || TAB.filterS));
}

// daftar kelompok produk Zahir: saklar, kelengkapan akun, jumlah produk; dari sini bisa membuat kelompok baru
async function dlgDaftarKelompok(segar = false) {
  const [kel, brg] = await Promise.all([master('kelompok', segar), master('barang')]);
  const nProduk = k => brg.filter(b => String(b.data.kategori || '').toLowerCase() === k.nama.toLowerCase()).length;
  const st = { q: '', buka: null };
  const isi = () => {
    const q = st.q.toLowerCase(), daftar = kel.filter(k => !q || k.nama.toLowerCase().includes(q));
    const nKurang = kel.filter(k => kelKurang(k).length).length;
    return `<div class="kl">
      <div class="kl-atas"><input type="search" autocomplete="off" id="klQ" placeholder="Cari kelompok produk" value="${esc(st.q)}">
        <span class="kl-ring"><b>${kel.length}</b> kelompok${nKurang ? `<span class="kl-warn">${ik('peringatan')}${nKurang} akunnya belum lengkap</span>` : ''}</span></div>
      ${daftar.length ? `<ul class="kl-list">${daftar.map(k => { const kurang = kelKurang(k), buka = st.buka === k.zid, n = nProduk(k);
        return `<li class="kl-i${buka ? ' buka' : ''}${k.data.aktif === false ? ' mati' : ''}">
          <button type="button" class="kl-h" data-kl="${esc(k.zid)}" aria-expanded="${buka}">
            <span class="kl-av">${esc(k.nama.slice(0, 2).toUpperCase())}</span>
            <span class="kl-nm"><b>${esc(k.nama)}</b><small>${n} produk${k.data.aktif === false ? ' · tidak aktif' : ''}</small></span>
            <span class="kl-sw">${[['stok', 'Kontrol stok'], ['beli', 'Dibeli'], ['jual', 'Dijual']].map(([sw, l]) => `<i class="${k.data[sw] ? 'on' : ''}">${l}</i>`).join('')}</span>
            <span class="kl-st ${kurang.length ? 'kurang' : 'ok'}">${kurang.length ? `${kurang.length} akun kurang` : 'Akun lengkap'}</span>
            <svg class="kl-cv" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>
          </button>
          ${buka ? `<div class="kl-d">${AKUN_KEL.map(([sw, judul, , list]) => `<div class="kl-g${k.data[sw] ? '' : ' off'}"><h5>${esc(judul.replace(/ untuk produk dalam kelompok ini| produk dalam kelompok ini/, ''))}${k.data[sw] ? '' : ' <span>(mati)</span>'}</h5>
            ${list.map(([key, l]) => { const a = k.data.akun?.[key]; return `<div class="kl-a${!a && k.data[sw] ? ' kosong' : ''}"><span>${l}</span>${a ? `<b>${esc(a.code)}</b><em>${esc(a.name)}</em>` : `<em>${k.data[sw] ? 'Belum diisi' : '—'}</em>`}</div>`; }).join('')}</div>`).join('')}
            ${kurang.length ? `<p class="kl-note">${ik('peringatan')}Produk baru belum bisa memakai kelompok ini. Lengkapi akunnya di Zahir (Data Lain → Kelompok Produk) lalu sinkronkan.</p>` : ''}</div>` : ''}
        </li>`; }).join('')}</ul>` : `<div class="jj-kosong">${ik('rab')}<p>${kel.length ? 'Tidak ada kelompok yang cocok.' : 'Kelompok produk belum disinkronkan dari Zahir.'}</p></div>`}
    </div>`; };
  bukaDlg('Kelompok produk', isi(), `<button class="btn ghost" type="button" id="klSync">${ik('sinkron')}Sinkronkan dari Zahir</button><span class="sp"></span>${boleh('inventory', 'tambah') ? `<button class="btn primary" type="button" id="klBaru">${ik('plus')}Kelompok baru</button>` : ''}`, true);
  const bd = $('#dlgBody'), gambar = () => { const f = document.activeElement?.id === 'klQ'; bd.innerHTML = isi(); if (f) { const i = $('#klQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); } };
  bd.oninput = e => { if (e.target.id === 'klQ') { st.q = e.target.value; gambar(); } };
  bd.onclick = e => { const h = e.target.closest('[data-kl]'); if (h) { st.buka = st.buka === h.dataset.kl ? null : h.dataset.kl; gambar(); } };
  $('#klBaru')?.addEventListener('click', () => dlgKelompok(() => dlgDaftarKelompok(true)));
  $('#klSync').onclick = async () => { const b = $('#klSync'); busy(b, true, 'Mengambil dari Zahir…'); try { const r = await denganZahir(() => api('/api/zahir/sinkron', { body: { jenis: ['kelompok'] } })); if (r.galat?.kelompok) throw new Error(r.galat.kelompok); delete MASTER.kelompok; toast('Kelompok produk disinkronkan.'); await dlgDaftarKelompok(true); } catch (x) { toast(x.message, 'galat'); busy(b, false); } };
}


// ---------- Pajak per baris (RAB, PR, PO): master /api/v2/taxes yang berlaku untuk pembelian. Harga satuan selalu SEBELUM pajak. ----------
let PAJAK = [];
async function muatPajak() { try { PAJAK = (await master('pajak')).filter(t => t.data.beli !== false && t.data.aktif !== false); } catch { PAJAK = []; } return PAJAK; }
const pajakNilai = (dpp, b) => Math.round(N(dpp) * Math.min(100, Math.max(0, N(b.taxRate))) / 100 * 100) / 100;
function pasangPajak(b, kode) { const t = PAJAK.find(x => x.kode === kode); b.taxCode = t ? t.kode : ''; b.taxRate = t ? N(t.data.rate) : 0; b.zahirTaxId = t ? t.zid : ''; }
function selPajak(b, dis) {
  if (!PAJAK.length && !b.taxCode) return '<span class="muted small" title="Daftar pajak belum disinkronkan dari Zahir (Integrasi Zahir → Sinkronkan)">—</span>';
  const ada = PAJAK.some(t => t.kode === b.taxCode);
  return `<select data-f="taxCode" class="s pj-sel"${dis ? ' disabled' : ''} aria-label="Pajak"><option value="">Tanpa pajak</option>${PAJAK.map(t => `<option value="${esc(t.kode)}"${t.kode === b.taxCode ? ' selected' : ''}>${esc(t.kode)} · ${angka(t.data.rate)}%</option>`).join('')}${b.taxCode && !ada ? `<option value="${esc(b.taxCode)}" selected>${esc(b.taxCode)} · ${angka(b.taxRate)}%</option>` : ''}</select>`;
}
const jmlHtml = (dpp, b) => `${rp(dpp)}${b.taxCode && N(b.taxRate) ? `<span class="sub pj-sub">+ ${esc(b.taxCode)} ${rp(pajakNilai(dpp, b))}</span>` : ''}`;

/* ---------- 2a. Jadwal & Kurva S: Gantt Timeline & Tarik WBS dari RAB ---------- */
function gambarGantt(rows) {
  const el = $('#jdwGantt'); if (!el) return;
  const valid = (rows || []).filter(r => r.startDate && r.endDate);
  if (!valid.length) { el.innerHTML = ''; return; }
  const tMin = Math.min(...valid.map(r => Date.parse(r.startDate)));
  const tMax = Math.max(...valid.map(r => Date.parse(r.endDate)), tMin + 864e5);
  const span = Math.max(864e5, tMax - tMin);
  const today = Date.parse(hariIni());
  const todayPct = today >= tMin && today <= tMax ? ((today - tMin) / span * 100) : null;
  el.innerHTML = `<div class="gantt"><div class="gantt-h"><span>Timeline pekerjaan (${tgl(new Date(tMin).toISOString().slice(0, 10))} – ${tgl(new Date(tMax).toISOString().slice(0, 10))})</span><span class="muted small">${todayPct != null ? 'Garis merah = hari ini' : ''}</span></div>
    ${valid.slice(0, 30).map(r => {
      const a = Date.parse(r.startDate), b = Math.max(a + 864e5, Date.parse(r.endDate));
      const left = ((a - tMin) / span * 100).toFixed(2), width = Math.max(2, ((b - a) / span * 100)).toFixed(2);
      const cls = r.status === 'Terlambat' || N(r.variance) < 0 ? 'bad' : r.status === 'Selesai' ? 'ok' : '';
      return `<div class="gantt-row"><div class="gantt-lbl" title="${esc(r.workPackage)} (${esc(r.projectCode)})"><b>${esc(r.workPackage)}</b><small>${esc(r.projectCode)} · bobot ${angka(r.weightPct)}%</small></div>
        <div class="gantt-trk">${todayPct != null ? `<i class="gantt-now" style="left:${todayPct.toFixed(2)}%"></i>` : ''}<div class="gantt-bar ${cls}" style="left:${left}%;width:${width}%" title="${tgl(r.startDate)} s.d. ${tgl(r.endDate)} · Rencana ${angka(r.planPct)}% / Aktual ${angka(r.actualPct)}%"><span class="gantt-fill" style="width:${Math.min(100, Math.max(0, N(r.actualPct)))}%"></span></div></div>
        <div class="gantt-val">${angka(r.actualPct)}%</div></div>`;
    }).join('')}</div>`;
}
async function tarikJadwalRab(btn) {
  const proy = S.rows.project || await muat('project');
  const pilih = TAB.filterP || proy[0]?.projectCode || '';
  if (!proy.length) { toast('Belum ada proyek.', 'warn'); return; }
  bukaDlg('Tarik jadwal WBS dari RAB', `<p style="margin-top:0">Ambil kelompok WBS dari RAB proyek menjadi baris jadwal rencana lengkap dengan bobot nilai RAB secara otomatis.</p>
    <label class="f"><span>Proyek <i>*</i></span><select id="jwP">${proy.map(p => `<option value="${esc(p.projectCode)}"${p.projectCode === pilih ? ' selected' : ''}>${esc(p.projectCode)} — ${esc(p.projectName)}</option>`).join('')}</select></label>
    <p class="err" id="jwErr"></p>`, `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="jwOk">Tarik WBS</button>`);
  $('#jwOk').onclick = async () => {
    const b = $('#jwOk'); busy(b, true, 'Memproses…');
    try { const r = await api('/api/jadwal/dari-rab', { body: { projectCode: $('#jwP').value } }); tutupDlg(); toast(r.pesan, 'sukses'); await segarkan(); }
    catch (x) { $('#jwErr').textContent = x.message; } finally { busy(b, false); }
  };
}

/* ---------- 1a. Kasbon: Settlement / Pertanggungjawaban Nota ---------- */
function dlgSettleKasbon(row) {
  bukaDlg(`Pertanggungjawaban ${row.kode}`, `<p style="margin-top:0">${esc(row.projectCode)} · ${esc(row.requester)} · ${esc(row.category)}<br><small class="muted">${esc(row.description)}</small></p>
    <div class="fgrid">
      <div class="f"><span>Nominal kasbon dicairkan</span><div class="ro">${rp(row.amount)}</div></div>
      <div class="f"><span>Sisa kembali / kurang</span><div class="ro" id="ksSisa">${rp(0)}</div></div>
      <label class="f"><span>Total realisasi nota (Rp) <i>*</i></span><input id="ksNom" type="number" min="0" step="any" value="${N(row.amount)}"></label>
      <label class="f"><span>Tanggal settlement <i>*</i></span><input id="ksTgl" type="date" value="${hariIni()}"></label>
      <label class="f full"><span>Akun biaya (opsional)</span><input id="ksAkun" value="${esc(row.accountCode || '')}" placeholder="Contoh: 620100"></label>
      <label class="f full"><span>Catatan rincian nota</span><textarea id="ksNote" placeholder="No. struk / rincian pembelian lapangan"></textarea></label>
    </div>
    <p class="hint">Nilai realisasi nota otomatis dicatat sebagai biaya <b>Actual</b> pada Project Costing. Lampirkan foto nota lewat tombol klip di baris kasbon.</p><p class="err" id="ksErr"></p>`,
    `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="ksOk">Simpan settlement</button>`);
  const upd = () => {
    const dif = N(row.amount) - N($('#ksNom').value);
    $('#ksSisa').textContent = dif >= 0 ? `${rp(dif)} (dikembalikan ke kas)` : `${rp(Math.abs(dif))} (kurang bayar / reimburse)`;
  };
  $('#ksNom').oninput = upd; upd();
  $('#ksOk').onclick = async () => {
    const b = $('#ksOk'); busy(b, true, 'Menyimpan…');
    try { const r = await api(`/api/kasbon/${row.id}/settle`, { body: { settledAmount: $('#ksNom').value, settlementDate: $('#ksTgl').value, accountCode: $('#ksAkun').value, settlementNotes: $('#ksNote').value } }); tutupDlg(); toast(r.pesan, 'sukses'); await segarkan(); }
    catch (x) { $('#ksErr').textContent = x.message; } finally { busy(b, false); }
  };
}

/* ---------- 2b. Absensi: Posting Upah ke Project Costing ---------- */
function postUpahDialog() {
  const rows = (S.rows.absensi || []).filter(r => r.status !== 'Dibayar' && !r.costKode && (!TAB.filterP || r.projectCode === TAB.filterP));
  if (!rows.length) { toast('Semua catatan absensi pada filter ini sudah dibayar/diposting.', 'info'); return; }
  const total = rows.reduce((s, r) => s + N(r.netWage), 0);
  bukaDlg('Posting upah ke Project Costing', `<p style="margin-top:0"><b>${rows.length}</b> catatan absensi belum dibayar (${TAB.filterP || 'semua proyek'}) dengan total upah bersih <b>${rp(total)}</b> akan diposting menjadi biaya <b>Actual</b> dan ditandai <b>Dibayar</b>.</p>
    <div class="tbl-wrap" style="max-height:260px"><table class="tbl"><thead><tr><th>Kode</th><th>Proyek</th><th>Tanggal</th><th>Pekerja</th><th class="num">HOK</th><th class="num">Upah bersih</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${esc(r.kode)}</td><td>${esc(r.projectCode)}</td><td>${tgl(r.date)}</td><td>${esc(r.workerName)}</td><td class="num">${angka(r.hok)}</td><td class="num">${rp(r.netWage)}</td></tr>`).join('')}</tbody></table></div>
    <p class="err" id="upErr"></p>`, `<button class="btn ghost" type="button" data-close>Batal</button><button class="btn primary" type="button" id="upOk">Posting ${rp(total)}</button>`, true);
  $('#upOk').onclick = async () => {
    const b = $('#upOk'); busy(b, true, 'Memposting…');
    try { const r = await api('/api/absensi/post-biaya', { body: { projectCode: TAB.filterP, ids: rows.map(x => x.id) } }); tutupDlg(); toast(r.pesan, 'sukses'); await segarkan(); }
    catch (x) { $('#upErr').textContent = x.message; } finally { busy(b, false); }
  };
}

/* ---------- 1c. Cash Flow Proyek ---------- */
const CF = { proyek: '', granularity: 'bulan', tab: 'periode' };
async function pgCashflow() {
  await muat('project');
  const qs = new URLSearchParams({ granularity: CF.granularity, ...(CF.proyek ? { proyek: CF.proyek } : {}) });
  const d = await api('/api/cashflow?' + qs);
  const r = d.ringkas, pList = S.rows.project || [];
  const bisaCetak = boleh('cashflow', 'cetak');
  const stats = [
    ['Uang masuk', rpPendek(r.masukAktual + r.masukRencana), `Aktual ${rpPendek(r.masukAktual)} · Rencana ${rpPendek(r.masukRencana)}`, 'green', 'termin'],
    ['Uang keluar', rpPendek(r.keluarAktual + r.keluarKomitmen), `Aktual ${rpPendek(r.keluarAktual)} · Komitmen ${rpPendek(r.keluarKomitmen)}`, 'amber', 'cost'],
    ['Saldo kas aktual', rpPendek(r.saldoAktual), r.saldoAktual < 0 ? 'Kas aktual defisit' : 'Masuk lunas - keluar aktual', r.saldoAktual < 0 ? 'red' : 'blue', 'cashflow'],
    ['Periode defisit', `${r.periodeDefisit} periode`, `Proyeksi saldo ${rpPendek(r.saldoProyeksi)}`, r.periodeDefisit ? 'red' : 'green', 'approval'],
  ];
  const maxVal = Math.max(1, ...d.periode.flatMap(p => [p.masukTotal, p.keluarTotal, Math.abs(p.saldoProyeksi)]));
  const chartSvg = d.periode.length ? (() => {
    const P = d.periode.slice(-14), W = 780, H = 250, L0 = 64, B = 32, cw = (W - L0 - 20) / P.length;
    const y = v => 14 + (1 - Math.max(0, v) / maxVal) * (H - B - 22);
    const bars = P.map((p, i) => {
      const gx = L0 + i * cw + cw * 0.14, bw = Math.max(6, cw * 0.3);
      const yIn = y(p.masukTotal), yOut = y(p.keluarTotal), yBase = H - B;
      return `<rect x="${gx.toFixed(1)}" y="${yIn.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(2, yBase - yIn).toFixed(1)}" rx="3" fill="#2E9E5B"><title>${esc(p.period)} Masuk: ${rp(p.masukTotal)}</title></rect>
        <rect x="${(gx + bw + 3).toFixed(1)}" y="${yOut.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(2, yBase - yOut).toFixed(1)}" rx="3" fill="${p.defisit ? '#D64535' : '#E39220'}"><title>${esc(p.period)} Keluar: ${rp(p.keluarTotal)}${p.defisit ? ' (DEFISIT)' : ''}</title></rect>
        <text x="${(L0 + (i + 0.5) * cw).toFixed(1)}" y="${H - 10}" text-anchor="middle" class="kv-ax">${esc(p.period.slice(0, 10))}</text>`;
    }).join('');
    return `<svg class="kurva cf-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik arus kas proyek">
      <line x1="${L0}" x2="${W - 14}" y1="${H - B}" y2="${H - B}" class="kv-grid"/>
      <line x1="${L0}" x2="${W - 14}" y1="${y(maxVal / 2).toFixed(1)}" y2="${y(maxVal / 2).toFixed(1)}" class="kv-grid"/>
      <text x="${L0 - 6}" y="${y(maxVal) + 4}" text-anchor="end" class="kv-ax">${esc(rpPendek(maxVal))}</text>
      <text x="${L0 - 6}" y="${y(maxVal / 2) + 4}" text-anchor="end" class="kv-ax">${esc(rpPendek(maxVal / 2))}</text>
      <text x="${L0 - 6}" y="${H - B + 4}" text-anchor="end" class="kv-ax">0</text>${bars}</svg>
      <div class="kv-leg"><span><i class="cf-dot in"></i>Uang Masuk (Termin)</span><span><i class="cf-dot out"></i>Uang Keluar (Biaya, PO, Opname, Kasbon)</span><span><i class="cf-dot def"></i>Periode Defisit</span></div>`;
  })() : '<div class="empty">Belum ada data termin, PO, biaya, kasbon, atau upah pada filter ini.</div>';
  $('#page').innerHTML = `<div class="m-box">
    <div class="m-box-head"><div class="m-box-title"><h2>Cash Flow Proyek</h2><p>Gabungan arus masuk dari Termin &amp; Penagihan vs arus keluar dari Biaya Proyek, PO, Opname Subkon, Kasbon, Upah, dan Alat.</p></div>
      <div class="row">${bisaCetak ? '<button class="btn" type="button" id="cfCsv">' + ik('unduh') + 'CSV</button><button class="btn" type="button" id="cfPrt">' + ik('cetak') + 'Cetak</button>' : ''}</div></div>
    <div class="m-stats">${stats.map(([l, v, s, w], idx) => `<div class="m-stat k-${w}${idx === 0 ? ' act' : ''}"><span class="m-stat-l">${esc(l)}</span><div class="m-stat-v"><b>${esc(v)}</b></div><small>${esc(s)}</small></div>`).join('')}</div>
    ${r.periodeDefisit ? `<div class="hint bad" style="margin:0 0 14px"><b>Peringatan Defisit Kas:</b> Terdeteksi <b>${r.periodeDefisit} periode</b> dengan arus kas/saldo kumulatif negatif: ${d.periode.filter(p => p.defisit).map(p => `${esc(p.period)} (${rp(p.saldoProyeksi)})`).join(', ')}.</div>` : ''}
    <div class="m-box-body">
      <div class="tools"><select id="cfP"><option value="">Semua proyek</option>${pList.map(p => `<option value="${esc(p.projectCode)}"${CF.proyek === p.projectCode ? ' selected' : ''}>${esc(p.projectCode)} — ${esc(p.projectName)}</option>`).join('')}</select>
        <div class="vw-seg" role="group" aria-label="Rentang periode"><button type="button" data-cfgran="bulan" aria-pressed="${CF.granularity === 'bulan'}">Bulanan</button><button type="button" data-cfgran="minggu" aria-pressed="${CF.granularity === 'minggu'}">Mingguan</button></div>
        <span class="sp"></span><div class="tabs page-tabs" style="margin:0"><button type="button" data-cftab="periode" class="${CF.tab === 'periode' ? 'on' : ''}">Ringkasan per periode</button><button type="button" data-cftab="trx" class="${CF.tab === 'trx' ? 'on' : ''}">Rincian transaksi (${d.transaksi.length})</button></div></div>
      <div style="margin-bottom:16px">${chartSvg}</div>
      <div class="tbl-wrap m-card">${CF.tab === 'periode'
        ? (d.periode.length ? `<table class="tbl"><thead><tr><th>Periode</th><th class="num">Masuk aktual</th><th class="num">Masuk rencana</th><th class="num">Keluar aktual</th><th class="num">Komitmen</th><th class="num">Arus bersih (proyeksi)</th><th class="num">Saldo kumulatif</th><th>Status</th></tr></thead><tbody>
            ${d.periode.map(p => `<tr><td class="nw"><b>${esc(p.period)}</b></td><td class="num">${rp(p.masukAktual)}</td><td class="num">${rp(p.masukRencana)}</td><td class="num">${rp(p.keluarAktual)}</td><td class="num">${rp(p.keluarKomitmen)}</td><td class="num${p.netProyeksi < 0 ? ' neg' : ''}">${rp(p.netProyeksi)}</td><td class="num${p.saldoProyeksi < 0 ? ' neg' : ''}">${rp(p.saldoProyeksi)}</td><td>${p.defisit ? '<span class="pill bad">Defisit</span>' : '<span class="pill ok">Surplus</span>'}</td></tr>`).join('')}
          </tbody></table>` : '')
        : (d.transaksi.length ? `<table class="tbl"><thead><tr><th>Tanggal</th><th>Periode</th><th>Arah</th><th>Sifat</th><th>Sumber</th><th>Ref</th><th>Proyek</th><th>Keterangan</th><th class="num">Nilai</th></tr></thead><tbody>
            ${d.transaksi.map(x => `<tr><td class="nw">${tgl(x.tanggal)}</td><td class="nw">${esc(x.period)}</td><td>${x.arah === 'masuk' ? '<span class="pill ok">Masuk</span>' : '<span class="pill warn">Keluar</span>'}</td><td>${esc(x.sifat)}</td><td>${esc(x.sumber)}</td><td class="nw">${esc(x.ref)}</td><td class="nw">${esc(x.projectCode)}</td><td>${esc(x.ket)}</td><td class="num">${rp(x.nilai)}</td></tr>`).join('')}
          </tbody></table>` : '<div class="empty">Tidak ada transaksi arus kas.</div>')}</div>
    </div></div>`;
  $('#cfP').onchange = e => { CF.proyek = e.target.value; pgCashflow(); };
  $('#page').onclick = e => {
    const g = e.target.closest('[data-cfgran]'); if (g) { CF.granularity = g.dataset.cfgran; pgCashflow(); return; }
    const tb = e.target.closest('[data-cftab]'); if (tb) { CF.tab = tb.dataset.cftab; pgCashflow(); return; }
    if (e.target.closest('#cfCsv')) {
      const kol = CF.tab === 'periode' ? [['period', 'Periode'], ['masukAktual', 'Masuk Aktual'], ['masukRencana', 'Masuk Rencana'], ['keluarAktual', 'Keluar Aktual'], ['keluarKomitmen', 'Komitmen'], ['netProyeksi', 'Arus Bersih'], ['saldoProyeksi', 'Saldo Kumulatif']]
        : [['tanggal', 'Tanggal'], ['period', 'Periode'], ['arah', 'Arah'], ['sifat', 'Sifat'], ['sumber', 'Sumber'], ['ref', 'Ref'], ['projectCode', 'Proyek'], ['ket', 'Keterangan'], ['nilai', 'Nilai']];
      unduhCSV(`cashflow-${CF.tab}-${hariIni()}`, kol, CF.tab === 'periode' ? d.periode : d.transaksi);
    }
    if (e.target.closest('#cfPrt')) cetak('Cash Flow Proyek', $('.tbl-wrap')?.innerHTML || '');
  };
}

/* ---------- 3b. Penerimaan Barang (Goods Receipt / Surat Jalan Proyek) ---------- */
const PRN = { q: '', fp: '', pilih: '' };
async function pgPenerimaan() {
  await muat('project');
  const qs = new URLSearchParams({ ...(PRN.fp ? { proyek: PRN.fp } : {}), ...(PRN.q ? { q: PRN.q } : {}) });
  const d = await api('/api/penerimaan?' + qs);
  const rows = d.rows || [], poW = d.poMenunggu || [];
  const bisaTambah = boleh('penerimaan', 'tambah') || boleh('po', 'proses');
  const bisaHapus = boleh('penerimaan', 'hapus') || boleh('po', 'hapus');
  const bisaUbah = boleh('penerimaan', 'ubah') || boleh('po', 'proses');
  const stats = [
    ['Total surat jalan (GRN)', rows.length, 'Semua dokumen penerimaan', 'blue', 'penerimaan'],
    ['PO menunggu terima', poW.length, 'PO belum diterima penuh', poW.length ? 'amber' : 'green', 'po'],
    ['Total qty diterima', angka(rows.reduce((s, r) => s + N(r.totalQty), 0)), `${rows.reduce((s, r) => s + N(r.itemCount), 0)} baris barang/jasa`, 'green', 'inventory'],
    ['Dengan foto / lampiran', rows.filter(r => r.lampiranCount > 0).length, 'Bukti surat jalan tersimpan', 'purple', 'site'],
  ];
  $('#page').innerHTML = `<div class="m-box">
    <div class="m-box-head"><div class="m-box-title"><h2>Penerimaan Barang (Goods Receipt / Surat Jalan)</h2><p>Daftar surat jalan &amp; penerimaan barang parsial/penuh dari PO langsung ke gudang proyek beserta lampiran foto surat jalan.</p></div>
      <div class="row">${boleh('penerimaan', 'cetak') ? '<button class="btn" type="button" id="prnCsv">' + ik('unduh') + 'CSV</button><button class="btn" type="button" id="prnPrt">' + ik('cetak') + 'Cetak</button>' : ''}${bisaTambah ? '<button class="btn primary" type="button" id="prnAdd">' + ik('plus') + 'Catat penerimaan (GRN)</button>' : ''}</div></div>
    <div class="m-stats">${stats.map(([l, v, s, w], i) => `<div class="m-stat k-${w}${i === 0 ? ' act' : ''}"><span class="m-stat-l">${esc(l)}</span><div class="m-stat-v"><b>${esc(v)}</b></div><small>${esc(s)}</small></div>`).join('')}</div>
    <div class="m-box-body">
      <div class="tools"><input type="search" id="prnQ" placeholder="Cari no. GRN, PO, surat jalan, barang, vendor…" value="${esc(PRN.q)}">
        <select id="prnFP"><option value="">Semua proyek</option>${(S.rows.project || []).map(p => `<option value="${esc(p.projectCode)}"${PRN.fp === p.projectCode ? ' selected' : ''}>${esc(p.projectCode)} — ${esc(p.projectName)}</option>`).join('')}</select>
        <span class="sp"></span><span class="t-showing">${rows.length} surat jalan</span></div>
      <div class="dp-wrap${PRN.pilih && dpAktif() ? ' buka' : ''}" id="dpWrap"><div class="dp-main"><div class="tbl-wrap m-card">
        ${rows.length ? `<table class="tbl"><thead><tr><th>No. GRN</th><th>Tanggal</th><th>No. PO</th><th>Proyek</th><th>Pemasok</th><th>Gudang</th><th>No. Surat Jalan</th><th>Barang / Jasa</th><th>Oleh</th><th class="act"></th></tr></thead><tbody>
          ${rows.map((r, i) => `<tr data-gi="${i}" class="dp-r${PRN.pilih === r.kode ? ' dp-sel' : ''}" tabindex="0">
            <td class="nw"><b>${esc(r.kode)}</b>${r.lampiranCount ? `<span class="sub">${r.lampiranCount} lampiran</span>` : ''}</td>
            <td class="nw">${tgl(r.date)}</td><td class="nw"><a href="#/po/${esc(r.prId)}">${esc(r.poNumber)}</a></td>
            <td class="nw">${esc(r.projectCode)}</td><td>${esc(r.vendor)}</td><td>${esc(r.warehouse || '—')}</td>
            <td>${esc(r.deliveryNo || '—')}</td><td>${esc(r.itemSummary)}</td><td>${esc(r.oleh)}</td>
            <td class="act">${bisaUbah ? `<button class="btn small ikon" type="button" data-prnlamp="${esc(r.kode)}" title="Foto surat jalan / lampiran">${ik('klip')}</button>` : ''}
              <button class="btn small" type="button" data-prnbuka="${esc(r.prId)}">Detail PO</button>
              ${bisaHapus ? `<button class="btn small danger ikon" type="button" data-prnbatal="${esc(r.id)}" data-prnpr="${esc(r.prId)}" data-prnk="${esc(r.kode)}" title="Batalkan penerimaan">${TONG}</button>` : ''}</td>
          </tr>`).join('')}</tbody></table>` : `<div class="empty">Belum ada penerimaan barang (GRN).${poW.length && bisaTambah ? ' Klik "Catat penerimaan (GRN)" untuk menerima barang dari PO.' : ''}</div>`}
      </div></div><aside class="dpane" id="dpane" aria-label="Detail" ${PRN.pilih && dpAktif() ? '' : 'hidden'}></aside></div>
    </div></div>`;
  const gambarDet = () => {
    const r = rows.find(x => x.kode === PRN.pilih), dp = $('#dpane'), w = $('#dpWrap'); if (!dp || !w) return;
    if (!r || !dpAktif()) { dp.hidden = true; w.classList.remove('buka'); return; }
    dp.hidden = false; w.classList.add('buka');
    dp.innerHTML = `<div class="dp-h"><div class="dp-ht"><span class="dp-k">${esc(r.kode)}</span><b>PO ${esc(r.poNumber)} · ${esc(r.vendor)}</b><small>${esc(r.projectCode)} ${namaProyek(r.projectCode) ? '— ' + esc(namaProyek(r.projectCode)) : ''}</small></div>
      <button class="icon-btn" type="button" id="prnDpX" aria-label="Tutup panel detail"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <dl class="dp-dl"><div class="dp-f"><dt>Tanggal terima</dt><dd>${tgl(r.date)}</dd></div><div class="dp-f"><dt>No. Surat Jalan</dt><dd>${esc(r.deliveryNo || '—')}</dd></div>
      <div class="dp-f"><dt>Gudang</dt><dd>${esc(r.warehouse || '—')}</dd></div><div class="dp-f"><dt>Pencatat</dt><dd>${esc(r.oleh)}</dd></div>
      <div class="dp-f"><dt>Rincian item</dt><dd>${r.items.map(it => `${esc(it.material)}: <b>${angka(it.qty)} ${esc(it.unit)}</b>`).join('<br>')}</dd></div>
      ${r.notes ? `<div class="dp-f"><dt>Catatan</dt><dd>${esc(r.notes)}</dd></div>` : ''}</dl>
      <div class="dp-act"><button class="btn small" type="button" data-prnlamp="${esc(r.kode)}">${ik('klip')}Foto / Surat Jalan (${r.lampiranCount})</button><button class="btn small primary" type="button" data-prnbuka="${esc(r.prId)}">Buka Penerimaan PO</button></div>`;
  };
  gambarDet();
  $('#prnQ').oninput = debounce(e => { PRN.q = e.target.value.trim(); pgPenerimaan(); }, 250);
  $('#prnFP').onchange = e => { PRN.fp = e.target.value; pgPenerimaan(); };
  $('#page').onclick = async e => {
    const tr = e.target.closest('tr[data-gi]');
    if (tr && !e.target.closest('button, a')) { const r = rows[+tr.dataset.gi]; PRN.pilih = PRN.pilih === r?.kode ? '' : (r?.kode || ''); pgPenerimaan(); return; }
    if (e.target.closest('#prnDpX')) { PRN.pilih = ''; gambarDet(); return; }
    const lm = e.target.closest('[data-prnlamp]'); if (lm) return dlgLampiran('penerimaan', lm.dataset.prnlamp);
    const bk = e.target.closest('[data-prnbuka]'); if (bk) return dlgTerima(bk.dataset.prnbuka);
    const bt = e.target.closest('[data-prnbatal]');
    if (bt) { if (!(await ask(`Batalkan penerimaan ${bt.dataset.prnk}? Stok gudang dan budget RAB akan dikembalikan.`, 'Batalkan'))) return;
      try { toast((await api(`/api/grn/${bt.dataset.prnpr}/${bt.dataset.prnbatal}`, { method: 'DELETE' })).pesan); pgPenerimaan(); } catch (x) { toast(x.message, 'galat'); } return; }
    if (e.target.closest('#prnCsv')) {
      return unduhCSV(`penerimaan-${hariIni()}`, [['kode', 'No. GRN'], ['date', 'Tanggal'], ['poNumber', 'No. PO'], ['projectCode', 'Proyek'], ['vendor', 'Pemasok'], ['warehouse', 'Gudang'], ['deliveryNo', 'No. Surat Jalan'], ['itemSummary', 'Barang / Jasa'], ['oleh', 'Oleh']], rows);
    }
    if (e.target.closest('#prnPrt')) return cetak('Penerimaan Barang (GRN)', $('#page .tbl-wrap')?.innerHTML || '');
    if (e.target.closest('#prnAdd')) {
      if (!poW.length) { toast('Tidak ada PO yang menunggu penerimaan barang.', 'info'); return; }
      bukaDlg('Pilih PO untuk dicatat penerimaannya', `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>No. PO</th><th>Proyek</th><th>Pemasok</th><th>Gudang</th><th class="num">Sisa Qty</th><th></th></tr></thead><tbody>
        ${poW.map(p => `<tr><td><b>${esc(p.poNumber)}</b><span class="sub">${esc(p.prKode)}</span></td><td>${esc(p.projectCode)}</td><td>${esc(p.vendor)}</td><td>${esc(p.warehouse || '—')}</td><td class="num">${angka(p.sisaQty)}</td><td class="act"><button class="btn small primary" type="button" data-pickpo="${esc(p.prId)}">Pilih</button></td></tr>`).join('')}
      </tbody></table></div>`, '<button class="btn ghost" type="button" data-close>Tutup</button>', true);
      $('#dlgBody').onclick = ev => { const b = ev.target.closest('[data-pickpo]'); if (b) { tutupDlg(); dlgTerima(b.dataset.pickpo); } };
    }
  };
}

/* ---------- 3a. Audit Trail / Log Aktivitas ---------- */
const AUD = { q: '', modul: '', oleh: '', ok: '', dari: '', sampai: '', hal: 1 };
async function pgAudit() {
  const qs = new URLSearchParams({ hal: AUD.hal, per: 50, ...(AUD.q ? { q: AUD.q } : {}), ...(AUD.modul ? { modul: AUD.modul } : {}), ...(AUD.oleh ? { oleh: AUD.oleh } : {}), ...(AUD.ok ? { ok: AUD.ok } : {}), ...(AUD.dari ? { dari: AUD.dari } : {}), ...(AUD.sampai ? { sampai: AUD.sampai } : {}) });
  const d = await api('/api/audit?' + qs);
  const st = d.stat || {}, rows = d.rows || [], totH = Math.max(1, Math.ceil((d.total || 0) / (d.per || 50)));
  const stats = [
    ['Total aktivitas', angka(st.total || 0), 'Semua log tercatat', 'blue', 'audit'],
    ['Hari ini', angka(st.hari_ini || 0), 'Aktivitas tanggal hari ini', 'green', 'jadwal'],
    ['Gagal / ditolak', angka(st.gagal || 0), 'Error Zahir / penolakan', st.gagal ? 'red' : 'green', 'peringatan'],
    ['Pengguna aktif', angka(st.pengguna || 0), 'Tercatat melakukan aksi', 'purple', 'users'],
  ];
  $('#page').innerHTML = `<div class="m-box">
    <div class="m-box-head"><div class="m-box-title"><h2>Audit Trail / Log Aktivitas</h2><p>Riwayat lengkap siapa membuat, mengubah, menyetujui, menghapus dokumen (termasuk budget override) serta sinkronisasi Zahir.</p></div>
      <div class="row">${boleh('audit', 'cetak') ? '<button class="btn" type="button" id="audCsv">' + ik('unduh') + 'CSV</button><button class="btn" type="button" id="audPrt">' + ik('cetak') + 'Cetak</button>' : ''}</div></div>
    <div class="m-stats">${stats.map(([l, v, s, w], i) => `<div class="m-stat k-${w}${i === 0 ? ' act' : ''}"><span class="m-stat-l">${esc(l)}</span><div class="m-stat-v"><b>${esc(v)}</b></div><small>${esc(s)}</small></div>`).join('')}</div>
    <div class="m-box-body">
      <div class="tools" style="flex-wrap:wrap"><input type="search" id="audQ" placeholder="Cari pengguna, aksi, kode, keterangan…" value="${esc(AUD.q)}">
        <select id="audMod"><option value="">Semua modul</option>${(d.moduls || []).map(m => `<option value="${esc(m)}"${AUD.modul === m ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select>
        <select id="audUsr"><option value="">Semua pengguna</option>${(d.users || []).map(u => `<option value="${esc(u)}"${AUD.oleh === u ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select>
        <select id="audOk"><option value="">Semua status</option><option value="1"${AUD.ok === '1' ? ' selected' : ''}>Berhasil (OK)</option><option value="0"${AUD.ok === '0' ? ' selected' : ''}>Gagal / Ditolak</option></select>
        <input id="audD1" type="date" value="${esc(AUD.dari)}" title="Dari tanggal" style="width:150px">
        <input id="audD2" type="date" value="${esc(AUD.sampai)}" title="Sampai tanggal" style="width:150px">
        ${(AUD.q || AUD.modul || AUD.oleh || AUD.ok || AUD.dari || AUD.sampai) ? '<button class="btn small ghost" type="button" id="audReset">Reset</button>' : ''}
        <span class="sp"></span><span class="t-showing">${angka(d.total)} log</span></div>
      <div class="tbl-wrap m-card">${rows.length ? `<table class="tbl"><thead><tr><th>Waktu</th><th>Pengguna</th><th>Modul</th><th>Aksi</th><th>Kode / Ref</th><th>Keterangan</th><th>Status</th></tr></thead><tbody>
        ${rows.map(r => `<tr><td class="nw">${waktu(r.waktu)}</td><td class="nw"><b>${esc(r.oleh || 'Sistem')}</b></td><td class="nw"><span class="pill">${esc(r.modul || '—')}</span></td><td>${esc(r.aksi)}</td><td class="nw">${esc(r.kode || '—')}</td><td><span class="wrap" style="display:block;max-width:420px">${esc(r.ket || '—')}</span></td><td>${r.ok === false ? '<span class="pill bad">Gagal</span>' : '<span class="pill ok">OK</span>'}</td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">Tidak ada log aktivitas yang cocok dengan filter.</div>'}</div>
      ${d.total > (d.per || 50) ? `<div class="tbl-foot"><p class="muted small">Halaman ${AUD.hal} dari ${totH}</p><div class="lap-pg"><button class="btn small" type="button" data-audpg="prev"${AUD.hal <= 1 ? ' disabled' : ''}>‹</button><button class="btn small" type="button" data-audpg="next"${AUD.hal >= totH ? ' disabled' : ''}>›</button></div></div>` : ''}
    </div></div>`;
  $('#audQ').oninput = debounce(e => { AUD.q = e.target.value.trim(); AUD.hal = 1; pgAudit(); }, 250);
  $('#audMod').onchange = e => { AUD.modul = e.target.value; AUD.hal = 1; pgAudit(); };
  $('#audUsr').onchange = e => { AUD.oleh = e.target.value; AUD.hal = 1; pgAudit(); };
  $('#audOk').onchange = e => { AUD.ok = e.target.value; AUD.hal = 1; pgAudit(); };
  $('#audD1').onchange = e => { AUD.dari = e.target.value; AUD.hal = 1; pgAudit(); };
  $('#audD2').onchange = e => { AUD.sampai = e.target.value; AUD.hal = 1; pgAudit(); };
  $('#page').onclick = async e => {
    if (e.target.closest('#audReset')) { Object.assign(AUD, { q: '', modul: '', oleh: '', ok: '', dari: '', sampai: '', hal: 1 }); pgAudit(); return; }
    const pgB = e.target.closest('[data-audpg]'); if (pgB) { AUD.hal = pgB.dataset.audpg === 'prev' ? Math.max(1, AUD.hal - 1) : AUD.hal + 1; pgAudit(); return; }
    if (e.target.closest('#audCsv')) {
      const all = (await api('/api/audit?' + new URLSearchParams({ semua: '1', ...(AUD.q ? { q: AUD.q } : {}), ...(AUD.modul ? { modul: AUD.modul } : {}), ...(AUD.oleh ? { oleh: AUD.oleh } : {}), ...(AUD.ok ? { ok: AUD.ok } : {}), ...(AUD.dari ? { dari: AUD.dari } : {}), ...(AUD.sampai ? { sampai: AUD.sampai } : {}) }))).rows || [];
      return unduhCSV(`audit-trail-${hariIni()}`, [['waktu', 'Waktu'], ['oleh', 'Pengguna'], ['modul', 'Modul'], ['aksi', 'Aksi'], ['kode', 'Ref'], ['ket', 'Keterangan'], ['ok', 'OK']], all);
    }
    if (e.target.closest('#audPrt')) return cetak('Audit Trail / Log Aktivitas', $('#page .tbl-wrap')?.innerHTML || '');
  };
}


/* ---------- Cetak dokumen resmi (template {field} — public/dokumen.js) ---------- */
let DOKT = null;
async function muatDokT(segar) { if (segar || !DOKT) DOKT = await api('/api/dok/template'); return DOKT; }
function templateDok(jenis, t) { const id = t.pilih?.[jenis], x = id && (t.daftar?.[jenis] || []).find(y => y.id === id); return x ? x.html : DOK.BAWAAN[jenis]; }
function bukaCetakDok(judul, isi, otomatis = true) {
  const w = window.open('', '_blank'); if (!w) { toast('Izinkan pop-up untuk mencetak.', 'galat'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(judul)}</title><style>
@page{size:A4;margin:12mm}*{box-sizing:border-box}body{font:12px/1.45 "Segoe UI",Arial,sans-serif;color:#1f2933;margin:0}
.dok{width:186mm;margin:0 auto}.dok table{page-break-inside:auto}.dok tr{page-break-inside:avoid}.dok img{max-width:100%}
.bar{position:sticky;top:0;display:flex;gap:8px;justify-content:center;padding:10px;background:#1f2933}.bar button{font:600 13px "Segoe UI",sans-serif;padding:8px 16px;border:0;border-radius:6px;background:#2f6fe0;color:#fff;cursor:pointer}
@media screen{body{background:#e6e9ee}.dok{background:#fff;padding:12mm;margin:18px auto;box-shadow:0 2px 14px rgba(0,0,0,.15);min-height:297mm}}
@media print{.bar{display:none}}</style></head><body><div class="bar"><button type="button" id="btnCetak">Cetak / simpan PDF</button></div><div class="dok">${isi}</div></body></html>`);
  w.document.close(); w.document.getElementById('btnCetak').addEventListener('click', () => w.print()); w.focus(); if (otomatis) setTimeout(() => w.print(), 400);
}
// tombol cetak di baris → pratinjau dokumen dulu (pilih template), lalu Print / Export PDF / Edit desain
async function cetakDok(jenis, id) {
  let t, data; try { [t, data] = await Promise.all([muatDokT(true), api(`/api/dok/data/${jenis}/${encodeURIComponent(id)}`)]); } catch (x) { return toast(x.message, 'galat'); }
  const list = t.daftar?.[jenis] || [], dipakai = t.pilih?.[jenis] || 'bawaan'; let pilih = list.some(x => x.id === dipakai) ? dipakai : 'bawaan';
  const judul = `${DOK.JENIS[jenis].nama} ${data.number || ''}`.trim(), htmlT = () => pilih === 'bawaan' ? DOK.BAWAAN[jenis] : list.find(x => x.id === pilih).html;
  const bisaDesain = boleh('settings', 'ubah'), mod = modulDok(jenis);
  bukaDlg(judul, `<div class="dk-bar">${list.length ? `<label class="f"><span>Template</span><select id="dkTpl" data-dd="1"><option value="bawaan">Bawaan</option>${list.map(x => `<option value="${esc(x.id)}"${x.id === pilih ? ' selected' : ''}>${esc(x.nama)}${x.id === dipakai ? ' · dipakai' : ''}</option>`).join('')}</select></label>` : '<span class="muted small">Template bawaan</span>'}
      <span class="sp"></span>${bisaDesain && mod ? `<a class="btn" href="#/${mod}/desain-cetak?j=${jenis}" id="dkEdit">Edit desain</a>` : ''}<button class="btn" type="button" id="dkPdf">${ik('unduh')}Export PDF</button><button class="btn primary" type="button" id="dkPrint">${ik('cetak')}Print</button></div>
    <div class="dk-kertas"><div class="dd-doc" id="dkDoc"></div></div>`, '<button class="btn ghost" type="button" data-close>Tutup</button>', true);
  $('#dlg').classList.add('dlg-dok'); $('#dlg').addEventListener('close', () => $('#dlg').classList.remove('dlg-dok'), { once: true });
  const gambar = () => { $('#dkDoc').innerHTML = DOK.render(htmlT(), data); }; gambar();
  if ($('#dkTpl')) $('#dkTpl').onchange = e => { pilih = e.target.value; gambar(); };
  $('#dkPrint').onclick = () => bukaCetakDok(judul, DOK.render(htmlT(), data), true);
  $('#dkPdf').onclick = () => { bukaCetakDok(judul.replace(/[\\/:*?"<>|]+/g, '-'), DOK.render(htmlT(), data), true); toast('Di jendela cetak, pilih printer "Simpan sebagai PDF" / "Microsoft Print to PDF".', 'info'); };
  if ($('#dkEdit')) $('#dkEdit').onclick = () => tutupDlg();
}

/* ---------- Pengaturan → Desain dokumen cetak (editor template seperti desain cetak Zahir) ---------- */
const DDK = { jenis: 'po', id: 'bawaan', mode: 'desain', range: null };
const uangKey = k => /(^|_)(total|subtotal|value|amount|price|tax|gross|dpp|ppn|retention|paid|settled|return|deduction|goods|services)$/.test(k) && !/_pct$|tax_code/.test(k);
const tglKey = k => /(^|_)(date|start|end|tanggal)$|maintenance_(start|end)/.test(k);
async function pgDesainDok(modul) {
  // dibuka dari modul (#/po/desain-cetak) → hanya jenis dokumen modul itu; dari Pengaturan → semua jenis
  if (modul !== undefined) { DDK.modul = modul || null; const j = new URLSearchParams(location.hash.split('?')[1] || '').get('j'); const boleh = modul ? DOK_MODUL[modul] : Object.keys(DOK.JENIS);
    if (j && boleh.includes(j) && j !== DDK.jenis) { DDK.jenis = j; DDK.id = null; DDK.buffer = null; } else if (!boleh.includes(DDK.jenis)) { DDK.jenis = boleh[0]; DDK.id = null; DDK.buffer = null; } }
  const daftarJ = DDK.modul ? DOK_MODUL[DDK.modul] : Object.keys(DOK.JENIS);
  const t = await muatDokT(true), bisa = boleh('settings', 'ubah'); if (!DOK.JENIS[DDK.jenis]) DDK.jenis = daftarJ[0];
  if (DDK.id == null) DDK.id = t.pilih[DDK.jenis] || 'bawaan';
  const list = t.daftar[DDK.jenis] || []; if (DDK.id !== 'bawaan' && !list.some(x => x.id === DDK.id)) DDK.id = t.pilih[DDK.jenis] || 'bawaan';
  const cur = DDK.id === 'bawaan' ? null : list.find(x => x.id === DDK.id), dipakai = t.pilih[DDK.jenis] || 'bawaan';
  const html = cur ? cur.html : DOK.BAWAAN[DDK.jenis];
  const grup = DOK.isianJenis(DDK.jenis);
  const panel = grup.map(([pre, judul, f], gi) => `<details class="dd-g"${gi < 2 ? ' open' : ''}><summary>${esc(judul)}${pre === 'items' || pre === 'checklist' ? ' <span class="muted small">(baris berulang)</span>' : ''}</summary>
    ${f.map(([k, l]) => { const p = pre ? `${pre}.${k}` : k, kk = k.split('.').pop(); return `<div class="dd-f"><button type="button" class="dd-ins" data-ph="${esc(p)}" title="Sisipkan {${esc(p)}}"><span>${esc(l)}</span><code>{${esc(p)}}</code></button>${uangKey(kk) ? `<button type="button" class="dd-chip" data-ph="${esc(p)}|rupiah">Rp</button><button type="button" class="dd-chip" data-ph="${esc(p)}|terbilang">terbilang</button>` : ''}${tglKey(kk) ? `<button type="button" class="dd-chip" data-ph="${esc(p)}|panjang">2 Januari</button>` : ''}</div>`; }).join('')}</details>`).join('');
  const k = t.kop || {};
  $('#page').innerHTML = `<div class="phead"><div><nav class="crumb">${DDK.modul ? `<a href="#/${DDK.modul}">${esc(JUDUL[DDK.modul] || DDK.modul)}</a>` : '<a href="#/settings">Pengaturan</a>'}<span>/</span><b>Desain cetak</b></nav><h2>Desain cetak ${DDK.modul ? esc(daftarJ.map(j => DOK.JENIS[j].nama).join(' & ')) : 'dokumen'}</h2><p>Ubah tampilan dokumen cetak. Klik isian di kanan untuk menyisipkan <code>{isian}</code> di posisi kursor. Hasilnya dipakai saat tombol cetak di ${DDK.modul ? 'daftar ' + esc(JUDUL[DDK.modul] || '') : 'setiap modul'} diklik.</p></div>
    <div class="row">${bisa ? `<button class="btn danger" type="button" id="ddReset">Setel ulang</button><button class="btn danger" type="button" id="ddHapus"${cur ? '' : ' disabled title="Template bawaan tidak bisa dihapus"'}>Hapus</button><button class="btn ok" type="button" id="ddSalin">Simpan sebagai salinan</button><button class="btn ok primary" type="button" id="ddSimpan">Simpan</button>` : '<span class="muted small">Hanya pengguna dengan hak ubah Pengaturan yang bisa menyimpan template.</span>'}</div></div>
  <div class="dd-top panel"><label class="f"><span>Jenis dokumen</span><select id="ddJenis"${daftarJ.length < 2 ? ' disabled' : ''}>${daftarJ.map(j => `<option value="${j}"${j === DDK.jenis ? ' selected' : ''}>${esc(DOK.JENIS[j].nama)}</option>`).join('')}</select></label>
    <label class="f"><span>Template</span><select id="ddTpl"><option value="bawaan"${DDK.id === 'bawaan' ? ' selected' : ''}>Bawaan${dipakai === 'bawaan' ? ' · dipakai' : ''}</option>${list.map(x => `<option value="${esc(x.id)}"${x.id === DDK.id ? ' selected' : ''}>${esc(x.nama)}${dipakai === x.id ? ' · dipakai' : ''}</option>`).join('')}</select></label>
    <label class="f"><span>Nama template</span><input id="ddNama" maxlength="80" value="${esc(cur ? cur.nama : DOK.JENIS[DDK.jenis].nama)}"${bisa ? '' : ' disabled'}></label>
    <div class="f"><span>&nbsp;</span><div class="row">${bisa && dipakai !== DDK.id ? '<button class="btn" type="button" id="ddPakai">Pakai untuk cetak</button>' : `<span class="pill ok">${dipakai === DDK.id ? 'Dipakai saat mencetak' : ''}</span>`}
      <div class="vw-seg" role="group" aria-label="Tampilan editor">${[['desain', 'Desain'], ['pratinjau', 'Pratinjau'], ['html', 'HTML']].map(([v, l]) => `<button type="button" data-ddm="${v}" aria-pressed="${DDK.mode === v}">${l}</button>`).join('')}</div></div></div></div>
  <div class="dd-wrap">
    <div class="dd-main">
      <div class="dd-tb"${DDK.mode !== 'desain' ? ' hidden' : ''}>
        <select data-dd="1" data-cmd="fontName" title="Jenis huruf"><option value="">Huruf</option>${['Segoe UI', 'Arial', 'Calibri', 'Times New Roman', 'Georgia', 'Courier New'].map(f => `<option>${f}</option>`).join('')}</select>
        <select data-dd="1" data-cmd="fontSize" title="Ukuran huruf"><option value="">Ukuran</option>${[['1', '8'], ['2', '10'], ['3', '12'], ['4', '14'], ['5', '18'], ['6', '24'], ['7', '32']].map(([v, l]) => `<option value="${v}">${l} pt</option>`).join('')}</select>
        ${[['bold', 'B', 'Tebal'], ['italic', 'I', 'Miring'], ['underline', 'U', 'Garis bawah']].map(([c, l, tt]) => `<button type="button" data-cmd="${c}" title="${tt}"><b>${l}</b></button>`).join('')}
        <label class="dd-warna" title="Warna huruf">A<input type="color" data-cmd="foreColor" value="#1f2933"></label><label class="dd-warna bg" title="Warna latar">A<input type="color" data-cmd="hiliteColor" value="#fff3bf"></label>
        ${[['justifyLeft', '⯇', 'Rata kiri'], ['justifyCenter', '≡', 'Tengah'], ['justifyRight', '⯈', 'Rata kanan'], ['justifyFull', '☰', 'Rata kiri-kanan'], ['insertOrderedList', '1.', 'Daftar bernomor'], ['insertUnorderedList', '•', 'Daftar'], ['outdent', '⇤', 'Kurangi indentasi'], ['indent', '⇥', 'Tambah indentasi'], ['insertHorizontalRule', '―', 'Garis'], ['undo', '↶', 'Urungkan'], ['redo', '↷', 'Ulangi']].map(([c, l, tt]) => `<button type="button" data-cmd="${c}" title="${tt}">${l}</button>`).join('')}
        <button type="button" id="ddGbr" title="Sisipkan gambar">Gambar</button><input type="file" id="ddGbrF" accept="image/png,image/jpeg,image/gif,image/webp" hidden>
        <span class="dd-tblx" id="ddTblX" hidden><button type="button" data-tx="barisAtas" title="Sisipkan baris di atas">+ Baris ↑</button><button type="button" data-tx="barisBawah" title="Sisipkan baris di bawah">+ Baris ↓</button><button type="button" data-tx="kolomKiri" title="Sisipkan kolom di kiri">+ Kolom ←</button><button type="button" data-tx="kolomKanan" title="Sisipkan kolom di kanan">+ Kolom →</button><button type="button" data-tx="hapusBaris" title="Hapus baris">− Baris</button><button type="button" data-tx="hapusKolom" title="Hapus kolom">− Kolom</button><button type="button" data-tx="ratakan" title="Samakan lebar semua kolom">Lebar sama</button><button type="button" data-tx="hapusTabel" title="Hapus tabel">Hapus tabel</button></span>
        <span class="dd-tbl"><button type="button" id="ddTbl" title="Sisipkan tabel">Tabel</button><span id="ddTblF" hidden>baris <input id="ddTblR" type="number" min="1" max="30" value="2"> kolom <input id="ddTblK" type="number" min="1" max="12" value="3"> <button type="button" id="ddTblOk">Sisipkan</button></span></span>
      </div>
      <div class="dd-kertas">${DDK.mode === 'html' ? `<textarea id="ddSrc" spellcheck="false"${bisa ? '' : ' readonly'}>${esc(html)}</textarea>` : DDK.mode === 'pratinjau' ? `<div class="dd-doc" id="ddPrev"></div>` : `<div class="dd-doc" id="ddEd" contenteditable="${bisa}" spellcheck="false">${DOK.bersihkan(html)}</div>`}</div>
      <details class="panel dd-help"><summary>Cara memakai isian</summary><ul>
        <li><code>{number}</code> menampilkan isian. Angka otomatis berformat <code>1.234.567</code>, tanggal <code>02/01/2027</code>.</li>
        <li>Akhiran: <code>{total|rupiah}</code> → Rp 1.234.567 · <code>{total|terbilang}</code> → Satu juta … rupiah · <code>{date|panjang}</code> → 2 Januari 2027 · <code>{qty|angka}</code> · <code>{retention_pct|persen}</code> · <code>{vendor.name|besar}</code> (huruf kapital).</li>
        <li>Baris tabel yang berisi <code>{items.…}</code> (atau <code>{checklist.…}</code>) otomatis diulang untuk setiap baris barang. Letakkan semua isian baris dalam satu baris tabel.</li>
        <li>Nama penanda tangan: <code>{ttd.dibuat.nama}</code> = pembuat dokumen, <code>{ttd.diperiksa.nama}</code> = approval tingkat 1, <code>{ttd.disetujui.nama}</code> = approval terakhir di Approval Center. Jabatan ditulis langsung di template.</li>
        <li>Sembunyikan bila kosong: di tampilan HTML tambahkan <code>data-jika="isian"</code> pada elemen, mis. <code>&lt;div data-jika="company.npwp"&gt;NPWP {company.npwp}&lt;/div&gt;</code>.</li>
        <li>Logo & data perusahaan diatur di kotak <b>Kop perusahaan</b>. Hasil cetak bisa disimpan sebagai PDF dari jendela cetak browser.</li></ul></details>
    </div>
    <aside class="dd-side">
      <div class="panel dd-fields"><div class="panel-h"><h3>Isian</h3></div><input type="search" id="ddCari" placeholder="Cari isian…" autocomplete="off">${panel}</div>
      <details class="panel dd-kop"${k.name || k.logo ? '' : ' open'}><summary><b>Kop perusahaan</b></summary>
        <div class="dd-logo">${k.logo ? `<img src="${esc(k.logo)}" alt="Logo">` : '<span class="muted small">Belum ada logo</span>'}</div>
        ${bisa ? `<div class="row"><button class="btn small" type="button" id="kpLogo">Pilih logo</button>${k.logo ? '<button class="btn small ghost" type="button" id="kpLogoX">Hapus logo</button>' : ''}<input type="file" id="kpLogoF" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" hidden></div>` : ''}
        ${[['name', 'Nama perusahaan'], ['address', 'Alamat'], ['phone', 'Telepon'], ['email', 'Email'], ['npwp', 'NPWP'], ['city', 'Kota (untuk tanggal kuitansi)']].map(([f, l]) => `<label class="f"><span>${l}</span>${f === 'address' ? `<textarea data-kp="${f}" rows="2"${bisa ? '' : ' disabled'}>${esc(k[f] || '')}</textarea>` : `<input data-kp="${f}" value="${esc(k[f] || '')}"${bisa ? '' : ' disabled'}>`}</label>`).join('')}
        ${bisa ? '<button class="btn primary small" type="button" id="kpSimpan">Simpan kop</button>' : ''}</details>
    </aside>
  </div>`;
  const ed = $('#ddEd'), src = $('#ddSrc');
  const ambilHtml = () => ed ? ed.innerHTML : src ? src.value : (DDK.buffer ?? html);
  DDK.buffer = DDK.buffer ?? null;
  // pratinjau: data contoh, kop asli (contoh kop hanya bila kop belum diisi)
  if ($('#ddPrev')) { const cth = DOK.contoh(DDK.jenis); $('#ddPrev').innerHTML = DOK.render(DDK.buffer ?? html, { ...cth, company: k.name || k.logo ? { ...k } : cth.company }); }
  if (DDK.buffer != null) { if (ed) ed.innerHTML = DOK.bersihkan(DDK.buffer); if (src) src.value = DDK.buffer; }
  const simpanPos = () => { const s = getSelection(); if (ed && s.rangeCount && ed.contains(s.anchorNode)) DDK.range = s.getRangeAt(0).cloneRange(); };
  if (ed && bisa) aturTabelEditor(ed, () => { simpanPos(); });
  if (ed) { ['keyup', 'mouseup', 'input'].forEach(ev => ed.addEventListener(ev, simpanPos)); ed.addEventListener('paste', e => { const h = e.clipboardData?.getData('text/html'); if (h) { e.preventDefault(); document.execCommand('insertHTML', false, DOK.bersihkan(h)); } }); }
  const sisip = teks => {
    if (src) { const a = src.selectionStart ?? src.value.length; src.setRangeText(teks, a, src.selectionEnd ?? a, 'end'); src.focus(); return; }
    if (!ed) { toast('Pindah ke tampilan Desain atau HTML untuk menyisipkan isian.', 'info'); return; }
    ed.focus(); const s = getSelection(); if (DDK.range) { s.removeAllRanges(); s.addRange(DDK.range); } else { const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); s.removeAllRanges(); s.addRange(r); }
    document.execCommand('insertText', false, teks); simpanPos();
  };
  const ganti = async fn => { DDK.buffer = null; DDK.range = null; await fn(); };
  $('#ddJenis').onchange = e => ganti(() => { DDK.jenis = e.target.value; DDK.id = (DOKT.pilih || {})[DDK.jenis] || 'bawaan'; return pgDesainDok(); });
  $('#ddTpl').onchange = e => ganti(() => { DDK.id = e.target.value; return pgDesainDok(); });
  $('#page').querySelectorAll('[data-ddm]').forEach(b => b.onclick = () => { DDK.buffer = ambilHtml(); DDK.mode = b.dataset.ddm; pgDesainDok(); });
  $('#page').querySelectorAll('.dd-ins, .dd-chip').forEach(b => { b.onmousedown = e => e.preventDefault(); b.onclick = () => sisip(`{${b.dataset.ph}}`); });
  $('#ddCari').oninput = e => { const q = e.target.value.trim().toLowerCase(); $('#page').querySelectorAll('.dd-g').forEach(g => { let ada = 0; g.querySelectorAll('.dd-f').forEach(f => { const ok = !q || f.textContent.toLowerCase().includes(q); f.hidden = !ok; ada += ok; }); g.hidden = !ada; if (q) g.open = true; }); };
  $('#page').querySelectorAll('.dd-tb [data-cmd]').forEach(el => {
    if (el.tagName === 'BUTTON') { el.onmousedown = e => e.preventDefault(); el.onclick = () => { ed?.focus(); document.execCommand(el.dataset.cmd, false, null); simpanPos(); }; }
    else el.onchange = () => { if (!el.value) return; ed?.focus(); if (DDK.range) { const s = getSelection(); s.removeAllRanges(); s.addRange(DDK.range); } document.execCommand('styleWithCSS', false, true); document.execCommand(el.dataset.cmd, false, el.value); if (el.tagName === 'SELECT') el.value = ''; simpanPos(); };
  });
  if ($('#ddGbr')) { $('#ddGbr').onclick = () => $('#ddGbrF').click(); $('#ddGbrF').onchange = e => { const f = e.target.files[0]; if (!f) return; if (f.size > 400 * 1024) return toast('Gambar maksimal 400 KB.', 'galat'); const rd = new FileReader(); rd.onload = () => { ed?.focus(); if (DDK.range) { const s = getSelection(); s.removeAllRanges(); s.addRange(DDK.range); } document.execCommand('insertImage', false, rd.result); }; rd.readAsDataURL(f); }; }
  if ($('#ddTbl')) { $('#ddTbl').onclick = () => { $('#ddTblF').hidden = !$('#ddTblF').hidden; };
    $('#ddTblOk').onclick = () => { const r = Math.min(30, Math.max(1, N($('#ddTblR').value))), kol = Math.min(12, Math.max(1, N($('#ddTblK').value))), td = '<td style="padding:5px 6px;border:1px solid #cfd8e3">&nbsp;</td>';
      ed?.focus(); if (DDK.range) { const s = getSelection(); s.removeAllRanges(); s.addRange(DDK.range); }
      document.execCommand('insertHTML', false, `<table style="width:100%;border-collapse:collapse;margin:6px 0"><tbody>${Array.from({ length: r }, () => `<tr>${td.repeat(kol)}</tr>`).join('')}</tbody></table><p></p>`); $('#ddTblF').hidden = true; }; }
  const simpan = async (salin) => {
    const h = ambilHtml(); if (!h.trim()) return toast('Template kosong.', 'galat');
    const nama = ($('#ddNama').value.trim() || DOK.JENIS[DDK.jenis].nama) + (salin && DDK.id !== 'bawaan' ? ' (salinan)' : '');
    const r = await api('/api/dok/template/' + DDK.jenis, { method: 'PUT', body: { id: salin ? undefined : DDK.id, nama, html: h } });
    DOKT = { ...r, kop: DOKT.kop }; DDK.id = r.template.id; DDK.buffer = null; toast(`Template "${r.template.nama}" disimpan dan dipakai saat mencetak.`, 'sukses'); pgDesainDok();
  };
  if ($('#ddSimpan')) $('#ddSimpan').onclick = () => simpan(DDK.id === 'bawaan').catch(x => toast(x.message, 'galat'));
  if ($('#ddSalin')) $('#ddSalin').onclick = () => simpan(true).catch(x => toast(x.message, 'galat'));
  if ($('#ddReset')) $('#ddReset').onclick = async () => { if (!(await ask('Kembalikan isi editor ke template bawaan? Perubahan baru tersimpan setelah Anda klik Simpan.', 'Setel ulang'))) return; DDK.buffer = DOK.BAWAAN[DDK.jenis]; pgDesainDok(); };
  if ($('#ddHapus')) $('#ddHapus').onclick = async () => { if (!cur || !(await ask(`Hapus template "${cur.nama}"? Cetak akan kembali memakai template bawaan bila template ini sedang dipakai.`, 'Hapus'))) return; try { await api(`/api/dok/template/${DDK.jenis}/${cur.id}`, { method: 'DELETE' }); DDK.id = 'bawaan'; DDK.buffer = null; toast('Template dihapus.', 'sukses'); pgDesainDok(); } catch (x) { toast(x.message, 'galat'); } };
  if ($('#ddPakai')) $('#ddPakai').onclick = async () => { try { await api(`/api/dok/template/${DDK.jenis}/pakai`, { body: { id: DDK.id } }); toast('Template ini dipakai saat mencetak.', 'sukses'); pgDesainDok(); } catch (x) { toast(x.message, 'galat'); } };
  // kop perusahaan
  let logo = k.logo || '';
  if ($('#kpLogo')) { $('#kpLogo').onclick = () => $('#kpLogoF').click(); $('#kpLogoF').onchange = e => { const f = e.target.files[0]; if (!f) return; if (f.size > 500 * 1024) return toast('Logo maksimal 500 KB.', 'galat'); const rd = new FileReader(); rd.onload = () => { logo = rd.result; $('.dd-logo').innerHTML = `<img src="${esc(logo)}" alt="Logo">`; }; rd.readAsDataURL(f); }; }
  if ($('#kpLogoX')) $('#kpLogoX').onclick = () => { logo = ''; $('.dd-logo').innerHTML = '<span class="muted small">Belum ada logo</span>'; };
  if ($('#kpSimpan')) $('#kpSimpan').onclick = async () => { const b = { logo }; $('#page').querySelectorAll('[data-kp]').forEach(i => { b[i.dataset.kp] = i.value; });
    try { DOKT.kop = await api('/api/dok/kop', { method: 'PUT', body: b }); toast('Kop perusahaan disimpan.', 'sukses'); DDK.buffer = ambilHtml(); pgDesainDok(); } catch (x) { toast(x.message, 'galat'); } };
}


// ---- editor desain: geser garis kolom tabel (seperti Word) + alat tabel (sisip/hapus baris & kolom) ----
function kolomLogis(cell) { let i = 0; for (const c of cell.parentElement.cells) { if (c === cell) return i; i += c.colSpan || 1; } return i; }
function selPadaKolom(table, idx) { const out = []; for (const tr of table.rows) { let i = 0; for (const c of tr.cells) { if (i === idx) { out.push(c); break; } i += c.colSpan || 1; if (i > idx) break; } } return out; }
function jumlahKolom(table) { return Math.max(0, ...[...table.rows].map(tr => [...tr.cells].reduce((s, c) => s + (c.colSpan || 1), 0))); }
function aturTabelEditor(ed, berubah) {
  const TEPI = 5; let drag = null;
  const dekatTepi = (e) => { const td = e.target.closest?.('td,th'); if (!td || !ed.contains(td)) return null; const r = td.getBoundingClientRect(); const d = r.right - e.clientX; return d >= -3 && d <= TEPI ? td : null; };
  ed.addEventListener('mousemove', e => { if (!drag) ed.classList.toggle('dd-geser', !!dekatTepi(e)); });
  ed.addEventListener('mousedown', e => {
    const td = dekatTepi(e); if (!td) return; e.preventDefault();
    const table = td.closest('table'), idx = kolomLogis(td) + (td.colSpan || 1) - 1, n = jumlahKolom(table), tw = table.getBoundingClientRect().width;
    // bekukan lebar semua kolom saat ini (persen terhadap lebar tabel) supaya yang lain tidak ikut melompat
    const lebar = Array.from({ length: n }, (_, i) => { const c = selPadaKolom(table, i).find(x => (x.colSpan || 1) === 1); return c ? c.getBoundingClientRect().width : tw / n; });
    const pasang = () => { for (let i = 0; i < n; i++) for (const c of selPadaKolom(table, i)) if ((c.colSpan || 1) === 1) c.style.width = (lebar[i] / tw * 100).toFixed(2) + '%'; };
    table.style.tableLayout = 'fixed'; if (!table.style.width) table.style.width = '100%'; pasang();
    drag = { table, idx, n, tw, lebar, pasang, x0: e.clientX, a0: lebar[idx], b0: lebar[idx + 1] }; ed.classList.add('dd-geser', 'dd-geser-aktif');
  });
  document.addEventListener('mousemove', e => {
    if (!drag) return; const dx = e.clientX - drag.x0, min = 18;
    if (drag.idx < drag.n - 1) { const tot = drag.a0 + drag.b0; drag.lebar[drag.idx] = Math.min(tot - min, Math.max(min, drag.a0 + dx)); drag.lebar[drag.idx + 1] = tot - drag.lebar[drag.idx]; drag.pasang(); }
    else { const w = Math.max(80, Math.min(ed.clientWidth, drag.tw + dx)); drag.table.style.width = (w / ed.clientWidth * 100).toFixed(1) + '%'; }
  });
  document.addEventListener('mouseup', () => { if (!drag) return; drag = null; ed.classList.remove('dd-geser-aktif', 'dd-geser'); berubah(); });
  // alat tabel: muncul saat kursor di dalam tabel
  const sel = () => { const s = getSelection(); const n = s.anchorNode; const el = n && (n.nodeType === 1 ? n : n.parentElement); const c = el?.closest?.('td,th'); return c && ed.contains(c) ? c : null; };
  const segar = () => { const x = $('#ddTblX'); if (x) x.hidden = !sel(); };
  ['keyup', 'mouseup', 'focus', 'click'].forEach(ev => ed.addEventListener(ev, segar)); document.addEventListener('selectionchange', segar);
  const selBaru = (ref) => { const c = document.createElement(ref?.tagName === 'TH' ? 'th' : 'td'); c.setAttribute('style', ref?.getAttribute('style') || 'padding:5px 6px;border:1px solid #cfd8e3'); c.innerHTML = '&nbsp;'; return c; };
  document.querySelectorAll('#ddTblX [data-tx]').forEach(b => { b.onmousedown = e => e.preventDefault(); b.onclick = () => {
    const c = sel(); if (!c) return; const tr = c.parentElement, table = c.closest('table'), idx = kolomLogis(c);
    const aksi = b.dataset.tx;
    if (aksi === 'barisAtas' || aksi === 'barisBawah') { const baru = tr.cloneNode(true); baru.querySelectorAll('td,th').forEach(x => { x.innerHTML = '&nbsp;'; }); tr.parentElement.insertBefore(baru, aksi === 'barisAtas' ? tr : tr.nextSibling); }
    else if (aksi === 'kolomKiri' || aksi === 'kolomKanan') { for (const row of table.rows) { const ref = selPadaKolom({ rows: [row] }, idx)[0] || row.cells[row.cells.length - 1]; if (!ref) continue; const baru = selBaru(ref); baru.style.width = ''; row.insertBefore(baru, aksi === 'kolomKiri' ? ref : ref.nextSibling); } }
    else if (aksi === 'hapusBaris') { if (table.rows.length <= 1) table.remove(); else tr.remove(); }
    else if (aksi === 'hapusKolom') { if (jumlahKolom(table) <= 1) table.remove(); else for (const x of selPadaKolom(table, idx)) { if ((x.colSpan || 1) > 1) x.colSpan -= 1; else x.remove(); } }
    else if (aksi === 'ratakan') { const n = jumlahKolom(table); table.style.tableLayout = 'fixed'; for (const row of table.rows) for (const x of row.cells) x.style.width = ((x.colSpan || 1) / n * 100).toFixed(2) + '%'; }
    else if (aksi === 'hapusTabel') table.remove();
    segar(); berubah();
  }; });
}
