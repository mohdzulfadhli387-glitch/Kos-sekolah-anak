/* ============================================================
   Pengurus Sekolah — app.js
   Rekod yuran & barang persekolahan anak (sekolah pagi + agama)
   Data: Supabase (jadual fees_children, fees_items, fees_payments)
   ============================================================ */
/* global supabase, CONFIG */

const sb = supabase.createClient(CONFIG.supabase.url, CONFIG.supabase.publishableKey);

/* Sesi: 'pagi' = Sekolah Kebangsaan, 'agama' = Sekolah Agama,
   'menengah' = Sekolah Menengah, 'kongsi' = dipakai semua sesi (dikira sekali) */
const SESI = {
  pagi:     { label: 'Sekolah Kebangsaan', short: 'Kebangsaan', icon: '🏫' },
  agama:    { label: 'Sekolah Agama',      short: 'Agama',      icon: '🕌' },
  menengah: { label: 'Sekolah Menengah',   short: 'Menengah',   icon: '🎓' },
  kongsi:   { label: 'Kongsi',             short: 'Kongsi',     icon: '🔁' }
};
const SESI_TABS = ['pagi', 'agama', 'menengah'];
const sesiLabel = s => { const x = SESI[s] || SESI.kongsi; return x.icon + ' ' + x.label; };
const sesiOptions = v => [
  ['pagi', '🏫 Sekolah Kebangsaan'], ['agama', '🕌 Sekolah Agama'],
  ['menengah', '🎓 Sekolah Menengah'], ['kongsi', '🔁 Kongsi (semua sesi)']
].map(([k, t]) => `<option value="${k}" ${String(v) === k ? 'selected' : ''}>${t}</option>`).join('');

const isGelap = () => document.documentElement.dataset.tema === 'gelap';
const temaBtn = () => `<button class="icon-btn" data-act="tema" aria-label="Tukar tema" title="Tukar tema">${isGelap() ? '☀️' : '🌙'}</button>`;
const tahunSelect = () => `<select data-change="tahun" aria-label="Tahun">${yearsList().map(y => `<option value="${y}" ${Number(y) === Number(state.tahun) ? 'selected' : ''}>${y}</option>`).join('')}</select>`;

const state = {
  session: null,
  booting: true,
  recovery: false,            // sedang set semula kata laluan (pautan e-mel)
  error: null,
  children: [],
  items: [],
  payments: [],
  katalog: [],
  trash: { children: [], items: [], payments: [] },   // rekod dipadam (boleh pulih 30 hari)
  raw: { children: [], items: [], payments: [], katalog: [] },   // semua baris (termasuk sampah)
  audit: [],                 // log aktiviti terkini
  backupAt: null,             // masa sandaran automatik terakhir (Supabase)
  tahun: new Date().getFullYear(),
  route: { name: 'home' },    // home | child | ringkasan | katalog | sampah
  childId: null,
  tab: 'pagi',                // pagi | agama | menengah
  sheet: null                 // { type, id, prefill }
};
const nSampah = () => state.trash.children.length + state.trash.items.length + state.trash.payments.length;

/* ---------------- helpers ---------------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => Number(n || 0);
const sen = n => Math.round(num(n) * 100) / 100;   // bundar ke sen — elak ralat floating point
const rm = n => 'RM ' + sen(n).toLocaleString('ms-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mesejRalat = e => {
  const m = String((e && e.message) || e || '');
  if (/JWT expired|invalid claim|not authenticated|refresh token/i.test(m)) return 'Sesi tamat. Sila log masuk semula.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Tiada sambungan internet. Semak internet dan cuba lagi.';
  return m;
};
const pad2 = n => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
const BULAN = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];
const fmtDate = iso => iso ? (+iso.slice(8, 10)) + ' ' + BULAN[(+iso.slice(5, 7)) - 1] + ' ' + iso.slice(0, 4) : '';
const pct = (a, b) => b > 0 ? Math.max(0, Math.min(100, Math.round((a / b) * 100))) : 0;

/* ---------------- data calcs ---------------- */
const childById = id => state.children.find(c => c.id === id) || null;
const itemById = id => state.items.find(i => i.id === id) || null;
const paymentsOf = itemId => state.payments.filter(p => p.item_id === itemId);
const paidOf = itemId => sen(paymentsOf(itemId).reduce((s, p) => s + num(p.jumlah), 0));
const itemTotal = it => sen(num(it.harga) * num(it.kuantiti));

function itemStatus(it) {
  const t = itemTotal(it), p = paidOf(it.id);
  if (p <= 0.005) return 'belum';
  if (p >= t - 0.005) return 'siap';
  return 'separa';
}

function itemsFor(childId, tahun) {
  return state.items.filter(i => i.child_id === childId && Number(i.tahun) === Number(tahun));
}

// Ringkasan seorang anak: kongsi masuk semua sesi, tapi dalam total dikira sekali.
function childSummary(childId, tahun) {
  let pagi = 0, agama = 0, menengah = 0, kongsi = 0, total = 0, yuran = 0, barang = 0, dibayar = 0, belum = 0;
  for (const it of itemsFor(childId, tahun)) {
    const t = itemTotal(it), p = paidOf(it.id);
    if (it.sesi === 'pagi' || it.sesi === 'kongsi') pagi += t;
    if (it.sesi === 'agama' || it.sesi === 'kongsi') agama += t;
    if (it.sesi === 'menengah' || it.sesi === 'kongsi') menengah += t;
    if (it.sesi === 'kongsi') kongsi += t;
    total += t; dibayar += p;
    if (it.jenis === 'yuran') yuran += t; else barang += t;
    if (itemStatus(it) !== 'siap') belum += Math.max(0, t - p);
  }
  total = sen(total); dibayar = sen(dibayar);
  return { pagi: sen(pagi), agama: sen(agama), menengah: sen(menengah), kongsi: sen(kongsi), total, yuran: sen(yuran), barang: sen(barang), dibayar, baki: Math.max(0, sen(total - dibayar)), belum: sen(belum), n: itemsFor(childId, tahun).length };
}

function grandSummary(tahun) {
  const g = { pagi: 0, agama: 0, menengah: 0, kongsi: 0, total: 0, yuran: 0, barang: 0, dibayar: 0, baki: 0 };
  for (const c of state.children) {
    const s = childSummary(c.id, tahun);
    g.pagi += s.pagi; g.agama += s.agama; g.menengah += s.menengah; g.kongsi += s.kongsi; g.total += s.total;
    g.yuran += s.yuran; g.barang += s.barang; g.dibayar += s.dibayar; g.baki += s.baki;
  }
  for (const k of Object.keys(g)) g[k] = sen(g[k]);
  return g;
}

// Senarai tahun: tahun semasa hingga 9 tahun ke depan (cth 2026 … 2035),
// campur tahun yang sudah ada rekod dan tahun yang sedang dipaparkan.
function yearsList(extra) {
  const nowY = new Date().getFullYear();
  const set = new Set([nowY, state.tahun]);
  for (let y = nowY; y <= nowY + 9; y++) set.add(y);
  state.items.forEach(i => { const y = Number(i.tahun); if (y) set.add(y); });
  if (extra) set.add(Number(extra));
  return [...set].filter(y => y > 2000).sort((a, b) => b - a);
}

function sortedItems(childId, tahun, tab) {
  const rank = { belum: 0, separa: 1, siap: 2 };
  return itemsFor(childId, tahun)
    .filter(i => i.sesi === tab || i.sesi === 'kongsi')
    .sort((a, b) =>
      rank[itemStatus(a)] - rank[itemStatus(b)] ||
      String(a.tarikh_perlu || '9999').localeCompare(String(b.tarikh_perlu || '9999')) ||
      num(a.sort_order) - num(b.sort_order) ||
      String(a.created_at).localeCompare(String(b.created_at)));
}

/* ---------------- render utama ---------------- */
function render() {
  const app = document.getElementById('app');
  if (state.booting) { app.innerHTML = '<div class="boot"><div class="spinner"></div></div>'; renderSheet(); return; }
  if (state.recovery && state.session) { app.innerHTML = resetHTML(); renderSheet(); return; }
  if (!state.session) { app.innerHTML = loginHTML(); renderSheet(); return; }
  if (state.error) { app.innerHTML = errorHTML(state.error); renderSheet(); return; }

  if (state.route.name === 'child' && childById(state.childId)) app.innerHTML = childHTML();
  else if (state.route.name === 'ringkasan') app.innerHTML = ringkasanHTML();
  else if (state.route.name === 'katalog') app.innerHTML = katalogHTML();
  else if (state.route.name === 'sampah') app.innerHTML = sampahHTML();
  else if (state.route.name === 'log') app.innerHTML = logHTML();
  else app.innerHTML = homeHTML();

  renderSheet();
  const kunci = state.route.name + '|' + (state.childId || '');
  if (kunci !== state._kunci) { state._kunci = kunci; window.scrollTo(0, 0); }
}

function errorHTML(msg) {
  return `<div class="auth"><div class="auth-card">
    <div class="logo">⚠️</div>
    <h1>Tak boleh buka data</h1>
    <p class="muted">${esc(msg)}</p>
    <button class="btn primary" data-act="retry">Cuba lagi</button>
    <button class="btn ghost" data-act="logout">Keluar</button>
  </div></div>`;
}

function loginHTML() {
  return `<div class="auth"><div class="auth-card">
    <img class="logo-img" src="icon-192.png" alt="Logo Pengurus Sekolah">
    <h1>Pengurus Sekolah</h1>
    <p class="muted">Yuran &amp; barang persekolahan anak — sekolah kebangsaan, sekolah agama &amp; sekolah menengah.</p>
    <form data-form="login">
      <label>E-mel<input name="email" type="email" autocomplete="username" required></label>
      <label>Kata laluan<input name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn primary big">Masuk</button>
    </form>
    <button type="button" class="link-btn" data-act="forgot">Lupa kata laluan?</button>
    ${state.error ? `<p class="err">${esc(state.error)}</p>` : ''}
  </div>
  <p class="auth-foot">🤍 Suami isteri · satu akaun · data dikongsi</p>
  </div>`;
}

function resetHTML() {
  return `<div class="auth"><div class="auth-card">
    <div class="logo">🔐</div>
    <h1>Kata laluan baharu</h1>
    <p class="muted">Masukkan kata laluan baharu — sekurang-kurangnya 12 aksara.</p>
    <form data-form="reset">
      <label>Kata laluan baharu<input name="password" type="password" autocomplete="new-password" minlength="12" required></label>
      <label>Ulang kata laluan<input name="password2" type="password" autocomplete="new-password" minlength="12" required></label>
      <button class="btn primary big">Simpan kata laluan</button>
    </form>
    ${state.error ? `<p class="err">${esc(state.error)}</p>` : ''}
  </div>
  <p class="auth-foot">🤍 Suami isteri · satu akaun · data dikongsi</p>
  </div>`;
}

function logHTML() {
  const tar = iso => {
    try { return new Date(iso).toLocaleString('ms-MY', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return String(iso || ''); }
  };
  const ikon = op => op === 'tambah' ? '➕' : op === 'ubah' ? '✏️' : op === 'padam' ? '🗑' : op === 'pulih' ? '↩' : op === 'padam kekal' ? '❌' : '•';
  const rows = (state.audit || []).map(a => `<div class="card" style="padding:10px 12px; margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;gap:8px">
        <b>${ikon(a.op)} ${esc(a.op)}</b>
        <span class="muted" style="font-size:12px">${esc(tar(a.at))}</span>
      </div>
      <div class="muted" style="margin-top:2px">${esc(a.ringkas || '')}</div>
    </div>`).join('');
  return `${header('Log aktiviti', 'home', { badge: '📜', tahun: false })}
  <main>
    <p class="note" style="margin-top:0">60 perubahan terkini · disimpan 12 bulan. Akaun dikongsi suami-isteri, jadi log tunjuk akaun yang sama.</p>
    ${rows || '<div class="card center muted" style="padding:24px">Belum ada rekod.</div>'}
  </main>`;
}

function header(title, backAct, opts) {
  const o = opts || {};
  return `<header class="top">
    ${backAct ? `<button class="icon-btn back" data-act="${backAct}" aria-label="Kembali">←</button>` : `<span class="brand-badge">${o.badge || '🏫'}</span>`}
    <div class="brand">${esc(title)}</div>
    <div class="top-actions">
      ${o.tahun === false ? '' : tahunSelect()}
      ${o.tema === false ? '' : temaBtn()}
    </div>
  </header>`;
}

/* Hero ungu: jumlah keseluruhan + progress + pecahan sesi */
function heroHTML(g, y, opts) {
  const o = opts || {};
  const p = pct(g.dibayar, g.total);
  return `<div class="hero grand">
    <span class="hero-kicker">${esc(o.kicker || 'Jumlah semua anak')} · ${y}</span>
    <div class="hero-big">${rm(g.total)}</div>
    <div class="hero-prog">
      <div class="progress"><i style="width:${p}%"></i></div>
      <span class="hero-pct">${p}% dibayar</span>
    </div>
    <div class="hero-nums">
      <div><small>Dah bayar</small><b>${rm(g.dibayar)}</b></div>
      <div><small>Baki</small><b>${rm(g.baki)}</b></div>
    </div>
    <div class="hero-sesi">
      <div class="hs"><small>🏫 Kebangsaan</small><b>${rm(g.pagi)}</b></div>
      <div class="hs"><small>🕌 Agama</small><b>${rm(g.agama)}</b></div>
      <div class="hs"><small>🎓 Menengah</small><b>${rm(g.menengah)}</b></div>
    </div>
    <div class="hero-mix">
      <span>Yuran <b>${rm(g.yuran)}</b></span>
      <span>Barang <b>${rm(g.barang)}</b></span>
      ${o.kongsi ? `<span class="kongsi-tag">🔁 Kongsi ${rm(g.kongsi)}</span>` : ''}
    </div>
    <div class="hero-note">${o.kongsi ? 'Kebangsaan + Agama + Menengah boleh lebih besar daripada Jumlah kerana 🔁 Kongsi dikira sekali sahaja.' : '🔁 Item Kongsi (cth: kasut) masuk semua sesi tetapi dikira sekali dalam Jumlah.'}</div>
  </div>`;
}
function homeHTML() {
  const g = grandSummary(state.tahun);
  const cards = state.children.map(c => {
    const s = childSummary(c.id, state.tahun);
    const prog = pct(s.dibayar, s.total);
    const chips = [
      c.darjah_pagi ? `<span class="chip c-pagi">🏫 ${esc(c.darjah_pagi)}${c.sekolah_pagi ? ' · ' + esc(c.sekolah_pagi) : ''}</span>` : '',
      c.darjah_agama ? `<span class="chip c-agama">🕌 ${esc(c.darjah_agama)}${c.sekolah_agama ? ' · ' + esc(c.sekolah_agama) : ''}</span>` : '',
      c.darjah_menengah ? `<span class="chip c-menengah">🎓 ${esc(c.darjah_menengah)}${c.sekolah_menengah ? ' · ' + esc(c.sekolah_menengah) : ''}</span>` : ''
    ].filter(Boolean).join('');
    const awal = Array.from(String(c.nama || '?').trim())[0] || '?';
    return `<button class="card child" data-act="open-child" data-id="${c.id}">
      <div class="child-head">
        <span class="avatar">${esc(awal)}</span>
        <div class="child-id">
          <span class="name">${esc(c.nama)}</span>
          ${chips ? `<div class="chips">${chips}</div>` : ''}
        </div>
        <span class="chev">›</span>
      </div>
      <div class="mini4">
        <div class="m m-pagi"><small>🏫 Kebangsaan</small><b>${rm(s.pagi)}</b></div>
        <div class="m m-agama"><small>🕌 Agama</small><b>${rm(s.agama)}</b></div>
        <div class="m m-menengah"><small>🎓 Menengah</small><b>${rm(s.menengah)}</b></div>
        <div class="m m-total"><small>Jumlah</small><b>${rm(s.total)}</b></div>
      </div>
      <div class="prog-row"><div class="progress"><i style="width:${prog}%"></i></div><span>${prog}%</span></div>
      <div class="foot">
        <span>Dah bayar ${rm(s.dibayar)}</span>
        <span>Baki: <b class="${s.baki > 0 ? 'red' : (s.total > 0 ? 'green' : '')}">${rm(s.baki)}</b></span>
      </div>
      ${s.baki === 0 && s.total > 0 ? '<div style="margin-top:9px"><span class="lunas">✓ Lunas</span></div>' : ''}
    </button>`;
  }).join('');

  return `${header('Pengurus Sekolah')}
  <main>
    ${heroHTML(g, state.tahun)}

    <div class="sec-title">Anak-anak</div>
    ${(() => {
      if (g.total > 0 || !state.items.length) return '';
      const lain = [...new Set(state.items.map(i => Number(i.tahun)))].filter(y => y && y !== Number(state.tahun)).sort((a, b) => b - a);
      if (!lain.length) return '';
      return `<div class="card" style="padding:12px 14px; background:var(--amber-bg); border-color:transparent; margin-bottom:10px">
        <b>Tiada rekod untuk tahun ${state.tahun}.</b>
        <div class="muted" style="margin-top:4px">Ada rekod dalam tahun ${lain.join(', ')}. Tukar tahun di penjuru atas untuk lihat.</div>
      </div>`;
    })()}
    <div class="row-gap">
      ${cards || '<div class="card center muted" style="padding:24px">Belum ada anak.<br>Tekan “+ Tambah anak” di bawah.</div>'}
    </div>
    <div style="height:14px"></div>
    <button class="btn primary big" data-act="new-child">+ Tambah anak</button>

    <div class="sec-title">Tindakan pantas</div>
    <div class="qa-grid">
      <button class="qa" data-act="ringkasan"><span class="qa-ico qa-1">📊</span><span><b>Ringkasan</b><small>${state.tahun}</small></span></button>
      <button class="qa" data-act="katalog"><span class="qa-ico qa-2">📋</span><span><b>Senarai Harga</b><small>anggaran</small></span></button>
      <button class="qa" data-act="export"><span class="qa-ico qa-3">📥</span><span><b>Eksport CSV</b><small>${state.tahun}</small></span></button>
      <button class="qa" data-act="pdf"><span class="qa-ico qa-4">🧾</span><span><b>PDF</b><small>kongsi / simpan</small></span></button>
    </div>
    <div class="row2">
      <button class="btn" data-act="sampah">🗑 Sampah${nSampah() ? ' (' + nSampah() + ')' : ''}</button>
      <button class="btn" data-act="backup">⬇️ Sandaran</button>
    </div>
    <div style="height:8px"></div>
    <button class="btn" data-act="restore">♻️ Pulihkan sandaran</button>
    <div style="height:8px"></div>
    <button class="btn" data-act="log">📜 Log aktiviti</button>
    ${state.backupAt ? `<p class="note center">Sandaran automatik terakhir: ${esc(new Date(state.backupAt).toLocaleDateString('ms-MY', { day: 'numeric', month: 'short', year: 'numeric' }))}</p>` : ''}
    <div style="height:6px"></div>
    <button class="btn ghost" data-act="logout">Keluar</button>
  </main>`;
}

function sampahHTML() {
  const t = state.trash;
  const tar = iso => {
    if (!iso) return '';
    try { return new Date(iso).toLocaleDateString('ms-MY', { day: 'numeric', month: 'short', year: 'numeric' }); }
    catch (err) { return ''; }
  };
  const anakMap = new Map(state.raw.children.map(c => [c.id, c]));
  const itemMap = new Map(state.raw.items.map(i => [i.id, i]));
  const kad = (kind, id, tajuk, sub, jumlah, label) => `<div class="trash-card">
      <div class="trash-head">
        <div style="min-width:0">
          <b>${esc(tajuk)}</b>
          <div class="it-sub">${sub}</div>
        </div>
        ${jumlah != null ? `<b>${rm(jumlah)}</b>` : ''}
      </div>
      <div class="row2">
        <button class="btn soft sm" data-act="restore-${kind}" data-id="${id}">↩ Pulih</button>
        <button class="btn danger sm" data-act="purge-${kind}" data-id="${id}" data-label="${esc(label)}">🗑 Padam kekal</button>
      </div>
    </div>`;

  const anak = t.children.map(c => kad('child', c.id, c.nama, 'Anak · dibuang ' + tar(c.deleted_at), null, c.nama)).join('');
  const item = t.items.map(i => {
    const c = anakMap.get(i.child_id);
    return kad('item', i.id, i.nama, esc((c ? c.nama : '?') + ' · ' + (SESI[i.sesi] || SESI.kongsi).short + ' · ' + i.tahun + ' · dibuang ' + tar(i.deleted_at)), itemTotal(i), i.nama);
  }).join('');
  const bayar = t.payments.map(p => {
    const it = itemMap.get(p.item_id);
    const c = it ? anakMap.get(it.child_id) : null;
    return kad('pay', p.id, (it ? it.nama : 'Bayaran'), esc([c ? c.nama : '', 'bayar ' + fmtDate(p.tarikh), 'dibuang ' + tar(p.deleted_at)].filter(Boolean).join(' · ')), num(p.jumlah), it ? it.nama : 'Bayaran');
  }).join('');

  const kosong = !anak && !item && !bayar;
  return `${header('Sampah', 'home', { badge: '🗑', tahun: false })}
  <main>
    <p class="note" style="margin-top:0">Rekod yang dipadam disimpan di sini selama <b>30 hari</b>. Lepas itu ia dibuang automatik. Tekan <b>↩ Pulih</b> kalau tersilap padam.</p>
    ${kosong ? '<div class="card center muted" style="padding:24px">Sampah kosong.</div>' : ''}
    ${anak ? `<div class="sec-title">Anak (${t.children.length})</div><div class="row-gap">${anak}</div>` : ''}
    ${item ? `<div class="sec-title">Item (${t.items.length})</div><div class="row-gap">${item}</div>` : ''}
    ${bayar ? `<div class="sec-title">Bayaran (${t.payments.length})</div><div class="row-gap">${bayar}</div>` : ''}
  </main>`;
}

function badgesOf(it) {
  return `<span class="tag ${it.jenis}">${it.jenis === 'yuran' ? 'Yuran' : 'Barang'}</span>` +
    (it.sesi === 'kongsi' ? `<span class="tag kongsi">🔁 Kongsi</span>` : '');
}

function itemRowHTML(it) {
  const t = itemTotal(it), st = itemStatus(it), p = paidOf(it.id);
  const qty = num(it.kuantiti);
  const overdue = it.tarikh_perlu && st !== 'siap' && it.tarikh_perlu < todayISO();
  const subParts = [];
  if (qty !== 1) subParts.push(qty + ' × ' + rm(it.harga));
  if (it.tarikh_perlu) subParts.push('<span class="' + (overdue ? 'late' : '') + '">Perlu ' + fmtDate(it.tarikh_perlu) + (overdue ? ' ⚠️ lewat' : '') + '</span>');
  if (it.nota) subParts.push(esc(it.nota));
  const pill = st === 'siap' ? 'Dah bayar' : st === 'separa' ? 'Sebahagian ' + rm(p) : 'Belum';

  return `<div class="item st-${st}" data-act="item" data-id="${it.id}">
    <button class="tick ${st === 'siap' ? 'on' : ''}" data-act="tick" data-id="${it.id}" aria-label="Tanda siap">${st === 'siap' ? '✓' : ''}</button>
    <div class="it-main">
      <div class="it-name">${esc(it.nama)} ${badgesOf(it)}</div>
      ${subParts.length ? `<div class="it-sub">${subParts.join(' · ')}</div>` : ''}
    </div>
    <div class="it-right"><b>${rm(t)}</b><span class="pill st-${st}">${pill}</span></div>
  </div>`;
}

function childHTML() {
  const c = childById(state.childId);
  const tab = state.tab;
  const list = sortedItems(c.id, state.tahun, tab);
  let jum = 0, byr = 0;
  for (const it of list) { jum += itemTotal(it); byr += paidOf(it.id); }
  const baki = Math.max(0, jum - byr);

  return `<header class="top">
    <button class="icon-btn back" data-act="home" aria-label="Kembali">←</button>
    <div class="brand">${esc(c.nama)}</div>
    <div class="top-actions">
      ${tahunSelect()}
      <button class="icon-btn" data-act="edit-child" aria-label="Edit anak">✏️</button>
    </div>
  </header>
  <main>
    <div class="tabs">
      ${SESI_TABS.map(k => {
        const n = sortedItems(c.id, state.tahun, k).length;
        return `<button class="tab ${tab === k ? 'active' : ''}" data-act="tab" data-tab="${k}"><span class="tab-ico">${SESI[k].icon}</span><span>${SESI[k].short}</span>${n ? `<span class="tab-n">${n}</span>` : ''}</button>`;
      }).join('')}
    </div>

    <div class="strip">
      <div class="s"><small>Jumlah</small><b>${rm(jum)}</b></div>
      <div class="s"><small>Dah bayar</small><b>${rm(byr)}</b></div>
      <div class="s baki ${baki === 0 ? 'zero' : ''}"><small>Baki</small><b>${rm(baki)}</b></div>
    </div>

    <div class="sec-title">${sesiLabel(tab)} · ${state.tahun}</div>
    ${list.map(itemRowHTML).join('') || `<div class="card center muted" style="padding:22px">Belum ada item untuk ${SESI[tab].label.toLowerCase()}.<br>Tekan “+ Tambah item” di bawah.</div>`}
    <div style="height:12px"></div>
    <button class="btn primary big" data-act="new-item">+ Tambah item (${SESI[tab].short})</button>
    <button class="btn soft" data-act="pakej">📋 Tambah pakej dari Senarai Harga</button>
    <p class="note">🔁 Item “Kongsi” (contoh: kasut sekolah) dipapar dalam semua tab, tapi dalam jumlah keseluruhan ia dikira <b>sekali</b> sahaja.</p>
  </main>`;
}

function ringkasanHTML() {
  const y = state.tahun;
  const g = grandSummary(y);
  const cards = state.children.map(c => {
    const s = childSummary(c.id, y);
    const awal = Array.from(String(c.nama || '?').trim())[0] || '?';
    return `<div class="card">
      <div class="child-head">
        <span class="avatar">${esc(awal)}</span>
        <div class="child-id"><span class="name">${esc(c.nama)}</span></div>
      </div>
      <div class="ring-3">
        <div><small>Jumlah</small><b>${rm(s.total)}</b></div>
        <div><small>Dibayar</small><b class="${s.dibayar > 0 ? 'green' : ''}">${rm(s.dibayar)}</b></div>
        <div><small>Baki</small><b class="${s.baki > 0 ? 'red' : (s.total > 0 ? 'green' : '')}">${rm(s.baki)}</b></div>
      </div>
      <div class="ring-sesi">
        <span class="chip c-pagi">🏫 Kebangsaan ${rm(s.pagi)}</span>
        <span class="chip c-agama">🕌 Agama ${rm(s.agama)}</span>
        <span class="chip c-menengah">🎓 Menengah ${rm(s.menengah)}</span>
      </div>
    </div>`;
  }).join('');

  return `${header('Ringkasan ' + y, 'home', { badge: '📊', tahun: false })}
  <main>
    ${heroHTML(g, y, { kicker: 'Jumlah keseluruhan', kongsi: true })}

    <div class="sec-title">Pecahan per anak · ${y}</div>
    <div class="row-gap">
      ${cards || '<div class="card center muted" style="padding:22px">Belum ada anak.</div>'}
    </div>
    <p class="note">Nota: “Kebangsaan + Agama + Menengah” boleh lebih besar daripada “Jumlah” kerana item <b>🔁 Kongsi</b> (contoh: kasut sekolah) masuk dalam setiap lajur, tetapi dikira sekali sahaja dalam Jumlah.</p>
    <div class="qa-grid">
      <button class="qa" data-act="export"><span class="qa-ico qa-3">📥</span><span><b>Eksport CSV</b><small>${y}</small></span></button>
      <button class="qa" data-act="pdf"><span class="qa-ico qa-4">🧾</span><span><b>PDF</b><small>kongsi / simpan</small></span></button>
    </div>
  </main>`;
}

/* ---------------- Laporan PDF ---------------- */
function binaPDF(tahun) {
  const y = Number(tahun);
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const M = 12, pw = W - M * 2;
  let cy = 0;
  const rp = v => 'RM ' + sen(v).toFixed(2);
  const UNGU = [76, 29, 149], FUCHSIA = [190, 24, 93], GELAP = [33, 24, 58], KELABU = [107, 99, 130], HIJAU = [21, 128, 61], MERAH = [190, 18, 60];
  const LEMBUT = [246, 242, 255], GARIS = [226, 217, 246];

  const garisKaki = () => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...KELABU);
    doc.text('Pengurus Sekolah - Tahun ' + y, M, H - 8);
    const n = doc.internal.getNumberOfPages();
    doc.text('Halaman ' + doc.internal.getCurrentPageInfo().pageNumber + ' / ' + n, W - M, H - 8, { align: 'right' });
  };
  const mukaBaru = () => { garisKaki(); doc.addPage(); cy = M; };
  const ruang = perlu => { if (cy + perlu > H - 16) mukaBaru(); };
  const potong = (txt, maxW) => {
    let s = String(txt ?? '');
    if (doc.getTextWidth(s) <= maxW) return s;
    while (s.length > 1 && doc.getTextWidth(s + '...') > maxW) s = s.slice(0, -1);
    return s + '...';
  };

  /* --- kepala --- */
  doc.setFillColor(...UNGU); doc.rect(0, 0, W, 20, 'F');
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(15);
  doc.text('PENGURUS SEKOLAH', M, 10);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
  doc.text('Laporan yuran & barang persekolahan anak', M, 15.5);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
  doc.text('Tahun ' + y, W - M, 12, { align: 'right' });
  cy = 27;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...KELABU);
  doc.text('Dijana: ' + new Date().toLocaleString('ms-MY'), M, cy); cy += 6;

  /* --- ringkasan keseluruhan --- */
  const g = grandSummary(y);
  doc.setDrawColor(...GARIS); doc.setFillColor(...LEMBUT);
  doc.roundedRect(M, cy, pw, 22, 2, 2, 'FD');
  const sel = [['Jumlah keseluruhan', rp(g.total), GELAP], ['Dah dibayar', rp(g.dibayar), HIJAU], ['Baki', rp(g.baki), g.baki > 0 ? MERAH : HIJAU]];
  sel.forEach((c, i) => {
    const x = M + 5 + i * (pw / 3);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...KELABU);
    doc.text(c[0], x, cy + 7);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...c[2]);
    doc.text(c[1], x, cy + 14);
  });
  cy += 26;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...GELAP);
  doc.text('Sekolah Kebangsaan: ' + rp(g.pagi) + '     Sekolah Agama: ' + rp(g.agama) + '     Sekolah Menengah: ' + rp(g.menengah) + '     Kongsi: ' + rp(g.kongsi), M, cy);
  cy += 9;

  /* --- jadual item: satu anak, satu sesi --- */
  const X_ITEM = M, X_HARGA = 128, X_QTY = 142, X_JUM = 166, X_BYR = 183, X_BAKI = 198;
  const kepalaJadual = () => {
    doc.setFillColor(...UNGU); doc.rect(M, cy, pw, 5.6, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(255, 255, 255);
    doc.text('Item', X_ITEM + 1.5, cy + 4);
    doc.text('Harga', X_HARGA, cy + 4, { align: 'right' });
    doc.text('Qty', X_QTY, cy + 4, { align: 'right' });
    doc.text('Jumlah', X_JUM, cy + 4, { align: 'right' });
    doc.text('Dibayar', X_BYR, cy + 4, { align: 'right' });
    doc.text('Baki', X_BAKI, cy + 4, { align: 'right' });
    cy += 5.6;
  };

  const adaItem = state.items.some(i => Number(i.tahun) === y);
  if (!adaItem) {
    doc.setFont('helvetica', 'italic'); doc.setFontSize(9); doc.setTextColor(...KELABU);
    doc.text('Tiada rekod untuk tahun ' + y + '.', M, cy); cy += 8;
  }

  for (const c of state.children) {
    const senarai = state.items.filter(i => i.child_id === c.id && Number(i.tahun) === y);
    if (!senarai.length) continue;
    ruang(16);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...GELAP);
    doc.text(c.nama, M, cy + 3);
    const s = childSummary(c.id, y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...KELABU);
    doc.text('Jumlah ' + rp(s.total) + '   Dibayar ' + rp(s.dibayar) + '   Baki ' + rp(s.baki), W - M, cy + 3, { align: 'right' });
    cy += 5.5; doc.setDrawColor(...GARIS); doc.line(M, cy, W - M, cy); cy += 4;

    for (const tab of SESI_TABS) {
      const barisTab = senarai.filter(i => i.sesi === tab || i.sesi === 'kongsi');
      if (!barisTab.length) continue;
      ruang(20);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...UNGU);
      doc.text(SESI[tab].label.toUpperCase(), M, cy + 3);
      const jumTab = barisTab.reduce((a, it) => a + itemTotal(it), 0);
      doc.text(rp(jumTab), W - M, cy + 3, { align: 'right' });
      cy += 5;
      kepalaJadual();
      barisTab.forEach((it, idx) => {
        ruang(7);
        if (idx % 2 === 1) { doc.setFillColor(...LEMBUT); doc.rect(M, cy, pw, 5.2, 'F'); }
        const t = itemTotal(it), p = paidOf(it.id), b = Math.max(0, sen(t - p));
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...GELAP);
        doc.text(potong(it.nama + (it.sesi === 'kongsi' ? ' (kongsi)' : '') + ' [' + (it.jenis === 'yuran' ? 'Yuran' : 'Barang') + ']', X_HARGA - X_ITEM - 14), X_ITEM + 1.5, cy + 3.7);
        doc.text(sen(it.harga).toFixed(2), X_HARGA, cy + 3.7, { align: 'right' });
        doc.text(String(Math.round(num(it.kuantiti))), X_QTY, cy + 3.7, { align: 'right' });
        doc.text(sen(t).toFixed(2), X_JUM, cy + 3.7, { align: 'right' });
        doc.setTextColor(...HIJAU); doc.text(sen(p).toFixed(2), X_BYR, cy + 3.7, { align: 'right' });
        doc.setTextColor(...(b > 0 ? MERAH : HIJAU)); doc.text(sen(b).toFixed(2), X_BAKI, cy + 3.7, { align: 'right' });
        cy += 5.2;
      });
      cy += 3;
    }
  }

  /* --- bayaran --- */
  const byId = new Map(state.items.map(i => [i.id, i]));
  const bayar = state.payments.filter(p => { const it = byId.get(p.item_id); return it && Number(it.tahun) === y; });
  if (bayar.length) {
    ruang(24);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...GELAP);
    doc.text('BAYARAN / PEMBELIAN', M, cy + 3); cy += 5.5;
    doc.setFillColor(...UNGU); doc.rect(M, cy, pw, 5.6, 'F');
    doc.setFontSize(7.5); doc.setTextColor(255, 255, 255);
    const cx = [M + 1.5, 50, 106, 138, 152, 174];
    ['Anak', 'Item', 'Tarikh', 'Jumlah', 'Kaedah', 'Oleh'].forEach((h, i) => {
      doc.text(h, cx[i], cy + 4, { align: i === 3 ? 'right' : 'left' });
    });
    cy += 5.6;
    bayar.forEach((p, idx) => {
      ruang(7);
      const it = byId.get(p.item_id); const c = childById(it.child_id);
      if (idx % 2 === 1) { doc.setFillColor(...LEMBUT); doc.rect(M, cy, pw, 5.2, 'F'); }
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...GELAP);
      doc.text(potong(c ? c.nama : '-', 32), cx[0], cy + 3.7);
      doc.text(potong(it.nama, 50), cx[1], cy + 3.7);
      doc.text(p.tarikh || '', cx[2], cy + 3.7);
      doc.text(sen(p.jumlah).toFixed(2), cx[3], cy + 3.7, { align: 'right' });
      doc.text(potong(p.kaedah || '-', 18), cx[4], cy + 3.7);
      doc.text(potong(p.oleh || '-', 22), cx[5], cy + 3.7);
      cy += 5.2;
    });
    cy += 4;
  }

  ruang(12);
  doc.setFont('helvetica', 'italic'); doc.setFontSize(7.5); doc.setTextColor(...KELABU);
  doc.text('Nota: item "Kongsi" (cth: kasut sekolah) dipapar dalam setiap sesi, tetapi dikira sekali sahaja dalam Jumlah keseluruhan.', M, cy + 3);
  cy += 8;
  garisKaki();
  return doc;
}

async function kongsiPDF(tahun) {
  const nama = 'pengurus-sekolah-' + tahun + '.pdf';
  const blob = binaPDF(tahun).output('blob');
  const fail = new File([blob], nama, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [fail] })) {
    try {
      await navigator.share({ files: [fail], title: nama, text: 'Kos sekolah ' + tahun });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;   // pengguna tekan Batal
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nama;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ---------------- Eksport CSV (salinan / backup) ---------------- */
const csvCell = v => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   // elak formula injection dalam Excel/Sheets
  return /[",\n\r;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const csvLine = arr => arr.map(csvCell).join(',');

function csvEksport(tahun) {
  const y = Number(tahun);
  const rows = [];
  rows.push(csvLine(['PENGURUS SEKOLAH — EKSPORT', 'Tahun ' + y, 'Dijana ' + new Date().toLocaleString('ms-MY')]));

  rows.push('');
  rows.push(csvLine(['BAHAGIAN 1: ITEM & YURAN']));
  rows.push(csvLine(['Anak', 'Tahun', 'Sesi', 'Jenis', 'Nama', 'Harga (RM)', 'Kuantiti', 'Jumlah (RM)', 'Dibayar (RM)', 'Baki (RM)', 'Status', 'Perlu bayar', 'Nota']));
  const items = state.items.filter(i => Number(i.tahun) === y);
  for (const c of state.children) {
    for (const it of items.filter(i => i.child_id === c.id)) {
      const t = itemTotal(it), p = paidOf(it.id);
      rows.push(csvLine([
        c.nama, y, (SESI[it.sesi] || SESI.kongsi).label, it.jenis === 'yuran' ? 'Yuran' : 'Barang', it.nama,
        sen(it.harga).toFixed(2), num(it.kuantiti), sen(t).toFixed(2), sen(p).toFixed(2), Math.max(0, sen(t - p)).toFixed(2),
        itemStatus(it), it.tarikh_perlu || '', it.nota || ''
      ]));
    }
  }

  rows.push('');
  rows.push(csvLine(['BAHAGIAN 2: BAYARAN / PEMBELIAN']));
  rows.push(csvLine(['Anak', 'Tahun', 'Item', 'Tarikh', 'Jumlah (RM)', 'Kaedah', 'Oleh', 'Nota']));
  const byId = new Map(state.items.map(i => [i.id, i]));
  for (const c of state.children) {
    for (const p of state.payments) {
      const it = byId.get(p.item_id);
      if (!it || it.child_id !== c.id || Number(it.tahun) !== y) continue;
      rows.push(csvLine([c.nama, y, it.nama, p.tarikh || '', sen(p.jumlah).toFixed(2), p.kaedah || '', p.oleh || '', p.nota || '']));
    }
  }

  return '\uFEFF' + rows.join('\r\n') + '\r\n';   // BOM supaya Excel baca huruf dengan betul
}

function muatTurunCSV(nama, teks) {
  const blob = new Blob([teks], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nama;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ---------------- Senarai Harga (katalog) ---------------- */
function katRowHTML(k) {
  const warna = SESI[k.sesi] ? `var(--${k.sesi})` : 'var(--line)';
  return `<div class="item" style="border-left-color:${warna}" data-act="edit-kat" data-id="${k.id}">
      <div class="it-main">
        <div class="it-name">${esc(k.nama)} ${badgesOf(k)}</div>
        <div class="it-sub">${num(k.kuantiti)} × ${rm(k.harga)}</div>
      </div>
      <div class="it-right"><b>${rm(itemTotal(k))}</b><br><span class="it-edit">✏️ Ubah</span></div>
    </div>`;
}

function katalogHTML() {
  const list = state.katalog.slice().sort((a, b) => num(a.sort_order) - num(b.sort_order) || String(a.nama).localeCompare(String(b.nama)));
  const rows = [...SESI_TABS, 'kongsi'].map(key => {
    const items = list.filter(k => k.sesi === key);
    if (!items.length) return '';
    const tot = items.reduce((s, k) => s + itemTotal(k), 0);
    return `<div class="sec-title"><span class="kat-dot dot-${key}"></span>${sesiLabel(key)}<span class="kat-jum">${rm(tot)}</span></div>${items.map(katRowHTML).join('')}`;
  }).join('');
  const jumSemua = list.reduce((s, k) => s + itemTotal(k), 0);

  return `${header('Senarai Harga', 'home', { badge: '📋', tahun: false })}
  <main>
    <p class="note" style="margin-top:0">Harga di sini ialah <b>anggaran</b>. Tekan mana-mana item untuk ubah harga atau kuantiti bila kau tahu harga sebenar. Lepas tu, dalam skrin anak, tekan <b>📋 Tambah pakej</b> — semua item masuk sendiri dengan harga ini dan terus dikira.</p>
    ${list.length ? `<div class="kat-jumlah"><span>Jumlah semua (${list.length} item)</span><b>${rm(jumSemua)}</b></div>` : ''}
    ${rows || '<div class="card center muted" style="padding:20px">Senarai harga kosong.</div>'}
    <div style="height:12px"></div>
    <button class="btn primary big" data-act="new-kat">+ Tambah item senarai harga</button>
  </main>`;
}

function katFormHTML(k) {
  const v = k || { nama: '', jenis: 'barang', sesi: 'pagi', harga: '', kuantiti: 1 };
  const sel = (a, b) => (String(a) === String(b) ? 'selected' : '');
  return `${sheetHead(k ? 'Edit senarai harga' : 'Tambah senarai harga')}
  <form data-form="kat" data-id="${k ? k.id : ''}">
    <label>Nama item<input name="nama" value="${esc(v.nama)}" required placeholder="cth: Baju sekolah, Kasut"></label>
    <div class="grid2">
      <div><label>Jenis
        <select name="jenis">
          <option value="barang" ${sel(v.jenis, 'barang')}>Barang</option>
          <option value="yuran" ${sel(v.jenis, 'yuran')}>Yuran</option>
        </select></label></div>
      <div><label>Sesi
        <select name="sesi">${sesiOptions(v.sesi)}</select></label></div>
      <div><label>Harga seunit (RM)<input name="harga" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(v.harga)}" required></label></div>
      <div><label>Kuantiti (bilangan, mesti bulat: 1, 2, 3…)<input name="kuantiti" type="number" inputmode="numeric" step="1" min="1" value="${esc(v.kuantiti)}" required></label></div>
    </div>
    <button class="btn primary big">Simpan</button>
  </form>
  ${k ? `<div class="divider"></div><button class="btn danger" data-act="delete-kat" data-id="${k.id}">🗑 Padam dari senarai</button>` : ''}`;
}

function pakejHTML() {
  const c = childById(state.childId);
  if (!c) return '';
  const kunci = i => [i.sesi, i.jenis, String(i.nama).trim().toLowerCase()].join('|');
  const ada = new Set(itemsFor(c.id, state.tahun).map(kunci));
  const list = state.katalog
    .filter(k => k.aktif !== false && (k.sesi === state.tab || k.sesi === 'kongsi'))
    .sort((a, b) => num(a.sort_order) - num(b.sort_order));
  const rows = list.map(k => {
    const dah = ada.has(kunci(k));
    return `<label class="kat-row">
      <input type="checkbox" name="kat" value="${k.id}" ${dah ? '' : 'checked'}>
      <span style="flex:1">
        <b>${esc(k.nama)}</b>${k.sesi === 'kongsi' ? ' 🔁' : ''}${dah ? ' <span class="tag" style="background:var(--green-bg);color:var(--green)">sudah ada</span>' : ''}<br>
        <small class="muted">${num(k.kuantiti)} × ${rm(k.harga)}</small>
      </span>
      <b>${rm(itemTotal(k))}</b>
    </label>`;
  }).join('');

  return `${sheetHead('Tambah pakej — ' + SESI[state.tab].label, esc(c.nama) + ' · ' + state.tahun)}
  <form data-form="pakej">
    ${rows || '<p class="muted">Senarai harga kosong. Pergi ke 📋 Senarai Harga untuk isi dulu.</p>'}
    <button class="btn primary big" ${list.length ? '' : 'disabled'}>+ Tambah item yang ditanda</button>
  </form>
  <p class="note">Item “sudah ada” tak ditanda — tick balik kalau nak tambah lagi satu.</p>`;
}

/* ---------------- bottom sheet ---------------- */
function sheetShell(inner) {
  return `<div class="sheet-back" data-act="close-sheet"></div><div class="sheet"><div class="sheet-grip"></div>${inner}</div>`;
}

function renderSheet() {
  const wrap = document.getElementById('sheet');
  const s = state.sheet;
  if (!s) { wrap.className = 'sheet-wrap'; wrap.innerHTML = ''; wrap.setAttribute('aria-hidden', 'true'); return; }
  // Kalau rekod dah dipadam (cth dari telefon pasangan), tutup sheet & muat semula data
  const dahHilang =
    ((s.type === 'itemDetail' || s.type === 'bayar' || (s.type === 'itemForm' && s.id)) && !itemById(s.id)) ||
    (s.type === 'childForm' && s.id && !childById(s.id)) ||
    ((s.type === 'itemForm' && !s.id) && !childById(state.childId)) ||
    (s.type === 'pakej' && !childById(state.childId)) ||
    (s.type === 'katForm' && s.id && !state.katalog.some(k => k.id === s.id));
  if (dahHilang) {
    state.sheet = null;
    wrap.className = 'sheet-wrap'; wrap.innerHTML = ''; wrap.setAttribute('aria-hidden', 'true');
    if (state.session) reload().then(render);
    return;
  }
  let inner = '';
  if (s.type === 'childForm') inner = childFormHTML(s.id ? childById(s.id) : null);
  else if (s.type === 'itemForm') inner = itemFormHTML(s.id ? itemById(s.id) : null, s.prefill || {});
  else if (s.type === 'bayar') inner = bayarHTML(itemById(s.id), s.prefill);
  else if (s.type === 'itemDetail') inner = itemDetailHTML(itemById(s.id));
  else if (s.type === 'katForm') inner = katFormHTML(s.id ? state.katalog.find(k => k.id === s.id) : null);
  else if (s.type === 'pakej') inner = pakejHTML();
  else if (s.type === 'forgot') inner = forgotHTML();
  else if (s.type === 'purge') inner = purgeHTML(s);
  else if (s.type === 'restore') inner = restoreHTML(s);
  else if (s.type === 'resetLink') inner = resetLinkHTML(s);
  wrap.className = 'sheet-wrap open';
  wrap.innerHTML = sheetShell(inner);
  wrap.setAttribute('aria-hidden', 'false');
}

function sheetHead(title, sub) {
  return `<div class="sheet-head">
    <div><h2>${esc(title)}</h2>${sub ? `<p class="sub">${sub}</p>` : ''}</div>
    <button class="x" data-act="close-sheet" aria-label="Tutup">✕</button>
  </div>`;
}

function forgotHTML() {
  return `${sheetHead('Lupa kata laluan', 'Masukkan e-mel akaun. Kami hantar pautan untuk set semula kata laluan.')}
  <form data-form="forgot">
    <label>E-mel<input name="email" type="email" autocomplete="username" required></label>
    <button class="btn primary big">Hantar pautan</button>
  </form>
  <p class="note">Kalau e-mel tak sampai dalam beberapa minit, semak folder Spam. Had hantar e-mel Supabase: 2 sejam.</p>`;
}

function resetLinkHTML(s) {
  return `${sheetHead('Set semula kata laluan', 'E-mel dihantar ke ' + esc(s.email || '') + '.')}
  <p class="muted" style="margin:0 0 8px">Buka e-mel itu, <b>tekan lama</b> butang “Reset password” → pilih <b>Copy link</b> (jangan tekan untuk buka). Kemudian tampal pautan itu di sini:</p>
  <form data-form="reset-link">
    <label>Pautan dari e-mel<input name="pautan" inputmode="url" autocomplete="off" required placeholder="https://..."></label>
    <button class="btn primary big">Teruskan</button>
  </form>
  <p class="note">Pautan hanya boleh guna sekali dan sah 1 jam. Kalau dah tertekan dan app terbuka di skrin utama, minta pautan baru.</p>`;
}

function purgeHTML(s) {
  return `${sheetHead('Padam kekal', 'Rekod ini akan dibuang terus dan tak boleh dipulihkan.')}
  <form data-form="purge" data-kind="${esc(s.kind)}" data-id="${esc(s.id)}">
    <p class="muted" style="margin:0 0 8px">Taip <b>PADAM</b> untuk sahkan: <b>${esc(s.label || 'rekod ini')}</b></p>
    <label>Taip PADAM<input name="sah" autocomplete="off" autocapitalize="characters" required></label>
    <button class="btn danger big">Padam kekal</button>
  </form>`;
}

function restoreHTML(s) {
  const head = sheetHead('Pulihkan sandaran', 'Gantikan semua data sekarang dengan isi fail sandaran.');
  if (!s.data) {
    return `${head}
    <form data-form="restore-file">
      <label>Pilih fail sandaran (.json)<input id="failPulih" type="file" accept=".json,application/json"></label>
    </form>
    <p class="note">Guna fail yang dimuat turun dengan butang ⬇️ Sandaran. Data sekarang tak diubah lagi sehingga kau tekan “Pulihkan sekarang”.</p>`;
  }
  const bil = a => (Array.isArray(a) ? a.length : 0);
  const d = s.data;
  return `${head}
  <div class="card" style="padding:12px 14px; margin-bottom:10px">
    <b>${esc(s.nama || 'fail sandaran')}</b>
    <div class="muted">${bil(d.fees_children)} anak · ${bil(d.fees_items)} item · ${bil(d.fees_payments)} bayaran · ${bil(d.fees_katalog)} harga katalog</div>
    ${d.dimuat_turun ? `<div class="muted">Dibuat: ${esc(new Date(d.dimuat_turun).toLocaleString('ms-MY'))}</div>` : ''}
  </div>
  <p class="muted" style="margin:0 0 8px">Semua data sekarang akan <b>diganti</b>. Salinan keadaan semasa disimpan automatik dulu. Taip <b>PULIH</b> untuk sahkan:</p>
  <form data-form="restore">
    <label>Taip PULIH<input name="sah" autocomplete="off" autocapitalize="characters" required></label>
    <button class="btn danger big">Pulihkan sekarang</button>
  </form>
  <div style="height:8px"></div>
  <button class="btn ghost" data-act="restore">Pilih fail lain</button>`;
}

function childFormHTML(c) {
  return `${sheetHead(c ? 'Edit anak' : 'Tambah anak', c ? '' : 'Isi yang berkenaan sahaja — boleh kosongkan sekolah yang belum masuk')}
  <form data-form="child" data-id="${c ? c.id : ''}">
    <label>Nama penuh / panggilan<input name="nama" value="${esc(c ? c.nama : '')}" required placeholder="cth: Ahmad"></label>
    <div class="sec-title" style="margin:14px 0 0">🏫 Sekolah Kebangsaan</div>
    <div class="grid2">
      <div><label>Darjah<input name="darjah_pagi" value="${esc(c ? c.darjah_pagi : '')}" placeholder="cth: Darjah 3"></label></div>
      <div><label>Sekolah<input name="sekolah_pagi" value="${esc(c ? c.sekolah_pagi : '')}" placeholder="cth: SK Taman"></label></div>
    </div>
    <div class="sec-title" style="margin:14px 0 0">🕌 Sekolah Agama</div>
    <div class="grid2">
      <div><label>Darjah<input name="darjah_agama" value="${esc(c ? c.darjah_agama : '')}" placeholder="cth: Tahun 2"></label></div>
      <div><label>Sekolah<input name="sekolah_agama" value="${esc(c ? c.sekolah_agama : '')}" placeholder="cth: KAFA"></label></div>
    </div>
    <div class="sec-title" style="margin:14px 0 0">🎓 Sekolah Menengah</div>
    <div class="grid2">
      <div><label>Tingkatan<input name="darjah_menengah" value="${esc(c ? c.darjah_menengah : '')}" placeholder="cth: Tingkatan 1"></label></div>
      <div><label>Sekolah<input name="sekolah_menengah" value="${esc(c ? c.sekolah_menengah : '')}" placeholder="cth: SMK Taman"></label></div>
    </div>
    <button class="btn primary big">Simpan</button>
  </form>
  ${c ? `<div class="divider"></div><button class="btn danger" data-act="delete-child" data-id="${c.id}">🗑 Padam anak ini</button>` : ''}`;
}

function itemFormHTML(it, prefill) {
  const v = it || { nama: '', jenis: prefill.jenis || 'yuran', sesi: prefill.sesi || state.tab || 'pagi', harga: '', kuantiti: 1, tarikh_perlu: '', tahun: state.tahun, nota: '' };
  const sel = (a, b) => (String(a) === String(b) ? 'selected' : '');
  const anak = it ? childById(it.child_id) : childById(state.childId);
  return `${sheetHead(it ? 'Edit item' : 'Tambah item', esc(anak ? anak.nama : '—'))}
  <form data-form="item" data-id="${it ? it.id : ''}" data-child="${it ? it.child_id : state.childId}">
    <label>Nama item<input name="nama" value="${esc(v.nama)}" required placeholder="cth: Buku teks, Baju putih, PIBG"></label>
    <div class="grid2">
      <div><label>Jenis
        <select name="jenis">
          <option value="yuran" ${sel(v.jenis, 'yuran')}>Yuran</option>
          <option value="barang" ${sel(v.jenis, 'barang')}>Barang</option>
        </select></label></div>
      <div><label>Sesi
        <select name="sesi">${sesiOptions(v.sesi)}</select></label></div>
      <div><label>Harga seunit (RM)<input name="harga" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(v.harga)}" required placeholder="0.00"></label></div>
      <div><label>Kuantiti (bilangan, mesti bulat: 1, 2, 3…)<input name="kuantiti" type="number" inputmode="numeric" step="1" min="1" value="${esc(v.kuantiti)}" required></label></div>
      <div><label>Tarikh perlu bayar (jika ada)<input name="tarikh_perlu" type="date" value="${esc(v.tarikh_perlu || '')}"></label></div>
      <div><label>Tahun
        <select name="tahun">${yearsList(v.tahun).map(y => `<option value="${y}" ${Number(y) === Number(v.tahun) ? 'selected' : ''}>${y}</option>`).join('')}</select></label></div>
    </div>
    <label>Nota (pilihan)<input name="nota" value="${esc(v.nota || '')}" placeholder="cth: beli di koperasi"></label>
    <button class="btn primary big">Simpan</button>
  </form>
  ${it ? `<div class="divider"></div><button class="btn danger" data-act="delete-item" data-id="${it.id}">🗑 Padam item ini</button>` : ''}`;
}

function itemDetailHTML(it) {
  const t = itemTotal(it), p = paidOf(it.id), st = itemStatus(it), baki = Math.max(0, sen(t - p));
  const pays = paymentsOf(it.id);
  const rows = pays.length ? pays.map(pay => `<div class="pay-row">
      <div>
        <b>${rm(pay.jumlah)}</b> · ${fmtDate(pay.tarikh)}
        <div class="muted" style="font-size:12px">${esc([pay.oleh, pay.kaedah, pay.nota].filter(Boolean).join(' · ') || '—')}</div>
      </div>
      <button class="del" data-act="del-pay" data-id="${pay.id}" aria-label="Padam bayaran">✕</button>
    </div>`).join('') : '<p class="muted" style="font-size:13.5px">Belum ada bayaran.</p>';

  return `${sheetHead(it.nama, badgesOf(it))}
    <div class="stat-box">
      <div class="stat-line"><span>Jumlah harga</span><b>${rm(t)}</b></div>
      ${num(it.kuantiti) !== 1 ? `<div class="stat-line"><span>Kiraan</span><span>${num(it.kuantiti)} × ${rm(it.harga)}</span></div>` : ''}
      <div class="stat-line"><span>Dah bayar</span><b style="${st === 'siap' ? 'color:var(--green)' : ''}">${rm(p)}</b></div>
      <div class="stat-line"><span>Baki</span><b style="color:${baki > 0 ? 'var(--red)' : 'var(--green)'}">${rm(baki)}</b></div>
      ${it.tarikh_perlu ? `<div class="stat-line"><span>Perlu bayar</span><span>${fmtDate(it.tarikh_perlu)}</span></div>` : ''}
      ${it.nota ? `<div class="stat-line"><span>Nota</span><span>${esc(it.nota)}</span></div>` : ''}
    </div>
    <div class="divider"></div>
    <div class="sec-title" style="margin-top:0">Bayaran (${pays.length})</div>
    ${rows}
    <div class="divider"></div>
    ${baki > 0 ? `<button class="btn primary big" data-act="bayar" data-id="${it.id}" data-amount="${baki}">+ Rekod bayaran${it.jenis === 'barang' ? ' / dah beli' : ''}</button>` : ''}
    <div class="row2">
      <button class="btn" data-act="edit-item" data-id="${it.id}">✏️ Edit</button>
      <button class="btn danger" data-act="delete-item" data-id="${it.id}">🗑 Padam</button>
    </div>`;
}

function bayarHTML(it, prefill) {
  const t = itemTotal(it), p = paidOf(it.id), baki = Math.max(0, sen(t - p));
  const amt = prefill != null ? prefill : baki;
  return `${sheetHead(it.jenis === 'barang' ? 'Dah beli' : 'Rekod bayaran', esc(it.nama) + ' · jumlah ' + rm(t) + ' · baki ' + rm(baki))}
  <form data-form="bayar" data-id="${it.id}">
    <label>Jumlah (RM)<input name="jumlah" type="number" inputmode="decimal" step="0.01" min="0.01" value="${amt.toFixed(2)}" required></label>
    <p class="note" style="margin:-4px 0 10px">Baki semasa: <b>${rm(baki)}</b>. Kalau harga sebenar lebih tinggi, edit harga item dulu.</p>
    <div class="grid2">
      <div><label>Tarikh<input name="tarikh" type="date" value="${todayISO()}" required></label></div>
      <div><label>Kaedah
        <select name="kaedah">
          <option>Tunai</option>
          <option>Online / transfer</option>
          <option>Kad</option>
          <option>Lain-lain</option>
        </select></label></div>
    </div>
    <label>Siapa bayar<input name="oleh" list="oleh-list" placeholder="Suami / Isteri"></label>
    <datalist id="oleh-list"><option>Suami</option><option>Isteri</option></datalist>
    <label>Nota (pilihan)<input name="nota" placeholder="cth: bayar di kaunter"></label>
    <button class="btn primary big">Simpan bayaran</button>
  </form>`;
}

/* ---------------- actions ---------------- */
// Ambil semua baris (PostgREST hadkan 1000 baris setiap permintaan → ambil berulang)
async function ambilSemua(bina) {
  const saiz = 1000; let semua = [];
  for (let mula = 0; ; mula += saiz) {
    const { data, error } = await bina().range(mula, mula + saiz - 1);
    if (error) return { data: null, error };
    semua = semua.concat(data || []);
    if (!data || data.length < saiz) break;
  }
  return { data: semua, error: null };
}

async function reload() {
  const [c, i, p, k, b, a] = await Promise.all([
    ambilSemua(() => sb.from('fees_children').select('*').order('sort_order').order('created_at').order('id')),
    ambilSemua(() => sb.from('fees_items').select('*').order('sort_order').order('created_at').order('id')),
    ambilSemua(() => sb.from('fees_payments').select('*').order('tarikh').order('id')),
    ambilSemua(() => sb.from('fees_katalog').select('*').order('sort_order').order('created_at').order('id')),
    sb.from('fees_backups').select('created_at').order('created_at', { ascending: false }).limit(1),
    sb.from('fees_audit').select('at,op,ringkas').order('at', { ascending: false }).limit(60)
  ]);
  const ralat = c.error || i.error || p.error || k.error;
  if (ralat) { state.error = mesejRalat(ralat); render(); return false; }
  const raw = { children: c.data || [], items: i.data || [], payments: p.data || [], katalog: k.data || [] };
  state.raw = raw;
  state.katalog = raw.katalog;
  state.children = raw.children.filter(x => !x.deleted_at);
  const anakAktif = new Set(state.children.map(x => x.id));
  state.items = raw.items.filter(x => !x.deleted_at && anakAktif.has(x.child_id));
  const itemAktif = new Set(state.items.map(x => x.id));
  state.payments = raw.payments.filter(x => !x.deleted_at && itemAktif.has(x.item_id));
  state.trash = {
    children: raw.children.filter(x => x.deleted_at),
    items: raw.items.filter(x => x.deleted_at && anakAktif.has(x.child_id)),
    payments: raw.payments.filter(x => x.deleted_at && itemAktif.has(x.item_id))
  };
  state.backupAt = (b && b.data && b.data[0] && b.data[0].created_at) || null;
  state.audit = (a && a.data) || [];
  state.error = null;
  return true;
}

async function loadAll() {
  state.booting = true; render();
  // Semak allowlist
  const { data: allowed, error: e0 } = await sb.rpc('is_fees_user');
  if (e0) { state.error = mesejRalat(e0); state.booting = false; render(); return; }
  if (!allowed) { state.error = 'Akaun ini tiada akses ke app Pengurus Sekolah.'; state.booting = false; render(); return; }
  await reload();
  state.booting = false;
  render();
}

let _toastTimer = null;
function toastMsg(m) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.textContent = m;
  el.classList.add('show');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove('show'), 3400);
}

function muatTurunJSON(nama, objek) {
  const blob = new Blob([JSON.stringify(objek, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nama;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function muatTurunSandaran() {
  muatTurunJSON('pengurus-sekolah-sandaran-' + todayISO() + '.json', {
    app: 'kos-sekolah',
    version: 1,
    dimuat_turun: new Date().toISOString(),
    fees_children: state.raw.children,
    fees_items: state.raw.items,
    fees_payments: state.raw.payments,
    fees_katalog: state.raw.katalog
  });
  toastMsg('Fail sandaran dimuat turun.');
}

const mesejSimpan = e => {
  const m = mesejRalat(e);
  if (/fees_items_uniq_active|duplicate key/i.test(m)) return 'Item dengan nama sama untuk anak, tahun & sesi ini sudah ada.';
  if (/Tarikh bayaran tidak boleh/i.test(m)) return 'Tarikh bayaran tidak boleh pada masa hadapan.';
  if (/melebihi baki/i.test(m)) return m;
  return 'Gagal simpan: ' + m;
};

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id;

  if (act === 'close-sheet') { state.sheet = null; renderSheet(); return; }

  if (act === 'tema') {
    const gelap = !isGelap();
    if (gelap) document.documentElement.dataset.tema = 'gelap';
    else delete document.documentElement.dataset.tema;
    try { localStorage.setItem('kos-tema', gelap ? 'gelap' : 'cerah'); } catch (err) {}
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', gelap ? '#120d22' : '#4c1d95');
    render(); return;
  }

  if (act === 'logout') {
    await sb.auth.signOut();
    state.session = null; state.sheet = null; state.error = null; state.recovery = false;
    state.children = []; state.items = []; state.payments = []; state.katalog = [];
    state.trash = { children: [], items: [], payments: [] };
    state.raw = { children: [], items: [], payments: [], katalog: [] };
    state.backupAt = null;
    state.childId = null; state.route = { name: 'home' }; state._kunci = null;
    render(); return;
  }
  if (act === 'retry') { await loadAll(); return; }

  if (act === 'open-child') { state.route = { name: 'child' }; state.childId = id; state.tab = 'pagi'; state.sheet = null; render(); return; }
  if (act === 'home') { state.route = { name: 'home' }; state.sheet = null; render(); return; }
  if (act === 'ringkasan') { state.route = { name: 'ringkasan' }; render(); return; }
  if (act === 'katalog') { state.route = { name: 'katalog' }; state.sheet = null; render(); return; }
  if (act === 'export') {
    try {
      muatTurunCSV('pengurus-sekolah-' + state.tahun + '.csv', csvEksport(state.tahun));
    } catch (err) { toastMsg('Gagal eksport: ' + (err && err.message ? err.message : err)); }
    return;
  }
  if (act === 'pdf') {
    try { await kongsiPDF(state.tahun); }
    catch (err) { toastMsg('Gagal buat PDF: ' + (err && err.message ? err.message : err)); }
    return;
  }
  if (act === 'sampah') { state.route = { name: 'sampah' }; state.sheet = null; render(); return; }
  if (act === 'log') { state.route = { name: 'log' }; state.sheet = null; await reload(); render(); return; }
  if (act === 'forgot') { state.sheet = { type: 'forgot' }; renderSheet(); return; }
  if (act === 'backup') { try { muatTurunSandaran(); } catch (err) { toastMsg('Gagal muat turun sandaran.'); } return; }
  if (act === 'restore') { state.sheet = { type: 'restore', data: null }; renderSheet(); return; }
  if (act === 'purge-child' || act === 'purge-item' || act === 'purge-pay') {
    state.sheet = { type: 'purge', kind: act.slice(6), id, label: el.dataset.label || '' };
    renderSheet(); return;
  }
  if (act === 'restore-child') {
    const { error } = await sb.from('fees_children').update({ deleted_at: null }).eq('id', id);
    if (error) { toastMsg('Gagal pulih: ' + mesejRalat(error)); return; }
    await reload(); render(); toastMsg('Anak dipulihkan.'); return;
  }
  if (act === 'restore-item') {
    const { error } = await sb.from('fees_items').update({ deleted_at: null }).eq('id', id);
    if (error) { toastMsg('Gagal pulih: ' + mesejSimpan(error)); return; }
    await reload(); render(); toastMsg('Item dipulihkan.'); return;
  }
  if (act === 'restore-pay') {
    const p = state.raw.payments.find(x => x.id === id);
    const it = p ? state.raw.items.find(x => x.id === p.item_id) : null;
    if (!p || !it) { await reload(); render(); return; }
    if (paidOf(it.id) + num(p.jumlah) > itemTotal(it) + 0.01) {
      toastMsg('Tak boleh pulih: jumlah bayaran akan melebihi harga item (' + rm(itemTotal(it)) + ').');
      return;
    }
    const { error } = await sb.from('fees_payments').update({ deleted_at: null }).eq('id', id);
    if (error) { toastMsg('Gagal pulih: ' + mesejSimpan(error)); return; }
    await reload(); render(); toastMsg('Bayaran dipulihkan.'); return;
  }
  if (act === 'new-kat') { state.sheet = { type: 'katForm', id: null }; renderSheet(); return; }
  if (act === 'edit-kat') { state.sheet = { type: 'katForm', id }; renderSheet(); return; }
  if (act === 'pakej') { state.sheet = { type: 'pakej' }; renderSheet(); return; }
  if (act === 'delete-kat') {
    const k = state.katalog.find(x => x.id === id);
    if (!k) return;
    if (!confirm('Padam “' + k.nama + '” dari senarai harga?')) return;
    const { error } = await sb.from('fees_katalog').delete().eq('id', id);
    if (error) { toastMsg('Gagal: ' + mesejRalat(error)); return; }
    state.sheet = null; await reload(); render(); return;
  }
  if (act === 'tab') { state.tab = el.dataset.tab; render(); return; }

  if (act === 'new-child') { state.sheet = { type: 'childForm', id: null }; renderSheet(); return; }
  if (act === 'edit-child') { state.sheet = { type: 'childForm', id: state.childId }; renderSheet(); return; }
  if (act === 'new-item') { state.sheet = { type: 'itemForm', id: null, prefill: { sesi: state.tab } }; renderSheet(); return; }
  if (act === 'item') { state.sheet = { type: 'itemDetail', id }; renderSheet(); return; }
  if (act === 'edit-item') { state.sheet = { type: 'itemForm', id }; renderSheet(); return; }
  if (act === 'bayar') { state.sheet = { type: 'bayar', id, prefill: el.dataset.amount ? Number(el.dataset.amount) : null }; renderSheet(); return; }

  if (act === 'tick') {
    const it = itemById(id);
    if (!it) return;
    if (itemStatus(it) === 'siap') {
      if (!confirm('Buang semua bayaran untuk “' + it.nama + '”?\nItem akan jadi “Belum” semula. Bayaran boleh dipulihkan dalam Sampah (30 hari).')) return;
      const { error } = await sb.from('fees_payments').update({ deleted_at: new Date().toISOString() }).eq('item_id', it.id).is('deleted_at', null);
      if (error) { toastMsg('Gagal: ' + mesejRalat(error)); return; }
      state.sheet = null; await reload(); render(); toastMsg('Bayaran dipindah ke Sampah.'); return;
    }
    const baki = Math.max(0, sen(itemTotal(it) - paidOf(it.id)));
    state.sheet = { type: 'bayar', id, prefill: baki }; renderSheet(); return;
  }

  if (act === 'del-pay') {
    if (!confirm('Buang bayaran ini? Ia dipindah ke Sampah dan boleh dipulihkan dalam 30 hari.')) return;
    const { error } = await sb.from('fees_payments').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (error) { toastMsg('Gagal: ' + mesejRalat(error)); return; }
    await reload();
    // kekal dalam detail item
    renderSheet(); render(); toastMsg('Bayaran dipindah ke Sampah.'); return;
  }

  if (act === 'delete-item') {
    const it = itemById(id);
    if (!it) return;
    if (!confirm('Buang item “' + it.nama + '” beserta bayarannya? Ia dipindah ke Sampah dan boleh dipulihkan dalam 30 hari.')) return;
    const { error } = await sb.from('fees_items').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (error) { toastMsg('Gagal: ' + mesejRalat(error)); return; }
    state.sheet = null; await reload(); render(); toastMsg('Item dipindah ke Sampah.'); return;
  }

  if (act === 'delete-child') {
    const c = childById(id);
    if (!c) return;
    if (!confirm('Buang “' + c.nama + '” beserta SEMUA item & bayarannya? Ia dipindah ke Sampah dan boleh dipulihkan dalam 30 hari.')) return;
    const { error } = await sb.from('fees_children').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (error) { toastMsg('Gagal: ' + mesejRalat(error)); return; }
    state.sheet = null; state.route = { name: 'home' }; await reload(); render(); toastMsg(c.nama + ' dipindah ke Sampah.'); return;
  }
});

document.addEventListener('change', (e) => {
  if (e.target.matches('[data-change="tahun"]')) {
    state.tahun = Number(e.target.value);
    render();
    return;
  }
  if (e.target.matches('#failPulih')) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { toastMsg('Fail terlalu besar (had 5 MB).'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const d = JSON.parse(String(reader.result || ''));
        if (!d || typeof d !== 'object' || !Array.isArray(d.fees_children) || !Array.isArray(d.fees_items) || !Array.isArray(d.fees_payments)) throw new Error('bukan fail sandaran');
        state.sheet = { type: 'restore', data: d, nama: f.name };
        renderSheet();
      } catch (err) {
        toastMsg('Fail sandaran tidak sah.');
      }
    };
    reader.onerror = () => toastMsg('Gagal baca fail.');
    reader.readAsText(f);
  }
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const kind = f.dataset.form;
  const fd = new FormData(f);
  const btn = f.querySelector('button[type="submit"], .btn.primary');
  if (btn) { btn.disabled = true; }

  try {
    if (kind === 'login') {
      const email = String(fd.get('email') || '').trim();
      const password = String(fd.get('password') || '');
      const { data: signIn, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) { state.error = error.message === 'Invalid login credentials' ? 'E-mel atau kata laluan salah.' : error.message; render(); return; }
      state.error = null;
      state.session = (signIn && signIn.session) || (await sb.auth.getSession()).data.session;
      await loadAll();
      return;
    }

    if (kind === 'forgot') {
      const email = String(fd.get('email') || '').trim();
      const redirectTo = location.origin + location.pathname;
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
      if (error && /rate limit|too many/i.test(error.message)) { toastMsg('Terlalu banyak cubaan. Cuba lagi sejam kemudian.'); return; }
      if (error && !/not found|user/i.test(error.message)) { toastMsg('Gagal hantar: ' + mesejRalat(error)); return; }
      state.sheet = { type: 'resetLink', email };
      renderSheet();
      toastMsg('Kalau e-mel itu berdaftar, pautan set semula telah dihantar. Semak peti masuk & Spam.');
      return;
    }

    if (kind === 'reset-link') {
      const mentah = String(fd.get('pautan') || '').trim();
      let token = null, at = null, rt = null;
      try {
        const u = new URL(mentah);
        token = u.searchParams.get('token');
        if (!token && u.hash) {
          const h = new URLSearchParams(u.hash.replace(/^#/, ''));
          at = h.get('access_token'); rt = h.get('refresh_token');
        }
      } catch (err) {
        const m = mentah.match(/[?&]token=([^&\s]+)/);
        if (m) token = decodeURIComponent(m[1]);
        const ma = mentah.match(/access_token=([^&\s]+)/), mr = mentah.match(/refresh_token=([^&\s]+)/);
        if (ma) at = decodeURIComponent(ma[1]);
        if (mr) rt = decodeURIComponent(mr[1]);
      }
      let sesi = null;
      if (token) {
        const { data, error } = await sb.auth.verifyOtp({ token_hash: token, type: 'recovery' });
        if (error || !data || !data.session) { toastMsg('Pautan tidak sah atau dah tamat tempoh. Minta e-mel baru.'); return; }
        sesi = data.session;
      } else if (at && rt) {
        const { data, error } = await sb.auth.setSession({ access_token: at, refresh_token: rt });
        if (error || !data || !data.session) { toastMsg('Pautan tidak sah atau dah tamat tempoh. Minta e-mel baru.'); return; }
        sesi = data.session;
      } else {
        toastMsg('Pautan tidak sah. Salin semula pautan dari e-mel.');
        return;
      }
      state.session = sesi; state.recovery = true; state.sheet = null;
      render();
      toastMsg('Pautan sah. Taip kata laluan baharu.');
      return;
    }

    if (kind === 'reset') {
      const p1 = String(fd.get('password') || ''), p2 = String(fd.get('password2') || '');
      if (p1.length < 12) { toastMsg('Kata laluan perlu sekurang-kurangnya 12 aksara.'); return; }
      if (p1 !== p2) { toastMsg('Kata laluan tidak sama. Taip semula.'); return; }
      const { error } = await sb.auth.updateUser({ password: p1 });
      if (error) { toastMsg('Gagal: ' + mesejRalat(error)); return; }
      state.recovery = false; state.error = null;
      try { history.replaceState(null, '', location.pathname); } catch (err) {}
      toastMsg('Kata laluan berjaya dikemas kini.');
      await loadAll();
      return;
    }

    if (kind === 'restore-file') {
      return;
    }

    if (kind === 'restore') {
      if (String(fd.get('sah') || '').trim().toUpperCase() !== 'PULIH') { toastMsg('Taip PULIH untuk sahkan.'); return; }
      const d = state.sheet && state.sheet.type === 'restore' ? state.sheet.data : null;
      if (!d) { toastMsg('Pilih fail sandaran dulu.'); return; }
      const { data, error } = await sb.rpc('fees_restore', { p_data: d });
      if (error) { toastMsg('Gagal pulih: ' + mesejRalat(error)); return; }
      state.sheet = null;
      await loadAll();
      toastMsg('Data dipulihkan: ' + (data && data.children || 0) + ' anak, ' + (data && data.items || 0) + ' item, ' + (data && data.payments || 0) + ' bayaran.');
      return;
    }

    if (kind === 'purge') {
      if (String(fd.get('sah') || '').trim().toUpperCase() !== 'PADAM') { toastMsg('Taip PADAM untuk sahkan.'); return; }
      const k2 = f.dataset.kind;
      const table = k2 === 'child' ? 'fees_children' : k2 === 'item' ? 'fees_items' : 'fees_payments';
      const { error } = await sb.from(table).delete().eq('id', f.dataset.id);
      if (error) { toastMsg('Gagal: ' + mesejRalat(error)); return; }
      state.sheet = null; await reload(); render(); toastMsg('Rekod dipadam kekal.');
      return;
    }

    if (kind === 'child') {
      const payload = {
        nama: String(fd.get('nama') || '').trim(),
        darjah_pagi: String(fd.get('darjah_pagi') || '').trim() || null,
        sekolah_pagi: String(fd.get('sekolah_pagi') || '').trim() || null,
        darjah_agama: String(fd.get('darjah_agama') || '').trim() || null,
        sekolah_agama: String(fd.get('sekolah_agama') || '').trim() || null,
        darjah_menengah: String(fd.get('darjah_menengah') || '').trim() || null,
        sekolah_menengah: String(fd.get('sekolah_menengah') || '').trim() || null
      };
      const id = f.dataset.id;
      const res = id ? await sb.from('fees_children').update(payload).eq('id', id)
                     : await sb.from('fees_children').insert(payload);
      if (res.error) { toastMsg('Gagal simpan: ' + mesejRalat(res.error)); return; }
      state.sheet = null; await reload(); render(); return;
    }

    if (kind === 'item') {
      const payload = {
        child_id: f.dataset.child,
        nama: String(fd.get('nama') || '').trim(),
        jenis: fd.get('jenis'),
        sesi: fd.get('sesi'),
        harga: Number(fd.get('harga') || 0),
        kuantiti: Number(fd.get('kuantiti') || 1),
        tahun: Number(fd.get('tahun') || state.tahun),
        tarikh_perlu: String(fd.get('tarikh_perlu') || '') || null,
        nota: String(fd.get('nota') || '').trim() || null
      };
      if (!payload.nama) { toastMsg('Nama item wajib.'); return; }
      if (!Number.isFinite(payload.harga) || payload.harga < 0) { toastMsg('Harga tak sah.'); return; }
      if (!Number.isInteger(payload.kuantiti) || payload.kuantiti < 1) { toastMsg('Kuantiti mesti nombor bulat 1, 2, 3…'); return; }
      if (!Number.isInteger(payload.tahun) || payload.tahun < 2000 || payload.tahun > 2100) { toastMsg('Tahun tak sah.'); return; }
      const id = f.dataset.id;
      if (id) {
        const byr = paidOf(id), baru = sen(payload.harga * payload.kuantiti);
        if (byr > baru + 0.005 && !confirm('Jumlah yang dah dibayar (' + rm(byr) + ') lebih besar daripada jumlah baharu (' + rm(baru) + '). Teruskan?')) return;
      }
      const res = id ? await sb.from('fees_items').update(payload).eq('id', id)
                     : await sb.from('fees_items').insert(payload);
      if (res.error) { toastMsg(mesejSimpan(res.error)); return; }
      state.tahun = payload.tahun;
      state.sheet = null; await reload(); render(); return;
    }

    if (kind === 'kat') {
      const payload = {
        nama: String(fd.get('nama') || '').trim(),
        jenis: fd.get('jenis'),
        sesi: fd.get('sesi'),
        harga: Number(fd.get('harga') || 0),
        kuantiti: Number(fd.get('kuantiti') || 1)
      };
      if (!payload.nama) { toastMsg('Nama item wajib.'); return; }
      if (!Number.isFinite(payload.harga) || payload.harga < 0) { toastMsg('Harga tak sah.'); return; }
      if (!Number.isInteger(payload.kuantiti) || payload.kuantiti < 1) { toastMsg('Kuantiti mesti nombor bulat 1, 2, 3…'); return; }
      const id = f.dataset.id;
      const res = id ? await sb.from('fees_katalog').update(payload).eq('id', id)
                     : await sb.from('fees_katalog').insert(payload);
      if (res.error) { toastMsg('Gagal simpan: ' + mesejRalat(res.error)); return; }
      state.sheet = null; await reload(); render(); return;
    }

    if (kind === 'pakej') {
      const ids = fd.getAll('kat');
      if (!ids.length) { toastMsg('Tick sekurang-kurangnya satu item.'); return; }
      if (!childById(state.childId)) { state.sheet = null; await reload(); render(); return; }
      const kunci = x => [x.sesi, String(x.nama).trim().toLowerCase()].join('|');
      const ada = new Set(itemsFor(state.childId, state.tahun).map(kunci));
      const rows = state.katalog.filter(k => ids.includes(k.id)).map(k => ({
        child_id: state.childId,
        nama: k.nama,
        jenis: k.jenis,
        sesi: k.sesi,
        harga: num(k.harga),
        kuantiti: num(k.kuantiti),
        tahun: state.tahun
      })).filter(r => !ada.has(kunci(r)));
      if (!rows.length) { state.sheet = null; renderSheet(); toastMsg('Semua item yang ditanda sudah ada.'); return; }
      const { error } = await sb.from('fees_items').insert(rows);
      if (error) { toastMsg(mesejSimpan(error)); return; }
      state.sheet = null; await reload(); render(); toastMsg(rows.length + ' item ditambah.'); return;
    }

    if (kind === 'bayar') {
      const itemId = f.dataset.id;
      const payload = {
        item_id: itemId,
        jumlah: Number(fd.get('jumlah') || 0),
        tarikh: String(fd.get('tarikh') || todayISO()),
        oleh: String(fd.get('oleh') || '').trim() || null,
        kaedah: String(fd.get('kaedah') || '') || null,
        nota: String(fd.get('nota') || '').trim() || null
      };
      if (!Number.isFinite(payload.jumlah) || !(payload.jumlah > 0)) { toastMsg('Jumlah mesti lebih 0.'); return; }
      if (payload.tarikh > todayISO()) { toastMsg('Tarikh bayaran tak boleh pada masa hadapan.'); return; }
      const it = itemById(itemId);
      if (!it) { state.sheet = null; await reload(); render(); return; }
      const baki = Math.max(0, sen(itemTotal(it) - paidOf(it.id)));
      if (payload.jumlah > baki + 0.005) {
        toastMsg('Jumlah ' + rm(payload.jumlah) + ' melebihi baki ' + rm(baki) + '. Kalau harga sebenar lebih tinggi, edit harga item dulu.');
        return;
      }
      const { error } = await sb.from('fees_payments').insert(payload);
      if (error) { toastMsg(mesejSimpan(error)); return; }
      await reload();
      // selepas simpan: tutup sheet bayar dan balik ke senarai
      state.sheet = null; render(); return;
    }
  } finally {
    if (btn) { btn.disabled = false; }
  }
});

/* ---------------- boot ---------------- */
(async function boot() {
  if (/[?#&]type=recovery/.test(String(window.location.hash || '') + String(window.location.search || ''))) state.recovery = true;

  sb.auth.onAuthStateChange((evt, s) => {
    if (evt === 'PASSWORD_RECOVERY') {
      state.recovery = true; state.session = s; state.booting = false; render(); return;
    }
    if (!s && state.session) { state.session = null; state.booting = false; state.sheet = null; render(); }
  });

  const { data: { session } } = await sb.auth.getSession();
  state.session = session;
  if (state.recovery && session) { state.booting = false; render(); return; }
  if (session) { await loadAll(); }
  else { state.booting = false; render(); }
})();

// Bila balik ke app dari tab lain (cth isteri baru simpan sesuatu), muat semula data
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (!state.session || state.booting || state.sheet || state.recovery) return;
  reload().then(ok => { if (ok) render(); });
});
