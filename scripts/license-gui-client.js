'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let STATE = { deviceId: '', today: '', issued: [], lastItem: null };

function toast(m) {
  const t = $('#toast'); t.textContent = m; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}
function addDaysIso(days) {
  const d = new Date(); d.setDate(d.getDate() + days);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
const PRESETS = {
  Starter: { hari: 365, user: 5 },
  Pro: { hari: 365, user: 15 },
  Enterprise: { hari: 365, user: 0 },
};
const RE_DATA = /^DATA-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

function renderHist() {
  const q = $('#qHist').value.trim().toLowerCase();
  const rows = STATE.issued.filter(x => !q || `${x.klien} ${x.id} ${x.device} ${x.paket} ${x.data || ''} ${x.namaData || ''}`.toLowerCase().includes(q));
  $('#cntIssued').textContent = String(STATE.issued.length);
  $('#histBody').innerHTML = rows.length ? rows.map(r => {
    const expired = r.berlaku && STATE.today && r.berlaku < STATE.today;
    const kuota = `${r.maxUser || '∞'} user`;
    return `<tr>
      <td><b>${esc(r.klien)}</b><span class="subtd mono">${esc(r.id)}</span></td>
      <td><span class="pill">${esc(r.paket)}</span><span class="subtd">${kuota}</span></td>
      <td><span class="mono">${r.device === '*' ? 'Semua (*)' : esc(r.device)}</span><span class="subtd">${r.data ? `<span class="mono">${esc(r.data)}</span>${r.namaData ? ' · ' + esc(r.namaData) : ''}` : 'Semua data'}</span></td>
      <td>${r.berlaku ? `<span class="pill ${expired ? 'bad' : 'ok'}">${esc(r.berlaku)}</span>` : '<span class="pill ok">Selamanya</span>'}</td>
      <td style="text-align:right;white-space:nowrap">
        <button type="button" class="btn small" data-copy="${esc(r.id)}">Salin</button>
        <button type="button" class="btn small" data-reuse="${esc(r.id)}">Ulangi</button>
      </td>
    </tr>`;
  }).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:20px">Belum ada lisensi diterbitkan.</td></tr>';
}

async function init() {
  const r = await (await fetch('/api/info')).json();
  STATE = r;
  $('#thisDev').textContent = r.deviceId || '—';
  if (!r.keyAda) {
    $('#keyErr').classList.remove('hide');
    $('#keyErr').textContent = 'Private key tidak ditemukan di keys/license-private.pem. Tidak dapat menandatangani lisensi.';
  }
  $('#gBerlaku').value = addDaysIso(365);
  renderHist();
}

$('#gPaket').addEventListener('change', () => {
  const p = PRESETS[$('#gPaket').value];
  if (!p) return;
  $('#gSelamanya').checked = false;
  $('#gBerlaku').disabled = false;
  $('#gBerlaku').value = addDaysIso(p.hari);
  $('#gUser').value = String(p.user);
});
$('#gAllData').addEventListener('change', e => { $('#gData').disabled = e.target.checked; if (e.target.checked) $('#gData').value = ''; });
// baca teks permintaan dari CMS: "ID perangkat : DCMS-…", "ID data : DATA-…", "Data CMS : …", "Perusahaan Zahir : …"
$('#gMinta').addEventListener('input', () => {
  const t = $('#gMinta').value, ambil = re => (re.exec(t) || [])[1]?.trim() || '';
  const dev = ambil(/ID perangkat\s*:\s*(DCMS-[A-Z0-9-]+)/i).toUpperCase(), data = ambil(/ID data\s*:\s*(DATA-[A-Z0-9-]+)/i).toUpperCase();
  const nama = ambil(/Data CMS\s*:\s*(.+)/i), pt = ambil(/Perusahaan Zahir\s*:\s*(.+)/i), paket = ambil(/Paket diminta\s*:\s*(.+)/i);
  let n = 0;
  if (dev) { $('#gAllDev').checked = false; $('#gDevice').disabled = false; $('#gDevice').value = dev; n++; }
  if (data) { $('#gAllData').checked = false; $('#gData').disabled = false; $('#gData').value = data; n++; }
  if (nama) { $('#gNamaData').value = nama; if (!$('#gKlien').value.trim()) $('#gKlien').value = pt && pt !== '-' ? pt : nama; n++; }
  const pk = Object.keys(PRESETS).find(k => paket && paket.toLowerCase().includes(k.toLowerCase())); if (pk) { $('#gPaket').value = pk; $('#gPaket').dispatchEvent(new Event('change')); }
  if (n) toast(`Form diisi dari teks permintaan (${n} isian).`);
});
$('#gSelamanya').addEventListener('change', e => {
  $('#gBerlaku').disabled = e.target.checked;
  if (e.target.checked) $('#gBerlaku').value = '';
  else if (!$('#gBerlaku').value) $('#gBerlaku').value = addDaysIso(365);
});
$('#gAllDev').addEventListener('change', e => {
  $('#gDevice').disabled = e.target.checked;
  if (e.target.checked) $('#gDevice').value = '*';
  else if ($('#gDevice').value === '*') $('#gDevice').value = '';
});
$('#btnPakaiIni').addEventListener('click', () => {
  $('#gAllDev').checked = false;
  $('#gDevice').disabled = false;
  $('#gDevice').value = STATE.deviceId || '';
});
document.addEventListener('click', e => {
  const h = e.target.closest('[data-hari]');
  if (h) {
    $('#gSelamanya').checked = false;
    $('#gBerlaku').disabled = false;
    $('#gBerlaku').value = addDaysIso(Number(h.dataset.hari));
    return;
  }
  const cp = e.target.closest('[data-copy]');
  if (cp) {
    const it = STATE.issued.find(x => x.id === cp.dataset.copy);
    if (it) navigator.clipboard.writeText(it.kode).then(() => toast('Kode ' + it.id + ' disalin!'));
    return;
  }
  const ru = e.target.closest('[data-reuse]');
  if (ru) {
    const it = STATE.issued.find(x => x.id === ru.dataset.reuse);
    if (!it) return;
    $('#gKlien').value = it.klien;
    $('#gPaket').value = PRESETS[it.paket] ? it.paket : 'Custom';
    $('#gAllDev').checked = it.device === '*';
    $('#gDevice').disabled = it.device === '*';
    $('#gDevice').value = it.device;
    $('#gSelamanya').checked = !it.berlaku;
    $('#gBerlaku').disabled = !it.berlaku;
    $('#gBerlaku').value = it.berlaku ? addDaysIso(365) : '';
    $('#gAllData').checked = !it.data; $('#gData').disabled = !it.data; $('#gData').value = it.data || ''; $('#gNamaData').value = it.namaData || '';
    $('#gUser').value = String(it.maxUser ?? 0);
    $('#gCatatan').value = it.catatan || '';
    toast('Form diisi dari data ' + it.klien);
  }
});
$('#qHist').addEventListener('input', renderHist);

$('#fGen').addEventListener('submit', async e => {
  e.preventDefault();
  $('#gErr').textContent = '';
  if (!$('#gAllData').checked && !RE_DATA.test($('#gData').value.trim().toUpperCase())) { $('#gErr').textContent = 'Isi ID Data CMS klien (format DATA-XXXX-XXXX) atau centang "Tanpa ID Data".'; $('#gData').focus(); return; }
  const body = {
    klien: $('#gKlien').value.trim(),
    paket: $('#gPaket').value,
    device: $('#gDevice').value.trim(),
    semuaPerangkat: $('#gAllDev').checked,
    berlaku: $('#gBerlaku').value,
    selamanya: $('#gSelamanya').checked,
    data: $('#gData').value.trim().toUpperCase(),
    semuaData: $('#gAllData').checked,
    namaData: $('#gNamaData').value.trim(),
    maxUser: Number($('#gUser').value) || 0,
    catatan: $('#gCatatan').value.trim(),
  };
  const r = await fetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { $('#gErr').textContent = j.error || 'Gagal membuat lisensi.'; return; }
  STATE.issued = j.issued;
  STATE.lastItem = j.item;
  $('#resBox').classList.remove('hide');
  $('#resId').textContent = j.item.id;
  $('#resKode').textContent = j.item.kode;
  renderHist();
  toast('Lisensi ' + j.item.id + ' berhasil dibuat!');
});

$('#btnCopyKode').addEventListener('click', () => {
  if (!STATE.lastItem) return;
  navigator.clipboard.writeText(STATE.lastItem.kode).then(() => toast('Kode lisensi disalin!'));
});
$('#btnCopyPesan').addEventListener('click', () => {
  const it = STATE.lastItem; if (!it) return;
  const msg = [
    `*Aktivasi Dynamic CMS*`,
    `Klien: ${it.klien}`,
    `Paket: ${it.paket}`,
    ...(it.data ? [`Untuk data CMS: ${it.namaData ? it.namaData + ' ' : ''}(ID Data ${it.data})`] : []),
    `Perangkat: ${it.device === '*' ? 'Semua perangkat' : it.device}`,
    `Berlaku s.d.: ${it.berlaku || 'Selamanya'}`,
    `Kuota: ${it.maxUser || 'Tak terbatas'} pengguna`,
    `Cara pakai: buka CMS → Pilih Data CMS → menu ⋮ pada data tersebut → Aktivasi → tempel kode → Pratinjau → Kirimkan.`,
    ``,
    `Kode Lisensi:`,
    it.kode,
  ].join('\n');
  navigator.clipboard.writeText(msg).then(() => toast('Pesan siap kirim disalin!'));
});

$('#btnVerif').addEventListener('click', async () => {
  const out = $('#vOut');
  out.innerHTML = '';
  const r = await fetch('/api/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kode: $('#vKode').value }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { out.innerHTML = `<span class="pill bad">${esc(j.error || 'Tidak valid')}</span>`; return; }
  const p = j.payload || {};
  out.innerHTML = `<div style="padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px solid var(--line)">
    <span class="pill ${j.valid ? 'ok' : 'bad'}">${j.valid ? 'SAH / VALID' : 'TIDAK SAH: ' + esc(j.alasan)}</span>
    <div style="margin-top:6px"><b>${esc(p.klien)}</b> · Paket <b>${esc(p.paket)}</b> · ID <code class="mono">${esc(p.id)}</code></div>
    <div class="subtd">Perangkat: <code class="mono">${esc(p.device)}</code> · Data: ${p.data ? `<code class="mono">${esc(p.data)}</code>${p.namaData ? ' (' + esc(p.namaData) + ')' : ''}` : 'semua data'} · Berlaku s.d.: <b>${esc(p.berlaku || 'Selamanya')}</b> · Kuota: ${p.maxUser || '∞'} user</div>
  </div>`;
});

init();
