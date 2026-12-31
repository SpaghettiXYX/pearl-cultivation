'use strict';

/* Society Dashboard — society managers and their students.
 *
 * Sign-in rules:
 *   - manager: account name (issued when the application was approved) + password
 *   - student: email address + password
 *
 * The session token is completely separate from the main console (prefix s2),
 * so a society login can never reach the teacher console or the cloud drive.
 * Students are read-only: they see their society's dashboard and can change
 * their own password, nothing else.
 */

const $ = (selector) => document.querySelector(selector);
const t = (text) => (window.t ? window.t(text) : text);
const PW = window.PearlWidgets;

const TOKEN_KEY = 'pearl.society.token';
const RANGES = ['24h', '7d', 'all'];
const RANGE_LABELS = { '24h': 'Last 24 hours', '7d': 'Last 7 days', all: 'All time' };

let token = '';
let account = null;
let board = null;
let students = [];
let range = '24h';
let forcedPasswordChange = false;
let toastTimer = 0;

const esc = (value) => PW.esc(value);

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

async function api(path, options = {}) {
  const headers = Object.assign({}, options.headers || {});
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { ...options, headers });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok || data.ok === false) {
    const error = new Error(data.error || `Request failed (${res.status})`);
    error.status = res.status;
    throw error;
  }
  return data;
}

function readToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

function writeToken(value) {
  try { localStorage.setItem(TOKEN_KEY, value); } catch { /* private mode */ }
}

function clearToken() {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

function showMsg(node, message) {
  if (!node) return;
  if (message) {
    node.textContent = message;
    node.classList.remove('hidden');
  } else {
    node.textContent = '';
    node.classList.add('hidden');
  }
}

function toast(message) {
  const el = $('#socToast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

function translate(node) {
  if (node && window.translateDom) window.translateDom(node);
}

function seriesInRange(list, mode) {
  if (mode === 'all') return list;
  const span = mode === '7d' ? 7 * 24 * 3600 * 1000 : 24 * 3600 * 1000;
  const start = Date.now() - span;
  return list.filter((point) => {
    const ts = Date.parse(point.at);
    return Number.isFinite(ts) && ts >= start;
  });
}

function hasSavedLayout(layout) {
  return Boolean(layout && Array.isArray(layout.widgets) && layout.widgets.length);
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

function showLogin() {
  $('#socLogin').classList.remove('hidden');
  $('#socApp').classList.add('hidden');
  $('#socHeadOut').classList.add('hidden');
  const user = $('#socLoginUser');
  if (user) user.focus();
}

function showApp() {
  $('#socLogin').classList.add('hidden');
  $('#socApp').classList.remove('hidden');
  $('#socHeadOut').classList.remove('hidden');
  $('#socStudentsCard').classList.toggle('hidden', !account || account.role !== 'manager');
  renderHeader();
}

function renderHeader() {
  if (!account) return;
  const app = board && board.org ? board.org : null;
  $('#socOrgName').textContent = app ? app.name : '—';
  const pill = $('#socRolePill');
  pill.textContent = t(account.role === 'manager' ? 'Society manager' : 'Student');
  pill.className = `pill ${account.role === 'manager' ? 'ok' : 'idle'}`;
  $('#socWho').textContent = account.role === 'manager'
    ? `${account.username} · ${account.name}`
    : `${account.email} · ${account.name}`;
  const link = $('#socPublicLink');
  link.href = app ? `/platform?org=${encodeURIComponent(app.slug)}#dashboard` : '/platform';
}

async function loadDashboard() {
  try {
    board = await api('/api/society/dashboard');
    renderHeader();
    renderDashboard();
  } catch (err) {
    if (err.status === 401) return signedOut();
    $('#socDash').innerHTML = `<p class="pf-note">${esc(err.message)}</p>`;
  }
}

function renderDashboard() {
  const host = $('#socDash');
  if (!board) return;
  const all = Array.isArray(board.series) ? board.series : [];
  const series = seriesInRange(all, range);
  const layout = PW.normalizeLayout(board.layout || {});
  const lastAt = board.lastIngestAt || board.updatedAt;
  const stale = !lastAt || Date.now() - Date.parse(lastAt) > 24 * 3600 * 1000;
  const title = layout.title || (board.org && board.org.name) || '';

  host.innerHTML = `
    <div class="pf-dash-head">
      <div>
        <p class="pf-eyebrow">${esc(t('Live dashboard'))}</p>
        <h3>${esc(title)}</h3>
        <p class="pf-note">
          <span class="pf-live ${stale ? 'stale' : 'live'}"><i></i>${esc(t(stale ? 'Stale' : 'Live'))}</span>
          ${esc(t('Last update'))} ${esc(PW.fmtTime(lastAt))}${lastAt ? ` · ${esc(PW.fmtAgo(lastAt))}` : ''} · ${all.length} ${esc(t('samples'))} ·
          ${esc(t(hasSavedLayout(board.layout) ? 'Custom layout' : 'Default layout'))}
        </p>
      </div>
      <div class="pf-dash-actions">
        <div class="pf-range" role="group" aria-label="${esc(t('Time range'))}">
          ${RANGES.map((item) => `
            <button type="button" data-range="${item}" class="${range === item ? 'active' : ''}">${esc(t(RANGE_LABELS[item]))}</button>
          `).join('')}
        </div>
        <button class="btn tiny" id="socDashRefresh" type="button">${esc(t('Refresh'))}</button>
      </div>
    </div>
    <div class="embed-grid dash-grid">${PW.renderGrid(layout.widgets, series, { stale, last: lastAt })}</div>
    ${series.length ? '' : `<p class="pf-note">${esc(t(all.length ? 'No readings in the selected range.' : 'No readings yet — this society has not pushed data.'))}</p>`}
  `;

  host.querySelectorAll('[data-range]').forEach((button) => {
    button.addEventListener('click', () => {
      range = button.dataset.range;
      renderDashboard();
    });
  });
  const refresh = $('#socDashRefresh');
  if (refresh) refresh.addEventListener('click', loadDashboard);
}

async function loadStudents() {
  if (!account || account.role !== 'manager') return;
  try {
    const data = await api('/api/society/students');
    students = Array.isArray(data.students) ? data.students : [];
    renderStudents();
  } catch (err) {
    if (err.status === 401) return signedOut();
    showMsg($('#socAddMsg'), err.message);
  }
}

function renderStudents() {
  const body = $('#socStudentsBody');
  if (!body) return;
  $('#socStudentCount').textContent = students.length ? String(students.length) : '';
  if (!students.length) {
    body.innerHTML = `<tr><td colspan="5" class="empty">${esc(t('No students yet'))}</td></tr>`;
    return;
  }
  body.innerHTML = students.map((student) => `
    <tr>
      <td><b>${esc(student.name)}</b></td>
      <td class="mono">${esc(student.email)}</td>
      <td class="mono">${esc(student.lastLoginAt ? PW.fmtTime(new Date(student.lastLoginAt).toISOString()) : t('Never'))}</td>
      <td>${student.mustChangePassword
        ? `<span class="pill warn">${esc(t('Temporary password'))}</span>`
        : `<span class="pill ok">${esc(t('Active'))}</span>`}</td>
      <td style="text-align:right;white-space:nowrap">
        <button class="btn tiny" data-student="${student.id}" data-act="reset">${esc(t('Reset password'))}</button>
        <button class="btn tiny danger" data-student="${student.id}" data-act="remove">${esc(t('Remove'))}</button>
      </td>
    </tr>`).join('');
}

async function refresh() {
  await loadDashboard();
  if (account && account.role === 'manager') await loadStudents();
}

/* ------------------------------------------------------------------ */
/* Dialogs                                                             */
/* ------------------------------------------------------------------ */

function openPasswordDialog(forced) {
  forcedPasswordChange = Boolean(forced);
  const hint = $('#socPwHint');
  hint.textContent = t(forced
    ? 'This account still uses a temporary password. Choose a new password to continue.'
    : 'Choose a new password with at least 6 characters.');
  hint.removeAttribute('data-i18n');
  $('#socPwCancel').classList.toggle('hidden', forcedPasswordChange);
  $('#socPwForm').reset();
  showMsg($('#socPwMsg'), '');
  $('#socPwModal').classList.remove('hidden');
  setTimeout(() => $('#socPwCurrent').focus(), 30);
}

function closePasswordDialog() {
  $('#socPwModal').classList.add('hidden');
  forcedPasswordChange = false;
}

function showCredentials(email, password) {
  $('#socCredEmail').textContent = email;
  $('#socCredPass').textContent = password;
  $('#socCredModal').classList.remove('hidden');
  translate($('#socCredModal'));
}

/* ------------------------------------------------------------------ */
/* Session                                                             */
/* ------------------------------------------------------------------ */

function signedOut() {
  token = '';
  account = null;
  board = null;
  students = [];
  clearToken();
  showLogin();
}

async function signOut() {
  try { await api('/api/society/logout', { method: 'POST' }); } catch { /* ignore */ }
  signedOut();
}

async function boot() {
  token = readToken();
  bindEvents();
  if (!token) {
    showLogin();
    return;
  }
  try {
    const data = await api('/api/society/me');
    account = data.account;
    showApp();
    if (account.mustChangePassword) openPasswordDialog(true);
    await refresh();
  } catch {
    signedOut();
  }
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

function setLoginMode(mode) {
  const student = mode === 'student';
  document.querySelectorAll('.soc-tabs button').forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  $('#socLoginLabel').textContent = t(student ? 'Email' : 'Account name');
  const input = $('#socLoginUser');
  input.placeholder = t(student ? 'you@example.com' : 'Your account name');
  input.setAttribute('autocomplete', student ? 'email' : 'username');
  input.value = '';
  showMsg($('#socLoginMsg'), '');
  input.focus();
}

function bindEvents() {
  document.querySelectorAll('.soc-tabs button').forEach((button) => {
    button.addEventListener('click', () => setLoginMode(button.dataset.mode));
  });

  $('#socLoginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const login = $('#socLoginUser').value.trim();
    const password = $('#socLoginPass').value;
    const btn = $('#socLoginBtn');
    showMsg($('#socLoginMsg'), '');
    if (!login || !password) {
      showMsg($('#socLoginMsg'), t('Enter your account name and password'));
      return;
    }
    btn.disabled = true;
    try {
      const data = await api('/api/society/login', {
        method: 'POST',
        body: JSON.stringify({ login, password })
      });
      token = data.token;
      writeToken(token);
      account = data.account;
      $('#socLoginPass').value = '';
      showApp();
      if (account.mustChangePassword) openPasswordDialog(true);
      await refresh();
    } catch (err) {
      showMsg($('#socLoginMsg'), err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $('#socPwForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const current = $('#socPwCurrent').value;
    const next = $('#socPwNext').value;
    const again = $('#socPwConfirm').value;
    showMsg($('#socPwMsg'), '');
    if (next.length < 6) {
      showMsg($('#socPwMsg'), t('New password must be at least 6 characters'));
      return;
    }
    if (next !== again) {
      showMsg($('#socPwMsg'), t('The two new passwords do not match'));
      return;
    }
    const save = $('#socPwSave');
    save.disabled = true;
    try {
      const data = await api('/api/society/password', {
        method: 'POST',
        body: JSON.stringify({ current, next })
      });
      account = data.account;
      closePasswordDialog();
      renderHeader();
      toast(t('Password updated'));
    } catch (err) {
      showMsg($('#socPwMsg'), err.message);
    } finally {
      save.disabled = false;
    }
  });

  $('#socPwCancel').addEventListener('click', () => {
    if (forcedPasswordChange) return;
    closePasswordDialog();
  });

  $('#socAddForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = $('#socAddName').value.trim();
    const email = $('#socAddEmail').value.trim();
    const password = $('#socAddPass').value.trim();
    const btn = $('#socAddBtn');
    showMsg($('#socAddMsg'), '');
    btn.disabled = true;
    try {
      const data = await api('/api/society/students', {
        method: 'POST',
        body: JSON.stringify({ name, email, password })
      });
      $('#socAddForm').reset();
      showCredentials(data.student.email, data.password);
      await loadStudents();
    } catch (err) {
      showMsg($('#socAddMsg'), err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $('#socStudentsBody').addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-student]');
    if (!btn) return;
    const id = btn.dataset.student;
    const action = btn.dataset.act;
    const student = students.find((item) => item.id === id);
    if (!student) return;

    if (action === 'remove') {
      if (!confirm(t('Remove this student? Their dashboard access stops immediately.'))) return;
      btn.disabled = true;
      try {
        await api(`/api/society/students/${id}`, { method: 'DELETE' });
        toast(t('Student removed'));
        await loadStudents();
      } catch (err) {
        toast(err.message);
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (action === 'reset') {
      if (!confirm(t('Reset this student password? The old password stops working immediately.'))) return;
      btn.disabled = true;
      try {
        const data = await api(`/api/society/students/${id}/reset`, { method: 'POST' });
        showCredentials(data.student.email, data.password);
        await loadStudents();
      } catch (err) {
        toast(err.message);
      } finally {
        btn.disabled = false;
      }
    }
  });

  $('#socCredCopy').addEventListener('click', async () => {
    const text = `${t('Email')}: ${$('#socCredEmail').textContent}\n${t('Password')}: ${$('#socCredPass').textContent}`;
    try {
      await navigator.clipboard.writeText(text);
      toast(t('Copied'));
    } catch {
      window.prompt(t('Copy'), text);
    }
  });
  $('#socCredClose').addEventListener('click', () => $('#socCredModal').classList.add('hidden'));

  $('#socPasswordBtn').addEventListener('click', () => openPasswordDialog(false));
  $('#socLogoutBtn').addEventListener('click', signOut);
  $('#socHeadOut').addEventListener('click', signOut);

  window.addEventListener('localechange', () => {
    if (account) {
      renderHeader();
      if (students.length) renderStudents();
    }
    if (board) renderDashboard();
  });
}

boot();
