'use strict';

/* ------------------------------------------------------------------ */
/* Water quality · weekly analysis                                     */
/* ------------------------------------------------------------------ */

function renderQuality() {
  view.innerHTML = `
    ${pageHead('02', 'Water quality', 'Seven days of readings, active warnings and a read on likely causes and next steps.',
      '<button class="btn primary" id="qualityRefresh">Refresh analysis</button>')}

    <section class="glass status-banner" id="qStatus">
      <div class="status-orb" aria-hidden="true"></div>
      <div>
        <h3 id="qStatusTitle">Reading the week…</h3>
        <p id="qStatusDesc">Loading stored readings from the tank.</p>
      </div>
    </section>

    <div class="chart-grid">
      <article class="glass chart-card">
        <header><b>Temperature</b><strong id="qValTemp">—</strong></header>
        <canvas id="qChartTemp"></canvas>
      </article>
      <article class="glass chart-card">
        <header><b>pH</b><strong id="qValPh">—</strong></header>
        <canvas id="qChartPh"></canvas>
      </article>
      <article class="glass chart-card">
        <header><b>TDS</b><strong id="qValTds">—</strong></header>
        <canvas id="qChartTds"></canvas>
      </article>
      <article class="glass chart-card">
        <header><b>Level</b><strong id="qValLevel">—</strong></header>
        <canvas id="qChartLevel"></canvas>
      </article>
    </div>
    <p class="sub" style="margin:-6px 0 18px;color:var(--muted);font-size:11.5px;font-weight:600;letter-spacing:.04em">Readings cover the last seven days · axes are labelled with units.</p>

    <div class="insight-grid">
      <section class="glass alerts-card">
        <div class="card-head"><h2>Warnings this week</h2><span class="chip" id="qAlertCount">—</span></div>
        <ul class="alerts-list" id="qAlerts"></ul>
        <p class="empty hidden" id="qAlertsEmpty">No warnings in the last seven days</p>
      </section>

      <section class="glass ai-card">
        <div class="ai-head">
          <div class="ai-orb" aria-hidden="true"></div>
          <div>
            <b>Pearl Insight</b>
            <span id="qEngine">rule-assisted</span>
          </div>
        </div>
        <p class="ai-summary" id="qSummary">Waiting for the weekly readings.</p>
        <div class="ai-concerns" id="qConcerns"></div>
        <div class="ai-groups" id="qGroups">
          <p class="sub">No anomalies detected — the routine is working.</p>
        </div>
        <div class="confidence">
          <span>Confidence</span>
          <div class="track"><i id="qConfidenceBar" style="width:0"></i></div>
          <b id="qConfidenceText" style="font-size:13px">—</b>
        </div>
      </section>
    </div>

    <div class="quality-extra">
      <section class="glass">
        <div class="card-head"><h2>Reference ranges</h2><span class="chip">From the test-kit log</span></div>
        <div class="table-scroll"><table class="data-table range-table" id="qRanges"></table></div>
        <p class="sub" style="margin:10px 0 0;color:var(--muted);font-size:11.5px">Temperature, pH and TDS come from the inline probe; NO₃, PO₄, GH and KH come from the manual test kit.</p>
      </section>

      <section class="glass">
        <div class="card-head"><h2>Test-kit log</h2><span class="chip" id="qTestCount">—</span></div>
        <div class="table-scroll"><table class="data-table" id="qTests"></table></div>
        <p class="sub" style="margin:10px 0 0;color:var(--muted);font-size:11.5px">Cells tinted <b style="color:var(--coral)">red</b> fall outside the reference band; <b style="color:var(--teal)">green</b> are in range. Transcribed from the tank record sheet.</p>
      </section>
    </div>
  `;

  $('#qualityRefresh').addEventListener('click', loadQuality);
  loadQuality();
}

async function loadQuality() {
  try {
    const data = await api('/api/insights');
    app.quality = data;

    const banner = $('#qStatus');
    if (banner) {
      banner.className = `glass status-banner ${data.status === 'healthy' ? '' : data.status}`;
    }

    const titles = {
      healthy: 'Water quality is stable',
      warning: 'Attention needed this week',
      critical: 'Urgent water quality issue'
    };
    if ($('#qStatusTitle')) $('#qStatusTitle').textContent = titles[data.status] || 'Weekly analysis';
    if ($('#qStatusDesc')) {
      const first = data.alerts[0];
      $('#qStatusDesc').textContent = data.alerts.length
        ? `${data.alerts.length} warning${data.alerts.length === 1 ? '' : 's'} between ${data.range.from} and ${data.range.to}. Latest: ${first.message}.`
        : `All readings between ${data.range.from} and ${data.range.to} stayed inside the safe band.`;
    }

    const latest = data.series[data.series.length - 1] || {};
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    if ($('#qValTemp')) $('#qValTemp').textContent = num(latest.temp) === null ? '—' : `${latest.temp}°C`;
    if ($('#qValPh')) $('#qValPh').textContent = num(latest.ph) === null ? '—' : latest.ph.toFixed(2);
    if ($('#qValTds')) $('#qValTds').textContent = num(latest.tds) === null ? '—' : `${latest.tds}`;
    if ($('#qValLevel')) $('#qValLevel').textContent = num(latest.level) === null ? '—' : `${latest.level} mm`;

    drawSpark('qChartTemp', data.series.map((r) => r.temp), '#dd7358', '°C');
    drawSpark('qChartPh', data.series.map((r) => r.ph), '#2f7d73', 'pH');
    drawSpark('qChartTds', data.series.map((r) => r.tds), '#5a86b8', 'ppm');
    drawSpark('qChartLevel', data.series.map((r) => r.level), '#c9952f', 'mm');

    const list = $('#qAlerts');
    if (list) {
      list.innerHTML = data.alerts.slice().reverse().map((alert) => `
        <li>
          <span class="alert-date">${esc(alert.date.slice(5))}</span>
          <span>${highlightAlert(alert.message)}</span>
          <span class="severity ${alert.severity}">${alert.severity}</span>
        </li>
      `).join('');
    }
    if ($('#qAlertCount')) $('#qAlertCount').textContent = `${data.alerts.length} alerts`;
    if ($('#qAlertsEmpty')) $('#qAlertsEmpty').classList.toggle('hidden', data.alerts.length > 0);

    if ($('#qEngine')) $('#qEngine').textContent = data.analysis.engine;
    if ($('#qSummary')) $('#qSummary').innerHTML = highlightSummary(data.analysis.summary);
    renderAiGroups(data.analysis);
    if ($('#qConfidenceBar')) $('#qConfidenceBar').style.width = `${Math.round(data.analysis.confidence * 100)}%`;
    if ($('#qConfidenceText')) $('#qConfidenceText').textContent = `${Math.round(data.analysis.confidence * 100)}%`;

    renderRangesTable(data.ranges || []);
    renderTestsTable(data.tests || [], data.ranges || []);
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---- AI insight rendering: highlight key points, group by parameter ---- */

const AI_METRIC_KEYS = ['Temperature', 'Water level', 'Ammonia', 'Nitrite', 'pH', 'ORP', 'TDS', 'NO₃', 'PO₄', 'GH', 'KH'];

function highlightSummary(text) {
  const src = window.translatePhrase ? window.translatePhrase(text) : text;
  let html = esc(String(src || ''));
  for (const key of AI_METRIC_KEYS) {
    const re = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
    html = html.replace(re, `<b>${key}</b>`);
  }
  return html;
}

function highlightAlert(message) {
  const src = window.translatePhrase ? window.translatePhrase(message) : message;
  const text = esc(String(src || ''));
  return text
    .replace(/^(\S+)/, '<b>$1</b>')
    .replace(/(\d+(?:\.\d+)?\s?(?:°C|°dH|mV|ppm|mm|pH)?)/, '<b>$1</b>');
}

function renderAiGroups(analysis) {
  const groups = Array.isArray(analysis.groups) ? analysis.groups : [];
  const concerns = $('#qConcerns');
  if (concerns) {
    if (!groups.length) { concerns.innerHTML = ''; }
    else {
      concerns.innerHTML = `<span class="ai-concern-label">Key concerns</span>` +
        groups.map((g) => `<span class="concern-chip ${g.severity}" title="${esc(g.latest)}"><b>${esc(g.label)}</b></span>`).join('');
    }
  }
  const box = $('#qGroups');
  if (!box) return;
  if (!groups.length) {
    box.innerHTML = '<p class="sub">No anomalies detected — the routine is working.</p>';
    return;
  }
  box.innerHTML = groups.map((g, i) => `
    <details class="ai-group ${g.severity}" ${i === 0 ? 'open' : ''}>
      <summary>
        <span class="ai-group-dot" style="--gd:${g.severity === 'critical' ? 'var(--coral)' : 'var(--gold)'}"></span>
        <b>${esc(g.label)}</b>
        <span class="ai-group-latest">${esc(g.latest)}</span>
      </summary>
      <div class="ai-group-body">
        <div><h5>Likely causes</h5><ul>${g.causes.map((c) => `<li>${esc(c)}</li>`).join('') || '<li>—</li>'}</ul></div>
        <div><h5>Suggested actions</h5><ul>${g.actions.map((a) => `<li>${esc(a)}</li>`).join('') || '<li>—</li>'}</ul></div>
      </div>
    </details>
  `).join('');
}

/* ---- reference range + test-kit log tables ---- */

function waterCellStatus(value, range) {
  if (value === null || value === undefined || value === '') return 'na';
  const v = Number(value);
  if (Number.isNaN(v) || !range) return 'na';
  if (range.min == null && range.max == null) return 'neutral';
  const below = range.min != null && (range.minExclusive ? v <= range.min : v < range.min);
  const above = range.max != null && (range.maxExclusive ? v >= range.max : v > range.max);
  return (below || above) ? 'out' : 'in';
}

function rangeBandText(r) {
  if (r.min == null && r.max == null) return r.note || '—';
  if (r.min == null) return `${r.maxExclusive ? '<' : '≤'} ${r.max}${r.unit ? ' ' + r.unit : ''}`;
  if (r.max == null) return `${r.minExclusive ? '>' : '≥'} ${r.min}${r.unit ? ' ' + r.unit : ''}`;
  return `${r.min}–${r.max}${r.unit ? ' ' + r.unit : ''}`;
}

function renderRangesTable(ranges) {
  const tbl = document.getElementById('qRanges');
  if (!tbl) return;
  tbl.innerHTML = `
    <thead><tr><th>Parameter</th><th>Source</th><th>Reference band</th></tr></thead>
    <tbody>${ranges.map((r) => `
      <tr>
        <td><b>${esc(r.label)}</b>${r.unit ? ` <span class="muted">· ${esc(r.unit)}</span>` : ''}</td>
        <td>${r.source === 'kit' ? 'Test kit' : 'Probe / pen'}</td>
        <td>${esc(rangeBandText(r))}</td>
      </tr>`).join('')}</tbody>`;
}

function renderTestsTable(tests, ranges) {
  const tbl = document.getElementById('qTests');
  if (!tbl) return;
  const byKey = Object.fromEntries((ranges || []).map((r) => [r.key, r]));
  const cols = ['temp', 'ph', 'tds', 'no3', 'po4', 'gh', 'kh'];
  const fmt = (v, key) => {
    if (v === null || v === undefined) return '—';
    const n = Number(v);
    if (key === 'ph') return n.toFixed(2);
    if (key === 'temp') return n.toFixed(1);
    return String(Math.round(n));
  };
  tbl.innerHTML = `
    <thead><tr><th>Date</th>${cols.map((k) => `<th>${esc((byKey[k] && byKey[k].label) || k)}</th>`).join('')}</tr></thead>
    <tbody>${tests.slice().reverse().map((t) => `
      <tr>
        <td class="date-cell">${esc((t.date || '').slice(5))}</td>
        ${cols.map((k) => {
          const v = t[k];
          const st = waterCellStatus(v, byKey[k]);
          return `<td class="cell-${st}">${esc(fmt(v, k))}</td>`;
        }).join('')}
      </tr>`).join('')}</tbody>`;
  const cnt = document.getElementById('qTestCount');
  if (cnt) cnt.textContent = `${tests.length} records`;
}

function drawSpark(canvasId, values, color, unit) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !values.length) return;

  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 220;
  const height = canvas.clientHeight || 118;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const padL = 34, padR = 12, padT = 16, padB = 20;
  const plotW = Math.max(10, width - padL - padR);
  const plotH = Math.max(10, height - padT - padB);

  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.22;
  min -= pad;
  max += pad;

  const decimals = unit === 'pH' ? 1 : 0;
  const fmt = (v) => v.toFixed(decimals);
  const yOf = (v) => padT + (1 - (v - min) / (max - min)) * plotH;

  /* gridlines + y-axis value labels (with unit) */
  ctx.font = '600 9.5px Figtree, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = 'rgba(19, 50, 45, .10)';
  ctx.lineWidth = 1;
  for (let row = 0; row <= 2; row++) {
    const v = max - ((max - min) / 2) * row;
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(width - padR, y);
    ctx.stroke();
    ctx.fillStyle = 'rgba(124, 145, 138, .9)';
    ctx.textAlign = 'right';
    ctx.fillText(fmt(v), padL - 5, y);
  }

  /* unit label, top-right */
  if (unit) {
    ctx.fillStyle = 'rgba(124, 145, 138, .95)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(unit, width - padR, 3);
    ctx.textBaseline = 'middle';
  }

  /* line + area */
  const stepX = plotW / Math.max(1, values.length - 1);
  const points = values.map((value, index) => [padL + index * stepX, yOf(value)]);

  ctx.beginPath();
  ctx.moveTo(points[0][0], padT + plotH);
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.lineTo(points[points.length - 1][0], padT + plotH);
  ctx.closePath();
  const gradient = ctx.createLinearGradient(0, padT, 0, padT + plotH);
  gradient.addColorStop(0, `${color}40`);
  gradient.addColorStop(1, `${color}00`);
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.stroke();

  ctx.fillStyle = color;
  const [lastX, lastY] = points[points.length - 1];
  ctx.beginPath();
  ctx.arc(lastX, lastY, 3.2, 0, Math.PI * 2);
  ctx.fill();

  /* x-axis weekday labels */
  ctx.fillStyle = 'rgba(124, 145, 138, .9)';
  ctx.font = '700 9.5px Figtree, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const today = new Date();
  points.forEach(([x], index) => {
    const d = new Date(today);
    d.setDate(today.getDate() - (values.length - 1 - index));
    ctx.fillText(d.toLocaleDateString([], { weekday: 'narrow' }), x, padT + plotH + 5);
  });
}

/* ------------------------------------------------------------------ */
/* Duty · merged regular + temporary                                   */
/* ------------------------------------------------------------------ */

function monthLabel(month) {
  const [year, mon] = month.split('-').map(Number);
  return new Date(year, mon - 1, 1).toLocaleDateString([], { month: 'long', year: 'numeric' });
}

function shiftMonth(month, delta) {
  const [year, mon] = month.split('-').map(Number);
  const date = new Date(year, mon - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function syncSelectedToMonth() {
  if (String(app.dutySelected || '').slice(0, 7) !== app.dutyMonth) {
    app.dutySelected = app.dutyMonth === todayStr().slice(0, 7) ? todayStr() : `${app.dutyMonth}-01`;
  }
}

function renderDuty() {
  if (!app.dutyMonth) app.dutyMonth = todayStr().slice(0, 7);
  if (!app.dutySelected) app.dutySelected = todayStr();

  view.innerHTML = `
    ${pageHead('03', 'Duty roster', 'Regular and temporary duty in one place. The panel reads this roster for PIC sign-off.',
      canEditDuty()
        ? '<button class="btn" id="dutyImportBtn">Import roster</button><button class="btn sm" id="dutyTemplateBtn">Download template</button>'
        : '')}

    ${canEditDuty() ? '' : '<div class="role-note">View only — sign in as Chairperson or Teacher to edit the roster.</div>'}

    <div class="month-bar">
      <button class="icon-btn" id="monthPrev" aria-label="Previous month">‹</button>
      <span class="month-title" id="monthTitle">${monthLabel(app.dutyMonth)}</span>
      <button class="icon-btn" id="monthNext" aria-label="Next month">›</button>
      <span class="chip" id="monthCount">—</span>
    </div>

    <section class="glass calendar-card">
      <div class="calendar-weekdays">
        <span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span>
      </div>
      <div class="calendar-grid" id="calendarGrid"></div>
    </section>

    <div class="duty-lower">
      <section class="glass duty-day-card">
        <h3 id="dayTitle">Today</h3>
        <p class="sub" id="daySub">—</p>
        <ul class="duty-rows" id="dayRows"></ul>
        <p class="empty hidden" id="dayEmpty">No one assigned on this day</p>
      </section>

      ${canEditDuty() ? `
        <section class="glass duty-form-card">
          <h3>Add assignment</h3>
          <p class="sub">Regular rotation or a one-off cover.</p>
          <form id="dutyForm">
            <div class="form-grid">
              <label class="field">Date
                <input type="date" id="dutyDate" value="${esc(app.dutySelected)}" required>
              </label>
              <label class="field">Type
                <select id="dutyType">
                  <option value="regular">Regular duty</option>
                  <option value="temp">Temporary cover</option>
                </select>
              </label>
              <label class="field full">Student
                <select id="dutyStudent"></select>
              </label>
              <label class="field full">Note (optional)
                <input type="text" id="dutyNote" maxlength="120" placeholder="e.g. exam-week swap">
              </label>
            </div>
            <div class="actions"><button class="btn primary" type="submit">Add to roster</button></div>
          </form>
        </section>
      ` : `
        <section class="glass duty-form-card">
          <h3>Need to make a change?</h3>
          <p class="sub">Chairperson and teacher accounts can add or remove assignments.</p>
          <p style="margin-top:14px;color:var(--muted);font-size:14px">Sign in with a Chairperson or Teacher account to edit. Students stay read-only so everyone can check the schedule.</p>
        </section>
      `}
    </div>

    ${canEditDuty() ? `
      <section class="glass loop-card">
        <div class="card-head">
          <div>
            <h2>Loop rotation</h2>
            <p class="sub">One group per duty day, members take turns. Nothing is saved until you confirm.</p>
          </div>
        </div>
        <form id="loopForm">
          <div class="form-grid">
            <label class="field">Start date
              <input type="date" id="loopStart" value="${esc(app.dutySelected)}" required>
            </label>
            <label class="field">Weeks
              <input type="number" id="loopWeeks" min="1" max="26" value="4" required>
            </label>
            <label class="field">Days
              <select id="loopDays">
                <option value="weekdays">Mon – Fri</option>
                <option value="all">Every day</option>
                <option value="mwf">Mon / Wed / Fri</option>
                <option value="tuth">Tue / Thu</option>
              </select>
            </label>
            <label class="field">Students per day
              <select id="loopPerDay">
                <option value="1">1</option>
                <option value="2">2</option>
              </select>
            </label>
            <div class="field full">
              <span>Groups in rotation</span>
              <div class="loop-groups" id="loopGroups"></div>
            </div>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="loopPreviewBtn">Preview</button>
            <button class="btn primary" type="button" id="loopApplyBtn" disabled>Create loop</button>
          </div>
        </form>
        <div class="loop-preview hidden" id="loopPreviewBox"></div>
      </section>
    ` : ''}
  `;

  $('#monthPrev').addEventListener('click', () => {
    app.dutyMonth = shiftMonth(app.dutyMonth, -1);
    syncSelectedToMonth();
    loadDutyMonth();
  });
  $('#monthNext').addEventListener('click', () => {
    app.dutyMonth = shiftMonth(app.dutyMonth, 1);
    syncSelectedToMonth();
    loadDutyMonth();
  });

  if (canEditDuty()) $('#dutyForm').addEventListener('submit', addDutyEntry);
  if (canEditDuty()) setupLoopForm();
  if (canEditDuty()) {
    const impBtn = $('#dutyImportBtn');
    if (impBtn) impBtn.addEventListener('click', openDutyImport);
    const tplBtn = $('#dutyTemplateBtn');
    if (tplBtn) tplBtn.addEventListener('click', downloadDutyTemplate);
  }

  loadDutyMonth();
}

async function loadDutyMonth() {
  try {
    const data = await api(`/api/duty/month?month=${encodeURIComponent(app.dutyMonth)}`);
    app.dutyMonthEntries = data.entries;
    app.dutyMonth = data.month;

    const title = $('#monthTitle');
    if (title) title.textContent = monthLabel(app.dutyMonth);
    const count = $('#monthCount');
    if (count) count.textContent = `${data.entries.length} assignments`;

    renderCalendar();
    renderDutyDay();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderCalendar() {
  const grid = $('#calendarGrid');
  if (!grid) return;

  const [year, mon] = app.dutyMonth.split('-').map(Number);
  const first = new Date(year, mon - 1, 1);
  const offset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, mon, 0).getDate();
  const today = todayStr();

  const byDate = {};
  (app.dutyMonthEntries || []).forEach((entry) => {
    (byDate[entry.date] = byDate[entry.date] || []).push(entry);
  });

  let html = '';
  for (let i = 0; i < offset; i++) html += '<span class="cal-day empty"></span>';

  for (let day = 1; day <= daysInMonth; day++) {
    const date = `${app.dutyMonth}-${String(day).padStart(2, '0')}`;
    const entries = byDate[date] || [];
    const classes = ['cal-day'];
    if (date === today) classes.push('today');
    if (date === app.dutySelected) classes.push('selected');

    const chips = entries.slice(0, 2).map((entry) => {
      const first = String(entry.name).split(' ')[0];
      const gc = groupStyle(entry.group);
      const drag = canEditDuty() ? `draggable="true" data-duty-id="${esc(entry.id)}" title="Drag to another day to reassign"` : '';
      return `<span class="cal-name ${entry.type === 'temp' ? 'temp' : ''}" ${drag} ${gc}>${esc(first)}</span>`;
    }).join('');
    const more = entries.length > 2 ? `<span class="cal-more">+${entries.length - 2} more</span>` : '';

    html += `<button class="${classes.join(' ')}" data-date="${date}">
      <span class="cal-num">${day}</span>
      <span class="cal-names">${chips}${more}</span>
    </button>`;
  }

  grid.innerHTML = html;
  grid.querySelectorAll('[data-date]').forEach((button) => {
    button.addEventListener('click', () => {
      app.dutySelected = button.dataset.date;
      renderCalendar();
      renderDutyDay();
      const dateInput = $('#dutyDate');
      if (dateInput) dateInput.value = app.dutySelected;
    });
  });
  setupDutyDrag(grid);
}

/* Drag a name chip onto another day to reassign that duty. */
function setupDutyDrag(grid) {
  if (!grid || !canEditDuty()) return;
  let draggedId = null;
  grid.querySelectorAll('.cal-name[draggable="true"]').forEach((chip) => {
    chip.addEventListener('dragstart', (e) => {
      draggedId = chip.dataset.dutyId;
      chip.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', draggedId); } catch { /* Firefox needs data set */ }
    });
    chip.addEventListener('dragend', () => {
      chip.classList.remove('dragging');
      grid.querySelectorAll('.cal-day').forEach((d) => d.classList.remove('drag-over'));
      draggedId = null;
    });
  });
  grid.querySelectorAll('.cal-day[data-date]').forEach((day) => {
    day.addEventListener('dragover', (e) => {
      if (!draggedId) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      day.classList.add('drag-over');
    });
    day.addEventListener('dragleave', () => day.classList.remove('drag-over'));
    day.addEventListener('drop', async (e) => {
      e.preventDefault();
      day.classList.remove('drag-over');
      const id = draggedId || (e.dataTransfer && e.dataTransfer.getData('text/plain'));
      if (!id) return;
      const date = day.dataset.date;
      try {
        await api(`/api/duty/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date })
        });
        toast('Assignment moved');
        loadDutyMonth();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });
}

function renderDutyDay() {
  const rows = $('#dayRows');
  if (!rows) return;

  const entries = (app.dutyMonthEntries || []).filter((entry) => entry.date === app.dutySelected);
  const dayTitle = $('#dayTitle');
  const daySub = $('#daySub');
  if (dayTitle) {
    dayTitle.textContent = app.dutySelected === todayStr() ? 'Today' : app.dutySelected;
  }
  if (daySub) {
    daySub.textContent = entries.length
      ? `${entries.length} student${entries.length === 1 ? '' : 's'} assigned`
      : 'No assignment';
  }

  rows.innerHTML = entries.map((entry) => {
    const name = entry.name || `Card ${entry.uid}`;
    const status = entry.status === 'present' ? 'Present'
      : entry.status === 'absent' ? 'Absent' : 'Upcoming';
    const statusClass = entry.status === 'present' ? 'student'
      : entry.status === 'absent' ? 'duty' : 'neutral';
    return `
      <li>
        ${avatarHtml({ name, avatar: entry.avatar })}
        <div class="who">
          <b>${esc(name)}</b>
          <span>${esc(entry.className || '—')} · No. ${esc(entry.classNo || '—')}${entry.group ? ` · ${esc(entry.group)}` : ''} · ${entry.type === 'temp' ? 'Temporary cover' : 'Regular duty'}</span>
        </div>
        <span class="tag ${statusClass}">${status}</span>
        ${canEditDuty() ? `<button class="btn danger sm" data-remove-duty="${esc(entry.id)}">Remove</button>` : ''}
      </li>
    `;
  }).join('');

  if ($('#dayEmpty')) $('#dayEmpty').classList.toggle('hidden', entries.length > 0);

  rows.querySelectorAll('[data-remove-duty]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        await api(`/api/duty/${button.dataset.removeDuty}`, { method: 'DELETE' });
        toast('Assignment removed');
        loadDutyMonth();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });

  const select = $('#dutyStudent');
  if (select) {
    select.innerHTML = app.students.map((student) =>
      `<option value="${student.uid}">${esc(student.name)} · ${esc(student.className || '—')} No.${esc(student.classNo || '—')}</option>`
    ).join('');
    if (!app.students.length) select.innerHTML = '<option value="">No students registered</option>';
  }
}

async function addDutyEntry(event) {
  event.preventDefault();
  const studentUid = Number($('#dutyStudent').value);
  const date = $('#dutyDate').value;
  if (!studentUid) {
    toast('Register a student first', true);
    return;
  }

  try {
    await api('/api/duty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date,
        uid: studentUid,
        type: $('#dutyType').value,
        note: $('#dutyNote').value.trim()
      })
    });
    toast('Assignment added');
    app.dutyMonth = date.slice(0, 7);
    app.dutySelected = date;
    loadDutyMonth();
  } catch (err) {
    toast(err.message, true);
  }
}

/* ------------------------------------------------------------------ */
/* Loop rotation                                                       */
/* ------------------------------------------------------------------ */

const LOOP_DAYS = {
  weekdays: [1, 2, 3, 4, 5],
  all: [0, 1, 2, 3, 4, 5, 6],
  mwf: [1, 3, 5],
  tuth: [2, 4]
};

function setupLoopForm() {
  const groups = $('#loopGroups');
  if (!groups) return;

  const names = [...new Set([
    ...app.groups.map((g) => g.name),
    ...app.students.map((s) => s.group).filter(Boolean)
  ])].sort();
  groups.innerHTML = names.length
    ? names.map((group) => `
        <label class="group-pick">
          <input type="checkbox" value="${esc(group)}" checked>
          <span class="group-swatch" style="background:${groupColor(group) || '#cdc6b7'}"></span>
          <span>${esc(group)}</span>
        </label>`).join('')
    : '<span class="sub">Register students first to build a loop.</span>';

  const form = $('#loopForm');
  form.addEventListener('input', resetLoopPreview);
  form.addEventListener('change', resetLoopPreview);

  $('#loopPreviewBtn').addEventListener('click', previewDutyLoop);
  $('#loopApplyBtn').addEventListener('click', applyDutyLoop);
}

function resetLoopPreview() {
  const box = $('#loopPreviewBox');
  if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
  const apply = $('#loopApplyBtn');
  if (apply) { apply.disabled = true; apply.textContent = 'Create loop'; }
}

function readLoopForm() {
  const groups = [...document.querySelectorAll('#loopGroups input:checked')].map((input) => input.value);
  return {
    start: $('#loopStart').value,
    weeks: Number($('#loopWeeks').value),
    days: LOOP_DAYS[$('#loopDays').value] || LOOP_DAYS.weekdays,
    perDay: Number($('#loopPerDay').value) || 1,
    groups
  };
}

function loopDateLabel(date) {
  return new Date(`${date}T00:00:00`).toLocaleDateString([], {
    weekday: 'short', day: 'numeric', month: 'short'
  });
}

async function previewDutyLoop() {
  const body = readLoopForm();
  if (!body.groups.length) {
    toast('Pick at least one group', true);
    return;
  }

  try {
    const data = await api('/api/duty/loop/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const box = $('#loopPreviewBox');
    const byDate = new Map();
    data.plan.forEach((row) => {
      if (!byDate.has(row.date)) byDate.set(row.date, []);
      byDate.get(row.date).push(row);
    });

    const rows = [...byDate.entries()].slice(0, 8).map(([date, items]) => `
      <li>
        <time>${esc(loopDateLabel(date))}</time>
        <span class="loop-group"${groupStyle(items[0].group)}>${esc(items[0].group)}</span>
        <span class="loop-members">${items.map((item) => esc(item.name)).join(', ')}</span>
      </li>
    `).join('');
    const more = byDate.size > 8 ? `<p class="loop-note">+ ${byDate.size - 8} more duty days in this loop</p>` : '';

    box.innerHTML = `
      <div class="loop-summary">
        <span class="pill">${data.summary.dates} duty days</span>
        <span class="pill">${data.summary.assignments} assignments</span>
        <span class="pill">${data.summary.groups.join(' → ')}</span>
      </div>
      <ul class="loop-list">${rows}</ul>
      ${more}
      <p class="loop-note">Preview only — nothing has been saved.</p>
    `;
    box.classList.remove('hidden');

    const apply = $('#loopApplyBtn');
    apply.disabled = data.summary.assignments === 0;
    apply.textContent = data.summary.assignments ? `Create ${data.summary.assignments} assignments` : 'Nothing to create';
  } catch (err) {
    toast(err.message, true);
  }
}

async function applyDutyLoop() {
  const body = readLoopForm();
  try {
    const data = await api('/api/duty/loop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const parts = [`${data.created} added`];
    if (data.skipped) parts.push(`${data.skipped} already on duty`);
    toast(`Loop saved · ${parts.join(' · ')}`);
    app.dutyMonth = body.start.slice(0, 7);
    app.dutySelected = body.start;
    resetLoopPreview();
    loadDutyMonth();
  } catch (err) {
    toast(err.message, true);
  }
}

/* ------------------------------------------------------------------ */
/* Duty roster import (CSV / XLSX) + downloadable template             */
/* ------------------------------------------------------------------ */

const DUTY_TEMPLATE_HEADER = ['date', 'uid', 'name', 'type', 'note'];
const DUTY_SAMPLE_ROWS = [
  ['2026-12-15', '10001', 'Chan Tai Man', 'regular', ''],
  ['2026-12-16', '', 'Wong Siu Ming', 'temp', 'exam-week cover'],
  ['2026-12-17', '10003', '', 'regular', '']
];

function openSimpleModal(title, bodyHtml) {
  const modal = $('#modal');
  if (!modal) return { close: () => {} };
  modal.innerHTML = `
    <div class="modal-card">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" id="modalClose" aria-label="Close">×</button></div>
      <div class="modal-body">${bodyHtml}</div>
    </div>`;
  modal.classList.remove('hidden');
  if (window.translateDom) window.translateDom(modal);
  const close = () => { modal.classList.add('hidden'); modal.innerHTML = ''; };
  const closeBtn = $('#modalClose');
  if (closeBtn) closeBtn.addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  return { modal, close };
}

function downloadBlob(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadDutyTemplate() {
  const aoa = [DUTY_TEMPLATE_HEADER, ...DUTY_SAMPLE_ROWS];
  if (typeof XLSX !== 'undefined') {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 12 }, { wch: 10 }, { wch: 22 }, { wch: 10 }, { wch: 30 }];
    XLSX.utils.book_append_sheet(wb, ws, 'duty');
    XLSX.writeFile(wb, 'duty-roster-template.xlsx');
  }
  const csv = aoa.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  downloadBlob('\ufeff' + csv, 'duty-roster-template.csv', 'text/csv;charset=utf-8');
  toast('Template downloaded (CSV + XLSX)');
}

function parseDutyFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = new Uint8Array(reader.result);
        const wb = XLSX.read(data, { type: 'array', cellDates: true });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
        resolve(rows);
      } catch (err) { reject(err); }
    };
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsArrayBuffer(file);
  });
}

function normalizeDutyRows(rows) {
  return (rows || []).map((row) => {
    const keys = Object.keys(row);
    const get = (key) => {
      const hit = keys.find((k) => k.trim().toLowerCase() === key);
      return hit !== undefined ? row[hit] : '';
    };
    let date = get('date');
    if (date instanceof Date && !Number.isNaN(date.getTime())) {
      date = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    } else {
      date = String(date || '').trim();
    }
    return {
      date,
      uid: get('uid') !== '' ? String(get('uid')).trim() : '',
      name: String(get('name') || '').trim(),
      type: String(get('type') || 'regular').trim().toLowerCase() === 'temp' ? 'temp' : 'regular',
      note: String(get('note') || '').trim()
    };
  });
}

async function openDutyImport() {
  const { close } = openSimpleModal('Import duty roster', `
    <p class="sub">Upload a CSV or XLSX file. Columns: <b>date</b> (YYYY-MM-DD), <b>uid</b> or <b>name</b>, <b>type</b> (regular / temp), <b>note</b>. Assignments already on that day are skipped.</p>
    <input type="file" id="dutyFile" accept=".csv,.xlsx,.xls" class="hidden">
    <div class="actions" style="margin-top:12px">
      <button class="btn" id="dutyPickFile">Choose file</button>
      <button class="btn sm" id="dutyTpl">Download template</button>
    </div>
    <div id="dutyPreview" style="margin-top:16px"></div>
  `);
  $('#dutyPickFile').addEventListener('click', () => $('#dutyFile').click());
  $('#dutyTpl').addEventListener('click', downloadDutyTemplate);
  $('#dutyFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const preview = $('#dutyPreview');
    try {
      preview.innerHTML = '<p class="sub">Reading file…</p>';
      const rows = await parseDutyFile(file);
      const entries = normalizeDutyRows(rows);
      if (!entries.length) {
        preview.innerHTML = '<p class="sub">No rows found. Make sure the header row matches the template.</p>';
        return;
      }
      const validCount = entries.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date)).length;
      preview.innerHTML = `
        <p class="sub">${entries.length} row${entries.length === 1 ? '' : 's'} parsed · ${validCount} with a valid date. Confirm to import.</p>
        <div class="table-scroll" style="max-height:260px;overflow:auto;margin:10px 0">
          <table class="data-table">
            <thead><tr><th>date</th><th>uid</th><th>name</th><th>type</th><th>note</th></tr></thead>
            <tbody>${entries.slice(0, 50).map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.uid)}</td><td>${esc(r.name)}</td><td>${esc(r.type)}</td><td>${esc(r.note)}</td></tr>`).join('')}</tbody>
          </table>
        </div>
        <div class="actions">
          <button class="btn primary" id="dutyConfirmImport">Import ${entries.length} row${entries.length === 1 ? '' : 's'}</button>
        </div>
      `;
      $('#dutyConfirmImport').addEventListener('click', async () => {
        try {
          const data = await api('/api/duty/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ entries })
          });
          toast(`Imported ${data.created} · skipped ${data.skipped}`);
          close();
          loadDutyMonth();
        } catch (err) { toast(err.message, true); }
      });
    } catch (err) {
      preview.innerHTML = `<p class="sub" style="color:var(--coral)">Could not read file: ${esc(err.message)}</p>`;
    }
  });
}
