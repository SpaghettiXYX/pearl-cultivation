'use strict';

/* IoT Open Platform — portal (public, no session required). */

const $ = (selector) => document.querySelector(selector);
const t = (text) => (window.t ? window.t(text) : text);

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-GB', {
    timeZone: 'Asia/Hong_Kong',
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false
  });
}

function fmtAgo(iso) {
  if (!iso) return '';
  const diff = Date.now() - Date.parse(iso);
  if (!Number.isFinite(diff) || diff < 0) return '';
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return t('just now');
  if (minutes < 60) return `${minutes} ${t('min ago')}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${t('h ago')}`;
  return `${Math.floor(hours / 24)} ${t('d ago')}`;
}

async function api(path, options = {}) {
  const res = await fetch(path, options);
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.disabled = true;
    button.textContent = t('Sending…');
  } else {
    button.disabled = false;
    button.textContent = button.dataset.label || label || button.textContent;
  }
}

function showError(node, message) {
  if (!node) return;
  if (!message) {
    node.textContent = '—';
    node.classList.add('hidden');
    return;
  }
  node.textContent = message;
  node.classList.remove('hidden');
}

/* ------------------------------------------------------------------ */
/* Application form                                                    */
/* ------------------------------------------------------------------ */

const applyForm = $('#applyForm');
if (applyForm) {
  applyForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = $('#applyError');
    const result = $('#applyResult');
    showError(error, '');
    result.classList.add('hidden');

    const payload = {
      org: ($('#pfOrg').value || '').trim(),
      contact: ($('#pfContact').value || '').trim(),
      email: ($('#pfEmail').value || '').trim(),
      website: ($('#pfWebsite').value || '').trim(),
      purpose: ($('#pfPurpose').value || '').trim()
    };
    if (!payload.org || !payload.contact || !payload.email || payload.purpose.length < 10) {
      showError(error, t('Please fill in the society, contact, email and a short description.'));
      return;
    }

    const button = $('#pfSubmit');
    setBusy(button, true);
    try {
      const data = await api('/api/open/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      result.innerHTML = `
        <p class="pf-result-title">${esc(t(data.duplicate ? 'Application already pending' : 'Application submitted'))}</p>
        <p class="pf-note">${esc(t('Your reference code'))}</p>
        <div class="pf-code-row"><code>${esc(data.code)}</code>
          <button type="button" class="btn tiny" id="copyCode">${esc(t('Copy'))}</button>
        </div>
        <p class="pf-note">${esc(t('Keep this code. A teacher will review your application, then issue an API key.'))}</p>
      `;
      result.classList.remove('hidden');
      applyForm.reset();
      const copy = $('#copyCode');
      if (copy) {
        copy.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(data.code);
            copy.textContent = t('Copied');
          } catch {
            copy.textContent = data.code;
          }
        });
      }
    } catch (err) {
      showError(error, err.message);
    } finally {
      setBusy(button, false);
    }
  });
}

/* ------------------------------------------------------------------ */
/* Status lookup                                                       */
/* ------------------------------------------------------------------ */

const STATUS_LABELS = {
  pending: 'Pending review',
  approved: 'Approved',
  rejected: 'Not approved',
  suspended: 'Suspended'
};

const statusForm = $('#statusForm');
if (statusForm) {
  statusForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const result = $('#statusResult');
    const code = ($('#pfCode').value || '').trim().toUpperCase();
    const email = ($('#pfStatusEmail').value || '').trim();
    if (!code || !email) {
      result.innerHTML = `<p class="login-error">${esc(t('Enter your application code and email.'))}</p>`;
      result.classList.remove('hidden');
      return;
    }
    result.innerHTML = `<p class="pf-note">${esc(t('Checking…'))}</p>`;
    result.classList.remove('hidden');
    try {
      const data = await api(`/api/open/status?code=${encodeURIComponent(code)}&email=${encodeURIComponent(email)}`);
      const app = data.application;
      const dashboard = app.status === 'approved' && app.slug
        ? `<p class="pf-note"><a href="?org=${encodeURIComponent(app.slug)}#dashboard">${esc(t('Open the dashboard'))} →</a></p>`
        : '';
      result.innerHTML = `
        <div class="pf-status-head">
          <b>${esc(app.org)}</b>
          <span class="pill ${app.status === 'approved' ? 'ok' : app.status === 'pending' ? 'warn' : 'danger'}">${esc(t(STATUS_LABELS[app.status] || app.status))}</span>
        </div>
        <p class="pf-note">${esc(t('Application'))} ${esc(app.code)} · ${esc(t('Submitted'))} ${esc(fmtTime(app.createdAt))}</p>
        ${app.decidedAt ? `<p class="pf-note">${esc(t('Reviewed'))} ${esc(fmtTime(app.decidedAt))}</p>` : ''}
        ${dashboard}
      `;
    } catch (err) {
      result.innerHTML = `<p class="login-error">${esc(err.message)}</p>`;
    }
  });
}

/* ------------------------------------------------------------------ */
/* Public dashboard (layout-driven; same widgets as the embed)         */
/* ------------------------------------------------------------------ */

const PW = window.PearlWidgets;

let currentData = null;
let currentRange = sessionStorage.getItem('pearl.pf.range') || '24h';
let autoRefresh = sessionStorage.getItem('pearl.pf.auto') !== '0';
let autoTimer = null;

const RANGE_LABELS = { '24h': 'Last 24 hours', '7d': 'Last 7 days', all: 'All time' };

function seriesInRange(series, range) {
  if (range === 'all') return series;
  const span = range === '7d' ? 7 * 24 * 3600 * 1000 : 24 * 3600 * 1000;
  const start = Date.now() - span;
  return series.filter((point) => {
    const ts = Date.parse(point.at);
    return Number.isFinite(ts) && ts >= start;
  });
}

function downloadCsv(org, series) {
  const rows = [['Time', 'Temperature (C)', 'pH', 'TDS (ppm)', 'Water level (%)']];
  series.forEach((point) => {
    rows.push([fmtTime(point.at), point.temperature ?? '', point.ph ?? '', point.tds ?? '', point.level ?? '']);
  });
  const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${org.slug}-readings.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(link.href);
}

function scheduleAutoRefresh() {
  if (autoTimer) clearInterval(autoTimer);
  autoTimer = null;
  if (!autoRefresh || !currentData) return;
  autoTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && currentData) {
      loadDashboard(currentData.org.slug, true);
    }
  }, 30000);
}

function hasSavedLayout(layout) {
  return Boolean(layout && Array.isArray(layout.widgets) && layout.widgets.length);
}

function renderDashboard(data) {
  currentData = data;
  const host = $('#dashResult');
  const empty = $('#dashEmpty');
  if (empty) empty.classList.add('hidden');

  const all = Array.isArray(data.series) ? data.series : [];
  const series = seriesInRange(all, currentRange);
  const layout = PW.normalizeLayout(data.layout || {});
  const lastAt = data.lastIngestAt || data.updatedAt;
  const stale = !lastAt || Date.now() - Date.parse(lastAt) > 24 * 3600 * 1000;
  const title = layout.title || data.org.name;

  host.innerHTML = `
    <article class="card pf-dash">
      <div class="pf-dash-head">
        <div>
          <p class="pf-eyebrow">${esc(t('Live dashboard'))}</p>
          <h3>${esc(title)}</h3>
          <p class="pf-note">
            <span class="pf-live ${stale ? 'stale' : 'live'}"><i></i>${esc(t(stale ? 'Stale' : 'Live'))}</span>
            ${esc(t('Last update'))} ${esc(fmtTime(lastAt))}${lastAt ? ` · ${esc(fmtAgo(lastAt))}` : ''} · ${all.length} ${esc(t('samples'))} ·
            ${esc(t(hasSavedLayout(data.layout) ? 'Custom layout' : 'Default layout'))}
          </p>
        </div>
        <div class="pf-dash-actions">
          <div class="pf-range" role="group" aria-label="${esc(t('Time range'))}">
            ${Object.keys(RANGE_LABELS).map((range) => `
              <button type="button" data-range="${range}" class="${currentRange === range ? 'active' : ''}">${esc(t(RANGE_LABELS[range]))}</button>
            `).join('')}
          </div>
          <button class="btn tiny ${autoRefresh ? 'is-on' : ''}" id="dashAuto" type="button" aria-pressed="${autoRefresh}">${esc(t('Auto'))}</button>
          <button class="btn tiny" id="dashCsv" type="button" ${series.length ? '' : 'disabled'}>CSV</button>
          <button class="btn tiny" id="dashEdit" type="button">${esc(t('Edit dashboard'))}</button>
          <button class="btn tiny" id="dashEmbed" type="button">${esc(t('Embed'))}</button>
          <button class="btn tiny" id="dashRefresh" type="button">${esc(t('Refresh'))}</button>
        </div>
      </div>
      <div class="embed-grid dash-grid">
        ${PW.renderGrid(layout.widgets, series, { stale, last: lastAt })}
      </div>
      ${series.length ? '' : `<p class="pf-note">${esc(t(all.length ? 'No readings in the selected range.' : 'No readings yet — this society has not pushed data.'))}</p>`}
      <p class="pf-note pf-dash-foot">${esc(t('Public dashboard'))} ·
        <button type="button" class="pf-copy-link" id="dashCopy">${esc(t('Copy link'))}</button>
      </p>
    </article>
  `;
  host.classList.remove('hidden');

  host.querySelectorAll('[data-range]').forEach((button) => {
    button.addEventListener('click', () => {
      currentRange = button.dataset.range;
      sessionStorage.setItem('pearl.pf.range', currentRange);
      renderDashboard(currentData);
    });
  });
  const autoBtn = $('#dashAuto');
  if (autoBtn) {
    autoBtn.addEventListener('click', () => {
      autoRefresh = !autoRefresh;
      sessionStorage.setItem('pearl.pf.auto', autoRefresh ? '1' : '0');
      renderDashboard(currentData);
    });
  }
  const csvBtn = $('#dashCsv');
  if (csvBtn) csvBtn.addEventListener('click', () => downloadCsv(data.org, series));
  const editBtn = $('#dashEdit');
  if (editBtn) editBtn.addEventListener('click', () => openDashboardEditor(data.org, data.layout, data));
  const embedBtn = $('#dashEmbed');
  if (embedBtn) embedBtn.addEventListener('click', () => openDashboardEditor(data.org, data.layout, data));
  const refresh = $('#dashRefresh');
  if (refresh) refresh.addEventListener('click', () => loadDashboard(data.org.slug, true));
  const copy = $('#dashCopy');
  if (copy) {
    copy.addEventListener('click', async () => {
      const url = `${location.origin}/platform?org=${encodeURIComponent(data.org.slug)}`;
      try {
        await navigator.clipboard.writeText(url);
        copy.textContent = t('Copied');
        setTimeout(() => { copy.textContent = t('Copy link'); }, 1600);
      } catch {
        window.prompt(t('Copy link'), url);
      }
    });
  }
  scheduleAutoRefresh();
}

async function loadDirectory() {
  const host = $('#pfDir');
  if (!host) return;
  try {
    const data = await api('/api/open/directory');
    const orgs = Array.isArray(data.orgs) ? data.orgs : [];
    if (!orgs.length) {
      host.innerHTML = `<p class="pf-note">${esc(t('No public dashboards yet.'))}</p>`;
      return;
    }
    host.innerHTML = orgs.map((org) => {
      const last = org.lastIngestAt || org.updatedAt;
      const stale = !last || Date.now() - Date.parse(last) > 24 * 3600 * 1000;
      const latest = org.latest || {};
      const bits = [];
      if (Number.isFinite(Number(latest.temperature))) bits.push(`${Number(latest.temperature).toFixed(1)} °C`);
      if (Number.isFinite(Number(latest.ph))) bits.push(`pH ${Number(latest.ph).toFixed(1)}`);
      if (Number.isFinite(Number(latest.tds))) bits.push(`${Math.round(Number(latest.tds))} ppm`);
      return `
        <a class="pf-dir-card" href="?org=${encodeURIComponent(org.slug)}#dashboard">
          <span class="pf-live ${stale ? 'stale' : 'live'}"><i></i>${esc(t(stale ? 'Stale' : 'Live'))}</span>
          <b>${esc(org.name)}</b>
          <p>${esc(bits.join(' · ') || t('No readings yet'))}</p>
          <small>${esc(t('Updated'))} ${esc(fmtTime(last))}${last ? ` · ${esc(fmtAgo(last))}` : ''}</small>
        </a>
      `;
    }).join('');
  } catch (err) {
    host.innerHTML = `<p class="pf-note">${esc(err.message)}</p>`;
  }
}

async function loadDashboard(slug, silent) {
  const host = $('#dashResult');
  const empty = $('#dashEmpty');
  const clean = String(slug || '').trim().toLowerCase();
  if (!clean) {
    if (empty) {
      empty.textContent = t('Enter the slug you received with your API key.');
      empty.classList.remove('hidden');
    }
    host.classList.add('hidden');
    return;
  }
  if (!silent) {
    host.innerHTML = `<p class="pf-note">${esc(t('Loading dashboard…'))}</p>`;
    host.classList.remove('hidden');
  }
  try {
    const data = await api(`/api/open/orgs/${encodeURIComponent(clean)}`);
    renderDashboard(data);
    const next = new URL(window.location.href);
    next.searchParams.set('org', clean);
    history.replaceState(null, '', `${next.pathname}${next.search}#dashboard`);
  } catch (err) {
    host.innerHTML = `<div class="card pf-dash"><p class="login-error">${esc(err.message)}</p></div>`;
    host.classList.remove('hidden');
    if (empty) empty.classList.add('hidden');
  }
}

const dashForm = $('#dashForm');
if (dashForm) {
  dashForm.addEventListener('submit', (event) => {
    event.preventDefault();
    loadDashboard($('#pfSlug').value);
  });
}

const params = new URLSearchParams(window.location.search);
const initialSlug = params.get('org');
if (initialSlug) {
  if ($('#pfSlug')) $('#pfSlug').value = initialSlug;
  loadDashboard(initialSlug);
}
loadDirectory();

document.querySelectorAll('.pf-menu a').forEach((link) => {
  link.addEventListener('click', () => {
    const menu = document.querySelector('.pf-menu');
    if (menu) menu.removeAttribute('open');
  });
});

/* ------------------------------------------------------------------ */
/* Dashboard editor: graphical canvas with drag + resize               */
/* ------------------------------------------------------------------ */

const EB_METRICS = ['temperature', 'ph', 'tds', 'level'];
const EB_METRIC_LABELS = { temperature: 'Temperature', ph: 'pH', tds: 'TDS', level: 'Water level' };
const EB_DEFAULTS = {
  metric: { metric: 'temperature', span: 4 },
  gauge: { metric: 'ph', span: 4 },
  chart: { metric: 'temperature', span: 8 },
  table: { span: 8, rows: 4 },
  status: { span: 4 },
  image: { span: 4, src: '', caption: '' },
  text: { span: 6, text: '' }
};
const EB_SPANS = [3, 4, 6, 12];
const EB_SPAN_LABELS = { 3: 'Quarter', 4: 'Third', 6: 'Half', 12: 'Full' };
const EB_SEED = [
  { type: 'status', span: 3 },
  { type: 'metric', metric: 'temperature', span: 3 },
  { type: 'metric', metric: 'ph', span: 3 },
  { type: 'metric', metric: 'level', span: 3 },
  { type: 'chart', metric: 'temperature', span: 8 },
  { type: 'table', span: 4, rows: 4 }
];

let ebState = null;
let ebSeq = 0;
let ebTimer = null;
let ebHistory = [];
let ebDragId = null;

function ebWidgetLabel(type) {
  return t({
    metric: 'Number', gauge: 'Gauge', chart: 'Chart',
    table: 'Table', status: 'Status', image: 'Image', text: 'Text'
  }[type] || 'Widget');
}

function ebMetricOptions(current) {
  return EB_METRICS.map((key) => `
    <option value="${key}" ${key === current ? 'selected' : ''}>${esc(t(EB_METRIC_LABELS[key]))}</option>
  `).join('');
}

function ebConfig() {
  return {
    org: ebState.org,
    title: ebState.title,
    theme: ebState.theme,
    density: ebState.density,
    widgets: ebState.widgets.map(({ id, ...rest }) => rest)
  };
}

function ebSync() {
  if (!ebState) return;
  const url = `${location.origin}/embed?cfg=${PW.encodeCfg(ebConfig())}`;
  const code = $('#ebCode');
  const open = $('#ebOpen');
  if (open) open.href = url;
  if (code) {
    const title = String(ebState.title || 'Dashboard').replace(/"/g, '&quot;');
    code.textContent =
      `<iframe src="${url}" height="${ebState.height}" style="border:0;border-radius:16px;width:100%;max-width:720px" title="${title}"></iframe>`;
  }
}

function ebSaveMessage(text, tone) {
  const node = $('#ebSaveMsg');
  if (!node) return;
  node.textContent = text;
  node.classList.toggle('is-ok', tone === 'ok');
  node.classList.toggle('is-error', tone === 'error');
}

function ebSavedBadge(show) {
  const badge = $('#ebSaved');
  if (badge) badge.classList.toggle('hidden', !show);
}

/* ---- history ---- */

function edSnapshot() {
  return JSON.stringify({
    title: ebState.title,
    theme: ebState.theme,
    density: ebState.density,
    widgets: ebState.widgets.map(({ id, ...rest }) => rest)
  });
}

function edPushHistory() {
  if (!ebState) return;
  ebHistory.push(edSnapshot());
  if (ebHistory.length > 40) ebHistory.shift();
}

function edUndo() {
  if (!ebState || !ebHistory.length) return;
  const snap = JSON.parse(ebHistory.pop());
  ebState.title = snap.title;
  ebState.theme = snap.theme;
  ebState.density = snap.density;
  ebState.widgets = snap.widgets.map((widget) => ({ id: `w${++ebSeq}`, ...widget }));
  ebState.selectedId = null;
  ebState.dirty = true;
  $('#ebCardTitle').value = ebState.title;
  $('#ebTheme').value = ebState.theme;
  $('#ebDensity').value = ebState.density;
  edRender();
}

function edMarkDirty() {
  if (!ebState) return;
  ebState.dirty = true;
  const badge = $('#edDirty');
  if (badge) badge.classList.remove('hidden');
  const undo = $('#edUndo');
  if (undo) undo.disabled = !ebHistory.length;
  ebSavedBadge(false);
}

/* ---- canvas ---- */

function edWidgetNode(widget) {
  const holder = document.createElement('div');
  holder.innerHTML = PW.renderWidget(widget, ebState.series, ebState.meta);
  const node = holder.firstElementChild;
  node.dataset.id = widget.id;
  node.classList.add('ed-widget');
  if (widget.id === ebState.selectedId) node.classList.add('is-selected');
  node.insertAdjacentHTML('beforeend', `
    <div class="ed-tools">
      <span class="ed-grip" draggable="true" title="${esc(t('Drag to move'))}" aria-hidden="true">⠿</span>
      <button type="button" data-act="up" aria-label="${esc(t('Move earlier'))}" title="${esc(t('Move earlier'))}">↑</button>
      <button type="button" data-act="down" aria-label="${esc(t('Move later'))}" title="${esc(t('Move later'))}">↓</button>
      <button type="button" data-act="del" aria-label="${esc(t('Remove'))}" title="${esc(t('Remove'))}">×</button>
    </div>
    <span class="ed-resize" data-act="resize" title="${esc(t('Drag to resize'))}"></span>
  `);
  return node;
}

function edRefreshWidget(id) {
  if (!ebState) return;
  const canvas = $('#edCanvas');
  if (!canvas) return;
  const node = canvas.querySelector(`.ed-widget[data-id="${id}"]`);
  const widget = ebState.widgets.find((item) => item.id === id);
  if (!node || !widget) return;
  node.replaceWith(edWidgetNode(widget));
}

function edRender() {
  if (!ebState) return;
  const canvas = $('#edCanvas');
  if (!canvas) return;
  canvas.innerHTML = '';
  if (!ebState.widgets.length) {
    canvas.innerHTML = `<p class="ed-empty">${esc(t('Add a widget to start.'))}</p>`;
  } else {
    ebState.widgets.forEach((widget) => canvas.appendChild(edWidgetNode(widget)));
  }
  const wrap = $('#edCanvasWrap');
  if (wrap) wrap.classList.toggle('embed-dark', ebState.theme === 'dark');
  const dirty = $('#edDirty');
  if (dirty) dirty.classList.toggle('hidden', !ebState.dirty);
  const undo = $('#edUndo');
  if (undo) undo.disabled = !ebHistory.length;
  edRenderInspector();
  ebSync();
}

function edSelect(id) {
  if (!ebState) return;
  ebState.selectedId = id;
  document.querySelectorAll('#edCanvas .ed-widget').forEach((node) => {
    node.classList.toggle('is-selected', node.dataset.id === id);
  });
  edRenderInspector();
}

function edRenderInspector() {
  const host = $('#edInspector');
  if (!host || !ebState) return;
  const widget = ebState.widgets.find((item) => item.id === ebState.selectedId);
  if (!widget) {
    host.innerHTML = `
      <span class="eb-label">${esc(t('Widget settings'))}</span>
      <p class="pf-note">${esc(t('Select a widget on the canvas to change it.'))}</p>
    `;
    return;
  }
  const rows = [];
  if (['metric', 'gauge', 'chart'].includes(widget.type)) {
    rows.push(`<label class="field"><span>${esc(t('Metric'))}</span>
      <select data-edit="metric">${ebMetricOptions(widget.metric)}</select></label>`);
  }
  if (widget.type === 'table') {
    rows.push(`<label class="field"><span>${esc(t('Rows'))}</span>
      <select data-edit="rows">
        ${[4, 6, 8, 10, 12].map((n) => `<option value="${n}" ${Number(widget.rows) === n ? 'selected' : ''}>${n}</option>`).join('')}
      </select></label>`);
  }
  if (widget.type === 'image') {
    rows.push(`<label class="field"><span>${esc(t('Image URL'))}</span>
      <input type="url" data-edit="src" value="${esc(widget.src || '')}" placeholder="https://…/tank.jpg" spellcheck="false"></label>`);
    rows.push(`<label class="field"><span>${esc(t('Caption'))}</span>
      <input type="text" data-edit="caption" value="${esc(widget.caption || '')}" maxlength="60"></label>`);
  }
  if (widget.type === 'text') {
    rows.push(`<label class="field"><span>${esc(t('Your text'))}</span>
      <input type="text" data-edit="text" value="${esc(widget.text || '')}" maxlength="140"></label>`);
  }
  rows.push(`
    <div class="ed-width" role="group" aria-label="${esc(t('Width'))}">
      ${EB_SPANS.map((span) => `
        <button type="button" data-width="${span}" class="${Number(widget.span) === span ? 'active' : ''}">${esc(t(EB_SPAN_LABELS[span]))}</button>
      `).join('')}
    </div>
  `);
  rows.push(`<button class="btn danger tiny" type="button" data-edit="del">${esc(t('Remove widget'))}</button>`);
  host.innerHTML = `<span class="eb-label">${esc(t('Widget settings'))} · ${esc(ebWidgetLabel(widget.type))}</span>${rows.join('')}`;
}

function edAdd(type) {
  if (!ebState) return;
  const widget = { id: `w${++ebSeq}`, type, ...(EB_DEFAULTS[type] || EB_DEFAULTS.metric) };
  edPushHistory();
  const at = ebState.widgets.findIndex((item) => item.id === ebState.selectedId);
  if (at >= 0) ebState.widgets.splice(at + 1, 0, widget);
  else ebState.widgets.push(widget);
  ebState.selectedId = widget.id;
  edMarkDirty();
  edRender();
  const node = $(`#edCanvas .ed-widget[data-id="${widget.id}"]`);
  if (node) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function edRemove(id) {
  if (!ebState) return;
  const widget = ebState.widgets.find((item) => item.id === id);
  if (!widget) return;
  edPushHistory();
  ebState.widgets = ebState.widgets.filter((item) => item.id !== id);
  if (ebState.selectedId === id) ebState.selectedId = null;
  edMarkDirty();
  edRender();
}

function edMove(id, direction) {
  if (!ebState) return;
  const index = ebState.widgets.findIndex((item) => item.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= ebState.widgets.length) return;
  edPushHistory();
  const [widget] = ebState.widgets.splice(index, 1);
  ebState.widgets.splice(target, 0, widget);
  edMarkDirty();
  edRender();
}

function edSetSpan(id, span) {
  if (!ebState) return;
  const widget = ebState.widgets.find((item) => item.id === id);
  if (!widget || Number(widget.span) === Number(span)) return;
  edPushHistory();
  widget.span = Number(span);
  edMarkDirty();
  edRender();
}

function edSnapSpan(raw) {
  const value = Math.min(12, Math.max(2, raw));
  return EB_SPANS.reduce((best, span) => (Math.abs(span - value) < Math.abs(best - value) ? span : best), 12);
}

/* ---- open / close ---- */

function ebOpenModal(org, layout, data) {
  const modal = $('#embedModal');
  if (!modal) return;
  const base = PW.normalizeLayout(layout || {});
  const seed = layout && Array.isArray(layout.widgets) && layout.widgets.length ? base.widgets : EB_SEED;
  const series = data && Array.isArray(data.series) ? data.series : [];
  const last = data ? (data.lastIngestAt || data.updatedAt) : null;

  ebSeq = 0;
  ebHistory = [];
  ebDragId = null;
  ebState = {
    org: org.slug,
    name: org.name || '',
    title: layout && layout.title ? layout.title : (org.name || ''),
    theme: base.theme,
    density: base.density,
    height: '360',
    widgets: seed.map((widget) => ({ id: `w${++ebSeq}`, ...widget })),
    series,
    meta: { stale: !last || Date.now() - Date.parse(last) > 24 * 3600 * 1000, last },
    selectedId: null,
    dirty: false
  };

  $('#ebCardTitle').value = ebState.title;
  $('#ebTheme').value = ebState.theme;
  $('#ebDensity').value = ebState.density;
  $('#ebHeight').value = ebState.height;
  const keyInput = $('#ebKey');
  if (keyInput) keyInput.value = sessionStorage.getItem('pearl.pf.key') || '';
  ebSavedBadge(false);
  ebSaveMessage(t('The API key you received with your dashboard slug is needed to save. It stays in this browser tab only.'));
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  edRender();
}

function ebCloseModal() {
  const modal = $('#embedModal');
  if (!modal) return;
  modal.classList.add('hidden');
  document.body.style.overflow = '';
}

function openDashboardEditor(org, layout, data) {
  if (data) {
    ebOpenModal(org, layout, data);
    return;
  }
  fetch(`/api/open/orgs/${encodeURIComponent(org.slug)}`)
    .then((res) => res.json())
    .then((payload) => ebOpenModal(org, layout, payload))
    .catch(() => ebOpenModal(org, layout, null));
}

/* ---- publish ---- */

function ebKeyValue() {
  const input = $('#ebKey');
  const typed = input ? input.value.trim() : '';
  return typed || sessionStorage.getItem('pearl.pf.key') || '';
}

async function ebSaveLayout(event) {
  if (!ebState) return;
  if (event) event.preventDefault();
  const key = ebKeyValue();
  const button = $('#ebSave');
  if (!/^pk_[a-f0-9]{32}$/.test(key)) {
    ebSaveMessage(t('Paste the API key you received with your dashboard slug.'), 'error');
    const input = $('#ebKey');
    if (input) input.focus();
    return;
  }
  if (button) button.disabled = true;
  ebSavedBadge(false);
  ebSaveMessage(t('Saving…'));

  try {
    const res = await fetch('/api/open/v1/layout', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': key },
      body: JSON.stringify({
        title: ebState.title,
        theme: ebState.theme,
        density: ebState.density,
        widgets: ebState.widgets.map(({ id, ...rest }) => rest)
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed (${res.status})`);
    sessionStorage.setItem('pearl.pf.key', key);
    ebState.dirty = false;
    const badge = $('#edDirty');
    if (badge) badge.classList.add('hidden');
    ebSavedBadge(true);
    ebSaveMessage(t('Layout saved. The public dashboard and /embed now use it.'), 'ok');
    loadDashboard(ebState.org, true);
  } catch (err) {
    ebSaveMessage(err.message, 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

async function ebResetLayout() {
  if (!ebState) return;
  const key = ebKeyValue();
  if (!/^pk_[a-f0-9]{32}$/.test(key)) {
    ebSaveMessage(t('Paste the API key you received with your dashboard slug.'), 'error');
    const input = $('#ebKey');
    if (input) input.focus();
    return;
  }
  const button = $('#ebReset');
  if (button) button.disabled = true;
  try {
    const res = await fetch('/api/open/v1/layout', {
      method: 'DELETE',
      headers: { 'X-API-Key': key }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed (${res.status})`);
    const slug = ebState.org;
    const series = ebState.series;
    const meta = ebState.meta;
    const name = ebState.name;
    sessionStorage.setItem('pearl.pf.key', key);
    ebOpenModal({ slug, name }, null, { series, lastIngestAt: meta.last });
    ebSaveMessage(t('Layout reset to the default arrangement.'), 'ok');
    loadDashboard(slug, true);
  } catch (err) {
    ebSaveMessage(err.message, 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

/* ---- bindings ---- */

function ebBind() {
  const modal = $('#embedModal');
  if (!modal) return;
  $('#ebClose').addEventListener('click', ebCloseModal);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) ebCloseModal();
  });
  document.addEventListener('keydown', (event) => {
    if (modal.classList.contains('hidden')) return;
    if (event.key === 'Escape') {
      ebCloseModal();
      return;
    }
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if ((event.key === 'Delete' || event.key === 'Backspace') && !/INPUT|TEXTAREA|SELECT/.test(tag) && ebState && ebState.selectedId) {
      event.preventDefault();
      edRemove(ebState.selectedId);
    }
  });

  $('#edPalette').addEventListener('click', (event) => {
    const button = event.target.closest('[data-add]');
    if (button) edAdd(button.dataset.add);
  });

  $('#edUndo').addEventListener('click', edUndo);

  $('#ebCardTitle').addEventListener('input', (event) => {
    if (!ebState) return;
    ebState.title = event.target.value.trim();
    edMarkDirty();
    ebSync();
  });
  $('#ebTheme').addEventListener('change', (event) => {
    if (!ebState) return;
    ebState.theme = event.target.value;
    edMarkDirty();
    edRender();
  });
  $('#ebDensity').addEventListener('change', (event) => {
    if (!ebState) return;
    ebState.density = event.target.value;
    edMarkDirty();
    ebSync();
  });
  $('#ebHeight').addEventListener('change', (event) => {
    if (!ebState) return;
    ebState.height = event.target.value;
    ebSync();
  });

  const canvas = $('#edCanvas');
  canvas.addEventListener('click', (event) => {
    const action = event.target.closest('[data-act]');
    const node = event.target.closest('.ed-widget');
    if (action && node) {
      const id = node.dataset.id;
      const act = action.dataset.act;
      if (act === 'del') edRemove(id);
      else if (act === 'up') edMove(id, -1);
      else if (act === 'down') edMove(id, 1);
      return;
    }
    if (node) edSelect(node.dataset.id);
  });

  /* Drag to reorder. The grip is draggable; the rest of the card stays clickable. */
  canvas.addEventListener('dragstart', (event) => {
    const grip = event.target.closest('.ed-grip');
    const node = event.target.closest('.ed-widget');
    if (!grip || !node) {
      event.preventDefault();
      return;
    }
    ebDragId = node.dataset.id;
    node.classList.add('dragging');
    edSelect(ebDragId);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', ebDragId);
  });
  canvas.addEventListener('dragover', (event) => {
    if (!ebDragId) return;
    event.preventDefault();
    const drag = canvas.querySelector('.ed-widget.dragging');
    const over = event.target.closest('.ed-widget');
    if (!drag || !over || over === drag) return;
    const rect = over.getBoundingClientRect();
    const before = event.clientX < rect.left + rect.width / 2;
    over.parentNode.insertBefore(drag, before ? over : over.nextSibling);
  });
  canvas.addEventListener('drop', (event) => event.preventDefault());
  canvas.addEventListener('dragend', () => {
    if (!ebDragId || !ebState) {
      ebDragId = null;
      return;
    }
    const order = Array.from(canvas.querySelectorAll('.ed-widget')).map((node) => node.dataset.id);
    const before = ebState.widgets.map((widget) => widget.id).join(',');
    ebState.widgets.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    if (ebState.widgets.map((widget) => widget.id).join(',') !== before) {
      edPushHistory();
      edMarkDirty();
    }
    ebDragId = null;
    edRender();
  });

  /* Resize: drag the bottom-right handle, snapped to quarter/third/half/full. */
  canvas.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('[data-act="resize"]');
    if (!handle || !ebState) return;
    const node = handle.closest('.ed-widget');
    const widget = ebState.widgets.find((item) => item.id === node.dataset.id);
    if (!widget) return;
    event.preventDefault();
    try { handle.setPointerCapture(event.pointerId); } catch { /* older browsers */ }
    const width = canvas.getBoundingClientRect().width;
    const col = width / 12;
    let pending = Number(widget.span) || 4;

    const move = (moveEvent) => {
      const left = node.getBoundingClientRect().left;
      pending = edSnapSpan((moveEvent.clientX - left + 4) / col);
      node.style.gridColumn = `span ${pending}`;
    };
    const finish = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', finish);
      if (pending && pending !== Number(widget.span)) {
        edSetSpan(widget.id, pending);
      } else {
        edRender();
      }
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', finish);
  });

  /* Inspector */
  const inspector = $('#edInspector');
  inspector.addEventListener('change', (event) => {
    const field = event.target.dataset.edit;
    if (!field || !ebState) return;
    const widget = ebState.widgets.find((item) => item.id === ebState.selectedId);
    if (!widget) return;
    if (field === 'metric') {
      widget.metric = event.target.value;
      edMarkDirty();
      edRefreshWidget(widget.id);
    } else if (field === 'rows') {
      widget.rows = Number(event.target.value) || 4;
      edMarkDirty();
      edRefreshWidget(widget.id);
    }
  });
  inspector.addEventListener('input', (event) => {
    const field = event.target.dataset.edit;
    if (!field || !ebState) return;
    const widget = ebState.widgets.find((item) => item.id === ebState.selectedId);
    if (!widget) return;
    const value = event.target.value;
    if (field === 'src') widget.src = value.trim();
    else if (field === 'caption') widget.caption = value;
    else if (field === 'text') widget.text = value;
    edMarkDirty();
    edRefreshWidget(widget.id);
  });
  inspector.addEventListener('click', (event) => {
    if (!ebState) return;
    const widthButton = event.target.closest('[data-width]');
    if (widthButton) {
      edSetSpan(ebState.selectedId, widthButton.dataset.width);
      return;
    }
    const action = event.target.closest('[data-edit]');
    if (action && action.dataset.edit === 'del') edRemove(ebState.selectedId);
  });

  $('#ebCopy').addEventListener('click', async () => {
    const button = $('#ebCopy');
    const text = $('#ebCode').textContent;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = t('Copied');
      setTimeout(() => { button.textContent = t('Copy embed code'); }, 1600);
    } catch {
      window.prompt(t('Copy this code'), text);
    }
  });

  $('#ebSave').addEventListener('click', ebSaveLayout);
  $('#ebReset').addEventListener('click', ebResetLayout);
  $('#ebKey').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      ebSaveLayout();
    }
  });
}

ebBind();
