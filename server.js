#!/usr/bin/env node
'use strict';

/**
 * Pearl Cultivation Society backend.
 *
 * Zero-dependency Node.js 20 server providing:
 *   - live tank telemetry relayed over Server-Sent Events
 *     (data comes from the ESP32 / Pi device link, never generated here)
 *   - remote pump start/stop forwarded to the device
 *   - student cards (class + class number), merged duty roster,
 *     attendance ranking, weekly water-quality analysis
 */

const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'db.json');
const MAX_BODY = 12 * 1024 * 1024;
const MAX_AVATAR = 400 * 1024;
const MAX_BADGE_ICON = 180 * 1024;
const EVENT_LIMIT = 60;
const OTA_LIMIT = 12;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const pad2 = (n) => String(n).padStart(2, '0');

function toDateStr(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function todayStr() {
  return toDateStr(new Date());
}

function addDays(date, days) {
  const copy = new Date(date.getTime());
  copy.setDate(copy.getDate() + days);
  return copy;
}

function dateStrOffset(days) {
  return toDateStr(addDays(new Date(), days));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function nowIso() {
  return new Date().toISOString();
}

function uid() {
  return crypto.randomBytes(5).toString('hex');
}

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text)
  });
  res.end(text);
}

function fail(res, status, message) {
  json(res, status, { ok: false, error: message });
}

/* ------------------------------------------------------------------ */
/* Test accounts + sessions                                            */
/* ------------------------------------------------------------------ */

/* Scrypt password hashing (bcrypt-equivalent, built into Node — no deps). */
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

/* 分享用臨時密碼：去掉易混淆字元（I/O/0/1），10 位。 */
function tempPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (let i = 0; i < 10; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

function hashPassword(plain) {  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(plain), salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

/* 管理員需要能代用戶查回密碼（用戶已明確同意）：除 scrypt 雜湊外，
   另存一份 AES-256-GCM 可還原副本。金鑰在 DATA_DIR/.secret（0600，首次啟動生成）。
   登入驗證仍然只用雜湊；副本只用於老師在後台查看／告知學生。 */
const SECRET_FILE = path.join(DATA_DIR, '.secret');
let secretKeyCache = null;

function secretKey() {
  if (secretKeyCache) return secretKeyCache;
  try {
    const stored = Buffer.from(fs.readFileSync(SECRET_FILE, 'utf8').trim(), 'base64');
    if (stored.length === 32) {
      secretKeyCache = stored;
      return stored;
    }
  } catch { /* first boot — generate below */ }
  const key = crypto.randomBytes(32);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SECRET_FILE, key.toString('base64'), { mode: 0o600 });
  } catch (error) {
    console.error('[secret] could not persist the encryption key:', error.message);
  }
  secretKeyCache = key;
  return key;
}

function sealPassword(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const body = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${body.toString('base64')}`;
}

function openPassword(blob) {
  try {
    const parts = String(blob || '').split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(parts[1], 'base64'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function verifyPassword(plain, stored) {
  const text = String(stored == null ? '' : stored);
  if (text.startsWith('scrypt$')) {
    const parts = text.split('$');
    if (parts.length !== 6) return { ok: false, needsUpgrade: false };
    try {
      const salt = Buffer.from(parts[4], 'base64');
      const expected = Buffer.from(parts[5], 'base64');
      const actual = crypto.scryptSync(String(plain), salt, expected.length, {
        N: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3])
      });
      return {
        ok: expected.length === actual.length && crypto.timingSafeEqual(expected, actual),
        needsUpgrade: false
      };
    } catch {
      return { ok: false, needsUpgrade: false };
    }
  }
  /* Legacy plaintext (old store / first boot) — upgrade on next login. */
  const ok = text === String(plain);
  return { ok, needsUpgrade: ok };
}

/* 帳號來自環境變數，程式碼不再內建示範帳號：
 *   ADMIN_EMAIL / ADMIN_PASSWORD（必需）、ADMIN_NAME、ADMIN_ROLE
 * 未設定 = 無法登入（避免用預設密碼上線）。 */
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '');
const ADMIN_NAME = String(process.env.ADMIN_NAME || 'Administrator');
const ADMIN_ROLE = String(process.env.ADMIN_ROLE || 'teacher');

const USERS = [];
if (ADMIN_EMAIL && ADMIN_PASSWORD) {
  USERS.push({
    email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME,
    role: ADMIN_ROLE, avatar: null
  });
}

/* Keep seed passwords hashed in memory; persisted overrides are hashed too. */
for (const seedUser of USERS) {
  if (!String(seedUser.password).startsWith('scrypt$')) {
    seedUser.password = hashPassword(seedUser.password);
  }
}

/*
 * 帳號來源有兩處：
 *   1. 環境變數的內建管理員（ADMIN_EMAIL / ADMIN_PASSWORD），不可刪除。
 *   2. db.accounts — 由管理頁建立的帳號，可增刪改。
 * 兩者在 accountByEmail() 合流，密碼覆寫仍優先看 db.userPasswords。
 */
const ACCOUNT_ROLES = ['teacher', 'chairperson', 'student'];

function allAccounts() {
  const list = USERS.map((u) => ({
    email: u.email, name: u.name, role: u.role, password: u.password,
    builtin: true,
    createdAt: (db.builtinAdmin && db.builtinAdmin.createdAt) || null,
    lastLoginAt: (db.builtinAdmin && db.builtinAdmin.lastLoginAt) || null
  }));
  for (const a of db.accounts || []) {
    list.push({
      email: a.email, name: a.name, role: a.role, password: a.password,
      builtin: false, createdAt: a.createdAt || null, lastLoginAt: a.lastLoginAt || null
    });
  }
  return list;
}

function accountByEmail(email) {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return null;
  return allAccounts().find((a) => a.email.toLowerCase() === key) || null;
}

function effectivePassword(account) {
  const key = account.email.toLowerCase();
  if (db.userPasswords && db.userPasswords[key] !== undefined) return db.userPasswords[key];
  return account.password;
}

function avatarPolicyOf(email) {
  const key = String(email || '').toLowerCase();
  return db.avatarPolicies && db.avatarPolicies[key] === 'locked' ? 'locked' : 'self';
}

function mustChangeAvatarOf(email) {
  const key = String(email || '').toLowerCase();
  return Boolean(db.forceAvatars && db.forceAvatars[key]);
}

/*
 * 帳戶的班級／學號：兩層設計 —— 帳戶本身可以獨立填班級／學號（可留空），
 * 亦可以綁定一張學生卡（uid），綁定後空白欄位自動跟學生卡同步。
 * 老師本身都可能同時係學生，所以兩層並存，唔會互相覆蓋。
 */
function profileOf(email) {
  const key = String(email || '').toLowerCase();
  const raw = (db.userProfiles && db.userProfiles[key]) || {};
  const rawUid = raw.studentUid === null || raw.studentUid === undefined || raw.studentUid === ''
    ? null : Number(raw.studentUid);
  const student = rawUid ? db.students.find((s) => Number(s.uid) === rawUid) || null : null;
  return {
    className: String(raw.className || (student && student.className) || '').slice(0, 12),
    classNo: String(raw.classNo || (student && student.classNo) || '').slice(0, 8),
    studentUid: student ? Number(student.uid) : null,
    studentName: student ? student.name : null
  };
}

/* 驗證並寫入班級／學號；undefined = 保持原值，null / '' = 清空。 */
function applyProfilePatch(email, body) {
  const key = String(email || '').toLowerCase();
  db.userProfiles = db.userProfiles || {};
  const current = db.userProfiles[key] || {};
  const next = {
    className: current.className || '',
    classNo: current.classNo || '',
    studentUid: current.studentUid === undefined ? null : current.studentUid
  };

  const clean = (value, max) => String(value === null || value === undefined ? '' : value).trim().slice(0, max);
  if (body.className !== undefined) next.className = clean(body.className, 12);
  if (body.classNo !== undefined) next.classNo = clean(body.classNo, 8);

  if (body.studentUid !== undefined) {
    if (body.studentUid === null || String(body.studentUid).trim() === '') {
      next.studentUid = null;
    } else {
      const target = db.students.find((s) => String(s.uid) === String(body.studentUid).trim());
      if (!target) {
        const err = new Error('That card UID is not registered as a student');
        err.status = 400;
        throw err;
      }
      next.studentUid = Number(target.uid);
    }
  }

  db.userProfiles[key] = next;
  return profileOf(key);
}

/* 學生可否自己改班級（後台開關）；關閉時改動要老師批准。 */
function classSelfEditEnabled() {
  return Boolean(db.settings && db.settings.classSelfEdit);
}

/* 該帳戶是否有待批的班級修改申請。 */
function pendingClassRequestOf(email) {
  const key = String(email || '').toLowerCase();
  return (db.classRequests || []).find((r) => r.email === key && r.status === 'pending') || null;
}

/* 帳戶對應的學生卡 uid；未綁定就冇資格簽到或玩遊戲。 */
function memberUidOf(user) {
  if (!user) return null;
  return profileOf(user.email).studentUid || null;
}

function accountRecordOf(email) {
  const key = String(email || '').toLowerCase();
  return (db.accounts || []).find((a) => a.email === key) || null;
}

/* 只供老師查看的可還原密碼；舊帳號尚未建立副本時回 null。 */
function storedPasswordOf(email) {
  const blob = db.accountSecrets && db.accountSecrets[String(email || '').toLowerCase()];
  return blob ? openPassword(blob) : null;
}

function mustChangePasswordOf(email) {
  const record = accountRecordOf(email);
  return Boolean(record && record.mustChangePassword);
}

/* 內建管理員不列入 PENDING；資料庫帳號看 firstLoginAt。 */
function hasLoggedInOf(email) {
  const record = accountRecordOf(email);
  if (!record) return true;
  return Boolean(record.firstLoginAt);
}

/* 設定／更換密碼：雜湊 + 可還原副本（+ 需要時遞增版本踢掉舊 token）。 */
function setAccountPassword(email, plain, options = {}) {
  const key = String(email || '').toLowerCase();
  db.userPasswords = db.userPasswords || {};
  db.userPasswords[key] = hashPassword(plain);
  db.accountSecrets = db.accountSecrets || {};
  db.accountSecrets[key] = sealPassword(plain);
  if (options.bumpVersion !== false) {
    db.passwordVersions = db.passwordVersions || {};
    db.passwordVersions[key] = (db.passwordVersions[key] || 0) + 1;
    for (const [signed, record] of sessions) {
      if (record.user && record.user.email.toLowerCase() === key) sessions.delete(signed);
    }
  }
  const target = accountRecordOf(key);
  if (target) target.mustChangePassword = options.forceChange !== false;
}

function accountSummary(account, options = {}) {
  const profile = profileOf(account.email);
  const gear = profile.studentUid ? equipmentOf(profile.studentUid) : { frame: null, title: null };
  return {
    email: account.email,
    name: account.name,
    role: account.role,
    builtin: Boolean(account.builtin),
    createdAt: account.createdAt || null,
    lastLoginAt: account.lastLoginAt || null,
    className: profile.className,
    classNo: profile.classNo,
    studentUid: profile.studentUid,
    studentName: profile.studentName,
    frame: gear.frame,
    title: gear.title,
    avatar: userAvatar(account.email),
    avatarPolicy: avatarPolicyOf(account.email),
    mustChangeAvatar: mustChangeAvatarOf(account.email),
    hasLoggedIn: hasLoggedInOf(account.email),
    mustChangePassword: mustChangePasswordOf(account.email),
    password: options.withPassword ? storedPasswordOf(account.email) : undefined
  };
}

const sessions = new Map();
const SESSION_TTL = 1000 * 60 * 60 * 12;

/*
 * Sessions are signed (stateless) tokens so any server instance can verify
 * them. A per-account password version is embedded so a teacher-triggered
 * password reset still invalidates old tokens.
 */
const TOKEN_SECRET = process.env.SESSION_SECRET || 'pearl-tank-session-v1';

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function signPayload(payload) {
  return crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
}

function issueToken(user) {
  const email = String(user.email || '').toLowerCase();
  const version = (db.passwordVersions && db.passwordVersions[email]) || 0;
  const payload = b64url(JSON.stringify({ e: email, x: Date.now() + SESSION_TTL, v: version }));
  return `s1.${payload}.${signPayload(payload)}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 's1') return null;
  const payload = parts[1];
  const expected = signPayload(payload);
  const given = Buffer.from(parts[2]);
  const want = Buffer.from(expected);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!data || !data.e || !data.x || Date.now() > data.x) return null;
  const version = (db.passwordVersions && db.passwordVersions[data.e]) || 0;
  if ((data.v || 0) !== version) return null;
  return publicUser(data.e);
}

function bearerToken(req, url) {
  const header = req.headers['authorization'];
  if (header && /^bearer\s+/i.test(header)) return header.replace(/^bearer\s+/i, '').trim();
  if (url && url.searchParams) {
    const query = url.searchParams.get('token');
    if (query) return query.trim();
  }
  return '';
}

function authUser(req, url) {
  const token = bearerToken(req, url);
  if (!token) return null;
  const signed = verifyToken(token);
  if (signed) return signed;
  const record = sessions.get(token);
  if (!record) return null;
  if (Date.now() > record.expires) {
    sessions.delete(token);
    return null;
  }
  return record.user;
}

const rateBuckets = new Map();

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) return String(forwarded).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

/* Simple fixed-window limiter. Returns { allowed, retryAfter }. */
function hitRate(key, limit, windowMs) {
  const now = Date.now();
  const record = rateBuckets.get(key);
  if (!record || now > record.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfter: 0 };
  }
  record.count += 1;
  if (record.count > limit) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((record.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfter: 0 };
}

function clearRate(key) {
  rateBuckets.delete(key);
}

setInterval(() => {
  const now = Date.now();
  for (const [key, record] of rateBuckets) {
    if (now > record.resetAt) rateBuckets.delete(key);
  }
}, 5 * 60 * 1000).unref();

/* Resolve a user's avatar: a truthy saved override wins, then the account default. */
function userAvatar(email) {
  const key = String(email || '').toLowerCase();
  const saved = db.userAvatars && db.userAvatars[key];
  return saved || null;
}

function publicUser(email) {
  const account = accountByEmail(email);
  if (!account) return null;
  const profile = profileOf(account.email);
  const gear = profile.studentUid ? equipmentOf(profile.studentUid) : { frame: null, title: null };
  return {
    email: account.email,
    name: account.name,
    role: account.role,
    className: profile.className,
    classNo: profile.classNo,
    studentUid: profile.studentUid,
    classSelfEdit: classSelfEditEnabled(),
    classRequestPending: Boolean(pendingClassRequestOf(account.email)),
    frame: gear.frame,
    title: gear.title,
    avatar: userAvatar(account.email),
    avatarPolicy: avatarPolicyOf(account.email),
    mustChangeAvatar: mustChangeAvatarOf(account.email),
    mustChangePassword: mustChangePasswordOf(account.email),
    hasPin: Boolean(db.accountPins && db.accountPins[account.email.toLowerCase()])
  };
}

/* ------------------------------------------------------------------ */
/* Seed data                                                           */
/* ------------------------------------------------------------------ */

const DEFAULT_CHECKLIST = [
  { id: 'cl1', title: '廢水排空', hint: '確認排水桶已清空，記錄排水量（L）' },
  { id: 'cl2', title: '補水泵斷電', hint: '確認 12V 補水泵電源已切斷，無回流' },
  { id: 'cl3', title: '新水水質', hint: 'TDS 與缸內相差 ≤ 100 ppm、溫度與缸內相差 ≤1°C' },
  { id: 'cl4', title: '循環泵與水流', hint: '開啟 24V 循環泵，確認出水方向正確' },
  { id: 'cl5', title: '過濾與濾材', hint: '檢查過濾棉與濾材，水流暢順無堵塞' }
];

const db = {
  version: 2,
  firmware: { version: '', updatedAt: null, notes: '' },
  otaJobs: [],
  students: [],
  duty: [],
  activities: [],
  health: [],
  waterTests: [],
  events: [],
  userAvatars: {},
  groups: [],
  userPasswords: {},
  passwordVersions: {},
  accounts: [],
  avatarPolicies: {},
  forceAvatars: {},
  badges: [],
  badgeTemplates: [],
  personalBadges: [],
  rollcalls: [],
  settings: {
    waterChangeMinutes: 30,
    extendMinutes: 10,
    maxExtends: 3,
    warningSeconds: 120,
    sessionMinutes: 10,
    adminSessionMinutes: 30,
    classSelfEdit: false
  },
  checklistTemplates: DEFAULT_CHECKLIST.map((item) => ({ ...item })),
  waterChange: null,
  waterChangeLog: [],
  crosscheck: null,
  crosscheckLog: [],
  manualReadings: [],
  absences: {},
  debugLogs: [],
  drive: [],
  driveRev: 0,
  accountPins: {},
  accountSecrets: {},
  userProfiles: {},
  pointAwards: [],
  checkins: [],
  gameRuns: [],
  taskRewards: [],
  achievements: [],
  purchases: [],
  equipment: {},
  builtinAdmin: { createdAt: null, lastLoginAt: null },
  platformApps: [],
  platformData: {},
  platformLayouts: {},
  societyAccounts: [],
  classRequests: [],
  calendarFeedToken: ''
};

function normalizeColor(value, fallback) {
  const s = String(value || '').trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s) ? s.toLowerCase() : fallback;
}

db.events.unshift(
  { id: uid(), type: 'system', message: 'Backend started', at: nowIso() }
);

/* ------------------------------------------------------------------ */
/* Water chemistry reference ranges                                    */
/* ------------------------------------------------------------------ */

/* Reference bands transcribed from the tank test-kit log.
   `min` / `max` are inclusive; `maxExclusive` gives a "< N" upper limit.
   Ranges with both bounds null (e.g. TDS) carry no hard band — lower is better. */
const WATER_RANGES = [
  { key: 'temp', label: 'Temperature', unit: '°C',  min: 20,   max: 28,  source: 'pen' },
  { key: 'ph',   label: 'pH',          unit: '',    min: 6.8,  max: 7.4, source: 'pen' },
  { key: 'tds',  label: 'TDS',         unit: 'ppm', min: null, max: null, note: 'Lower is better', source: 'pen' },
  { key: 'orp',  label: 'ORP',         unit: 'mV',  min: 200,  max: 400, source: 'pen' },
  { key: 'no3',  label: 'NO3',         unit: 'ppm', min: null, max: 50,  maxExclusive: true, source: 'kit' },
  { key: 'po4',  label: 'PO4',         unit: 'ppm', min: null, max: 1,   maxExclusive: true, source: 'kit' },
  { key: 'gh',   label: 'GH',          unit: '°dH', min: 10,   max: 13,  source: 'kit' },
  { key: 'kh',   label: 'KH',          unit: '°dH', min: 3,    max: 6,   source: 'kit' }
];
const WATER_RANGE_BY_KEY = Object.fromEntries(WATER_RANGES.map((r) => [r.key, r]));

function rangeBandText(range) {
  if (range.min == null && range.max == null) return range.note || '—';
  if (range.min == null) return `${range.maxExclusive ? '<' : '≤'} ${range.max}${range.unit ? ' ' + range.unit : ''}`;
  if (range.max == null) return `${range.minExclusive ? '>' : '≥'} ${range.min}${range.unit ? ' ' + range.unit : ''}`;
  return `${range.min}–${range.max}${range.unit ? ' ' + range.unit : ''}`;
}

function fmtReading(value, range) {
  const n = Number(value);
  if (range.key === 'ph') return n.toFixed(2);
  if (range.key === 'temp') return n.toFixed(1);
  return String(Math.round(n));
}

/* Returns 'in' | 'out' | null (null = not measured). */
function waterStatus(value, range) {
  if (value === null || value === undefined || value === '') return null;
  const v = Number(value);
  if (Number.isNaN(v)) return null;
  const hasMin = range.min != null;
  const hasMax = range.max != null;
  const below = hasMin && (range.minExclusive ? v <= range.min : v < range.min);
  const above = hasMax && (range.maxExclusive ? v >= range.max : v > range.max);
  return (below || above) ? 'out' : 'in';
}

/* Evaluate a readings object against every reference band. */
function evaluateWater(readings) {
  const out = [];
  for (const range of WATER_RANGES) {
    const raw = readings ? readings[range.key] : undefined;
    if (raw === null || raw === undefined || raw === '') continue;
    const v = Number(raw);
    if (Number.isNaN(v)) continue;
    if (waterStatus(v, range) !== 'out') continue;
    let where = 'out';
    if (range.min != null && v < range.min) where = 'low';
    else if (range.max != null && v > range.max) where = 'high';
    let critical = false;
    if (where === 'high' && range.max != null) {
      const band = range.min != null ? (range.max - range.min) : range.max;
      critical = v > range.max + Math.max(band * 0.5, 1);
    } else if (where === 'low' && range.min != null) {
      const band = range.max != null ? (range.max - range.min) : range.min;
      critical = v < range.min - Math.max(band * 0.5, 1);
    }
    out.push({
      metric: range.key,
      severity: critical ? 'critical' : 'warning',
      where,
      value: v,
      message: `${range.label} ${fmtReading(v, range)}${range.unit ? ' ' + range.unit : ''} is ${where} of the reference band (${rangeBandText(range)})`
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Simulated device                                                    */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Device state（只由真實上報填充，未上報一律 null）                    */
/* ------------------------------------------------------------------ */

const device = {
  online: false,
  state: 'STANDBY',
  wcPhase: 'NONE',
  temp: null,
  ph: null,
  tds: null,
  orp: null,
  orpValid: false,
  level: null,
  levelValid: false,
  levelMin: 180,
  levelMax: 320,
  rssi: null,
  ip: '',
  bootAt: null,
  freeHeap: null,
  lastSeenAt: null,
  scenario: 'live'
};

/* Relay mapping: RELAY 1 = 12V = top-up, RELAY 2 = 24V = circulation. */
const pumps = { filter: true, topup: false };

/* ---- device cloud link（ESP32 → 雲端 → Pi）----
 * 環境變數：
 *   DEVICE_KEY  ESP32 上報/取指令用（X-Device-Key）
 *   PI_KEY      Pi 取數/下指令用（X-Pi-Key）
 * 兩者留空 = 停用裝置接口（避免無認證寫入）。
 */
const DEVICE_KEY = process.env.DEVICE_KEY || '';
const PI_KEY = process.env.PI_KEY || '';
const link = { last: null, cmds: [], seq: 0 };

/* Kiosk bridge: with KIOSK_MODE=1 this same server also feeds the Pi
 * screen over /events, so the browser never holds PI_KEY. */
const KIOSK_MODE = process.env.KIOSK_MODE === '1';
const kioskClients = new Set();


function logEvent(type, message) {
  db.events.unshift({ id: uid(), type, message, at: nowIso() });
  if (db.events.length > EVENT_LIMIT) db.events.length = EVENT_LIMIT;
}

function currentAlerts(d) {
  const alerts = [];

  if (!d.levelValid || d.level === null) {
    if (d.online) {
      alerts.push({ metric: 'level', severity: 'critical', message: 'Water level sensor offline — automatic top-up disabled' });
    }
  } else {
    if (d.level < 190) alerts.push({ metric: 'level', severity: 'critical', message: `Water level ${Math.round(d.level)} mm is critically low (min 190 mm)` });
    else if (d.level < 205) alerts.push({ metric: 'level', severity: 'warning', message: `Water level ${Math.round(d.level)} mm is below the usual band` });
    if (d.level > 315) alerts.push({ metric: 'level', severity: 'critical', message: `Water level ${Math.round(d.level)} mm is at the overflow limit` });
    else if (d.level > 305) alerts.push({ metric: 'level', severity: 'warning', message: `Water level ${Math.round(d.level)} mm is high` });
  }

  for (const a of evaluateWater(d)) alerts.push(a);

  return alerts.map((alert) => ({ ...alert, id: `${alert.metric}-${alert.severity}` }));
}

function studentByUid(uidValue) {
  return db.students.find((s) => String(s.uid) === String(uidValue)) || null;
}

function enrichDuty(entry) {
  const student = studentByUid(entry.uid);
  return {
    ...entry,
    name: student ? student.name : `Card ${entry.uid}`,
    className: student ? student.className : '',
    classNo: student ? student.classNo : '',
    group: student ? student.group : '',
    avatar: student ? student.avatar : null
  };
}

/* Build a repeating roster: one group per duty day, members take turns. */
function computeDutyLoop(input) {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(String(input.start || '')) ? String(input.start) : todayStr();
  const weeks = clamp(parseInt(input.weeks, 10) || 4, 1, 26);
  const days = Array.isArray(input.days) && input.days.length
    ? input.days.map(Number).filter((d) => d >= 0 && d <= 6)
    : [1, 2, 3, 4, 5];
  const groups = (Array.isArray(input.groups) ? input.groups : []).map(String);
  const perDay = clamp(parseInt(input.perDay, 10) || 1, 1, 3);

  const byGroup = new Map();
  for (const group of groups) byGroup.set(group, []);
  for (const student of db.students) {
    const group = String(student.group || '');
    if (byGroup.has(group)) byGroup.get(group).push(student);
  }
  const activeGroups = groups.filter((group) => (byGroup.get(group) || []).length > 0);
  if (!activeGroups.length) return { error: 'Pick at least one group that has students' };

  const startDate = new Date(`${start}T00:00:00`);
  const end = addDays(startDate, weeks * 7);
  const pointers = new Map(activeGroups.map((group) => [group, 0]));
  const plan = [];
  let groupIndex = 0;

  for (let cursor = new Date(startDate.getTime()); cursor < end; cursor = addDays(cursor, 1)) {
    if (!days.includes(cursor.getDay())) continue;
    const date = toDateStr(cursor);
    const group = activeGroups[groupIndex % activeGroups.length];
    groupIndex += 1;
    const members = byGroup.get(group);
    const picks = Math.min(perDay, members.length);
    for (let slot = 0; slot < picks; slot++) {
      const student = members[pointers.get(group) % members.length];
      pointers.set(group, pointers.get(group) + 1);
      const duplicate = db.duty.some(
        (entry) => entry.date === date && String(entry.uid) === String(student.uid)
      );
      plan.push({
        date,
        uid: student.uid,
        name: student.name,
        className: student.className || '',
        classNo: student.classNo || '',
        group,
        note: `Loop · ${group}`,
        duplicate
      });
    }
  }

  const dateCount = new Set(plan.map((row) => row.date)).size;
  return {
    plan,
    summary: {
      dates: dateCount,
      assignments: plan.length,
      skipped: plan.filter((row) => row.duplicate).length,
      groups: activeGroups,
      weeks,
      perDay
    }
  };
}

function stateSnapshot() {
  return {
    ts: Date.now(),
    device: {
      ...device,
      uptimeSec: device.bootAt ? Math.floor((Date.now() - device.bootAt) / 1000) : null
    },
    pumps: { ...pumps },
    firmware: { ...db.firmware },
    ota: db.otaJobs[0] || null,
    alerts: currentAlerts(device),
    dutyToday: db.duty.filter((e) => e.date === todayStr()).map(enrichDuty),
    activitiesNext: db.activities
      .filter((a) => a.date >= todayStr())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 4),
    studentCount: db.students.length,
    dutyTodayCount: db.duty.filter((e) => e.date === todayStr()).length,
    scenario: device.scenario,
    events: db.events.slice(0, 8),
    waterChange: waterChangeNow(),
    crosscheck: db.crosscheck,
    manual: db.manualReadings.slice(0, 8),
    settings: db.settings
  };
}

/* ------------------------------------------------------------------ */
/* Ops: water change / crosscheck / manual readings / debug            */
/* ------------------------------------------------------------------ */

const absentSet = () => new Set((db.absences[todayStr()] || []).map(Number));

function pumpCommand(ch, on) {
  if (ch === '12v') pumps.topup = on; else pumps.filter = on;
  link.cmds.push({ cmd: 'pump', ch, on, id: `c${++link.seq}` });
  if (link.cmds.length > 32) link.cmds.splice(0, link.cmds.length - 32);
}

function waterChangeNow() {
  const wc = db.waterChange;
  const s = db.settings;
  if (!wc) {
    return {
      status: 'idle',
      minutes: s.waterChangeMinutes,
      extendMinutes: s.extendMinutes,
      maxExtends: s.maxExtends,
      warningSeconds: s.warningSeconds,
      leftSec: 0,
      extends: 0
    };
  }
  return {
    id: wc.id,
    status: wc.status,
    startedAt: wc.startedAt,
    endsAt: wc.endsAt,
    by: wc.by,
    extends: wc.extends,
    minutes: s.waterChangeMinutes,
    extendMinutes: s.extendMinutes,
    maxExtends: s.maxExtends,
    warningSeconds: s.warningSeconds,
    leftSec: Math.max(0, Math.round((wc.endsAt - Date.now()) / 1000))
  };
}

function wcPublish(event) {
  scheduleSave();
  broadcast(event || 'waterchange', waterChangeNow());
  broadcast('state', stateSnapshot());
}

/* One snapshot for the kiosk: same shape as cloud_bridge's bootstrap. */
function piBootstrap() {
  const absent = absentSet();
  const dutyUids = new Set(db.duty.filter((e) => e.date === todayStr()).map((e) => Number(e.uid)));
  return {
    ok: true,
    serverTime: Date.now(),
    state: stateSnapshot(),
    waterChange: waterChangeNow(),
    crosscheck: db.crosscheck,
    checklist: db.checklistTemplates,
    settings: db.settings,
    manual: db.manualReadings.slice(0, 12),
    roster: db.students.map((s) => ({
      uid: s.uid,
      name: s.name,
      className: s.className,
      classNo: s.classNo,
      group: s.group,
      avatar: s.avatar || null,
      absent: absent.has(Number(s.uid)),
      onDuty: dutyUids.has(Number(s.uid))
    }))
  };
}

function kioskPush() {
  if (!kioskClients.size) return;
  let payload;
  try {
    payload = `event: kiosk\ndata: ${JSON.stringify(piBootstrap())}\n\n`;
  } catch {
    return;
  }
  for (const client of kioskClients) {
    try {
      client.write(payload);
    } catch {
      kioskClients.delete(client);
    }
  }
}

function startWaterChange(by) {
  const wc = db.waterChange;
  if (wc && wc.status === 'active') {
    const err = new Error('Water change already running');
    err.status = 409;
    throw err;
  }
  const now = Date.now();
  pumpCommand('12v', false);
  pumpCommand('24v', false);
  db.waterChange = {
    id: `wc${uid()}`,
    startedAt: now,
    endsAt: now + db.settings.waterChangeMinutes * 60000,
    extends: 0,
    by: by || 'kiosk',
    status: 'active'
  };
  device.wcPhase = 'DRAIN';
  logEvent('water', `Water change started by ${db.waterChange.by} — both pumps stopped`);
  wcPublish();
  return waterChangeNow();
}

function extendWaterChange(by) {
  const wc = db.waterChange;
  if (!wc || wc.status !== 'active') {
    const err = new Error('No active water change');
    err.status = 409;
    throw err;
  }
  if (wc.extends >= db.settings.maxExtends) {
    const err = new Error(`Extend limit reached (${db.settings.maxExtends})`);
    err.status = 409;
    throw err;
  }
  wc.extends += 1;
  wc.endsAt += db.settings.extendMinutes * 60000;
  logEvent('water', `Water change extended ${db.settings.extendMinutes} min by ${by || 'kiosk'}`);
  wcPublish();
  return waterChangeNow();
}

function restoreSupply(reason) {
  pumpCommand('12v', true);
  pumpCommand('24v', true);
  logEvent('water', `Supply restored — ${reason}`);
}

function buildCrosscheck(by) {
  const absent = absentSet();
  const pool = db.students.filter((s) => !absent.has(Number(s.uid)));
  const shuffled = pool.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const items = db.checklistTemplates.map((tpl, index) => {
    const student = shuffled.length ? shuffled[index % shuffled.length] : null;
    return {
      id: tpl.id,
      title: tpl.title,
      hint: tpl.hint || '',
      uid: student ? student.uid : null,
      name: student ? student.name : null,
      className: student ? student.className : null,
      status: 'pending',
      checkedBy: null,
      at: null
    };
  });
  const cc = {
    id: `cc${uid()}`,
    wcId: db.waterChange ? db.waterChange.id : null,
    at: Date.now(),
    by: by || 'kiosk',
    items,
    completedAt: null
  };
  db.crosscheck = cc;
  logEvent('water', `Cross-check opened — ${items.length} items assigned`);
  return cc;
}

function finishWaterChange(by, reason) {
  const wc = db.waterChange;
  if (!wc) {
    const err = new Error('No water change to finish');
    err.status = 409;
    throw err;
  }
  if (wc.status === 'active') restoreSupply(reason || 'finished');
  wc.status = 'checklist';
  wc.finishedAt = Date.now();
  wc.finishedBy = by || 'kiosk';
  device.wcPhase = 'CHECK';
  if (!db.crosscheck || db.crosscheck.completedAt) buildCrosscheck(by);
  /* 換水完成即結算每週任務（即使 cross-check 未做完都算）。 */
  settleTasksForName(wc.finishedBy);
  wcPublish();
  return { waterChange: waterChangeNow(), crosscheck: db.crosscheck };
}

function cancelWaterChange(by) {
  const wc = db.waterChange;
  if (!wc) {
    const err = new Error('No water change to cancel');
    err.status = 409;
    throw err;
  }
  if (wc.status === 'active') restoreSupply(`cancelled by ${by || 'kiosk'}`);
  wc.status = 'cancelled';
  wc.cancelledAt = Date.now();
  wc.cancelledBy = by || 'kiosk';
  device.wcPhase = 'NONE';
  db.waterChangeLog.unshift({
    id: wc.id,
    startedAt: wc.startedAt,
    endedAt: wc.cancelledAt,
    by: wc.by,
    cancelledBy: wc.cancelledBy,
    status: 'cancelled',
    extends: wc.extends
  });
  db.waterChangeLog = db.waterChangeLog.slice(0, 100);
  wcPublish();
  return waterChangeNow();
}

/* Server-side deadline watch: auto restore + open cross-check. */
function waterChangeTick() {
  const wc = db.waterChange;
  if (!wc || wc.status !== 'active') return;
  const now = Date.now();
  const warnAt = wc.endsAt - db.settings.warningSeconds * 1000;
  if (!wc.warned && now >= warnAt) {
    wc.warned = true;
    broadcast('wc_warning', { ...waterChangeNow(), warning: true });
  }
  if (now >= wc.endsAt) {
    restoreSupply('timer reached — auto restore');
    wc.status = 'checklist';
    wc.finishedAt = now;
    wc.finishedBy = 'timer';
    device.wcPhase = 'CHECK';
    if (!db.crosscheck || db.crosscheck.completedAt) buildCrosscheck('timer');
    wcPublish();
  }
}

/* ------------------------------------------------------------------ */
/* Persistence (best effort, temp dir)                                 */
/* ------------------------------------------------------------------ */

let saveTimer = null;

async function writeStore() {
  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    const payload = JSON.stringify({
      version: db.version,
      firmware: db.firmware,
      students: db.students,
      duty: db.duty,
      activities: db.activities,
      waterTests: db.waterTests,
      health: db.health,
      events: db.events.slice(0, 20),
      userAvatars: db.userAvatars,
      groups: db.groups,
      userPasswords: db.userPasswords,
      passwordVersions: db.passwordVersions,
      accounts: db.accounts,
      avatarPolicies: db.avatarPolicies,
      forceAvatars: db.forceAvatars,
      badges: db.badges,
      badgeTemplates: db.badgeTemplates,
      personalBadges: db.personalBadges.slice(-500),
      rollcalls: db.rollcalls,
      settings: db.settings,
      checklistTemplates: db.checklistTemplates,
      waterChange: db.waterChange,
      waterChangeLog: db.waterChangeLog,
      crosscheck: db.crosscheck,
      crosscheckLog: db.crosscheckLog,
      manualReadings: db.manualReadings.slice(0, 200),
      absences: db.absences,
      debugLogs: db.debugLogs.slice(0, 200),
      drive: db.drive,
      driveRev: db.driveRev,
      accountPins: db.accountPins,
      accountSecrets: db.accountSecrets,
      userProfiles: db.userProfiles,
      classRequests: db.classRequests.slice(-200),
      pointAwards: db.pointAwards.slice(0, 500),
      checkins: db.checkins.slice(-2000),
      gameRuns: db.gameRuns.slice(-2000),
      taskRewards: db.taskRewards.slice(-4000),
      achievements: db.achievements.slice(-2000),
      purchases: db.purchases.slice(-2000),
      equipment: db.equipment,
      builtinAdmin: db.builtinAdmin,
      platformApps: db.platformApps,
      platformData: db.platformData,
      platformLayouts: db.platformLayouts,
      societyAccounts: db.societyAccounts,
      calendarFeedToken: db.calendarFeedToken || ''
    });
    const tmp = `${DATA_FILE}.tmp`;
    await fsp.writeFile(tmp, payload, 'utf8');
    await fsp.rename(tmp, DATA_FILE);
  } catch {
    /* Persistent store is optional (read-only filesystems still run). */
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    await writeStore();
  }, 400);
}

async function loadStore() {
  try {
    const text = await fsp.readFile(DATA_FILE, 'utf8');
    const saved = JSON.parse(text);
    if (!saved || saved.version !== 2) return;

    if (saved.firmware && saved.firmware.version) db.firmware = saved.firmware;
    if (Array.isArray(saved.students)) db.students = saved.students;
    if (Array.isArray(saved.duty)) db.duty = saved.duty;
    if (Array.isArray(saved.activities)) db.activities = saved.activities;
    if (Array.isArray(saved.waterTests)) db.waterTests = saved.waterTests;
    if (Array.isArray(saved.health)) db.health = saved.health;
    if (Array.isArray(saved.groups)) db.groups = saved.groups;
    if (saved.userPasswords && typeof saved.userPasswords === 'object') db.userPasswords = saved.userPasswords;
    if (saved.passwordVersions && typeof saved.passwordVersions === 'object') db.passwordVersions = saved.passwordVersions;
    if (Array.isArray(saved.accounts)) {
      db.accounts = saved.accounts.filter((a) => a && typeof a.email === 'string' && a.email);
    }
    if (saved.avatarPolicies && typeof saved.avatarPolicies === 'object') db.avatarPolicies = saved.avatarPolicies;
    if (saved.forceAvatars && typeof saved.forceAvatars === 'object') db.forceAvatars = saved.forceAvatars;
    if (Array.isArray(saved.events)) db.events = saved.events.slice(0, EVENT_LIMIT);
    if (saved.userAvatars && typeof saved.userAvatars === 'object') db.userAvatars = saved.userAvatars;
    if (Array.isArray(saved.badges)) db.badges = saved.badges;
    if (Array.isArray(saved.rollcalls)) db.rollcalls = saved.rollcalls;
    if (Array.isArray(saved.badgeTemplates)) db.badgeTemplates = saved.badgeTemplates;
    if (Array.isArray(saved.personalBadges)) db.personalBadges = saved.personalBadges;
    if (saved.settings && typeof saved.settings === 'object') db.settings = { ...db.settings, ...saved.settings };
    if (Array.isArray(saved.checklistTemplates)) db.checklistTemplates = saved.checklistTemplates;
    if (Array.isArray(saved.waterChangeLog)) db.waterChangeLog = saved.waterChangeLog.slice(0, 100);
    if (Array.isArray(saved.crosscheckLog)) db.crosscheckLog = saved.crosscheckLog.slice(0, 100);
    if (Array.isArray(saved.manualReadings)) db.manualReadings = saved.manualReadings.slice(0, 200);
    if (Array.isArray(saved.debugLogs)) db.debugLogs = saved.debugLogs.slice(0, 200);
    if (saved.absences && typeof saved.absences === 'object') db.absences = saved.absences;
    if (Array.isArray(saved.drive)) db.drive = saved.drive.filter((n) => n && typeof n.id === 'string');
    if (Number.isFinite(Number(saved.driveRev))) db.driveRev = Number(saved.driveRev);
    if (Array.isArray(saved.platformApps)) db.platformApps = saved.platformApps;
    if (saved.platformData && typeof saved.platformData === 'object') db.platformData = saved.platformData;
    if (saved.platformLayouts && typeof saved.platformLayouts === 'object') db.platformLayouts = saved.platformLayouts;
    if (Array.isArray(saved.societyAccounts)) {
      db.societyAccounts = saved.societyAccounts.filter((a) => a && typeof a.id === 'string' && a.slug);
    }
    if (saved.accountPins && typeof saved.accountPins === 'object') db.accountPins = saved.accountPins;
    if (saved.accountSecrets && typeof saved.accountSecrets === 'object') db.accountSecrets = saved.accountSecrets;
    if (saved.userProfiles && typeof saved.userProfiles === 'object') db.userProfiles = saved.userProfiles;
    if (Array.isArray(saved.classRequests)) {
      db.classRequests = saved.classRequests.filter((r) => r && r.id && r.email);
    }
    if (typeof saved.calendarFeedToken === 'string') db.calendarFeedToken = saved.calendarFeedToken;
    if (Array.isArray(saved.pointAwards)) db.pointAwards = saved.pointAwards.filter((a) => a && a.id && a.uid);
    if (Array.isArray(saved.checkins)) db.checkins = saved.checkins.filter((c) => c && c.uid && c.date);
    if (Array.isArray(saved.gameRuns)) db.gameRuns = saved.gameRuns.filter((g) => g && g.uid && g.date);
    if (Array.isArray(saved.taskRewards)) db.taskRewards = saved.taskRewards.filter((r) => r && r.uid && r.taskId && r.periodKey);
    if (Array.isArray(saved.achievements)) db.achievements = saved.achievements.filter((a) => a && a.uid && a.achievementId);
    if (Array.isArray(saved.purchases)) db.purchases = saved.purchases.filter((p) => p && p.uid && p.itemId);
    if (saved.equipment && typeof saved.equipment === 'object') db.equipment = saved.equipment;
    if (saved.builtinAdmin && typeof saved.builtinAdmin === 'object') {
      db.builtinAdmin = {
        createdAt: Number(saved.builtinAdmin.createdAt) || null,
        lastLoginAt: Number(saved.builtinAdmin.lastLoginAt) || null
      };
    }
    if (saved.waterChange && typeof saved.waterChange === 'object') db.waterChange = saved.waterChange;
    if (saved.crosscheck && typeof saved.crosscheck === 'object') db.crosscheck = saved.crosscheck;
  } catch {
    /* First boot: no saved store — start with an empty dataset. */
  }
}

/* ------------------------------------------------------------------ */
/* Device link watchdog: 15 s 無上報即標離線，但保留最後一次真實讀數    */
/* ------------------------------------------------------------------ */

const LINK_STALE_MS = 15000;

function linkWatchdog() {
  if (!device.lastSeenAt) return;
  const online = Date.now() - device.lastSeenAt <= LINK_STALE_MS;
  if (online === device.online) return;
  device.online = online;
  logEvent('system', online ? 'Device link restored' : 'Device link lost — showing last known readings');
  broadcast('state', stateSnapshot());
}

/* ------------------------------------------------------------------ */
/* SSE broadcast                                                       */
/* ------------------------------------------------------------------ */

const sseClients = new Set();

function broadcast(event, data) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Attendance + weekly analysis                                        */
/* ------------------------------------------------------------------ */

const XP_PER_PRESENT = 20;
const XP_PENALTY_ABSENT = 5;
/* 主席／老師可以額外加分：出席以外嘅貢獻（會議答題、服務、比賽…）。 */
const POINT_CATEGORIES = [
  { id: 'answer',      label: 'Meeting answer',  points: 5 },
  { id: 'insight',     label: 'In-depth answer', points: 10 },
  { id: 'service',     label: 'Service',         points: 15 },
  { id: 'competition', label: 'Competition',     points: 15 },
  { id: 'cover',       label: 'Covered a duty',  points: 10 },
  { id: 'other',       label: 'Other',           points: 5 }
];
const MAX_AWARD_POINTS = 50;
/* 龍虎榜觀察期：總分未達 20 分的新成員暫不入排名。 */
const RANK_MIN_SCORE = 20;

/* ---- 每日簽到 ---- */
const CHECKIN_BASE_POINTS = 5;
const CHECKIN_STREAK_BONUS = 5;   /* 每連續 7 日額外獎勵 */

/* ---- 小遊戲：釣魚 ---- */
const FISHING_MAX_SCORE = 15;
const FISHING_DAILY_RUNS = 5;
const FISHING_CLEAR_SCORE = 6;

/* ---- 小遊戲：每日問答 ---- */
const QUIZ_QUESTION_COUNT = 5;
const QUIZ_POINTS_PER_ANSWER = 2;
const QUIZ_CLEAR_CORRECT = 3;

/* ---- 每日／每週任務 ---- */
const DAILY_TASKS = [
  { id: 'daily_play',   period: 'day',  label: 'Play one mini game',   metric: 'runs',   target: 1, points: 5,  coins: 0 },
  { id: 'daily_clear1', period: 'day',  label: 'Clear one level',      metric: 'clears', target: 1, points: 10, coins: 0 },
  { id: 'daily_clear3', period: 'day',  label: 'Clear three levels',   metric: 'clears', target: 3, points: 20, coins: 3 },
  { id: 'daily_clear5', period: 'day',  label: 'Clear five levels',    metric: 'clears', target: 5, points: 30, coins: 6 }
];
const WEEKLY_TASKS = [
  { id: 'weekly_time',  period: 'week', label: 'Play 10 minutes of mini games', metric: 'seconds',      target: 600, points: 60, coins: 10 },
  { id: 'weekly_score', period: 'week', label: 'Score 300 points in mini games', metric: 'points',      target: 300, points: 80, coins: 15 },
  { id: 'weekly_water', period: 'week', label: 'Complete one water change',      metric: 'waterChanges', target: 1,  points: 50, coins: 20 }
];
const TASKS = [...DAILY_TASKS, ...WEEKLY_TASKS];

/* 以星期一作為一週的開始，回傳 YYYY-MM-DD。 */
function weekKeyOf(date) {
  const d = new Date(`${date}T00:00:00`);
  const shift = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - shift);
  return toDateStr(d);
}

function taskPeriodKey(period) {
  const today = todayStr();
  return period === 'week' ? weekKeyOf(today) : today;
}

/* 學生卡對應的所有名字（學生名 + 綁定帳戶名），用於比對換水操作者。 */
function memberNamesOf(uidValue) {
  const names = new Set();
  const member = db.students.find((s) => Number(s.uid) === Number(uidValue));
  if (member && member.name) names.add(String(member.name).trim().toLowerCase());
  for (const [email, profile] of Object.entries(db.userProfiles || {})) {
    if (Number(profile.studentUid) !== Number(uidValue)) continue;
    const account = accountByEmail(email);
    if (account && account.name) names.add(String(account.name).trim().toLowerCase());
  }
  names.delete('');
  return names;
}

/* weekKey 為 null 時統計全部，否則只計該週。 */
function waterChangesOf(uidValue, weekKey) {
  const names = memberNamesOf(uidValue);
  const matchName = (value) => {
    const text = String(value || '').trim().toLowerCase();
    if (!text) return false;
    return names.has(text) || [...names].some((name) => name && text.includes(name));
  };
  const logs = (db.waterChangeLog || []).filter((log) => {
    if (log.status !== 'done') return false;
    const stamp = log.endedAt || log.startedAt;
    if (!stamp) return false;
    if (weekKey && weekKeyOf(toDateStr(new Date(stamp))) !== weekKey) return false;
    return matchName(log.by) || matchName(log.finishedBy);
  });
  let total = logs.length;
  /* 已完成但未行完 cross-check 的換水：尚未寫入紀錄，但都應該算。 */
  const current = db.waterChange;
  if (current && current.finishedAt) {
    const inScope = weekKey ? weekKeyOf(toDateStr(new Date(current.finishedAt))) === weekKey : true;
    if (inScope && !logs.some((log) => log.id === current.id)
        && (matchName(current.finishedBy) || matchName(current.by))) total += 1;
  }
  return total;
}

/* 任務進度：每日睇今日、每週睇本週（星期一至今日）。 */
function taskMetricsOf(uidValue) {
  const key = String(uidValue);
  const today = todayStr();
  const week = weekKeyOf(today);
  const runs = (db.gameRuns || []).filter((r) => String(r.uid) === key);
  const todayRuns = runs.filter((r) => r.date === today);
  const weekRuns = runs.filter((r) => r.date <= today && weekKeyOf(r.date) === week);

  return {
    runs: todayRuns.length,
    clears: todayRuns.filter((r) => r.cleared).length,
    seconds: Math.round(weekRuns.reduce((sum, r) => sum + Number(r.durationMs || 0), 0) / 1000),
    points: weekRuns.reduce((sum, r) => sum + Number(r.score || 0), 0),
    waterChanges: waterChangesOf(key, week)
  };
}

/* 檢查並派發已達標但未領取的任務獎勵，回傳新完成的任務。 */
function settleTasks(uidValue) {
  if (!uidValue) return { completed: [], unlocked: [] };
  const metrics = taskMetricsOf(uidValue);
  db.taskRewards = db.taskRewards || [];
  const completed = [];
  for (const task of TASKS) {
    const periodKey = taskPeriodKey(task.period);
    const already = db.taskRewards.some((reward) =>
      String(reward.uid) === String(uidValue)
      && reward.taskId === task.id
      && reward.periodKey === periodKey);
    if (already) continue;
    if ((metrics[task.metric] || 0) < task.target) continue;
    db.taskRewards.push({
      id: uid(),
      uid: Number(uidValue),
      taskId: task.id,
      period: task.period,
      periodKey,
      points: task.points,
      coins: task.coins,
      at: Date.now()
    });
    completed.push({ ...task, periodKey });
  }
  if (completed.length) {
    if (db.taskRewards.length > 4000) db.taskRewards = db.taskRewards.slice(-4000);
    logEvent('points', `Tasks completed: ${completed.map((t) => t.label).join(', ')}`);
    scheduleSave();
  }
  const unlocked = checkAchievements(uidValue);
  return { completed, unlocked };
}

/* 換水以操作者姓名記錄，所以用姓名找回對應的學生卡再結算。 */
function settleTasksForName(name) {
  const target = String(name || '').trim().toLowerCase();
  if (!target) return;
  for (const student of db.students) {
    if (String(student.name || '').trim().toLowerCase() === target) settleTasks(student.uid);
  }
}

function taskRewardsOf(uidValue) {
  return (db.taskRewards || []).filter((reward) => String(reward.uid) === String(uidValue));
}

function coinsByUidMap() {
  const map = new Map();
  for (const reward of db.taskRewards || []) {
    const key = String(reward.uid);
    map.set(key, (map.get(key) || 0) + Number(reward.coins || 0));
  }
  for (const achievement of db.achievements || []) {
    const key = String(achievement.uid);
    map.set(key, (map.get(key) || 0) + Number(achievement.coins || 0));
  }
  for (const purchase of db.purchases || []) {
    const key = String(purchase.uid);
    map.set(key, (map.get(key) || 0) - Number(purchase.price || 0));
  }
  return map;
}

function coinsOf(uidValue) {
  return Math.max(0, coinsByUidMap().get(String(uidValue)) || 0);
}

/* ---- 金幣商店 ---- */
const SHOP_ITEMS = [
  { id: 'extra_run', name: 'Extra fishing run', kind: 'consumable', price: 20, limitPerDay: 2,
    desc: 'One more run in the pond today.' },
  { id: 'frame_teal', name: 'Teal frame', kind: 'frame', price: 30,
    desc: 'A calm teal ring around your avatar.' },
  { id: 'frame_gold', name: 'Gold frame', kind: 'frame', price: 60,
    desc: 'A warm gold ring for the board.' },
  { id: 'frame_pearl', name: 'Pearl frame', kind: 'frame', price: 100,
    desc: 'An iridescent pearl glow.' },
  { id: 'title_explorer', name: 'Explorer', kind: 'title', price: 40,
    desc: 'Shown next to your name on the board.' },
  { id: 'title_keeper', name: 'Pearl Keeper', kind: 'title', price: 80,
    desc: 'For members who keep the tank running.' },
  { id: 'custom_badge', name: 'Custom badge', kind: 'unlock', price: 50,
    desc: 'Design your own badge, shown next to your name.' }
];

const PERSONAL_BADGE_GLYPHS = ['★', '✦', '✿', '❖', '◆', '●', '▲', '■', '⚓', '🐚', '🌊', '🦪'];
const PERSONAL_BADGE_COLORS = ['#2f7d73', '#dd7358', '#5a86b8', '#c9952f', '#8a6fb0', '#4f9d69', '#b05a7a', '#5a7b8a'];
const MAX_PERSONAL_BADGE_ICON = 80 * 1024;

function personalBadgeOf(uidValue) {
  return (db.personalBadges || []).find((badge) => String(badge.uid) === String(uidValue)) || null;
}

function personalBadgePublic(uidValue) {
  const badge = personalBadgeOf(uidValue);
  if (!badge) return null;
  return {
    id: badge.id, name: badge.name, icon: badge.icon,
    iconType: badge.iconType, color: badge.color
  };
}

function canDesignBadge(uidValue) {
  return Boolean(uidValue) && ownedItemIdsOf(uidValue).includes('custom_badge');
}

function ownedItemIdsOf(uidValue) {
  const key = String(uidValue);
  return [...new Set((db.purchases || [])
    .filter((purchase) => String(purchase.uid) === key && purchase.kind !== 'consumable')
    .map((purchase) => purchase.itemId))];
}

function equipmentOf(uidValue) {
  const gear = (db.equipment || {})[String(uidValue)] || {};
  const frameItem = SHOP_ITEMS.find((item) => item.id === gear.frame);
  const titleItem = SHOP_ITEMS.find((item) => item.id === gear.title);
  return {
    frame: frameItem ? frameItem.id : null,
    title: titleItem ? titleItem.name : null,
    titleId: titleItem ? titleItem.id : null
  };
}

function setEquipment(uidValue, patch) {
  const key = String(uidValue);
  db.equipment = db.equipment || {};
  const current = db.equipment[key] || {};
  const owned = new Set(ownedItemIdsOf(key));
  if (patch.frame !== undefined) {
    if (patch.frame === null || patch.frame === '') delete current.frame;
    else if (owned.has(patch.frame)) current.frame = patch.frame;
    else { const err = new Error('Buy that frame first'); err.status = 400; throw err; }
  }
  if (patch.title !== undefined) {
    if (patch.title === null || patch.title === '') delete current.title;
    else if (owned.has(patch.title)) current.title = patch.title;
    else { const err = new Error('Buy that title first'); err.status = 400; throw err; }
  }
  db.equipment[key] = current;
  return equipmentOf(key);
}

function extraRunsToday(uidValue) {
  const today = todayStr();
  return (db.purchases || []).filter((purchase) =>
    String(purchase.uid) === String(uidValue)
    && purchase.itemId === 'extra_run'
    && purchase.date === today).length;
}

function buyShopItem(uidValue, itemId) {
  const item = SHOP_ITEMS.find((entry) => entry.id === String(itemId || ''));
  if (!item) { const err = new Error('Unknown shop item'); err.status = 404; throw err; }
  if (item.kind !== 'consumable' && ownedItemIdsOf(uidValue).includes(item.id)) {
    const err = new Error('You already own this item');
    err.status = 409;
    throw err;
  }
  if (item.limitPerDay) {
    const usedToday = (db.purchases || []).filter((purchase) =>
      String(purchase.uid) === String(uidValue)
      && purchase.itemId === item.id
      && purchase.date === todayStr()).length;
    if (usedToday >= item.limitPerDay) {
      const err = new Error('Daily limit reached for this item');
      err.status = 409;
      throw err;
    }
  }
  if (coinsOf(uidValue) < item.price) {
    const err = new Error('Not enough coins');
    err.status = 400;
    throw err;
  }
  const record = {
    id: uid(),
    uid: Number(uidValue),
    itemId: item.id,
    kind: item.kind,
    price: item.price,
    date: todayStr(),
    at: Date.now()
  };
  db.purchases.push(record);
  if (db.purchases.length > 2000) db.purchases = db.purchases.slice(-2000);
  if (item.kind === 'frame') setEquipment(uidValue, { frame: item.id });
  if (item.kind === 'title') setEquipment(uidValue, { title: item.id });
  scheduleSave();
  return { item, purchase: record };
}

/* ---- 成就 ---- */
const ACHIEVEMENTS = [
  { id: 'first_game', name: 'First cast', icon: '🎣', desc: 'Play your first mini game', coins: 3,
    check: (s) => s.runs >= 1 },
  { id: 'fisher_10', name: 'Fisher', icon: '🐟', desc: 'Catch ten fish in total', coins: 5,
    check: (s) => s.fish >= 10 },
  { id: 'quiz_perfect', name: 'Perfect quiz', icon: '🧠', desc: 'Answer every question correctly', coins: 10,
    check: (s) => s.bestCorrect >= QUIZ_QUESTION_COUNT },
  { id: 'streak_7', name: 'Seven in a row', icon: '🔥', desc: 'Check in seven days in a row', coins: 10,
    check: (s) => s.bestStreak >= 7 },
  { id: 'checkin_30', name: 'Loyal member', icon: '📅', desc: 'Check in thirty times', coins: 15,
    check: (s) => s.checkins >= 30 },
  { id: 'water_5', name: 'Water keeper', icon: '💧', desc: 'Complete five water changes', coins: 15,
    check: (s) => s.waterChanges >= 5 },
  { id: 'task_20', name: 'Task master', icon: '✅', desc: 'Finish twenty tasks', coins: 15,
    check: (s) => s.tasks >= 20 },
  { id: 'top3', name: 'Podium', icon: '🏆', desc: 'Reach the top three of the board', coins: 20,
    check: (s) => s.rank !== null && s.rank <= 3 }
];

function achievementStatsOf(uidValue) {
  const key = String(uidValue);
  const runs = (db.gameRuns || []).filter((run) => String(run.uid) === key);
  const fishScore = runs.filter((run) => run.game === 'fishing')
    .reduce((sum, run) => sum + Number(run.score || 0), 0);
  const bestCorrect = runs.filter((run) => run.game === 'quiz')
    .reduce((max, run) => Math.max(max, Number(run.correct || 0)), 0);
  const checkins = (db.checkins || []).filter((row) => String(row.uid) === key);
  const bestStreak = checkins.reduce((max, row) => Math.max(max, Number(row.streak || 0)), 0);
  const row = buildAttendance().find((entry) => String(entry.uid) === key) || null;
  return {
    runs: runs.length,
    fish: Math.floor(fishScore / 3),
    bestCorrect,
    checkins: checkins.length,
    bestStreak,
    waterChanges: waterChangesOf(key, null),
    tasks: (db.taskRewards || []).filter((reward) => String(reward.uid) === key).length,
    rank: row && !row.provisional ? row.rank : null
  };
}

function checkAchievements(uidValue) {
  if (!uidValue) return [];
  const stats = achievementStatsOf(uidValue);
  db.achievements = db.achievements || [];
  const unlocked = [];
  for (const achievement of ACHIEVEMENTS) {
    const already = db.achievements.some((row) =>
      String(row.uid) === String(uidValue) && row.achievementId === achievement.id);
    if (already || !achievement.check(stats)) continue;
    db.achievements.push({
      id: uid(),
      uid: Number(uidValue),
      achievementId: achievement.id,
      coins: achievement.coins,
      at: Date.now()
    });
    unlocked.push(achievement);
  }
  if (unlocked.length) {
    if (db.achievements.length > 2000) db.achievements = db.achievements.slice(-2000);
    logEvent('points', `Achievements unlocked: ${unlocked.map((item) => item.name).join(', ')}`);
    scheduleSave();
  }
  return unlocked;
}

function achievementsOf(uidValue) {
  const key = String(uidValue);
  const unlocked = new Map();
  for (const row of db.achievements || []) {
    if (String(row.uid) === key) unlocked.set(row.achievementId, row.at || null);
  }
  return ACHIEVEMENTS.map((achievement) => ({
    id: achievement.id,
    name: achievement.name,
    icon: achievement.icon,
    desc: achievement.desc,
    coins: achievement.coins,
    unlocked: unlocked.has(achievement.id),
    at: unlocked.get(achievement.id) || null
  }));
}
const QUIZ_BANK = [
  { q: '珍珠主要由哪一類生物生成？', options: ['珊瑚', '蚌類', '海星', '水母'], answer: 1 },
  { q: '珍珠層主要由哪種物質一層層沉積而成？', options: ['碳酸鈣（珍珠質）', '二氧化矽', '纖維素', '蛋白角質'], answer: 0 },
  { q: '養殖珍珠時，植入母貝的「珠核」最常見的物料是？', options: ['玻璃珠', '淡水蚌殼磨成的圓珠', '不鏽鋼珠', '塑膠珠'], answer: 1 },
  { q: '珍珠養殖缸最理想的水溫範圍大約是？', options: ['5–10 °C', '12–16 °C', '20–28 °C', '32–38 °C'], answer: 2 },
  { q: '水質中的「TDS」代表甚麼？', options: ['溶解性總固體', '總氮量', '酸鹼值', '溶氧量'], answer: 0 },
  { q: '以下哪一項最能令珍珠貝健康成長？', options: ['水流停滯', '穩定的水質與充足溶氧', '每日大量換水', '完全遮光'], answer: 1 },
  { q: '珍珠貝屬於哪一種濾食方式？', options: ['主動捕獵', '過濾水中懸浮物', '吸食底泥', '光合作用'], answer: 1 },
  { q: '量度水質酸鹼度的單位是？', options: ['pH', 'ppm', 'mV', 'dH'], answer: 0 },
  { q: '「ORP」在養殖水體中主要反映甚麼？', options: ['水的氧化還原能力', '水的硬度', '鹽度', '光照強度'], answer: 0 },
  { q: '珍珠表面出現霧面或變黃，最常見的原因是？', options: ['水溫過低', '長時間日曬或乾燥保存', '水流太強', '珍珠層太厚'], answer: 1 },
  { q: '值日時發現水位過低，第一步應該？', options: ['立即大量加自來水', '先檢查感測器與漏水位置', '關掉所有電源', '忽略不理'], answer: 1 },
  { q: '珍珠養殖中「換水」的主要目的是？', options: ['稀釋廢物、補充礦物質', '降低室溫', '增加珍珠重量', '清潔魚缸外觀'], answer: 0 },
  { q: '以下哪一項不是珍珠的品質評級因素？', options: ['光澤', '表面瑕疵', '形狀', '珍珠貝的體重'], answer: 3 },
  { q: '淡水珍珠與海水珍珠最大的分別在於？', options: ['淡水珍珠由蚌孕育，海水珍珠由貝孕育', '淡水珍珠沒有珍珠層', '海水珍珠不能養殖', '兩者完全相同'], answer: 0 },
  { q: '水質測試中「KH」代表甚麼？', options: ['碳酸鹽硬度', '鈣硬度', '總氨', '溶氧'], answer: 0 },
  { q: '珍珠貝需要充足溶氧，最直接影響溶氧的是？', options: ['水溫與水流', '缸的顏色', '珍珠的數量', '室內燈光'], answer: 0 }
];

function dayStringOffset(days) {
  return dateStrOffset(days);
}

/* 以 uid + 日期做種子，確保同一日同一人拿到同一份題目。 */
function seededShuffle(list, seed) {
  const out = [...list];
  let state = seed >>> 0 || 1;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function seedFor(uidValue, date) {
  const text = `${date}:${uidValue}`;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/* 回傳當日題目（連原始索引，方便計分），唔會連答案送出。 */
function quizFor(uidValue, date) {
  const order = seededShuffle(QUIZ_BANK.map((_, index) => index), seedFor(uidValue, date))
    .slice(0, QUIZ_QUESTION_COUNT);
  return order.map((index) => ({
    index,
    q: QUIZ_BANK[index].q,
    options: QUIZ_BANK[index].options
  }));
}

function pointsFrom(rows) {
  return (rows || []).reduce((sum, row) => sum + Number(row.points || row.score || 0), 0);
}

function pointsByUidMap(rows) {
  const map = new Map();
  for (const row of rows || []) {
    const key = String(row.uid);
    map.set(key, (map.get(key) || 0) + Number(row.points || row.score || 0));
  }
  return map;
}

function todayRowsOf(rows, uidValue) {
  const key = String(uidValue);
  const today = todayStr();
  return (rows || []).filter((row) => String(row.uid) === key && row.date === today);
}

function checkinStatusOf(uidValue) {
  const mine = (db.checkins || []).filter((c) => String(c.uid) === String(uidValue));
  const today = todayStr();
  const todayRow = mine.find((c) => c.date === today) || null;
  const last = [...mine].sort((a, b) => (a.date < b.date ? 1 : -1))[0] || null;
  /* 連續日數只有在「今日已簽到」或「最後一次係昨日」時才算延續。 */
  let streak = last ? Number(last.streak || 1) : 0;
  if (!todayRow && last && last.date !== dayStringOffset(-1)) streak = 0;
  return { today: todayRow, last, streak };
}

function canUndoAward(user, award) {
  if (!user || !award) return false;
  if (user.role === 'teacher') return true;
  return String(award.byEmail || '').toLowerCase() === String(user.email || '').toLowerCase();
}
const LEVELS = [
  { min: 0,    name: 'Seaman' },
  { min: 120,  name: 'Deckhand' },
  { min: 280,  name: 'Aquanaut' },
  { min: 480,  name: 'Keeper' },
  { min: 720,  name: 'Senior Keeper' },
  { min: 1000, name: 'Pearl Master' },
  { min: 1400, name: 'Grand Master' },
  { min: 1900, name: 'Legend' }
];

function levelFor(xp) {
  let level = 1;
  for (let i = 0; i < LEVELS.length; i++) {
    if (xp >= LEVELS[i].min) level = i + 1;
  }
  const current = LEVELS[level - 1];
  const next = LEVELS[level] || null;
  return {
    level,
    name: current.name,
    floor: current.min,
    next: next ? next.min : null,
    into: next ? xp - current.min : 0,
    span: next ? next.min - current.min : 0
  };
}

function badgesFor(record, weekEntries, weekPresent, weekAbsent) {
  const badges = [];
  if (record.present >= 1) badges.push({ id: 'first', label: 'First dive', icon: '◐' });
  if (weekEntries.length >= 3 && weekAbsent === 0 && weekPresent >= 3) badges.push({ id: 'week', label: 'Perfect week', icon: '★' });
  if (record.present >= 10) badges.push({ id: 'century', label: 'Century club', icon: '✦' });
  const resolved = record.present + record.absent;
  if (resolved >= 5 && Math.round((record.present / resolved) * 1000) / 10 === 100) {
    badges.push({ id: 'flawless', label: 'Flawless', icon: '◈' });
  }
  return badges;
}

function manualPointsByUid() {
  const map = new Map();
  for (const award of db.pointAwards || []) {
    const key = String(award.uid);
    map.set(key, (map.get(key) || 0) + Number(award.points || 0));
  }
  return map;
}

function awardsByUid() {
  const map = new Map();
  for (const award of db.pointAwards || []) {
    const key = String(award.uid);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(award);
  }
  return map;
}

function buildAttendance() {
  const map = new Map();
  const byStudent = new Map();
  for (const student of db.students) {
    map.set(String(student.uid), {
      ...student,
      dutyCount: 0,
      present: 0,
      absent: 0,
      excused: 0,
      pending: 0
    });
    byStudent.set(String(student.uid), []);
  }

  /*
   * 請假：db.absences[date] 內的學生在該日缺席屬「合理缺席」，
   * 不扣 XP、不計入出席率，只作記錄，避免病假拖低排名。
   */
  for (const entry of db.duty) {
    const record = map.get(String(entry.uid));
    if (!record) continue;
    record.dutyCount += 1;
    const excused = entry.status === 'absent'
      && (db.absences[entry.date] || []).some((uid) => Number(uid) === Number(entry.uid));
    if (entry.status === 'present') record.present += 1;
    else if (excused) record.excused += 1;
    else if (entry.status === 'absent') record.absent += 1;
    else record.pending += 1;
    byStudent.get(String(entry.uid)).push(entry);
  }

  const manual = manualPointsByUid();
  const awardMap = awardsByUid();
  const checkinPoints = pointsByUidMap(db.checkins);
  const gamePoints = pointsByUidMap(db.gameRuns);
  const taskPoints = pointsByUidMap(db.taskRewards);

  const today = todayStr();
  const weekAgo = dateStrOffset(-6);

  const rows = [...map.values()].map((record) => {
    const resolved = record.present + record.absent;
    const rate = resolved ? Math.round((record.present / resolved) * 1000) / 10 : null;
    const attendancePoints = Math.max(0, record.present * XP_PER_PRESENT - record.absent * XP_PENALTY_ABSENT);
    const manualPoints = manual.get(String(record.uid)) || 0;
    const signedIn = checkinPoints.get(String(record.uid)) || 0;
    const played = gamePoints.get(String(record.uid)) || 0;
    const quests = taskPoints.get(String(record.uid)) || 0;
    const totalScore = attendancePoints + manualPoints + signedIn + played + quests;
    const lv = levelFor(totalScore);
    const entries = byStudent.get(String(record.uid)) || [];
    const weekEntries = entries.filter((e) => e.date >= weekAgo && e.date <= today);
    const weekPresent = weekEntries.filter((e) => e.status === 'present').length;
    const weekAbsent = weekEntries.filter((e) => e.status === 'absent').length;
    const customBadges = (record.badges || [])
      .map((id) => db.badges.find((b) => b.id === id))
      .filter(Boolean);
    const ownBadge = personalBadgeOf(record.uid);
    if (ownBadge) {
      customBadges.push({
        id: ownBadge.id, name: ownBadge.name, icon: ownBadge.icon,
        iconType: ownBadge.iconType, color: ownBadge.color, personal: true
      });
    }
    const gear = equipmentOf(record.uid);

    return {
      ...record,
      frame: gear.frame,
      title: gear.title,
      rate,
      contribution: record.present * 2 - record.absent,
      resolved,
      xp: attendancePoints,
      attendancePoints,
      checkinPoints: signedIn,
      gamePoints: played,
      taskPoints: quests,
      manualPoints,
      totalScore,
      awardCount: (awardMap.get(String(record.uid)) || []).length,
      provisional: totalScore < RANK_MIN_SCORE,
      level: lv.level,
      levelName: lv.name,
      levelFloor: lv.floor,
      levelNext: lv.next,
      levelInto: lv.into,
      levelSpan: lv.span,
      badges: badgesFor(record, weekEntries, weekPresent, weekAbsent),
      customBadges
    };
  });

  /* 正式排名：總分 → 出席率 → 出席次數 → 姓名；同分同名次（competition ranking）。 */
  const ranked = rows.filter((row) => !row.provisional).sort((a, b) =>
    b.totalScore - a.totalScore ||
    Number(b.rate || 0) - Number(a.rate || 0) ||
    b.present - a.present ||
    a.name.localeCompare(b.name));
  let lastScore = null;
  let lastRank = 0;
  ranked.forEach((row, index) => {
    if (lastScore === null || row.totalScore !== lastScore) {
      lastRank = index + 1;
      lastScore = row.totalScore;
    }
    row.rank = lastRank;
  });

  const watching = rows.filter((row) => row.provisional).sort((a, b) =>
    b.totalScore - a.totalScore || a.name.localeCompare(b.name));
  for (const row of watching) row.rank = null;

  return [...ranked, ...watching];
}

/*
 * 龍虎榜：任何登入會員都睇得到。只公開積分相關欄位，
 * 出席次數／出席率等內部統計唔會經呢個端點送出。
 */
function leaderboardRows() {
  return buildAttendance().map((row) => ({
    uid: row.uid,
    name: row.name,
    className: row.className || '',
    classNo: row.classNo || '',
    group: row.group || '',
    avatar: row.avatar || null,
    frame: row.frame || null,
    title: row.title || null,
    badges: row.badges || [],
    customBadges: row.customBadges || [],
    level: row.level,
    levelName: row.levelName,
    levelNext: row.levelNext,
    levelInto: row.levelInto,
    levelSpan: row.levelSpan,
    totalScore: row.totalScore,
    rank: row.rank,
    provisional: row.provisional
  }));
}

/* 由真實上報值組成當日一筆；沒有讀數的日子唔會出現空點。 */
function todayHealthRow() {
  return {
    date: todayStr(),
    temp: device.temp === null ? null : round(device.temp),
    ph: device.ph === null ? null : round(device.ph, 2),
    tds: device.tds === null ? null : Math.round(device.tds),
    level: device.level === null ? null : Math.round(device.level),
    levelValid: Boolean(device.levelValid)
  };
}

/* 每 5 分鐘把當前讀數落一筆，七日走勢全靠真實數據累積。 */
let lastHealthWrite = 0;
function recordHealthSample() {
  const now = Date.now();
  if (now - lastHealthWrite < 5 * 60 * 1000) return;
  if (device.temp === null && device.ph === null && device.tds === null && device.level === null) return;
  lastHealthWrite = now;
  const row = todayHealthRow();
  const index = db.health.findIndex((h) => h.date === row.date);
  if (index >= 0) db.health[index] = row; else db.health.push(row);
  if (db.health.length > 400) db.health = db.health.slice(-400);
  scheduleSave();
}

function healthSeries(days = 7) {
  const series = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    const date = dateStrOffset(-offset);
    const record = offset === 0 ? todayHealthRow() : db.health.find((h) => h.date === date);
    if (!record) continue;
    const hasValue = [record.temp, record.ph, record.tds, record.level].some((v) => v !== null && v !== undefined);
    if (hasValue) series.push({ ...record });
  }
  return series;
}

const ANALYSIS_RULES = {
  ph: {
    label: 'pH',
    causes: [
      'Uneaten food and waste breaking down into acid',
      'Large water change without water conditioner or buffering',
      'Probe drift from a stale calibration'
    ],
    actions: [
      'Perform a 15–20% water change with conditioned water',
      'Siphon leftover food and clean the filter intake',
      'Recalibrate the pH probe with 6.86 and 9.18 buffers'
    ]
  },
  tds: {
    label: 'TDS',
    causes: [
      'Evaporation concentrating dissolved solids between top-ups',
      'Overfeeding or excess food dissolving in the water',
      'Insufficient water exchange over the past week'
    ],
    actions: [
      'Top up with distilled water, not tank water',
      'Reduce feeding to one level scoop per session',
      'Schedule a 20% water change within 24 hours'
    ]
  },
  no3: {
    label: 'Nitrate (NO3)',
    causes: [
      'Overfeeding and infrequent water changes',
      'Insufficient plants or mature biofiltration',
      'Decaying plant matter releasing nitrate'
    ],
    actions: [
      'Perform a 20–25% water change with conditioned water',
      'Reduce feeding and remove any uneaten food',
      'Add fast-growing plants or check the biofilter media'
    ]
  },
  po4: {
    label: 'Phosphate (PO4)',
    causes: [
      'Tap water containing phosphate',
      'Uneaten food and fish waste',
      'Filter media exhausted and no longer binding phosphate'
    ],
    actions: [
      'Use conditioned or RO water for top-ups',
      'Cut feeding and siphon mulm from the substrate',
      'Replace the phosphate-removing filter media'
    ]
  },
  gh: {
    label: 'GH (general hardness)',
    causes: [
      'Soft source water with few dissolved minerals',
      'Peat or driftwood leaching tannins and softening',
      'RO-only top-ups diluting the mineral content'
    ],
    actions: [
      'Remineralise with a GH+ supplement following the label',
      'Add a small amount of coral or limestone chips',
      'Test GH after each water change until it stabilises'
    ]
  },
  kh: {
    label: 'KH (carbonate hardness)',
    causes: [
      'Low buffering from soft source water',
      'Biological processes consuming carbonate',
      'Infrequent mineral top-ups letting the buffer drop'
    ],
    actions: [
      'Add a KH buffer to stabilise the daily pH swing',
      'Increase aeration to off-gas excess CO2',
      'Test KH weekly until the reading holds steady'
    ]
  },
  temp: {
    label: 'Temperature',
    causes: [
      'Afternoon sun through the 5/F frosted glass raising tank temperature',
      'Chiller or thermostat not cycling correctly',
      'Return pump heat with reduced circulation'
    ],
    actions: [
      'Close the blind during peak afternoon sun',
      'Check the chiller setpoint and probe placement',
      'Increase surface agitation and confirm the filter pump is running'
    ]
  },
  level: {
    label: 'Water level',
    causes: [
      'Evaporation faster than the top-up rate',
      'Loose tubing or a slow leak at the bulkhead',
      'Top-up pump stopped early or the ultrasonic zero point drifted'
    ],
    actions: [
      'Check tubing joints and the drain valve for leaks',
      'Test the top-up pump manually and re-check the ultrasonic zero point',
      'Refill to the original level and watch the trend for an hour'
    ]
  },
  sensor: {
    label: 'Level sensor',
    causes: [
      'Ultrasonic sensor fouled by salt creep or condensation',
      'Loose UART wiring on the sensor header'
    ],
    actions: [
      'Wipe the sensor face and re-seat the connector',
      'Keep automatic top-up disabled until readings return'
    ]
  }
};

function buildInsights() {
  const series = healthSeries(7);
  const alerts = [];

  for (const record of series) {
    const add = (metric, severity, message) =>
      alerts.push({ id: `${record.date}-${metric}-${severity}`, date: record.date, metric, severity, message });

    if (!record.levelValid) add('sensor', 'critical', 'Level sensor offline');
    else if (record.level < 190) add('level', 'critical', `Level ${record.level} mm critically low`);
    else if (record.level < 205) add('level', 'warning', `Level ${record.level} mm below band`);
    else if (record.level > 315) add('level', 'critical', `Level ${record.level} mm at overflow`);
    else if (record.level > 305) add('level', 'warning', `Level ${record.level} mm high`);

    for (const a of evaluateWater(record)) add(a.metric, a.severity, a.message);
  }

  /* Latest manual test-kit snapshot covers NO3 / PO4 / GH / KH. */
  const latestTest = db.waterTests.length ? db.waterTests[db.waterTests.length - 1] : null;
  if (latestTest) {
    for (const a of evaluateWater(latestTest)) {
      if (['no3', 'po4', 'gh', 'kh'].includes(a.metric)) {
        alerts.push({ id: `${latestTest.date}-kit-${a.metric}-${a.severity}`, date: latestTest.date, metric: a.metric, severity: a.severity, message: `${a.message} (test-kit)` });
      }
    }
  }

  const metrics = [...new Set(alerts.map((a) => a.metric))];
  const worst = alerts.some((a) => a.severity === 'critical') ? 'critical'
    : alerts.length ? 'warning' : 'healthy';

  let summary;
  if (!alerts.length) {
    summary = 'All readings this week stayed inside the reference bands for temperature, pH, TDS and water level. The tank is stable — keep the weekly routine unchanged.';
  } else {
    const days = new Set(alerts.map((a) => a.date)).size;
    const parts = metrics.map((metric) => {
      const scoped = alerts.filter((a) => a.metric === metric);
      const latest = scoped[scoped.length - 1];
      const rule = ANALYSIS_RULES[metric];
      return `${rule ? rule.label : metric} (${latest.message})`;
    });
    summary = `${alerts.length} alert${alerts.length === 1 ? '' : 's'} across ${days} day${days === 1 ? '' : 's'}. The main concerns are ${parts.join(', ')}. The latest reading still suggests a fixable trend rather than a failed system.`;
  }

  const groups = metrics.map((metric) => {
    const rule = ANALYSIS_RULES[metric];
    const scoped = alerts.filter((a) => a.metric === metric);
    const latest = scoped[scoped.length - 1];
    return {
      metric,
      label: rule ? rule.label : metric,
      latest: latest ? latest.message : '',
      severity: scoped.some((a) => a.severity === 'critical') ? 'critical' : 'warning',
      causes: rule ? rule.causes.slice(0, 2) : [],
      actions: rule ? rule.actions.slice(0, 2) : []
    };
  });

  const causes = metrics.flatMap((metric) => ANALYSIS_RULES[metric] ? ANALYSIS_RULES[metric].causes.slice(0, 2) : []);
  const actions = metrics.flatMap((metric) => ANALYSIS_RULES[metric] ? ANALYSIS_RULES[metric].actions.slice(0, 2) : []);

  if (!alerts.length) {
    actions.push('Continue the weekly 15–20% water change');
    actions.push('Recalibrate the pH and TDS probes once a month');
  }

  return {
    range: { from: series[0] ? series[0].date : todayStr(), to: todayStr() },
    series,
    ranges: WATER_RANGES,
    tests: db.waterTests.slice(),
    alerts,
    status: worst,
    analysis: {
      summary,
      groups,
      causes: [...new Set(causes)],
      actions: [...new Set(actions)],
      confidence: alerts.length ? Math.min(0.92, 0.58 + alerts.length * 0.06) : 0.95,
      engine: 'Pearl Insight · rule-assisted'
    },
    generatedAt: nowIso()
  };
}

/* ------------------------------------------------------------------ */
/* Request helpers                                                     */
/* ------------------------------------------------------------------ */

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        const err = new Error('Payload too large');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req, 2 * 1024 * 1024);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    const err = new Error('Invalid JSON body');
    err.status = 400;
    throw err;
  }
}

function roleOf(req) {
  return String(req.headers['x-role'] || 'teacher').toLowerCase();
}

/* ------------------------------------------------------------------ */
/* Open platform (other societies push readings, we render dashboards) */
/* ------------------------------------------------------------------ */

const PLATFORM_SERIES_LIMIT = 720;
const PLATFORM_READING_RANGES = {
  temperature: [-10, 80],
  ph: [0, 14],
  tds: [0, 20000],
  level: [0, 100]
};

function platformSlugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'society';
}

function uniquePlatformSlug(org) {
  const base = platformSlugify(org);
  let slug = base;
  let n = 2;
  while (db.platformApps.some((app) => app.slug === slug)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  return slug;
}

function newPlatformKey() {
  return `pk_${crypto.randomBytes(16).toString('hex')}`;
}

function platformKeyHash(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

function platformAppByKey(req, url) {
  const raw = req.headers['x-api-key'] || (url && url.searchParams.get('key')) || '';
  const key = String(raw).trim();
  if (!/^pk_[a-f0-9]{32}$/.test(key)) return null;
  const hash = platformKeyHash(key);
  return db.platformApps.find((app) => app.keyHash === hash && app.status === 'approved') || null;
}

function platformAppSummary(app) {
  return {
    id: app.id,
    org: app.org,
    contact: app.contact,
    email: app.email,
    website: app.website || '',
    purpose: app.purpose || '',
    status: app.status,
    code: app.code,
    slug: app.slug || '',
    keyHint: app.keyHint || '',
    createdAt: app.createdAt,
    decidedAt: app.decidedAt || null,
    decidedBy: app.decidedBy || '',
    lastIngestAt: app.lastIngestAt || null,
    ingestCount: app.ingestCount || 0,
    managerUsername: (societyManagerOf(app.slug) || {}).username || ''
  };
}

/* 看板版型：widgets 由學會自行編排，存於 db.platformLayouts[slug]。
   驗證與前端 widgets.js 的規則保持一致（類型、寬度、欄位長度）。 */
const PLATFORM_WIDGET_TYPES = ['metric', 'gauge', 'chart', 'table', 'status', 'image', 'text'];
const PLATFORM_WIDGET_SPANS = [3, 4, 6, 12];
const PLATFORM_WIDGET_LIMIT = 24;

function platformLayoutWidget(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = PLATFORM_WIDGET_TYPES.includes(raw.type) ? raw.type : 'metric';
  const span = PLATFORM_WIDGET_SPANS.includes(Number(raw.span)) ? Number(raw.span) : 4;
  const widget = { type, span };
  if (type === 'metric' || type === 'gauge' || type === 'chart') {
    widget.metric = PLATFORM_READING_RANGES[raw.metric] ? raw.metric : 'temperature';
  }
  if (type === 'table') {
    widget.rows = Math.round(clamp(Number(raw.rows) || 4, 1, 12));
  }
  if (type === 'image') {
    const src = String(raw.src || '').trim();
    if (src && !/^(https?:\/\/|\/)[^\s"'<>]*$/i.test(src)) return null;
    widget.src = src.slice(0, 400);
    widget.caption = String(raw.caption || '').trim().slice(0, 60);
  }
  if (type === 'text') {
    const text = String(raw.text || '').trim().slice(0, 140);
    if (!text) return null;
    widget.text = text;
  }
  return widget;
}

function platformLayoutFromBody(body) {
  const list = Array.isArray(body.widgets) ? body.widgets.slice(0, PLATFORM_WIDGET_LIMIT) : [];
  const widgets = list.map(platformLayoutWidget).filter(Boolean);
  if (!widgets.length) return { error: 'Add at least one widget to the layout' };
  return {
    layout: {
      title: String(body.title || '').trim().slice(0, 60),
      theme: body.theme === 'dark' ? 'dark' : 'light',
      density: body.density === 'compact' ? 'compact' : 'cozy',
      widgets,
      updatedAt: nowIso()
    }
  };
}

function platformPoint(body) {
  const point = { at: nowIso() };
  let readings = 0;
  for (const [field, [min, max]] of Object.entries(PLATFORM_READING_RANGES)) {
    const raw = body[field];
    if (raw === undefined || raw === null || raw === '') continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) return { error: `${field} must be a number` };
    if (value < min || value > max) return { error: `${field} must be between ${min} and ${max}` };
    point[field] = Math.round(value * 100) / 100;
    readings += 1;
  }
  if (!readings) return { error: 'Provide at least one reading: temperature, ph, tds or level' };
  if (body.recordedAt) {
    const ts = Date.parse(body.recordedAt);
    if (Number.isFinite(ts) && Math.abs(Date.now() - ts) <= 7 * 24 * 3600 * 1000) {
      point.at = new Date(ts).toISOString();
    }
  }
  return { point, readings };
}

/* ------------------------------------------------------------------ */
/* Society Dashboard accounts                                          */
/*                                                                     */
/* Every approved society gets its own manager account plus any number  */
/* of student accounts. They are deliberately separate from the main    */
/* console accounts: a society token (prefix s2) is only accepted by    */
/* the /api/society/* endpoints and can never reach authUser().         */
/*                                                                     */
/* Passwords use the same scrypt hashing as the main site, but unlike   */
/* the console there is NO recoverable copy — an administrator can only */
/* reset a password, never read it back.                                */
/* ------------------------------------------------------------------ */

const SOCIETY_SESSION_TTL = 1000 * 60 * 60 * 12;
const SOCIETY_ROLES = ['manager', 'student'];

function societyAccounts() {
  db.societyAccounts = Array.isArray(db.societyAccounts) ? db.societyAccounts : [];
  return db.societyAccounts;
}

function societyAccountById(id) {
  return societyAccounts().find((a) => a.id === id) || null;
}

function societyManagerOf(slug) {
  return societyAccounts().find((a) => a.slug === slug && a.role === 'manager') || null;
}

function societyAppOf(slug) {
  return db.platformApps.find((item) =>
    item.slug === slug && item.status === 'approved' && item.publicView !== false) || null;
}

/* 帳戶名稱含 @ 視為學生電郵，否則視為 manager 用戶名。 */
function societyFindByLogin(login) {
  const key = String(login || '').trim().toLowerCase();
  if (!key) return null;
  return societyAccounts().find((a) => {
    if (a.role === 'student') return String(a.email || '').toLowerCase() === key;
    return String(a.username || '').toLowerCase() === key;
  }) || null;
}

function societyEmailTaken(email, ignoreId) {
  const key = String(email || '').trim().toLowerCase();
  return societyAccounts().some((a) => a.id !== ignoreId && String(a.email || '').toLowerCase() === key);
}

function societyPublicAccount(account) {
  return {
    id: account.id,
    slug: account.slug,
    role: account.role,
    name: account.name,
    username: account.username || '',
    email: account.email || '',
    mustChangePassword: Boolean(account.mustChangePassword),
    createdAt: account.createdAt || null,
    lastLoginAt: account.lastLoginAt || null
  };
}

function issueSocietyToken(account) {
  const payload = b64url(JSON.stringify({
    k: 'soc', i: account.id, x: Date.now() + SOCIETY_SESSION_TTL, v: Number(account.version) || 0
  }));
  return `s2.${payload}.${signPayload(payload)}`;
}

function verifySocietyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 's2') return null;
  const payload = parts[1];
  const given = Buffer.from(parts[2]);
  const want = Buffer.from(signPayload(payload));
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!data || data.k !== 'soc' || !data.i || !data.x || Date.now() > data.x) return null;
  const account = societyAccountById(data.i);
  if (!account) return null;
  if ((Number(data.v) || 0) !== (Number(account.version) || 0)) return null;
  return account;
}

function societyAuth(req, url) {
  return verifySocietyToken(bearerToken(req, url));
}

function societyPasswordSet(account, plain, options = {}) {
  account.password = hashPassword(plain);
  account.mustChangePassword = options.forceChange === true;
  if (options.bumpVersion !== false) account.version = (Number(account.version) || 0) + 1;
}

/* 核准時自動建立 manager；帳戶名稱直接採用 slug（每個 slug 唯一）。 */
function ensureSocietyManager(app) {
  const existing = societyManagerOf(app.slug);
  if (existing) return null;
  const password = tempPassword();
  const account = {
    id: uid(),
    slug: app.slug,
    role: 'manager',
    username: app.slug,
    email: String(app.email || '').toLowerCase(),
    name: `${app.org} manager`,
    password: hashPassword(password),
    version: 0,
    mustChangePassword: true,
    createdAt: nowIso(),
    firstLoginAt: null,
    lastLoginAt: null
  };
  societyAccounts().push(account);
  return { username: account.username, password };
}

const isAdmin = (role) => role === 'teacher';
const canEditDuty = (role) => role === 'teacher' || role === 'chairperson';
const canEditStudents = (role) => role === 'teacher';
const canManageBadges = (role) => role === 'teacher' || role === 'chairperson';
const canViewStudents = (role) => role === 'teacher' || role === 'chairperson';
const canViewAttendance = (role) => role === 'teacher' || role === 'chairperson';
const canManageFirmware = (role) => role === 'teacher';
const canControlPumps = (role) => role === 'teacher' || role === 'chairperson';

function normalizeStudent(input, base = {}) {
  const source = input || {};
  const rawUid = source.uid !== undefined ? source.uid : base.uid;
  const numericUid = Number(rawUid);
  if (!Number.isInteger(numericUid) || numericUid <= 0) {
    const err = new Error('uid must be a positive integer');
    err.status = 400;
    throw err;
  }

  const name = String(source.name !== undefined ? source.name : base.name || '').trim();
  if (!name) {
    const err = new Error('name is required');
    err.status = 400;
    throw err;
  }

  const pick = (key, max) => String(source[key] !== undefined ? source[key] : base[key] || '').trim().slice(0, max);
  const avatarLocked = source.avatarLocked !== undefined ? Boolean(source.avatarLocked) : Boolean(base.avatarLocked);
  /* When locked, the incoming avatar is ignored entirely — keep the saved one and skip validation. */
  const avatar = avatarLocked ? (base.avatar || null) : (source.avatar !== undefined ? source.avatar : base.avatar || null);

  if (!avatarLocked && avatar !== null && avatar !== undefined) {
    if (typeof avatar !== 'string' || !avatar.startsWith('data:image/')) {
      const err = new Error('avatar must be an image data URL');
      err.status = 400;
      throw err;
    }
    if (avatar.length > MAX_AVATAR) {
      const err = new Error('avatar is too large (max 400 KB encoded)');
      err.status = 413;
      throw err;
    }
  }

  const rawBadges = source.badges !== undefined ? source.badges : base.badges;
  const badges = Array.isArray(rawBadges)
    ? [...new Set(rawBadges.map((b) => String(b).trim()).filter((b) => b && b.length <= 40))].slice(0, 24)
    : [];

  return {
    uid: numericUid,
    name: name.slice(0, 60),
    className: pick('className', 12),
    classNo: pick('classNo', 8),
    group: pick('group', 20),
    avatar: avatar || null,
    avatarLocked,
    badges
  };
}

/* ------------------------------------------------------------------ */
/* Cloud drive（雲端硬碟：本機檔案庫 + 權限）                          */
/* ------------------------------------------------------------------ */

const DRIVE_DIR = path.join(DATA_DIR, 'drive');
const MAX_DRIVE_UPLOAD = 32 * 1024 * 1024;
const DRIVE_VISIBILITY = ['private', 'restricted', 'public'];
const DRIVE_ROLES = ['viewer', 'editor'];
const DRIVE_ACCESS_RANK = { viewer: 1, editor: 2, owner: 3 };
/* 資料夾顏色標籤（Google Drive 風格），只接受固定清單避免前端亂傳值。 */
const DRIVE_COLOR_IDS = new Set(['sun', 'teal', 'sky', 'coral', 'green', 'violet',
  'rose', 'brown', 'grey', 'navy', 'orange', 'lime', 'red']);

const DRIVE_MIME = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.zip': 'application/zip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

const DRIVE_VERSION_DIR = path.join(DATA_DIR, 'drive-versions');
const DRIVE_VERSION_LIMIT = 10;
const DRIVE_TRASH_DAYS = 30;

function driveById(id) {
  if (!id) return null;
  return db.drive.find((node) => node.id === id) || null;
}

function driveEmail(user) {
  return String((user && user.email) || '').trim().toLowerCase();
}

/* 多機（多個瀏覽器／裝置）即時同步：每次寫入都遞增修訂號並經 SSE 廣播。 */
function driveChanged(action, payload) {
  db.driveRev = Number(db.driveRev || 0) + 1;
  broadcast('drive', { rev: db.driveRev, action, ...(payload || {}), at: nowIso() });
}

function driveCleanName(value) {
  return String(value || '').trim().replace(/[\\/]+/g, '-').slice(0, 100);
}

/* Folder/file permissions cascade down the tree, so an ancestor grant
 * (member role or public) also opens its children. `private` stops the
 * cascade — it means "owner and administrators only". */
function driveAccess(node, user) {
  if (!node || !user) return null;
  if (user.role === 'teacher') return 'owner';
  const email = driveEmail(user);
  if (!email) return null;
  if (String(node.owner || '').toLowerCase() === email) return 'owner';

  const visibility = DRIVE_VISIBILITY.includes(node.visibility) ? node.visibility : 'private';
  if (visibility === 'private') return null;

  let best = null;
  const bump = (role) => {
    if (role && (!best || DRIVE_ACCESS_RANK[role] > DRIVE_ACCESS_RANK[best])) best = role;
  };
  const memberRole = (target) => {
    const hit = (target.members || []).find((m) => String(m.email || '').toLowerCase() === email);
    return hit && DRIVE_ROLES.includes(hit.role) ? hit.role : null;
  };

  if (visibility === 'public') bump('viewer');
  bump(memberRole(node));

  let cursor = node.parentId ? driveById(node.parentId) : null;
  let guard = 0;
  while (cursor && guard < 50) {
    if (String(cursor.owner || '').toLowerCase() === email) {
      bump('owner');
      break;
    }
    const cursorVisibility = DRIVE_VISIBILITY.includes(cursor.visibility) ? cursor.visibility : 'private';
    /* 私人資料夾是一道牆：不再向上繼承任何權限。 */
    if (cursorVisibility === 'private') break;
    if (cursorVisibility === 'public') bump('viewer');
    const hit = (cursor.members || []).find((m) => String(m.email || '').toLowerCase() === email);
    if (hit && DRIVE_ROLES.includes(hit.role)) bump(hit.role);
    cursor = cursor.parentId ? driveById(cursor.parentId) : null;
    guard += 1;
  }
  return best;
}

function driveCanWrite(access) {
  return access === 'owner' || access === 'editor';
}

function driveOwnerName(email) {
  const account = accountByEmail(email);
  return account ? account.name : String(email || '');
}

function driveBreadcrumb(node) {
  const trail = [];
  let cursor = node;
  let guard = 0;
  while (cursor && guard < 50) {
    trail.unshift({ id: cursor.id, name: cursor.name });
    cursor = cursor.parentId ? driveById(cursor.parentId) : null;
    guard += 1;
  }
  return trail;
}

function drivePathText(node) {
  return driveBreadcrumb(node).map((step) => step.name).join(' / ');
}

/* Sibling names are unique per folder — auto-suffix "name (2)" like a desktop OS. */
function driveUniqueName(parentId, name, ignoreId) {
  const used = new Set(
    db.drive
      .filter((node) => (node.parentId || null) === (parentId || null) && node.id !== ignoreId)
      .map((node) => String(node.name).toLowerCase())
  );
  if (!used.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let index = 2;
  while (used.has(`${base} (${index})${ext}`.toLowerCase())) index += 1;
  return `${base} (${index})${ext}`;
}

/* A folder and everything below it (used for recursive delete + move guards). */
function driveSubtreeIds(id) {
  const ids = [id];
  for (let i = 0; i < ids.length; i += 1) {
    for (const node of db.drive) {
      if (node.parentId === ids[i]) ids.push(node.id);
    }
  }
  return ids;
}

function driveVersionPath(nodeId, versionId) {
  return path.join(DRIVE_VERSION_DIR, nodeId, versionId);
}

/* 永久刪除單一節目的位元組與版本檔（元資料由呼叫方移除）。 */
async function drivePurgeBlobs(node) {
  if (node.type === 'file') {
    await fsp.unlink(path.join(DRIVE_DIR, node.id)).catch(() => {});
  }
  await fsp.rm(path.join(DRIVE_VERSION_DIR, node.id), { recursive: true, force: true }).catch(() => {});
}

async function drivePurgeTree(id) {
  const ids = driveSubtreeIds(id);
  for (const nodeId of ids) {
    const node = driveById(nodeId);
    if (node) await drivePurgeBlobs(node);
  }
  db.drive = db.drive.filter((node) => !ids.includes(node.id));
  return ids.length;
}

/* 還原：清掉整棵子樹的刪除標記；若上層仍在回收站，就放回根目錄。 */
function driveRestoreTree(node) {
  const parent = node.parentId ? driveById(node.parentId) : null;
  if (parent && parent.deletedAt) node.parentId = null;
  const ids = driveSubtreeIds(node.id);
  for (const nodeId of ids) {
    const entry = driveById(nodeId);
    if (!entry) continue;
    delete entry.deletedAt;
    delete entry.deletedBy;
  }
  node.updatedAt = nowIso();
  return ids.length;
}

/* 回收站只顯示「刪除根」，避免整棵子樹重複列出。 */
function driveTrashRoots() {
  return db.drive.filter((node) => {
    if (!node.deletedAt) return false;
    if (!node.parentId) return true;
    const parent = driveById(node.parentId);
    return !parent || !parent.deletedAt;
  });
}

/* 30 天後自動永久清除；每小時掃一次。 */
async function driveTrashSweep() {
  const cutoff = Date.now() - DRIVE_TRASH_DAYS * 24 * 60 * 60 * 1000;
  const expired = driveTrashRoots()
    .filter((node) => {
      const at = Date.parse(node.deletedAt);
      return Number.isFinite(at) && at < cutoff;
    })
    .map((node) => node.id);
  if (!expired.length) return;
  for (const id of expired) {
    if (driveById(id)) await drivePurgeTree(id);
  }
  scheduleSave();
  driveChanged('purge', { count: expired.length });
}

function driveItem(node, user, access) {
  const role = access || driveAccess(node, user);
  const revealMembers = role === 'owner' || role === 'editor';
  return {
    id: node.id,
    name: node.name,
    type: node.type,
    parentId: node.parentId || null,
    owner: node.owner,
    ownerName: driveOwnerName(node.owner),
    visibility: DRIVE_VISIBILITY.includes(node.visibility) ? node.visibility : 'private',
    members: revealMembers ? (node.members || []).map((m) => ({
      email: m.email,
      name: driveOwnerName(m.email),
      role: DRIVE_ROLES.includes(m.role) ? m.role : 'viewer'
    })) : null,
    size: node.type === 'file' ? Number(node.size || 0) : 0,
    mime: node.mime || '',
    folderColor: DRIVE_COLOR_IDS.has(node.folderColor) ? node.folderColor : null,
    access: role,
    path: drivePathText(node),
    hasShare: Boolean(node.shareToken),
    createdAt: node.createdAt || null,
    updatedAt: node.updatedAt || null,
    deletedAt: node.deletedAt || null,
    deletedBy: node.deletedBy || null,
    versions: node.type === 'file' ? (node.versions || []).length : 0
  };
}

/* 目前版本 + 歷史版本（新到舊）。 */
function driveVersionList(node) {
  const list = [{
    id: 'current',
    current: true,
    size: Number(node.size || 0),
    mime: node.mime || '',
    at: node.updatedAt || node.createdAt || null,
    by: node.updatedBy || node.owner || ''
  }];
  for (const version of node.versions || []) {
    list.push({
      id: version.id,
      current: false,
      size: Number(version.size || 0),
      mime: version.mime || '',
      at: version.at || null,
      by: version.by || ''
    });
  }
  return list;
}

function driveSort(a, b) {
  if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
  return String(a.name).localeCompare(String(b.name), 'en', { numeric: true, sensitivity: 'base' });
}

/* Only files (never folders) are streamed; the id is the on-disk filename
 * so a display-name rename never touches the stored bytes. */
async function streamDriveFile(res, node, asAttachment) {
  return sendDriveBytes(res, path.join(DRIVE_DIR, node.id), node.name, node.mime, asAttachment);
}

async function sendDriveBytes(res, filePath, name, mime, asAttachment) {
  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    return fail(res, 404, 'File data is missing from storage');
  }
  const safeName = String(name || 'file').replace(/[\r\n"]/g, '_');
  /* 上載的 HTML / SVG 一律當附件下載，避免同源儲存型 XSS。 */
  const inlineRisk = /html|svg|xml/i.test(mime || '');
  const asFile = asAttachment || inlineRisk;
  res.writeHead(200, {
    'Content-Type': mime || 'application/octet-stream',
    'Content-Length': stat.size,
    'Content-Disposition': `${asFile ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(filePath).pipe(res);
}

async function driveTrimVersions(node) {
  const extra = (node.versions || []).slice(DRIVE_VERSION_LIMIT);
  node.versions = (node.versions || []).slice(0, DRIVE_VERSION_LIMIT);
  for (const version of extra) {
    await fsp.unlink(driveVersionPath(node.id, version.id)).catch(() => {});
  }
}

/* 以新內容取代檔案：舊內容自動留一份版本，供「歷史」還原。
   上傳新版本同線上編輯器儲存都行同一條路。 */
async function driveReplaceContent(node, buf, user, incomingName) {
  const currentPath = path.join(DRIVE_DIR, node.id);
  let currentExists = true;
  try {
    await fsp.stat(currentPath);
  } catch {
    currentExists = false;
  }
  const versions = Array.isArray(node.versions) ? node.versions.slice() : [];
  if (currentExists) {
    const versionId = uid();
    await fsp.mkdir(path.join(DRIVE_VERSION_DIR, node.id), { recursive: true });
    await fsp.rename(currentPath, driveVersionPath(node.id, versionId));
    versions.unshift({
      id: versionId,
      size: Number(node.size || 0),
      mime: node.mime || '',
      at: node.updatedAt || node.createdAt || nowIso(),
      by: node.updatedBy || node.owner || ''
    });
  }
  await fsp.mkdir(DRIVE_DIR, { recursive: true });
  await fsp.writeFile(currentPath, buf);
  if (incomingName && incomingName !== node.name) {
    node.name = driveUniqueName(node.parentId, incomingName, node.id);
  }
  node.size = buf.length;
  node.mime = DRIVE_MIME[path.extname(node.name).toLowerCase()] || node.mime || 'application/octet-stream';
  node.versions = versions;
  await driveTrimVersions(node);
  node.updatedAt = nowIso();
  node.updatedBy = driveEmail(user);
  return node;
}

/* ------------------------------------------------------------------ */
/* API routes                                                          */
/* ------------------------------------------------------------------ */

async function handleApi(req, res, url, pathname) {
  const method = req.method || 'GET';
  const user = authUser(req, url);
  const role = user ? user.role : null;

  /* 帳號被要求更換密碼（新建／分享／管理員重設）時，除了改密與登出相關端點，其餘一律拒絕。 */
  if (user && user.mustChangePassword) {
    const passwordGateFree = ['/api/me', '/api/me/password', '/api/me/avatar', '/api/me/profile',
      '/api/logout', '/api/account/pin', '/api/health', '/api/unlock'];
    if (!passwordGateFree.includes(pathname)) {
      return fail(res, 403, 'You must change your password before continuing');
    }
  }

  if (pathname === '/api/health') {
    return json(res, 200, { ok: true, version: db.firmware.version, now: nowIso() });
  }

  /* ---- device link：ESP32 上報 / 取指令，Pi 取數 / 下指令 ---- */
  if (pathname === '/api/device/telemetry' && method === 'POST') {
    if (!DEVICE_KEY || String(req.headers['x-device-key'] || '') !== DEVICE_KEY) {
      return fail(res, 401, 'bad device key');
    }
    const body = await readJson(req);
    const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

    const t = num(body.t);
    const ph = num(body.ph);
    const tds = num(body.tds);
    const orp = num(body.orp);
    const level = num(body.level);
    if (Number.isFinite(t)) device.temp = t;
    if (Number.isFinite(ph)) device.ph = ph;
    if (Number.isFinite(tds)) device.tds = tds;
    if (Number.isFinite(orp)) {
      device.orp = orp;
      device.orpValid = true;
    } else if (body.orp === null || body.orp === 'null') {
      /* RS485／電極失效：唔好留住舊值，前端顯示 "--"（kiosk num(null)=NaN）。 */
      device.orp = null;
      device.orpValid = false;
    }
    if (Number.isFinite(level)) {
      device.level = level;
      device.levelValid = true;
    } else if (body.level === null || body.level === 'null') {
      device.levelValid = false;
    }
    if (Array.isArray(body.pump)) {
      pumps.topup = Boolean(body.pump[0]);
      pumps.filter = Boolean(body.pump[1]);
    }
    if (Number.isFinite(num(body.rssi))) device.rssi = Math.round(num(body.rssi));
    device.online = true;
    device.lastSeenAt = Date.now();
    device.scenario = 'live';
    recordHealthSample();

    link.seq = Number.isFinite(num(body.seq)) ? Math.round(num(body.seq)) : link.seq + 1;
    link.last = {
      at: Date.now(),
      seq: link.seq,
      t: Number.isFinite(t) ? t : null,
      ph: Number.isFinite(ph) ? ph : null,
      tds: Number.isFinite(tds) ? tds : null,
      orp: device.orpValid && Number.isFinite(Number(device.orp)) ? Number(device.orp) : null,
      level: device.levelValid ? device.level : null,
      pump: [pumps.topup ? 1 : 0, pumps.filter ? 1 : 0]
    };

    broadcast('state', stateSnapshot());
    return json(res, 200, { ok: true, seq: link.seq });
  }

  if (pathname === '/api/device/cmd' && method === 'GET') {
    if (!DEVICE_KEY || String(req.headers['x-device-key'] || '') !== DEVICE_KEY) {
      return fail(res, 401, 'bad device key');
    }
    return json(res, 200, link.cmds.shift() || {});
  }

  if (pathname === '/api/latest' && method === 'GET') {
    if (!PI_KEY || String(req.headers['x-pi-key'] || '') !== PI_KEY) {
      return fail(res, 401, 'bad pi key');
    }
    if (!link.last) return json(res, 200, { ok: true, age: null });
    return json(res, 200, {
      ok: true,
      device: 'boxb',
      seq: link.last.seq,
      ts: Math.floor(link.last.at / 1000),
      age: Math.round((Date.now() - link.last.at) / 100) / 10,
      t: link.last.t,
      ph: link.last.ph,
      tds: link.last.tds,
      orp: link.last.orp,
      level: link.last.level,
      pump: link.last.pump
    });
  }

  if (pathname === '/api/cmd' && method === 'POST') {
    if (!KIOSK_MODE && (!PI_KEY || String(req.headers['x-pi-key'] || '') !== PI_KEY)) {
      return fail(res, 401, 'bad pi key');
    }
    const body = await readJson(req);
    if (String(body.cmd || '') !== 'pump') return fail(res, 400, 'unknown cmd');
    const ch = String(body.ch || '');
    if (ch === '12v' && !device.levelValid) {
      return fail(res, 409, 'Water level sensor offline; top-up pump blocked');
    }
    if (ch === '12v' && device.level >= 305) {
      return fail(res, 409, 'Water level is already high; top-up blocked');
    }
    if (ch !== '12v' && ch !== '24v') return fail(res, 400, 'bad channel');

    const on = Boolean(body.on);
    if (ch === '12v') pumps.topup = on; else pumps.filter = on;
    const id = `c${++link.seq}`;
    link.cmds.push({ cmd: 'pump', ch, on, id });
    if (link.cmds.length > 32) link.cmds.shift();
    logEvent('pump', `Cloud command: ${ch === '12v' ? 'top-up' : 'filter'} ${on ? 'ON' : 'OFF'}`);
    broadcast('pumps', { ...pumps });
    broadcast('state', stateSnapshot());
    return json(res, 200, { ok: true, id });
  }

  /* ---- Pi kiosk（X-Pi-Key，瀏覽器不接觸 key）---- */
  const piHeader = String(req.headers['x-pi-key'] || '');
  const piAuthed = (Boolean(PI_KEY) && piHeader === PI_KEY) || (KIOSK_MODE && !piHeader);

  if (pathname === '/api/pi/bootstrap' && method === 'GET') {
    if (!piAuthed) return fail(res, 401, 'bad pi key');
    return json(res, 200, piBootstrap());
  }

  if (pathname === '/api/pi/checkin' && method === 'POST') {
    if (!piAuthed) return fail(res, 401, 'bad pi key');
    const body = await readJson(req);
    const name = String(body.name || '').trim();
    const card = String(body.card || '').trim();
    const cardRole = String(body.role || 'member').toLowerCase();
    const student = db.students.find((s) => String(s.uid) === card)
      || db.students.find((s) => s.name.toLowerCase() === name.toLowerCase())
      || null;
    const isAdminCard = cardRole === 'admin';
    const identity = {
      name: student ? student.name : (name || card || '已登記用戶'),
      card,
      uid: student ? student.uid : null,
      className: student ? student.className : '',
      classNo: student ? student.classNo : '',
      role: isAdminCard ? 'admin' : 'member',
      canOperate: true,
      canDebug: isAdminCard
    };
    logEvent('auth', `${identity.name} checked in${isAdminCard ? ' (admin)' : ''}`);
    broadcast('checkin', identity);
    return json(res, 200, {
      ok: true,
      identity,
      sessionMinutes: isAdminCard ? db.settings.adminSessionMinutes : db.settings.sessionMinutes
    });
  }

  if (pathname === '/api/pi/manual' && method === 'POST') {
    if (!piAuthed) return fail(res, 401, 'bad pi key');
    const body = await readJson(req);
    const metric = String(body.metric || '').toLowerCase();
    const allowed = ['no3', 'no2', 'nh4', 'po4', 'kh', 'ca', 'mg'];
    if (!allowed.includes(metric)) return fail(res, 400, 'unknown metric');
    const value = Number(body.value);
    if (!Number.isFinite(value) || value < 0 || value > 9999) return fail(res, 400, 'bad value');
    const reading = {
      id: `m${uid()}`,
      at: Date.now(),
      metric,
      value: Math.round(value * 1000) / 1000,
      by: String(body.by || 'kiosk').slice(0, 40),
      note: String(body.note || '').slice(0, 120)
    };
    db.manualReadings.unshift(reading);
    db.manualReadings = db.manualReadings.slice(0, 200);
    logEvent('manual', `${metric.toUpperCase()} = ${reading.value} (${reading.by})`);
    scheduleSave();
    broadcast('manual', reading);
    broadcast('state', stateSnapshot());
    return json(res, 201, { ok: true, reading });
  }

  if (pathname === '/api/pi/waterchange' && method === 'POST') {
    if (!piAuthed) return fail(res, 401, 'bad pi key');
    const body = await readJson(req);
    const action = String(body.action || '');
    const by = String(body.by || 'kiosk').slice(0, 40);
    if (action === 'start') return json(res, 200, { ok: true, ...startWaterChange(by) });
    if (action === 'extend') return json(res, 200, { ok: true, ...extendWaterChange(by) });
    if (action === 'finish') return json(res, 200, { ok: true, ...finishWaterChange(by, 'finished by operator') });
    if (action === 'cancel') return json(res, 200, { ok: true, ...cancelWaterChange(by) });
    return fail(res, 400, 'unknown action');
  }

  if (pathname === '/api/pi/crosscheck/item' && method === 'POST') {
    if (!piAuthed) return fail(res, 401, 'bad pi key');
    const body = await readJson(req);
    const cc = db.crosscheck;
    if (!cc) return fail(res, 409, 'no crosscheck');
    if (cc.completedAt) return fail(res, 409, 'crosscheck already completed');
    const item = cc.items.find((i) => String(i.id) === String(body.itemId));
    if (!item) return fail(res, 404, 'unknown item');
    const by = String(body.by || '').trim();
    const result = String(body.result || 'pass');
    if (result !== 'absent' && item.name && by
        && by.toLowerCase() !== item.name.toLowerCase()) {
      return json(res, 409, { ok: false, error: 'card_mismatch', expected: item.name });
    }
    item.status = ['pass', 'fail', 'absent'].includes(result) ? result : 'pass';
    item.checkedBy = by || null;
    item.at = Date.now();
    logEvent('water', `Cross-check ${item.title}: ${item.status}${by ? ` (${by})` : ''}`);

    const pending = cc.items.filter((i) => i.status === 'pending');
    if (!pending.length) {
      cc.completedAt = Date.now();
      db.crosscheckLog.unshift({ ...cc, items: cc.items.slice() });
      db.crosscheckLog = db.crosscheckLog.slice(0, 100);
      if (db.waterChange) db.waterChange.status = 'done';
      device.wcPhase = 'NONE';
      if (db.waterChange) {
        db.waterChangeLog.unshift({
          id: db.waterChange.id,
          startedAt: db.waterChange.startedAt,
          endedAt: db.waterChange.finishedAt || Date.now(),
          by: db.waterChange.by,
          status: 'done',
          extends: db.waterChange.extends
        });
        db.waterChangeLog = db.waterChangeLog.slice(0, 100);
        settleTasksForName(db.waterChange.by);
      }
      logEvent('water', 'Cross-check completed — water change closed');
    }
    wcPublish('crosscheck');
    return json(res, 200, { ok: true, crosscheck: cc });
  }

  if (pathname === '/api/pi/absence' && method === 'POST') {
    if (!piAuthed) return fail(res, 401, 'bad pi key');
    const body = await readJson(req);
    const student = db.students.find((s) => String(s.uid) === String(body.uid))
      || db.students.find((s) => s.name.toLowerCase() === String(body.name || '').trim().toLowerCase());
    if (!student) return fail(res, 404, 'student not found');
    const date = todayStr();
    const list = new Set((db.absences[date] || []).map(Number));
    if (body.absent === false) list.delete(Number(student.uid));
    else list.add(Number(student.uid));
    db.absences[date] = [...list];
    logEvent('student', `${student.name} marked ${body.absent === false ? 'present' : 'absent'}`);
    scheduleSave();
    broadcast('roster', { date, absent: db.absences[date] });
    broadcast('state', stateSnapshot());
    return json(res, 200, { ok: true, date, absent: db.absences[date] });
  }

  if (pathname === '/api/pi/debug' && method === 'POST') {
    if (!piAuthed) return fail(res, 401, 'bad pi key');
    const body = await readJson(req);
    const entry = {
      id: `d${uid()}`,
      at: Date.now(),
      level: ['info', 'warn', 'error'].includes(String(body.level)) ? String(body.level) : 'info',
      msg: String(body.msg || '').slice(0, 500),
      by: String(body.by || 'kiosk').slice(0, 40)
    };
    db.debugLogs.unshift(entry);
    db.debugLogs = db.debugLogs.slice(0, 200);
    scheduleSave();
    broadcast('debug', entry);
    return json(res, 201, { ok: true, entry });
  }

  /* ---- 管理端：Checklist 模板 / Ops 記錄 ---- */
  if (pathname === '/api/checklist' && method === 'GET') {
    if (!user) return fail(res, 401, 'Not signed in');
    return json(res, 200, { ok: true, templates: db.checklistTemplates });
  }

  if (pathname === '/api/checklist' && method === 'POST') {
    if (!isAdmin(role)) return fail(res, 403, 'Only a teacher account can edit the checklist');
    const body = await readJson(req);
    const rows = Array.isArray(body.templates) ? body.templates : [];
    const clean = rows
      .map((row, index) => ({
        id: String(row.id || `cl${index + 1}`).slice(0, 16),
        title: String(row.title || '').trim().slice(0, 40),
        hint: String(row.hint || '').trim().slice(0, 80)
      }))
      .filter((row) => row.title);
    if (!clean.length) return fail(res, 400, 'At least one checklist item is required');
    if (clean.length > 12) return fail(res, 400, 'Maximum 12 checklist items');
    db.checklistTemplates = clean;
    logEvent('water', `Checklist updated — ${clean.length} items`);
    scheduleSave();
    broadcast('checklist', clean);
    return json(res, 200, { ok: true, templates: clean });
  }

  const checklistMatch = pathname.match(/^\/api\/checklist\/([\w-]+)$/);
  if (checklistMatch && method === 'DELETE') {
    if (!isAdmin(role)) return fail(res, 403, 'Only a teacher account can edit the checklist');
    if (db.checklistTemplates.length <= 1) return fail(res, 409, 'Keep at least one item');
    db.checklistTemplates = db.checklistTemplates.filter((t) => t.id !== checklistMatch[1]);
    scheduleSave();
    broadcast('checklist', db.checklistTemplates);
    return json(res, 200, { ok: true, templates: db.checklistTemplates });
  }

  if (pathname === '/api/ops/absence' && method === 'POST') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only a teacher or chairperson can edit attendance');
    const body = await readJson(req);
    const student = db.students.find((s) => Number(s.uid) === Number(body.uid));
    if (!student) return fail(res, 404, 'student not found');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '')) ? String(body.date) : todayStr();
    const list = new Set((db.absences[date] || []).map(Number));
    if (body.absent === false) list.delete(Number(student.uid));
    else list.add(Number(student.uid));
    db.absences[date] = [...list];
    logEvent('student', `${student.name} marked ${body.absent === false ? 'present' : 'absent'}`);
    scheduleSave();
    broadcast('roster', { date, absent: db.absences[date] });
    broadcast('state', stateSnapshot());
    return json(res, 200, { ok: true, date, absent: db.absences[date] });
  }

  if (pathname === '/api/ops/log' && method === 'GET') {
    if (!user) return fail(res, 401, 'Not signed in');
    return json(res, 200, {
      ok: true,
      waterChanges: db.waterChangeLog.slice(0, 50),
      crosschecks: db.crosscheckLog.slice(0, 30),
      manual: db.manualReadings.slice(0, 100),
      debug: db.debugLogs.slice(0, 100),
      absences: db.absences
    });
  }

  /* ---- auth ---- */
  if (pathname === '/api/login' && method === 'POST') {
    if (!allAccounts().length) {
      return fail(res, 503, 'No account configured — set ADMIN_EMAIL and ADMIN_PASSWORD on the server');
    }
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    const ip = clientIp(req);
    const ipKey = `login-ip:${ip}`;
    const ipRate = hitRate(ipKey, 20, 10 * 60 * 1000);
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfter));
      return fail(res, 429, 'Too many sign-in attempts. Please try again later.');
    }
    const acctKey = `login-account:${ip}:${email}`;
    const acctRate = hitRate(acctKey, 8, 10 * 60 * 1000);
    if (!acctRate.allowed) {
      res.setHeader('Retry-After', String(acctRate.retryAfter));
      return fail(res, 429, 'Too many sign-in attempts for this account. Please try again later.');
    }

    const match = accountByEmail(email);
    if (!match) return fail(res, 401, 'Incorrect email or password');
    const effective = effectivePassword(match);
    const check = verifyPassword(password, effective);
    if (!check.ok) return fail(res, 401, 'Incorrect email or password');
    if (check.needsUpgrade) {
      db.userPasswords = db.userPasswords || {};
      db.userPasswords[match.email] = hashPassword(password);
      scheduleSave();
    }
    clearRate(ipKey);
    clearRate(acctKey);
    /* 記錄首次登入時間 —— 後台用它判斷是否仍 PENDING。 */
    const accountRecord = accountRecordOf(match.email);
    if (accountRecord) {
      accountRecord.lastLoginAt = Date.now();
      if (!accountRecord.firstLoginAt) accountRecord.firstLoginAt = Date.now();
      scheduleSave();
    } else if (match.builtin) {
      db.builtinAdmin = db.builtinAdmin || { createdAt: null, lastLoginAt: null };
      db.builtinAdmin.lastLoginAt = Date.now();
      if (!db.builtinAdmin.createdAt) db.builtinAdmin.createdAt = Date.now();
      scheduleSave();
    }
    logEvent('auth', `Signed in: ${match.email}`);
    /* 登入時同步一份可還原副本，令後台睇到用戶目前用緊嘅密碼。 */
    db.accountSecrets = db.accountSecrets || {};
    db.accountSecrets[match.email.toLowerCase()] = sealPassword(password);
    scheduleSave();
    const token = issueToken({ email: match.email });
    const safe = publicUser(match.email);
    /* 只簽發無狀態 token；舊的 sessions map 後備不再寫入，
       否則角色／密碼變更後舊 token 會經後備通道重生。 */
    return json(res, 200, { ok: true, token, user: safe });
  }

  if (pathname === '/api/me' && method === 'GET') {
    if (!user) return fail(res, 401, 'Not signed in');
    return json(res, 200, { ok: true, user });
  }

  if (pathname === '/api/me/avatar' && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    if (avatarPolicyOf(user.email) === 'locked') {
      return fail(res, 403, 'Avatar changes are locked for this account — ask an administrator');
    }
    const body = await readJson(req);
    const raw = body.avatar;
    let avatar = null;
    if (typeof raw === 'string' && raw.trim()) {
      const candidate = raw.trim();
      if (candidate.startsWith('data:image/')) {
        if (candidate.length > MAX_AVATAR) return fail(res, 413, 'Avatar is too large (max 400 KB encoded)');
        avatar = candidate;
      } else if (/^https?:\/\//i.test(candidate) && candidate.length <= 2048) {
        avatar = candidate.slice(0, 2048);
      } else {
        return fail(res, 400, 'Avatar must be an image upload or an http(s) link');
      }
    }
    const avatarKey = user.email.toLowerCase();
    if (avatar) {
      db.userAvatars[avatarKey] = avatar;
      /* 已交新頭像 → 解除「強制更換」標記 */
      if (db.forceAvatars && db.forceAvatars[avatarKey]) delete db.forceAvatars[avatarKey];
    } else {
      delete db.userAvatars[avatarKey];
    }
    const effective = userAvatar(user.email);
    for (const record of sessions.values()) {
      if (record.user && record.user.email.toLowerCase() === avatarKey) {
        record.user.avatar = effective;
        record.user.mustChangeAvatar = mustChangeAvatarOf(avatarKey);
      }
    }
    logEvent('account', `Avatar updated by ${user.name}`);
    scheduleSave();
    return json(res, 200, { ok: true, user: publicUser(user.email) || { ...user, avatar: effective } });
  }

  if (pathname === '/api/me/profile' && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    const body = await readJson(req);
    const teacher = isAdmin(user.role);

    /* 卡號只可以由老師喺後台綁定，學生端一律拒絕。 */
    if (body.studentUid !== undefined && !teacher) {
      return fail(res, 403, 'Only a teacher can link or unlink a student card');
    }

    const touchesClass = body.className !== undefined || body.classNo !== undefined;
    if (touchesClass && !teacher && !classSelfEditEnabled()) {
      const clean = (value, max) => String(value === null || value === undefined ? '' : value).trim().slice(0, max);
      const current = profileOf(user.email);
      const key = String(user.email).toLowerCase();
      db.classRequests = (db.classRequests || []).filter((r) => !(r.email === key && r.status === 'pending'));
      const request = {
        id: uid(),
        email: key,
        name: user.name,
        className: body.className !== undefined ? clean(body.className, 12) : current.className,
        classNo: body.classNo !== undefined ? clean(body.classNo, 8) : current.classNo,
        at: nowIso(),
        status: 'pending'
      };
      db.classRequests.push(request);
      logEvent('account', `Class change requested by ${user.name}`);
      scheduleSave();
      return json(res, 200, { ok: true, pending: true, request, user: publicUser(user.email) });
    }

    try {
      applyProfilePatch(user.email, body);
    } catch (err) {
      return fail(res, err.status || 400, err.message);
    }
    logEvent('account', `Class details updated by ${user.name}`);
    scheduleSave();
    return json(res, 200, { ok: true, user: publicUser(user.email) });
  }

  /* ---- 班級修改政策（老師開關） ---- */
  if (pathname === '/api/profile-policy') {
    if (!user) return fail(res, 401, 'Not signed in');
    if (method === 'GET') {
      return json(res, 200, { ok: true, classSelfEdit: classSelfEditEnabled() });
    }
    if (method === 'POST') {
      if (!isAdmin(user.role)) return fail(res, 403, 'Only a teacher can change this setting');
      const body = await readJson(req);
      db.settings.classSelfEdit = Boolean(body.classSelfEdit);
      logEvent('account', `Class self-edit ${db.settings.classSelfEdit ? 'enabled' : 'disabled'} by ${user.name}`);
      scheduleSave();
      return json(res, 200, { ok: true, classSelfEdit: db.settings.classSelfEdit });
    }
  }

  /* ---- 班級修改申請（老師審批） ---- */
  if (pathname === '/api/class-requests' && method === 'GET') {
    if (!user) return fail(res, 401, 'Not signed in');
    if (!isAdmin(user.role)) return fail(res, 403, 'Only a teacher account can review class changes');
    const list = (db.classRequests || [])
      .filter((r) => r.status === 'pending')
      .map((r) => ({ ...r, current: profileOf(r.email) }));
    return json(res, 200, { ok: true, requests: list });
  }

  const classReqMatch = pathname.match(/^\/api\/class-requests\/([^/]+)\/(approve|reject)$/);
  if (classReqMatch && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    if (!isAdmin(user.role)) return fail(res, 403, 'Only a teacher account can review class changes');
    const target = (db.classRequests || []).find((r) => r.id === classReqMatch[1] && r.status === 'pending');
    if (!target) return fail(res, 404, 'That request is no longer pending');
    target.decidedAt = nowIso();
    target.decidedBy = user.email;
    if (classReqMatch[2] === 'approve') {
      try {
        applyProfilePatch(target.email, { className: target.className, classNo: target.classNo });
      } catch (err) {
        return fail(res, err.status || 400, err.message);
      }
      target.status = 'approved';
      logEvent('account', `Class change approved for ${target.name || target.email} by ${user.name}`);
    } else {
      target.status = 'rejected';
      logEvent('account', `Class change rejected for ${target.name || target.email} by ${user.name}`);
    }
    scheduleSave();
    return json(res, 200, { ok: true });
  }

  /* ---- 老師刷卡綁定帳戶（讀卡器鍵盤輸入 + Enter） ---- */
  const linkCardMatch = pathname.match(/^\/api\/accounts\/([^/]+)\/link-card$/);
  if (linkCardMatch && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    if (!isAdmin(user.role)) return fail(res, 403, 'Only a teacher account can link cards');
    const email = decodeURIComponent(linkCardMatch[1]).trim().toLowerCase();
    const account = accountByEmail(email);
    if (!account) return fail(res, 404, 'Account not found');
    const body = await readJson(req);
    try {
      applyProfilePatch(email, { studentUid: body.uid === undefined ? null : body.uid });
    } catch (err) {
      return fail(res, err.status || 400, err.message);
    }
    const linked = profileOf(email);
    logEvent('account', linked.studentUid
      ? `Card ${linked.studentUid} linked to ${account.name} by ${user.name}`
      : `Card unlinked from ${account.name} by ${user.name}`);
    scheduleSave();
    return json(res, 200, { ok: true, account: accountSummary(account, { withPassword: true }) });
  }

  if (pathname === '/api/me/password' && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    const body = await readJson(req);
    const current = String(body.current || '');
    const next = String(body.next || '');
    if (next.length < 6) return fail(res, 400, 'New password must be at least 6 characters');
    const account = accountByEmail(user.email);
    if (!account) return fail(res, 404, 'Account not found');
    const effective = effectivePassword(account);
    if (!verifyPassword(current, effective).ok) return fail(res, 401, 'Current password is incorrect');
    /* 自己改密碼：不遞增版本號（當前 token 保持有效），並清掉「必須更改」標記。 */
    setAccountPassword(account.email, next, { forceChange: false, bumpVersion: false });
    logEvent('account', `Password changed by ${user.name}`);
    scheduleSave();
    return json(res, 200, { ok: true, user: publicUser(account.email) });
  }

  if (pathname === '/api/logout' && method === 'POST') {
    const token = bearerToken(req, url);
    if (token) sessions.delete(token);
    return json(res, 200, { ok: true });
  }

  /* ---- 鎖定畫面 PIN（僅管理員與主席） ---- */
  if (pathname === '/api/account/pin' && (method === 'POST' || method === 'DELETE')) {
    if (!user) return fail(res, 401, 'Not signed in');
    if (user.role !== 'teacher' && user.role !== 'chairperson') {
      return fail(res, 403, 'Lock PIN is only available to administrators and chairpersons');
    }
    const email = user.email.toLowerCase();
    db.accountPins = db.accountPins || {};
    if (method === 'DELETE') {
      delete db.accountPins[email];
      scheduleSave();
      logEvent('account', `Lock PIN removed by ${user.name}`);
      return json(res, 200, { ok: true, hasPin: false });
    }
    const body = await readJson(req);
    const pin = String(body.pin || '').trim();
    if (!/^\d{4,8}$/.test(pin)) return fail(res, 400, 'PIN must be 4–8 digits');
    db.accountPins[email] = hashPassword(pin);
    scheduleSave();
    logEvent('account', `Lock PIN set by ${user.name}`);
    return json(res, 200, { ok: true, hasPin: true });
  }

  if (pathname === '/events' && method === 'GET' && KIOSK_MODE) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 3000\n\n');
    res.write(`event: kiosk\ndata: ${JSON.stringify(piBootstrap())}\n\n`);
    kioskClients.add(res);

    const keep = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keep);
        kioskClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keep);
      kioskClients.delete(res);
    });
    return;
  }

  /* /api/system 由 Pi 本機 bridge（cloud_bridge.py）提供 reboot / HDMI 切換；
   * 雲端沒有 Pi 可呼叫時直接回 503，不再假裝成功。 */
  if (pathname === '/api/system' && method === 'POST' && KIOSK_MODE) {
    return fail(res, 503, 'No Pi bridge attached — system action unavailable');
  }

  /* 鎖定畫面解鎖：以 PIN 或密碼換取新 token（毋須舊 token）。 */
  if (pathname === '/api/unlock' && method === 'POST') {
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    const pin = String(body.pin || '').trim();
    const password = String(body.password || '');
    const key = `unlock:${clientIp(req)}:${email}`;
    const rate = hitRate(key, 8, 5 * 60 * 1000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfter));
      return fail(res, 429, 'Too many unlock attempts. Please try again later.');
    }
    const account = accountByEmail(email);
    if (!account) return fail(res, 401, 'Incorrect PIN or password');
    let allowed = false;
    if (pin) {
      const stored = db.accountPins && db.accountPins[email];
      if (stored) allowed = verifyPassword(pin, stored).ok;
    } else if (password) {
      allowed = verifyPassword(password, effectivePassword(account)).ok;
    }
    if (!allowed) return fail(res, 401, 'Incorrect PIN or password');
    clearRate(key);
    logEvent('account', `Console unlocked by ${account.name}`);
    return json(res, 200, { ok: true, token: issueToken({ email: account.email }), user: publicUser(account.email) });
  }

  /* 雲端硬碟的分享連結毋須登入（只開放 visibility = public 的檔案）。 */
  if (method === 'GET' && /^\/api\/drive\/shared\/[a-f0-9]{16,64}$/.test(pathname)) {
    return handleDrive(req, res, url, pathname, user);
  }

  /* ---- 開放平台：公開申請、查詢、看板 ---- */
  if (pathname === '/api/open/apply' && method === 'POST') {
    const rate = hitRate(`open-apply:${clientIp(req)}`, 5, 60 * 60 * 1000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfter));
      return fail(res, 429, 'Too many applications from this address. Please try again later.');
    }
    const body = await readJson(req);
    const org = String(body.org || '').trim();
    const contact = String(body.contact || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const purpose = String(body.purpose || '').trim();
    const website = String(body.website || '').trim();
    if (org.length < 2 || org.length > 80) return fail(res, 400, 'Organisation name must be 2–80 characters');
    if (contact.length < 2 || contact.length > 60) return fail(res, 400, 'Contact name must be 2–60 characters');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(res, 400, 'Enter a valid email address');
    if (purpose.length < 10 || purpose.length > 500) return fail(res, 400, 'Tell us how you plan to use the platform (10–500 characters)');
    if (website && !/^https?:\/\/\S+$/i.test(website)) return fail(res, 400, 'Website must start with http:// or https://');

    const existing = db.platformApps.find((app) =>
      app.status === 'pending' && app.email === email && app.org.toLowerCase() === org.toLowerCase());
    if (existing) return json(res, 200, { ok: true, code: existing.code, duplicate: true });

    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'APP-';
    for (let i = 0; i < 6; i += 1) code += alphabet[crypto.randomBytes(1)[0] % alphabet.length];
    const app = {
      id: uid(),
      code,
      org,
      contact,
      email,
      website,
      purpose,
      status: 'pending',
      slug: '',
      keyHash: '',
      keyHint: '',
      publicView: true,
      createdAt: nowIso(),
      decidedAt: null,
      decidedBy: '',
      lastIngestAt: null,
      ingestCount: 0
    };
    db.platformApps.push(app);
    scheduleSave();
    logEvent('platform', `Open platform application ${code} from ${org}`);
    return json(res, 201, { ok: true, code });
  }

  if (pathname === '/api/open/status' && method === 'GET') {
    const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
    const email = String(url.searchParams.get('email') || '').trim().toLowerCase();
    if (!code || !email) return fail(res, 400, 'Application code and email are required');
    const app = db.platformApps.find((item) => item.code === code && item.email === email);
    if (!app) return fail(res, 404, 'No application matches that code and email');
    return json(res, 200, {
      ok: true,
      application: {
        org: app.org,
        code: app.code,
        status: app.status,
        createdAt: app.createdAt,
        decidedAt: app.decidedAt || null,
        slug: app.status === 'approved' ? app.slug : ''
      }
    });
  }

  if (pathname === '/api/open/directory' && method === 'GET') {
    const orgs = db.platformApps
      .filter((app) => app.status === 'approved' && app.publicView !== false)
      .map((app) => {
        const store = db.platformData[app.slug] || {};
        return {
          name: app.org,
          slug: app.slug,
          lastIngestAt: app.lastIngestAt || null,
          updatedAt: store.updatedAt || null,
          latest: store.latest || null
        };
      })
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return json(res, 200, { ok: true, orgs });
  }

  if (method === 'GET' && /^\/api\/open\/orgs\/[a-z0-9-]{2,60}$/.test(pathname)) {
    const slug = pathname.slice('/api/open/orgs/'.length);
    const app = db.platformApps.find((item) =>
      item.slug === slug && item.status === 'approved' && item.publicView !== false);
    if (!app) return fail(res, 404, 'Dashboard not found');
    const store = db.platformData[slug] || { series: [] };
    return json(res, 200, {
      ok: true,
      org: { name: app.org, slug, website: app.website || '' },
      latest: store.latest || null,
      series: (store.series || []).slice(-180),
      updatedAt: store.updatedAt || null,
      lastIngestAt: app.lastIngestAt || null,
      layout: db.platformLayouts[slug] || null
    });
  }

  if (pathname === '/api/open/v1/ingest' && method === 'POST') {
    const app = platformAppByKey(req, url);
    if (!app) return fail(res, 401, 'Invalid or suspended API key');
    const rate = hitRate(`open-ingest:${app.slug}`, 120, 60 * 1000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfter));
      return fail(res, 429, 'Rate limit exceeded (120 requests per minute)');
    }
    const body = await readJson(req);
    const parsed = platformPoint(body);
    if (parsed.error) return fail(res, 400, parsed.error);
    const store = db.platformData[app.slug] || { series: [] };
    store.series = Array.isArray(store.series) ? store.series : [];
    store.series.push(parsed.point);
    if (store.series.length > PLATFORM_SERIES_LIMIT) {
      store.series = store.series.slice(-PLATFORM_SERIES_LIMIT);
    }
    store.latest = parsed.point;
    store.updatedAt = parsed.point.at;
    db.platformData[app.slug] = store;
    app.lastIngestAt = nowIso();
    app.ingestCount = (app.ingestCount || 0) + 1;
    scheduleSave();
    return json(res, 201, {
      ok: true,
      receivedAt: parsed.point.at,
      readings: parsed.readings,
      stored: store.series.length
    });
  }

  if (pathname === '/api/open/v1/latest' && method === 'GET') {
    const app = platformAppByKey(req, url);
    if (!app) return fail(res, 401, 'Invalid or suspended API key');
    const store = db.platformData[app.slug] || {};
    return json(res, 200, {
      ok: true,
      org: app.org,
      latest: store.latest || null,
      updatedAt: store.updatedAt || null,
      samples: (store.series || []).length
    });
  }

  /* ---- 開放平台：學會自助編排自己的公開看板 ---- */
  if (pathname === '/api/open/v1/layout' && (method === 'GET' || method === 'PUT' || method === 'DELETE')) {
    const app = platformAppByKey(req, url);
    if (!app) return fail(res, 401, 'Invalid or suspended API key');

    if (method === 'GET') {
      return json(res, 200, { ok: true, slug: app.slug, layout: db.platformLayouts[app.slug] || null });
    }

    const rate = hitRate(`open-layout:${app.slug}`, 30, 60 * 1000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfter));
      return fail(res, 429, 'Rate limit exceeded (30 layout changes per minute)');
    }

    if (method === 'DELETE') {
      delete db.platformLayouts[app.slug];
      scheduleSave();
      logEvent('platform', `Dashboard layout reset for ${app.org}`);
      return json(res, 200, { ok: true, slug: app.slug, layout: null });
    }

    const body = await readJson(req);
    const parsed = platformLayoutFromBody(body);
    if (parsed.error) return fail(res, 400, parsed.error);
    db.platformLayouts[app.slug] = parsed.layout;
    scheduleSave();
    logEvent('platform', `Dashboard layout updated for ${app.org}`);
    return json(res, 200, { ok: true, slug: app.slug, layout: parsed.layout });
  }

  /* ---- Society Dashboard：學會自助登入（獨立於主站帳號） ---- */
  if (pathname === '/api/society/login' && method === 'POST') {
    const body = await readJson(req);
    const login = String(body.login || '').trim();
    const password = String(body.password || '');
    if (!login || !password) return fail(res, 400, 'Enter your account name and password');

    const ip = clientIp(req);
    const ipKey = `soc-login-ip:${ip}`;
    const ipRate = hitRate(ipKey, 20, 10 * 60 * 1000);
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfter));
      return fail(res, 429, 'Too many sign-in attempts. Please try again later.');
    }
    const acctKey = `soc-login:${ip}:${login.toLowerCase()}`;
    const acctRate = hitRate(acctKey, 8, 10 * 60 * 1000);
    if (!acctRate.allowed) {
      res.setHeader('Retry-After', String(acctRate.retryAfter));
      return fail(res, 429, 'Too many sign-in attempts for this account. Please try again later.');
    }

    const account = societyFindByLogin(login);
    if (!account) return fail(res, 401, 'Incorrect account name or password');
    const check = verifyPassword(password, account.password);
    if (!check.ok) return fail(res, 401, 'Incorrect account name or password');

    const app = db.platformApps.find((item) => item.slug === account.slug);
    if (!app || app.status === 'suspended') {
      return fail(res, 403, 'Dashboard access for this society is suspended');
    }
    if (check.needsUpgrade) account.password = hashPassword(password);

    clearRate(ipKey);
    clearRate(acctKey);
    account.lastLoginAt = Date.now();
    if (!account.firstLoginAt) account.firstLoginAt = Date.now();
    scheduleSave();
    logEvent('society', `Society sign-in: ${account.name} (${account.slug})`);
    return json(res, 200, {
      ok: true,
      token: issueSocietyToken(account),
      account: societyPublicAccount(account)
    });
  }

  if (pathname === '/api/society/me' && method === 'GET') {
    const account = societyAuth(req, url);
    if (!account) return fail(res, 401, 'Not signed in');
    return json(res, 200, { ok: true, account: societyPublicAccount(account) });
  }

  if (pathname === '/api/society/logout' && method === 'POST') {
    return json(res, 200, { ok: true });
  }

  if (pathname === '/api/society/password' && method === 'POST') {
    const account = societyAuth(req, url);
    if (!account) return fail(res, 401, 'Sign in to continue');
    const body = await readJson(req);
    const current = String(body.current || '');
    const next = String(body.next || '');
    if (next.length < 6) return fail(res, 400, 'New password must be at least 6 characters');
    if (!verifyPassword(current, account.password).ok) {
      return fail(res, 401, 'Current password is incorrect');
    }
    /* 自己改密碼：不遞增版本號，當前 token 保持有效（與主站一致）。 */
    societyPasswordSet(account, next, { forceChange: false, bumpVersion: false });
    scheduleSave();
    logEvent('society', `Password changed by ${account.name}`);
    return json(res, 200, { ok: true, account: societyPublicAccount(account) });
  }

  if (pathname === '/api/society/dashboard' && method === 'GET') {
    const account = societyAuth(req, url);
    if (!account) return fail(res, 401, 'Sign in to continue');
    const app = societyAppOf(account.slug);
    if (!app) return fail(res, 404, 'This society does not have a live dashboard');
    const store = db.platformData[app.slug] || { series: [] };
    return json(res, 200, {
      ok: true,
      org: { name: app.org, slug: app.slug, website: app.website || '' },
      latest: store.latest || null,
      series: (store.series || []).slice(-180),
      updatedAt: store.updatedAt || null,
      lastIngestAt: app.lastIngestAt || null,
      layout: db.platformLayouts[app.slug] || null
    });
  }

  if (pathname === '/api/society/students' && method === 'GET') {
    const account = societyAuth(req, url);
    if (!account) return fail(res, 401, 'Sign in to continue');
    if (account.role !== 'manager') return fail(res, 403, 'Only the society manager can manage students');
    const students = societyAccounts()
      .filter((a) => a.slug === account.slug && a.role === 'student')
      .map((a) => ({
        id: a.id,
        name: a.name,
        email: a.email,
        mustChangePassword: Boolean(a.mustChangePassword),
        createdAt: a.createdAt || null,
        lastLoginAt: a.lastLoginAt || null
      }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return json(res, 200, { ok: true, students });
  }

  if (pathname === '/api/society/students' && method === 'POST') {
    const account = societyAuth(req, url);
    if (!account) return fail(res, 401, 'Sign in to continue');
    if (account.role !== 'manager') return fail(res, 403, 'Only the society manager can manage students');
    const rate = hitRate(`soc-students:${account.slug}`, 30, 60 * 60 * 1000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfter));
      return fail(res, 429, 'Too many student accounts created. Please try again later.');
    }
    const body = await readJson(req);
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const chosen = String(body.password || '');
    if (name.length < 2 || name.length > 60) return fail(res, 400, 'Student name must be 2–60 characters');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(res, 400, 'Enter a valid email address');
    if (chosen && chosen.length < 6) return fail(res, 400, 'Temporary password must be at least 6 characters');
    if (societyEmailTaken(email)) return fail(res, 409, 'That email already has a society account');

    const password = chosen || tempPassword();
    const student = {
      id: uid(),
      slug: account.slug,
      role: 'student',
      username: '',
      email,
      name,
      password: hashPassword(password),
      version: 0,
      mustChangePassword: true,
      createdAt: nowIso(),
      firstLoginAt: null,
      lastLoginAt: null
    };
    societyAccounts().push(student);
    scheduleSave();
    logEvent('society', `Student ${email} added to ${account.slug}`);
    /* 臨時密碼只回傳這一次 —— 系統不保存可還原副本。 */
    return json(res, 201, {
      ok: true,
      student: {
        id: student.id, name: student.name, email: student.email,
        mustChangePassword: true, createdAt: student.createdAt, lastLoginAt: null
      },
      password
    });
  }

  if (method === 'POST' && /^\/api\/society\/students\/[a-f0-9]{10}\/reset$/.test(pathname)) {
    const account = societyAuth(req, url);
    if (!account) return fail(res, 401, 'Sign in to continue');
    if (account.role !== 'manager') return fail(res, 403, 'Only the society manager can manage students');
    const id = pathname.split('/')[4];
    const target = societyAccountById(id);
    if (!target || target.slug !== account.slug || target.role !== 'student') {
      return fail(res, 404, 'Student not found');
    }
    const password = tempPassword();
    societyPasswordSet(target, password, { forceChange: true, bumpVersion: true });
    scheduleSave();
    logEvent('society', `Password reset for ${target.email} (${account.slug})`);
    return json(res, 200, {
      ok: true,
      student: {
        id: target.id, name: target.name, email: target.email,
        mustChangePassword: true, createdAt: target.createdAt, lastLoginAt: target.lastLoginAt
      },
      password
    });
  }

  if (method === 'DELETE' && /^\/api\/society\/students\/[a-f0-9]{10}$/.test(pathname)) {
    const account = societyAuth(req, url);
    if (!account) return fail(res, 401, 'Sign in to continue');
    if (account.role !== 'manager') return fail(res, 403, 'Only the society manager can manage students');
    const id = pathname.split('/')[4];
    const target = societyAccountById(id);
    if (!target || target.slug !== account.slug || target.role !== 'student') {
      return fail(res, 404, 'Student not found');
    }
    db.societyAccounts = societyAccounts().filter((a) => a.id !== id);
    scheduleSave();
    logEvent('society', `Student ${target.email} removed from ${account.slug}`);
    return json(res, 200, { ok: true, removed: id });
  }

  /* Google 日曆等外部服務訂閱時唔會帶 Bearer token，所以呢個端點
     要放在登入閘之前，靠自己嘅 feed token 驗證（唯讀、只出 ICS）。 */
  if (pathname === '/api/activities/feed.ics' && method === 'GET') {
    const token = String(url.searchParams.get('token') || '');
    if (!db.calendarFeedToken || token !== db.calendarFeedToken) {
      return fail(res, 403, 'Invalid calendar link');
    }
    const items = db.activities.map((a, i) => ({ ...a, id: a.id || `pearl-${a.date}-${i}` }));
    const text = buildIcsCalendar(items);
    res.writeHead(200, {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    return res.end(text);
  }

  if (!user) {
    return fail(res, 401, 'Sign in to continue');
  }

  /* ---- 開放平台：管理員審批與發 Key ---- */
  if (pathname === '/api/open/admin/apps' && method === 'GET') {
    if (!isAdmin(user.role)) return fail(res, 403, 'Only administrators can manage the open platform');
    return json(res, 200, { ok: true, apps: db.platformApps.map(platformAppSummary) });
  }

  if (method === 'POST' && /^\/api\/open\/admin\/apps\/[a-f0-9]{10}\/(approve|reject|suspend|resume|rotate)$/.test(pathname)) {
    if (!isAdmin(user.role)) return fail(res, 403, 'Only administrators can manage the open platform');
    const match = pathname.match(/^\/api\/open\/admin\/apps\/([a-f0-9]{10})\/(approve|reject|suspend|resume|rotate)$/);
    const appId = match[1];
    const action = match[2];
    const app = db.platformApps.find((item) => item.id === appId);
    if (!app) return fail(res, 404, 'Application not found');

    let key = '';
    let manager = null;
    if (action === 'approve') {
      if (app.status !== 'approved') {
        app.status = 'approved';
        app.slug = app.slug || uniquePlatformSlug(app.org);
        app.decidedAt = nowIso();
        app.decidedBy = user.email;
        key = newPlatformKey();
        app.keyHash = platformKeyHash(key);
        app.keyHint = `${key.slice(0, 11)}…`;
        manager = ensureSocietyManager(app);
        logEvent('platform', `Open platform access approved for ${app.org}`);
      }
    } else if (action === 'reject') {
      app.status = 'rejected';
      app.decidedAt = nowIso();
      app.decidedBy = user.email;
      logEvent('platform', `Open platform application ${app.code} rejected`);
    } else if (action === 'suspend') {
      if (app.status !== 'approved') return fail(res, 400, 'Only approved societies can be suspended');
      app.status = 'suspended';
      logEvent('platform', `Open platform access suspended for ${app.org}`);
    } else if (action === 'resume') {
      if (app.status !== 'suspended') return fail(res, 400, 'This society is not suspended');
      app.status = 'approved';
      logEvent('platform', `Open platform access resumed for ${app.org}`);
    } else if (action === 'rotate') {
      if (app.status !== 'approved') return fail(res, 400, 'Approve the application before rotating its key');
      key = newPlatformKey();
      app.keyHash = platformKeyHash(key);
      app.keyHint = `${key.slice(0, 11)}…`;
      logEvent('platform', `Open platform API key rotated for ${app.org}`);
    }

    scheduleSave();
    return json(res, 200, { ok: true, app: platformAppSummary(app), key: key || null, manager });
  }

  /* 學會 manager 忘記密碼：只可重設，永不回傳舊密碼。 */
  if (method === 'POST' && /^\/api\/open\/admin\/apps\/[a-f0-9]{10}\/manager-reset$/.test(pathname)) {
    if (!isAdmin(user.role)) return fail(res, 403, 'Only administrators can manage the open platform');
    const appId = pathname.split('/')[5];
    const app = db.platformApps.find((item) => item.id === appId);
    if (!app) return fail(res, 404, 'Application not found');
    if (app.status !== 'approved' || !app.slug) {
      return fail(res, 400, 'Approve the application before resetting its manager password');
    }
    let account = societyManagerOf(app.slug);
    let password;
    if (!account) {
      const created = ensureSocietyManager(app);
      if (!created) return fail(res, 500, 'Could not create a manager account');
      account = societyManagerOf(app.slug);
      password = created.password;
    } else {
      password = tempPassword();
      societyPasswordSet(account, password, { forceChange: true, bumpVersion: true });
      account.firstLoginAt = null;
    }
    scheduleSave();
    logEvent('platform', `Society manager password reset for ${app.org}`);
    return json(res, 200, {
      ok: true,
      app: platformAppSummary(app),
      manager: { username: account.username, password }
    });
  }

  if (pathname === '/api/state' && method === 'GET') {
    return json(res, 200, { ok: true, ...stateSnapshot() });
  }

  if (pathname === '/api/events' && method === 'GET') {
    return json(res, 200, { ok: true, events: db.events });
  }

  if (pathname === '/api/stream' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 3000\n\n');
    res.write(`event: state\ndata: ${JSON.stringify(stateSnapshot())}\n\n`);
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
    return;
  }

  /* ---- pumps ---- */
  if (pathname === '/api/pumps' && method === 'POST') {
    if (!canControlPumps(role)) return fail(res, 403, 'Only a teacher or chairperson can control the pumps');
    const body = await readJson(req);
    const wantFilter = body.filter === undefined ? pumps.filter : Boolean(body.filter);
    const wantTopup = body.topup === undefined ? pumps.topup : Boolean(body.topup);

    if (device.state === 'FAULT') {
      return fail(res, 409, 'Device is in FAULT; clear the fault before remote pump control');
    }
    if (wantTopup && !device.levelValid) {
      return fail(res, 409, 'Water level sensor offline; top-up pump blocked');
    }
    if (wantTopup && device.level >= 305) {
      return fail(res, 409, 'Water level is already high; top-up blocked');
    }

    const changes = [];
    const queued = [];
    if (wantFilter !== pumps.filter) {
      changes.push(`filter ${wantFilter ? 'ON' : 'OFF'}`);
      queued.push({ ch: '24v', on: wantFilter });
    }
    if (wantTopup !== pumps.topup) {
      changes.push(`top-up ${wantTopup ? 'ON' : 'OFF'}`);
      queued.push({ ch: '12v', on: wantTopup });
    }

    pumps.filter = wantFilter;
    pumps.topup = wantTopup;

    for (const item of queued) {
      link.cmds.push({ cmd: 'pump', ch: item.ch, on: item.on, id: `c${++link.seq}` });
    }
    if (link.cmds.length > 32) link.cmds.splice(0, link.cmds.length - 32);

    if (changes.length) {
      logEvent('pump', `Remote command: ${changes.join(', ')}`);
      broadcast('pumps', { ...pumps });
      broadcast('state', stateSnapshot());
    }
    return json(res, 200, { ok: true, pumps: { ...pumps } });
  }

  /* ---- OTA ---- */
  if (pathname === '/api/ota' && method === 'GET') {
    if (!canManageFirmware(role)) return fail(res, 403, 'Only a teacher account can manage firmware');
    return json(res, 200, {
      ok: true,
      firmware: { ...db.firmware },
      jobs: db.otaJobs.slice(0, 8)
    });
  }

  if (pathname === '/api/ota' && method === 'POST') {
    if (!canManageFirmware(role)) return fail(res, 403, 'Only a teacher account can manage firmware');
    /* 未有真實 OTA 通道（ESP32 未實作 /api/device/ota），唔再用假進度冒充成功。 */
    return fail(res, 501, 'OTA is not wired to a real device yet');
  }

  /* ---- students ---- */
  if (pathname === '/api/students' && method === 'GET') {
    if (!canViewStudents(role)) return fail(res, 403, 'Only a teacher or chairperson can view the student register');
    return json(res, 200, { ok: true, students: db.students });
  }

  /* Simulate a card swipe on the reader: device returns a fresh UID to the panel. */
  if (pathname === '/api/students/scan-card' && method === 'POST') {
    if (!canEditStudents(role)) return fail(res, 403, 'Only a teacher account can register cards');
    const used = new Set(db.students.map((s) => Number(s.uid)));
    let uid = 10000 + Math.floor(Math.random() * 8999) + 1;
    let guard = 0;
    while (used.has(uid) && guard < 50) {
      uid = 10000 + Math.floor(Math.random() * 8999) + 1;
      guard += 1;
    }
    logEvent('student', `Card swipe detected: ${uid}`);
    return json(res, 200, { ok: true, uid, source: 'device' });
  }

  if (pathname === '/api/students' && method === 'POST') {
    if (!canEditStudents(role)) return fail(res, 403, 'Only a teacher account can register students');
    const body = await readJson(req);
    const student = normalizeStudent(body);
    if (db.students.some((s) => s.uid === student.uid)) {
      return fail(res, 409, `Card uid ${student.uid} already exists`);
    }
    db.students.push(student);
    logEvent('student', `Card registered: ${student.name} (${student.uid})`);
    scheduleSave();
    broadcast('students', { count: db.students.length });
    return json(res, 201, { ok: true, student });
  }

  if (pathname === '/api/students/import' && method === 'POST') {
    if (!canEditStudents(role)) return fail(res, 403, 'Only a teacher account can import students');
    const body = await readJson(req);
    const rows = Array.isArray(body.students) ? body.students : [];
    if (!rows.length) return fail(res, 400, 'No student rows supplied');

    let added = 0;
    let updated = 0;
    const failures = [];

    rows.forEach((row, index) => {
      try {
        const normalized = normalizeStudent(row);
        const existing = db.students.find((s) => s.uid === normalized.uid);
        if (existing) {
          Object.assign(existing, normalized);
          updated += 1;
        } else {
          db.students.push(normalized);
          added += 1;
        }
      } catch (err) {
        failures.push({ row: index + 1, error: err.message });
      }
    });

    if (added || updated) {
      logEvent('student', `CSV import: ${added} added, ${updated} updated`);
      scheduleSave();
      broadcast('students', { count: db.students.length });
    }
    return json(res, 200, { ok: true, added, updated, failures });
  }

  const studentMatch = pathname.match(/^\/api\/students\/(\d+)$/);
  if (studentMatch) {
    if (!canEditStudents(role)) return fail(res, 403, 'Only a teacher account can edit students');
    const targetUid = Number(studentMatch[1]);
    const index = db.students.findIndex((s) => s.uid === targetUid);
    if (index < 0) return fail(res, 404, 'Student not found');

    if (method === 'PUT' || method === 'PATCH') {
      const body = await readJson(req);
      let updatedStudent = normalizeStudent({ ...body, uid: targetUid }, db.students[index]);
      /* Avatar lock: a locked student keeps their saved avatar until the teacher unlocks them. */
      if (updatedStudent.avatarLocked) updatedStudent = { ...updatedStudent, avatar: db.students[index].avatar };
      db.students[index] = updatedStudent;
      logEvent('student', `Card updated: ${updatedStudent.name}`);
      scheduleSave();
      broadcast('students', { count: db.students.length });
      return json(res, 200, { ok: true, student: updatedStudent });
    }

    if (method === 'DELETE') {
      const [removed] = db.students.splice(index, 1);
      /* 帳戶綁定了這張卡就一併解除，免留低無效連結。 */
      for (const profile of Object.values(db.userProfiles || {})) {
        if (Number(profile.studentUid) === Number(removed.uid)) profile.studentUid = null;
      }
      logEvent('student', `Card removed: ${removed.name}`);
      scheduleSave();
      broadcast('students', { count: db.students.length });
      return json(res, 200, { ok: true });
    }
  }

  /* ---- groups (colour-coded catalogue) ---- */
  if (pathname === '/api/groups' && method === 'GET') {
    return json(res, 200, { ok: true, groups: db.groups });
  }
  if (pathname === '/api/groups' && method === 'POST') {
    if (!canEditStudents(role)) return fail(res, 403, 'Only a teacher account can manage groups');
    const body = await readJson(req);
    const name = String(body.name || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 20);
    if (!name) return fail(res, 400, 'Group name is required');
    if (db.groups.some((g) => g.name === name)) return fail(res, 409, 'Group already exists');
    const color = normalizeColor(body.color, GROUP_PALETTE[db.groups.length % GROUP_PALETTE.length]);
    db.groups.push({ name, color });
    logEvent('group', `Group added: ${name}`);
    scheduleSave();
    return json(res, 201, { ok: true, group: { name, color } });
  }
  const groupMatch = pathname.match(/^\/api\/groups\/([^/]+)$/);
  if (groupMatch) {
    const raw = decodeURIComponent(groupMatch[1]);
    const index = db.groups.findIndex((g) => g.name === raw);
    if (index < 0) return fail(res, 404, 'Group not found');
    if (method === 'PATCH') {
      if (!canEditStudents(role)) return fail(res, 403, 'Only a teacher account can manage groups');
      const body = await readJson(req);
      const group = db.groups[index];
      if (body.color !== undefined) group.color = normalizeColor(body.color, group.color);
      if (typeof body.rename === 'string' && body.rename.trim()) {
        const newName = body.rename.trim().toUpperCase().replace(/\s+/g, '').slice(0, 20);
        if (newName && newName !== group.name && !db.groups.some((g) => g.name === newName)) {
          const oldName = group.name;
          group.name = newName;
          for (const student of db.students) {
            if (String(student.group || '') === oldName) student.group = newName;
          }
          logEvent('group', `Group renamed: ${oldName} \u2192 ${newName}`);
        }
      }
      scheduleSave();
      return json(res, 200, { ok: true, group });
    }
    if (method === 'DELETE') {
      if (!canEditStudents(role)) return fail(res, 403, 'Only a teacher account can manage groups');
      const [removed] = db.groups.splice(index, 1);
      logEvent('group', `Group removed: ${removed.name}`);
      scheduleSave();
      return json(res, 200, { ok: true });
    }
  }

  /* ---- custom badges + icon templates (chairperson / teacher) ---- */
  if (pathname === '/api/badges' && method === 'GET') {
    return json(res, 200, { ok: true, badges: db.badges, templates: db.badgeTemplates });
  }
  if (pathname === '/api/badges' && method === 'POST') {
    if (!canManageBadges(role)) return fail(res, 403, 'Only a chairperson or teacher can create badges');
    const body = await readJson(req);
    const name = String(body.name || '').trim().slice(0, 80);
    if (!name) return fail(res, 400, 'Badge name is required');
    const iconType = body.iconType === 'image' ? 'image' : 'glyph';
    const icon = String(body.icon || '').trim();
    if (!icon) return fail(res, 400, 'Badge icon is required');
    if (iconType === 'image') {
      if (!icon.startsWith('data:image/')) return fail(res, 400, 'Icon must be an image data URL');
      if (icon.length > MAX_BADGE_ICON) return fail(res, 413, 'Icon is too large');
    } else if (icon.length > 8) {
      return fail(res, 400, 'Glyph icon is too long');
    }
    const badge = { id: uid(), name, icon, iconType, color: normalizeColor(body.color, '#c9952f') };
    db.badges.push(badge);
    logEvent('badge', `Badge created: ${name}`);
    scheduleSave();
    return json(res, 201, { ok: true, badge });
  }
  if (pathname === '/api/badges/award' && method === 'POST') {
    if (!canManageBadges(role)) return fail(res, 403, 'Only a chairperson or teacher can award badges');
    const body = await readJson(req);
    const student = studentByUid(body.uid);
    if (!student) return fail(res, 404, 'Student not found');
    const valid = new Set(db.badges.map((b) => b.id));
    const ids = Array.isArray(body.badges) ? body.badges : [];
    student.badges = ids.filter((id) => valid.has(id));
    logEvent('badge', `Badges updated for ${student.name} by ${user.name}`);
    scheduleSave();
    return json(res, 200, { ok: true, student });
  }
  const badgeMatch = pathname.match(/^\/api\/badges\/([^/]+)$/);
  if (badgeMatch) {
    if (!canManageBadges(role)) return fail(res, 403, 'Only a chairperson or teacher can manage badges');
    const badgeId = decodeURIComponent(badgeMatch[1]);
    const badgeIndex = db.badges.findIndex((b) => b.id === badgeId);
    if (badgeIndex < 0) return fail(res, 404, 'Badge not found');
    if (method === 'PATCH') {
      const body = await readJson(req);
      const badge = db.badges[badgeIndex];
      if (body.name !== undefined) {
        const n = String(body.name).trim().slice(0, 40);
        if (n) badge.name = n;
      }
      if (body.color !== undefined) badge.color = normalizeColor(body.color, badge.color);
      if (body.icon !== undefined) {
        const g = String(body.icon).trim();
        if (body.iconType === 'image' && g.startsWith('data:image/') && g.length <= MAX_BADGE_ICON) {
          badge.icon = g;
          badge.iconType = 'image';
        } else if (g && g.length <= 8) {
          badge.icon = g;
          badge.iconType = 'glyph';
        }
      }
      scheduleSave();
      return json(res, 200, { ok: true, badge });
    }
    if (method === 'DELETE') {
      db.badges.splice(badgeIndex, 1);
      for (const student of db.students) {
        if (Array.isArray(student.badges)) student.badges = student.badges.filter((b) => b !== badgeId);
      }
      logEvent('badge', `Badge removed: ${badgeId}`);
      scheduleSave();
      return json(res, 200, { ok: true });
    }
  }
  if (pathname === '/api/badge-templates' && method === 'POST') {
    if (!canManageBadges(role)) return fail(res, 403, 'Only a chairperson or teacher can upload icon templates');
    const body = await readJson(req);
    const dataUrl = String(body.dataUrl || '');
    if (!dataUrl.startsWith('data:image/')) return fail(res, 400, 'Template must be an image data URL');
    if (dataUrl.length > MAX_BADGE_ICON) return fail(res, 413, 'Template is too large (max 180 KB)');
    const template = { id: uid(), name: String(body.name || 'Template').trim().slice(0, 40), dataUrl };
    db.badgeTemplates.push(template);
    logEvent('badge', `Icon template uploaded: ${template.name}`);
    scheduleSave();
    return json(res, 201, { ok: true, template });
  }
  const tplMatch = pathname.match(/^\/api\/badge-templates\/([^/]+)$/);
  if (tplMatch && method === 'DELETE') {
    if (!canManageBadges(role)) return fail(res, 403, 'Only a chairperson or teacher can manage icon templates');
    const tplId = decodeURIComponent(tplMatch[1]);
    const tplIndex = db.badgeTemplates.findIndex((t) => t.id === tplId);
    if (tplIndex >= 0) db.badgeTemplates.splice(tplIndex, 1);
    scheduleSave();
    return json(res, 200, { ok: true });
  }

  /* ---- duty (regular + temporary merged) ---- */
  if (pathname === '/api/duty' && method === 'GET') {
    const date = url.searchParams.get('date') || todayStr();
    const members = db.duty.filter((d) => d.date === date).map(enrichDuty);
    return json(res, 200, { ok: true, date, members });
  }

  if (pathname === '/api/duty' && method === 'POST') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only chairperson or teacher can edit duty');
    const body = await readJson(req);
    const date = String(body.date || todayStr());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(res, 400, 'date must be YYYY-MM-DD');

    const student = studentByUid(body.uid);
    if (!student) return fail(res, 400, 'uid must reference a registered student');
    if (db.duty.some((d) => d.date === date && String(d.uid) === String(student.uid))) {
      return fail(res, 409, 'Already on duty for that date');
    }

    const type = body.type === 'temp' ? 'temp' : 'regular';
    const entry = {
      id: uid(),
      date,
      uid: student.uid,
      type,
      note: String(body.note || '').slice(0, 120),
      status: 'pending'
    };
    db.duty.push(entry);
    logEvent('duty', `${type === 'temp' ? 'Temporary' : 'On'} duty ${date}: ${student.name}`);
    scheduleSave();
    return json(res, 201, { ok: true, entry: enrichDuty(entry) });
  }

  if (pathname === '/api/duty/loop/preview' && method === 'POST') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only chairperson or teacher can edit duty');
    const body = await readJson(req);
    const result = computeDutyLoop(body);
    if (result.error) return fail(res, 400, result.error);
    return json(res, 200, { ok: true, plan: result.plan, summary: result.summary });
  }

  if (pathname === '/api/duty/loop' && method === 'POST') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only chairperson or teacher can edit duty');
    const body = await readJson(req);
    const result = computeDutyLoop(body);
    if (result.error) return fail(res, 400, result.error);

    let created = 0;
    let skipped = 0;
    for (const row of result.plan) {
      if (row.duplicate) {
        skipped += 1;
        continue;
      }
      db.duty.push({
        id: uid(),
        date: row.date,
        uid: row.uid,
        type: 'regular',
        note: row.note,
        status: 'pending'
      });
      created += 1;
    }
    if (created) {
      logEvent('duty', `Loop rotation added ${created} assignment${created === 1 ? '' : 's'} from ${body.start || todayStr()}`);
      scheduleSave();
    }
    return json(res, 201, {
      ok: true,
      created,
      skipped,
      summary: { ...result.summary, assignments: created }
    });
  }

  if (pathname === '/api/duty/month' && method === 'GET') {
    const month = url.searchParams.get('month') || todayStr().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) return fail(res, 400, 'month must be YYYY-MM');
    const entries = db.duty
      .filter((e) => e.date.startsWith(month))
      .map(enrichDuty)
      .sort((a, b) => a.date.localeCompare(b.date));
    return json(res, 200, { ok: true, month, entries, today: todayStr() });
  }

  if (pathname === '/api/duty/import' && method === 'POST') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only chairperson or teacher can edit duty');
    const body = await readJson(req);
    const rows = Array.isArray(body.entries) ? body.entries : [];
    let created = 0, skipped = 0;
    for (const row of rows) {
      const date = String(row.date || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { skipped += 1; continue; }
      let student = null;
      if (row.uid !== undefined && row.uid !== null && String(row.uid).trim() !== '') {
        student = studentByUid(row.uid);
      }
      if (!student && row.name) {
        const want = String(row.name).trim().toLowerCase();
        student = db.students.find((s) => s.name.toLowerCase() === want)
          || db.students.find((s) => s.name.toLowerCase().includes(want));
      }
      if (!student) { skipped += 1; continue; }
      if (db.duty.some((d) => d.date === date && String(d.uid) === String(student.uid))) { skipped += 1; continue; }
      const type = row.type === 'temp' ? 'temp' : 'regular';
      db.duty.push({
        id: uid(), date, uid: student.uid, type,
        note: String(row.note || '').slice(0, 120), status: 'pending'
      });
      created += 1;
    }
    if (created) {
      logEvent('duty', `Import added ${created} duty assignment${created === 1 ? '' : 's'}`);
      scheduleSave();
    }
    return json(res, 200, { ok: true, created, skipped });
  }

  const dutyMatch = pathname.match(/^\/api\/duty\/([a-f0-9]+)$/i);
  if (dutyMatch && method === 'PATCH') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only chairperson or teacher can edit duty');
    const index = db.duty.findIndex((d) => d.id === dutyMatch[1]);
    if (index < 0) return fail(res, 404, 'Duty entry not found');
    const body = await readJson(req);
    const entry = db.duty[index];
    if (body.date) {
      const date = String(body.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(res, 400, 'date must be YYYY-MM-DD');
      if (db.duty.some((d) => d.date === date && String(d.uid) === String(entry.uid) && d.id !== entry.id)) {
        return fail(res, 409, 'Already on duty for that date');
      }
      entry.date = date;
    }
    if (typeof body.note === 'string') entry.note = body.note.slice(0, 120);
    logEvent('duty', `Duty reassigned to ${entry.date}`);
    scheduleSave();
    return json(res, 200, { ok: true, entry: enrichDuty(entry) });
  }
  if (dutyMatch && method === 'DELETE') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only chairperson or teacher can edit duty');
    const index = db.duty.findIndex((d) => d.id === dutyMatch[1]);
    if (index < 0) return fail(res, 404, 'Duty entry not found');
    const [removed] = db.duty.splice(index, 1);
    logEvent('duty', `Duty removed ${removed.date}`);
    scheduleSave();
    return json(res, 200, { ok: true });
  }

  /* Legacy temporary-duty endpoints map onto the merged roster. */
  if (pathname === '/api/temp-duty' && method === 'GET') {
    return json(res, 200, { ok: true, entries: db.duty.filter((d) => d.type === 'temp').map(enrichDuty) });
  }
  if (pathname === '/api/temp-duty' && method === 'POST') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only chairperson or teacher can edit duty');
    const body = await readJson(req);
    const date = String(body.date || todayStr());
    const student = studentByUid(body.uid);
    if (!student) return fail(res, 400, 'uid must reference a registered student');
    const entry = {
      id: uid(),
      date,
      uid: student.uid,
      type: 'temp',
      note: String(body.note || '').slice(0, 120),
      status: 'pending'
    };
    db.duty.push(entry);
    logEvent('duty', `Temporary duty ${date}: ${student.name}`);
    scheduleSave();
    return json(res, 201, { ok: true, entry: enrichDuty(entry) });
  }
  const tempMatch = pathname.match(/^\/api\/temp-duty\/([a-f0-9]+)$/i);
  if (tempMatch && method === 'DELETE') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only chairperson or teacher can edit duty');
    const index = db.duty.findIndex((d) => d.id === tempMatch[1]);
    if (index < 0) return fail(res, 404, 'Temporary duty entry not found');
    db.duty.splice(index, 1);
    scheduleSave();
    return json(res, 200, { ok: true });
  }

  /* ---- account administration (teacher) ---- */
  if (pathname === '/api/accounts' && method === 'GET') {
    if (!isAdmin(role)) return fail(res, 403, 'Only a teacher account can list accounts');
    return json(res, 200, { ok: true, accounts: allAccounts().map((a) => accountSummary(a, { withPassword: true })) });
  }

  if (pathname === '/api/accounts' && method === 'POST') {
    if (!isAdmin(role)) return fail(res, 403, 'Only a teacher account can create accounts');
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address');
    if (email.length > 120) return fail(res, 400, 'Email is too long');
    const name = String(body.name || '').trim().slice(0, 60);
    if (!name) return fail(res, 400, 'Name is required');
    const nextRole = String(body.role || 'student').toLowerCase();
    if (!ACCOUNT_ROLES.includes(nextRole)) return fail(res, 400, 'Unknown role');
    const givenPassword = String(body.password || '').trim();
    if (givenPassword && givenPassword.length < 6) {
      return fail(res, 400, 'Initial password must be at least 6 characters');
    }
    if (accountByEmail(email)) return fail(res, 409, 'An account with this email already exists');
    db.accounts = db.accounts || [];
    if (db.accounts.length >= 50) return fail(res, 409, 'Account limit reached (50)');

    /* 密碼可不填：沒填就即時生成一個分享密碼，之後 Share 會重複顯示同一個。 */
    const initial = givenPassword || tempPassword();
    const record = {
      email,
      name,
      role: nextRole,
      password: hashPassword(initial),
      createdAt: Date.now(),
      createdBy: user.email,
      firstLoginAt: null,
      mustChangePassword: true
    };
    db.accounts.push(record);
    db.userPasswords = db.userPasswords || {};
    db.userPasswords[email] = record.password;
    db.accountSecrets = db.accountSecrets || {};
    db.accountSecrets[email] = sealPassword(initial);
    try {
      applyProfilePatch(email, body);
    } catch (err) {
      db.accounts = db.accounts.filter((a) => a !== record);
      delete db.userPasswords[email];
      delete db.accountSecrets[email];
      return fail(res, err.status || 400, err.message);
    }
    db.avatarPolicies = db.avatarPolicies || {};
    db.avatarPolicies[email] = body.avatarPolicy === 'locked' ? 'locked' : 'self';
    if (body.mustChangeAvatar) {
      db.forceAvatars = db.forceAvatars || {};
      db.forceAvatars[email] = Date.now();
    }
    logEvent('account', `Account created for ${email} (${nextRole}) by ${user.name}`);
    scheduleSave();
    return json(res, 201, {
      ok: true,
      account: accountSummary({ ...record, builtin: false }, { withPassword: true }),
      password: initial
    });
  }

  const accountMatch = pathname.match(/^\/api\/accounts\/([^/]+)$/);

  if (accountMatch && method === 'PATCH') {
    if (!isAdmin(role)) return fail(res, 403, 'Only a teacher account can edit accounts');
    const email = decodeURIComponent(accountMatch[1]).trim().toLowerCase();
    const account = accountByEmail(email);
    if (!account) return fail(res, 404, 'Account not found');
    const body = await readJson(req);
    const record = (db.accounts || []).find((a) => a.email === email) || null;

    if (body.name !== undefined) {
      const name = String(body.name || '').trim().slice(0, 60);
      if (!name) return fail(res, 400, 'Name is required');
      if (!record) return fail(res, 400, 'The built-in administrator name comes from ADMIN_NAME');
      record.name = name;
    }

    if (body.role !== undefined) {
      const nextRole = String(body.role || '').toLowerCase();
      if (!ACCOUNT_ROLES.includes(nextRole)) return fail(res, 400, 'Unknown role');
      if (!record) return fail(res, 400, 'The built-in administrator stays a teacher');
      if (record.role === 'teacher' && nextRole !== 'teacher') {
        const teachers = allAccounts().filter((a) => a.role === 'teacher' && a.email !== email).length;
        if (!teachers) return fail(res, 409, 'Keep at least one teacher account');
      }
      record.role = nextRole;
      /* 角色改變即重簽 token，免舊 session 沿用舊權限 */
      db.passwordVersions = db.passwordVersions || {};
      db.passwordVersions[email] = (db.passwordVersions[email] || 0) + 1;
    }

    if (body.avatarPolicy !== undefined) {
      const policy = body.avatarPolicy === 'locked' ? 'locked' : 'self';
      db.avatarPolicies = db.avatarPolicies || {};
      db.avatarPolicies[email] = policy;
      if (policy === 'locked' && db.forceAvatars) delete db.forceAvatars[email];
    }

    if (body.mustChangeAvatar !== undefined) {
      db.forceAvatars = db.forceAvatars || {};
      if (body.mustChangeAvatar && avatarPolicyOf(email) !== 'locked') {
        db.forceAvatars[email] = Date.now();
      } else {
        delete db.forceAvatars[email];
      }
    }

    if (body.avatar !== undefined) {
      db.userAvatars = db.userAvatars || {};
      if (body.avatar === null || body.avatar === '') {
        delete db.userAvatars[email];
      } else {
        const candidate = String(body.avatar).trim();
        if (!candidate.startsWith('data:image/')) return fail(res, 400, 'Avatar must be an image upload');
        if (candidate.length > MAX_AVATAR) return fail(res, 413, 'Avatar is too large (max 400 KB encoded)');
        db.userAvatars[email] = candidate;
      }
    }

    if (body.className !== undefined || body.classNo !== undefined || body.studentUid !== undefined) {
      try {
        applyProfilePatch(email, body);
      } catch (err) {
        return fail(res, err.status || 400, err.message);
      }
    }

    if (body.password !== undefined) {
      const next = String(body.password || '');
      if (next.length < 6) return fail(res, 400, 'Password must be at least 6 characters');
      setAccountPassword(email, next, { forceChange: body.mustChangePassword !== false });
    }

    logEvent('account', `Account ${email} updated by ${user.name}`);
    scheduleSave();
    const updated = accountByEmail(email);
    return json(res, 200, { ok: true, account: accountSummary(updated, { withPassword: true }) });
  }

  const shareMatch = pathname.match(/^\/api\/accounts\/([^/]+)\/share$/);
  if (shareMatch && method === 'POST') {
    if (!isAdmin(role)) return fail(res, 403, 'Only a teacher account can share accounts');
    const email = decodeURIComponent(shareMatch[1]).trim().toLowerCase();
    const account = accountByEmail(email);
    if (!account) return fail(res, 404, 'Account not found');

    /* 分享密碼保持穩定：已存在就回同一個，不再每次重新生成。
       只有完全沒有副本（早期帳號）時才生成一次並要求對方首次登入改密。 */
    const existing = storedPasswordOf(email);
    if (existing) {
      logEvent('account', `Share password re-shown for ${email} by ${user.name}`);
      return json(res, 200, {
        ok: true,
        account: accountSummary(account, { withPassword: true }),
        password: existing,
        reused: true
      });
    }
    const fresh = tempPassword();
    setAccountPassword(email, fresh, { forceChange: true });
    logEvent('account', `Share password issued for ${email} by ${user.name}`);
    scheduleSave();
    return json(res, 200, {
      ok: true,
      account: accountSummary(account, { withPassword: true }),
      password: fresh,
      reused: false
    });
  }

  if (accountMatch && method === 'DELETE') {
    if (!isAdmin(role)) return fail(res, 403, 'Only a teacher account can remove accounts');
    const email = decodeURIComponent(accountMatch[1]).trim().toLowerCase();
    const account = accountByEmail(email);
    if (!account) return fail(res, 404, 'Account not found');
    if (account.builtin) return fail(res, 400, 'The built-in administrator cannot be removed');
    if (email === String(user.email || '').toLowerCase()) {
      return fail(res, 400, 'You cannot remove your own account');
    }
    db.accounts = (db.accounts || []).filter((a) => a.email !== email);
    if (db.userAvatars) delete db.userAvatars[email];
    if (db.avatarPolicies) delete db.avatarPolicies[email];
    if (db.forceAvatars) delete db.forceAvatars[email];
    if (db.userPasswords) delete db.userPasswords[email];
    if (db.userProfiles) delete db.userProfiles[email];
    db.passwordVersions = db.passwordVersions || {};
    db.passwordVersions[email] = (db.passwordVersions[email] || 0) + 1;
    for (const [signed, rec] of sessions) {
      if (rec.user && rec.user.email.toLowerCase() === email) sessions.delete(signed);
    }
    logEvent('account', `Account ${email} removed by ${user.name}`);
    scheduleSave();
    return json(res, 200, { ok: true });
  }

  if (pathname === '/api/account/reset-password' && method === 'POST') {
    if (!isAdmin(role)) return fail(res, 403, 'Only a teacher account can reset passwords');
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    const next = String(body.next || '');
    if (next.length < 6) return fail(res, 400, 'New password must be at least 6 characters');
    const account = accountByEmail(email);
    if (!account) return fail(res, 404, 'Account not found');
    /* 重設時一併寫入可還原副本，令後台之後睇得到呢組新密碼。 */
    setAccountPassword(account.email, next, { forceChange: false });
    logEvent('account', `Password reset for ${account.email} by ${user.name}`);
    scheduleSave();
    return json(res, 200, { ok: true });
  }

  /* ---- attendance + insights + activities ---- */
  if (pathname === '/api/attendance' && method === 'GET') {
    if (!canViewAttendance(role)) return fail(res, 403, 'Only a teacher or chairperson can view attendance');
    return json(res, 200, { ok: true, rows: buildAttendance() });
  }

  /* ---- manual point awards（主席／老師加分） ---- */
  if (pathname === '/api/points/awards' && method === 'GET') {
    if (!canViewAttendance(role)) return fail(res, 403, 'Only a teacher or chairperson can view point awards');
    const limit = clamp(Number(url.searchParams.get('limit')) || 40, 1, 200);
    const awards = [...(db.pointAwards || [])]
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .slice(0, limit)
      .map((award) => ({ ...award, canUndo: canUndoAward(user, award) }));
    return json(res, 200, {
      ok: true,
      categories: POINT_CATEGORIES,
      maxPoints: MAX_AWARD_POINTS,
      awards
    });
  }

  if (pathname === '/api/points/awards' && method === 'POST') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only a chairperson or teacher can award points');
    const body = await readJson(req);
    const student = studentByUid(body.uid);
    if (!student) return fail(res, 404, 'That card UID is not registered as a student');
    const category = POINT_CATEGORIES.find((c) => c.id === String(body.category || '').trim())
      || POINT_CATEGORIES[POINT_CATEGORIES.length - 1];
    const requested = Number(body.points);
    const points = Number.isFinite(requested) && requested > 0
      ? clamp(Math.round(requested), 1, MAX_AWARD_POINTS)
      : category.points;
    const reason = String(body.reason || '').trim().slice(0, 120) || category.label;
    const rawDate = String(body.date || '').trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayStr();

    const award = {
      id: uid(),
      uid: Number(student.uid),
      studentName: student.name,
      className: student.className || '',
      classNo: student.classNo || '',
      points,
      category: category.id,
      reason,
      date,
      at: Date.now(),
      byEmail: String(user.email || '').toLowerCase(),
      byName: user.name
    };
    db.pointAwards = db.pointAwards || [];
    db.pointAwards.unshift(award);
    if (db.pointAwards.length > 500) db.pointAwards = db.pointAwards.slice(0, 500);
    logEvent('points', `+${points} pts for ${student.name} (${reason}) by ${user.name}`);
    scheduleSave();
    return json(res, 201, { ok: true, award: { ...award, canUndo: true } });
  }

  const awardMatch = pathname.match(/^\/api\/points\/awards\/([a-f0-9]+)$/i);
  if (awardMatch && method === 'DELETE') {
    if (!canEditDuty(role)) return fail(res, 403, 'Only a chairperson or teacher can undo point awards');
    const index = (db.pointAwards || []).findIndex((a) => a.id === awardMatch[1]);
    if (index < 0) return fail(res, 404, 'Award not found');
    if (!canUndoAward(user, db.pointAwards[index])) {
      return fail(res, 403, 'Only the member who gave the points or a teacher can undo it');
    }
    const [removed] = db.pointAwards.splice(index, 1);
    logEvent('points', `Award removed: +${removed.points} for ${removed.studentName} by ${user.name}`);
    scheduleSave();
    return json(res, 200, { ok: true });
  }

  /* ---- 龍虎榜（所有已登入會員） ---- */
  if (pathname === '/api/leaderboard' && method === 'GET') {
    if (!user) return fail(res, 401, 'Not signed in');
    return json(res, 200, { ok: true, rows: leaderboardRows(), myUid: memberUidOf(user) });
  }

  /* ---- 每日簽到 ---- */
  if (pathname === '/api/rewards/status' && method === 'GET') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    const empty = {
      linked: false,
      checkin: { done: false, streak: 0, todayPoints: 0, base: CHECKIN_BASE_POINTS, bonus: CHECKIN_STREAK_BONUS },
      fishing: { runsToday: 0, maxRuns: FISHING_DAILY_RUNS, bestToday: 0, maxScore: FISHING_MAX_SCORE, clearScore: FISHING_CLEAR_SCORE },
      quiz: { done: false, score: 0, questions: QUIZ_QUESTION_COUNT, perAnswer: QUIZ_POINTS_PER_ANSWER, clearCorrect: QUIZ_CLEAR_CORRECT },
      points: { attendance: 0, checkin: 0, game: 0, manual: 0, tasks: 0, total: 0 },
      coins: 0,
      tasks: { daily: [], weekly: [] },
      achievements: [],
      equipment: { frame: null, title: null },
      extraRuns: 0,
      rank: null,
      provisional: true
    };
    if (!memberUid) return json(res, 200, { ok: true, ...empty });

    checkAchievements(memberUid);
    const status = checkinStatusOf(memberUid);
    const runsToday = todayRowsOf(db.gameRuns, memberUid);
    const fishingRuns = runsToday.filter((r) => r.game === 'fishing');
    const quizRun = runsToday.find((r) => r.game === 'quiz') || null;
    const row = buildAttendance().find((r) => String(r.uid) === String(memberUid)) || null;
    const extraRuns = extraRunsToday(memberUid);
    const maxRuns = FISHING_DAILY_RUNS + extraRuns;

    const metrics = taskMetricsOf(memberUid);
    const claimed = taskRewardsOf(memberUid);
    const taskList = (list, period) => {
      const periodKey = taskPeriodKey(period);
      return list.map((task) => {
        const done = claimed.some((reward) => reward.taskId === task.id && reward.periodKey === periodKey);
        const progress = Math.min(Number(metrics[task.metric] || 0), task.target);
        return {
          id: task.id,
          label: task.label,
          metric: task.metric,
          target: task.target,
          progress,
          points: task.points,
          coins: task.coins,
          done
        };
      });
    };

    return json(res, 200, {
      ok: true,
      linked: true,
      uid: memberUid,
      checkin: {
        done: Boolean(status.today),
        streak: status.streak,
        todayPoints: status.today ? status.today.points : 0,
        base: CHECKIN_BASE_POINTS,
        bonus: CHECKIN_STREAK_BONUS
      },
      fishing: {
        runsToday: fishingRuns.length,
        maxRuns,
        extraRuns,
        bestToday: fishingRuns.reduce((max, r) => Math.max(max, Number(r.score) || 0), 0),
        maxScore: FISHING_MAX_SCORE,
        clearScore: FISHING_CLEAR_SCORE
      },
      quiz: {
        done: Boolean(quizRun),
        score: quizRun ? quizRun.score : 0,
        questions: QUIZ_QUESTION_COUNT,
        perAnswer: QUIZ_POINTS_PER_ANSWER,
        clearCorrect: QUIZ_CLEAR_CORRECT
      },
      points: row ? {
        attendance: row.attendancePoints,
        checkin: row.checkinPoints,
        game: row.gamePoints,
        manual: row.manualPoints,
        tasks: row.taskPoints,
        total: row.totalScore
      } : empty.points,
      coins: coinsOf(memberUid),
      tasks: { daily: taskList(DAILY_TASKS, 'day'), weekly: taskList(WEEKLY_TASKS, 'week') },
      achievements: achievementsOf(memberUid),
      equipment: equipmentOf(memberUid),
      extraRuns,
      rank: row ? row.rank : null,
      provisional: row ? row.provisional : true
    });
  }

  /* ---- 金幣商店 ---- */
  if (pathname === '/api/shop' && method === 'GET') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    if (!memberUid) {
      return fail(res, 400, 'Link your student card in “Class & student card” to use the shop');
    }
    return json(res, 200, {
      ok: true,
      coins: coinsOf(memberUid),
      items: SHOP_ITEMS.map((item) => ({
        ...item,
        owned: ownedItemIdsOf(memberUid).includes(item.id),
        boughtToday: (db.purchases || []).filter((purchase) =>
          String(purchase.uid) === String(memberUid)
          && purchase.itemId === item.id
          && purchase.date === todayStr()).length
      })),
      equipment: equipmentOf(memberUid),
      extraRuns: extraRunsToday(memberUid)
    });
  }

  if (pathname === '/api/shop/buy' && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    if (!memberUid) {
      return fail(res, 400, 'Link your student card in “Class & student card” to use the shop');
    }
    const body = await readJson(req);
    try {
      const { item } = buyShopItem(memberUid, body.itemId);
      logEvent('points', `Shop purchase: ${item.name} (${item.price} coins)`);
      return json(res, 201, {
        ok: true,
        coins: coinsOf(memberUid),
        equipment: equipmentOf(memberUid),
        extraRuns: extraRunsToday(memberUid)
      });
    } catch (err) {
      return fail(res, err.status || 400, err.message);
    }
  }

  if (pathname === '/api/shop/equip' && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    if (!memberUid) {
      return fail(res, 400, 'Link your student card in “Class & student card” to use the shop');
    }
    const body = await readJson(req);
    try {
      const equipment = setEquipment(memberUid, body);
      scheduleSave();
      return json(res, 200, { ok: true, equipment });
    } catch (err) {
      return fail(res, err.status || 400, err.message);
    }
  }

  /* ---- 自訂徽章：商店解鎖後自己設計 ---- */
  if (pathname === '/api/me/badge' && method === 'GET') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    return json(res, 200, {
      ok: true,
      glyphs: PERSONAL_BADGE_GLYPHS,
      colors: PERSONAL_BADGE_COLORS,
      linked: Boolean(memberUid),
      canDesign: canDesignBadge(memberUid),
      badge: memberUid ? personalBadgePublic(memberUid) : null
    });
  }

  if (pathname === '/api/me/badge' && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    if (!memberUid) return fail(res, 400, 'Link your student card first');
    if (!canDesignBadge(memberUid)) {
      return fail(res, 403, 'Buy the custom badge in the coin shop first');
    }
    const body = await readJson(req);
    const name = String(body.name || '').trim().slice(0, 16);
    if (!name) return fail(res, 400, 'Badge name is required');
    const iconType = body.iconType === 'image' ? 'image' : 'glyph';
    const icon = String(body.icon || '').trim();
    if (!icon) return fail(res, 400, 'Pick an icon for the badge');
    if (iconType === 'image') {
      if (!icon.startsWith('data:image/')) return fail(res, 400, 'Icon must be an image');
      if (icon.length > MAX_PERSONAL_BADGE_ICON) return fail(res, 413, 'Icon is too large (max 80 KB)');
    } else if ([...icon].length > 4) {
      return fail(res, 400, 'Use a single symbol as the icon');
    }
    const record = {
      id: uid(),
      uid: Number(memberUid),
      name,
      icon,
      iconType,
      color: normalizeColor(body.color, PERSONAL_BADGE_COLORS[0]),
      at: Date.now()
    };
    db.personalBadges = (db.personalBadges || []).filter((badge) => String(badge.uid) !== String(memberUid));
    db.personalBadges.push(record);
    if (db.personalBadges.length > 500) db.personalBadges = db.personalBadges.slice(-500);
    logEvent('badge', `Personal badge "${name}" saved`);
    scheduleSave();
    return json(res, 200, { ok: true, badge: personalBadgePublic(memberUid) });
  }

  if (pathname === '/api/me/badge' && method === 'DELETE') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    db.personalBadges = (db.personalBadges || []).filter((badge) => String(badge.uid) !== String(memberUid));
    logEvent('badge', 'Personal badge removed');
    scheduleSave();
    return json(res, 200, { ok: true });
  }

  if (pathname === '/api/rewards/checkin' && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    if (!memberUid) {
      return fail(res, 400, 'Link your student card in “Class & student card” before signing in');
    }
    const status = checkinStatusOf(memberUid);
    if (status.today) return fail(res, 409, 'You have already signed in today');
    const continued = status.last && status.last.date === dayStringOffset(-1);
    const streak = continued ? Number(status.last.streak || 1) + 1 : 1;
    const points = CHECKIN_BASE_POINTS + (streak % 7 === 0 ? CHECKIN_STREAK_BONUS : 0);
    const record = {
      id: uid(),
      uid: memberUid,
      date: todayStr(),
      points,
      streak,
      at: Date.now(),
      byEmail: String(user.email || '').toLowerCase()
    };
    db.checkins.push(record);
    if (db.checkins.length > 2000) db.checkins = db.checkins.slice(-2000);
    checkAchievements(memberUid);
    logEvent('points', `Daily check-in +${points} points (streak ${streak})`);
    scheduleSave();
    return json(res, 201, { ok: true, checkin: record, streak, points });
  }

  /* ---- 小遊戲：每日問答 ---- */
  if (pathname === '/api/games/quiz' && method === 'GET') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    if (!memberUid) {
      return fail(res, 400, 'Link your student card in “Class & student card” before playing');
    }
    const done = todayRowsOf(db.gameRuns, memberUid).find((r) => r.game === 'quiz') || null;
    return json(res, 200, {
      ok: true,
      done: Boolean(done),
      score: done ? done.score : 0,
      correct: done ? done.correct : 0,
      total: QUIZ_QUESTION_COUNT,
      perAnswer: QUIZ_POINTS_PER_ANSWER,
      questions: done ? [] : quizFor(memberUid, todayStr())
    });
  }

  if (pathname === '/api/games/quiz' && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    if (!memberUid) {
      return fail(res, 400, 'Link your student card in “Class & student card” before playing');
    }
    if (todayRowsOf(db.gameRuns, memberUid).some((r) => r.game === 'quiz')) {
      return fail(res, 409, 'You have already played today’s quiz');
    }
    const body = await readJson(req);
    const questions = quizFor(memberUid, todayStr());
    const answers = Array.isArray(body.answers) ? body.answers : [];
    if (answers.length !== questions.length) return fail(res, 400, 'Answer every question first');
    let correct = 0;
    questions.forEach((question, index) => {
      if (Number(answers[index]) === QUIZ_BANK[question.index].answer) correct += 1;
    });
    const score = correct * QUIZ_POINTS_PER_ANSWER;
    const cleared = correct >= QUIZ_CLEAR_CORRECT;
    const durationMs = clamp(Math.round(Number(body.durationMs) || 90000), 0, 900000);
    const record = {
      id: uid(),
      uid: memberUid,
      game: 'quiz',
      date: todayStr(),
      score,
      correct,
      total: questions.length,
      durationMs,
      cleared,
      at: Date.now()
    };
    db.gameRuns.push(record);
    if (db.gameRuns.length > 2000) db.gameRuns = db.gameRuns.slice(-2000);
    const settled = settleTasks(memberUid);
    logEvent('points', `Daily quiz: ${correct}/${questions.length} correct (+${score} points)`);
    scheduleSave();
    return json(res, 201, {
      ok: true,
      score,
      correct,
      total: questions.length,
      cleared,
      completed: settled.completed,
      achievements: settled.unlocked,
      run: record
    });
  }

  /* ---- 小遊戲：釣魚 ---- */
  if (pathname === '/api/games/fishing' && method === 'POST') {
    if (!user) return fail(res, 401, 'Not signed in');
    const memberUid = memberUidOf(user);
    if (!memberUid) {
      return fail(res, 400, 'Link your student card in “Class & student card” before playing');
    }
    const body = await readJson(req);
    const raw = Number(body.score);
    if (!Number.isFinite(raw)) return fail(res, 400, 'score must be a number');
    const runs = todayRowsOf(db.gameRuns, memberUid).filter((r) => r.game === 'fishing');
    const maxRuns = FISHING_DAILY_RUNS + extraRunsToday(memberUid);
    if (runs.length >= maxRuns) {
      return fail(res, 409, 'No fishing runs left today — come back tomorrow');
    }
    const score = clamp(Math.round(raw), 0, FISHING_MAX_SCORE);
    const durationMs = clamp(Math.round(Number(body.durationMs) || 20000), 0, 30000);
    const cleared = score >= FISHING_CLEAR_SCORE;
    const record = {
      id: uid(),
      uid: memberUid,
      game: 'fishing',
      date: todayStr(),
      score,
      durationMs,
      cleared,
      at: Date.now()
    };
    db.gameRuns.push(record);
    if (db.gameRuns.length > 2000) db.gameRuns = db.gameRuns.slice(-2000);
    const settled = settleTasks(memberUid);
    scheduleSave();
    return json(res, 201, {
      ok: true,
      score,
      cleared,
      runsLeft: maxRuns - runs.length - 1,
      completed: settled.completed,
      achievements: settled.unlocked,
      run: record
    });
  }

  /* ---- group-meeting roll call (teacher / chairperson) ---- */
  if (pathname === '/api/rollcalls' && method === 'GET') {
    if (!canViewAttendance(role)) return fail(res, 403, 'Only a teacher or chairperson can take roll call');
    const sessions = [...db.rollcalls]
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.updatedAt || 0) - (a.updatedAt || 0)))
      .slice(0, 30);
    return json(res, 200, { ok: true, sessions });
  }

  if (pathname === '/api/rollcalls' && method === 'POST') {
    if (!canViewAttendance(role)) return fail(res, 403, 'Only a teacher or chairperson can take roll call');
    const body = await readJson(req);
    const date = String(body.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(res, 400, 'date must be YYYY-MM-DD');
    const group = String(body.group || '').trim().slice(0, 40);
    const allowed = new Set(['present', 'late', 'absent']);
    const entries = [];
    for (const raw of Array.isArray(body.entries) ? body.entries : []) {
      const student = studentByUid(raw && raw.uid);
      if (!student) continue;
      const status = allowed.has(raw.status) ? raw.status : 'present';
      entries.push({
        uid: student.uid,
        name: student.name,
        className: student.className || '',
        classNo: student.classNo || '',
        group: student.group || '',
        status
      });
    }
    if (!entries.length) return fail(res, 400, 'No valid entries');
    const existing = db.rollcalls.find((r) => r.date === date && r.group === group);
    const session = existing || { id: uid(), date, group, createdAt: Date.now() };
    session.entries = entries;
    session.takenBy = user.name;
    session.updatedAt = Date.now();
    if (!existing) db.rollcalls.push(session);
    logEvent('rollcall', `Roll call saved for ${group || 'all groups'} on ${date}`);
    scheduleSave();
    return json(res, 200, { ok: true, session });
  }

  const rollMatch = pathname.match(/^\/api\/rollcalls\/([^/]+)$/);
  if (rollMatch && method === 'DELETE') {
    if (!canViewAttendance(role)) return fail(res, 403, 'Only a teacher or chairperson can delete roll calls');
    const rollId = decodeURIComponent(rollMatch[1]);
    const index = db.rollcalls.findIndex((r) => r.id === rollId);
    if (index >= 0) db.rollcalls.splice(index, 1);
    scheduleSave();
    return json(res, 200, { ok: true });
  }

  if (pathname === '/api/insights' && method === 'GET') {
    return json(res, 200, { ok: true, ...buildInsights() });
  }

  if (pathname === '/api/activities' && method === 'GET') {
    const year = url.searchParams.get('year') || String(new Date().getFullYear());
    const everything = String(year) === 'all';
    const items = db.activities
      .filter((a) => everything || a.date.startsWith(String(year)))
      .sort((a, b) => a.date.localeCompare(b.date));
    return json(res, 200, { ok: true, year: String(year), activities: items });
  }

  if (pathname === '/api/activities/import' && method === 'POST') {
    if (role !== 'teacher') return fail(res, 403, 'Only a teacher account can edit the year plan');
    const body = await readJson(req);
    const list = Array.isArray(body.activities) ? body.activities : [];
    if (!list.length) return fail(res, 400, 'No activities supplied');
    const validKinds = new Set(['event', 'meeting', 'maintenance', 'other']);
    const cleaned = [];
    for (const item of list) {
      const date = String(item.date || '').trim();
      const title = String(item.title || '').trim().slice(0, 80);
      let kind = String(item.kind || '').trim().toLowerCase();
      if (!validKinds.has(kind)) kind = 'event';
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && title) cleaned.push({ id: uid(), date, title, kind });
    }
    if (!cleaned.length) return fail(res, 400, 'No valid activity rows');
    const year = String(body.year || cleaned[0].date.slice(0, 4));
    db.activities = db.activities.filter((a) => !a.date.startsWith(year));
    for (const item of cleaned) db.activities.push(item);
    db.activities.sort((a, b) => a.date.localeCompare(b.date));
    logEvent('activity', `Year plan updated: ${cleaned.length} activities for ${year}`);
    scheduleSave();
    return json(res, 200, { ok: true, year, count: cleaned.length });
  }

  if (pathname === '/api/activities' && method === 'POST') {
    if (role !== 'teacher') return fail(res, 403, 'Only a teacher account can edit the year plan');
    const body = await readJson(req);
    const date = String(body.date || '').trim();
    const title = String(body.title || '').trim().slice(0, 80);
    const kind = ['event', 'meeting', 'maintenance', 'other'].includes(String(body.kind))
      ? String(body.kind) : 'event';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(res, 400, 'Pick a valid date');
    if (!title) return fail(res, 400, 'Enter a title');
    const activity = { id: uid(), date, title, kind };
    db.activities.push(activity);
    db.activities.sort((a, b) => a.date.localeCompare(b.date));
    logEvent('activity', `Activity added: ${title} on ${date}`);
    scheduleSave();
    return json(res, 200, { ok: true, activity });
  }

  const activityDelete = pathname.match(/^\/api\/activities\/([a-z0-9]+)$/);
  if (activityDelete && method === 'DELETE') {
    if (role !== 'teacher') return fail(res, 403, 'Only a teacher account can edit the year plan');
    const id = activityDelete[1];
    const index = db.activities.findIndex((a) => a.id === id);
    if (index < 0) return fail(res, 404, 'Activity not found');
    const [removed] = db.activities.splice(index, 1);
    logEvent('activity', `Activity removed: ${removed.title} on ${removed.date}`);
    scheduleSave();
    return json(res, 200, { ok: true });
  }

  if (pathname === '/api/activities/import-ics' && method === 'POST') {
    if (role !== 'teacher') return fail(res, 403, 'Only a teacher account can edit the year plan');
    const body = await readJson(req);
    const events = parseIcsEvents(body.ics);
    if (!events.length) return fail(res, 400, 'No events found in that file');
    const seen = new Set(db.activities.map((a) => `${a.date}|${a.title}`));
    let added = 0;
    for (const event of events) {
      const key = `${event.date}|${event.title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      db.activities.push({ id: uid(), date: event.date, title: event.title, kind: event.kind || 'event' });
      added += 1;
    }
    db.activities.sort((a, b) => a.date.localeCompare(b.date));
    logEvent('activity', `ICS import: ${added} of ${events.length} events added`);
    scheduleSave();
    return json(res, 200, { ok: true, added, scanned: events.length });
  }

  if (pathname === '/api/activities/export.ics' && method === 'GET') {
    if (!user) return fail(res, 401, 'Sign in to export the calendar');
    const year = url.searchParams.get('year');
    const items = db.activities
      .filter((a) => !year || String(a.date).startsWith(String(year)))
      .map((a, i) => ({ ...a, id: a.id || `pearl-${a.date}-${i}` }));
    const text = buildIcsCalendar(items);
    res.writeHead(200, {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="pearl-calendar-${year || 'all'}.ics"`,
      'Cache-Control': 'no-store'
    });
    return res.end(text);
  }

  /* Google 日曆「從 URL 加入」用的唯讀訂閱 token 由老師產生；
     實際嘅 feed.ics 端點在登入閘之前處理。 */
  if (pathname === '/api/activities/feed-token' && method === 'POST') {
    if (role !== 'teacher') return fail(res, 403, 'Only a teacher account can manage the calendar link');
    if (!db.calendarFeedToken) db.calendarFeedToken = crypto.randomBytes(12).toString('hex');
    scheduleSave();
    return json(res, 200, { ok: true, token: db.calendarFeedToken });
  }

  /* ---- cloud drive（雲端硬碟） ---- */
  if (pathname.startsWith('/api/drive')) {
    return handleDrive(req, res, url, pathname, user);
  }

  return fail(res, 404, 'Unknown API endpoint');
}

/* ------------------------------------------------------------------ */
/* iCalendar (ICS) helpers                                             */
/* ------------------------------------------------------------------ */

function icsEscapeText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function icsUnescapeText(value) {
  return String(value || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function icsDateOnly(value) {
  const match = String(value || '').match(/(\d{4})(\d{2})(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

function icsStamp(date) {
  return `${date.toISOString().replace(/[-:]/g, '').split('.')[0]}Z`;
}

function buildIcsCalendar(items) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Pearl Cultivation Society//Year plan//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Pearl Cultivation Society',
    'X-WR-TIMEZONE:Asia/Hong_Kong'
  ];
  const stamp = icsStamp(new Date());
  for (const item of items) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(item.date || ''))) continue;
    const start = item.date.replace(/-/g, '');
    const end = toDateStr(addDays(new Date(`${item.date}T00:00:00`), 1)).replace(/-/g, '');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${item.id || uid()}@pearl-cultivation`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${end}`,
      `SUMMARY:${icsEscapeText(item.title || 'Activity')}`,
      `CATEGORIES:${icsEscapeText(item.kind || 'event')}`,
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

const ICS_KIND_HINTS = [
  [/meeting|開會|會議|例會|agm/i, 'meeting'],
  [/water|換水|maintenance|保養|維修|清洗/i, 'maintenance']
];

function parseIcsEvents(text) {
  const unfolded = String(text || '').replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);
  const events = [];
  let current = null;
  for (const line of lines) {
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VEVENT') { current = {}; continue; }
    if (upper === 'END:VEVENT') {
      if (current && current.date && current.title) events.push(current);
      current = null;
      continue;
    }
    if (!current) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).split(';')[0].toUpperCase();
    const value = line.slice(colon + 1);
    if (key === 'SUMMARY') current.title = icsUnescapeText(value).trim().slice(0, 80);
    else if (key === 'DTSTART') current.date = icsDateOnly(value);
    else if (key === 'CATEGORIES' && !current.kind) current.kind = icsUnescapeText(value).trim().toLowerCase();
  }
  const validKinds = new Set(['event', 'meeting', 'maintenance', 'other']);
  return events
    .filter((event) => /^\d{4}-\d{2}-\d{2}$/.test(String(event.date || '')))
    .map((event) => {
      if (validKinds.has(event.kind)) return event;
      const hint = ICS_KIND_HINTS.find(([re]) => re.test(event.title));
      return { ...event, kind: hint ? hint[1] : 'event' };
    });
}

/* ------------------------------------------------------------------ */
/* Cloud drive previews (zero-dependency: zip + Office XML)             */
/* ------------------------------------------------------------------ */

/* 讀 ZIP 中央目錄：docx / xlsx / pptx 都係 zip 容器，唔想加外部依賴，
   用 Node 內建 zlib 解壓再抽 XML 文字。 */
function zipDirectory(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  const start = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  let p = start;
  for (let i = 0; i < count && p + 46 <= buf.length; i += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.set(name, { method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function zipReadEntry(buf, entry) {
  if (!entry) return null;
  const p = entry.localOffset;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) return null;
  const nameLen = buf.readUInt16LE(p + 26);
  const extraLen = buf.readUInt16LE(p + 28);
  const from = p + 30 + nameLen + extraLen;
  const data = buf.subarray(from, from + entry.compSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) {
    try { return zlib.inflateRawSync(data); } catch { return null; }
  }
  return null;
}

function zipReadText(buf, entries, name) {
  const data = zipReadEntry(buf, entries.get(name));
  return data ? data.toString('utf8') : null;
}

function xmlDecodeText(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function xmlRunsText(fragment) {
  const parts = [];
  const re = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g;
  let m;
  while ((m = re.exec(fragment))) parts.push(xmlDecodeText(m[1]));
  return parts.join('');
}

function docxPreviewText(buf) {
  const entries = zipDirectory(buf);
  if (!entries) return null;
  const xml = zipReadText(buf, entries, 'word/document.xml');
  if (!xml) return null;
  const paragraphs = [];
  const blocks = xml.split(/<\/(?:w:)?p>/);
  for (const block of blocks) {
    const normalised = block
      .replace(/<(?:w:)?tab\b[^>]*\/>/g, '\t')
      .replace(/<(?:w:)?br\b[^>]*\/>/g, '\n');
    const text = xmlRunsText(normalised).replace(/\n{3,}/g, '\n\n').trim();
    if (text) paragraphs.push(text);
  }
  return paragraphs.length ? paragraphs.slice(0, 400) : null;
}

function xlsxColumnIndex(ref) {
  const match = /^([A-Z]+)/i.exec(String(ref || ''));
  if (!match) return 0;
  let n = 0;
  for (const ch of match[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function xlsxSheetRows(xml, shared, maxRows, maxCols) {
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch;
  while ((rowMatch = rowRe.exec(xml)) && rows.length < maxRows) {
    const cells = [];
    const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch;
    while ((cellMatch = cellRe.exec(rowMatch[1])) && cells.length < maxCols * 3) {
      const attrs = cellMatch[1] || '';
      const inner = cellMatch[2] || '';
      const ref = /r="([^"]+)"/.exec(attrs);
      const type = /t="([^"]+)"/.exec(attrs);
      const index = ref ? xlsxColumnIndex(ref[1]) : cells.length;
      if (index >= maxCols) continue;
      let value = '';
      if (type && type[1] === 's') {
        const idx = Number((/<v>([\s\S]*?)<\/v>/.exec(inner) || [])[1]);
        value = Number.isFinite(idx) ? (shared[idx] || '') : '';
      } else if (type && type[1] === 'inlineStr') {
        value = xmlRunsText(inner);
      } else {
        const raw = (/<v>([\s\S]*?)<\/v>/.exec(inner) || [])[1];
        value = raw ? xmlDecodeText(raw) : '';
      }
      cells[index] = value;
    }
    rows.push(Array.from({ length: maxCols }, (_, i) => cells[i] || ''));
  }
  return rows;
}

function xlsxPreviewSheets(buf) {
  const entries = zipDirectory(buf);
  if (!entries) return null;
  const sharedXml = zipReadText(buf, entries, 'xl/sharedStrings.xml') || '';
  const shared = [];
  for (const block of sharedXml.split('<si').slice(1)) shared.push(xmlRunsText(block));
  const relsXml = zipReadText(buf, entries, 'xl/_rels/workbook.xml.rels') || '';
  const relMap = new Map();
  for (const m of relsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = /Id="([^"]+)"/.exec(m[1]);
    const target = /Target="([^"]+)"/.exec(m[1]);
    if (id && target) relMap.set(id[1], target[1]);
  }
  const workbook = zipReadText(buf, entries, 'xl/workbook.xml') || '';
  const sheets = [];
  for (const tag of workbook.match(/<sheet\b[^>]*>/g) || []) {
    const name = (/name="([^"]*)"/.exec(tag) || [])[1];
    const rid = (/r:id="([^"]+)"/.exec(tag) || [])[1];
    const target = (rid && relMap.get(rid)) || '';
    const path = target
      ? (/^\/?xl\//.test(target) ? target.replace(/^\//, '') : `xl/${target.replace(/^\.\//, '')}`)
      : '';
    const xml = path ? zipReadText(buf, entries, path) : null;
    if (!xml) continue;
    sheets.push({ name: xmlDecodeText(name || `Sheet ${sheets.length + 1}`), rows: xlsxSheetRows(xml, shared, 200, 24) });
    if (sheets.length >= 3) break;
  }
  return sheets.length ? sheets : null;
}

function pptxPreviewSlides(buf) {
  const entries = zipDirectory(buf);
  if (!entries) return null;
  const slides = [];
  const names = [...entries.keys()]
    .map((name) => ({ name, n: Number((/^ppt\/slides\/slide(\d+)\.xml$/.exec(name) || [])[1]) }))
    .filter((item) => Number.isFinite(item.n))
    .sort((a, b) => a.n - b.n);
  for (const item of names) {
    const xml = zipReadText(buf, entries, item.name);
    if (!xml) continue;
    const lines = [];
    const re = /<(?:a:)?t\b[^>]*>([\s\S]*?)<\/(?:a:)?t>/g;
    let m;
    while ((m = re.exec(xml))) {
      const text = xmlDecodeText(m[1]).trim();
      if (text) lines.push(text);
    }
    slides.push({ index: slides.length + 1, lines });
    if (slides.length >= 40) break;
  }
  return slides.length ? slides : null;
}

function csvPreviewRows(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/).slice(0, 200)) {
    if (!line.trim()) continue;
    const cells = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cell += '"'; i += 1; }
        else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { cells.push(cell); cell = ''; }
      else cell += ch;
    }
    cells.push(cell);
    rows.push(cells.slice(0, 24));
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* Cloud drive routes                                                  */
/* ------------------------------------------------------------------ */

async function handleDrive(req, res, url, pathname, user) {
  const method = req.method || 'GET';

  /* 分享連結：毋須登入，但只限 visibility = public 的檔案。 */
  const shareRead = pathname.match(/^\/api\/drive\/shared\/([a-f0-9]{16,64})$/);
  if (shareRead && method === 'GET') {
    const node = db.drive.find((entry) => entry.shareToken === shareRead[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Share link not found');
    if ((node.visibility || 'private') !== 'public') return fail(res, 403, 'This link is not public');
    if (node.type !== 'file') return fail(res, 400, 'Only files can be opened from a share link');
    return streamDriveFile(res, node, false);
  }

  if (!user) return fail(res, 401, 'Sign in to use the cloud drive');

  /* ---- 列出資料夾內容 ---- */
  if (pathname === '/api/drive' && method === 'GET') {
    const parentId = url.searchParams.get('parentId') || null;
    let parent = null;
    if (parentId) {
      parent = driveById(parentId);
      if (!parent || parent.type !== 'folder' || parent.deletedAt) return fail(res, 404, 'Folder not found');
      if (!driveAccess(parent, user)) return fail(res, 403, 'You do not have access to this folder');
    }
    const items = db.drive
      .filter((node) => !node.deletedAt && (node.parentId || null) === parentId)
      .map((node) => ({ node, access: driveAccess(node, user) }))
      .filter((entry) => entry.access)
      .sort((a, b) => driveSort(a.node, b.node))
      .map((entry) => driveItem(entry.node, user, entry.access));
    const totals = items.reduce((acc, item) => {
      if (item.type === 'folder') acc.folders += 1;
      else { acc.files += 1; acc.size += item.size; }
      return acc;
    }, { files: 0, folders: 0, size: 0 });
    return json(res, 200, {
      ok: true,
      rev: db.driveRev,
      parent: parent ? driveItem(parent, user) : null,
      breadcrumb: parent ? driveBreadcrumb(parent) : [],
      items,
      totals
    });
  }

  /* ---- 與我共用 ---- */
  if (pathname === '/api/drive/shared' && method === 'GET') {
    const email = driveEmail(user);
    const items = db.drive
      .map((node) => ({ node, access: driveAccess(node, user) }))
      .filter((entry) => !entry.node.deletedAt && entry.access && String(entry.node.owner || '').toLowerCase() !== email)
      .sort((a, b) => driveSort(a.node, b.node))
      .slice(0, 300)
      .map((entry) => driveItem(entry.node, user, entry.access));
    return json(res, 200, { ok: true, rev: db.driveRev, items });
  }

  /* ---- 最近更新（跨資料夾，按更新時間排序） ---- */
  if (pathname === '/api/drive/recent' && method === 'GET') {
    const items = db.drive
      .filter((node) => !node.deletedAt)
      .map((node) => ({ node, access: driveAccess(node, user) }))
      .filter((entry) => entry.access)
      .sort((a, b) => String(b.node.updatedAt || '').localeCompare(String(a.node.updatedAt || '')))
      .slice(0, 30)
      .map((entry) => driveItem(entry.node, user, entry.access));
    return json(res, 200, { ok: true, rev: db.driveRev, items });
  }

  /* ---- 跨資料夾搜尋（只回傳有權限的項目） ---- */
  if (pathname === '/api/drive/search' && method === 'GET') {
    const query = String(url.searchParams.get('q') || '').trim().toLowerCase();
    if (!query) return json(res, 200, { ok: true, items: [] });
    const items = db.drive
      .filter((node) => !node.deletedAt && String(node.name).toLowerCase().includes(query))
      .map((node) => ({ node, access: driveAccess(node, user) }))
      .filter((entry) => entry.access)
      .sort((a, b) => driveSort(a.node, b.node))
      .slice(0, 100)
      .map((entry) => driveItem(entry.node, user, entry.access));
    return json(res, 200, { ok: true, rev: db.driveRev, query, items });
  }

  /* ---- 資源回收桶 ---- */
  if (pathname === '/api/drive/trash' && method === 'GET') {
    const items = driveTrashRoots()
      .map((node) => ({ node, access: driveAccess(node, user) }))
      .filter((entry) => entry.access === 'owner')
      .sort((a, b) => String(b.node.deletedAt).localeCompare(String(a.node.deletedAt)))
      .map((entry) => driveItem(entry.node, user, entry.access));
    return json(res, 200, { ok: true, rev: db.driveRev, items, retentionDays: DRIVE_TRASH_DAYS });
  }

  /* ---- 可移動目標資料夾清單 ---- */
  if (pathname === '/api/drive/folders' && method === 'GET') {
    const exclude = url.searchParams.get('exclude') || '';
    const blocked = new Set();
    for (const id of exclude.split(',').map((value) => value.trim()).filter(Boolean)) {
      for (const childId of driveSubtreeIds(id)) blocked.add(childId);
    }
    const folders = db.drive
      .filter((node) => node.type === 'folder' && !node.deletedAt && !blocked.has(node.id))
      .map((node) => ({ node, access: driveAccess(node, user) }))
      .filter((entry) => driveCanWrite(entry.access))
      .map((entry) => ({ id: entry.node.id, name: entry.node.name, path: drivePathText(entry.node) }))
      .sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true, sensitivity: 'base' }));
    return json(res, 200, { ok: true, folders });
  }

  /* ---- 新增資料夾 ---- */
  if (pathname === '/api/drive/folder' && method === 'POST') {
    const body = await readJson(req);
    const name = driveCleanName(body.name);
    if (!name) return fail(res, 400, 'Folder name is required');
    const parentId = body.parentId || null;
    if (parentId) {
      const parent = driveById(parentId);
      if (!parent || parent.type !== 'folder') return fail(res, 404, 'Parent folder not found');
      if (!driveCanWrite(driveAccess(parent, user))) return fail(res, 403, 'You cannot add items to this folder');
    }
    const node = {
      id: uid(),
      name: driveUniqueName(parentId, name),
      type: 'folder',
      parentId,
      owner: driveEmail(user),
      visibility: 'restricted',
      members: [],
      size: 0,
      mime: '',
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    db.drive.push(node);
    scheduleSave();
    logEvent('drive', `Folder created: ${node.name}`);
    driveChanged('create', { id: node.id, parentId: node.parentId });
    return json(res, 200, { ok: true, rev: db.driveRev, node: driveItem(node, user, 'owner') });
  }

  /* ---- 上傳檔案（原始位元組，名稱放 query） ---- */
  if (pathname === '/api/drive/upload' && method === 'POST') {
    const parentId = url.searchParams.get('parentId') || null;
    const name = driveCleanName(url.searchParams.get('name'));
    if (!name) return fail(res, 400, 'File name is required');
    if (parentId) {
      const parent = driveById(parentId);
      if (!parent || parent.type !== 'folder' || parent.deletedAt) return fail(res, 404, 'Parent folder not found');
      if (!driveCanWrite(driveAccess(parent, user))) return fail(res, 403, 'You cannot add files to this folder');
    }
    const buf = await readBody(req, MAX_DRIVE_UPLOAD);
    if (!buf.length) return fail(res, 400, 'The uploaded file is empty');
    const id = uid();
    await fsp.mkdir(DRIVE_DIR, { recursive: true });
    await fsp.writeFile(path.join(DRIVE_DIR, id), buf);
    const ext = path.extname(name).toLowerCase();
    const node = {
      id,
      name: driveUniqueName(parentId, name),
      type: 'file',
      parentId,
      owner: driveEmail(user),
      visibility: 'restricted',
      members: [],
      size: buf.length,
      mime: DRIVE_MIME[ext] || 'application/octet-stream',
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    db.drive.push(node);
    scheduleSave();
    logEvent('drive', `Uploaded: ${node.name} (${Math.round(buf.length / 1024)} KB)`);
    driveChanged('upload', { id: node.id, parentId: node.parentId });
    return json(res, 200, { ok: true, rev: db.driveRev, node: driveItem(node, user, 'owner') });
  }

  /* ---- 新增文字文件（線上編輯器用；JSON 提交，方便前端直接寫內容） ---- */
  if (pathname === '/api/drive/document' && method === 'POST') {
    const body = await readJson(req);
    const name = driveCleanName(body.name || 'Untitled.md');
    if (!name) return fail(res, 400, 'File name is required');
    const content = typeof body.content === 'string' ? body.content : '';
    const buf = Buffer.from(content, 'utf8');
    if (buf.length > 512 * 1024) return fail(res, 413, 'Document is too large');
    const parentId = body.parentId || null;
    if (parentId) {
      const parent = driveById(parentId);
      if (!parent || parent.type !== 'folder' || parent.deletedAt) return fail(res, 404, 'Parent folder not found');
      if (!driveCanWrite(driveAccess(parent, user))) return fail(res, 403, 'You cannot add files to this folder');
    }
    const id = uid();
    await fsp.mkdir(DRIVE_DIR, { recursive: true });
    await fsp.writeFile(path.join(DRIVE_DIR, id), buf);
    const node = {
      id,
      name: driveUniqueName(parentId, name),
      type: 'file',
      parentId,
      owner: driveEmail(user),
      visibility: 'restricted',
      members: [],
      size: buf.length,
      mime: DRIVE_MIME[path.extname(name).toLowerCase()] || 'text/markdown; charset=utf-8',
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    db.drive.push(node);
    scheduleSave();
    logEvent('drive', `Document created: ${node.name}`);
    driveChanged('create', { id: node.id, parentId: node.parentId });
    return json(res, 200, { ok: true, rev: db.driveRev, node: driveItem(node, user, 'owner') });
  }

  /* ---- 已存在項目的子路由 ---- */
  const downloadMatch = pathname.match(/^\/api\/drive\/([a-f0-9]{6,32})\/download$/);
  if (downloadMatch && method === 'GET') {
    const node = driveById(downloadMatch[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    if (!driveAccess(node, user)) return fail(res, 403, 'You do not have access to this file');
    if (node.type !== 'file') return fail(res, 400, 'Folders cannot be downloaded');
    return streamDriveFile(res, node, url.searchParams.get('download') === '1');
  }

  const previewMatch = pathname.match(/^\/api\/drive\/([a-f0-9]{6,32})\/preview$/);
  if (previewMatch && method === 'GET') {
    const node = driveById(previewMatch[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    if (!driveAccess(node, user)) return fail(res, 403, 'You do not have access to this file');
    if (node.type !== 'file') return fail(res, 400, 'Folders cannot be previewed');
    const ext = path.extname(node.name || '').toLowerCase();
    const mime = String(node.mime || '');
    let buf;
    try {
      buf = await fsp.readFile(path.join(DRIVE_DIR, node.id));
    } catch {
      return fail(res, 404, 'File data is missing from storage');
    }
    if (buf.length > 24 * 1024 * 1024) return fail(res, 413, 'This file is too large to preview');

    if (ext === '.docx') {
      const paragraphs = docxPreviewText(buf);
      if (!paragraphs) return fail(res, 415, 'This document has no readable text');
      return json(res, 200, { ok: true, kind: 'doc', paragraphs });
    }
    if (ext === '.xlsx') {
      const sheets = xlsxPreviewSheets(buf);
      if (!sheets) return fail(res, 415, 'This spreadsheet cannot be read');
      return json(res, 200, { ok: true, kind: 'sheet', sheets });
    }
    if (ext === '.pptx') {
      const slides = pptxPreviewSlides(buf);
      if (!slides) return fail(res, 415, 'This presentation cannot be read');
      return json(res, 200, { ok: true, kind: 'slides', slides });
    }
    if (ext === '.csv') {
      const text = buf.toString('utf8');
      return json(res, 200, { ok: true, kind: 'sheet', sheets: [{ name: node.name, rows: csvPreviewRows(text) }] });
    }
    const looksText = /^text\//.test(mime) || /\.(txt|md|markdown|json|log|ya?ml|html?|css|js|ts|py|sh|ini|conf|sql)$/i.test(node.name || '');
    if (looksText) {
      const text = buf.toString('utf8');
      return json(res, 200, { ok: true, kind: 'text', text: text.slice(0, 200000) });
    }
    return fail(res, 415, 'Preview is not available for this file type');
  }

  const permissionMatch = pathname.match(/^\/api\/drive\/([a-f0-9]{6,32})\/permission$/);
  if (permissionMatch && method === 'POST') {
    const node = driveById(permissionMatch[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    if (driveAccess(node, user) !== 'owner') return fail(res, 403, 'Only the owner can change access');
    const body = await readJson(req);
    const visibility = String(body.visibility || '').trim().toLowerCase();
    if (!DRIVE_VISIBILITY.includes(visibility)) {
      return fail(res, 400, 'Visibility must be private, restricted or public');
    }
    const members = [];
    const seen = new Set();
    for (const raw of Array.isArray(body.members) ? body.members.slice(0, 50) : []) {
      const email = String((raw && raw.email) || '').trim().toLowerCase();
      const memberRole = String((raw && raw.role) || 'viewer').trim().toLowerCase();
      if (!email || email === String(node.owner || '').toLowerCase()) continue;
      if (!DRIVE_ROLES.includes(memberRole) || seen.has(email)) continue;
      if (!accountByEmail(email)) return fail(res, 400, `No account found for ${email}`);
      seen.add(email);
      members.push({ email, role: memberRole, addedAt: nowIso(), addedBy: driveEmail(user) });
    }
    node.visibility = visibility;
    node.members = members;
    node.updatedAt = nowIso();
    scheduleSave();
    logEvent('drive', `Access updated: ${node.name} → ${visibility} (${members.length} member${members.length === 1 ? '' : 's'})`);
    driveChanged('permission', { id: node.id });
    return json(res, 200, { ok: true, rev: db.driveRev, node: driveItem(node, user, 'owner') });
  }

  const shareCreate = pathname.match(/^\/api\/drive\/([a-f0-9]{6,32})\/share$/);
  if (shareCreate && method === 'POST') {
    const node = driveById(shareCreate[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    if (!driveCanWrite(driveAccess(node, user))) return fail(res, 403, 'You cannot share this item');
    if (node.type !== 'file') return fail(res, 400, 'Only files have share links');
    node.shareToken = node.shareToken || crypto.randomBytes(12).toString('hex');
    node.updatedAt = nowIso();
    scheduleSave();
    return json(res, 200, {
      ok: true,
      token: node.shareToken,
      url: `/api/drive/shared/${node.shareToken}`,
      public: (node.visibility || 'private') === 'public'
    });
  }

  /* ---- 從回收站還原 ---- */
  const restoreMatch = pathname.match(/^\/api\/drive\/([a-f0-9]{6,32})\/restore$/);
  if (restoreMatch && method === 'POST') {
    const node = driveById(restoreMatch[1]);
    if (!node) return fail(res, 404, 'Item not found');
    if (!node.deletedAt) return fail(res, 400, 'This item is not in the trash');
    if (driveAccess(node, user) !== 'owner') return fail(res, 403, 'Only the owner can restore this item');
    const count = driveRestoreTree(node);
    scheduleSave();
    logEvent('drive', `Restored from trash: ${node.name}`);
    driveChanged('restore', { id: node.id });
    return json(res, 200, { ok: true, rev: db.driveRev, restored: count, node: driveItem(node, user) });
  }

  /* ---- 版本歷史 ---- */
  const versionsMatch = pathname.match(/^\/api\/drive\/([a-f0-9]{6,32})\/versions$/);
  if (versionsMatch && method === 'GET') {
    const node = driveById(versionsMatch[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    if (!driveAccess(node, user)) return fail(res, 403, 'You do not have access to this file');
    if (node.type !== 'file') return fail(res, 400, 'Only files have versions');
    return json(res, 200, { ok: true, versions: driveVersionList(node) });
  }

  if (versionsMatch && method === 'POST') {
    const node = driveById(versionsMatch[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    if (!driveCanWrite(driveAccess(node, user))) return fail(res, 403, 'You cannot edit this file');
    if (node.type !== 'file') return fail(res, 400, 'Only files have versions');
    const buf = await readBody(req, MAX_DRIVE_UPLOAD);
    if (!buf.length) return fail(res, 400, 'The uploaded file is empty');
    await driveReplaceContent(node, buf, user, driveCleanName(url.searchParams.get('name')));
    scheduleSave();
    logEvent('drive', `New version of ${node.name}`);
    driveChanged('version', { id: node.id });
    return json(res, 200, { ok: true, rev: db.driveRev, node: driveItem(node, user), versions: driveVersionList(node) });
  }

  /* ---- 線上編輯器儲存（JSON 文字內容，自動保留舊版本） ---- */
  const saveMatch = pathname.match(/^\/api\/drive\/([a-f0-9]{6,32})\/save$/);
  if (saveMatch && method === 'POST') {
    const node = driveById(saveMatch[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    if (!driveCanWrite(driveAccess(node, user))) return fail(res, 403, 'You cannot edit this file');
    if (node.type !== 'file') return fail(res, 400, 'Only files can be edited');
    const body = await readJson(req);
    const content = typeof body.content === 'string' ? body.content : '';
    const buf = Buffer.from(content, 'utf8');
    if (buf.length > 512 * 1024) return fail(res, 413, 'Document is too large');
    await driveReplaceContent(node, buf, user, driveCleanName(body.name));
    scheduleSave();
    logEvent('drive', `Document saved: ${node.name}`);
    driveChanged('version', { id: node.id });
    return json(res, 200, { ok: true, rev: db.driveRev, node: driveItem(node, user), versions: driveVersionList(node) });
  }

  const versionDownloadMatch = pathname.match(/^\/api\/drive\/([a-f0-9]{6,32})\/versions\/([a-f0-9]{6,32})\/download$/);
  if (versionDownloadMatch && method === 'GET') {
    const node = driveById(versionDownloadMatch[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    if (!driveAccess(node, user)) return fail(res, 403, 'You do not have access to this file');
    const version = (node.versions || []).find((entry) => entry.id === versionDownloadMatch[2]);
    if (!version) return fail(res, 404, 'Version not found');
    const ext = path.extname(node.name || '');
    const base = ext ? String(node.name).slice(0, -ext.length) : String(node.name || 'file');
    const versionName = `${base} (version ${version.id.slice(0, 4)})${ext}`;
    return sendDriveBytes(res, driveVersionPath(node.id, version.id), versionName, version.mime || node.mime, true);
  }

  const versionRestoreMatch = pathname.match(/^\/api\/drive\/([a-f0-9]{6,32})\/versions\/([a-f0-9]{6,32})\/restore$/);
  if (versionRestoreMatch && method === 'POST') {
    const node = driveById(versionRestoreMatch[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    if (!driveCanWrite(driveAccess(node, user))) return fail(res, 403, 'You cannot edit this file');
    const version = (node.versions || []).find((entry) => entry.id === versionRestoreMatch[2]);
    if (!version) return fail(res, 404, 'Version not found');
    const currentPath = path.join(DRIVE_DIR, node.id);
    const sourcePath = driveVersionPath(node.id, version.id);
    let currentExists = true;
    try {
      await fsp.stat(currentPath);
    } catch {
      currentExists = false;
    }
    let versions = (node.versions || []).filter((entry) => entry.id !== version.id);
    if (currentExists) {
      const versionId = uid();
      await fsp.mkdir(path.join(DRIVE_VERSION_DIR, node.id), { recursive: true });
      await fsp.rename(currentPath, driveVersionPath(node.id, versionId));
      versions.unshift({
        id: versionId,
        size: Number(node.size || 0),
        mime: node.mime || '',
        at: node.updatedAt || node.createdAt || nowIso(),
        by: node.updatedBy || node.owner || ''
      });
    } else {
      versions = (node.versions || []).filter((entry) => entry.id !== version.id);
    }
    try {
      await fsp.rename(sourcePath, currentPath);
    } catch {
      return fail(res, 404, 'Version data is missing from storage');
    }
    node.size = Number(version.size || 0);
    node.mime = version.mime || node.mime || 'application/octet-stream';
    node.versions = versions;
    await driveTrimVersions(node);
    node.updatedAt = nowIso();
    node.updatedBy = driveEmail(user);
    scheduleSave();
    logEvent('drive', `Version restored on ${node.name}`);
    driveChanged('version', { id: node.id });
    return json(res, 200, { ok: true, rev: db.driveRev, node: driveItem(node, user), versions: driveVersionList(node) });
  }

  /* ---- 單一項目：讀取 / 重新命名 / 移動 / 刪除 ---- */
  const nodeMatch = pathname.match(/^\/api\/drive\/([a-f0-9]{6,32})$/);
  if (nodeMatch && method === 'GET') {
    const node = driveById(nodeMatch[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    const access = driveAccess(node, user);
    if (!access) return fail(res, 403, 'You do not have access to this item');
    return json(res, 200, { ok: true, node: driveItem(node, user, access), breadcrumb: driveBreadcrumb(node) });
  }

  if (nodeMatch && method === 'PATCH') {
    const node = driveById(nodeMatch[1]);
    if (!node || node.deletedAt) return fail(res, 404, 'Item not found');
    if (!driveCanWrite(driveAccess(node, user))) return fail(res, 403, 'You cannot edit this item');
    const body = await readJson(req);
    const hasParent = Object.prototype.hasOwnProperty.call(body, 'parentId');
    if (hasParent) {
      const targetId = body.parentId || null;
      if (targetId === node.id) return fail(res, 400, 'An item cannot contain itself');
      if (targetId) {
        const target = driveById(targetId);
        if (!target || target.type !== 'folder' || target.deletedAt) return fail(res, 404, 'Target folder not found');
        if (!driveCanWrite(driveAccess(target, user))) return fail(res, 403, 'You cannot move items into that folder');
        if (node.type === 'folder' && driveSubtreeIds(node.id).includes(targetId)) {
          return fail(res, 400, 'A folder cannot be moved inside itself');
        }
      }
      node.parentId = targetId;
    }
    if (body.name !== undefined) {
      const name = driveCleanName(body.name);
      if (!name) return fail(res, 400, 'Name is required');
      node.name = driveUniqueName(node.parentId, name, node.id);
    }
    /* 顏色標籤：只有資料夾用得上，傳 null / 空字串代表清除。 */
    const hasColor = Object.prototype.hasOwnProperty.call(body, 'folderColor');
    if (hasColor) {
      const color = body.folderColor === null || body.folderColor === ''
        ? null
        : String(body.folderColor);
      if (color !== null && (!DRIVE_COLOR_IDS.has(color) || node.type !== 'folder')) {
        return fail(res, 400, 'That colour label cannot be applied here');
      }
      node.folderColor = color;
    }
    node.updatedAt = nowIso();
    scheduleSave();
    logEvent('drive', `${hasColor ? 'Colour label' : hasParent ? 'Moved' : 'Renamed'}: ${node.name}`);
    driveChanged(hasColor ? 'color' : hasParent ? 'move' : 'rename', { id: node.id, parentId: node.parentId });
    return json(res, 200, { ok: true, rev: db.driveRev, node: driveItem(node, user) });
  }

  if (nodeMatch && method === 'DELETE') {
    const node = driveById(nodeMatch[1]);
    if (!node) return fail(res, 404, 'Item not found');
    if (driveAccess(node, user) !== 'owner') return fail(res, 403, 'Only the owner can delete this item');
    /* ?permanent=1 直接清空（回收站用），否則先移到回收站。 */
    if (url.searchParams.get('permanent') === '1') {
      const count = await drivePurgeTree(node.id);
      scheduleSave();
      logEvent('drive', `Permanently deleted: ${node.name}`);
      driveChanged('purge', { id: node.id });
      return json(res, 200, { ok: true, rev: db.driveRev, deleted: count, permanent: true });
    }
    if (node.deletedAt) return json(res, 200, { ok: true, rev: db.driveRev, trashed: 0 });
    const ids = driveSubtreeIds(node.id);
    for (const id of ids) {
      const entry = driveById(id);
      if (!entry) continue;
      entry.deletedAt = nowIso();
      entry.deletedBy = driveEmail(user);
    }
    scheduleSave();
    logEvent('drive', `${node.type === 'folder' ? 'Folder' : 'File'} moved to trash: ${node.name}`);
    driveChanged('trash', { id: node.id });
    return json(res, 200, { ok: true, rev: db.driveRev, trashed: ids.length });
  }

  return fail(res, 404, 'Unknown drive endpoint');
}

/* ------------------------------------------------------------------ */
/* Static files                                                        */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};

async function serveStatic(res, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, relative);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    return fail(res, 403, 'Forbidden');
  }

  try {
    const stat = await fsp.stat(resolved);
    if (stat.isDirectory() && !pathname.endsWith('/')) {
      res.writeHead(301, { Location: pathname + '/' });
      res.end();
      return;
    }
    const target = stat.isDirectory() ? path.join(resolved, 'index.html') : resolved;
    const final = await fsp.stat(target);
    if (!final.isFile()) return fail(res, 404, 'Not found');
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(target).pipe(res);
  } catch {
    /* Pretty URL: /platform -> platform.html */
    if (!path.extname(resolved)) {
      const pretty = `${resolved}.html`;
      try {
        const stat = await fsp.stat(pretty);
        if (stat.isFile()) {
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache'
          });
          fs.createReadStream(pretty).pipe(res);
          return;
        }
      } catch {
        /* fall through to 404 */
      }
    }
    /* Browser navigation gets a styled page; asset requests keep the JSON error. */
    if (!path.extname(resolved) || path.extname(resolved) === '.html') {
      try {
        const page = await fsp.readFile(path.join(PUBLIC_DIR, '404.html'));
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(page);
        return;
      } catch {
        /* fall through to JSON */
      }
    }
    fail(res, 404, 'Not found');
  }
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return;
  if (ALLOWED_ORIGINS.length && !ALLOWED_ORIGINS.includes(origin)) return;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '86400');
}

const server = http.createServer((req, res) => {
  applyCors(req, res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  let pathname = url.pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return fail(res, 400, 'Bad path');
  }

  if (pathname.startsWith('/api/') || (KIOSK_MODE && pathname === '/events')) {
    handleApi(req, res, url, pathname).catch((err) => {
      const status = err && err.status ? err.status : 500;
      if (!res.headersSent) {
        fail(res, status, err && err.message ? err.message : 'Server error');
      } else {
        res.end();
      }
    });
    return;
  }

  serveStatic(res, pathname).catch(() => {
    if (!res.headersSent) fail(res, 500, 'Server error');
  });
});

loadStore().finally(() => {
  /* 內建管理員（ADMIN_EMAIL）無建立記錄，首次啟動補一個時間戳。 */
  if (USERS.length) {
    db.builtinAdmin = db.builtinAdmin || { createdAt: null, lastLoginAt: null };
    if (!db.builtinAdmin.createdAt) {
      db.builtinAdmin.createdAt = Date.now();
      scheduleSave();
    }
  }
  setInterval(linkWatchdog, 5000);
  setInterval(waterChangeTick, 1000);
  setInterval(driveTrashSweep, 60 * 60 * 1000);
  driveTrashSweep();
  if (KIOSK_MODE) setInterval(kioskPush, 2000);
  server.listen(PORT, HOST, () => {
    console.log(`Pearl Cultivation Society backend listening on http://${HOST}:${PORT}`);
    console.log(`Persistent store: ${DATA_FILE}`);
    if (!allAccounts().length) {
      console.warn('No account configured — set ADMIN_EMAIL and ADMIN_PASSWORD before signing in.');
    }
  });
});

async function shutdown() {
  for (const res of sseClients) {
    try { res.end(); } catch { /* ignore */ }
  }
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  await writeStore();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
