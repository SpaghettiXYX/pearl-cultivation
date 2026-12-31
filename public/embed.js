'use strict';

/* Embeddable dashboard for one open-platform society.
 *
 *   /embed?org=<slug>            → the society's saved layout (or the default)
 *   /embed?cfg=<base64url JSON>  → a one-off arrangement built in the editor
 *
 * Config shape (see widgets.js):
 *   { org, title, theme: 'light'|'dark', density: 'cozy'|'compact', widgets: [...] }
 */

const PW = window.PearlWidgets;
const t = (text) => (window.t ? window.t(text) : text);
const esc = PW.esc;

const params = new URLSearchParams(window.location.search);
const cfg = PW.decodeCfg(params.get('cfg')) || {};
const slug = String(cfg.org || params.get('org') || '').trim();
const hasCustomWidgets = Array.isArray(cfg.widgets) && cfg.widgets.length > 0;

let layout = PW.normalizeLayout({
  title: cfg.title,
  theme: cfg.theme,
  density: cfg.density,
  widgets: hasCustomWidgets ? cfg.widgets : null
});

function applyTheme(theme, density) {
  document.body.classList.toggle('embed-dark', theme === 'dark');
  document.body.classList.toggle('embed-compact', density === 'compact');
}

applyTheme(layout.theme, layout.density);

function render(data) {
  const series = Array.isArray(data.series) ? data.series : [];
  const last = data.lastIngestAt || data.updatedAt;
  const stale = !last || Date.now() - Date.parse(last) > 24 * 3600 * 1000;

  const live = document.getElementById('embedLive');
  live.className = `pf-live ${stale ? 'stale' : 'live'}`;
  live.innerHTML = `<i></i>${esc(t(stale ? 'Stale' : 'Live'))}`;

  document.getElementById('embedOrg').textContent =
    layout.title || cfg.title || data.org.name;

  document.getElementById('embedGrid').innerHTML =
    PW.renderGrid(layout.widgets, series, { stale, last });

  document.getElementById('embedFoot').textContent =
    `${t('Updated')} ${PW.fmtTime(last)} · ${t('Powered by Pearl Cultivation Society')}`;
}

async function load() {
  const grid = document.getElementById('embedGrid');
  if (!slug) {
    document.getElementById('embedOrg').textContent = t('Dashboard not found');
    grid.innerHTML = `<p class="eb-empty">${esc(t('This embed is missing its society.'))}</p>`;
    return;
  }
  try {
    const res = await fetch(`/api/open/orgs/${encodeURIComponent(slug)}`);
    const data = await res.json();
    if (!res.ok || data.ok === false) throw new Error(data.error || 'Dashboard not found');

    /* No cfg: the society's saved dashboard layout is authoritative. */
    if (!hasCustomWidgets) {
      layout = PW.normalizeLayout(data.layout || {});
      applyTheme(layout.theme, layout.density);
    }
    render(data);
  } catch (err) {
    document.getElementById('embedOrg').textContent = t('Dashboard not found');
    document.getElementById('embedGrid').innerHTML = '';
    document.getElementById('embedFoot').textContent = err.message;
  }
}

load();
setInterval(() => {
  if (document.visibilityState === 'visible') load();
}, 60000);
