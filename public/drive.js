'use strict';

/* ------------------------------------------------------------------ */
/* Cloud drive（雲端硬碟）                                             */
/*                                                                     */
/* 瀏覽 / 上傳（多檔與整個資料夾）/ 重新命名 / 移動 / 刪除 / 下載，    */
/* 以及逐項設定瀏覽權限（private / restricted / public + 成員角色）。   */
/* ------------------------------------------------------------------ */

const driveState = {
  view: 'mine',
  parentId: null,
  breadcrumb: [],
  items: [],
  totals: { files: 0, folders: 0, size: 0 },
  query: '',
  searchQuery: '',
  selected: new Set(),
  layout: localStorage.getItem('driveLayout') || 'grid',
  colorFilter: '',
  rev: 0,
  loading: false,
  error: null
};

/* 權限編輯中的暫存草稿（modal 內操作，按儲存才送到伺服器）。 */
let drivePermDraft = null;
/* 版本對話框目前檢視的檔案與版本清單。 */
let driveVersionDraft = null;
let driveSearchTimer = null;

const DRIVE_FOLDER_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2.5h8.5A1.5 1.5 0 0 1 21 10v7.4a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 17.4z"/></svg>';
const DRIVE_FILE_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5h7L18 8v12.5H6.5z"/><path d="M13.5 3.5V8H18"/></svg>';

/* 資料夾上色標籤：Google Drive 風格的 13 色分類。 */
const DRIVE_FOLDER_COLORS = [
  { id: 'sun',    label: 'Amber',   css: '--sun' },
  { id: 'teal',   label: 'Teal',    css: '--teal' },
  { id: 'sky',    label: 'Blue',    css: '--sky' },
  { id: 'coral',  label: 'Coral',   css: '--coral' },
  { id: 'green',  label: 'Green',   css: '--ok' },
  { id: 'violet', label: 'Violet', css: '#7a6fc4' },
  { id: 'rose',   label: 'Rose',    css: '#c45a8a' },
  { id: 'brown',  label: 'Brown',    css: '#8a6a4a' },
  { id: 'grey',   label: 'Grey',    css: '--muted' },
  { id: 'navy',   label: 'Navy',    css: '#2b4a6f' },
  { id: 'orange', label: 'Orange',  css: '#e08a3a' },
  { id: 'lime',   label: 'Lime',    css: '#7fb04a' },
  { id: 'red',    label: 'Red',    css: 'var(--danger)' }
];

/* 檔案類型對應：依副檔名 / mime 決定網格圖示底色與標籤。 */
const DRIVE_TYPE_MAP = [
  { re: /^image\//,                                  cls: 'img',   label: 'IMG' },
  { re: /\.png|\.jpe?g|\.gif|\.webp|\.avif|\.svg$/i, cls: 'img',  label: 'IMG' },
  { re: /^video\//,                                  cls: 'video', label: 'VID' },
  { re: /\.mp4|\.mov|\.webm|\.m4v$/i,                cls: 'video', label: 'VID' },
  { re: /^audio\//,                                  cls: 'audio', label: 'AUD' },
  { re: /\.mp3|\.wav|\.m4a|\.flac$/i,                cls: 'audio', label: 'AUD' },
  { re: /^application\/pdf/,                         cls: 'pdf',   label: 'PDF' },
  { re: /\.pdf$/i,                                   cls: 'pdf',   label: 'PDF' },
  { re: /\.xlsx?$|\.csv$/i,                          cls: 'sheet', label: 'XLS' },
  { re: /\.docx?$|\.odt$/i,                          cls: 'doc',   label: 'DOC' },
  { re: /\.pptx?$|\.key$/i,                          cls: 'slide', label: 'PPT' },
  { re: /\.zip|\.rar|\.7z|\.tar|\.gz$/i,              cls: 'zip',  label: 'ZIP' },
  { re: /\.(js|ts|jsx|tsx|py|java|go|rs|c|cpp|h|css|html?|json|md|sql|sh|yml|yaml)$/i, cls: 'code', label: 'TXT' },
  { re: /^text\//,                                   cls: 'text',  label: 'TXT' },
  { re: /^application\/json/,                        cls: 'code',  label: 'JSON' }
];

function driveTypeInfo(item) {
  if (item.type === 'folder') return { cls: 'folder', label: '' };
  const name = String(item.name || '');
  const mime = String(item.mime || '');
  for (const t of DRIVE_TYPE_MAP) {
    if (t.re.test(mime) || t.re.test(name)) return t;
  }
  return { cls: 'file', label: 'FILE' };
}

function driveFmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function driveFmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: '2-digit' });
}

function driveVisibilityLabel(value) {
  return { private: 'Private', restricted: 'Specific people', public: 'Anyone signed in' }[value] || 'Private';
}

function driveVisibilityClass(value) {
  if (value === 'public') return '';
  if (value === 'restricted') return 'warn';
  return 'muted';
}

function driveItemById(id) {
  return driveState.items.find((item) => item.id === id) || null;
}

function driveCanEdit(item) {
  return Boolean(item) && (item.access === 'owner' || item.access === 'editor');
}

/* 只有純文字類檔案可以用內建編輯器改（Markdown／純文字）。 */
function driveIsEditable(item) {
  return Boolean(item) && item.type === 'file' && /\.(md|markdown|txt)$/i.test(item.name || '');
}

/* ------------------------------------------------------------------ */
/* Document templates（素材庫）                                        */
/* ------------------------------------------------------------------ */

const DRIVE_DOC_TEMPLATES = [
  {
    id: 'activity',
    label: 'Activity plan',
    hint: 'Run sheet, supplies, risks',
    name: 'Activity plan',
    body: (title) => `# ${title}

## Purpose / 目的
-

## Date & venue / 日期地點
- Date:
- Time:
- Venue:

## People / 負責人
- Lead:
- Helpers:

## Supplies / 物資
- [ ]
- [ ]

## Run sheet / 流程
| Time | Task | Owner |
| --- | --- | --- |
|  |  |  |

## Risks / 風險
-

## Follow-up / 後續
-
`
  },
  {
    id: 'minutes',
    label: 'Meeting minutes',
    hint: 'Attendees, decisions, actions',
    name: 'Meeting minutes',
    body: (title) => `# ${title}

- Date:
- Chair:
- Attendees:

## Agenda / 議程
1.

## Decisions / 決定
-

## Action items / 待辦
| Action | Owner | Due |
| --- | --- | --- |
|  |  |  |

## Next meeting / 下次會議
-
`
  },
  {
    id: 'tanklog',
    label: 'Tank log',
    hint: 'Daily readings and observations',
    name: 'Tank log',
    body: (title) => `# ${title}

- Tank:
- Date:
- Recorder:

## Readings / 讀數
| Time | Temp (°C) | pH | TDS (ppm) | Level (mm) |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

## Observations / 觀察
-

## Actions taken / 處理
-
`
  },
  {
    id: 'waterchange',
    label: 'Water change record',
    hint: 'Before and after parameters',
    name: 'Water change record',
    body: (title) => `# ${title}

- Tank:
- Date:
- Volume changed (L):
- Salt mix / dosage:

## Before / 換水前
| Temp (°C) | pH | TDS (ppm) | Salinity |
| --- | --- | --- | --- |
|  |  |  |  |

## After / 換水後
| Temp (°C) | pH | TDS (ppm) | Salinity |
| --- | --- | --- | --- |
|  |  |  |  |

## Notes / 備註
-
`
  },
  {
    id: 'guide',
    label: 'Equipment guide',
    hint: 'Steps, safety, troubleshooting',
    name: 'Equipment guide',
    body: (title) => `# ${title}

## Purpose / 用途
-

## Steps / 操作步驟
1.

## Safety / 安全須知
-

## Troubleshooting / 疑難排解
| Symptom | Check | Fix |
| --- | --- | --- |
|  |  |  |

## Contacts / 聯絡
-
`
  }
];

function openDriveDocTemplates() {
  openModal(`
    <h2>New document</h2>
    <p class="sub">Start from a template. Each one is saved as an editable Markdown file inside this drive.</p>
    <label class="field">Document title
      <input type="text" id="driveDocTitle" maxlength="80" placeholder="Leave blank to use the template name">
    </label>
    <div class="drive-tpl-grid">
      ${DRIVE_DOC_TEMPLATES.map((tpl) => `
        <button class="drive-tpl" data-drive-action="new-doc-create" data-tpl="${tpl.id}">
          <b>${esc(tpl.label)}</b>
          <small>${esc(tpl.hint)}</small>
        </button>`).join('')}
    </div>
    <div class="actions">
      <button class="btn" data-close>Cancel</button>
    </div>
  `);
}

async function driveCreateDoc(templateId) {
  const tpl = DRIVE_DOC_TEMPLATES.find((entry) => entry.id === templateId) || DRIVE_DOC_TEMPLATES[0];
  const input = $('#driveDocTitle');
  const title = String((input && input.value) || '').trim() || `${tpl.name} ${todayStr()}`;
  const safeName = title.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const body = tpl.body(title);
  try {
    const data = await api('/api/drive/document', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `${safeName}.md`,
        parentId: driveState.view === 'mine' ? driveState.parentId : null,
        content: body
      })
    });
    closeModal();
    toast('Document created');
    await driveLoad();
    openDriveEditor({ ...data.node, content: body });
  } catch (e) {
    toast(e.message, true);
  }
}

/* 極簡 Markdown：標題、粗體、斜體、行內碼、清單、引用、表格、分隔線。
   先 escape 再套用標記，避免檔案內容變成 HTML／XSS。 */
function driveMarkdownHtml(source) {
  const inline = (value) => esc(value)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const lines = String(source || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let list = null;
  let table = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const closeTable = () => { if (table) { out.push('</tbody></table></div>'); table = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { closeList(); closeTable(); continue; }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      closeList(); closeTable();
      const level = heading[1].length;
      out.push(`<h${level + 1}>${inline(heading[2])}</h${level + 1}>`);
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) { closeList(); closeTable(); out.push('<hr>'); continue; }
    if (/^\s*[-*]\s+/.test(line)) {
      closeTable();
      if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
      out.push(`<li>${inline(line.replace(/^\s*[-*]\s+/, ''))}</li>`);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      closeTable();
      if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
      out.push(`<li>${inline(line.replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      closeList(); closeTable();
      out.push(`<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
      continue;
    }
    if (/^\|.*\|$/.test(line.trim())) {
      closeList();
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
      if (/^[\s:|-]+$/.test(line.trim().replace(/\|/g, ''))) continue;
      if (!table) { out.push('<div class="drive-preview-sheet"><table><tbody>'); table = true; }
      out.push(`<tr>${cells.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`);
      continue;
    }
    closeList(); closeTable();
    out.push(`<p>${inline(line)}</p>`);
  }
  closeList(); closeTable();
  return out.join('');
}

async function openDriveEditor(item) {
  if (!item) return;
  let content = typeof item.content === 'string' ? item.content : null;
  const isMarkdown = /\.(md|markdown)$/i.test(item.name || '');
  openModal(`
    <h2>${isMarkdown ? 'Document' : 'Text file'}</h2>
    <p class="sub">${esc(item.name)}</p>
    <div class="drive-editor-toolbar">
      <button class="btn sm active" data-drive-action="doc-mode" data-mode="edit">Edit</button>
      ${isMarkdown ? '<button class="btn sm" data-drive-action="doc-mode" data-mode="preview">Preview</button>' : ''}
      <span class="drive-editor-status" id="driveDocStatus"></span>
    </div>
    <textarea class="drive-editor" id="driveDocText" spellcheck="false" placeholder="Start writing…"></textarea>
    <div class="drive-preview-doc hidden" id="driveDocPreview"></div>
    <div class="actions">
      <button class="btn" data-close>Close</button>
      <button class="btn primary" data-drive-action="doc-save" data-id="${esc(item.id)}">Save</button>
    </div>
  `);
  const textarea = $('#driveDocText');
  const status = $('#driveDocStatus');
  if (content === null) {
    if (status) status.textContent = 'Loading…';
    try {
      const res = await fetch(apiUrl(`/api/drive/${encodeURIComponent(item.id)}/download?inline=1&token=${encodeURIComponent(app.token || '')}`));
      if (!res.ok) throw new Error('Could not open this file');
      content = await res.text();
    } catch (e) {
      toast(e.message, true);
      closeModal();
      return;
    }
  }
  if (textarea) textarea.value = content;
  if (status) status.textContent = '';
}

function driveDocMode(mode) {
  const textarea = $('#driveDocText');
  const preview = $('#driveDocPreview');
  if (!textarea || !preview) return;
  if (mode === 'preview') {
    preview.innerHTML = driveMarkdownHtml(textarea.value);
    preview.classList.remove('hidden');
    textarea.classList.add('hidden');
  } else {
    preview.classList.add('hidden');
    textarea.classList.remove('hidden');
  }
  document.querySelectorAll('[data-drive-action="doc-mode"]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
}

async function driveSaveDoc(id) {
  const textarea = $('#driveDocText');
  if (!textarea) return;
  const status = $('#driveDocStatus');
  try {
    await api(`/api/drive/${encodeURIComponent(id)}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: textarea.value })
    });
    if (status) status.textContent = `Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    toast('Document saved');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

/* ------------------------------------------------------------------ */
/* Page shell                                                          */
/* ------------------------------------------------------------------ */

function renderDrive() {
  driveState.error = null;
  view.innerHTML = `
    ${pageHead('06', 'Cloud drive', 'Upload files and folders, browse shared material and control who can open it.',
      `<button class="btn" data-drive-action="new-folder">New folder</button>
       <button class="btn" data-drive-action="new-doc">New document</button>
       <button class="btn" data-drive-action="upload-folder">Upload folder</button>
       <button class="btn primary" data-drive-action="upload-files">Upload files</button>`)}
    <div class="drive-bar">
      <div class="drive-tabs">
        <button class="btn sm ${driveState.view === 'mine' ? 'active' : ''}" data-drive-action="view-mine">My files</button>
        <button class="btn sm ${driveState.view === 'recent' ? 'active' : ''}" data-drive-action="view-recent">Recent</button>
        <button class="btn sm ${driveState.view === 'shared' ? 'active' : ''}" data-drive-action="view-shared">Shared with me</button>
        <button class="btn sm ${driveState.view === 'trash' ? 'active' : ''}" data-drive-action="view-trash">Trash</button>
      </div>
      <div class="drive-bar-right">
        <span class="chip" id="driveCount">—</span>
        <div class="drive-color-filter" id="driveColorFilter"></div>
        <div class="drive-layout-toggle" role="group" aria-label="Layout">
          <button class="icon-btn sm ${driveState.layout === 'grid' ? 'on' : ''}" data-drive-action="layout-grid" aria-label="Grid view" title="Grid view">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>
          </button>
          <button class="icon-btn sm ${driveState.layout === 'list' ? 'on' : ''}" data-drive-action="layout-list" aria-label="List view" title="List view">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
          </button>
        </div>
        <input type="search" class="drive-search" id="driveSearch" placeholder="Search all files"
          aria-label="Search all files" value="${esc(driveState.query)}">
      </div>
    </div>
    <div class="drive-selection hidden" id="driveSelection">
      <span class="drive-selection-count"><b id="driveSelCount">0</b> selected</span>
      <button class="btn sm" data-drive-action="bulk-move">Move</button>
      <button class="btn sm danger" data-drive-action="bulk-delete">Delete</button>
      <button class="btn sm" data-drive-action="bulk-clear">Clear</button>
    </div>
    <nav class="drive-crumbs" id="driveCrumbs" aria-label="Folder path"></nav>
    <section class="glass drive-card" id="driveCard">
      <div class="drive-grid-body hidden" id="driveGridBody"></div>
      <div class="table-scroll" id="driveListWrap">
        <table class="data-table drive-table">
          <thead>
            <tr>
              <th class="drive-check"><input type="checkbox" id="driveSelectAll" aria-label="Select all"></th>
              <th>Name</th>
              <th>Access</th>
              <th>Owner</th>
              <th>Size</th>
              <th>Updated</th>
              <th aria-label="Actions"></th>
            </tr>
          </thead>
          <tbody id="driveBody"></tbody>
        </table>
      </div>
      <p class="empty hidden" id="driveEmpty">No files here yet.</p>
      <p class="drive-hint" id="driveHint">Drop files onto this panel to upload them to the current folder.</p>
    </section>
    <input type="file" id="driveFiles" multiple class="hidden">
    <input type="file" id="driveFolder" webkitdirectory directory multiple class="hidden">
  `;
  driveBind();
  driveLoad();
}

function driveBind() {
  const search = $('#driveSearch');
  if (search) {
    search.addEventListener('input', () => {
      driveState.query = search.value;
      if (driveState.view === 'trash') return;
      if (driveSearchTimer) clearTimeout(driveSearchTimer);
      const value = search.value.trim();
      if (!value) {
        driveSearchTimer = null;
        driveState.searchQuery = '';
        driveLoad();
        return;
      }
      driveSearchTimer = setTimeout(() => {
        driveSearchTimer = null;
        driveSearch(value);
      }, 250);
    });
  }

  const filesInput = $('#driveFiles');
  if (filesInput) {
    filesInput.addEventListener('change', async () => {
      const files = Array.from(filesInput.files || []);
      filesInput.value = '';
      if (files.length) await driveUploadFiles(files, driveState.parentId);
    });
  }

  const folderInput = $('#driveFolder');
  if (folderInput) {
    folderInput.addEventListener('change', async () => {
      const files = Array.from(folderInput.files || []);
      folderInput.value = '';
      if (files.length) await driveUploadFolder(files, driveState.parentId);
    });
  }

  const card = $('#driveCard');
  if (card) {
    ['dragenter', 'dragover'].forEach((name) => {
      card.addEventListener(name, (event) => {
        event.preventDefault();
        if (driveState.view === 'mine') card.classList.add('drop-active');
      });
    });
    card.addEventListener('dragleave', (event) => {
      if (!card.contains(event.relatedTarget)) card.classList.remove('drop-active');
    });
    card.addEventListener('drop', async (event) => {
      event.preventDefault();
      card.classList.remove('drop-active');
      if (driveState.view !== 'mine') return;
      const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
      if (files.length) await driveUploadFiles(files, driveState.parentId);
    });
  }
}

/* ------------------------------------------------------------------ */
/* Data loading + rendering                                            */
/* ------------------------------------------------------------------ */

async function driveLoad(parentId) {
  if (parentId !== undefined) {
    driveState.parentId = parentId || null;
    driveState.searchQuery = '';
  }
  if (driveState.view === 'trash') {
    driveState.parentId = null;
    driveState.searchQuery = '';
  } else if (driveState.view === 'shared' || driveState.view === 'recent') {
    driveState.parentId = null;
  } else if (driveState.view === 'mine' && driveState.searchQuery && parentId === undefined) {
    /* 保持目前搜尋：動作後重新查一次全域結果。 */
    await driveSearch(driveState.searchQuery);
    return;
  }
  driveState.loading = true;
  driveState.error = null;
  driveRenderRows();

  try {
    if (driveState.view === 'trash') {
      const data = await api('/api/drive/trash');
      driveState.items = Array.isArray(data.items) ? data.items : [];
      driveState.breadcrumb = [];
      driveState.totals = driveTotals(driveState.items);
      driveState.rev = Number(data.rev || 0);
    } else if (driveState.view === 'shared') {
      const data = await api('/api/drive/shared');
      driveState.items = Array.isArray(data.items) ? data.items : [];
      driveState.breadcrumb = [];
      driveState.totals = driveTotals(driveState.items);
      driveState.rev = Number(data.rev || 0);
    } else if (driveState.view === 'recent') {
      const data = await api('/api/drive/recent');
      driveState.items = Array.isArray(data.items) ? data.items : [];
      driveState.breadcrumb = [];
      driveState.totals = driveTotals(driveState.items);
      driveState.rev = Number(data.rev || 0);
    } else {
      const data = await api(`/api/drive?parentId=${encodeURIComponent(driveState.parentId || '')}`);
      driveState.items = Array.isArray(data.items) ? data.items : [];
      driveState.breadcrumb = Array.isArray(data.breadcrumb) ? data.breadcrumb : [];
      driveState.totals = data.totals || driveTotals(driveState.items);
      driveState.rev = Number(data.rev || 0);
    }
  } catch (e) {
    driveState.items = [];
    driveState.breadcrumb = [];
    driveState.error = e.message || 'Could not load this folder';
  } finally {
    driveState.loading = false;
    /* 遠端變更後，把已不存在的選取項目清掉。 */
    const ids = new Set(driveState.items.map((item) => item.id));
    for (const selectedId of [...driveState.selected]) {
      if (!ids.has(selectedId)) driveState.selected.delete(selectedId);
    }
    driveRenderRows();
  }
}

/* 全域搜尋：跨資料夾按名稱查詢，只回傳目前帳號有權限的項目。 */
async function driveSearch(value) {
  const query = String(value || '').trim();
  if (!query) {
    driveState.searchQuery = '';
    await driveLoad();
    return;
  }
  driveState.searchQuery = query;
  driveState.loading = true;
  driveState.error = null;
  driveRenderRows();
  try {
    const data = await api(`/api/drive/search?q=${encodeURIComponent(query)}`);
    driveState.items = Array.isArray(data.items) ? data.items : [];
    driveState.totals = driveTotals(driveState.items);
    driveState.rev = Number(data.rev || 0);
  } catch (e) {
    driveState.items = [];
    driveState.error = e.message || 'Could not search the drive';
  } finally {
    driveState.loading = false;
    driveRenderRows();
  }
}

function driveTotals(items) {
  return items.reduce((acc, item) => {
    if (item.type === 'folder') acc.folders += 1;
    else { acc.files += 1; acc.size += Number(item.size) || 0; }
    return acc;
  }, { files: 0, folders: 0, size: 0 });
}

function driveVisibleItems() {
  if (driveState.view === 'trash') return driveState.items;
  let items = driveState.items;
  if (driveState.colorFilter) {
    items = items.filter((item) => item.folderColor === driveState.colorFilter);
  }
  const query = driveState.query.trim().toLowerCase();
  if (!query) return items;
  return items.filter((item) => String(item.name).toLowerCase().includes(query));
}

function driveRenderRows() {
  const body = $('#driveBody');
  if (!body) return;

  const crumbs = $('#driveCrumbs');
  if (crumbs) crumbs.innerHTML = driveCrumbsHtml();

  const count = $('#driveCount');
  if (count) {
    if (driveState.view === 'trash') {
      count.textContent = driveState.loading
        ? 'Loading…'
        : `${driveState.items.length} item${driveState.items.length === 1 ? '' : 's'}`;
    } else {
      const totals = (driveState.view === 'shared' || driveState.view === 'recent' || driveState.searchQuery)
        ? driveTotals(driveState.items)
        : driveState.totals;
      count.textContent = driveState.loading
        ? 'Loading…'
        : `${totals.files} file${totals.files === 1 ? '' : 's'} · ${driveFmtSize(totals.size)}`;
    }
  }

  const items = driveVisibleItems();

  const gridBody = $('#driveGridBody');
  const listWrap = $('#driveListWrap');
  const isGrid = driveState.layout === 'grid' && driveState.view !== 'trash';
  if (gridBody) {
    gridBody.innerHTML = items.map(driveGridCardHtml).join('');
    gridBody.classList.toggle('hidden', !isGrid);
  }
  if (listWrap) listWrap.classList.toggle('hidden', isGrid);
  body.innerHTML = items.map(driveRowHtml).join('');

  const colorFilter = $('#driveColorFilter');
  if (colorFilter) colorFilter.innerHTML = driveState.view === 'trash' ? '' : driveColorFilterHtml();

  const selection = $('#driveSelection');
  if (selection) {
    selection.classList.toggle('hidden', driveState.selected.size === 0);
    const selCount = $('#driveSelCount');
    if (selCount) selCount.textContent = String(driveState.selected.size);
  }
  const selectAll = $('#driveSelectAll');
  if (selectAll) {
    const selectable = items.length > 0 && driveState.view !== 'trash';
    selectAll.disabled = !selectable;
    selectAll.checked = selectable && items.every((item) => driveState.selected.has(item.id));
    selectAll.indeterminate = !selectAll.checked && items.some((item) => driveState.selected.has(item.id));
  }

  const empty = $('#driveEmpty');
  if (empty) {
    empty.classList.toggle('hidden', driveState.loading || items.length > 0);
    empty.textContent = driveState.error
      ? driveState.error
      : driveState.view === 'trash'
        ? 'Trash is empty. Deleted files stay here for 30 days.'
        : driveState.searchQuery
          ? 'No items match your search.'
          : driveState.view === 'shared'
            ? 'Nothing has been shared with you yet.'
            : driveState.view === 'recent'
              ? 'Nothing has changed recently.'
              : driveState.query.trim()
                ? 'No items match that filter.'
                : 'No files here yet. Upload files or create a folder to begin.';
  }

  const hint = $('#driveHint');
  if (hint) hint.classList.toggle('hidden', driveState.view !== 'mine' || Boolean(driveState.searchQuery));
}

function driveCrumbsHtml() {
  if (driveState.view === 'shared') return '<span class="drive-crumb-current">Shared with me</span>';
  if (driveState.view === 'recent') return '<span class="drive-crumb-current">Recently updated</span>';
  if (driveState.view === 'trash') {
    return '<span class="drive-crumb-current">Trash · items are removed automatically after 30 days</span>';
  }
  if (driveState.searchQuery) {
    return `<span class="drive-crumb-current">Search results for “${esc(driveState.searchQuery)}”</span>`;
  }
  const parts = ['<button data-drive-action="nav" data-id="">All files</button>'];
  driveState.breadcrumb.forEach((step) => {
    parts.push('<span class="drive-crumb-sep">/</span>');
    parts.push(`<button data-drive-action="nav" data-id="${esc(step.id)}">${esc(step.name)}</button>`);
  });
  return parts.join('');
}

function driveRowHtml(item) {
  if (driveState.view === 'trash') return driveTrashRowHtml(item);
  const isFolder = item.type === 'folder';
  const canEdit = item.access === 'owner' || item.access === 'editor';
  const canDelete = item.access === 'owner';
  const showPath = driveState.view === 'shared' || driveState.view === 'recent' || Boolean(driveState.searchQuery);
  return `
    <tr>
      <td class="drive-check"><input type="checkbox" data-drive-select="${esc(item.id)}" ${driveState.selected.has(item.id) ? 'checked' : ''} aria-label="Select ${esc(item.name)}"></td>
      <td>
        <div class="drive-name">
          <span class="drive-icon ${isFolder ? 'folder' : ''}">${isFolder ? DRIVE_FOLDER_ICON : DRIVE_FILE_ICON}</span>
          <span class="drive-name-text">
            ${isFolder && item.folderColor ? `<i class="drive-folder-dot" style="background:${driveColorCss(item.folderColor)}"></i>` : ''}
            <button class="drive-open" data-drive-action="open" data-id="${esc(item.id)}">${esc(item.name)}</button>
            ${showPath ? `<small class="drive-path">${esc(item.path || '')}</small>` : ''}
          </span>
        </div>
      </td>
      <td><span class="pill ${driveVisibilityClass(item.visibility)}">${driveVisibilityLabel(item.visibility)}</span></td>
      <td>${esc(item.ownerName || item.owner)}</td>
      <td>${isFolder ? '—' : driveFmtSize(item.size)}</td>
      <td class="drive-when">${esc(driveFmtDate(item.updatedAt))}</td>
      <td class="drive-actions">
        ${driveIsEditable(item) && canEdit ? `<button class="btn sm" data-drive-action="edit" data-id="${esc(item.id)}">Edit</button>` : ''}
        ${isFolder ? '' : `<button class="btn sm" data-drive-action="download" data-id="${esc(item.id)}">Download</button>`}
        ${isFolder ? '' : `<button class="btn sm" data-drive-action="versions" data-id="${esc(item.id)}">History</button>`}
        ${isFolder && canEdit ? `<button class="btn sm" data-drive-action="color" data-id="${esc(item.id)}">Colour</button>` : ''}
        ${canEdit ? `<button class="btn sm" data-drive-action="perms" data-id="${esc(item.id)}">Access</button>` : ''}
        ${canEdit ? `<button class="btn sm" data-drive-action="rename" data-id="${esc(item.id)}">Rename</button>` : ''}
        ${canEdit ? `<button class="btn sm" data-drive-action="move" data-id="${esc(item.id)}">Move</button>` : ''}
        ${canDelete ? `<button class="btn sm danger" data-drive-action="delete" data-id="${esc(item.id)}">Delete</button>` : ''}
      </td>
    </tr>`;
}

/* Google Drive 風格網格卡片：大圖示 + 類型標籤 + 名稱 + metadata。 */
function driveGridCardHtml(item) {
  const isFolder = item.type === 'folder';
  const type = driveTypeInfo(item);
  const colorClass = item.folderColor ? `fc-${esc(item.folderColor)}` : '';
  const canEdit = item.access === 'owner' || item.access === 'editor';
  const canDelete = item.access === 'owner';
  const selected = driveState.selected.has(item.id);
  const showPath = driveState.view === 'shared' || driveState.view === 'recent' || Boolean(driveState.searchQuery);

  return `
    <article class="drive-card-item ${selected ? 'selected' : ''} ${colorClass}" data-id="${esc(item.id)}">
      <div class="drive-card-top">
        <label class="drive-card-check">
          <input type="checkbox" data-drive-select="${esc(item.id)}" ${selected ? 'checked' : ''} aria-label="Select ${esc(item.name)}">
        </label>
        <span class="drive-card-type type-${type.cls}">${isFolder ? DRIVE_FOLDER_ICON : type.label}</span>
      </div>
      <button class="drive-card-name" data-drive-action="open" data-id="${esc(item.id)}">${esc(item.name)}</button>
      ${showPath ? `<small class="drive-card-path">${esc(item.path || '')}</small>` : ''}
      <div class="drive-card-meta">
        <span>${esc(driveFmtDate(item.updatedAt))}</span>
        ${isFolder ? '' : `<span>· ${driveFmtSize(item.size)}</span>`}
      </div>
      <div class="drive-card-actions">
        ${driveIsEditable(item) && canEdit ? `<button class="icon-btn sm" data-drive-action="edit" data-id="${esc(item.id)}" title="Edit"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4l10-10-4-4L4 16z"/><path d="M14 6l4 4"/></svg></button>` : ''}
        ${isFolder && canEdit ? `<button class="icon-btn sm" data-drive-action="color" data-id="${esc(item.id)}" title="Label color"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><path d="M12 4v8l5 3"/></svg></button>` : ''}
        ${canDelete ? `<button class="icon-btn sm danger" data-drive-action="delete" data-id="${esc(item.id)}" title="Delete"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg></button>` : ''}
      </div>
    </article>`;
}

function driveColorCss(id) {
  const match = DRIVE_FOLDER_COLORS.find((entry) => entry.id === id);
  return match ? match.css : 'var(--muted)';
}

function driveColorFilterHtml() {
  const colors = DRIVE_FOLDER_COLORS.map((c) => {
    const active = driveState.colorFilter === c.id;
    return `<button class="drive-color-chip ${active ? 'active' : ''}" data-drive-action="filter-color" data-color="${c.id}"
      title="Filter: ${c.label}" style="--chip: ${c.css}"></button>`;
  }).join('');
  return `<button class="drive-color-chip clear ${driveState.colorFilter ? 'active' : ''}" data-drive-action="filter-color" data-color="" title="Clear filter">✕</button>${colors}`;
}

function driveTrashRowHtml(item) {
  const isFolder = item.type === 'folder';
  return `
    <tr>
      <td class="drive-check"></td>
      <td>
        <div class="drive-name">
          <span class="drive-icon ${isFolder ? 'folder' : ''}">${isFolder ? DRIVE_FOLDER_ICON : DRIVE_FILE_ICON}</span>
          <span class="drive-name-text">
            <span class="drive-open drive-open-static">${esc(item.name)}</span>
            <small class="drive-path">${esc(item.path || '')}</small>
          </span>
        </div>
      </td>
      <td><span class="pill muted">In trash</span></td>
      <td>${esc(item.ownerName || item.owner)}</td>
      <td>${isFolder ? '—' : driveFmtSize(item.size)}</td>
      <td class="drive-when">${esc(driveFmtDate(item.deletedAt))}</td>
      <td class="drive-actions">
        <button class="btn sm" data-drive-action="restore" data-id="${esc(item.id)}">Restore</button>
        <button class="btn sm danger" data-drive-action="purge" data-id="${esc(item.id)}">Delete forever</button>
      </td>
    </tr>`;
}

/* ------------------------------------------------------------------ */
/* Uploads                                                             */
/* ------------------------------------------------------------------ */

async function driveUploadOne(file, parentId) {
  const url = apiUrl(`/api/drive/upload?parentId=${encodeURIComponent(parentId || '')}&name=${encodeURIComponent(file.name)}`);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${app.token || ''}`,
      'Content-Type': 'application/octet-stream'
    },
    body: file
  });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok || data.ok === false) throw new Error(data.error || `Upload failed (${res.status})`);
  return data.node;
}

async function driveUploadFiles(files, parentId) {
  let done = 0;
  for (const file of files) {
    toast(`Uploading ${done + 1}/${files.length}: ${file.name}`);
    try {
      await driveUploadOne(file, parentId);
      done += 1;
    } catch (e) {
      toast(`${file.name}: ${e.message}`, true);
    }
  }
  if (done) toast(`${done} file${done === 1 ? '' : 's'} uploaded`);
  await driveLoad();
}

/* 整資料夾上傳：先按深度建立資料夾鏈，再把檔案各自放進對應目錄。 */
async function driveUploadFolder(files, parentId) {
  const entries = files.map((file) => {
    const relative = String(file.webkitRelativePath || file.name);
    const parts = relative.split('/');
    parts.pop();
    return { file, dir: parts.join('/') };
  });

  const dirs = [...new Set(entries.map((entry) => entry.dir).filter(Boolean))]
    .sort((a, b) => a.split('/').length - b.split('/').length);

  const folderIds = new Map([['', parentId]]);
  let created = 0;
  for (const dir of dirs) {
    const parts = dir.split('/');
    const name = parts.pop();
    const parentPath = parts.join('/');
    const parent = folderIds.has(parentPath) ? folderIds.get(parentPath) : parentId;
    try {
      const data = await api('/api/drive/folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parentId: parent, name })
      });
      folderIds.set(dir, data.node.id);
      created += 1;
    } catch (e) {
      toast(`${dir}: ${e.message}`, true);
      folderIds.set(dir, parent);
    }
  }

  let done = 0;
  for (const entry of entries) {
    const target = folderIds.has(entry.dir) ? folderIds.get(entry.dir) : parentId;
    toast(`Uploading ${done + 1}/${entries.length}: ${entry.file.name}`);
    try {
      await driveUploadOne(entry.file, target);
      done += 1;
    } catch (e) {
      toast(`${entry.file.name}: ${e.message}`, true);
    }
  }
  if (done) {
    toast(`${done} file${done === 1 ? '' : 's'} uploaded into ${created} new folder${created === 1 ? '' : 's'}`);
  }
  await driveLoad();
}

/* ------------------------------------------------------------------ */
/* Modals: new folder / rename / move / access                         */
/* ------------------------------------------------------------------ */

function openDriveNewFolder() {
  openModal(`
    <h2>New folder</h2>
    <p class="sub">${esc(driveState.breadcrumb.length ? driveState.breadcrumb.map((s) => s.name).join(' / ') : 'All files')}</p>
    <label class="field">Folder name
      <input type="text" id="driveFolderName" maxlength="100" placeholder="e.g. Water reports" autocomplete="off">
    </label>
    <div class="actions">
      <button class="btn" data-close>Cancel</button>
      <button class="btn primary" data-drive-action="create-folder">Create</button>
    </div>
  `);
  setTimeout(() => { const el = $('#driveFolderName'); if (el) el.focus(); }, 30);
}

function openDriveRename(item) {
  openModal(`
    <h2>Rename</h2>
    <p class="sub">${esc(item.name)}</p>
    <label class="field">New name
      <input type="text" id="driveRenameName" maxlength="100" value="${esc(item.name)}" autocomplete="off">
    </label>
    <div class="actions">
      <button class="btn" data-close>Cancel</button>
      <button class="btn primary" data-drive-action="rename-save" data-id="${esc(item.id)}">Save</button>
    </div>
  `);
  setTimeout(() => {
    const el = $('#driveRenameName');
    if (el) { el.focus(); el.select(); }
  }, 30);
}

async function openDriveMove(item) {
  let folders = [];
  try {
    const data = await api(`/api/drive/folders?exclude=${encodeURIComponent(item.id)}`);
    folders = Array.isArray(data.folders) ? data.folders.filter((f) => f.id !== item.parentId) : [];
  } catch (e) {
    toast(e.message, true);
    return;
  }
  openModal(`
    <h2>Move</h2>
    <p class="sub">${esc(item.name)}</p>
    <label class="field">Destination folder
      <select id="driveMoveTarget">
        <option value="">All files (root)</option>
        ${folders.map((folder) => `<option value="${esc(folder.id)}">${esc(folder.path)}</option>`).join('')}
      </select>
    </label>
    <p class="field-hint">Only folders you can edit are listed.</p>
    <div class="actions">
      <button class="btn" data-close>Cancel</button>
      <button class="btn primary" data-drive-action="move-save" data-id="${esc(item.id)}">Move</button>
    </div>
  `);
}

/* 資料夾上色標籤：Google Drive 風格的顏色選擇器。 */
function openDriveColor(item) {
  if (!item) return;
  const current = item.folderColor || '';
  openModal(`
    <h2>Label color</h2>
    <p class="sub">${esc(item.name)}</p>
    <div class="drive-color-picker">
      ${DRIVE_FOLDER_COLORS.map((c) => `
        <button class="drive-color-option ${current === c.id ? 'active' : ''}" data-drive-action="color-save" data-id="${esc(item.id)}" data-color="${c.id}"
          title="${c.label}" style="background: ${c.css}">
          ${current === c.id ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5L20 7"/></svg>' : ''}
        </button>
      `).join('')}
      <button class="drive-color-option none ${!current ? 'active' : ''}" data-drive-action="color-save" data-id="${esc(item.id)}" data-color="" title="No color">
        <span class="drive-color-none-line"></span>
      </button>
    </div>
    <p class="field-hint">Colors help members visually group folders at a glance.</p>
    <div class="actions">
      <button class="btn" data-close>Close</button>
    </div>
  `);
}

async function driveColorSave(id, color) {
  try {
    await api(`/api/drive/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderColor: color || null })
    });
    closeModal();
    toast(color ? 'Color applied' : 'Color removed');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

function openDrivePermission(item) {
  drivePermDraft = {
    id: item.id,
    name: item.name,
    type: item.type,
    owner: item.owner,
    visibility: item.visibility || 'private',
    members: (item.members || []).map((m) => ({ email: m.email, name: m.name || m.email, role: m.role }))
  };
  openModal(drivePermissionHtml());
  setTimeout(() => { const el = $('#driveMemberEmail'); if (el) el.focus(); }, 30);
}

function drivePermissionHtml() {
  const draft = drivePermDraft;
  const options = [
    ['private', 'Private', 'Only you and administrators can open it.'],
    ['restricted', 'Specific people', 'Inherits access from the folder above, plus the people listed below.'],
    ['public', 'Anyone signed in', 'Every signed-in member can view it.']
  ];
  return `
    <h2>Manage access</h2>
    <p class="sub">${esc(draft.name)}</p>
    <div class="drive-vis">
      ${options.map(([value, label, hint]) => `
        <label class="drive-vis-opt">
          <input type="radio" name="driveVisibility" value="${value}" ${draft.visibility === value ? 'checked' : ''}>
          <span><b>${label}</b><small>${hint}</small></span>
        </label>`).join('')}
    </div>
    <div id="driveMembersBlock" class="${draft.visibility === 'private' ? 'hidden' : ''}">
      <h3 class="drive-perm-title">People with access</h3>
      <div id="driveMemberRows">${driveMemberRowsHtml()}</div>
      <div class="drive-member-add">
        <input type="email" id="driveMemberEmail" placeholder="name@school.edu" autocomplete="off">
        <select id="driveMemberRole" aria-label="Role">
          <option value="viewer">Viewer</option>
          <option value="editor">Editor</option>
        </select>
        <button class="btn" data-drive-action="member-add">Add</button>
      </div>
      <p class="field-hint">Viewers can open and download. Editors can also upload, rename and move items in a folder.</p>
    </div>
    <div class="actions">
      ${draft.type === 'file' ? `<button class="btn" data-drive-action="copy-link" data-id="${esc(draft.id)}">Copy link</button>` : ''}
      <button class="btn" data-close>Cancel</button>
      <button class="btn primary" data-drive-action="perms-save">Save</button>
    </div>
  `;
}

function driveMemberRowsHtml() {
  const draft = drivePermDraft;
  if (!draft.members.length) return '<p class="empty">No one else has access yet.</p>';
  return draft.members.map((member, index) => `
    <div class="drive-member-row">
      <span class="drive-member-who">
        <b>${esc(member.name)}</b>
        <small>${esc(member.email)}</small>
      </span>
      <select data-drive-member-role="${index}" aria-label="Role">
        <option value="viewer" ${member.role === 'viewer' ? 'selected' : ''}>Viewer</option>
        <option value="editor" ${member.role === 'editor' ? 'selected' : ''}>Editor</option>
      </select>
      <button class="btn sm danger" data-drive-action="member-remove" data-index="${index}">Remove</button>
    </div>`).join('');
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

async function driveOpenItem(item) {
  if (!item) return;
  if (item.type === 'folder') {
    driveState.view = 'mine';
    driveState.query = '';
    driveState.searchQuery = '';
    driveState.parentId = item.id;
    renderDrive();
    return;
  }
  const url = apiUrl(`/api/drive/${encodeURIComponent(item.id)}/download?inline=1&token=${encodeURIComponent(app.token || '')}`);
  const mime = String(item.mime || '');
  const type = driveTypeInfo(item);

  if (type.cls === 'img' || /^image\//.test(mime)) {
    drivePreviewImage(item, url);
    return;
  }
  if (type.cls === 'video' || /^video\//.test(mime)) {
    drivePreviewVideo(item, url);
    return;
  }
  if (type.cls === 'audio' || /^audio\//.test(mime)) {
    drivePreviewAudio(item, url);
    return;
  }
  if (type.cls === 'pdf' || mime === 'application/pdf') {
    drivePreviewPdf(item, url);
    return;
  }
  if (type.cls === 'sheet' || /\.xlsx?$|\.csv$/i.test(item.name || '')) {
    drivePreviewDocument(item);
    return;
  }
  if (type.cls === 'doc' || type.cls === 'slide' || /\.(docx?|pptx?)$/i.test(item.name || '')) {
    drivePreviewDocument(item);
    return;
  }
  if (type.cls === 'text' || /^text\/|json|markdown/.test(mime) || /\.txt$|\.md$|\.json$|\.csv$/i.test(item.name || '')) {
    drivePreviewText(item, url);
    return;
  }
  window.open(url, '_blank', 'noopener');
}

function drivePreviewImage(item, url) {
  openModal(`
    <h2>Preview</h2>
    <p class="sub">${esc(item.name)}</p>
    <div class="drive-preview"><img src="${esc(url)}" alt="${esc(item.name)}"></div>
    <div class="actions">
      <button class="btn" data-drive-action="download" data-id="${esc(item.id)}">Download</button>
      <button class="btn primary" data-close>Close</button>
    </div>
  `);
}

function drivePreviewPdf(item, url) {
  openModal(`
    <h2>Preview</h2>
    <p class="sub">${esc(item.name)}</p>
    <div class="drive-preview"><iframe src="${esc(url)}" title="${esc(item.name)}"></iframe></div>
    <div class="actions">
      <button class="btn" data-drive-action="download" data-id="${esc(item.id)}">Download</button>
      <button class="btn primary" data-close>Close</button>
    </div>
  `);
}

async function drivePreviewText(item, url) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Preview failed (${res.status})`);
    const text = await res.text();
    openModal(`
      <h2>Preview</h2>
      <p class="sub">${esc(item.name)}</p>
      <pre class="drive-preview-text">${esc(text.slice(0, 20000))}</pre>
      <div class="actions">
        ${driveCanEdit(item) && driveIsEditable(item) ? `<button class="btn" data-drive-action="edit" data-id="${esc(item.id)}">Edit</button>` : ''}
        <button class="btn" data-drive-action="download" data-id="${esc(item.id)}">Download</button>
        <button class="btn primary" data-close>Close</button>
      </div>
    `);
  } catch (e) {
    toast(e.message, true);
  }
}

function drivePreviewVideo(item, url) {
  openModal(`
    <h2>Preview</h2>
    <p class="sub">${esc(item.name)}</p>
    <div class="drive-preview"><video controls playsinline preload="metadata" src="${esc(url)}"></video></div>
    <div class="actions">
      <button class="btn" data-drive-action="download" data-id="${esc(item.id)}">Download</button>
      <button class="btn primary" data-close>Close</button>
    </div>
  `);
}

function drivePreviewAudio(item, url) {
  openModal(`
    <h2>Preview</h2>
    <p class="sub">${esc(item.name)}</p>
    <div class="drive-preview drive-preview-audio">
      <div class="drive-audio-icon">
        <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
      </div>
      <audio controls preload="metadata" src="${esc(url)}"></audio>
    </div>
    <div class="actions">
      <button class="btn" data-drive-action="download" data-id="${esc(item.id)}">Download</button>
      <button class="btn primary" data-close>Close</button>
    </div>
  `);
}

/* Word / Excel / PowerPoint 由伺服器解壓抽取內容（唔靠外部 CDN），
   拎到結構化資料後喺彈窗入面用原生 HTML 呈現。 */
async function drivePreviewDocument(item) {
  openModal(`
    <h2>Preview</h2>
    <p class="sub">${esc(item.name)}</p>
    <p class="empty" id="driveDocLoading">Loading preview…</p>
    <div class="actions">
      <button class="btn" data-drive-action="download" data-id="${esc(item.id)}">Download</button>
      <button class="btn primary" data-close>Close</button>
    </div>
  `);
  try {
    const data = await api(`/api/drive/${encodeURIComponent(item.id)}/preview`);
    const sheetHtml = (sheets) => sheets.map((sheet) => `
      <h3 class="drive-doc-heading">${esc(sheet.name)}</h3>
      <div class="drive-preview-sheet">
        <table>
          <tbody>${sheet.rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </div>`).join('');
    const bodyHtml =
      data.kind === 'sheet' ? sheetHtml(data.sheets || [])
        : data.kind === 'doc' ? `<div class="drive-preview-doc">${(data.paragraphs || []).map((p) => `<p>${esc(p)}</p>`).join('')}</div>`
          : data.kind === 'slides' ? `<div class="drive-preview-doc">${(data.slides || []).map((slide) => `
              <div class="drive-slide">
                <span class="drive-slide-no">${slide.index}</span>
                <div>${(slide.lines || []).map((line) => `<p>${esc(line)}</p>`).join('') || '<p class="muted">No text on this slide</p>'}</div>
              </div>`).join('')}</div>`
            : `<pre class="drive-preview-text">${esc(data.text || '')}</pre>`;
    openModal(`
      <h2>Preview</h2>
      <p class="sub">${esc(item.name)}</p>
      ${bodyHtml}
      <div class="actions">
        <button class="btn" data-drive-action="download" data-id="${esc(item.id)}">Download</button>
        <button class="btn primary" data-close>Close</button>
      </div>
    `);
  } catch (e) {
    openModal(`
      <h2>Preview</h2>
      <p class="sub">${esc(item.name)}</p>
      <p class="empty">${esc(e.message || 'Preview is not available for this file.')}</p>
      <div class="actions">
        <button class="btn" data-drive-action="download" data-id="${esc(item.id)}">Download</button>
        <button class="btn primary" data-close>Close</button>
      </div>
    `);
  }
}

function driveDownloadItem(item) {
  if (!item) return;
  const url = apiUrl(`/api/drive/${encodeURIComponent(item.id)}/download?download=1&token=${encodeURIComponent(app.token || '')}`);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = item.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function driveAskDelete(item) {
  if (!item) return;
  openModal(`
    <h2>Move to trash</h2>
    <p class="sub">${esc(item.name)}</p>
    <p>${item.type === 'folder'
      ? 'This folder and everything inside it will leave everyone’s view. You can restore it from the trash for 30 days.'
      : 'This file will leave everyone’s view. You can restore it from the trash for 30 days.'}</p>
    <div class="actions">
      <button class="btn" data-close>Cancel</button>
      <button class="btn danger" data-drive-action="delete-confirm" data-id="${esc(item.id)}">Move to trash</button>
    </div>
  `);
}

async function driveCreateFolder() {
  const input = $('#driveFolderName');
  const name = input ? input.value.trim() : '';
  if (!name) {
    toast('Enter a folder name', true);
    return;
  }
  try {
    await api('/api/drive/folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentId: driveState.parentId, name })
    });
    closeModal();
    toast('Folder created');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

async function driveRenameSave(id) {
  const item = driveItemById(id);
  const input = $('#driveRenameName');
  const name = input ? input.value.trim() : '';
  if (!item || !name) {
    toast('Enter a name', true);
    return;
  }
  try {
    await api(`/api/drive/${encodeURIComponent(item.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    closeModal();
    toast('Renamed');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

async function driveMoveSave(id) {
  const item = driveItemById(id);
  const select = $('#driveMoveTarget');
  if (!item || !select) return;
  try {
    await api(`/api/drive/${encodeURIComponent(item.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentId: select.value || null })
    });
    closeModal();
    toast('Moved');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

async function driveDeleteConfirm(id) {
  const item = driveItemById(id);
  if (!item) return;
  try {
    await api(`/api/drive/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
    closeModal();
    toast('Moved to trash');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

/* ------------------------------------------------------------------ */
/* Trash + versions                                                    */
/* ------------------------------------------------------------------ */

async function driveRestoreItem(id) {
  try {
    await api(`/api/drive/${encodeURIComponent(id)}/restore`, { method: 'POST' });
    toast('Restored');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

function driveAskPurge(item) {
  if (!item) return;
  openModal(`
    <h2>Delete permanently</h2>
    <p class="sub">${esc(item.name)}</p>
    <p>This cannot be undone. ${item.type === 'folder' ? 'The folder and everything inside it will be erased.' : 'The file and all its versions will be erased.'}</p>
    <div class="actions">
      <button class="btn" data-close>Cancel</button>
      <button class="btn danger" data-drive-action="purge-confirm" data-id="${esc(item.id)}">Delete forever</button>
    </div>
  `);
}

async function drivePurgeConfirm(id) {
  try {
    await api(`/api/drive/${encodeURIComponent(id)}?permanent=1`, { method: 'DELETE' });
    closeModal();
    toast('Deleted permanently');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

async function openDriveVersions(item) {
  if (!item) return;
  try {
    const data = await api(`/api/drive/${encodeURIComponent(item.id)}/versions`);
    driveVersionDraft = {
      item,
      versions: Array.isArray(data.versions) ? data.versions : [],
      canEdit: item.access === 'owner' || item.access === 'editor'
    };
    openModal(driveVersionsHtml());
  } catch (e) {
    toast(e.message, true);
  }
}

function driveVersionsHtml() {
  const draft = driveVersionDraft;
  const rows = draft.versions.map((version) => `
    <div class="drive-version-row">
      <span class="drive-version-who">
        <b>${version.current ? 'Current version' : `Version ${esc(String(version.id).slice(0, 4))}`}</b>
        <small>${esc(driveFmtDate(version.at))} · ${esc(driveFmtSize(version.size))}${version.by ? ` · ${esc(version.by)}` : ''}</small>
      </span>
      <span class="drive-version-actions">
        <button class="btn sm" data-drive-action="version-download" data-id="${esc(draft.item.id)}" data-version="${esc(version.id)}">Download</button>
        ${!version.current && draft.canEdit
          ? `<button class="btn sm" data-drive-action="version-restore" data-id="${esc(draft.item.id)}" data-version="${esc(version.id)}">Restore</button>`
          : ''}
      </span>
    </div>`).join('');
  return `
    <h2>Version history</h2>
    <p class="sub">${esc(draft.item.name)}</p>
    <div class="drive-version-list">${rows}</div>
    <p class="field-hint">The last 10 versions are kept. Restoring an older version saves the current one as a new version.</p>
    <input type="file" id="driveVersionFile" class="hidden">
    <div class="actions">
      ${draft.canEdit ? '<button class="btn" data-drive-action="version-upload">Upload new version</button>' : ''}
      <button class="btn primary" data-close>Close</button>
    </div>
  `;
}

async function driveUploadVersion(file) {
  const draft = driveVersionDraft;
  if (!draft || !file) return;
  try {
    const res = await fetch(apiUrl(`/api/drive/${encodeURIComponent(draft.item.id)}/versions`), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${app.token || ''}`,
        'Content-Type': 'application/octet-stream'
      },
      body: file
    });
    let data = {};
    try { data = await res.json(); } catch { data = {}; }
    if (!res.ok || data.ok === false) throw new Error(data.error || `Upload failed (${res.status})`);
    driveVersionDraft = { ...draft, versions: Array.isArray(data.versions) ? data.versions : [] };
    openModal(driveVersionsHtml());
    toast('New version saved');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

async function driveRestoreVersion(id, versionId) {
  try {
    await api(`/api/drive/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/restore`, { method: 'POST' });
    closeModal();
    toast('Version restored');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

function driveDownloadVersion(id, versionId) {
  if (!id || !versionId) return;
  const url = apiUrl(`/api/drive/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/download?token=${encodeURIComponent(app.token || '')}`);
  const anchor = document.createElement('a');
  anchor.href = url;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function driveMemberAdd() {
  if (!drivePermDraft) return;
  const emailInput = $('#driveMemberEmail');
  const roleSelect = $('#driveMemberRole');
  const email = emailInput ? emailInput.value.trim().toLowerCase() : '';
  const role = roleSelect ? roleSelect.value : 'viewer';
  if (!email) {
    toast('Enter an email address', true);
    return;
  }
  if (email === String(drivePermDraft.owner || '').toLowerCase()) {
    toast('The owner already has full access', true);
    return;
  }
  if (drivePermDraft.members.some((m) => m.email.toLowerCase() === email)) {
    toast('That person is already on the list', true);
    return;
  }
  drivePermDraft.members.push({ email, name: email, role });
  if (emailInput) emailInput.value = '';
  const rows = $('#driveMemberRows');
  if (rows) rows.innerHTML = driveMemberRowsHtml();
}

async function drivePermissionSave() {
  if (!drivePermDraft) return;
  try {
    await api(`/api/drive/${encodeURIComponent(drivePermDraft.id)}/permission`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        visibility: drivePermDraft.visibility,
        members: drivePermDraft.members.map((m) => ({ email: m.email, role: m.role }))
      })
    });
    closeModal();
    toast('Access updated');
    await driveLoad();
  } catch (e) {
    toast(e.message, true);
  }
}

async function driveCopyLink(id) {
  const item = driveItemById(id);
  if (!item) return;
  try {
    const data = await api(`/api/drive/${encodeURIComponent(item.id)}/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const url = new URL(apiUrl(data.url), window.location.origin).href;
    let copied = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch { copied = false; }
    }
    if (copied) {
      toast(data.public
        ? 'Share link copied'
        : 'Link copied — set access to "Anyone signed in" before sharing it');
    } else {
      window.prompt('Copy this link', url);
    }
  } catch (e) {
    toast(e.message, true);
  }
}

/* ------------------------------------------------------------------ */
/* Bulk actions（多選）                                                */
/* ------------------------------------------------------------------ */

async function openDriveBulkMove() {
  const ids = [...driveState.selected];
  if (!ids.length) return;
  let folders = [];
  try {
    const data = await api(`/api/drive/folders?exclude=${encodeURIComponent(ids.join(','))}`);
    folders = Array.isArray(data.folders) ? data.folders.filter((folder) => !ids.includes(folder.id)) : [];
  } catch (e) {
    toast(e.message, true);
    return;
  }
  openModal(`
    <h2>Move ${ids.length} item${ids.length === 1 ? '' : 's'}</h2>
    <p class="sub">${ids.length} selected</p>
    <label class="field">Destination folder
      <select id="driveMoveTarget">
        <option value="">All files (root)</option>
        ${folders.map((folder) => `<option value="${esc(folder.id)}">${esc(folder.path)}</option>`).join('')}
      </select>
    </label>
    <p class="field-hint">Only folders you can edit are listed.</p>
    <div class="actions">
      <button class="btn" data-close>Cancel</button>
      <button class="btn primary" data-drive-action="bulk-move-save">Move</button>
    </div>
  `);
}

async function driveBulkMoveSave() {
  const ids = [...driveState.selected];
  const select = $('#driveMoveTarget');
  if (!ids.length || !select) return;
  const targetId = select.value || null;
  let failed = 0;
  for (const id of ids) {
    try {
      await api(`/api/drive/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parentId: targetId })
      });
    } catch {
      failed += 1;
    }
  }
  driveState.selected.clear();
  closeModal();
  toast(failed
    ? `${failed} item${failed === 1 ? '' : 's'} could not be moved`
    : `${ids.length} item${ids.length === 1 ? '' : 's'} moved`);
  await driveLoad();
}

function driveAskBulkDelete() {
  const ids = [...driveState.selected];
  if (!ids.length) return;
  openModal(`
    <h2>Move ${ids.length} item${ids.length === 1 ? '' : 's'} to trash</h2>
    <p class="sub">${ids.length} selected</p>
    <p>They leave everyone’s view and can be restored from the trash for 30 days.</p>
    <div class="actions">
      <button class="btn" data-close>Cancel</button>
      <button class="btn danger" data-drive-action="bulk-delete-confirm">Move to trash</button>
    </div>
  `);
}

async function driveBulkDeleteConfirm() {
  const ids = [...driveState.selected];
  if (!ids.length) return;
  let failed = 0;
  for (const id of ids) {
    try {
      await api(`/api/drive/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      failed += 1;
    }
  }
  driveState.selected.clear();
  closeModal();
  toast(failed
    ? `${failed} item${failed === 1 ? '' : 's'} could not be moved to trash`
    : `${ids.length} item${ids.length === 1 ? '' : 's'} moved to trash`);
  await driveLoad();
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                        */
/* ------------------------------------------------------------------ */

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-drive-action]');
  if (!target) return;
  const action = target.dataset.driveAction;
  const id = target.dataset.id || '';
  const item = id ? driveItemById(id) : null;

  switch (action) {
    case 'view-mine':
      driveState.view = 'mine';
      driveState.parentId = null;
      driveState.query = '';
      driveState.searchQuery = '';
      driveState.selected.clear();
      renderDrive();
      break;
    case 'view-recent':
      driveState.view = 'recent';
      driveState.parentId = null;
      driveState.query = '';
      driveState.searchQuery = '';
      driveState.selected.clear();
      renderDrive();
      break;
    case 'view-shared':
      driveState.view = 'shared';
      driveState.parentId = null;
      driveState.query = '';
      driveState.searchQuery = '';
      driveState.selected.clear();
      renderDrive();
      break;
    case 'view-trash':
      driveState.view = 'trash';
      driveState.parentId = null;
      driveState.query = '';
      driveState.searchQuery = '';
      driveState.selected.clear();
      renderDrive();
      break;
    case 'nav':
      driveState.query = '';
      driveState.searchQuery = '';
      driveState.selected.clear();
      driveLoad(id || null);
      break;
    case 'open':
      driveOpenItem(item);
      break;
    case 'download':
      driveDownloadItem(item);
      break;
    case 'new-folder':
      openDriveNewFolder();
      break;
    case 'new-doc':
      openDriveDocTemplates();
      break;
    case 'new-doc-create':
      driveCreateDoc(target.dataset.tpl || '');
      break;
    case 'edit':
      if (item) openDriveEditor(item);
      break;
    case 'doc-mode':
      driveDocMode(target.dataset.mode || 'edit');
      break;
    case 'doc-save':
      driveSaveDoc(id);
      break;
    case 'upload-files': {
      if (driveState.view !== 'mine') { toast('Switch to My files to upload', true); break; }
      const input = $('#driveFiles');
      if (input) input.click();
      break;
    }
    case 'upload-folder': {
      if (driveState.view !== 'mine') { toast('Switch to My files to upload', true); break; }
      const input = $('#driveFolder');
      if (input) input.click();
      break;
    }
    case 'create-folder':
      driveCreateFolder();
      break;
    case 'rename':
      if (item) openDriveRename(item);
      break;
    case 'rename-save':
      driveRenameSave(id);
      break;
    case 'move':
      if (item) openDriveMove(item);
      break;
    case 'move-save':
      driveMoveSave(id);
      break;
    case 'delete':
      driveAskDelete(item);
      break;
    case 'delete-confirm':
      driveDeleteConfirm(id);
      break;
    case 'restore':
      if (item) driveRestoreItem(item.id);
      break;
    case 'purge':
      if (item) driveAskPurge(item);
      break;
    case 'purge-confirm':
      drivePurgeConfirm(id);
      break;
    case 'versions':
      if (item) openDriveVersions(item);
      break;
    case 'version-download':
      driveDownloadVersion(id, target.dataset.version);
      break;
    case 'version-restore':
      driveRestoreVersion(id, target.dataset.version);
      break;
    case 'version-upload': {
      const input = $('#driveVersionFile');
      if (input) input.click();
      break;
    }
    case 'bulk-move':
      openDriveBulkMove();
      break;
    case 'bulk-move-save':
      driveBulkMoveSave();
      break;
    case 'bulk-delete':
      driveAskBulkDelete();
      break;
    case 'bulk-delete-confirm':
      driveBulkDeleteConfirm();
      break;
    case 'bulk-clear':
      driveState.selected.clear();
      driveRenderRows();
      break;
    case 'perms':
      if (item) openDrivePermission(item);
      break;
    case 'perms-save':
      drivePermissionSave();
      break;
    case 'member-add':
      driveMemberAdd();
      break;
    case 'member-remove': {
      if (!drivePermDraft) break;
      const index = Number(target.dataset.index);
      if (Number.isInteger(index) && index >= 0) {
        drivePermDraft.members.splice(index, 1);
        const rows = $('#driveMemberRows');
        if (rows) rows.innerHTML = driveMemberRowsHtml();
      }
      break;
    }
    case 'copy-link':
      driveCopyLink(id);
      break;
    case 'layout-grid':
      driveState.layout = 'grid';
      localStorage.setItem('driveLayout', 'grid');
      driveRenderRows();
      break;
    case 'layout-list':
      driveState.layout = 'list';
      localStorage.setItem('driveLayout', 'list');
      driveRenderRows();
      break;
    case 'filter-color': {
      const color = target.dataset.color || '';
      driveState.colorFilter = color;
      driveRenderRows();
      break;
    }
    case 'color':
      if (item) openDriveColor(item);
      break;
    case 'color-save':
      driveColorSave(id, target.dataset.color || '');
      break;
    default:
      break;
  }
});

document.addEventListener('change', (event) => {
  if (event.target.id === 'driveSelectAll') {
    driveState.selected.clear();
    if (event.target.checked) {
      for (const item of driveVisibleItems()) driveState.selected.add(item.id);
    }
    driveRenderRows();
    return;
  }
  const rowSelect = event.target.closest('[data-drive-select]');
  if (rowSelect) {
    const id = rowSelect.dataset.driveSelect;
    if (rowSelect.checked) driveState.selected.add(id);
    else driveState.selected.delete(id);
    driveRenderRows();
    return;
  }
  const versionInput = event.target.closest('#driveVersionFile');
  if (versionInput) {
    const file = (versionInput.files || [])[0];
    versionInput.value = '';
    if (file) driveUploadVersion(file);
    return;
  }
  if (!drivePermDraft) return;
  const roleSelect = event.target.closest('[data-drive-member-role]');
  if (roleSelect) {
    const index = Number(roleSelect.dataset.driveMemberRole);
    if (drivePermDraft.members[index]) drivePermDraft.members[index].role = roleSelect.value;
    return;
  }
  const radio = event.target.closest('input[name="driveVisibility"]');
  if (radio) {
    drivePermDraft.visibility = radio.value;
    const block = $('#driveMembersBlock');
    if (block) block.classList.toggle('hidden', radio.value === 'private');
  }
});

/* ------------------------------------------------------------------ */
/* Multi-device sync（SSE）                                            */
/* ------------------------------------------------------------------ */

let driveSyncTimer = null;

/* 其他裝置改了硬碟 → 節流重載目前檢視；有對話框開啟時先不打擾。 */
function handleDriveRemoteUpdate(payload) {
  if (app.tab !== 'drive' || !app.user) return;
  if (driveState.loading) return;
  const modal = $('#modal');
  if (modal && !modal.classList.contains('hidden')) return;
  const rev = Number(payload && payload.rev);
  if (Number.isFinite(rev) && rev <= driveState.rev) return;
  clearTimeout(driveSyncTimer);
  driveSyncTimer = setTimeout(() => { driveLoad(); }, 300);
}
