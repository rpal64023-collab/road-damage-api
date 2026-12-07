(() => {
'use strict';

/* ------------------------------------------------------------------ data */
const CLS = {
  Longitudinal: { color: '#0a8fe6', dark: false, info: 'Crack running along the direction of travel.' },
  Transverse:   { color: '#e0a800', dark: true,  info: 'Crack running across the road.' },
  Alligator:    { color: '#e0352b', dark: false, info: 'Interlinked cracks forming a mesh, often a sign of fatigue in the pavement.' },
  Pothole:      { color: '#1fa34a', dark: false, info: 'Bowl-shaped hole where the surface has broken away.' },
};
const STATUS = { pending: 'Pending', in_repair: 'In repair', fixed: 'Fixed' };
const MAX_MB = 8;
const BRAND = 'RoadLens';          // change the product name here (and in index.html <title>)
const GITHUB = 'https://github.com/rpal64023-collab/road-damage-api';

/* ---- landing page content: edit the text here ---- */
const STEPS = [
  ['Upload', 'Choose a road photo (JPEG or PNG, up to 8 MB) and optionally add where it was taken.'],
  ['Detect', 'The ONNX model runs on the server and returns boxes, damage classes and confidence scores.'],
  ['Track', 'The report is saved so it can be reviewed, shown on a map and moved through repair status.'],
];
const FEATURES = [
  ['Detect in the browser', 'Drop in a photo and see every detection drawn on it. Hover a box or a table row to inspect its class and confidence.'],
  ['Location and map', 'Attach coordinates to a report, or use your device location, and see all reports on a map coloured by damage type.'],
  ['Repair tracking', 'Each report moves from pending to in repair to fixed. Admins update the status and can export everything as CSV.'],
  ['Accounts and roles', 'Passwords are hashed with bcrypt and sessions use signed JWT tokens. Users only ever see their own reports.'],
  ['Filters and history', 'Search past reports by damage type, status and date range, with thumbnails, paging, download and delete.'],
  ['Documented REST API', 'The same backend is a REST API with interactive Swagger docs and an automated test suite.'],
];
const FAQ = [
  ['What does it detect?', 'Four kinds of pavement damage: longitudinal cracks, transverse cracks, alligator cracking and potholes. It works on single photos, not video.'],
  ['How accurate is it?', 'On the validation split used in the research paper the model scores 61.2% mAP50 and 31.6% mAP50-95, with 66.5% precision and 56.0% recall. That is reasonable for a small 2.39M-parameter model, but it misses some damage and sometimes draws loose boxes, so treat results as a screening aid, not an inspection.'],
  ['Is my photo stored?', 'Yes. Each analysis saves the photo and its result as a report so you can review it later. Deleting a report removes its images. The demo runs on free hosting that can reset its storage when it restarts, so do not upload anything private.'],
  ['Why is the first load slow?', 'The demo runs on a free server that sleeps when idle. The first request can take up to a minute while it wakes up; after that it responds normally.'],
  ['Can I upload dashcam video?', 'Not yet. Only single JPEG or PNG photos are supported. Video would be a natural next step.'],
  ['Who built it?', 'Rishabh Pal, as a Python backend project built around the road damage detection model from a research project. The source code is on GitHub.'],
  ['Is it a commercial product?', 'No. It is a student portfolio project, not an official inspection tool and not affiliated with any company.'],
];
const TECH = ['Python', 'FastAPI', 'SQLAlchemy', 'ONNX Runtime', 'OpenCV', 'JWT + bcrypt', 'pytest', 'Docker', 'Render'];

const ic = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  scan: ic('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M4 12h16"/>'),
  list: ic('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'),
  map: ic('<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14"/>'),
  dash: ic('<path d="M5 20V11M12 20V4M19 20v-6"/>'),
  user: ic('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>'),
  upload: ic('<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>'),
};

const S = { token: localStorage.getItem('rd_token'), user: null, shell: false, thumbs: new Map(), urls: [], cleanup: null };

/* --------------------------------------------------------------- helpers */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (s) => {
  if (!s) return '';
  const iso = /(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : s + 'Z'; // API stores UTC
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};
const countBy = (dets) => dets.reduce((m, d) => ((m[d.damage_class] = (m[d.damage_class] || 0) + 1), m), {});
const dominant = (r) => (r.detections.length ? [...r.detections].sort((a, b) => b.confidence - a.confidence)[0].damage_class : null);
const color = (c) => (CLS[c] ? CLS[c].color : '#888');

function toast(msg, type = 'info') {
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), type === 'error' ? 6000 : 3500);
}

async function errText(res) {
  try {
    const d = await res.json();
    if (typeof d.detail === 'string') return d.detail;
    if (Array.isArray(d.detail)) return d.detail.map((x) => `${(x.loc || []).slice(1).join('.')} ${x.msg}`.trim()).join('; ');
  } catch (_) { /* fall through */ }
  return `Request failed (${res.status})`;
}

async function api(path, o = {}) {
  const headers = { ...(o.headers || {}) };
  if (S.token) headers.Authorization = 'Bearer ' + S.token;
  let body = o.body;
  if (o.json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(o.json); }
  let res;
  try { res = await fetch(path, { method: o.method || 'GET', headers, body }); }
  catch (_) { throw new Error('Cannot reach the server. On free hosting it can take a minute to wake up, so try again shortly.'); }
  if (res.status === 401 && S.token) { logout(true); throw new Error('Your session has expired. Please sign in again.'); }
  if (!res.ok) throw new Error(await errText(res));
  if (res.status === 204) return null;
  if (o.blob) return res.blob();
  return res.json();
}

function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

function go(name) {
  const target = '#/' + name;
  if (location.hash === target || (name === '' && (location.hash === '' || location.hash === '#'))) route(); else location.hash = target;
}

function logout(expired) {
  S.token = null; S.user = null; S.shell = false;
  localStorage.removeItem('rd_token');
  S.thumbs.forEach((u) => URL.revokeObjectURL(u)); S.thumbs.clear();
  if (expired) toast('Session expired. Please sign in again.', 'error');
  go(expired ? 'login' : '');
}

function openModal(title) {
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div class="modal-box"><div class="modal-top"><h3>${esc(title)}</h3><button class="btn ghost sm" data-x>Close</button></div><div class="mbody"></div></div>`;
  const close = () => { m.remove(); document.body.style.overflow = ''; document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  m.addEventListener('mousedown', (e) => { if (e.target === m) close(); });
  $('[data-x]', m).onclick = close;
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
  document.body.appendChild(m);
  return { body: $('.mbody', m), close };
}

/* ------------------------------------------------------------------ auth */
function renderAuth(initial = 'login') {
  S.shell = false;
  let mode = 'login';
  $('#app').innerHTML = `
  <div class="auth">
    <section class="auth-side">
      <div class="brand"><span class="brand-mark"><i></i></span>${BRAND}</div>
      <div>
        <h1>Find road damage from a photo.</h1>
        <p>Upload a picture of a road surface. A YOLO26n detector marks longitudinal, transverse and alligator cracks and potholes, and the report is saved with its location and repair status.</p>
        <div class="facts">
          <div><b>61.2%</b><span>mAP50 on the paper split (7,133 val images)</span></div>
          <div><b>2.39M</b><span>model parameters</span></div>
          <div><b>800 px</b><span>input resolution</span></div>
          <div><b>4</b><span>damage classes</span></div>
        </div>
      </div>
      <div class="auth-note">Built as part of a research project on pavement inspection. Detections are a screening aid, not an engineering assessment.</div>
    </section>
    <section class="auth-main"><div class="auth-card">
      <div class="tabs"><button id="t-login" class="on">Sign in</button><button id="t-signup">Create account</button></div>
      <div id="msg"></div>
      <form id="f" novalidate>
        <div class="field"><label for="email">Email</label><input id="email" type="email" autocomplete="email" required></div>
        <div class="field"><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required><span class="hint hidden" id="pwh">At least 8 characters.</span></div>
        <div class="field hidden" id="cf"><label for="pw2">Confirm password</label><input id="pw2" type="password" autocomplete="new-password"></div>
        <button class="btn accent" id="sub" type="submit">Sign in</button>
      </form>
      <div class="auth-foot"><a href="#/">Home</a><a href="/docs" target="_blank" rel="noopener">API docs</a><a href="${GITHUB}" target="_blank" rel="noopener">Source code</a><span id="srv" class="mono"></span></div>
    </div></section>
  </div>`;

  const srv = $('#srv');
  const slow = setTimeout(() => { srv.textContent = 'Waking server (free hosting sleeps when idle)...'; }, 2500);
  fetch('/health').then((r) => r.ok && (srv.textContent = 'Server online')).catch(() => { srv.textContent = 'Server unreachable'; }).finally(() => clearTimeout(slow));

  const setMode = (m) => {
    mode = m;
    $('#t-login').classList.toggle('on', m === 'login');
    $('#t-signup').classList.toggle('on', m === 'signup');
    $('#cf').classList.toggle('hidden', m === 'login');
    $('#pwh').classList.toggle('hidden', m === 'login');
    $('#pw').autocomplete = m === 'login' ? 'current-password' : 'new-password';
    $('#sub').textContent = m === 'login' ? 'Sign in' : 'Create account';
    $('#msg').innerHTML = '';
  };
  $('#t-login').onclick = () => setMode('login');
  $('#t-signup').onclick = () => setMode('signup');
  if (initial === 'signup') setMode('signup');

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const email = $('#email').value.trim().toLowerCase(), pw = $('#pw').value;
    const show = (t) => { $('#msg').innerHTML = `<div class="err">${esc(t)}</div>`; };
    if (!email || !pw) return show('Enter your email and password.');
    if (mode === 'signup') {
      if (pw.length < 8) return show('Password must be at least 8 characters.');
      if (pw !== $('#pw2').value) return show('The two passwords do not match.');
    }
    const btn = $('#sub'); btn.disabled = true; const label = btn.textContent; btn.innerHTML = '<span class="spin"></span>';
    try {
      if (mode === 'signup') await api('/auth/signup', { method: 'POST', json: { email, password: pw } });
      const tok = await api('/auth/login', { method: 'POST', body: new URLSearchParams({ username: email, password: pw }) });
      S.token = tok.access_token; localStorage.setItem('rd_token', S.token); S.user = null;
      go('detect');
    } catch (err) {
      show(err.message); btn.disabled = false; btn.textContent = label;
    }
  };
}

/* ----------------------------------------------------------------- shell */
function renderShell(active) {
  const admin = S.user.role === 'admin';
  if (!S.shell) {
    $('#app').innerHTML = `
    <div class="shell">
      <aside class="side">
        <div class="brand"><span class="brand-mark"><i></i></span>${BRAND}</div>
        <nav class="nav" id="nav"></nav>
        <div class="side-foot">
          <div class="who">${esc(S.user.email)}</div>
          <span class="badge ${admin ? 'admin' : ''}">${esc(S.user.role)}</span>
          <button id="logout">Sign out</button>
        </div>
      </aside>
      <main class="main" id="view"></main>
    </div>`;
    $('#logout').onclick = () => logout(false);
    S.shell = true;
  }
  const items = [
    ['detect', ICON.scan, 'Detect'],
    ['reports', ICON.list, admin ? 'All reports' : 'My reports'],
    ['map', ICON.map, 'Map'],
  ];
  if (admin) items.push(['sep', '', 'Admin'], ['admin', ICON.dash, 'Dashboard']);
  items.push(['sep', '', 'Account'], ['account', ICON.user, 'Settings']);
  $('#nav').innerHTML = items.map(([id, icon, label]) => id === 'sep'
    ? `<div class="sep">${label}</div>`
    : `<a href="#/${id}" class="${id === active ? 'on' : ''}">${icon}${label}</a>`).join('');
}

/* ---------------------------------------------------- result (canvas) UI */
function resultPanel(report, imgUrl) {
  const dets = report.detections;
  const counts = countBy(dets);
  const wrap = document.createElement('div');
  const avg = dets.length ? dets.reduce((s, d) => s + d.confidence, 0) / dets.length : 0;
  const loc = report.latitude != null && report.longitude != null
    ? `<a href="https://www.openstreetmap.org/?mlat=${report.latitude}&mlon=${report.longitude}#map=17/${report.latitude}/${report.longitude}" target="_blank" rel="noopener">${report.latitude.toFixed(5)}, ${report.longitude.toFixed(5)}</a>`
    : 'no location';
  wrap.innerHTML = `
    <div class="stage"><canvas></canvas><div class="tip hidden"></div></div>
    <div class="metrics">
      <div><b>${dets.length}</b><span>detections</span></div>
      <div><b>${dets.length ? (avg * 100).toFixed(0) + '%' : '-'}</b><span>mean confidence</span></div>
      <div><b>${report.inference_ms.toFixed(0)} ms</b><span>model time (server CPU)</span></div>
      <div><b class="cov">-</b><span>box coverage of image</span></div>
    </div>
    <div class="chips">${dets.length
      ? Object.entries(counts).map(([c, n]) => `<span class="chip"><i class="dot" style="background:${color(c)}"></i>${esc(c)} &times; ${n}</span>`).join('')
      : '<span class="chip muted">No damage detected</span>'}</div>
    ${dets.length ? `
    <table class="dets"><thead><tr><th>#</th><th>Class</th><th>Confidence</th><th></th></tr></thead><tbody>
      ${dets.map((d, i) => `<tr data-i="${i}"><td class="mono">${i + 1}</td><td><i class="dot" style="background:${color(d.damage_class)}"></i> ${esc(d.damage_class)}</td><td class="mono">${(d.confidence * 100).toFixed(1)}%</td><td><div class="bar"><i style="width:${(d.confidence * 100).toFixed(0)}%;background:${color(d.damage_class)}"></i></div></td></tr>`).join('')}
    </tbody></table>
    <ul class="cls-info">${Object.keys(counts).map((c) => `<li><i class="dot" style="background:${color(c)};margin-top:5px"></i><span><b>${esc(c)}:</b> ${esc(CLS[c] ? CLS[c].info : '')}</span></li>`).join('')}</ul>`
    : `<div class="empty">Nothing above the 0.25 confidence threshold. That does not prove the road is undamaged: try a closer, sharper photo taken in good light.</div>`}
    <div class="legend-note">Report #${report.id} &middot; ${esc(fmtDate(report.created_at))} &middot; ${loc}. Hover a box or a row to inspect it.</div>`;

  const cv = $('canvas', wrap), ctx = cv.getContext('2d'), tip = $('.tip', wrap), stage = $('.stage', wrap);
  const img = new Image();
  let hl = -1;
  const draw = () => {
    ctx.drawImage(img, 0, 0);
    const lw = Math.max(2, Math.round(cv.width / 330)), fs = Math.max(12, Math.round(cv.width / 46));
    ctx.font = `600 ${fs}px "Segoe UI",Arial,sans-serif`; ctx.textBaseline = 'top';
    dets.forEach((d, i) => {
      const c = color(d.damage_class), w = d.x2 - d.x1, h = d.y2 - d.y1;
      if (i === hl) { ctx.fillStyle = c + '33'; ctx.fillRect(d.x1, d.y1, w, h); }
      ctx.lineWidth = i === hl ? lw * 2 : lw; ctx.strokeStyle = c; ctx.strokeRect(d.x1, d.y1, w, h);
      const label = `${d.damage_class} ${d.confidence.toFixed(2)}`, tw = ctx.measureText(label).width + 10, th = fs + 8;
      const ty = d.y1 - th >= 0 ? d.y1 - th : d.y1;
      ctx.fillStyle = c; ctx.fillRect(d.x1, ty, tw, th);
      ctx.fillStyle = CLS[d.damage_class] && CLS[d.damage_class].dark ? '#1d1f22' : '#fff';
      ctx.fillText(label, d.x1 + 5, ty + 4);
    });
  };
  img.onload = () => {
    cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const area = dets.reduce((s, d) => s + (d.x2 - d.x1) * (d.y2 - d.y1), 0) / (cv.width * cv.height);
    draw();
    $('.cov', wrap).textContent = dets.length ? Math.min(100, area * 100).toFixed(0) + '%' : '-';
  };
  img.src = imgUrl;

  const setHl = (i) => {
    if (i === hl) return; hl = i; draw();
    wrap.querySelectorAll('tr[data-i]').forEach((tr) => tr.classList.toggle('hl', Number(tr.dataset.i) === i));
  };
  cv.addEventListener('mousemove', (e) => {
    const r = cv.getBoundingClientRect(), k = cv.width / r.width;
    const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
    let best = -1, bestA = Infinity;
    dets.forEach((d, i) => {
      if (x >= d.x1 && x <= d.x2 && y >= d.y1 && y <= d.y2) {
        const a = (d.x2 - d.x1) * (d.y2 - d.y1);
        if (a < bestA) { bestA = a; best = i; }
      }
    });
    setHl(best);
    if (best >= 0) {
      const sr = stage.getBoundingClientRect();
      tip.textContent = `${dets[best].damage_class} - ${(dets[best].confidence * 100).toFixed(1)}%`;
      tip.style.left = e.clientX - sr.left + 'px'; tip.style.top = e.clientY - sr.top + 'px';
      tip.classList.remove('hidden');
    } else tip.classList.add('hidden');
  });
  cv.addEventListener('mouseleave', () => { setHl(-1); tip.classList.add('hidden'); });
  wrap.querySelectorAll('tr[data-i]').forEach((tr) => {
    tr.addEventListener('mouseenter', () => setHl(Number(tr.dataset.i)));
    tr.addEventListener('mouseleave', () => setHl(-1));
  });
  return wrap;
}

async function reportImageUrl(id, annotated = false) {
  const blob = await api(`/reports/${id}/image?annotated=${annotated}`, { blob: true });
  const u = URL.createObjectURL(blob); S.urls.push(u); return u;
}

async function openReport(id, onChange) {
  const m = openModal(`Report #${id}`);
  m.body.innerHTML = '<div class="empty">Loading...</div>';
  try {
    const [report, url] = await Promise.all([api('/reports/' + id), reportImageUrl(id)]);
    const admin = S.user.role === 'admin';
    m.body.innerHTML = '';
    const info = document.createElement('div');
    info.innerHTML = `
      <div class="kv">
        <div><span>Status</span><b class="st ${report.status}" id="m-st">${STATUS[report.status]}</b></div>
        ${admin ? `<div><span>Reported by</span>${esc(report.owner_email)}</div>` : ''}
        <div><span>Created</span>${esc(fmtDate(report.created_at))}</div>
      </div>
      <div class="chips" style="gap:8px">
        ${admin ? `<select class="stsel" id="m-sel">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === report.status ? 'selected' : ''}>${v}</option>`).join('')}</select>` : ''}
        <button class="btn ghost sm" id="m-dl">Download annotated photo</button>
        <button class="btn danger sm" id="m-del">Delete report</button>
      </div>`;
    m.body.appendChild(info);
    const panel = document.createElement('div'); panel.className = 'panel'; panel.style.marginTop = '12px';
    const pb = document.createElement('div'); pb.className = 'panel-b'; pb.appendChild(resultPanel(report, url)); panel.appendChild(pb);
    m.body.appendChild(panel);
    $('#m-dl', m.body).onclick = async () => saveBlob(await api(`/reports/${id}/image?annotated=true`, { blob: true }), `report_${id}_annotated.jpg`);
    $('#m-del', m.body).onclick = async () => {
      if (!confirm(`Delete report #${id}? This cannot be undone.`)) return;
      try { await api('/reports/' + id, { method: 'DELETE' }); m.close(); toast('Report deleted', 'ok'); onChange && onChange(); } catch (e) { toast(e.message, 'error'); }
    };
    const sel = $('#m-sel', m.body);
    if (sel) sel.onchange = async () => {
      try {
        const r = await api(`/reports/${id}/status`, { method: 'PATCH', json: { status: sel.value } });
        const b = $('#m-st', m.body); b.className = 'st ' + r.status; b.textContent = STATUS[r.status];
        toast('Status updated', 'ok'); onChange && onChange();
      } catch (e) { toast(e.message, 'error'); }
    };
  } catch (e) { m.body.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}

/* ---------------------------------------------------------------- views */
const VIEWS = {};

VIEWS.detect = async (el) => {
  el.innerHTML = `
  <div class="page-head"><div><h2>Detect road damage</h2><p>Upload a photo, add a location if you have one, then run the model.</p></div></div>
  <div class="detect">
    <div class="panel"><div class="panel-b">
      <div class="drop" id="drop" tabindex="0" role="button" aria-label="Choose a road photo">
        ${ICON.upload}<b>Drop a road photo here</b><span class="muted">or click to browse. You can also paste an image.</span>
      </div>
      <input type="file" id="file" accept="image/jpeg,image/png" class="hidden">
      <div class="row2" style="margin-top:14px">
        <div class="field"><label for="lat">Latitude</label><input id="lat" inputmode="decimal" placeholder="26.4499"></div>
        <div class="field"><label for="lon">Longitude</label><input id="lon" inputmode="decimal" placeholder="80.3319"></div>
      </div>
      <button class="btn ghost sm loc-btn" id="loc" type="button">Use my location</button>
      <button class="btn accent" id="run" style="width:100%" disabled>Analyze photo</button>
      <div class="legend-note">JPEG or PNG, up to ${MAX_MB} MB. Each analysis is saved as a report you can find under Reports.</div>
    </div></div>
    <div id="out"><div class="panel"><div class="empty">Results appear here. Try one of the sample photos from the project's <span class="mono">sample_images</span> folder.</div></div></div>
  </div>`;
  const drop = $('#drop'), input = $('#file'), run = $('#run'), out = $('#out');
  let file = null, preview = null;

  const setFile = (f) => {
    if (!f) return;
    if (!/^image\/(jpeg|png)$/.test(f.type)) return toast('Only JPEG and PNG images are supported.', 'error');
    if (f.size > MAX_MB * 1024 * 1024) return toast(`That file is larger than ${MAX_MB} MB.`, 'error');
    file = f; if (preview) URL.revokeObjectURL(preview);
    preview = URL.createObjectURL(f); S.urls.push(preview);
    drop.innerHTML = `<img src="${preview}" alt="Selected photo"><div class="name">${esc(f.name)} - ${(f.size / 1048576).toFixed(2)} MB</div>`;
    run.disabled = false;
  };
  drop.onclick = () => input.click();
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
  input.onchange = () => setFile(input.files[0]);
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => setFile(e.dataTransfer.files[0]));
  const onPaste = (e) => { const f = [...(e.clipboardData?.files || [])][0]; if (f) setFile(f); };
  document.addEventListener('paste', onPaste);
  S.cleanup = () => document.removeEventListener('paste', onPaste);

  $('#loc').onclick = () => {
    if (!navigator.geolocation) return toast('Location is not available in this browser.', 'error');
    navigator.geolocation.getCurrentPosition(
      (p) => { $('#lat').value = p.coords.latitude.toFixed(6); $('#lon').value = p.coords.longitude.toFixed(6); toast('Location added', 'ok'); },
      () => toast('Could not get your location. Allow location access or type it in.', 'error'),
      { enableHighAccuracy: true, timeout: 10000 });
  };

  run.onclick = async () => {
    const fd = new FormData(); fd.append('file', file);
    for (const [id, name, lim] of [['lat', 'latitude', 90], ['lon', 'longitude', 180]]) {
      const raw = $('#' + id).value.trim();
      if (!raw) continue;
      const n = Number(raw);
      if (!Number.isFinite(n) || Math.abs(n) > lim) return toast(`${name[0].toUpperCase() + name.slice(1)} must be a number between -${lim} and ${lim}.`, 'error');
      fd.append(name, n);
    }
    run.disabled = true; run.innerHTML = '<span class="spin"></span> Analyzing...';
    out.innerHTML = `<div class="panel"><div class="panel-b"><div class="stage"><img src="${preview}" alt="" style="width:100%;display:block"><div class="scan"><span>Running the detector...</span></div></div></div></div>`;
    try {
      const report = await api('/reports', { method: 'POST', body: fd });
      const url = await reportImageUrl(report.id);
      out.innerHTML = '<div class="panel"><div class="panel-h"><span>Result</span><span><button class="btn ghost sm" id="dl">Download annotated</button> <a class="btn ghost sm" href="#/reports">Open in reports</a></span></div><div class="panel-b" id="res"></div></div>';
      $('#res', out).appendChild(resultPanel(report, url));
      $('#dl', out).onclick = async () => saveBlob(await api(`/reports/${report.id}/image?annotated=true`, { blob: true }), `report_${report.id}_annotated.jpg`);
      toast(report.detections.length ? `${report.detections.length} detection(s) found` : 'Analysis finished: no damage found', 'ok');
    } catch (e) {
      out.innerHTML = `<div class="err">${esc(e.message)}</div>`; toast(e.message, 'error');
    } finally { run.disabled = false; run.textContent = 'Analyze photo'; }
  };
};

VIEWS.reports = async (el) => {
  const admin = S.user.role === 'admin';
  const f = { damage_class: '', status: '', from: '', to: '', skip: 0, limit: 12 };
  el.innerHTML = `
  <div class="page-head"><div><h2>${admin ? 'All reports' : 'My reports'}</h2><p>${admin ? 'Every report from every user. You can change repair status here.' : 'Everything you have analyzed so far.'}</p></div></div>
  <div class="filters">
    <div class="field"><label>Damage</label><select id="fc"><option value="">Any</option>${Object.keys(CLS).map((c) => `<option>${c}</option>`).join('')}</select></div>
    <div class="field"><label>Status</label><select id="fs"><option value="">Any</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
    <div class="field"><label>From</label><input type="date" id="ff"></div>
    <div class="field"><label>To</label><input type="date" id="ft"></div>
    <button class="btn ghost sm" id="clr" style="margin-bottom:1px">Clear</button>
  </div>
  <div id="list"></div><div class="pager" id="pager"></div>`;
  const list = $('#list'), pager = $('#pager');

  const thumb = async (div, id) => {
    try {
      if (!S.thumbs.has(id)) S.thumbs.set(id, URL.createObjectURL(await api(`/reports/${id}/image?thumbnail=true`, { blob: true })));
      div.style.backgroundImage = `url(${S.thumbs.get(id)})`;
    } catch (_) { /* thumbnail is optional */ }
  };

  async function load() {
    const q = new URLSearchParams({ skip: f.skip, limit: f.limit });
    if (f.damage_class) q.set('damage_class', f.damage_class);
    if (f.status) q.set('status', f.status);
    if (f.from) q.set('date_from', f.from + 'T00:00:00');
    if (f.to) q.set('date_to', f.to + 'T23:59:59');
    list.innerHTML = '<div class="empty">Loading...</div>';
    let page;
    try { page = await api('/reports?' + q); } catch (e) { list.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    if (!page.items.length) {
      if (page.total > 0 && f.skip > 0) { f.skip = Math.max(0, f.skip - f.limit); return load(); }
      list.innerHTML = `<div class="panel"><div class="empty">${f.damage_class || f.status || f.from || f.to ? 'No reports match these filters.' : 'No reports yet. Analyze a photo on the Detect page and it will show up here.'}</div></div>`;
      pager.innerHTML = ''; return;
    }
    list.innerHTML = '<div class="grid">' + page.items.map((r) => {
      const counts = countBy(r.detections);
      const chips = r.detections.length
        ? Object.entries(counts).map(([c, n]) => `<span class="chip"><i class="dot" style="background:${color(c)}"></i>${esc(c)} &times; ${n}</span>`).join('')
        : '<span class="chip muted">No damage found</span>';
      const loc = r.latitude != null ? `${r.latitude.toFixed(3)}, ${r.longitude.toFixed(3)}` : 'no location';
      return `<article class="card" data-id="${r.id}">
        <div class="th" data-open><span class="id">#${r.id}</span></div>
        <div class="cb">
          <div class="chips" style="margin:0">${chips}</div>
          <div class="meta"><span>${esc(fmtDate(r.created_at))}</span><span class="st ${r.status}">${STATUS[r.status]}</span></div>
          ${admin ? `<div class="meta"><span>${esc(r.owner_email)}</span></div>` : ''}
          <div class="meta"><span>${loc}</span><span>${r.inference_ms.toFixed(0)} ms</span></div>
          <div class="acts">
            <button class="btn ghost sm" data-open>View</button>
            ${admin ? `<select class="stsel" data-st>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${v}</option>`).join('')}</select>` : ''}
            <button class="btn danger sm" data-del style="margin-left:auto">Delete</button>
          </div>
        </div></article>`;
    }).join('') + '</div>';
    list.querySelectorAll('.card').forEach((card) => {
      const id = Number(card.dataset.id);
      thumb($('.th', card), id);
      card.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => openReport(id, load)));
      $('[data-del]', card).onclick = async () => {
        if (!confirm(`Delete report #${id}? This cannot be undone.`)) return;
        try { await api('/reports/' + id, { method: 'DELETE' }); toast('Report deleted', 'ok'); load(); } catch (e) { toast(e.message, 'error'); }
      };
      const sel = $('[data-st]', card);
      if (sel) sel.onchange = async () => {
        try {
          const r = await api(`/reports/${id}/status`, { method: 'PATCH', json: { status: sel.value } });
          const b = $('.st', card); b.className = 'st ' + r.status; b.textContent = STATUS[r.status]; toast('Status updated', 'ok');
        } catch (e) { toast(e.message, 'error'); }
      };
    });
    const from = f.skip + 1, to = f.skip + page.items.length;
    pager.innerHTML = `<span class="muted">Showing ${from}-${to} of ${page.total}</span><span><button class="btn ghost sm" id="pv" ${f.skip === 0 ? 'disabled' : ''}>Previous</button> <button class="btn ghost sm" id="nx" ${to >= page.total ? 'disabled' : ''}>Next</button></span>`;
    $('#pv').onclick = () => { f.skip = Math.max(0, f.skip - f.limit); load(); };
    $('#nx').onclick = () => { f.skip += f.limit; load(); };
  }
  const bind = (id, key) => { $(id).onchange = (e) => { f[key] = e.target.value; f.skip = 0; load(); }; };
  bind('#fc', 'damage_class'); bind('#fs', 'status'); bind('#ff', 'from'); bind('#ft', 'to');
  $('#clr').onclick = () => { ['#fc', '#fs', '#ff', '#ft'].forEach((s) => ($(s).value = '')); Object.assign(f, { damage_class: '', status: '', from: '', to: '', skip: 0 }); load(); };
  await load();
};

VIEWS.map = async (el) => {
  el.innerHTML = `
  <div class="page-head"><div><h2>Map</h2><p>Reports that have a location, coloured by the most confident damage type.</p></div></div>
  <div class="map-legend">${Object.keys(CLS).map((c) => `<span><i class="dot" style="background:${color(c)}"></i> ${c}</span>`).join('')}<span><i class="dot" style="background:#999"></i> No damage found</span></div>
  <div id="map"></div><p class="legend-note" id="mapnote"></p>`;
  if (!window.L) { $('#map').outerHTML = '<div class="err">The map library could not be loaded. Check your internet connection and reload.</div>'; return; }
  const page = await api('/reports?limit=100');
  const pts = page.items.filter((r) => r.latitude != null && r.longitude != null);
  const map = L.map('map');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  S.cleanup = () => map.remove();
  if (!pts.length) {
    map.setView([22.5, 79], 4);
    $('#mapnote').textContent = 'No reports have a location yet. Add latitude and longitude (or use "Use my location") when analyzing a photo.';
    return;
  }
  const latlngs = [];
  pts.forEach((r) => {
    const top = dominant(r), ll = [r.latitude, r.longitude]; latlngs.push(ll);
    const pop = document.createElement('div');
    pop.innerHTML = `<b>Report #${r.id}</b><br>${esc(fmtDate(r.created_at))}<br>${r.detections.length ? esc(Object.entries(countBy(r.detections)).map(([c, n]) => `${c} x${n}`).join(', ')) : 'No damage found'}<br><span class="st ${r.status}">${STATUS[r.status]}</span><br><button class="btn sm ghost" style="margin-top:6px">Open report</button>`;
    $('button', pop).onclick = () => openReport(r.id);
    L.circleMarker(ll, { radius: 9, color: '#1d1f22', weight: 2, fillColor: top ? color(top) : '#999', fillOpacity: 0.9 }).addTo(map).bindPopup(pop);
  });
  map.fitBounds(L.latLngBounds(latlngs).pad(0.3), { maxZoom: 16 });
  $('#mapnote').textContent = `${pts.length} of ${page.total} report(s) shown${page.total > 100 ? ' (latest 100)' : ''}.`;
};

VIEWS.admin = async (el) => {
  const [st, recent] = await Promise.all([api('/stats'), api('/reports?limit=8')]);
  const bars = (data, colors) => {
    const entries = Object.entries(data), max = Math.max(1, ...entries.map(([, n]) => n));
    return entries.length ? entries.map(([k, n]) => `<div class="hbar"><span>${esc(STATUS[k] || k)}</span><div class="track"><i style="width:${(n / max) * 100}%;background:${colors(k)}"></i></div><b>${n}</b></div>`).join('') : '<div class="empty">No data yet.</div>';
  };
  const stColor = { pending: '#e0a800', in_repair: '#3b82c4', fixed: '#2a8f4a' };
  el.innerHTML = `
  <div class="page-head"><div><h2>Dashboard</h2><p>Overview of all reports across users.</p></div><button class="btn ghost" id="csv">Export CSV</button></div>
  <div class="stats">
    <div class="stat"><b>${st.total_reports}</b><span>reports</span></div>
    <div class="stat"><b>${st.total_detections}</b><span>detections</span></div>
    <div class="stat"><b>${st.by_status.pending || 0}</b><span>pending</span></div>
    <div class="stat"><b>${st.by_status.fixed || 0}</b><span>fixed</span></div>
  </div>
  <div class="two">
    <div class="panel"><div class="panel-h">Detections by damage type</div><div class="panel-b">${bars(st.by_damage_class, color)}</div></div>
    <div class="panel"><div class="panel-h">Reports by status</div><div class="panel-b">${bars(st.by_status, (k) => stColor[k] || '#888')}</div></div>
  </div>
  <div class="panel" style="margin-top:18px"><div class="panel-h"><span>Latest reports</span><a href="#/reports" class="btn ghost sm">See all</a></div>
    <div class="panel-b" style="overflow-x:auto">${recent.items.length ? `<table class="tbl"><thead><tr><th>ID</th><th>Reported by</th><th>When</th><th>Damage</th><th>Status</th><th></th></tr></thead><tbody>
      ${recent.items.map((r) => `<tr><td class="mono">#${r.id}</td><td>${esc(r.owner_email)}</td><td>${esc(fmtDate(r.created_at))}</td><td>${r.detections.length ? esc(Object.keys(countBy(r.detections)).join(', ')) : '-'}</td><td><span class="st ${r.status}">${STATUS[r.status]}</span></td><td><button class="btn ghost sm" data-id="${r.id}">View</button></td></tr>`).join('')}
    </tbody></table>` : '<div class="empty">No reports yet.</div>'}</div></div>`;
  el.querySelectorAll('button[data-id]').forEach((b) => (b.onclick = () => openReport(Number(b.dataset.id), () => route())));
  $('#csv').onclick = async () => {
    try { saveBlob(await api('/reports/export.csv', { blob: true }), 'road_damage_reports.csv'); toast('CSV downloaded', 'ok'); }
    catch (e) { toast(e.message, 'error'); }
  };
};

VIEWS.account = async (el) => {
  el.innerHTML = `
  <div class="page-head"><div><h2>Settings</h2><p>Your account and developer links.</p></div></div>
  <div class="two">
    <div class="panel"><div class="panel-h">Account</div><div class="panel-b">
      <div class="kv"><div><span>Email</span>${esc(S.user.email)}</div><div><span>Role</span>${esc(S.user.role)}</div></div>
      <h3 style="font-size:15px;margin:18px 0 10px">Change password</h3>
      <div id="pm"></div>
      <div class="field"><label for="cp">Current password</label><input id="cp" type="password" autocomplete="current-password"></div>
      <div class="field"><label for="np">New password</label><input id="np" type="password" autocomplete="new-password"><span class="hint">At least 8 characters.</span></div>
      <button class="btn" id="chg">Update password</button>
    </div></div>
    <div class="panel"><div class="panel-h">For developers</div><div class="panel-b">
      <p style="margin-top:0">This site talks to the same REST API that is documented and testable in Swagger.</p>
      <p><a class="btn ghost" href="/docs" target="_blank" rel="noopener">Open API docs</a></p>
      <p><a class="btn ghost" href="${GITHUB}" target="_blank" rel="noopener">View source on GitHub</a></p>
      <p class="muted" style="font-size:13px">The model runs with ONNX Runtime on a small free server, so a photo can take a second or two to analyze.</p>
    </div></div>
  </div>`;
  $('#chg').onclick = async () => {
    const cur = $('#cp').value, nw = $('#np').value, pm = $('#pm');
    if (nw.length < 8) { pm.innerHTML = '<div class="err">New password must be at least 8 characters.</div>'; return; }
    try {
      await api('/auth/password', { method: 'PATCH', json: { current_password: cur, new_password: nw } });
      pm.innerHTML = ''; $('#cp').value = ''; $('#np').value = ''; toast('Password updated', 'ok');
    } catch (e) { pm.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  };
};

/* --------------------------------------------------------------- landing */
function renderLanding() {
  S.shell = false;
  const classes = Object.entries(CLS);
  $('#app').innerHTML = `
  <div class="land">
    <header class="l-nav"><div class="l-wrap l-navin">
      <a class="brand" href="#/"><span class="brand-mark"><i></i></span>${BRAND}</a>
      <nav class="l-links">
        <a href="#/" data-scroll="how">How it works</a><a href="#/" data-scroll="features">Features</a>
        <a href="#/" data-scroll="model">Model</a><a href="#/" data-scroll="faq">FAQ</a>
      </nav>
      <div class="l-cta"><a class="btn ghost-l sm" href="#/login">Sign in</a><a class="btn accent sm" href="#/login?signup">Try it</a></div>
    </div></header>

    <section class="l-hero"><div class="l-wrap l-herogrid">
      <div>
        <p class="l-eyebrow mono">Road damage detection</p>
        <h1>Find cracks and potholes from a single photo.</h1>
        <p class="l-sub">Upload a picture of a road. A YOLO26n detector marks the damage, and every report is saved with its location and repair status.</p>
        <div class="l-btns"><a class="btn accent" href="#/login?signup">Try the detector</a><a class="btn ghost-l" href="${GITHUB}" target="_blank" rel="noopener">View source</a></div>
      </div>
      <figure class="l-shot"><img src="/static/img/example.jpg" alt="Example detection: boxes drawn on cracked asphalt"><figcaption class="mono">Sample detection on an image from the research dataset</figcaption></figure>
    </div></section>

    <section class="l-strip"><div class="l-wrap l-stats">
      <div><b>61.2%</b><span>mAP50 on the paper split</span></div>
      <div><b>2.39M</b><span>model parameters</span></div>
      <div><b>800 px</b><span>input resolution</span></div>
      <div><b>4</b><span>damage classes</span></div>
    </div></section>

    <section class="l-sec" id="how"><div class="l-wrap">
      <h2>How it works</h2>
      <div class="l-steps">${STEPS.map(([t, d], i) => `<div class="l-step"><span class="mono">0${i + 1}</span><h3>${t}</h3><p>${d}</p></div>`).join('')}</div>
    </div></section>

    <section class="l-sec alt" id="features"><div class="l-wrap">
      <h2>Features</h2>
      <div class="l-grid">${FEATURES.map(([t, d]) => `<div class="l-card"><h3>${t}</h3><p>${d}</p></div>`).join('')}</div>
    </div></section>

    <section class="l-sec"><div class="l-wrap">
      <h2>What it looks for</h2>
      <div class="l-grid four">${classes.map(([c, v]) => `<div class="l-card"><i class="dot" style="background:${v.color}"></i><h3>${c}</h3><p>${v.info}</p></div>`).join('')}</div>
    </div></section>

    <section class="l-sec alt" id="model"><div class="l-wrap l-two">
      <div>
        <h2>The model</h2>
        <p class="l-sub">A small YOLO26n detector trained as part of a road distress research project, exported to ONNX so the server can run it without PyTorch.</p>
        <p class="l-note">These numbers come from the validation split used in the paper. Real-world photos can be harder, so the live results will not always match.</p>
      </div>
      <table class="l-table">
        <tr><td>Architecture</td><td>YOLO26n, ONNX export</td></tr>
        <tr><td>Input size</td><td>800 &times; 800</td></tr>
        <tr><td>Parameters</td><td>2.39M</td></tr>
        <tr><td>Precision</td><td>66.5%</td></tr>
        <tr><td>Recall</td><td>56.0%</td></tr>
        <tr><td>mAP50</td><td>61.2%</td></tr>
        <tr><td>mAP50-95</td><td>31.6%</td></tr>
        <tr><td>Validation set</td><td>7,133 images</td></tr>
      </table>
    </div></section>

    <section class="l-sec"><div class="l-wrap">
      <h2>Built with</h2>
      <div class="l-chips">${TECH.map((t) => `<span class="mono">${t}</span>`).join('')}</div>
    </div></section>

    <section class="l-sec alt" id="faq"><div class="l-wrap narrow">
      <h2>Questions</h2>
      ${FAQ.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}
    </div></section>

    <section class="l-final"><div class="l-wrap">
      <h2>Try it on your own road photo.</h2>
      <a class="btn accent" href="#/login?signup">Create a free account</a>
    </div></section>

    <footer class="l-foot"><div class="l-wrap">
      <span>${BRAND} &middot; student portfolio project</span>
      <span><a href="/docs" target="_blank" rel="noopener">API docs</a><a href="${GITHUB}" target="_blank" rel="noopener">GitHub</a></span>
    </div></footer>
  </div>`;
  document.querySelectorAll('[data-scroll]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const t = document.getElementById(a.dataset.scroll);
    if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  window.scrollTo(0, 0);
}

/* ---------------------------------------------------------------- router */
async function route() {
  if (S.cleanup) { try { S.cleanup(); } catch (_) { /* ignore */ } S.cleanup = null; }
  const raw = location.hash.replace(/^#\/?/, '');
  const name = raw.split('?')[0];
  if (!S.token) {
    if (name === '') return renderLanding();
    if (name !== 'login') return go('login');
    return renderAuth(raw.includes('signup') ? 'signup' : 'login');
  }
  if (!S.user) {
    if (!S.shell) $('#app').innerHTML = '<div class="empty" style="padding:80px 16px">Loading...</div>';
    try { S.user = await api('/auth/me'); }
    catch (e) {
      if (!S.token) return;
      $('#app').innerHTML = `<div class="empty" style="padding:80px 16px"><p>${esc(e.message)}</p><button class="btn" id="retry">Try again</button></div>`;
      $('#retry').onclick = route; return;
    }
  }
  if (name === '' || name === 'login') return go('detect');
  const view = VIEWS[name];
  if (!view || (name === 'admin' && S.user.role !== 'admin')) return go('detect');
  renderShell(name);
  const el = $('#view');
  el.innerHTML = '<div class="empty">Loading...</div>';
  try { el.innerHTML = ''; await view(el); }
  catch (e) { el.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
route();
})();
