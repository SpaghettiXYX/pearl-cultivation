'use strict';

/* ------------------------------------------------------------------ */
/* Students                                                            */
/* ------------------------------------------------------------------ */

function renderStudents() {
  if (!canViewStudents()) { view.innerHTML = accessDeniedHtml('Students'); return; }
  view.innerHTML = `
    ${pageHead('04', 'Students', 'Student register with class and card number. Import a CSV or Excel file to update the cohort.',
      canEditStudents()
        ? '<button class="btn" id="studentImport">Import</button><button class="btn" id="groupMgrBtn">Groups</button><button class="btn primary" id="studentAdd">Add student</button>'
        : '')}

    <div class="students-toolbar">
      <input class="search" type="search" id="studentSearch" placeholder="Search name, class, class no. or card UID">
      <span class="chip" id="studentCount">—</span>
      ${canEditStudents() ? '<button class="btn sm" id="studentExport">Export CSV</button>' : ''}
    </div>

    <section class="glass students-card">
      <table class="student-table">
        <thead>
          <tr><th>Student</th><th>Class</th><th>Class no.</th><th>Card UID</th><th>Group</th><th class="right">Actions</th></tr>
        </thead>
        <tbody id="studentBody"></tbody>
      </table>
      <p class="empty hidden" id="studentEmpty">No matching students</p>
    </section>
  `;

  if ($('#studentAdd')) $('#studentAdd').addEventListener('click', () => openStudentModal());
  if ($('#studentImport')) $('#studentImport').addEventListener('click', openImportModal);
  if ($('#groupMgrBtn')) $('#groupMgrBtn').addEventListener('click', openGroupsManager);
  if ($('#studentExport')) $('#studentExport').addEventListener('click', exportStudents);
  $('#studentSearch').addEventListener('input', (event) => {
    app.studentQuery = event.target.value.trim().toLowerCase();
    renderStudentRows();
  });

  loadStudents();
}

async function loadStudents() {
  try {
    const data = await api('/api/students');
    app.students = data.students;
    renderStudentRows();
    if (app.tab === 'duty') renderDutyDay();
  } catch (err) {
    toast(err.message, true);
  }
}

function filteredStudents() {
  const query = app.studentQuery;
  if (!query) return app.students;
  return app.students.filter((student) =>
    [student.name, student.className, student.classNo, String(student.uid), student.group]
      .some((value) => String(value || '').toLowerCase().includes(query)));
}

function renderStudentRows() {
  const body = $('#studentBody');
  if (!body) return;

  const rows = filteredStudents();
  const count = $('#studentCount');
  if (count) count.textContent = `${rows.length} of ${app.students.length} students`;

  body.innerHTML = rows.map((student) => `
    <tr>
      <td>
        <div class="student-cell">
          ${avatarHtml(student)}
          <div class="who"><b>${esc(student.name)}</b><span>${esc(student.group || 'No group')}${student.avatarLocked ? ' · <em class="lock-note">avatar locked</em>' : ''}</span></div>
        </div>
      </td>
      <td><span class="class-chip">${esc(student.className || '—')}</span></td>
      <td>${esc(student.classNo || '—')}</td>
      <td>${esc(student.uid)}</td>
      <td><span class="group-chip"${groupStyle(student.group)}>${esc(student.group || '—')}</span></td>
      <td class="right">
        ${canEditStudents() ? `
          <button class="btn sm" data-edit-student="${esc(student.uid)}">Edit</button>
          <button class="btn danger sm" data-delete-student="${esc(student.uid)}">Delete</button>
        ` : '<span class="tag neutral">View only</span>'}
      </td>
    </tr>
  `).join('');

  if ($('#studentEmpty')) $('#studentEmpty').classList.toggle('hidden', rows.length > 0);

  body.querySelectorAll('[data-edit-student]').forEach((button) => {
    button.addEventListener('click', () => {
      const student = app.students.find((s) => String(s.uid) === button.dataset.editStudent);
      if (student) openStudentModal(student);
    });
  });

  body.querySelectorAll('[data-delete-student]').forEach((button) => {
    button.addEventListener('click', async () => {
      const student = app.students.find((s) => String(s.uid) === button.dataset.deleteStudent);
      if (!student) return;
      if (!confirm(window.t(`Remove ${student.name} (${student.uid})?`))) return;
      try {
        await api(`/api/students/${student.uid}`, { method: 'DELETE' });
        toast('Student removed');
        loadStudents();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });
}

const GROUP_COLOR_SWATCHES = ['#2f7d73', '#dd7358', '#5a86b8', '#c9952f', '#8a6fb0', '#4f9d69', '#b05a7a', '#5a7b8a'];

function groupOptionsHtml(selected) {
  const sel = String(selected || '').trim();
  const names = [...new Set([...(sel ? [sel] : []), ...app.groups.map((g) => g.name)])].sort();
  let html = '<option value="">—</option>';
  for (const name of names) {
    html += `<option value="${esc(name)}" ${name === sel ? 'selected' : ''}>${esc(name)}</option>`;
  }
  html += '<option value="__add__">＋ Add new group…</option>';
  return html;
}

function openGroupsManager(onChange) {
  const render = () => {
    const list = $('#groupMgrList');
    if (!list) return;
    list.innerHTML = app.groups.length
      ? app.groups.map((g, i) => `
          <div class="group-mgr-row">
            <span class="group-swatch" style="background:${g.color}"></span>
            <input class="group-mgr-name" value="${esc(g.name)}" data-i="${i}" maxlength="20">
            <input type="color" class="group-mgr-color" value="${g.color}" data-i="${i}" title="Pick a colour">
            <button class="btn danger sm" data-del="${esc(g.name)}">Delete</button>
          </div>`).join('')
      : '<p class="sub">No groups yet — add one below.</p>';
    list.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const name = btn.dataset.del;
        if (!confirm(window.t(`Delete group ${name}? Students keep their label but lose the colour.`))) return;
        try {
          await api(`/api/groups/${encodeURIComponent(name)}`, { method: 'DELETE' });
          await loadGroups(); if (typeof onChange === 'function') onChange(); render();
        } catch (err) { toast(err.message, true); }
      });
    });
    list.querySelectorAll('.group-mgr-name').forEach((input) => {
      input.addEventListener('change', async () => {
        const i = Number(input.dataset.i); const old = app.groups[i] && app.groups[i].name;
        const rename = input.value.trim().toUpperCase().replace(/\s+/g, '');
        if (!rename || rename === old) { render(); return; }
        try {
          await api(`/api/groups/${encodeURIComponent(old)}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rename })
          });
          await loadGroups(); if (typeof onChange === 'function') onChange(); render();
          toast('Group renamed');
        } catch (err) { toast(err.message, true); render(); }
      });
    });
    list.querySelectorAll('.group-mgr-color').forEach((input) => {
      input.addEventListener('change', async () => {
        const i = Number(input.dataset.i); const name = app.groups[i] && app.groups[i].name;
        try {
          await api(`/api/groups/${encodeURIComponent(name)}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ color: input.value })
          });
          await loadGroups(); if (typeof onChange === 'function') onChange();
        } catch (err) { toast(err.message, true); }
      });
    });
  };

  openModal(`
    <h2>Manage groups</h2>
    <p class="sub">Add, rename and colour-code groups. Colours appear on the calendar, loop and attendance.</p>
    <div id="groupMgrList" style="display:flex;flex-direction:column;gap:8px;margin-top:10px"></div>
    <div class="group-mgr-add" style="display:flex;gap:8px;align-items:center;margin-top:14px">
      <input id="newGroupName" maxlength="20" placeholder="New group (e.g. GP5)" style="flex:1">
      <input type="color" id="newGroupColor" value="${GROUP_COLOR_SWATCHES[app.groups.length % GROUP_COLOR_SWATCHES.length]}" title="Pick a colour">
      <button class="btn primary" id="newGroupAdd">Add</button>
    </div>
    <div class="actions"><button class="btn" data-close>Done</button></div>
  `);
  render();
  $('#newGroupAdd').addEventListener('click', async () => {
    const name = ($('#newGroupName').value || '').trim().toUpperCase().replace(/\s+/g, '');
    const color = $('#newGroupColor').value;
    if (!name) { toast('Enter a group name', true); return; }
    try {
      await api('/api/groups', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, color })
      });
      await loadGroups(); if (typeof onChange === 'function') onChange(); render();
      $('#newGroupName').value = '';
      toast(`Group ${name} added`);
    } catch (err) { toast(err.message, true); }
  });
}

function openBadgeManager(onChange) {
  const glyphs = ['★', '●', '▲', '■', '◆', '▼', '○', '◇', '◐', '◑', '✿', '❖'];
  let pendingIcon = { type: 'glyph', value: '★' };

  const setPending = (icon) => {
    pendingIcon = icon;
    const prev = document.querySelector('#badgeIconPreview');
    if (prev) prev.innerHTML = icon.type === 'image'
      ? `<img src="${esc(icon.value)}" alt="">`
      : esc(icon.value);
  };

  const readIconFile = (file) => new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No file'));
    if (file.size > 120 * 1024) return reject(new Error('Icon is too large (max 120 KB)'));
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.readAsDataURL(file);
  });

  const renderList = () => {
    const list = document.querySelector('#badgeList');
    if (!list) return;
    list.innerHTML = app.badges.length
      ? app.badges.map((b) => `
          <div class="badge-admin-row">
            <span class="badge-pick-chip" style="background:${esc(b.color)};color:${readableTextColor(b.color)}"><span class="ic">${badgeIconHtml(b)}</span><span data-bi18n-name="${esc(b.name)}">${esc(window.localizeName(b.name))}</span></span>
            <input type="color" class="badge-color-edit" value="${esc(b.color)}" data-id="${esc(b.id)}" title="Change colour">
            <button class="btn danger sm" data-del="${esc(b.id)}">Delete</button>
          </div>`).join('')
      : '<p class="sub">No custom badges yet — create one on the left.</p>';
    list.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm(window.t('Delete this badge? It is removed from every student.'))) return;
        try {
          await api(`/api/badges/${encodeURIComponent(btn.dataset.del)}`, { method: 'DELETE' });
          await loadBadges();
          if (typeof onChange === 'function') onChange();
          renderList();
          toast('Badge deleted');
        } catch (err) { toast(err.message, true); }
      });
    });
    list.querySelectorAll('.badge-color-edit').forEach((input) => {
      input.addEventListener('change', async () => {
        try {
          await api(`/api/badges/${encodeURIComponent(input.dataset.id)}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ color: input.value })
          });
          await loadBadges();
          if (typeof onChange === 'function') onChange();
          renderList();
        } catch (err) { toast(err.message, true); }
      });
    });
  };

  const renderTemplates = () => {
    const grid = document.querySelector('#tplGrid');
    if (!grid) return;
    grid.innerHTML = app.badgeTemplates.length
      ? app.badgeTemplates.map((t) => `
          <div class="tpl-opt">
            <button type="button" class="tpl-pick" data-id="${esc(t.id)}" title="${esc(t.name)}"><img src="${esc(t.dataUrl)}" alt=""></button>
            <button type="button" class="tpl-del" data-tpl="${esc(t.id)}" title="Remove template">×</button>
          </div>`).join('')
      : '<p class="sub">No templates yet.</p>';
    grid.querySelectorAll('.tpl-pick').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = app.badgeTemplates.find((x) => x.id === btn.dataset.id);
        if (t) setPending({ type: 'image', value: t.dataUrl });
      });
    });
    grid.querySelectorAll('[data-tpl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/badge-templates/${encodeURIComponent(btn.dataset.tpl)}`, { method: 'DELETE' });
          await loadBadges();
          renderTemplates();
        } catch (err) { toast(err.message, true); }
      });
    });
  };

  const renderAwardBadges = () => {
    const box = document.querySelector('#awardBadges');
    const sel = document.querySelector('#awardUid');
    if (!box || !sel) return;
    const student = (app.students || []).find((s) => String(s.uid) === String(sel.value));
    const owned = new Set((student && student.badges) || []);
    box.innerHTML = app.badges.length
      ? app.badges.map((b) => `
          <label class="check">
            <input type="checkbox" value="${esc(b.id)}" ${owned.has(b.id) ? 'checked' : ''} ${sel.value ? '' : 'disabled'}>
            <span class="badge-pick-chip" style="background:${esc(b.color)};color:${readableTextColor(b.color)}"><span class="ic">${badgeIconHtml(b)}</span><span data-bi18n-name="${esc(b.name)}">${esc(window.localizeName(b.name))}</span></span>
          </label>`).join('')
      : '<p class="sub">Create a badge first.</p>';
  };

  const renderAward = () => {
    const sel = document.querySelector('#awardUid');
    if (!sel) return;
    const previous = sel.value;
    sel.innerHTML = '<option value="">Select a member…</option>' + (app.students || [])
      .map((s) => {
        const cls = [s.className, s.classNo].filter(Boolean).join(' ');
        return `<option value="${esc(s.uid)}">${esc(cls ? cls + ' ' : '')}${esc(s.name)}</option>`;
      }).join('');
    if (previous) sel.value = previous;
    renderAwardBadges();
  };

  const ensureAward = async () => {
    if (!app.students || !app.students.length) {
      try {
        const data = await api('/api/students');
        app.students = data.students || [];
      } catch (err) { /* view-only fallback */ }
    }
    renderAward();
  };

  openModal(`
    <h2>Manage badges</h2>
    <p class="sub">Create custom medals for the society. Pick an icon, upload one, or reuse an uploaded template.</p>
    <div class="badge-admin-grid">
      <div class="badge-admin-col">
        <h3>New badge</h3>
        <label class="field">Name
          <input id="badgeName" maxlength="80" placeholder="e.g. Tank Guardian | 魚缸守護者">
          <span class="field-hint">Type “English | 中文” to show a different name in each language.</span>
        </label>
        <div class="field">Icon
          <div class="icon-picker" id="badgeIconPicker">
            ${glyphs.map((g) => `<button type="button" class="icon-opt" data-glyph="${esc(g)}">${esc(g)}</button>`).join('')}
          </div>
          <div class="badge-icon-row">
            <label class="btn sm upload-btn">Upload image<input type="file" id="badgeIconFile" accept="image/*"></label>
            <input type="color" id="badgeColor" value="#c9952f" title="Badge colour">
            <span class="badge-icon-preview" id="badgeIconPreview">★</span>
          </div>
        </div>
        <button class="btn primary" id="badgeCreate">Create badge</button>
      </div>
      <div class="badge-admin-col">
        <h3>Icon templates</h3>
        <p class="sub">Upload an icon once, then pick it for any badge.</p>
        <div class="tpl-grid" id="tplGrid"></div>
        <label class="btn sm upload-btn">Upload template<input type="file" id="tplUpload" accept="image/*"></label>
      </div>
    </div>
    <h3 style="margin-top:16px">Existing badges</h3>
    <div class="badge-list" id="badgeList"></div>
    <h3 style="margin-top:16px">Award a badge</h3>
    <p class="sub">Chairpersons and teachers can hand a custom medal to any member.</p>
    <div class="award-controls">
      <label class="field">Member<select id="awardUid"></select></label>
    </div>
    <div class="award-badges" id="awardBadges"></div>
    <button class="btn primary sm" id="awardSave" style="margin-top:10px">Save awards</button>
    <div class="actions"><button class="btn" data-close>Done</button></div>
  `);

  renderList();
  renderTemplates();
  ensureAward();

  document.querySelectorAll('.icon-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.icon-opt').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      setPending({ type: 'glyph', value: btn.dataset.glyph });
    });
  });
  const firstOpt = document.querySelector('.icon-opt');
  if (firstOpt) firstOpt.classList.add('active');

  const iconFile = document.querySelector('#badgeIconFile');
  if (iconFile) iconFile.addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try { setPending({ type: 'image', value: await readIconFile(file) }); }
    catch (err) { toast(err.message, true); }
  });

  const tplUpload = document.querySelector('#tplUpload');
  if (tplUpload) tplUpload.addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      const dataUrl = await readIconFile(file);
      const data = await api('/api/badge-templates', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: file.name.replace(/\.[^.]+$/, ''), dataUrl })
      });
      await loadBadges();
      renderTemplates();
      setPending({ type: 'image', value: data.template.dataUrl });
      toast('Template uploaded');
    } catch (err) { toast(err.message, true); }
  });

  const createBtn = document.querySelector('#badgeCreate');
  if (createBtn) createBtn.addEventListener('click', async () => {
    const name = (document.querySelector('#badgeName').value || '').trim();
    const color = document.querySelector('#badgeColor').value;
    if (!name) { toast('Enter a badge name', true); return; }
    try {
      await api('/api/badges', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, color, icon: pendingIcon.value, iconType: pendingIcon.type })
      });
      await loadBadges();
      if (typeof onChange === 'function') onChange();
      document.querySelector('#badgeName').value = '';
      renderList();
      toast(`Badge “${window.localizeName(name)}” created`);
    } catch (err) { toast(err.message, true); }
  });

  const awardSel = document.querySelector('#awardUid');
  if (awardSel) awardSel.addEventListener('change', renderAwardBadges);
  const awardSave = document.querySelector('#awardSave');
  if (awardSave) awardSave.addEventListener('click', async () => {
    if (!awardSel || !awardSel.value) { toast('Pick a member first', true); return; }
    const badges = Array.from(document.querySelectorAll('#awardBadges input:checked')).map((cb) => cb.value);
    try {
      const data = await api('/api/badges/award', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: awardSel.value, badges })
      });
      const local = (app.students || []).find((s) => String(s.uid) === String(awardSel.value));
      if (local && data.student) local.badges = data.student.badges;
      if (typeof onChange === 'function') onChange();
      toast('Badges updated');
    } catch (err) { toast(err.message, true); }
  });
}

function openStudentModal(student) {
  const editing = Boolean(student);
  app.draftAvatar = editing ? student.avatar : null;

  openModal(`
    <h2>${editing ? 'Edit student' : 'Add student'}</h2>
    <p class="sub">Card identity · local store</p>
    <form class="stack" id="studentForm">
      <label class="field">Card
        <div class="scan-row">
          <input id="sUid" inputmode="numeric" required readonly
                 value="${editing ? esc(student.uid) : ''}"
                 placeholder="${editing ? '' : 'Scan the card on the reader'}">
          ${editing ? '' : '<button type="button" class="btn" id="sScanBtn">Scan card</button>'}
        </div>
        <span class="scan-hint" id="sScanHint">${editing
          ? 'This card is fixed. Swipe a new card on the reader to reassign it.'
          : 'Swipe the student’s card on the reader — the panel fills this automatically.'}</span>
      </label>
      <label class="field">Name
        <input id="sName" required maxlength="60"
               value="${editing ? esc(student.name) : ''}" placeholder="Full name">
      </label>
      <div class="form-grid">
        <label class="field">Class <span class="field-hint">optional</span>
          <input id="sClass" maxlength="12"
                 value="${editing ? esc(student.className || '') : ''}" placeholder="5A">
        </label>
        <label class="field">Class no. <span class="field-hint">optional</span>
          <input id="sClassNo" maxlength="8"
                 value="${editing ? esc(student.classNo || '') : ''}" placeholder="12">
        </label>
      </div>
      <label class="field">Group
        <span class="field-hint">Colour-coded groups make duty and attendance easy to scan.</span>
        <div class="group-field-row">
          <select id="sGroup">${groupOptionsHtml(editing ? student.group : '')}</select>
          <button type="button" class="btn sm" id="sManageGroups">Manage</button>
        </div>
      </label>
      ${app.badges.length ? `
      <div class="field">Medals
        <span class="field-hint">Custom badges awarded to this student.</span>
        <div class="badge-pick-list">
          ${app.badges.map((b) => `<label class="badge-pick"><input type="checkbox" class="sBadge" value="${esc(b.id)}" ${editing && Array.isArray(student.badges) && student.badges.includes(b.id) ? 'checked' : ''}><span class="badge-pick-chip" style="background:${esc(b.color)};color:${readableTextColor(b.color)}"><span class="ic">${badgeIconHtml(b)}</span><span data-bi18n-name="${esc(b.name)}">${esc(window.localizeName(b.name))}</span></span></label>`).join('')}
        </div>
      </div>` : ''}
      <div class="avatar-edit-row">
        <div class="avatar-preview ${editing && student.avatarLocked ? 'locked' : ''}" id="sPreview">${app.draftAvatar
          ? `<img src="${esc(assetUrl(app.draftAvatar))}" alt="">` : '<span>No image</span>'}</div>
        <div class="avatar-edit-side">
          ${editing && student.avatarLocked ? '<span class="tag locked">Avatar locked</span>' : ''}
          <label class="field" style="margin:0">Photo
            <input type="file" id="sAvatar" accept="image/*" ${editing && student.avatarLocked ? 'disabled' : ''}>
          </label>
          ${canEditStudents() ? `<label class="check"><input type="checkbox" id="sAvatarLocked" ${editing && student.avatarLocked ? 'checked' : ''}> Lock avatar — the student cannot replace this photo</label>` : ''}
        </div>
      </div>
      <div class="actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Save student</button>
      </div>
    </form>
  `);

  $('#sAvatar').addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      toast('Image is too large (max 6 MB)', true);
      return;
    }
    try {
      app.draftAvatar = await shrinkImage(file);
      $('#sPreview').innerHTML = `<img src="${esc(assetUrl(app.draftAvatar))}" alt="">`;
    } catch {
      toast('Could not read image', true);
    }
  });

  const groupSelect = $('#sGroup');
  if (groupSelect) {
    groupSelect.addEventListener('change', async () => {
      if (groupSelect.value !== '__add__') return;
      const previous = editing && student ? student.group : '';
      const name = (prompt(window.t('New group name (e.g. GP5):')) || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!name) { groupSelect.value = previous; return; }
      try {
        await api('/api/groups', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name })
        });
        await loadGroups();
        groupSelect.innerHTML = groupOptionsHtml(name);
        toast(`Group ${name} added`);
      } catch (err) {
        toast(err.message, true);
        groupSelect.value = previous;
      }
    });
  }
  const manageGroups = $('#sManageGroups');
  if (manageGroups) manageGroups.addEventListener('click', () => {
    openGroupsManager(() => {
      const sel = $('#sGroup');
      if (!sel) return;
      const cur = sel.value;
      sel.innerHTML = groupOptionsHtml(cur && cur !== '__add__' ? cur : '');
    });
  });
  const lockBox = $('#sAvatarLocked');
  if (lockBox) lockBox.addEventListener('change', () => {
    const file = $('#sAvatar');
    const preview = $('#sPreview');
    if (file) file.disabled = lockBox.checked;
    if (preview) preview.classList.toggle('locked', lockBox.checked);
  });

  const scanBtn = $('#sScanBtn');
  if (scanBtn) scanBtn.addEventListener('click', scanStudentCard);

  $('#studentForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = {
      uid: Number($('#sUid').value),
      name: $('#sName').value.trim(),
      className: $('#sClass').value.trim(),
      classNo: $('#sClassNo').value.trim(),
      group: $('#sGroup').value === '__add__' ? '' : $('#sGroup').value.trim(),
      badges: [...document.querySelectorAll('.sBadge:checked')].map((c) => c.value),
      avatar: app.draftAvatar,
      avatarLocked: canEditStudents() ? !!$('#sAvatarLocked').checked : (editing ? !!student.avatarLocked : false)
    };
    try {
      if (editing) {
        await api(`/api/students/${student.uid}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        toast('Student updated');
      } else {
        await api('/api/students', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        toast('Student added');
      }
      closeModal();
      loadStudents();
    } catch (err) {
      toast(err.message, true);
    }
  });
}

function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('decode failed'));
      image.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(size / image.width, size / image.height);
        const w = image.width * scale;
        const h = image.height * scale;
        ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* Simulate a card swipe on the reader — device returns a UID to the panel. */
async function scanStudentCard() {
  const input = $('#sUid');
  const hint = $('#sScanHint');
  const btn = $('#sScanBtn');
  if (!input || !btn) return;
  btn.disabled = true;
  btn.textContent = 'Waiting…';
  input.value = '';
  input.classList.add('scanning');
  if (hint) hint.textContent = 'Hold the card near the reader…';
  try {
    const data = await api('/api/students/scan-card', { method: 'POST' });
    input.value = data.uid;
    if (hint) hint.textContent = `Card detected from the reader · ${data.uid}`;
    btn.textContent = 'Rescan';
  } catch (err) {
    if (hint) hint.textContent = 'No card detected — try again.';
    toast(err.message, true);
  } finally {
    input.classList.remove('scanning');
    btn.disabled = false;
  }
}

/* ---- CSV import / export ---- */

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

/* Read an uploaded file into an array-of-arrays. CSV uses the local parser;
   .xlsx/.xls use SheetJS (loaded from CDN in index.html). */
function fileToRows(file) {
  return new Promise((resolve, reject) => {
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.csv') || file.type === 'text/csv') {
      file.text().then((text) => resolve(parseCsv(text))).catch(reject);
      return;
    }
    if (typeof XLSX === 'undefined') {
      reject(new Error('Excel parser failed to load — try a CSV file instead'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      try {
        const wb = XLSX.read(reader.result, { type: 'array' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
        resolve(rows.filter((cells) => cells.some((c) => String(c).trim() !== '')));
      } catch {
        reject(new Error('Could not parse spreadsheet'));
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

function mapColumns(rows, aliases) {
  if (!rows.length) return { header: null, data: rows };
  const first = rows[0].map((cell) => String(cell).trim().toLowerCase());
  const hasHeader = first.some((cell) => aliases[cell]);
  const header = hasHeader ? first.map((cell) => aliases[cell] || null) : null;
  return { header, data: hasHeader ? rows.slice(1) : rows };
}

function titleCase(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').split(' ').map((word) =>
    word ? word[0].toUpperCase() + word.slice(1) : '').join(' ');
}

/* ---- Students ---- */

const STUDENT_ALIASES = {
  uid: 'uid', card: 'uid', carduid: 'uid', 'card uid': 'uid', 'card no': 'uid',
  name: 'name', student: 'name', 'student name': 'name',
  class: 'className', classname: 'className',
  classno: 'classNo', 'class no': 'classNo', 'class number': 'classNo', 'class no.': 'classNo', no: 'classNo',
  group: 'group', role: 'group', team: 'group'
};

function rowsToStudents(rows) {
  const { header, data } = mapColumns(rows, STUDENT_ALIASES);
  return data.map((cells) => {
    const obj = {};
    if (!header) {
      obj.uid = cells[0]; obj.name = cells[1]; obj.className = cells[2]; obj.classNo = cells[3]; obj.group = cells[4];
    } else {
      header.forEach((key, i) => { if (key) obj[key] = cells[i]; });
    }
    return obj;
  });
}

/* "Pearl Scribe" — clean imported rows into suggested content the user reviews. */
function scribeStudents(rawRows) {
  const known = new Set(app.students.map((s) => String(s.uid)));
  return rawRows.map((raw) => {
    const uid = Number(String(raw.uid || '').trim().replace(/\D/g, ''));
    const name = titleCase(raw.name);
    const className = String(raw.className || '').trim().toUpperCase().replace(/\s+/g, '');
    let classNo = String(raw.classNo || '').trim();
    if (/^\d+$/.test(classNo)) classNo = String(Number(classNo)).padStart(2, '0');
    const group = String(raw.group || '').trim().toUpperCase().replace(/\s+/g, '');
    const valid = Number.isInteger(uid) && uid > 0 && name.length > 0;
    const exists = known.has(String(uid));
    return {
      uid: valid ? uid : uid || '',
      name,
      className,
      classNo,
      group,
      status: !valid ? 'skip' : (exists ? 'update' : 'new')
    };
  }).filter((row) => row.name || row.uid);
}

function recomputeStudentStatus(row) {
  const uid = Number(String(row.uid).trim());
  const valid = Number.isInteger(uid) && uid > 0 && String(row.name).trim().length > 0;
  if (!valid) return 'skip';
  return app.students.some((s) => String(s.uid) === String(uid)) ? 'update' : 'new';
}

function openImportModal() {
  openModal(`
    <h2>Import students</h2>
    <p class="sub">CSV or Excel · reviewed before saving</p>
    <div class="import-hint">
      Columns: <code>uid,name,className,classNo,group</code> (header optional).
      Upload a <code>.csv</code>, <code>.xlsx</code> or <code>.xls</code> file, or paste rows.
      Pearl Scribe cleans the data and asks you to confirm.
    </div>
    <form class="stack" id="importForm" style="margin-top:14px">
      <label class="field">Spreadsheet file
        <input type="file" id="importFile" accept=".csv,.xlsx,.xls,text/csv">
      </label>
      <label class="field">…or paste rows
        <textarea id="importText" placeholder="10011,Chan Siu Ming,5A,22,GP4"></textarea>
      </label>
      <div class="actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Review</button>
      </div>
    </form>
  `);

  $('#importForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      let rows;
      const file = $('#importFile').files && $('#importFile').files[0];
      rows = file ? await fileToRows(file) : parseCsv($('#importText').value);
      const suggested = scribeStudents(rowsToStudents(rows));
      if (!suggested.length) { toast('No rows found to import', true); return; }
      showStudentPreview(suggested);
    } catch (err) {
      toast(err.message, true);
    }
  });
}

function showStudentPreview(suggested) {
  let rows = suggested.map((r) => ({ ...r }));
  const STATUS_LABEL = { new: 'New', update: 'Update', skip: 'Skip' };

  const render = () => {
    const valid = rows.filter((r) => r.status !== 'skip');
    const count = $('#previewCount');
    if (count) count.textContent = `${valid.length} ready · ${rows.length - valid.length} skipped`;
    const body = $('#previewBody');
    if (!body) return;
    body.innerHTML = rows.map((row, i) => `
      <tr>
        <td><span class="preview-status ${row.status}">${STATUS_LABEL[row.status]}</span></td>
        <td><input data-i="${i}" data-k="uid" value="${esc(row.uid)}" inputmode="numeric" style="width:72px"></td>
        <td><input data-i="${i}" data-k="name" value="${esc(row.name)}"></td>
        <td><input data-i="${i}" data-k="className" value="${esc(row.className)}" style="width:60px"></td>
        <td><input data-i="${i}" data-k="classNo" value="${esc(row.classNo)}" style="width:52px"></td>
        <td><input data-i="${i}" data-k="group" value="${esc(row.group)}" style="width:62px"></td>
        <td><button class="preview-del" data-del="${i}" title="Remove">×</button></td>
      </tr>`).join('');
    body.querySelectorAll('input').forEach((input) => {
      input.addEventListener('input', () => {
        const i = Number(input.dataset.i);
        rows[i][input.dataset.k] = input.value;
        rows[i].status = recomputeStudentStatus(rows[i]);
        const cell = input.closest('tr').querySelector('.preview-status');
        if (cell) { cell.className = `preview-status ${rows[i].status}`; cell.textContent = STATUS_LABEL[rows[i].status]; }
        const v = rows.filter((r) => r.status !== 'skip').length;
        if (count) count.textContent = `${v} ready · ${rows.length - v} skipped`;
      });
    });
    body.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', () => { rows.splice(Number(btn.dataset.del), 1); render(); });
    });
  };

  openModal(`
    <h2>Review import</h2>
    <p class="sub">Pearl Scribe · ${rows.length} row(s)</p>
    <div class="scribe-note"><div><b>Pearl Scribe</b> cleaned the file and guessed which rows are new or updates.</div></div>
    <p class="sub" style="margin:10px 0 0;color:var(--muted);text-transform:none;letter-spacing:0;font-size:12px">Edit anything below, then confirm.</p>
    <div class="preview-wrap" style="margin-top:12px">
      <table class="preview-table">
        <thead><tr><th></th><th>Card UID</th><th>Name</th><th>Class</th><th>No.</th><th>Group</th><th></th></tr></thead>
        <tbody id="previewBody"></tbody>
      </table>
    </div>
    <div class="preview-foot">
      <span id="previewCount"></span>
      <div class="actions" style="margin-top:0">
        <button class="btn" id="previewBack">Back</button>
        <button class="btn primary" id="previewConfirm">Confirm import</button>
      </div>
    </div>
  `);

  render();
  $('#previewBack').addEventListener('click', () => openImportModal());
  $('#previewConfirm').addEventListener('click', async () => {
    const valid = rows.filter((r) => r.status !== 'skip');
    if (!valid.length) { toast('No valid rows to save', true); return; }
    const payload = valid.map((r) => ({
      uid: Number(r.uid), name: r.name, className: r.className, classNo: r.classNo, group: r.group
    }));
    try {
      const result = await api('/api/students/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ students: payload })
      });
      toast(`${result.added} added · ${result.updated} updated`);
      closeModal();
      loadStudents();
    } catch (err) {
      toast(err.message, true);
    }
  });
}

function exportStudents() {
  const header = 'uid,name,className,classNo,group';
  const lines = app.students.map((student) => [
    student.uid,
    `"${String(student.name).replace(/"/g, '""')}"`,
    student.className || '',
    student.classNo || '',
    student.group || ''
  ].join(','));
  const blob = new Blob([`\ufeff${header}\n${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `pearl-tank-students-${todayStr()}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

/* ---- Activities import (teacher only) ---- */

const ACTIVITY_ALIASES = {
  date: 'date', day: 'date', when: 'date',
  title: 'title', name: 'title', activity: 'title', event: 'title', what: 'title',
  kind: 'kind', type: 'kind', category: 'kind'
};

const KIND_OPTIONS = [
  { v: 'event', label: 'Event' },
  { v: 'meeting', label: 'Meeting' },
  { v: 'maintenance', label: 'Maintenance' },
  { v: 'other', label: 'Other' }
];

function rowsToActivities(rows) {
  const { header, data } = mapColumns(rows, ACTIVITY_ALIASES);
  return data.map((cells) => {
    const obj = {};
    if (!header) { obj.date = cells[0]; obj.title = cells[1]; obj.kind = cells[2]; }
    else header.forEach((key, i) => { if (key) obj[key] = cells[i]; });
    return obj;
  });
}

function parseDateLoose(value) {
  if (value === null || value === undefined || value === '') return '';
  const num = Number(value);
  if (!Number.isNaN(num) && num > 20000 && num < 80000 && typeof XLSX !== 'undefined' && XLSX.SSF) {
    const d = XLSX.SSF.parse_date_code(num);
    if (d) return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
  }
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) {
    let a = Number(m[1]), b = Number(m[2]), y = Number(m[3]);
    if (y < 100) y += 2000;
    let month = a, day = b;
    if (a > 12) { month = b; day = a; }
    return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? '' : toDateStr(parsed);
}

function openActivitiesImport() {
  openModal(`
    <h2>Edit year plan</h2>
    <p class="sub">CSV or Excel · replaces this year's activities</p>
    <div class="import-hint">
      Columns: <code>date,title,kind</code> (header optional). Kind: event, meeting, maintenance or other.
      Upload or paste, then review before saving.
    </div>
    <form class="stack" id="actForm" style="margin-top:14px">
      <label class="field">Spreadsheet file
        <input type="file" id="actFile" accept=".csv,.xlsx,.xls,text/csv">
      </label>
      <label class="field">…or paste rows
        <textarea id="actText" placeholder="2026-09-04,First tank check,maintenance"></textarea>
      </label>
      <div class="actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Review</button>
      </div>
    </form>
  `);

  $('#actForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const file = $('#actFile').files && $('#actFile').files[0];
      const rows = file ? await fileToRows(file) : parseCsv($('#actText').value);
      const suggested = scribeActivities(rowsToActivities(rows));
      if (!suggested.length) { toast('No valid activities found', true); return; }
      showActivitiesPreview(suggested);
    } catch (err) { toast(err.message, true); }
  });
}

function scribeActivities(rawRows) {
  const kindMap = {
    event: 'event', excursion: 'event', visit: 'event', activity: 'event',
    meeting: 'meeting',
    maintenance: 'maintenance', clean: 'maintenance', cleaning: 'maintenance',
    other: 'other'
  };
  return rawRows.map((raw) => {
    const date = parseDateLoose(raw.date);
    const title = String(raw.title || '').trim().slice(0, 80);
    let kind = String(raw.kind || '').trim().toLowerCase();
    kind = kindMap[kind] || 'event';
    return { date, title, kind, status: (date && title) ? 'ok' : 'skip' };
  }).filter((r) => r.date || r.title);
}

function showActivitiesPreview(suggested) {
  let rows = suggested.map((r) => ({ ...r }));

  const render = () => {
    const ready = rows.filter((r) => r.status !== 'skip');
    const count = $('#actPreviewCount');
    if (count) count.textContent = `${ready.length} ready · ${rows.length - ready.length} skipped`;
    const body = $('#actPreviewBody');
    if (!body) return;
    body.innerHTML = rows.map((row, i) => `
      <tr>
        <td><span class="preview-status ${row.status === 'skip' ? 'skip' : 'new'}">${row.status === 'skip' ? 'Skip' : 'OK'}</span></td>
        <td><input data-i="${i}" data-k="date" value="${esc(row.date)}" style="width:120px"></td>
        <td><input data-i="${i}" data-k="title" value="${esc(row.title)}"></td>
        <td><select data-i="${i}" data-k="kind">${KIND_OPTIONS.map((o) =>
          `<option value="${o.v}" ${row.kind === o.v ? 'selected' : ''}>${o.label}</option>`).join('')}</select></td>
        <td><button class="preview-del" data-del="${i}" title="Remove">×</button></td>
      </tr>`).join('');
    body.querySelectorAll('input,select').forEach((input) => {
      input.addEventListener('input', () => {
        const i = Number(input.dataset.i);
        rows[i][input.dataset.k] = input.value;
        rows[i].status = (rows[i].date && rows[i].title) ? 'ok' : 'skip';
        const cell = input.closest('tr').querySelector('.preview-status');
        if (cell) {
          cell.className = `preview-status ${rows[i].status === 'skip' ? 'skip' : 'new'}`;
          cell.textContent = rows[i].status === 'skip' ? 'Skip' : 'OK';
        }
        const ready = rows.filter((r) => r.status !== 'skip').length;
        if (count) count.textContent = `${ready} ready · ${rows.length - ready} skipped`;
      });
    });
    body.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', () => { rows.splice(Number(btn.dataset.del), 1); render(); });
    });
  };

  openModal(`
    <h2>Review year plan</h2>
    <p class="sub">Pearl Scribe · ${rows.length} row(s)</p>
    <div class="scribe-note"><div><b>Pearl Scribe</b> parsed the dates and normalised the activity kinds.</div></div>
    <p class="sub" style="margin:10px 0 0;color:var(--muted);text-transform:none;letter-spacing:0;font-size:12px">Review the list — saving replaces this year's activities.</p>
    <div class="preview-wrap" style="margin-top:12px">
      <table class="preview-table">
        <thead><tr><th></th><th>Date</th><th>Title</th><th>Kind</th><th></th></tr></thead>
        <tbody id="actPreviewBody"></tbody>
      </table>
    </div>
    <div class="preview-foot">
      <span id="actPreviewCount"></span>
      <div class="actions" style="margin-top:0">
        <button class="btn" id="actBack">Back</button>
        <button class="btn primary" id="actConfirm">Save year plan</button>
      </div>
    </div>
  `);

  render();
  $('#actBack').addEventListener('click', () => openActivitiesImport());
  $('#actConfirm').addEventListener('click', async () => {
    const ready = rows.filter((r) => r.status !== 'skip');
    if (!ready.length) { toast('Nothing to save', true); return; }
    const year = String((ready[0].date || '').slice(0, 4) || new Date().getFullYear());
    try {
      const result = await api('/api/activities/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activities: ready, year })
      });
      toast(`Saved ${result.count} activities for ${year}`);
      closeModal();
      loadActivities();
    } catch (err) { toast(err.message, true); }
  });
}

/* ------------------------------------------------------------------ */
/* Attendance                                                          */
/* ------------------------------------------------------------------ */

function renderAttendance() {
  if (!canViewLeaderboard()) { view.innerHTML = accessDeniedHtml('Leaderboard'); return; }
  view.innerHTML = `
    ${pageHead('05', 'Leaderboard', 'One board, one number: every point you earn. Turn up for duty, check in daily and win points in the mini games.',
      canManageBadges() ? '<button class="btn sm" id="manageBadgesBtn">Manage badges</button>' : '')}

    <div class="lb-top">
      <section class="glass lb-me">
        <span class="lb-label">My points</span>
        <div class="lb-me-row">
          <div class="lb-score"><b id="lbMyScore">—</b><span>points</span></div>
          <div class="lb-me-meta">
            <span class="chip" id="lbMyRank">—</span>
            <span class="level-badge" id="lbMyLevel"><span class="lvl-num">1</span> Seaman</span>
            <span class="tag neutral hidden" id="lbMyTitle"></span>
            <button class="chip lb-coins" id="lbShopBtn" type="button">🪙 0</button>
            <button class="chip lb-badge-btn hidden" id="lbMyBadgeBtn" type="button">🏅 Design badge</button>
          </div>
        </div>
        <p class="sub" id="lbMyNote">Link your student card to start earning points.</p>
      </section>

      <section class="glass lb-checkin">
        <div class="lb-checkin-head">
          <div>
            <span class="lb-label">Daily check-in</span>
            <p class="sub" id="lbCheckinSub">Sign in once a day for points. Seven days in a row adds a bonus.</p>
          </div>
          <div class="lb-streak"><b id="lbStreakNum">0</b><span>day streak</span></div>
        </div>
        <button class="btn primary" id="lbCheckinBtn">Check in</button>
      </section>
    </div>

    <section class="glass lb-games">
      <div class="card-head"><h2>Mini games</h2><span class="chip" id="lbGameChip">Daily</span></div>
      <div class="lb-game-grid">
        <button class="lb-game" id="gameFishing">
          <span class="lb-game-ic">🎣</span>
          <span class="lb-game-body">
            <b>Fishing</b>
            <small>Twenty seconds, three fish. Up to 15 points a run.</small>
            <em id="fishingMeta">—</em>
          </span>
        </button>
        <button class="lb-game" id="gameQuiz">
          <span class="lb-game-ic">🧠</span>
          <span class="lb-game-body">
            <b>Daily quiz</b>
            <small>Five questions on pearls and tank care. 2 points each.</small>
            <em id="quizMeta">—</em>
          </span>
        </button>
      </div>
    </section>

    <section class="glass lb-tasks">
      <div class="card-head"><h2>Tasks</h2><span class="chip" id="lbTaskChip">Daily &amp; weekly</span></div>
      <div class="lb-task-cols">
        <div class="lb-task-col">
          <h3>Daily</h3>
          <div id="dailyTasks"></div>
        </div>
        <div class="lb-task-col">
          <h3>Weekly</h3>
          <div id="weeklyTasks"></div>
        </div>
      </div>
    </section>

    <section class="glass lb-ach">
      <div class="card-head"><h2>Achievements</h2><span class="chip" id="lbAchChip">0/0</span></div>
      <div class="ach-grid" id="achGrid"></div>
    </section>

    <section class="glass attendance-card">
      <div class="card-head"><h2>Leaderboard</h2><span class="chip" id="lbCount">—</span></div>
      <p class="sub">How points are earned: 20 for each duty you attend, 5 for a daily check-in, up to 15 in Fishing and 10 in the quiz, plus daily and weekly task rewards and any bonus award.</p>
      <div id="attendanceBody"></div>
      <p class="empty hidden" id="attendanceEmpty">No members on the board yet</p>
    </section>

    ${canManageBadges() ? `
    <section class="glass awards-card">
      <div class="card-head">
        <h2>Recent bonus points</h2>
        <span class="chip" id="awardCount">—</span>
      </div>
      <p class="sub">Only the chairperson and teachers see this list. Every award shows who gave it and can be undone.</p>
      <div id="awardList"></div>
    </section>` : ''}
  `;

  const manageBadgesBtn = $('#manageBadgesBtn');
  if (manageBadgesBtn) manageBadgesBtn.addEventListener('click', () => {
    openBadgeManager(async () => { await loadBadges(); await loadAttendance(); });
  });
  const checkinBtn = $('#lbCheckinBtn');
  if (checkinBtn) checkinBtn.addEventListener('click', doCheckin);
  const fishingBtn = $('#gameFishing');
  if (fishingBtn) fishingBtn.addEventListener('click', openFishingGame);
  const quizBtn = $('#gameQuiz');
  if (quizBtn) quizBtn.addEventListener('click', openQuizGame);
  const shopBtn = $('#lbShopBtn');
  if (shopBtn) shopBtn.addEventListener('click', openShop);
  const badgeBtn = $('#lbMyBadgeBtn');
  if (badgeBtn) badgeBtn.addEventListener('click', openBadgeDesigner);

  loadAttendance();
  loadRewards();
  if (canManageBadges()) loadAwards();
}

async function loadAttendance() {
  try {
    const data = await api('/api/leaderboard');
    app.attendance = data.rows || [];
    app.myUid = data.myUid || null;
    renderAttendanceRows();
    renderRewardPanels();
  } catch (err) {
    toast(err.message, true);
  }
}

async function loadRewards() {
  try {
    app.rewards = await api('/api/rewards/status');
  } catch {
    app.rewards = null;
  }
  renderRewardPanels();
}

function myBoardRow() {
  if (!app.myUid) return null;
  return (app.attendance || []).find((row) => String(row.uid) === String(app.myUid)) || null;
}

function renderRewardPanels() {
  if (!$('#lbMyScore')) return;
  const rewards = app.rewards;
  const mine = myBoardRow();
  const linked = Boolean(rewards && rewards.linked);

  $('#lbMyScore').textContent = linked && mine ? mine.totalScore : '—';
  const rankTag = $('#lbMyRank');
  if (rankTag) {
    rankTag.textContent = !linked ? '—' : (mine && !mine.provisional ? `Rank #${mine.rank}` : 'Watching');
  }
  const levelTag = $('#lbMyLevel');
  if (levelTag) {
    const level = mine ? mine.level : 1;
    const name = mine ? mine.levelName : 'Seaman';
    levelTag.innerHTML = `<span class="lvl-num">${level}</span> ${esc(name)}`;
  }
  const note = $('#lbMyNote');
  if (note) {
    if (!linked) {
      note.textContent = 'Link your student card in “Class & student card” to check in and play.';
    } else if (mine && mine.provisional) {
      note.textContent = 'Earn 20 points to enter the ranking — check in or play a mini game today.';
    } else if (mine && mine.levelNext) {
      note.textContent = `${Math.max(0, mine.levelNext - mine.totalScore)} points to the next level.`;
    } else {
      note.textContent = 'Every point on this board came from duty, check-ins, games or a bonus award.';
    }
  }

  const checkin = (rewards && rewards.checkin) || { done: false, streak: 0, todayPoints: 0, base: 5 };
  const streakNum = $('#lbStreakNum');
  if (streakNum) streakNum.textContent = linked ? checkin.streak : 0;
  const checkinBtn = $('#lbCheckinBtn');
  if (checkinBtn) {
    if (!linked) {
      checkinBtn.disabled = true;
      checkinBtn.textContent = 'Link your card first';
    } else if (checkin.done) {
      checkinBtn.disabled = true;
      checkinBtn.textContent = `Checked in · +${checkin.todayPoints}`;
    } else {
      checkinBtn.disabled = false;
      checkinBtn.textContent = `Check in · +${checkin.base}`;
    }
  }

  const fishing = (rewards && rewards.fishing) || { runsToday: 0, maxRuns: 3, bestToday: 0, maxScore: 15 };
  const left = Math.max(0, Number(fishing.maxRuns) - Number(fishing.runsToday));
  const fishingMeta = $('#fishingMeta');
  if (fishingMeta) {
    fishingMeta.textContent = !linked
      ? 'Link your card first'
      : left
        ? `${left} of ${fishing.maxRuns} runs left today${fishing.bestToday ? ` · best ${fishing.bestToday} pts` : ''}`
        : 'No runs left today';
  }
  const fishingBtn = $('#gameFishing');
  if (fishingBtn) fishingBtn.disabled = !linked || !left;

  const quiz = (rewards && rewards.quiz) || { done: false, score: 0, questions: 5 };
  const quizMeta = $('#quizMeta');
  if (quizMeta) {
    quizMeta.textContent = !linked
      ? 'Link your card first'
      : quiz.done
        ? `Today done · +${quiz.score} pts`
        : 'Not played yet today';
  }
  const quizBtn = $('#gameQuiz');
  if (quizBtn) quizBtn.disabled = !linked || quiz.done;

  const coins = rewards && rewards.coins ? rewards.coins : 0;
  const shopBtn = $('#lbShopBtn');
  if (shopBtn) shopBtn.textContent = `🪙 ${coins}`;
  const titleTag = $('#lbMyTitle');
  if (titleTag) {
    const titleName = rewards && rewards.equipment && rewards.equipment.title;
    titleTag.textContent = titleName || '';
    titleTag.classList.toggle('hidden', !titleName);
  }
  renderAchievements(rewards && rewards.achievements ? rewards.achievements : []);
  loadMyBadge();

  const tasks = (rewards && rewards.tasks) || { daily: [], weekly: [] };
  renderTaskList($('#dailyTasks'), tasks.daily, linked);
  renderTaskList($('#weeklyTasks'), tasks.weekly, linked);
  const taskChip = $('#lbTaskChip');
  if (taskChip) {
    const all = [...(tasks.daily || []), ...(tasks.weekly || [])];
    const done = all.filter((task) => task.done).length;
    taskChip.textContent = all.length ? `${done}/${all.length} done` : 'Daily & weekly';
  }
}

function renderTaskList(host, tasks, linked) {
  if (!host) return;
  if (!linked) {
    host.innerHTML = '<p class="empty">Link your student card to see tasks.</p>';
    return;
  }
  if (!tasks || !tasks.length) {
    host.innerHTML = '<p class="empty">No tasks right now.</p>';
    return;
  }
  host.innerHTML = tasks.map((task) => {
    const pct = Math.min(100, Math.round((task.progress / Math.max(1, task.target)) * 100));
    const unit = task.metric === 'seconds' ? 's' : '';
    const reward = `+${task.points} pts${task.coins ? ` · 🪙 ${task.coins}` : ''}`;
    return `
      <div class="task-row${task.done ? ' done' : ''}">
        <div class="task-top">
          <b>${esc(task.label)}</b>
          <span class="task-reward">${task.done ? `✓ ${reward}` : reward}</span>
        </div>
        <div class="task-bar"><i style="width:${task.done ? 100 : pct}%"></i></div>
        <span class="task-progress">${task.done ? 'Completed' : `${task.progress}${unit}/${task.target}${unit}`}</span>
      </div>`;
  }).join('');
}

function renderAchievements(list) {
  const grid = $('#achGrid');
  if (!grid) return;
  const unlocked = list.filter((item) => item.unlocked).length;
  if ($('#lbAchChip')) $('#lbAchChip').textContent = list.length ? `${unlocked}/${list.length}` : '—';
  if (!list.length) {
    grid.innerHTML = '<p class="empty">Link your student card to collect achievements.</p>';
    return;
  }
  grid.innerHTML = list.map((item) => `
    <div class="ach${item.unlocked ? ' on' : ''}">
      <span class="ach-ic">${item.icon}</span>
      <b>${esc(item.name)}</b>
      <span class="ach-desc">${esc(item.desc)}</span>
      <span class="ach-coins">🪙 ${item.coins}</span>
    </div>`).join('');
}

async function loadMyBadge() {
  try {
    app.myBadge = await api('/api/me/badge');
  } catch (err) {
    app.myBadge = null;
  }
  const button = $('#lbMyBadgeBtn');
  if (!button) return;
  const data = app.myBadge || {};
  button.classList.toggle('hidden', !data.canDesign);
  button.textContent = data.badge ? `🏅 ${data.badge.name}` : `🏅 ${window.t('Design badge')}`;
}

function openBadgeDesigner() {
  const data = app.myBadge || {};
  if (!data.canDesign) {
    toast('Buy the custom badge in the coin shop first', true);
    return;
  }
  const current = data.badge || {};
  const glyphs = data.glyphs && data.glyphs.length ? data.glyphs : ['★', '✦', '✿', '❖', '◆', '●'];
  const colors = data.colors && data.colors.length ? data.colors : ['#2f7d73'];
  let icon = current.icon || glyphs[0];
  let color = current.color || colors[0];

  openModal(`
    <h2>${window.t('My badge')}</h2>
    <p class="sub">${window.t('Design the badge shown next to your name on the board.')}</p>
    <div class="badge-design">
      <span class="badge-preview" id="badgePreview"></span>
      <label class="field"><span>${window.t('Name')}</span>
        <input id="badgeName" maxlength="16" value="${esc(current.name || '')}" placeholder="e.g. Pearl Scout">
      </label>
      <div class="field"><span>${window.t('Icon')}</span>
        <div class="glyph-row" id="glyphRow">
          ${glyphs.map((glyph) => `<button class="glyph-btn${glyph === icon ? ' on' : ''}" type="button" data-glyph="${esc(glyph)}">${esc(glyph)}</button>`).join('')}
        </div>
      </div>
      <div class="field"><span>${window.t('Colour')}</span>
        <div class="color-row" id="colorRow">
          ${colors.map((swatch) => `<button class="color-dot${swatch === color ? ' on' : ''}" type="button" data-color="${esc(swatch)}" style="background:${esc(swatch)}"></button>`).join('')}
        </div>
      </div>
    </div>
    <div class="actions">
      ${data.badge ? `<button class="btn danger" id="badgeDelete">${window.t('Remove')}</button>` : ''}
      <button class="btn" data-close>${window.t('Cancel')}</button>
      <button class="btn primary" id="badgeSave">${window.t('Save badge')}</button>
    </div>
  `);

  const paint = () => {
    const preview = $('#badgePreview');
    if (!preview) return;
    const label = $('#badgeName') ? $('#badgeName').value.trim() : '';
    preview.style.background = color;
    preview.style.color = readableTextColor(color);
    preview.innerHTML = `<span>${esc(icon)}</span><b>${esc(label || window.t('Your badge'))}</b>`;
  };

  paint();
  $('#badgeName').addEventListener('input', paint);
  $('#glyphRow').querySelectorAll('[data-glyph]').forEach((button) => {
    button.addEventListener('click', () => {
      icon = button.dataset.glyph;
      $('#glyphRow').querySelectorAll('.glyph-btn').forEach((el) => el.classList.toggle('on', el === button));
      paint();
    });
  });
  $('#colorRow').querySelectorAll('[data-color]').forEach((button) => {
    button.addEventListener('click', () => {
      color = button.dataset.color;
      $('#colorRow').querySelectorAll('.color-dot').forEach((el) => el.classList.toggle('on', el === button));
      paint();
    });
  });

  $('#badgeSave').addEventListener('click', async () => {
    const name = $('#badgeName').value.trim();
    if (!name) { toast('Give your badge a name', true); return; }
    try {
      await api('/api/me/badge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, icon, iconType: 'glyph', color })
      });
      toast('Badge saved');
      closeModal();
      await loadRewards();
      await loadAttendance();
    } catch (err) { toast(err.message, true); }
  });

  if ($('#badgeDelete')) {
    $('#badgeDelete').addEventListener('click', async () => {
      try {
        await api('/api/me/badge', { method: 'DELETE' });
        toast('Badge removed');
        closeModal();
        await loadRewards();
        await loadAttendance();
      } catch (err) { toast(err.message, true); }
    });
  }
}

async function openShop() {
  if (!app.rewards || !app.rewards.linked) {
    toast('Link your student card first', true);
    return;
  }
  let data;
  try {
    data = await api('/api/shop');
  } catch (err) {
    toast(err.message, true);
    return;
  }
  renderShopModal(data);
}

function renderShopModal(data) {
  const items = data.items || [];
  const equip = data.equipment || {};
  const coins = Number(data.coins) || 0;
  openModal(`
    <h2>Coin shop</h2>
    <p class="sub">Spend the coins you earn from tasks and achievements. Balance: <b>🪙 ${coins}</b></p>
    <div class="shop-grid" id="shopGrid">
      ${items.map((item) => {
        const owned = Boolean(item.owned);
        const equipped = (item.kind === 'frame' && equip.frame === item.id)
          || (item.kind === 'title' && equip.titleId === item.id);
        const affordable = coins >= item.price;
        let action;
        if (item.kind === 'consumable') {
          const left = Math.max(0, Number(item.limitPerDay || 0) - Number(item.boughtToday || 0));
          action = `<button class="btn sm primary" data-buy="${esc(item.id)}" ${(!affordable || !left) ? 'disabled' : ''}>Buy · 🪙 ${item.price}</button>
                    <span class="shop-meta">${left} left today</span>`;
        } else if (item.kind === 'unlock') {
          action = owned
            ? `<button class="btn sm primary" data-badge-design type="button">${window.t('Design badge')}</button>`
            : `<button class="btn sm primary" data-buy="${esc(item.id)}" ${affordable ? '' : 'disabled'}>Buy · 🪙 ${item.price}</button>`;
        } else if (equipped) {
          action = `<button class="btn sm" disabled>Equipped</button>`;
        } else if (owned) {
          action = `<button class="btn sm primary" data-equip="${esc(item.id)}" data-kind="${esc(item.kind)}">Equip</button>`;
        } else {
          action = `<button class="btn sm primary" data-buy="${esc(item.id)}" ${affordable ? '' : 'disabled'}>Buy · 🪙 ${item.price}</button>`;
        }
        return `
          <div class="shop-item${owned || item.kind === 'consumable' ? '' : ' locked'}">
            <div class="shop-info">
              <b>${esc(item.name)}</b>
              <span class="shop-desc">${esc(item.desc || '')}</span>
              ${action}
            </div>
          </div>`;
      }).join('')}
    </div>
    <div class="actions"><button class="btn" data-close>Close</button></div>
  `);

  const grid = $('#shopGrid');
  grid.querySelectorAll('[data-buy]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        await api('/api/shop/buy', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itemId: button.dataset.buy })
        });
        toast('Purchased');
        renderShopModal(await api('/api/shop'));
        await loadRewards();
        await loadAttendance();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });

  grid.querySelectorAll('[data-badge-design]').forEach((button) => {
    button.addEventListener('click', () => {
      closeModal();
      openBadgeDesigner();
    });
  });

  grid.querySelectorAll('[data-equip]').forEach((button) => {
    button.addEventListener('click', async () => {
      const body = button.dataset.kind === 'frame'
        ? { frame: button.dataset.equip }
        : { title: button.dataset.equip };
      try {
        await api('/api/shop/equip', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        toast('Equipped');
        renderShopModal(await api('/api/shop'));
        await loadRewards();
        await loadAttendance();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });
}

async function doCheckin() {
  try {
    const data = await api('/api/rewards/checkin', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    toast(`Checked in · +${data.points} points`);
    await loadRewards();
    await loadAttendance();
  } catch (err) {
    toast(err.message, true);
  }
}

async function loadAwards() {
  try {
    const data = await api('/api/points/awards?limit=40');
    app.awards = data.awards || [];
    app.awardCategories = data.categories || [];
    app.maxAwardPoints = data.maxPoints || 50;
  } catch {
    app.awards = [];
  }
  renderAwardList();
}

function renderAttendanceRows() {
  const body = $('#attendanceBody');
  if (!body) return;

  const rows = [...app.attendance];
  if ($('#lbCount')) $('#lbCount').textContent = `${rows.filter((r) => !r.provisional).length} ranked`;

  body.innerHTML = rows.map((row) => {
    const rank = row.provisional ? null : row.rank;
    const rankClass = rank === 1 ? 'gold' : rank === 2 ? 'silver' : rank === 3 ? 'bronze' : '';
    const xpPct = row.levelNext ? Math.min(100, Math.round((row.levelInto / Math.max(1, row.levelSpan)) * 100)) : 100;
    const cls = [row.className, row.classNo].filter(Boolean).join(' ');
    const isMe = String(row.uid) === String(app.myUid);
    const computedBadges = (row.badges || []).map((b) =>
      `<span class="badge-chip ${b.id === 'flawless' ? 'gold' : ''}" title="${esc(b.label)}"><span class="ic">${esc(b.icon)}</span>${esc(b.label)}</span>`
    );
    const customBadges = (row.customBadges || []).map((b) =>
      `<span class="badge-chip custom" style="background:${esc(b.color)};color:${readableTextColor(b.color)}" title="${esc(window.localizeName(b.name))}" data-bi18n-title="${esc(b.name)}"><span class="ic">${badgeIconHtml(b)}</span><span data-bi18n-name="${esc(b.name)}">${esc(window.localizeName(b.name))}</span></span>`
    );
    const badges = computedBadges.concat(customBadges).join('');
    return `
      <div class="att-row${row.provisional ? ' watching' : ''}${isMe ? ' is-me' : ''}">
        <div style="display:flex;align-items:center;gap:11px">
          ${rank === null
            ? '<span class="rank-badge watch" title="Not ranked yet">·</span>'
            : `<span class="rank-badge ${rankClass}">${rank}</span>`}
          ${avatarHtml(row)}
        </div>
        <div class="att-main">
          <div class="att-top">
            <span class="att-name">${cls ? `<span class="att-cls">${esc(cls)}</span> ` : ''}${esc(row.name)}${isMe ? ' <span class="tag neutral">You</span>' : ''}</span>
            ${row.title ? `<span class="tag neutral">${esc(row.title)}</span>` : ''}
            <span class="level-badge"><span class="lvl-num">${row.level}</span> ${esc(row.levelName)}</span>
            ${row.provisional ? '<span class="tag neutral">Watching</span>' : ''}
          </div>
          <div class="xp-cell">
            <div class="xp-meta"><span>${row.totalScore} points</span><span>${row.levelNext ? `Next level: ${row.levelNext - row.totalScore}` : 'Max level'}</span></div>
            <div class="xp-track"><i style="width:${xpPct}%"></i></div>
          </div>
          ${badges ? `<div class="badge-row">${badges}</div>` : ''}
        </div>
        <div class="att-right">
          <div class="lb-pts"><b>${row.totalScore}</b><span>pts</span></div>
          ${canManageBadges()
            ? `<button class="btn sm award-btn" data-award="${esc(row.uid)}" data-award-name="${esc(row.name)}">+ Points</button>`
            : ''}
        </div>
      </div>`;
  }).join('');

  body.querySelectorAll('[data-award]').forEach((button) => {
    button.addEventListener('click', () => {
      const row = app.attendance.find((r) => String(r.uid) === button.dataset.award);
      if (row) openAwardModal(row);
    });
  });

  if ($('#attendanceEmpty')) $('#attendanceEmpty').classList.toggle('hidden', rows.length > 0);
}

/* ---- mini game: fishing ---- */
function openFishingGame() {
  const rewards = app.rewards;
  if (!rewards || !rewards.linked) { toast('Link your student card first', true); return; }
  const fishing = rewards.fishing || { runsToday: 0, maxRuns: 3, bestToday: 0, maxScore: 15 };
  const left = Math.max(0, Number(fishing.maxRuns) - Number(fishing.runsToday));
  if (!left) { toast('No fishing runs left today', true); return; }

  openModal(`
    <h2>Fishing</h2>
    <p class="sub">Move your pointer across the pond and click when a fish swims under the hook. Three points a catch, 20 seconds a run.</p>
    <div class="fish-pond" id="fishPond">
      <div class="fish-hud"><span id="fishTime">20.0s</span><span id="fishScore">0 pts</span></div>
      <div class="fish-layer" id="fishLayer"></div>
      <div class="fish-hook" id="fishHook">🪝</div>
      <div class="fish-cover" id="fishCover">
        <button class="btn primary" id="fishGo" type="button">Start fishing</button>
      </div>
    </div>
    <p class="sub" id="fishStatus">${left} run${left === 1 ? '' : 's'} left today.</p>
    <div class="actions"><button class="btn" data-close>Close</button></div>
  `);

  const pond = $('#fishPond');
  const layer = $('#fishLayer');
  const hook = $('#fishHook');
  const timeEl = $('#fishTime');
  const scoreEl = $('#fishScore');
  const cover = $('#fishCover');
  const statusEl = $('#fishStatus');
  const fishes = [];
  let score = 0;
  let running = false;
  let raf = 0;
  let deadline = 0;
  let lastFrame = 0;

  const pondWidth = () => pond.clientWidth || 520;
  const pondHeight = () => pond.clientHeight || 260;

  const addFish = (atX) => {
    const el = document.createElement('span');
    el.className = 'fish';
    el.textContent = Math.random() < 0.5 ? '🐟' : '🐠';
    const x = atX != null ? atX : 20 + Math.random() * Math.max(40, pondWidth() - 80);
    const y = 64 + Math.random() * Math.max(60, pondHeight() - 150);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    layer.appendChild(el);
    fishes.push({
      el,
      x,
      y,
      vx: (Math.random() < 0.5 ? -1 : 1) * (45 + Math.random() * 55)
    });
  };

  const setHook = (clientX) => {
    const rect = pond.getBoundingClientRect();
    const x = Math.min(Math.max(clientX - rect.left, 18), rect.width - 18);
    hook.style.left = `${x}px`;
    hook.dataset.x = String(x);
  };

  const catchFish = (fish) => {
    score = Math.min(Number(fishing.maxScore) || 15, score + 3);
    scoreEl.textContent = `${score} pts`;
    fish.el.classList.add('caught');
    const index = fishes.indexOf(fish);
    if (index >= 0) fishes.splice(index, 1);
    setTimeout(() => {
      fish.el.remove();
      if (running) addFish();
    }, 240);
  };

  const dropHook = () => {
    hook.classList.remove('drop');
    void hook.offsetWidth;
    hook.classList.add('drop');
    const hx = Number(hook.dataset.x || pondWidth() / 2);
    let caught = null;
    let best = 48;
    for (const fish of fishes) {
      const distance = Math.abs(fish.x + 14 - hx);
      if (distance < best) { best = distance; caught = fish; }
    }
    if (caught) catchFish(caught);
  };

  /* pointerdown 同 click 都可能觸發，用時間戳去重避免一次點擊放兩次鉤。 */
  let lastDrop = 0;
  const tryDrop = () => {
    const now = Date.now();
    if (now - lastDrop < 140) return;
    lastDrop = now;
    dropHook();
  };

  const finish = async () => {
    running = false;
    cancelAnimationFrame(raf);
    timeEl.textContent = '0.0s';
    for (const fish of fishes.splice(0)) {
      fish.el.classList.add('caught');
      setTimeout(() => fish.el.remove(), 260);
    }
    cover.innerHTML = `<div class="fish-result"><b>+${score} points</b><span>${score >= (fishing.clearScore || 6) ? 'Level cleared!' : 'Keep practising.'}</span></div>`;
    cover.classList.remove('hidden');
    try {
      const data = await api('/api/games/fishing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ score, durationMs: 20000 })
      });
      statusEl.textContent = data.runsLeft > 0
        ? `${data.runsLeft} run${data.runsLeft === 1 ? '' : 's'} left today.`
        : 'No runs left today — come back tomorrow.';
      if (data.completed && data.completed.length) {
        toast(`Task complete · ${data.completed.map((task) => task.label).join(', ')}`);
      }
      if (data.achievements && data.achievements.length) {
        toast(`Achievement unlocked · ${data.achievements.map((item) => item.name).join(', ')}`);
      }
      await loadRewards();
      await loadAttendance();
    } catch (err) {
      statusEl.textContent = err.message;
      toast(err.message, true);
    }
  };

  const frame = (ts) => {
    if (!running) return;
    if (!document.body.contains(pond)) { running = false; return; }
    const dt = Math.min(0.05, (ts - lastFrame) / 1000 || 0.016);
    lastFrame = ts;
    const width = pondWidth();
    for (const fish of fishes) {
      fish.x += fish.vx * dt;
      if (fish.x < 8) { fish.x = 8; fish.vx = Math.abs(fish.vx); fish.el.style.transform = 'scaleX(1)'; }
      if (fish.x > width - 44) { fish.x = width - 44; fish.vx = -Math.abs(fish.vx); fish.el.style.transform = 'scaleX(-1)'; }
      fish.el.style.left = `${fish.x}px`;
    }
    const remaining = Math.max(0, (deadline - Date.now()) / 1000);
    timeEl.textContent = `${remaining.toFixed(1)}s`;
    if (remaining <= 0) { finish(); return; }
    raf = requestAnimationFrame(frame);
  };

  pond.addEventListener('pointermove', (event) => setHook(event.clientX));
  pond.addEventListener('pointerdown', (event) => {
    setHook(event.clientX);
    if (running) tryDrop();
  });
  pond.addEventListener('click', (event) => {
    if (!running) return;
    setHook(event.clientX);
    tryDrop();
  });

  $('#fishGo').addEventListener('click', () => {
    if (running) return;
    score = 0;
    scoreEl.textContent = '0 pts';
    cover.classList.add('hidden');
    for (const fish of fishes.splice(0)) fish.el.remove();
    /* 第一條魚放正中間，開局即刻有魚可以釣。 */
    addFish(pondWidth() / 2);
    for (let i = 0; i < 2; i += 1) addFish();
    hook.dataset.x = String(pondWidth() / 2);
    hook.style.left = `${pondWidth() / 2}px`;
    deadline = Date.now() + 20000;
    lastFrame = performance.now();
    running = true;
    raf = requestAnimationFrame(frame);
  });

  const spaceDrop = (event) => {
    if (!document.body.contains(pond)) {
      document.removeEventListener('keydown', spaceDrop);
      return;
    }
    if (event.code !== 'Space' || !running) return;
    event.preventDefault();
    tryDrop();
  };
  document.addEventListener('keydown', spaceDrop);
}

/* ---- mini game: daily quiz ---- */
async function openQuizGame() {
  if (!app.rewards || !app.rewards.linked) { toast('Link your student card first', true); return; }
  let data;
  try {
    data = await api('/api/games/quiz');
  } catch (err) {
    toast(err.message, true);
    return;
  }
  if (data.done) {
    openModal(`
      <h2>Daily quiz</h2>
      <p class="sub">You already finished today’s quiz — ${data.correct}/${data.total} correct, +${data.score} points.</p>
      <div class="actions"><button class="btn primary" data-close>Close</button></div>
    `);
    return;
  }

  const questions = data.questions || [];
  const picks = new Array(questions.length).fill(null);
  const startedAt = Date.now();
  openModal(`
    <h2>Daily quiz</h2>
    <p class="sub">Five questions, 2 points each. One attempt per day — check your answers before you submit.</p>
    <div class="quiz-list">
      ${questions.map((question, qi) => `
        <div class="quiz-q">
          <p class="quiz-title"><span>${qi + 1}</span>${esc(question.q)}</p>
          <div class="quiz-options">
            ${question.options.map((option, oi) =>
              `<button type="button" class="quiz-opt" data-q="${qi}" data-o="${oi}">${esc(option)}</button>`).join('')}
          </div>
        </div>`).join('')}
    </div>
    <div class="actions">
      <button class="btn" data-close>Cancel</button>
      <button class="btn primary" id="quizSubmit" disabled>Submit answers</button>
    </div>
  `);

  const submit = $('#quizSubmit');
  document.querySelectorAll('.quiz-opt').forEach((button) => {
    button.addEventListener('click', () => {
      const qi = Number(button.dataset.q);
      picks[qi] = Number(button.dataset.o);
      document.querySelectorAll(`.quiz-opt[data-q="${qi}"]`).forEach((other) => {
        other.classList.toggle('picked', other === button);
      });
      submit.disabled = picks.some((pick) => pick === null);
    });
  });

  submit.addEventListener('click', async () => {
    submit.disabled = true;
    try {
      const result = await api('/api/games/quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers: picks, durationMs: Date.now() - startedAt })
      });
      toast(`Quiz done · ${result.correct}/${result.total} correct, +${result.score} points`);
      if (result.completed && result.completed.length) {
        toast(`Task complete · ${result.completed.map((task) => task.label).join(', ')}`);
      }
      if (result.achievements && result.achievements.length) {
        toast(`Achievement unlocked · ${result.achievements.map((item) => item.name).join(', ')}`);
      }
      closeModal();
      await loadRewards();
      await loadAttendance();
    } catch (err) {
      toast(err.message, true);
      submit.disabled = false;
    }
  });
}

function openAwardModal(row) {
  const categories = app.awardCategories.length ? app.awardCategories : [{ id: 'other', label: 'Other', points: 5 }];
  const maxPoints = app.maxAwardPoints || 50;
  openModal(`
    <h2>Give bonus points</h2>
    <p class="sub">${esc(row.name)}${row.className || row.classNo ? ` · ${esc([row.className, row.classNo].filter(Boolean).join(' '))}` : ''}</p>
    <form class="stack" id="awardForm">
      <label class="field">Category
        <select id="awardCategory">
          ${categories.map((c) => `<option value="${esc(c.id)}" data-points="${c.points}">${esc(c.label)} · ${c.points} pts</option>`).join('')}
        </select>
      </label>
      <div class="form-grid">
        <label class="field">Points
          <input type="number" id="awardPoints" min="1" max="${maxPoints}" step="1" value="${categories[0].points}">
        </label>
        <label class="field">Meeting date
          <input type="date" id="awardDate" value="${todayStr()}">
        </label>
      </div>
      <label class="field">Note
        <input id="awardReason" maxlength="120" placeholder="e.g. Answered the coral question in the October meeting">
      </label>
      <div class="actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Add points</button>
      </div>
    </form>
  `);

  const category = $('#awardCategory');
  const points = $('#awardPoints');
  category.addEventListener('change', () => {
    const option = category.selectedOptions[0];
    if (option && option.dataset.points) points.value = option.dataset.points;
  });

  $('#awardForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api('/api/points/awards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: row.uid,
          category: category.value,
          points: Number(points.value),
          reason: $('#awardReason').value.trim(),
          date: $('#awardDate').value
        })
      });
      closeModal();
      toast('Bonus points added');
      await loadAttendance();
      await loadAwards();
    } catch (err) {
      toast(err.message, true);
    }
  });
}

function renderAwardList() {
  const list = $('#awardList');
  if (!list) return;
  if ($('#awardCount')) $('#awardCount').textContent = `${app.awards.length}`;
  if (!app.awards.length) {
    list.innerHTML = '<p class="empty">No bonus points awarded yet.</p>';
    return;
  }
  list.innerHTML = app.awards.map((award) => {
    const cls = [award.className, award.classNo].filter(Boolean).join(' ');
    const when = award.at ? new Date(award.at).toLocaleString() : award.date;
    return `
      <div class="award-row">
        <span class="award-pts">+${Number(award.points) || 0}</span>
        <div class="award-main">
          <div class="award-top">
            <b>${cls ? `<span class="att-cls">${esc(cls)}</span> ` : ''}${esc(award.studentName || award.uid)}</b>
            <span class="tag neutral">${esc(award.reason)}</span>
          </div>          <span class="att-sub">${esc(when)} · by ${esc(award.byName || award.byEmail || '—')}</span>
        </div>
        ${award.canUndo
          ? `<button class="btn danger sm" data-undo-award="${esc(award.id)}">Undo</button>`
          : ''}
      </div>`;
  }).join('');

  list.querySelectorAll('[data-undo-award]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!confirm(window.t('Undo this award?'))) return;
      try {
        await api(`/api/points/awards/${button.dataset.undoAward}`, { method: 'DELETE' });
        toast('Award removed');
        await loadAttendance();
        await loadAwards();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });
}

/* ------------------------------------------------------------------ */
/* Group-meeting roll call                                             */
/* ------------------------------------------------------------------ */

function renderRollCall() {
  if (!canViewAttendance()) { view.innerHTML = accessDeniedHtml('Roll call'); return; }
  const groups = (app.groups || []).map((g) => g.name);
  view.innerHTML = `
    ${pageHead('05b', 'Roll call', 'Take attendance at a group meeting. Everyone starts present, so you only tap the exceptions.', `
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn sm" id="rcExportCsv">Export CSV</button>
        <button class="btn sm" id="rcExportXlsx">Export XLSX</button>
      </div>`)}
    <section class="glass rollcall-card">
      <div class="rollcall-controls">
        <label class="field">Meeting date<input type="date" id="rcDate" value="${todayStr()}"></label>
        <label class="field">Group<select id="rcGroup">
          <option value="">All members</option>
          ${groups.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}
        </select></label>
      </div>
      <div id="rcRoster" class="rc-roster"><p class="sub">Loading…</p></div>
      <div class="rc-footer">
        <span id="rcCounts" class="rc-counts"></span>
        <button class="btn primary" id="rcSave">Save roll call</button>
      </div>
    </section>
    <section class="glass rollcall-history">
      <div class="card-head"><h2>Recent sessions</h2><span class="chip" id="rcHistoryCount">—</span></div>
      <div id="rcHistory"></div>
    </section>`;

  $('#rcDate').addEventListener('change', () => loadRollCallRoster());
  $('#rcGroup').addEventListener('change', () => loadRollCallRoster());
  $('#rcSave').addEventListener('click', saveRollCall);
  const csvBtn = $('#rcExportCsv');
  if (csvBtn) csvBtn.addEventListener('click', () => exportRollCall('csv'));
  const xlsxBtn = $('#rcExportXlsx');
  if (xlsxBtn) xlsxBtn.addEventListener('click', () => exportRollCall('xlsx'));
  loadRollCallRoster();
}

function exportRollCall(format) {
  const rows = Array.from(document.querySelectorAll('.rc-row')).map((row) => {
    const active = row.querySelector('[data-st].active');
    return [
      document.querySelector('#rcDate').value,
      document.querySelector('#rcGroup').value || 'All members',
      row.dataset.cls || '',
      row.dataset.name || '',
      active ? active.dataset.st : 'present'
    ];
  });
  if (!rows.length) { toast('No members to export', true); return; }
  const aoa = [['Date', 'Group', 'Class / No', 'Name', 'Status'], ...rows];
  const date = document.querySelector('#rcDate').value || todayStr();
  const group = document.querySelector('#rcGroup').value;
  const base = `rollcall-${date}${group ? '-' + group.replace(/[^a-z0-9]+/gi, '-') : ''}`;
  if (format === 'xlsx' && typeof XLSX !== 'undefined') {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 12 }, { wch: 16 }, { wch: 13 }, { wch: 26 }, { wch: 10 }];
    XLSX.utils.book_append_sheet(wb, ws, 'rollcall');
    XLSX.writeFile(wb, `${base}.xlsx`);
    toast('Attendance exported (XLSX)');
    return;
  }
  const csv = aoa.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  downloadBlob('\ufeff' + csv, `${base}.csv`, 'text/csv;charset=utf-8');
  toast('Attendance exported (CSV)');
}

function updateRollCallCounts() {
  const rows = Array.from(document.querySelectorAll('.rc-row'));
  const counts = { present: 0, late: 0, absent: 0 };
  rows.forEach((row) => {
    const active = row.querySelector('[data-st].active');
    if (active) counts[active.dataset.st] += 1;
  });
  const el = $('#rcCounts');
  if (el) el.textContent = `${counts.present} present · ${counts.late} late · ${counts.absent} absent`;
}

function renderRollCallHistory() {
  const box = $('#rcHistory');
  if (!box) return;
  const sessions = app.rollcallSessions || [];
  const chip = $('#rcHistoryCount');
  if (chip) chip.textContent = `${sessions.length} saved`;
  box.innerHTML = sessions.length
    ? sessions.map((s) => {
        const c = { present: 0, late: 0, absent: 0 };
        s.entries.forEach((e) => { if (c[e.status] !== undefined) c[e.status] += 1; });
        return `<div class="rc-hist-row">
          <span class="rc-hist-date">${esc(s.date)}</span>
          <span class="rc-hist-group">${esc(s.group || 'All members')}</span>
          <span class="rc-hist-counts">${c.present}P · ${c.late}L · ${c.absent}A</span>
          <span class="rc-hist-by">${esc(s.takenBy || '')}</span>
          <button type="button" class="btn danger sm" data-rc-del="${esc(s.id)}" title="Delete session">×</button>
        </div>`;
      }).join('')
    : '<p class="sub">No roll calls saved yet.</p>';
  box.querySelectorAll('[data-rc-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm(window.t('Delete this roll-call session?'))) return;
      try {
        await api(`/api/rollcalls/${encodeURIComponent(btn.dataset.rcDel)}`, { method: 'DELETE' });
        renderRollCallHistory();
        toast('Session deleted');
      } catch (err) { toast(err.message, true); }
    });
  });
}

async function loadRollCallRoster() {
  const box = $('#rcRoster');
  if (!box) return;
  const date = $('#rcDate').value;
  const group = $('#rcGroup').value;
  try {
    if (!app.students || !app.students.length) {
      const data = await api('/api/students');
      app.students = data.students || [];
    }
    if (!app.groups || !app.groups.length) await loadGroups();
    const data = await api('/api/rollcalls');
    app.rollcallSessions = data.sessions || [];
    const existing = app.rollcallSessions.find((s) => s.date === date && s.group === group);
    const saved = {};
    if (existing) existing.entries.forEach((e) => { saved[String(e.uid)] = e.status; });
    const roster = (app.students || []).filter((s) => !group || s.group === group);
    box.innerHTML = roster.length
      ? roster.map((s) => {
          const st = saved[String(s.uid)] || 'present';
          const cls = [s.className, s.classNo].filter(Boolean).join(' ');
          return `<div class="rc-row" data-uid="${esc(s.uid)}" data-name="${esc(s.name)}" data-cls="${esc(cls)}" data-group="${esc(s.group || '')}">
            <div class="rc-person"><span class="rc-cls">${esc(cls)}</span><b>${esc(s.name)}</b></div>
            <div class="rc-seg">
              ${['present', 'late', 'absent'].map((v) => {
                const label = v[0].toUpperCase() + v.slice(1);
                return `<button type="button" data-st="${v}" class="${st === v ? 'active ' + v : ''}">${label}</button>`;
              }).join('')}
            </div>
          </div>`;
        }).join('')
      : '<p class="sub">No members in this group.</p>';
    box.querySelectorAll('.rc-row').forEach((row) => {
      row.querySelectorAll('[data-st]').forEach((btn) => {
        btn.addEventListener('click', () => {
          row.querySelectorAll('[data-st]').forEach((b) => { b.className = ''; });
          btn.className = 'active ' + btn.dataset.st;
          updateRollCallCounts();
        });
      });
    });
    updateRollCallCounts();
    renderRollCallHistory();
  } catch (err) {
    box.innerHTML = `<p class="sub">${esc(err.message)}</p>`;
  }
}

async function saveRollCall() {
  const date = $('#rcDate').value;
  const group = $('#rcGroup').value;
  const entries = Array.from(document.querySelectorAll('.rc-row')).map((row) => {
    const active = row.querySelector('[data-st].active');
    return { uid: row.dataset.uid, status: active ? active.dataset.st : 'present' };
  });
  if (!entries.length) { toast('No members to record', true); return; }
  try {
    await api('/api/rollcalls', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, group, entries })
    });
    toast('Roll call saved');
    loadRollCallRoster();
  } catch (err) { toast(err.message, true); }
}

/* ------------------------------------------------------------------ */
/* Firmware / OTA                                                      */
/* ------------------------------------------------------------------ */

let otaBusy = false;

function renderFirmware() {
  if (!canManageFirmware()) { view.innerHTML = accessDeniedHtml('Firmware / OTA'); return; }
  view.innerHTML = `
    ${pageHead('06', 'Firmware / OTA', 'Panel firmware history. Over-the-air uploads are not wired to the device yet.')}

    <div class="two-col" style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,.92fr);gap:20px;align-items:start">
      <section class="glass" style="padding:20px">
        <div class="card-head">
          <h2>Current image</h2>
          <span class="pill" id="otaPill">Idle</span>
        </div>

        <div class="fw-box" style="display:flex;align-items:baseline;gap:14px;padding:18px;border:1px solid var(--line);border-radius:16px;background:rgba(255,255,255,.55)">
          <strong id="fwVersion" style="font-family:var(--serif);font-size:42px;font-weight:500;letter-spacing:-.04em">—</strong>
          <span id="fwUpdated" style="font-size:12px;color:var(--muted)">No OTA uploaded yet</span>
        </div>

        <label class="drop" id="dropZone" style="display:flex;flex-direction:column;align-items:center;gap:7px;margin-top:16px;padding:30px 18px;border:1.5px dashed var(--line-strong);border-radius:16px;text-align:center;cursor:pointer;color:var(--muted);font-size:13px">
          <input type="file" id="fwFile" accept=".bin,application/octet-stream" hidden>
          <b style="color:var(--ink);font-size:15px">Drop a .bin firmware build</b>
          <span>or click to choose a file · max 12 MB</span>
        </label>

        <div class="hidden" id="otaProgress" style="margin-top:18px">
          <div class="track"><i id="otaFill"></i></div>
          <p id="otaStatus" style="margin-top:9px;font-size:12.5px;color:var(--muted)"></p>
        </div>

        <p class="hint" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--line);color:var(--muted);font-size:13px">
          Version is read from the filename, e.g. pearl_tank_v1.2.3.bin. The panel validates signatures before applying.
        </p>
      </section>

      <section class="glass" style="padding:20px">
        <div class="card-head"><h2>Upload history</h2></div>
        <table class="student-table">
          <thead><tr><th>File</th><th>Version</th><th>Status</th><th class="right">Size</th></tr></thead>
          <tbody id="otaHistory"></tbody>
        </table>
        <p class="empty hidden" id="otaEmpty">No firmware uploads yet</p>
      </section>
    </div>
  `;

  const input = $('#fwFile');
  input.addEventListener('change', () => {
    if (input.files && input.files[0]) uploadFirmware(input.files[0]);
  });

  const drop = $('#dropZone');
  ['dragenter', 'dragover'].forEach((type) => {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.style.borderColor = 'var(--teal)';
      drop.style.background = 'var(--teal-soft)';
    });
  });
  ['dragleave', 'drop'].forEach((type) => {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.style.borderColor = '';
      drop.style.background = '';
    });
  });
  drop.addEventListener('drop', (event) => {
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) uploadFirmware(file);
  });

  loadOta();
}

async function loadOta() {
  try {
    const data = await api('/api/ota');
    if ($('#fwVersion')) $('#fwVersion').textContent = data.firmware.version;
    if ($('#fwUpdated')) {
      $('#fwUpdated').textContent = data.firmware.updatedAt
        ? `Updated ${new Date(data.firmware.updatedAt).toLocaleString()}`
        : 'Factory image';
    }
    renderOtaHistory(data.jobs);
    if (data.jobs[0]) handleOtaUpdate(data.jobs[0], false);
  } catch (err) {
    toast(err.message, true);
  }
}

function renderOtaHistory(jobs) {
  const body = $('#otaHistory');
  if (!body) return;
  body.innerHTML = jobs.map((job) => `
    <tr>
      <td>${esc(job.filename)}</td>
      <td>${esc(job.version)}</td>
      <td>${job.status === 'done'
        ? '<span class="tag student">done</span>'
        : `<span class="tag ota">${Math.round(job.progress)}%</span>`}</td>
      <td class="right">${(job.size / 1024).toFixed(1)} KB</td>
    </tr>
  `).join('');
  if ($('#otaEmpty')) $('#otaEmpty').classList.toggle('hidden', jobs.length > 0);
}

async function uploadFirmware(file) {
  if (otaBusy) {
    toast('An upload is already in progress', true);
    return;
  }
  if (file.size > 12 * 1024 * 1024) {
    toast('Firmware file is larger than 12 MB', true);
    return;
  }

  otaBusy = true;
  if ($('#otaProgress')) $('#otaProgress').classList.remove('hidden');

  try {
    const job = await api('/api/ota', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Firmware-Name': encodeURIComponent(file.name)
      },
      body: file
    });
    toast(`Uploading ${file.name}`);
    handleOtaUpdate(job.job);
  } catch (err) {
    toast(err.message, true);
    otaBusy = false;
  } finally {
    if ($('#fwFile')) $('#fwFile').value = '';
  }
}

function handleOtaUpdate(job, live = true) {
  if (!job) return;

  const fill = document.querySelector('#otaFill');
  const status = document.querySelector('#otaStatus');
  const pill = document.querySelector('#otaPill');
  if (!fill || !status) return;

  fill.style.width = `${Math.round(job.progress)}%`;
  status.textContent = job.status === 'done'
    ? `Complete — ${job.filename} installed as ${job.version}`
    : `Flashing ${job.filename} · ${Math.round(job.progress)}%`;
  status.style.color = job.status === 'done' ? 'var(--teal-deep)' : '';
  if (pill) pill.textContent = job.status === 'done' ? 'Up to date' : 'Flashing';

  if (job.status === 'done') {
    otaBusy = false;
    if (live) {
      toast(`Firmware updated to ${job.version}`);
      loadOta();
    }
  } else {
    otaBusy = true;
  }
}

/* ------------------------------------------------------------------ */
/* Modal + documents                                                   */
/* ------------------------------------------------------------------ */

const DOCS = {
  credit: {
    title: 'Credit',
    body: `
      <p>This is the operations console for the Pearl Cultivation Society's pearl oyster tank.</p>
      <h3>Built with</h3>
      <ul>
        <li>ESP32-S3 · ESP-IDF · LVGL 8.3 firmware</li>
        <li>Node.js 20 backend with Server-Sent Events</li>
        <li>A02YYUW ultrasonic level sensing · 125 kHz EM4100 cards</li>
        <li>Google Apps Script + Google Sheets production data layer</li>
      </ul>
      <p>Visual direction follows the society logo and the frosted-glass film on the 5/F tank room windows.</p>
    `
  },
  policy: {
    title: 'Policy',
    body: `
      <p>Readings come from the deployed ESP32-S3 panel; pump commands are relayed to that panel.</p>
      <h3>Operating rules</h3>
      <ul>
        <li>Hardware interlocks — ultrasonic high-level cutoff and relay isolation — remain authoritative over any remote command.</li>
        <li>Refill is blocked whenever the water-level reading is invalid.</li>
        <li>Only chairperson and teacher accounts may edit the duty roster.</li>
        <li>Water-quality suggestions are decision support, not a substitute for testing the water.</li>
      </ul>
      <p>Run the console behind HTTPS with a real student register before using it for attendance.</p>
    `
  },
  privacy: {
    title: 'Privacy',
    body: `
      <p>Records live in the server's data store (DATA_DIR/db.json) on the host that runs the console.</p>
      <h3>What is stored</h3>
      <ul>
        <li>Student name, class, class number, card UID, group and optional avatar</li>
        <li>Duty assignments and attendance outcomes</li>
        <li>Weekly water readings and firmware upload history</li>
      </ul>
      <h3>What is not collected</h3>
      <ul>
        <li>No analytics, advertising or third-party trackers</li>
        <li>No cookies, recordings or browser fingerprinting</li>
        <li>No real credentials or contact data</li>
      </ul>
      <p>Uploaded avatars are downscaled in the browser and stored with the rest of the records.</p>
    `
  }
};

function openModal(html) {
  const modal = $('#modal');
  modal.innerHTML = `<div class="modal-card">${html}</div>`;
  modal.classList.remove('hidden');
  if (window.translateDom) window.translateDom(modal);
}

function closeModal() {
  /* 強制更換頭像／首次登入必須改密碼時，未完成不可關閉。 */
  if (app.forceAvatar || app.forcePassword) return;
  const modal = $('#modal');
  modal.classList.add('hidden');
  modal.innerHTML = '';
}

function openDoc(key) {
  const doc = DOCS[key];
  if (!doc) return;
  openModal(`
    <h2>${esc(doc.title)}</h2>
    <p class="sub">Pearl Cultivation Society · live build</p>
    <div class="doc-body">${doc.body}</div>
    <div class="actions"><button class="btn primary" data-close>Close</button></div>
  `);
}

/* ------------------------------------------------------------------ */
/* Navigation + init                                                   */
/* ------------------------------------------------------------------ */

const TAB_RENDERERS = {
  overview: renderOverview,
  quality: renderQuality,
  duty: renderDuty,
  students: renderStudents,
  attendance: renderAttendance,
  rollcall: renderRollCall,
  drive: () => renderDrive(),
  firmware: renderFirmware
};

function tabAllowed(name) {
  if (name === 'firmware') return canManageFirmware();
  if (name === 'students') return canViewStudents();
  if (name === 'attendance') return canViewLeaderboard();
  if (name === 'rollcall') return canViewAttendance();
  return true;
}

function applyTabVisibility() {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('hidden', !tabAllowed(tab.dataset.tab));
  });
  if (app.tab && !tabAllowed(app.tab)) switchTab('overview');
}

function accessDeniedHtml(title) {
  return `
    ${pageHead('—', title, 'You do not have permission to view this page.')}
    <section class="glass"><p class="sub">This area is restricted. Switch to another tab to continue.</p></section>
  `;
}

function switchTab(name) {
  if (!tabAllowed(name)) name = 'overview';
  app.tab = name;
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === name);
  });
  const activeTab = document.querySelector(`.tab[data-tab="${name}"]`);
  if (activeTab && $('#topbarSection')) {
    $('#topbarSection').textContent = activeTab.textContent.trim();
  }
  (TAB_RENDERERS[name] || renderOverview)();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderUserChrome() {
  const btn = $('#userBtn');
  const menu = $('#userMenu');
  if (!app.user) { btn.classList.add('hidden'); menu.classList.add('hidden'); return; }
  btn.classList.remove('hidden');
  const hasAvatar = !!app.user.avatar;
  const bg = hasAvatar ? '#cdc6b7' : roleColor(app.user.role);
  const inner = avatarInner(app.user);
  const av1 = $('#userAvatar');
  if (av1) { av1.style.background = bg; av1.innerHTML = inner; }
  const av2 = $('#userMenuAvatar');
  if (av2) { av2.style.background = bg; av2.innerHTML = inner; }
  if ($('#userMenuName')) $('#userMenuName').textContent = app.user.name;
  if ($('#userMenuRole')) {
    const label = roleLabel(app.user.role);
    $('#userMenuRole').textContent = window.t ? window.t(label) : label;
  }
  const meta = $('#userMenuMeta');
  if (meta) {
    const bits = [app.user.title, [app.user.className, app.user.classNo].filter(Boolean).join(' ')]
      .filter(Boolean);
    meta.textContent = bits.join(' · ');
    meta.classList.toggle('hidden', !bits.length);
  }
  const resetBtn = $('#resetPasswordBtn');
  if (resetBtn) resetBtn.classList.toggle('hidden', !isAdmin(app.role));
  /* 管理員可禁止此帳戶自行改頭像 —— 隱藏入口（伺服器亦會回 403）。 */
  const avatarBtn = $('#changeAvatarBtn');
  if (avatarBtn) avatarBtn.classList.toggle('hidden', app.user.avatarPolicy === 'locked');
  const opsBtn = $('#opsConsoleBtn');
  if (opsBtn) {
    const role = app.user.role;
    opsBtn.classList.toggle('hidden', !(isAdmin(app.role) || role === 'chairperson' || role === 'admin'));
  }
  const lockBtn = $('#lockScreenBtn');
  if (lockBtn) lockBtn.classList.toggle('hidden', !canLock());
  const pinBtn = $('#setPinBtn');
  if (pinBtn) {
    pinBtn.classList.toggle('hidden', !canLock());
    const label = app.user.hasPin ? 'Change lock PIN' : 'Set lock PIN';
    pinBtn.dataset.i18n = label;
    pinBtn.textContent = window.t ? window.t(label) : label;
  }
  applyTabVisibility();
}

function avatarEditorHtml() {
  const forced = !!app.forceAvatar;
  return `
    <h2>${forced ? 'Set your avatar' : 'Change avatar'}</h2>
    <p class="sub">${forced
      ? 'An administrator has asked you to choose a new avatar before continuing.'
      : 'Upload an image or paste a link. Your initials show if an image can’t load.'}</p>
    <div class="avatar-editor">
      <div class="avatar-editor-preview" id="avatarEditorPreview">${avatarHtml(app.user)}</div>
      <div class="avatar-editor-tabs">
        <button type="button" class="btn active" data-avatar-mode="upload">Upload image</button>
        <button type="button" class="btn" data-avatar-mode="link">Paste link</button>
      </div>
      <div class="avatar-editor-panel" id="avatarUploadPanel">
        <input type="file" id="avatarFile" accept="image/*">
        <p class="sub">PNG or JPG, under 6 MB. It is resized in your browser before saving.</p>
      </div>
      <div class="avatar-editor-panel hidden" id="avatarLinkPanel">
        <input type="url" id="avatarLink" placeholder="https://example.com/photo.jpg" value="${esc(app.user.avatar || '')}">
        <p class="sub">A direct link to an image (https). Some sites block hotlinking.</p>
      </div>
      <div class="actions">
        ${forced ? '' : '<button type="button" class="btn" data-close>Cancel</button>'}
        <button type="button" class="btn primary" id="avatarSave">Save avatar</button>
      </div>
    </div>
  `;
}

function renderAvatarEditorPreview(src) {
  const box = $('#avatarEditorPreview');
  if (box) box.innerHTML = avatarHtml({ name: app.user.name, avatar: src || null });
}

function openAvatarEditor(force = false) {
  app.forceAvatar = !!force;
  app.avatarDraft = { mode: 'upload', dataUrl: null, link: app.user.avatar || '' };
  openModal(avatarEditorHtml());
  document.querySelectorAll('[data-avatar-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      app.avatarDraft.mode = button.dataset.avatarMode;
      document.querySelectorAll('[data-avatar-mode]').forEach((b) => b.classList.toggle('active', b === button));
      $('#avatarUploadPanel').classList.toggle('hidden', app.avatarDraft.mode !== 'upload');
      $('#avatarLinkPanel').classList.toggle('hidden', app.avatarDraft.mode !== 'link');
    });
  });
  $('#avatarFile').addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) { toast('Image is too large (max 6 MB)', true); return; }
    try {
      app.avatarDraft.dataUrl = await shrinkImage(file);
      renderAvatarEditorPreview(app.avatarDraft.dataUrl);
    } catch {
      toast('Could not read image', true);
    }
  });
  const linkInput = $('#avatarLink');
  linkInput.addEventListener('input', () => {
    app.avatarDraft.link = linkInput.value.trim();
    renderAvatarEditorPreview(app.avatarDraft.link);
  });
  $('#avatarSave').addEventListener('click', saveAvatar);
}

async function saveAvatar() {
  const saveBtn = $('#avatarSave');
  let avatar = null;
  if (app.avatarDraft.mode === 'upload') {
    if (!app.avatarDraft.dataUrl) { toast('Choose an image first', true); return; }
    avatar = app.avatarDraft.dataUrl;
  } else {
    const link = (app.avatarDraft.link || '').trim();
    if (!/^https?:\/\//i.test(link)) { toast('Enter a valid http(s) link', true); return; }
    avatar = link;
  }
  saveBtn.disabled = true;
  saveBtn.textContent = 'Saving…';
  try {
    const data = await api('/api/me/avatar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar })
    });
    app.user = data.user;
    app.role = data.user.role;
    app.forceAvatar = false;
    renderUserChrome();
    closeModal();
    toast('Avatar updated');
  } catch (err) {
    toast(err.message, true);
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = 'Save avatar';
  }
}

/* 首次登入（或管理員重設後）必須先換密碼，否則服務端會擋住其他接口。 */
function openForcedPasswordModal() {
  app.forcePassword = true;
  openModal(`
    <h2>Set a new password</h2>
    <p class="sub">First sign-in: choose your own password before using the console.</p>
    <form class="stack" id="forcedPwForm">
      <label class="field">Current password
        <input type="password" id="forcedPwCurrent" required autocomplete="current-password">
      </label>
      <label class="field">New password
        <input type="password" id="forcedPwNext" required minlength="6" autocomplete="new-password">
      </label>
      <label class="field">Confirm new password
        <input type="password" id="forcedPwNext2" required minlength="6" autocomplete="new-password">
      </label>
      <div class="actions">
        <button type="submit" class="btn primary">Update password</button>
      </div>
    </form>
  `);
  $('#forcedPwForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const current = $('#forcedPwCurrent').value;
    const next = $('#forcedPwNext').value;
    if (next !== $('#forcedPwNext2').value) { toast('New passwords do not match', true); return; }
    const button = event.target.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      const data = await api('/api/me/password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current, next })
      });
      if (data && data.user) {
        app.user = data.user;
        app.role = data.user.role;
      } else if (app.user) {
        app.user.mustChangePassword = false;
      }
      app.forcePassword = false;
      renderUserChrome();
      closeModal();
      toast('Password updated');
      (TAB_RENDERERS[app.tab] || renderOverview)();
    } catch (err) {
      toast(err.message, true);
      if (button) button.disabled = false;
    }
  });
}

function openChangePasswordModal() {
  openModal(`
    <h2>Change password</h2>
    <p class="sub">${esc(app.user.name)} · ${esc(app.user.email)}</p>
    <form class="stack" id="pwForm">
      <label class="field">Current password
        <input type="password" id="pwCurrent" required autocomplete="current-password">
      </label>
      <label class="field">New password
        <input type="password" id="pwNext" required minlength="6" autocomplete="new-password">
      </label>
      <label class="field">Confirm new password
        <input type="password" id="pwNext2" required minlength="6" autocomplete="new-password">
      </label>
      <div class="actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Update password</button>
      </div>
    </form>
  `);
  $('#pwForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const current = $('#pwCurrent').value;
    const next = $('#pwNext').value;
    if (next !== $('#pwNext2').value) { toast('New passwords do not match', true); return; }
    try {
      const data = await api('/api/me/password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current, next })
      });
      if (data && data.user) { app.user = data.user; app.role = data.user.role; renderUserChrome(); }
      toast('Password updated');
      closeModal();
    } catch (err) { toast(err.message, true); }
  });
}

function openProfileModal() {
  const user = app.user || {};
  const canPickCard = canViewStudents();
  openModal(`
    <h2>Class &amp; student card</h2>
    <p class="sub">Add your class details, or link a student card so the class and class number stay in sync. Every field can be left blank — a teacher may belong to a class too.</p>
    <form class="stack" id="profileForm">
      <div class="form-grid">
        <label class="field">Class <span class="field-hint">optional</span>
          <input id="pfClass" maxlength="12" value="${esc(user.className || '')}" placeholder="5A">
        </label>
        <label class="field">Class no. <span class="field-hint">optional</span>
          <input id="pfClassNo" maxlength="8" value="${esc(user.classNo || '')}" placeholder="12">
        </label>
      </div>
      ${canPickCard
        ? `<label class="field">Linked student card
             <select id="pfCard"><option value="">— Not linked —</option></select>
           </label>`
        : `<label class="field">Linked card UID <span class="field-hint">optional</span>
             <input id="pfCard" inputmode="numeric" value="${user.studentUid || ''}" placeholder="e.g. 10234">
           </label>`}
      <p class="sub">Blank class fields fall back to the linked card, so updating the student register keeps your profile current.</p>
      <div class="actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>
  `);

  if (canPickCard) {
    api('/api/students').then((data) => {
      const select = $('#pfCard');
      if (!select) return;
      const list = (data.students || []).slice().sort((a, b) =>
        String(a.className || '').localeCompare(String(b.className || '')) ||
        String(a.classNo || '').localeCompare(String(b.classNo || '')) ||
        a.name.localeCompare(b.name));
      select.innerHTML = '<option value="">— Not linked —</option>' + list.map((s) => {
        const cls = [s.className, s.classNo].filter(Boolean).join(' ');
        return `<option value="${esc(s.uid)}" ${String(s.uid) === String(user.studentUid) ? 'selected' : ''}>${esc(s.name)}${cls ? ` · ${esc(cls)}` : ''} · ${esc(s.uid)}</option>`;
      }).join('');
    }).catch(() => {
      const select = $('#pfCard');
      if (select) select.innerHTML = '<option value="">Could not load the student register</option>';
    });
  }

  $('#profileForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const cardValue = ($('#pfCard').value || '').trim();
    try {
      const data = await api('/api/me/profile', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          className: $('#pfClass').value.trim(),
          classNo: $('#pfClassNo').value.trim(),
          studentUid: cardValue ? Number(cardValue) : null
        })
      });
      if (data && data.user) { app.user = data.user; app.role = data.user.role; renderUserChrome(); }
      toast('Class details saved');
      closeModal();
    } catch (err) { toast(err.message, true); }
  });
}

async function openResetPasswordModal() {
  openModal(`
    <h2>Reset a password</h2>
    <p class="sub">Teacher tool · set a new password for any account. The account is signed out everywhere.</p>
    <form class="stack" id="resetForm">
      <label class="field">Account
        <select id="resetEmail" required><option value="">Loading…</option></select>
      </label>
      <label class="field">New password
        <input type="password" id="resetNext" required minlength="6" autocomplete="new-password">
      </label>
      <div class="actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Reset password</button>
      </div>
    </form>
  `);
  const sel = $('#resetEmail');
  try {
    const data = await api('/api/accounts');
    sel.innerHTML = data.accounts.map((a) => {
      const role = roleLabel(a.role);
      return `<option value="${esc(a.email)}">${esc(a.name)} (${esc(window.t ? window.t(role) : role)}) · ${esc(a.email)}</option>`;
    }).join('');
  } catch (err) { toast(err.message, true); }
  $('#resetForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = sel.value;
    const next = $('#resetNext').value;
    if (!email) { toast('Choose an account', true); return; }
    try {
      await api('/api/account/reset-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, next })
      });
      toast('Password reset — that account must sign in again');
      closeModal();
    } catch (err) { toast(err.message, true); }
  });
}

function closeSidebar() {
  document.body.classList.remove('sidebar-open');
  const scrim = $('#sidebarScrim');
  if (scrim) scrim.classList.add('hidden');
}

function setupSidebar() {
  const shell = $('#appShell');
  const scrim = $('#sidebarScrim');
  const toggle = $('#sidebarToggle');
  if (toggle) {
    toggle.addEventListener('click', () => {
      document.body.classList.add('sidebar-open');
      if (scrim) scrim.classList.remove('hidden');
    });
  }
  if (scrim) scrim.addEventListener('click', closeSidebar);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSidebar();
  });
  if (!shell) return;
  if (localStorage.getItem('pearl-sidebar-collapsed') === '1') shell.classList.add('collapsed');
  const collapse = $('#sidebarCollapse');
  if (collapse) {
    const syncLabel = () => {
      const collapsed = shell.classList.contains('collapsed');
      collapse.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
      collapse.setAttribute('title', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    };
    syncLabel();
    collapse.addEventListener('click', () => {
      const collapsed = !shell.classList.contains('collapsed');
      shell.classList.toggle('collapsed', collapsed);
      localStorage.setItem('pearl-sidebar-collapsed', collapsed ? '1' : '0');
      syncLabel();
    });
  }
}

/* ------------------------------------------------------------------ */
/* Lock screen (admin / chairperson only)                              */
/* ------------------------------------------------------------------ */

const LOCK_IDLE_MS = 10 * 60 * 1000;
let lockIdleTimer = null;
let lastActivityAt = 0;
let lockMode = 'pin';

function canLock() {
  return app.role === 'teacher' || app.role === 'chairperson';
}

function isLocked() {
  const screen = $('#lockScreen');
  return Boolean(screen && !screen.classList.contains('hidden'));
}

function armIdleLock() {
  if (lockIdleTimer) clearTimeout(lockIdleTimer);
  lockIdleTimer = null;
  if (!app.user || !canLock() || isLocked()) return;
  lockIdleTimer = setTimeout(() => { lockNow(); }, LOCK_IDLE_MS);
}

/* 只在真正有操作時重置計時，避免 mousemove 每次都重建 timer。 */
function noteActivity() {
  if (!app.user || !canLock() || isLocked()) return;
  const now = Date.now();
  if (now - lastActivityAt < 5000) return;
  lastActivityAt = now;
  armIdleLock();
}

function lockNow() {
  if (!app.user || !canLock() || isLocked()) return;
  const user = app.user;
  app.lockedUser = user;
  sessionStorage.setItem('pearl-lock-user', JSON.stringify({
    email: user.email, name: user.name, role: user.role, avatar: user.avatar, hasPin: Boolean(user.hasPin)
  }));
  localStorage.setItem('pearl-lock-pending', '1');
  app.token = null;
  localStorage.removeItem('pearl-tank-token');
  sessionStorage.removeItem('pearl.ops.token');
  if (lockIdleTimer) clearTimeout(lockIdleTimer);
  lockIdleTimer = null;
  closeSidebar();
  if ($('#userMenu')) $('#userMenu').classList.add('hidden');
  closeModal();
  showLockScreen(user);
}

function setLockMode(mode) {
  lockMode = mode === 'password' ? 'password' : 'pin';
  const pinField = $('#lockPinField');
  const passwordField = $('#lockPasswordField');
  if (pinField) pinField.classList.toggle('hidden', lockMode !== 'pin');
  if (passwordField) passwordField.classList.toggle('hidden', lockMode !== 'password');
  const switchBtn = $('#lockSwitch');
  if (switchBtn) {
    const label = lockMode === 'pin' ? 'Use password instead' : 'Use PIN instead';
    switchBtn.textContent = window.t ? window.t(label) : label;
  }
  const error = $('#lockError');
  if (error) error.classList.add('hidden');
  const target = lockMode === 'pin' ? $('#lockPin') : $('#lockPassword');
  if (target) {
    target.value = '';
    target.focus();
  }
}

function showLockScreen(user) {
  const screen = $('#lockScreen');
  if (!screen) return;
  if ($('#lockName')) $('#lockName').textContent = user.name || '—';
  if ($('#lockRole')) {
    const label = roleLabel(user.role);
    $('#lockRole').textContent = window.t ? window.t(label) : label;
  }
  const avatar = $('#lockAvatar');
  if (avatar) {
    avatar.style.background = user.avatar ? '#cdc6b7' : roleColor(user.role);
    avatar.innerHTML = avatarInner(user);
  }
  const switchBtn = $('#lockSwitch');
  if (switchBtn) switchBtn.classList.toggle('hidden', !user.hasPin);
  setLockMode(user.hasPin ? 'pin' : 'password');
  if ($('#lockError')) $('#lockError').classList.add('hidden');
  if ($('#lockPassword')) $('#lockPassword').value = '';
  if ($('#loginScreen')) $('#loginScreen').classList.add('hidden');
  screen.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => {
    const input = user.hasPin ? $('#lockPin') : $('#lockPassword');
    if (input) input.focus();
  }, 40);
}

/* 重新載入頁面時若仍處於鎖定狀態，先顯示解鎖畫面而非登入畫面。 */
function restoreLockedScreen() {
  if (localStorage.getItem('pearl-lock-pending') !== '1') return false;
  let user = null;
  try {
    user = JSON.parse(sessionStorage.getItem('pearl-lock-user') || 'null');
  } catch {
    user = null;
  }
  if (!user || !user.email) {
    localStorage.removeItem('pearl-lock-pending');
    return false;
  }
  app.lockedUser = user;
  closeSidebar();
  showLockScreen(user);
  return true;
}

async function attemptUnlock(event) {
  if (event) event.preventDefault();
  const user = app.lockedUser;
  const error = $('#lockError');
  if (!user) return;
  if (error) error.classList.add('hidden');
  const payload = { email: user.email };
  if (lockMode === 'pin') payload.pin = $('#lockPin') ? $('#lockPin').value.trim() : '';
  else payload.password = $('#lockPassword') ? $('#lockPassword').value : '';
  try {
    const res = await fetch(apiUrl('/api/unlock'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    let data = {};
    try { data = await res.json(); } catch { data = {}; }
    if (!res.ok || data.ok === false) throw new Error(data.error || 'Incorrect PIN or password');
    app.token = data.token;
    app.user = data.user;
    app.role = data.user.role;
    app.lockedUser = null;
    localStorage.setItem('pearl-tank-token', data.token);
    localStorage.removeItem('pearl-lock-pending');
    sessionStorage.removeItem('pearl-lock-user');
    $('#lockScreen').classList.add('hidden');
    document.body.style.overflow = '';
    renderUserChrome();
    connectStream();
    (TAB_RENDERERS[app.tab] || renderOverview)();
    armIdleLock();
    if (app.user && app.user.mustChangePassword) setTimeout(() => openForcedPasswordModal(), 0);
    toast('Unlocked');
  } catch (e) {
    if (error) {
      error.textContent = e.message || 'Incorrect PIN or password';
      error.classList.remove('hidden');
    }
    const input = lockMode === 'pin' ? $('#lockPin') : $('#lockPassword');
    if (input) {
      input.value = '';
      input.focus();
    }
  }
}

function leaveLockScreen() {
  localStorage.removeItem('pearl-lock-pending');
  sessionStorage.removeItem('pearl-lock-user');
  app.lockedUser = null;
  if ($('#lockScreen')) $('#lockScreen').classList.add('hidden');
  document.body.style.overflow = '';
  showLogin();
}

function openSetPin() {
  const hasPin = Boolean(app.user && app.user.hasPin);
  openModal(`
    <h2>${hasPin ? 'Change lock PIN' : 'Set lock PIN'}</h2>
    <p class="sub">Use a 4–8 digit PIN to unlock this console after locking it.</p>
    <label class="field">New PIN
      <input type="password" id="pinNew" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="••••">
    </label>
    <label class="field">Confirm PIN
      <input type="password" id="pinConfirm" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="••••">
    </label>
    <p class="login-error hidden" id="pinError">—</p>
    <div class="actions">
      ${hasPin ? '<button class="btn danger" id="pinRemoveBtn">Remove PIN</button>' : ''}
      <button class="btn" data-close>Cancel</button>
      <button class="btn primary" id="pinSaveBtn">Save PIN</button>
    </div>
  `);
  if ($('#pinSaveBtn')) $('#pinSaveBtn').addEventListener('click', savePin);
  if ($('#pinRemoveBtn')) $('#pinRemoveBtn').addEventListener('click', removePin);
  setTimeout(() => { if ($('#pinNew')) $('#pinNew').focus(); }, 40);
}

function pinError(message) {
  const error = $('#pinError');
  if (!error) return;
  error.textContent = message;
  if (message) error.classList.remove('hidden');
  else error.classList.add('hidden');
}

async function savePin() {
  const first = $('#pinNew') ? $('#pinNew').value.trim() : '';
  const second = $('#pinConfirm') ? $('#pinConfirm').value.trim() : '';
  if (!/^\d{4,8}$/.test(first)) {
    pinError('PIN must be 4–8 digits');
    return;
  }
  if (first !== second) {
    pinError('PINs do not match');
    return;
  }
  try {
    await api('/api/account/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: first })
    });
    app.user.hasPin = true;
    closeModal();
    renderUserChrome();
    toast('PIN saved');
  } catch (e) {
    pinError(e.message);
  }
}

async function removePin() {
  try {
    await api('/api/account/pin', { method: 'DELETE' });
    app.user.hasPin = false;
    closeModal();
    renderUserChrome();
    toast('PIN removed');
  } catch (e) {
    pinError(e.message);
  }
}

function showLogin() {
  $('#loginScreen').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function hideLogin() {
  $('#loginScreen').classList.add('hidden');
  document.body.style.overflow = '';
}

async function attemptLogin(email, password) {
  const err = $('#loginError');
  if (err) err.classList.add('hidden');
  try {
    const data = await api('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    enterApp(data.token, data.user);
  } catch (e) {
    if (err) { err.textContent = e.message || 'Could not sign in'; err.classList.remove('hidden'); }
  }
}

function enterApp(token, user) {
  app.token = token;
  app.user = user;
  app.role = user.role;
  localStorage.setItem('pearl-tank-token', token);
  localStorage.removeItem('pearl-lock-pending');
  sessionStorage.removeItem('pearl-lock-user');
  hideLogin();
  closeSidebar();
  renderUserChrome();
  armIdleLock();
  /* 首次登入必須改密碼（新建帳號／Share 後）→ 先完成才可繼續使用。 */
  if (user.mustChangePassword) {
    setTimeout(() => openForcedPasswordModal(), 0);
  } else if (user.mustChangeAvatar && user.avatarPolicy !== 'locked') {
    /* 管理員標記「強制更換頭像」→ 先完成才可繼續使用（鎖定頭像則不論）。 */
    setTimeout(() => openAvatarEditor(true), 0);
  }
  loadGroups();
  loadBadges();
  if (canViewStudents()) loadStudents();
  switchTab('overview');
  connectStream();
  startFallbackPoll();
}

function logout() {
  const token = app.token;
  app.token = null;
  app.user = null;
  app.role = null;
  if (lockIdleTimer) clearTimeout(lockIdleTimer);
  lockIdleTimer = null;
  localStorage.removeItem('pearl-tank-token');
  localStorage.removeItem('pearl-lock-pending');
  sessionStorage.removeItem('pearl-lock-user');
  sessionStorage.removeItem('pearl.ops.token');
  if (typeof eventSource !== 'undefined' && eventSource) {
    eventSource.close();
    eventSource = null;
  }
  setConnected(false);
  if ($('#userMenu')) $('#userMenu').classList.add('hidden');
  showLogin();
  if (token) {
    fetch('/api/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  }
}

function handleSessionLost() {
  if (!app.token) return;
  app.token = null;
  app.user = null;
  app.role = null;
  localStorage.removeItem('pearl-tank-token');
  setConnected(false);
  showLogin();
  toast('Your session expired — please sign in again', true);
}

function startFallbackPoll() {
  if (app._fallback) clearInterval(app._fallback);
  app._fallback = setInterval(async () => {
    if (app.connected || !app.token) return;
    try {
      const snap = await api('/api/state');
      applySnapshot(snap);
      setConnected(true);
    } catch {
      setConnected(false);
    }
  }, 5000);
}

function init() {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      closeSidebar();
      if (app.user) switchTab(tab.dataset.tab);
    });
  });

  setupSidebar();

  document.querySelectorAll('[data-doc]').forEach((button) => {
    button.addEventListener('click', () => openDoc(button.dataset.doc));
  });

  $('#modal').addEventListener('click', (event) => {
    if (event.target.id === 'modal' || event.target.closest('[data-close]')) closeModal();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeModal();
  });

  window.addEventListener('resize', () => {
    if (app.tab === 'quality' && app.quality) {
      const series = app.quality.series;
      drawSpark('qChartTemp', series.map((r) => r.temp), '#dd7358', '°C');
      drawSpark('qChartPh', series.map((r) => r.ph), '#2f7d73', 'pH');
      drawSpark('qChartTds', series.map((r) => r.tds), '#5a86b8', 'ppm');
      drawSpark('qChartLevel', series.map((r) => r.level), '#c9952f', 'mm');
    }
  }, { passive: true });

  tickClock();
  setInterval(tickClock, 30000);

  /* ---- i18n: re-render the current view when the language flips ---- */
  window.addEventListener('localechange', () => {
    if (window.applyI18n) window.applyI18n();
    if (app.user) renderUserChrome();
    if (app.user && app.tab) {
      const fn = TAB_RENDERERS[app.tab] || renderOverview;
      try { fn(); } catch {}
      if (app.snap && typeof applySnapshot === 'function') {
        try { applySnapshot(app.snap); } catch {}
      }
      if (window.translateDom) window.translateDom(view);
      const modal = $('#modal');
      if (modal && !modal.classList.contains('hidden') && window.translateDom) {
        window.translateDom(modal);
      }
    }
  });

  /* ---- login wiring ---- */
  $('#loginForm').addEventListener('submit', (event) => {
    event.preventDefault();
    attemptLogin($('#loginEmail').value.trim(), $('#loginPassword').value);
  });

  const userBtn = $('#userBtn');
  const userMenu = $('#userMenu');
  userBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    userMenu.classList.toggle('hidden');
    userBtn.setAttribute('aria-expanded', String(!userMenu.classList.contains('hidden')));
  });
  document.addEventListener('click', (event) => {
    if (!userMenu.contains(event.target) && !userBtn.contains(event.target)) {
      userMenu.classList.add('hidden');
      userBtn.setAttribute('aria-expanded', 'false');
    }
  });
  $('#signOutBtn').addEventListener('click', logout);
  $('#changeAvatarBtn').addEventListener('click', () => {
    userMenu.classList.add('hidden');
    userBtn.setAttribute('aria-expanded', 'false');
    openAvatarEditor();
  });
  $('#changePasswordBtn').addEventListener('click', () => {
    userMenu.classList.add('hidden');
    userBtn.setAttribute('aria-expanded', 'false');
    openChangePasswordModal();
  });
  const classCardBtn = $('#classCardBtn');
  if (classCardBtn) classCardBtn.addEventListener('click', () => {
    userMenu.classList.add('hidden');
    userBtn.setAttribute('aria-expanded', 'false');
    openProfileModal();
  });
  const resetPw = $('#resetPasswordBtn');
  if (resetPw) resetPw.addEventListener('click', () => {
    userMenu.classList.add('hidden');
    userBtn.setAttribute('aria-expanded', 'false');
    openResetPasswordModal();
  });
  const opsBtn = $('#opsConsoleBtn');
  if (opsBtn) opsBtn.addEventListener('click', () => {
    userMenu.classList.add('hidden');
    userBtn.setAttribute('aria-expanded', 'false');
    window.location.href = '/ops.html';
  });
  const lockBtn = $('#lockScreenBtn');
  if (lockBtn) lockBtn.addEventListener('click', () => {
    userMenu.classList.add('hidden');
    userBtn.setAttribute('aria-expanded', 'false');
    lockNow();
  });
  const pinBtn = $('#setPinBtn');
  if (pinBtn) pinBtn.addEventListener('click', () => {
    userMenu.classList.add('hidden');
    userBtn.setAttribute('aria-expanded', 'false');
    openSetPin();
  });
  const lockForm = $('#lockForm');
  if (lockForm) lockForm.addEventListener('submit', attemptUnlock);
  const lockSwitch = $('#lockSwitch');
  if (lockSwitch) lockSwitch.addEventListener('click', () => setLockMode(lockMode === 'pin' ? 'password' : 'pin'));
  const lockSignOut = $('#lockSignOut');
  if (lockSignOut) lockSignOut.addEventListener('click', leaveLockScreen);
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((evt) => {
    document.addEventListener(evt, noteActivity, { passive: true });
  });

  /* ---- restore session ---- */
  if (restoreLockedScreen()) return;
  const stored = localStorage.getItem('pearl-tank-token');
  if (stored) {
    fetch('/api/me', { headers: { Authorization: `Bearer ${stored}` } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data && data.user) enterApp(stored, data.user); else showLogin(); })
      .catch(() => showLogin());
  } else {
    showLogin();
  }
}

init();
