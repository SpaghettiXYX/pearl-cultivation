'use strict';

/* 全站時間統一以香港時間（Asia/Hong_Kong，UTC+8）顯示，
   以免使用者裝置時區不同而令時間對不上。 */
(() => {
  const TZ = 'Asia/Hong_Kong';
  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    const original = Date.prototype[name];
    Date.prototype[name] = function (locales, options) {
      const opts = Object.assign({}, options, { timeZone: TZ });
      try {
        return original.call(this, locales, opts);
      } catch {
        return original.call(this, undefined, opts);
      }
    };
  }
})();


/* ------------------------------------------------------------------ */
/* Shared state + helpers                                              */
/* ------------------------------------------------------------------ */

const app = {
  tab: 'overview',
  role: null,
  user: null,
  token: null,
  snap: null,
  connected: false,
  pumpsBusy: false,
  activities: [],
  students: [],
  groups: [],
  badges: [],
  badgeTemplates: [],
  draftAvatar: null,
  draftBadgeIcon: null,
  dutyMonth: null,
  dutySelected: null,
  quality: null,
  attendance: [],
  attendanceSort: 'total',
  awards: [],
  awardCategories: [],
  rewards: null,
  myUid: null,
  studentQuery: '',
  forceAvatar: false,
  forcePassword: false
};

const $ = (selector) => document.querySelector(selector);
const view = $('#view');

function todayStr() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2)
    .map((part) => part[0] || '').join('').toUpperCase() || '?';
}

function avatarColor(seed) {
  let h = 0;
  const text = String(seed || '?');
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
  return `hsl(${h}, 40%, 44%)`;
}

function roleColor(role) {
  if (role === 'teacher') return 'var(--coral)';
  if (role === 'chairperson') return 'var(--teal)';
  return 'var(--sky)';
}

function roleLabel(role) {
  return { teacher: 'Admin / Teacher', chairperson: 'Chairperson', student: 'Student' }[role] || role;
}

/* Group catalogue helpers — colours let the eye tell groups apart at a glance. */
function groupColor(name) {
  const match = app.groups.find((g) => g.name === String(name || '').trim());
  return match ? match.color : null;
}
/* Pick black or white text for the best contrast against any hex colour. */
function readableTextColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return '#13322d';
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#13322d' : '#fff';
}
function groupStyle(name) {
  const color = groupColor(name);
  if (!color) return '';
  return `style="background:${color};color:${readableTextColor(color)};--gc:${color}"`;
}
async function loadGroups() {
  try {
    const data = await api('/api/groups');
    app.groups = Array.isArray(data.groups) ? data.groups : [];
  } catch {
    app.groups = [];
  }
}

/* Custom badge catalogue + uploaded icon templates. */
async function loadBadges() {
  try {
    const data = await api('/api/badges');
    app.badges = Array.isArray(data.badges) ? data.badges : [];
    app.badgeTemplates = Array.isArray(data.templates) ? data.templates : [];
  } catch {
    app.badges = [];
    app.badgeTemplates = [];
  }
}
function badgeById(id) {
  return app.badges.find((b) => b.id === id) || null;
}
function badgeIconHtml(badge) {
  if (!badge) return '';
  if (badge.iconType === 'image') return `<img src="${esc(badge.icon)}" alt="">`;
  return esc(badge.icon);
}

/* API origin: empty for same-origin, set window.PEARL_CONFIG.apiBase on Pages. */
function apiBase() {
  const raw = (window.PEARL_CONFIG && window.PEARL_CONFIG.apiBase) || '';
  return String(raw).replace(/\/+$/, '');
}
function apiUrl(path) {
  if (!path) return path;
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  const base = apiBase();
  if (!base) return path;
  return base + (path.charAt(0) === '/' ? path : `/${path}`);
}
function assetUrl(url) {
  if (!url) return url;
  if (/^(data:|blob:|https?:)/i.test(url)) return url;
  return apiUrl(url);
}

/* Solid monogram avatar — no AI-generated faces. Image falls back to initials on error. */
function avatarInner(person) {
  const name = person && person.name ? person.name : '?';
  const img = person && person.avatar
    ? `<img src="${esc(assetUrl(person.avatar))}" alt="" onerror="this.remove()">`
    : '';
  return `${img}<span>${esc(initials(name))}</span>`;
}

function avatarHtml(person) {
  const name = person && person.name ? person.name : '?';
  const bg = person && person.avatar ? '#cdc6b7' : avatarColor(name);
  const frame = person && person.frame ? ` frame-${String(person.frame).replace('frame_', '')}` : '';
  return `<div class="avatar${frame}" style="background:${bg}">${avatarInner(person)}</div>`;
}

/* Role helpers (front-end only — the server is the real authority). */
function isAdmin() { return app.role === 'teacher'; }
function canEditDuty() { return app.role === 'teacher' || app.role === 'chairperson'; }
function canControlPumps() { return app.role === 'teacher' || app.role === 'chairperson'; }
function canEditStudents() { return app.role === 'teacher'; }
function canManageBadges() { return app.role === 'teacher' || app.role === 'chairperson'; }
function canViewStudents() { return app.role === 'teacher' || app.role === 'chairperson'; }
function canViewAttendance() { return app.role === 'teacher' || app.role === 'chairperson'; }
function canViewLeaderboard() { return Boolean(app.user); }
function canManageFirmware() { return app.role === 'teacher'; }

function fmtTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function fmtUptime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(s % 60).padStart(2, '0')}s`;
}

function pct(value, min, max) {
  return Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
}

/* Overview meters: axis bounds + reference band per parameter.
   `range: null` means no hard band (e.g. TDS — lower is better). */
const WATER_METERS = {
  temp: { axis: [15, 35], range: [20, 28], decimals: 1, unit: '°C' },
  ph:   { axis: [6, 9],   range: [6.8, 7.4], decimals: 2, unit: '' },
  tds:  { axis: [0, 100], range: null, decimals: 0, unit: 'ppm' },
  level: { axis: [175, 325], range: [205, 305], decimals: 0, unit: 'mm' }
};

function waterOut(value, cfg) {
  if (!cfg.range) return false;
  return value < cfg.range[0] || value > cfg.range[1];
}

function setMeter(valueId, markerId, safeId, value, cfg) {
  const val = document.getElementById(valueId);
  const marker = document.getElementById(markerId);
  const safe = document.getElementById(safeId);
  const has = value !== null && value !== undefined && Number.isFinite(Number(value));

  if (val) val.textContent = has ? (cfg.decimals ? Number(value).toFixed(cfg.decimals) : String(Math.round(value))) : '--';
  if (marker) {
    marker.style.left = has ? `${pct(value, cfg.axis[0], cfg.axis[1])}%` : '0%';
    marker.classList.toggle('out', has && waterOut(value, cfg));
  }
  if (safe) {
    if (cfg.range) {
      const span = cfg.axis[1] - cfg.axis[0];
      safe.style.left = `${((cfg.range[0] - cfg.axis[0]) / span) * 100}%`;
      safe.style.width = `${((cfg.range[1] - cfg.range[0]) / span) * 100}%`;
      safe.style.display = '';
    } else {
      safe.style.display = 'none';
    }
  }
}

function shortDate(date) {
  const d = new Date(`${date}T00:00:00`);
  return {
    day: String(d.getDate()).padStart(2, '0'),
    month: d.toLocaleDateString([], { month: 'short' }).toUpperCase()
  };
}

function toast(message, isError) {
  const el = $('#toast');
  el.textContent = (window.translatePhrase ? window.translatePhrase(message) : message);
  el.className = isError ? 'show error' : 'show';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.className = ''; }, 3200);
}

async function api(path, options = {}) {
  const headers = Object.assign({}, options.headers || {});
  if (app.token) headers['Authorization'] = `Bearer ${app.token}`;
  const res = await fetch(apiUrl(path), { ...options, headers });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (res.status === 401) {
    handleSessionLost();
    throw new Error(data.error || 'Session expired');
  }
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function pageHead(index, title, desc, actions) {
  return `
    <section class="page-head">
      <div>
        <h2 class="page-title">${esc(title)}</h2>
      </div>
      ${actions ? `<div class="page-actions">${actions}</div>` : ''}
    </section>
  `;
}

function tickClock() {
  const now = new Date();
  const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/* ------------------------------------------------------------------ */
/* Live stream                                                         */
/* ------------------------------------------------------------------ */

function setConnected(on) {
  app.connected = on;
  const pill = $('#connPill');
  pill.className = on ? 'chip live' : 'chip down';
  pill.innerHTML = `<i></i> ${on ? 'Live' : 'Reconnecting'}`;
}

let pollTimer = null;

function startSnapshotPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    try {
      const data = await api('/api/state');
      applySnapshot(data);
      setConnected(true);
    } catch {
      setConnected(false);
    }
  }, 15000);
}

function stopSnapshotPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

let eventSource = null;

function connectStream() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  const source = new EventSource(apiUrl(`/api/stream?token=${encodeURIComponent(app.token || '')}`));
  eventSource = source;
  source.addEventListener('state', (event) => {
    applySnapshot(JSON.parse(event.data));
    setConnected(true);
  });
  source.addEventListener('ota', (event) => {
    if (typeof handleOtaUpdate === 'function') handleOtaUpdate(JSON.parse(event.data));
  });
  source.addEventListener('drive', (event) => {
    if (typeof handleDriveRemoteUpdate === 'function') {
      try { handleDriveRemoteUpdate(JSON.parse(event.data)); } catch { /* ignore */ }
    }
  });
  source.onopen = () => { setConnected(true); stopSnapshotPolling(); };
  source.onerror = () => { setConnected(false); startSnapshotPolling(); };
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

/* Pumps: interactive breakers for staff, read-only rows for everyone else. */
function pumpControlsHtml() {
  if (canControlPumps()) {
    return `
      <button class="breaker" id="pumpFilter" role="switch" aria-checked="false">
        <span class="breaker-top"><span class="breaker-name">Filtration</span><span class="breaker-state">Standby</span></span>
        <span class="breaker-sub">Circulation loop · 24 V DC</span>
        <span class="breaker-track"><i></i></span>
      </button>
      <button class="breaker" id="pumpTopup" role="switch" aria-checked="false">
        <span class="breaker-top"><span class="breaker-name">Top-up</span><span class="breaker-state">Standby</span></span>
        <span class="breaker-sub">Auto refill · level interlock</span>
        <span class="breaker-track"><i></i></span>
      </button>`;
  }
  return `
    <div class="pump-readonly">
      <div class="pump-row"><span class="pump-name">Filtration</span><span class="pump-state" id="pumpFilterState">Standby</span></div>
      <div class="pump-row"><span class="pump-name">Top-up</span><span class="pump-state" id="pumpTopupState">Standby</span></div>
      <p class="sub">Pump control is restricted to teachers and chairpersons.</p>
    </div>`;
}

function renderOverview() {
  view.innerHTML = `
    ${pageHead('01', 'Tank overview', 'Live readings, the water-level gauge and the year ahead.',
      '<button class="btn" id="driveShortcut">Open drive</button>')}

    <button class="role-note alert-strip hidden" id="alertStrip"></button>

    <div class="overview">
      <div class="ov-main">
        <div class="metric-grid">
          <article class="glass metric">
            <span class="metric-label">Temperature</span>
            <p class="metric-value"><strong id="vTemp">--</strong><em>°C</em></p>
            <div class="meter"><span class="meter-safe" id="mTempSafe"></span><i id="mTemp" style="left:0"></i></div>
            <span class="metric-note">Optimal 20–28 °C</span>
          </article>
          <article class="glass metric">
            <span class="metric-label">pH</span>
            <p class="metric-value"><strong id="vPh">--</strong></p>
            <div class="meter"><span class="meter-safe" id="mPhSafe"></span><i id="mPh" style="left:0"></i></div>
            <span class="metric-note">Optimal 6.8–7.4</span>
          </article>
          <article class="glass metric">
            <span class="metric-label">TDS</span>
            <p class="metric-value"><strong id="vTds">--</strong><em>ppm</em></p>
            <div class="meter"><span class="meter-safe" id="mTdsSafe"></span><i id="mTds" style="left:0"></i></div>
            <span class="metric-note">Lower is better</span>
          </article>
          <article class="glass metric">
            <span class="metric-label">Water level</span>
            <p class="metric-value"><strong id="vLevel">--</strong><em>mm</em></p>
            <div class="meter"><span class="meter-safe" id="mLevelSafe"></span><i id="mLevel" style="left:0"></i></div>
            <span class="metric-note" id="vLevelNote">A02YYUW · waiting</span>
          </article>
        </div>

        <section class="glass ov-pumps">
          <div class="card-head"><h2>Pumps</h2></div>
          ${pumpControlsHtml()}
          <p class="sub pump-offline-note hidden" id="pumpOfflineNote">Box B is not connected — pump state is not available.</p>
        </section>
      </div>

      <aside class="ov-rail">
        <article class="glass metric mode-card">
          <span class="metric-label">Mode</span>
          <p class="metric-value"><strong id="vState" style="font-size:1.5rem;line-height:1.25">—</strong></p>
          <span class="metric-note" id="vModeNote">—</span>
        </article>

        <aside class="glass activities-card">
          <div class="card-head">
            <h2>Year at a glance</h2>
            <div style="display:flex;align-items:center;gap:8px">
              <span class="chip" id="activityYear">2026</span>
              <button class="icon-link-btn" id="actSyncBtn">Sync</button>
            </div>
          </div>
          <div class="activity-mini" id="activityList"></div>
        </aside>
      </aside>
    </div>
  `;

  const pumpFilterBtn = $('#pumpFilter');
  const pumpTopupBtn = $('#pumpTopup');
  if (pumpFilterBtn) pumpFilterBtn.addEventListener('click', () => {
    sendPumps({ filter: pumpFilterBtn.getAttribute('aria-checked') !== 'true' });
  });
  if (pumpTopupBtn) pumpTopupBtn.addEventListener('click', () => {
    sendPumps({ topup: pumpTopupBtn.getAttribute('aria-checked') !== 'true' });
  });

  $('#alertStrip').addEventListener('click', () => switchTab('quality'));

  const driveShortcut = $('#driveShortcut');
  if (driveShortcut) driveShortcut.addEventListener('click', () => switchTab('drive'));

  const actSyncBtn = $('#actSyncBtn');
  if (actSyncBtn) actSyncBtn.addEventListener('click', openActivitySyncModal);

  if (app.snap) applySnapshot(app.snap);
  loadActivities();
  tickClock();
}

async function loadActivities() {
  try {
    const data = await api('/api/activities?year=all');
    app.activities = data.activities;
    renderActivities();
  } catch {
    /* Activities are decorative; ignore failures. */
  }
}

function renderActivities() {
  const list = $('#activityList');
  if (!list) return;
  const today = todayStr();
  if (!app.activityMonth) app.activityMonth = today.slice(0, 7);
  if (!app.activitySelected) app.activitySelected = today;

  const monthKey = app.activityMonth;
  const selected = app.activitySelected;
  const byDate = {};
  for (const item of app.activities || []) {
    if (!byDate[item.date]) byDate[item.date] = [];
    byDate[item.date].push(item);
  }

  const [year, month] = monthKey.split('-').map(Number);
  const startPad = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  let cells = '';
  for (let i = 0; i < startPad; i += 1) cells += '<span class="mini-day blank"></span>';
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${monthKey}-${String(day).padStart(2, '0')}`;
    const count = (byDate[date] || []).length;
    const cls = ['mini-day'];
    if (count) cls.push('has');
    if (date === selected) cls.push('sel');
    if (date === today) cls.push('today');
    cells += `<button class="${cls.join(' ')}" data-date="${date}">${day}${count ? `<i>${count}</i>` : ''}</button>`;
  }

  const monthText = new Date(year, month - 1, 1)
    .toLocaleString(undefined, { month: 'long', year: 'numeric' });
  const yearChip = $('#activityYear');
  if (yearChip) yearChip.textContent = String(year);
  const selectedDate = new Date(`${selected}T00:00:00`);
  const selectedText = selectedDate.toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short'
  });
  const dayItems = (byDate[selected] || []).slice().sort((a, b) => a.title.localeCompare(b.title));

  list.innerHTML = `
    <div class="mini-head">
      <button class="icon-btn" data-month="-1" aria-label="Previous month">‹</button>
      <b>${esc(monthText)}</b>
      <button class="icon-btn" data-month="1" aria-label="Next month">›</button>
      <button class="mini-today" data-today>${esc(window.t('Today'))}</button>
    </div>
    <div class="mini-week"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div>
    <div class="mini-grid">${cells}</div>
    <div class="mini-dayhead">
      <b>${esc(selectedText)}</b>
      ${app.role === 'teacher' ? '<button class="btn tiny" id="actAdd">+ Add</button>' : ''}
    </div>
    <div class="mini-items">
      ${dayItems.length
        ? dayItems.map((item) => `
          <div class="mini-item ${esc(item.kind)}">
            <span class="mini-dot"></span>
            <span class="mini-title">${esc(item.title)}</span>
            ${app.role === 'teacher' && item.id
              ? `<button class="mini-x" data-del="${esc(item.id)}" aria-label="Remove">×</button>` : ''}
          </div>`).join('')
        : '<p class="empty" style="padding:6px 0">Nothing on this day</p>'}
    </div>
  `;

  list.querySelectorAll('[data-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.activitySelected = btn.dataset.date;
      renderActivities();
    });
  });
  list.querySelectorAll('[data-month]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [y2, m2] = app.activityMonth.split('-').map(Number);
      const next = new Date(y2, m2 - 1 + Number(btn.dataset.month), 1);
      app.activityMonth = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
      /* 切換月份時順便揀返合適嘅日子：今個月就揀今日，其他月份揀一號。 */
      app.activitySelected = app.activityMonth === today.slice(0, 7)
        ? today
        : `${app.activityMonth}-01`;
      renderActivities();
    });
  });
  const actAdd = $('#actAdd');
  if (actAdd) actAdd.addEventListener('click', () => openActivityAddModal(app.activitySelected));
  const todayBtn = list.querySelector('[data-today]');
  if (todayBtn) todayBtn.addEventListener('click', () => {
    app.activityMonth = today.slice(0, 7);
    app.activitySelected = today;
    renderActivities();
  });
  list.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm(window.t('Remove this activity?'))) return;
      try {
        await api(`/api/activities/${btn.dataset.del}`, { method: 'DELETE' });
        toast('Activity removed');
        loadActivities();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });
}

function openActivityAddModal(date) {
  openModal(`
    <h2>Add activity</h2>
    <p class="sub">One-off events, meetings and maintenance days appear in the calendar and the ICS feed.</p>
    <form class="stack" id="actForm">
      <label class="field">Date
        <input type="date" id="actDate" value="${esc(date || todayStr())}" required>
      </label>
      <label class="field">Title
        <input type="text" id="actTitle" maxlength="80" required placeholder="e.g. Monthly meeting">
      </label>
      <label class="field">Kind
        <select id="actKind">
          <option value="event">Event</option>
          <option value="meeting">Meeting</option>
          <option value="maintenance">Maintenance</option>
          <option value="other">Other</option>
        </select>
      </label>
      <div class="actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Add</button>
      </div>
    </form>
  `);
  $('#actForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const date = $('#actDate').value;
    try {
      await api('/api/activities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date,
          title: $('#actTitle').value.trim(),
          kind: $('#actKind').value
        })
      });
      toast('Activity added');
      closeModal();
      /* 新增嘅日子可能喺其他月份，順手跳去嗰個月方便確認。 */
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        app.activityMonth = date.slice(0, 7);
        app.activitySelected = date;
      }
      loadActivities();
    } catch (err) {
      toast(err.message, true);
    }
  });
}

function openActivitySyncModal() {
  const canEdit = app.role === 'teacher';
  openModal(`
    <h2>Calendar sync</h2>
    <p class="sub">Import a Google Calendar export, download this plan as .ics, or subscribe to it from Google Calendar.</p>
    <div class="stack">
      ${canEdit ? `
        <label class="field">Import .ics file
          <input type="file" id="icsFile" accept=".ics,text/calendar">
        </label>
        <div class="actions" style="justify-content:flex-start">
          <button class="btn" type="button" id="icsImportBtn">Import file</button>
        </div>` : ''}
      <div class="actions" style="justify-content:flex-start">
        <button class="btn" type="button" id="icsExportBtn">Download .ics</button>
        ${canEdit ? '<button class="btn" type="button" id="icsFeedBtn">Copy subscribe link</button>' : ''}
        ${canEdit ? '<button class="btn" type="button" id="icsEditPlan">Year plan editor</button>' : ''}
      </div>
      <p class="sub" id="icsNote"></p>
    </div>
    <div class="actions"><button class="btn" data-close>Close</button></div>
  `);

  const exportBtn = $('#icsExportBtn');
  if (exportBtn) exportBtn.addEventListener('click', () => {
    window.open(apiUrl(`/api/activities/export.ics?token=${encodeURIComponent(app.token || '')}`), '_blank');
  });

  const importBtn = $('#icsImportBtn');
  if (importBtn) importBtn.addEventListener('click', async () => {
    const input = $('#icsFile');
    const file = input && input.files && input.files[0];
    if (!file) { toast('Choose an .ics file first', true); return; }
    try {
      const text = await file.text();
      const result = await api('/api/activities/import-ics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ics: text })
      });
      const note = $('#icsNote');
      if (note) note.textContent = `Added ${result.added} of ${result.scanned} events.`;
      toast(`Imported ${result.added} activities`);
      loadActivities();
    } catch (err) {
      toast(err.message, true);
    }
  });

  const feedBtn = $('#icsFeedBtn');
  if (feedBtn) feedBtn.addEventListener('click', async () => {
    try {
      const data = await api('/api/activities/feed-token', { method: 'POST' });
      const origin = apiBase() || location.origin;
      const url = `${origin}/api/activities/feed.ics?token=${data.token}`;
      if (navigator.clipboard) await navigator.clipboard.writeText(url);
      const note = $('#icsNote');
      if (note) note.textContent = url;
      toast('Subscribe link copied');
    } catch (err) {
      toast(err.message, true);
    }
  });

  const editPlan = $('#icsEditPlan');
  if (editPlan) editPlan.addEventListener('click', () => {
    closeModal();
    if (typeof openActivitiesImport === 'function') openActivitiesImport();
  });
}

function setBreaker(el, on, busy, offline) {
  if (!el) return;
  const isOffline = Boolean(offline);
  el.classList.toggle('on', on && !isOffline);
  el.classList.toggle('offline', isOffline);
  el.setAttribute('aria-checked', String(on && !isOffline));
  const state = el.querySelector('.breaker-state');
  if (state) state.textContent = isOffline ? 'Not available' : (on ? 'Running' : 'Standby');
  el.disabled = Boolean(busy || isOffline);
}

function applySnapshot(snap) {
  app.snap = snap;
  const d = snap.device;

  const fwPill = $('#fwPill');
  if (fwPill) fwPill.textContent = `FW ${snap.firmware.version || '--'}`;

  updateAlertStrip(snap.alerts);

  if (app.tab !== 'overview' || !$('#vTemp')) return;

  const live = Boolean(d.online);
  const lastSeen = d.lastSeenAt ? new Date(d.lastSeenAt) : null;
  const lastSeenText = lastSeen ? fmtTime(lastSeen) : '--';

  /* 無實時數據：顯示「—」；若曾上報過，保留最後讀數並標明時間。 */
  $('#vLevelNote').textContent = !live
    ? (lastSeen ? `A02YYUW · last report ${lastSeenText}` : 'A02YYUW · waiting for device')
    : (d.levelValid ? 'A02YYUW · online' : 'A02YYUW · sensor lost');

  setMeter('vTemp', 'mTemp', 'mTempSafe', d.temp, WATER_METERS.temp);
  setMeter('vPh', 'mPh', 'mPhSafe', d.ph, WATER_METERS.ph);
  setMeter('vTds', 'mTds', 'mTdsSafe', d.tds, WATER_METERS.tds);
  setMeter('vLevel', 'mLevel', 'mLevelSafe', d.level, WATER_METERS.level);

  $('#vState').textContent = d.state;
  $('#vModeNote').textContent = `${live
    ? 'Live telemetry'
    : (lastSeen ? `Offline · last report ${lastSeenText}` : 'Waiting for device')} · ${snap.dutyTodayCount} on duty today`;

  const sensorChip = $('#sensorChip');
  if (sensorChip) {
    const ok = live && d.levelValid;
    sensorChip.textContent = !live ? 'Offline' : (d.levelValid ? 'Online' : 'Lost');
    sensorChip.className = ok ? 'pill' : 'pill bad';
  }
  if ($('#sensorLevel')) $('#sensorLevel').textContent = d.level === null ? '--' : Math.round(d.level);
  if ($('#sensorSignal')) {
    $('#sensorSignal').textContent = !live ? 'No link' : (d.levelValid ? 'Valid echo' : 'No echo');
  }

  const pumpsOffline = !live;
  if (canControlPumps()) {
    setBreaker($('#pumpFilter'), snap.pumps.filter, app.pumpsBusy, pumpsOffline);
    setBreaker($('#pumpTopup'), snap.pumps.topup, app.pumpsBusy, pumpsOffline);
  } else {
    const fs = $('#pumpFilterState');
    const ts = $('#pumpTopupState');
    if (fs) {
      fs.textContent = pumpsOffline ? 'Not available' : (snap.pumps.filter ? 'Running' : 'Standby');
      const row = fs.closest('.pump-row');
      if (row) row.classList.toggle('offline', pumpsOffline);
    }
    if (ts) {
      ts.textContent = pumpsOffline ? 'Not available' : (snap.pumps.topup ? 'Running' : 'Standby');
      const row = ts.closest('.pump-row');
      if (row) row.classList.toggle('offline', pumpsOffline);
    }
  }
  const pumpNote = $('#pumpOfflineNote');
  if (pumpNote) pumpNote.classList.toggle('hidden', !pumpsOffline);

  const deviceInfo = $('#deviceInfo');
  if (deviceInfo) deviceInfo.innerHTML = `
    <dt>State</dt><dd>${esc(d.state)}</dd>
    <dt>Link</dt><dd>${live ? 'Live' : 'Offline'}</dd>
    <dt>Last report</dt><dd>${lastSeen ? lastSeenText : '--'}</dd>
    <dt>IP</dt><dd>${esc(d.ip || '--')}</dd>
    <dt>Uptime</dt><dd>${d.uptimeSec === null || d.uptimeSec === undefined ? '--' : fmtUptime(d.uptimeSec)}</dd>
    <dt>Free heap</dt><dd>${d.freeHeap === null || d.freeHeap === undefined ? '--' : `${Math.round(d.freeHeap / 1024)} KB`}</dd>
    <dt>Firmware</dt><dd>${esc(snap.firmware.version || '--')}</dd>
  `;

  const eventList = $('#events');
  const eventCount = $('#evCount');
  if (eventList && eventCount) {
    eventList.innerHTML = snap.events.map((event) => `
      <li>
        <time>${fmtTime(event.at)}</time>
        <span class="tag ${esc(event.type)}">${esc(event.type)}</span>
        <p>${esc(event.message)}</p>
      </li>
    `).join('');
    eventCount.textContent = `${snap.events.length} events`;
  }
}

function updateAlertStrip(alerts) {
  const strip = $('#alertStrip');
  if (!strip) return;

  if (!alerts || !alerts.length) {
    strip.classList.add('hidden');
    return;
  }

  const critical = alerts.some((alert) => alert.severity === 'critical');
  strip.className = `role-note alert-strip ${critical ? 'critical' : 'warning'}`;
  strip.innerHTML = `
    <span class="severity ${critical ? 'critical' : 'warning'}">${critical ? 'Critical' : 'Warning'}</span>
    <span>${alerts.length} active alert${alerts.length === 1 ? '' : 's'} — ${esc(alerts[0].message)}</span>
    <span style="margin-left:auto;font-weight:700">Open water quality →</span>
  `;
}

async function sendPumps(patch) {
  app.pumpsBusy = true;
  const offline = Boolean(app.snap && app.snap.device && !app.snap.device.online);
  setBreaker($('#pumpFilter'), app.snap ? app.snap.pumps.filter : false, true, offline);
  setBreaker($('#pumpTopup'), app.snap ? app.snap.pumps.topup : false, true, offline);

  try {
    const data = await api('/api/pumps', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    });
    if (app.snap) app.snap.pumps = data.pumps;
    toast('Pump command applied');
  } catch (err) {
    toast(err.message, true);
  } finally {
    app.pumpsBusy = false;
    setBreaker($('#pumpFilter'), app.snap ? app.snap.pumps.filter : false, false, offline);
    setBreaker($('#pumpTopup'), app.snap ? app.snap.pumps.topup : false, false, offline);
  }
}
