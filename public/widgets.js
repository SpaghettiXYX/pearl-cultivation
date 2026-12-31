'use strict';

/* Pearl Cultivation Society — open platform widget engine.
 *
 * Shared by the public dashboard (platform.js) and the embeddable card
 * (embed.js). A layout is:
 *
 *   { title, theme: 'light'|'dark', density: 'cozy'|'compact',
 *     widgets: [{ type, span, metric?, rows?, src?, caption?, text? }] }
 *
 * Widget types: metric, gauge, chart, table, status, image, text.
 * `span` is a 12-column grid width: 3 (quarter), 4 (third), 6 (half), 12 (full).
 */

(function () {
  const METRICS = {
    temperature: { label: 'Temperature', unit: '°C', min: 20, max: 32 },
    ph: { label: 'pH', unit: '', min: 6, max: 9 },
    tds: { label: 'TDS', unit: 'ppm', min: 0, max: 800 },
    level: { label: 'Water level', unit: '%', min: 0, max: 100 }
  };

  const TYPES = ['metric', 'gauge', 'chart', 'table', 'status', 'image', 'text'];
  const SPANS = [3, 4, 6, 12];
  const WIDGET_LIMIT = 24;

  const DEFAULT_WIDGETS = [
    { type: 'status', span: 3 },
    { type: 'metric', metric: 'temperature', span: 3 },
    { type: 'metric', metric: 'ph', span: 3 },
    { type: 'metric', metric: 'tds', span: 3 },
    { type: 'chart', metric: 'temperature', span: 6 },
    { type: 'table', span: 6, rows: 4 }
  ];

  const t = (text) => (window.t ? window.t(text) : text);

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function decodeCfg(raw) {
    if (!raw) return null;
    try {
      const padded = raw.replace(/-/g, '+').replace(/_/g, '/');
      const json = decodeURIComponent(escape(atob(padded)));
      const parsed = JSON.parse(json);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function encodeCfg(object) {
    const bytes = new TextEncoder().encode(JSON.stringify(object));
    let binary = '';
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /* Keep server and client validation in step: unknown types fall back to a
     number card, widths snap to the allowed grid spans, empty blocks drop out. */
  function normalizeWidgets(list) {
    const rows = Array.isArray(list) ? list.slice(0, WIDGET_LIMIT) : [];
    const widgets = [];
    rows.forEach((raw) => {
      if (!raw || typeof raw !== 'object') return;
      const type = TYPES.includes(raw.type) ? raw.type : 'metric';
      const span = SPANS.includes(Number(raw.span)) ? Number(raw.span) : 4;
      const widget = { type, span };
      if (type === 'metric' || type === 'gauge' || type === 'chart') {
        widget.metric = METRICS[raw.metric] ? raw.metric : 'temperature';
      }
      if (type === 'table') widget.rows = Math.min(12, Math.max(1, Math.round(Number(raw.rows) || 4)));
      if (type === 'image') {
        const src = String(raw.src || '').trim();
        if (!src) return;
        widget.src = src.slice(0, 400);
        widget.caption = String(raw.caption || '').trim().slice(0, 60);
      }
      if (type === 'text') {
        const text = String(raw.text || '').trim().slice(0, 140);
        if (!text) return;
        widget.text = text;
      }
      widgets.push(widget);
    });
    return widgets;
  }

  function normalizeLayout(layout) {
    const source = layout && typeof layout === 'object' ? layout : {};
    const widgets = normalizeWidgets(source.widgets);
    return {
      title: String(source.title || '').trim().slice(0, 60),
      theme: source.theme === 'dark' ? 'dark' : 'light',
      density: source.density === 'compact' ? 'compact' : 'cozy',
      widgets: widgets.length ? widgets : DEFAULT_WIDGETS.map((widget) => ({ ...widget }))
    };
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('en-GB', {
      timeZone: 'Asia/Hong_Kong',
      day: '2-digit', month: 'short',
      hour: '2-digit', minute: '2-digit', hour12: false
    });
  }

  function fmtAgo(iso) {
    if (!iso) return '—';
    const diff = Date.now() - Date.parse(iso);
    if (!Number.isFinite(diff) || diff < 0) return fmtTime(iso);
    const mins = Math.round(diff / 60000);
    if (mins < 1) return t('Just now');
    if (mins < 60) return `${mins} ${t('min ago')}`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours} ${t('hours ago')}`;
    return `${Math.round(hours / 24)} ${t('days ago')}`;
  }

  function lastReading(series, key) {
    for (let i = series.length - 1; i >= 0; i -= 1) {
      const value = Number(series[i][key]);
      if (Number.isFinite(value)) return value;
    }
    return null;
  }

  function previousReading(series, key) {
    let seen = 0;
    for (let i = series.length - 1; i >= 0; i -= 1) {
      const value = Number(series[i][key]);
      if (!Number.isFinite(value)) continue;
      seen += 1;
      if (seen === 2) return value;
    }
    return null;
  }

  function metricValue(value) {
    if (value === null) return '—';
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  }

  function seriesValues(series, metric, limit) {
    const rows = limit ? series.slice(-limit) : series;
    return rows.map((row) => (Number.isFinite(Number(row[metric])) ? Number(row[metric]) : null));
  }

  /* ---------------------------------------------------------------- */
  /* Widgets                                                           */
  /* ---------------------------------------------------------------- */

  function renderMetric(widget, series) {
    const key = METRICS[widget.metric] ? widget.metric : 'temperature';
    const info = METRICS[key];
    const value = lastReading(series, key);
    const prev = previousReading(series, key);
    const delta = value !== null && prev !== null ? value - prev : null;
    const arrow = delta === null || Math.abs(delta) < 0.05
      ? ''
      : `<em class="${delta > 0 ? 'up' : 'down'}">${delta > 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(1)}</em>`;
    return `
      <span class="eb-cap">${esc(t(info.label))}</span>
      <b class="eb-big">${metricValue(value)}<small>${esc(info.unit)}</small></b>
      ${arrow}
    `;
  }

  function renderGauge(widget, series) {
    const key = METRICS[widget.metric] ? widget.metric : 'ph';
    const info = METRICS[key];
    const value = lastReading(series, key);
    const ratio = value === null ? 0 : Math.min(1, Math.max(0, (value - info.min) / (info.max - info.min)));
    const arc = 141.4; /* half circle, radius 45 */
    const offset = arc * (1 - ratio);
    return `
      <span class="eb-cap">${esc(t(info.label))}</span>
      <div class="eb-gauge">
        <svg viewBox="0 0 120 74" role="img" aria-label="${esc(t(info.label))}">
          <path d="M15 66a45 45 0 0 1 90 0" fill="none" stroke="currentColor" stroke-opacity=".14" stroke-width="8" stroke-linecap="round"/>
          <path d="M15 66a45 45 0 0 1 90 0" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"
            stroke-dasharray="${arc}" stroke-dashoffset="${offset.toFixed(1)}"/>
        </svg>
        <b class="eb-gauge-value">${metricValue(value)}<small>${esc(info.unit)}</small></b>
      </div>
      <span class="eb-scale"><i>${info.min}</i><i>${info.max}</i></span>
    `;
  }

  function renderChart(widget, series) {
    const key = METRICS[widget.metric] ? widget.metric : 'temperature';
    const info = METRICS[key];
    const limit = Number(widget.points) > 1 ? Number(widget.points) : 24;
    const values = seriesValues(series, key, limit).filter((value) => value !== null);
    const last = lastReading(series, key);
    if (values.length < 2) {
      return `<span class="eb-cap">${esc(t(info.label))}</span><p class="eb-empty">${esc(t('Not enough readings yet'))}</p>`;
    }
    const width = 320;
    const height = 92;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const spread = max - min || 1;
    const step = width / (values.length - 1);
    const points = values.map((value, index) => {
      const x = index * step;
      const y = height - 8 - ((value - min) / spread) * (height - 20);
      return [x, y];
    });
    const line = points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    const area = `${line} L${width} ${height} L0 ${height} Z`;
    return `
      <span class="eb-cap">${esc(t(info.label))} <i class="eb-minmax">${min.toFixed(1)}–${max.toFixed(1)} ${esc(info.unit)}</i></span>
      <svg class="eb-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${esc(t(info.label))}">
        <path d="${area}" fill="currentColor" fill-opacity=".12"/>
        <path d="${line}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      </svg>
      <span class="eb-meta">${esc(t('Latest'))} <b>${metricValue(last)} ${esc(info.unit)}</b></span>
    `;
  }

  function renderTable(widget, series) {
    const rows = Math.min(Math.max(Number(widget.rows) || 4, 1), 12);
    const slice = series.slice(-rows).reverse();
    if (!slice.length) {
      return `<span class="eb-cap">${esc(t('Recent readings'))}</span><p class="eb-empty">${esc(t('No readings yet'))}</p>`;
    }
    const body = slice.map((row) => `
      <tr>
        <td>${esc(fmtTime(row.recordedAt || row.at))}</td>
        <td>${row.temperature === null || row.temperature === undefined ? '—' : Number(row.temperature).toFixed(1)}</td>
        <td>${row.ph === null || row.ph === undefined ? '—' : Number(row.ph).toFixed(1)}</td>
        <td>${row.tds === null || row.tds === undefined ? '—' : Math.round(Number(row.tds))}</td>
        <td>${row.level === null || row.level === undefined ? '—' : Number(row.level).toFixed(0)}</td>
      </tr>
    `).join('');
    return `
      <span class="eb-cap">${esc(t('Recent readings'))}</span>
      <table class="eb-table">
        <thead><tr>
          <th>${esc(t('Time'))}</th><th>°C</th><th>pH</th><th>ppm</th><th>%</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table>
    `;
  }

  function renderStatus(widget, series, meta) {
    const stale = meta.stale;
    return `
      <span class="eb-cap">${esc(t('Station'))}</span>
      <div class="eb-status ${stale ? 'stale' : 'live'}"><i></i>${esc(t(stale ? 'Stale' : 'Live'))}</div>
      <span class="eb-meta">${esc(fmtAgo(meta.last))}</span>
      <span class="eb-meta"><b>${series.length}</b> ${esc(t('samples'))}</span>
    `;
  }

  function renderImage(widget) {
    const src = String(widget.src || '').trim();
    if (!src) return `<p class="eb-empty">${esc(t('Add an image URL'))}</p>`;
    const caption = widget.caption ? `<span class="eb-meta">${esc(widget.caption)}</span>` : '';
    return `<img class="eb-image" src="${esc(src)}" alt="${esc(widget.caption || '')}" loading="lazy">${caption}`;
  }

  function renderText(widget) {
    const align = ['left', 'center', 'right'].includes(widget.align) ? widget.align : 'left';
    return `<p class="eb-text" style="text-align:${align}">${esc(widget.text || '')}</p>`;
  }

  function renderWidget(widget, series, meta) {
    const span = Math.min(12, Math.max(2, Number(widget.span) || 4));
    let inner = '';
    switch (widget.type) {
      case 'gauge': inner = renderGauge(widget, series); break;
      case 'chart': inner = renderChart(widget, series); break;
      case 'table': inner = renderTable(widget, series); break;
      case 'status': inner = renderStatus(widget, series, meta); break;
      case 'image': inner = renderImage(widget); break;
      case 'text': inner = renderText(widget); break;
      case 'metric':
      default: inner = renderMetric(widget, series); break;
    }
    return `<section class="eb-widget eb-w-${esc(widget.type)}" style="grid-column:span ${span}">${inner}</section>`;
  }

  function renderGrid(widgets, series, meta) {
    return (widgets || [])
      .map((widget) => renderWidget(widget, series, meta))
      .join('');
  }

  window.PearlWidgets = {
    METRICS,
    TYPES,
    SPANS,
    WIDGET_LIMIT,
    DEFAULT_WIDGETS,
    normalizeWidgets,
    normalizeLayout,
    decodeCfg,
    encodeCfg,
    esc,
    fmtTime,
    fmtAgo,
    lastReading,
    renderWidget,
    renderGrid
  };
})();
