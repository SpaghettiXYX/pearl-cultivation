/* ============================================================
   Pearl Tank — kiosk logic
   ============================================================ */
(() => {
  'use strict';

  /* 屏幕上的時間一律用香港時間（UTC+8），與資料庫顯示一致。 */
  const HKT_HM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hong_Kong', hour: '2-digit', minute: '2-digit', hour12: false });
  const HKT_HMS = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hong_Kong', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const HKT_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit' });
  function hktClock(when, withSeconds) {
    const d = when || new Date();
    return (withSeconds ? HKT_HMS : HKT_HM).format(d);
  }
  function hktDate(when) {
    return HKT_DATE.format(when || new Date());
  }

  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  /* ---------------- i18n ---------------- */
  const I18N = {
    en: {
      'lang.label': 'EN',
      'rail.cloudLabel': 'Cloud',
      'rail.box': 'Box B',
      'rail.wcLabel': 'Water change',
      'rail.online': 'Online',
      'rail.offline': 'Offline',
      'rail.wcRunning': 'Changing',
      'rail.wcPending': 'Awaiting check',
      'rail.wcIdle': 'Standby',
      'checkin.button': 'Check in',
      'checkin.title': 'Tap your card',
      'checkin.hint': 'Place the student card on the reader to unlock',
      'checkin.demoHint': 'Demo · tap the reader 3× to simulate a card (5× for admin)',
      'checkin.pick': 'Or choose an identity',
      'checkin.roleWho': 'Student / Teacher',
      'checkin.rolePending': 'Check in to continue',
      'tank.title': 'Water level',
      'tank.waiting': 'Waiting for data',
      'tank.low': 'Level low',
      'tank.high': 'Level high',
      'tank.ok': 'Level normal',
      'tank.trend': 'Level trend',
      'tank.target': 'Target 230–260 mm',
      'tank.sensorLabel': 'Sensor',
      'tank.sensorName': 'Ultrasonic A02',
      'tank.sensorOffline': 'Sensor offline',
      'tank.updatedLabel': 'Updated',
      'tank.justNow': 'just now',
      'tank.stale': 'stale',
      'metric.salinity': 'Salinity',
      'kpi.temp': 'Temperature',
      'kpi.manualTest': 'Manual test',
      'kpi.rangeTemp': '24–28 °C',
      'kpi.rangePh': '6.5–8.4',
      'kpi.rangeTds': '0–400 ppm',
      'kpi.targetSal': '1.025 target',
      'state.waiting': 'Waiting for data',
      'state.low': 'Low',
      'state.high': 'High',
      'state.normal': 'Normal',
      'state.acidic': 'Acidic',
      'state.alkaline': 'Alkaline',
      'age.s': '{n}s ago',
      'age.m': '{n}m ago',
      'age.h': '{n}h ago',
      'age.d': '{n}d ago',
      'pumps.title': 'Pumps',
      'pump.topup': 'Top-up pump',
      'pump.circ': 'Circulation pump',
      'pump.standby': 'Standby',
      'pump.runningWc': 'Water change running',
      'pump.locked': 'Locked',
      'pump.offline': 'Not available',
      'pump.ready': 'Ready',
      'toast.pumpStarted': '{pump} started',
      'toast.pumpStopped': '{pump} stopped',
      'wc.title': 'Water change',
      'wc.subStatic': 'Stops both pumps · supply resumes in 30 min',
      'wc.subIdle': '{m} min until supply resumes · extendable {ext} min ×{max}',
      'wc.ctaStart': 'Start',
      'wc.ctaView': 'View',
      'wc.ctaCc': 'Cross-check',
      'wc.running': 'Water change running',
      'wc.subRunning': 'Remaining {time} · 12V / 24V stopped · supply resumes automatically',
      'wc.pending': 'Awaiting cross-check',
      'wc.subPending': 'Complete the checklist — each item needs the assigned student to tap in',
      'wc.doneTitle': 'Last water change complete',
      'wc.subDone': 'Tap to start a new water change',
      'wc.modalStart': 'Start water change?',
      'wc.modalConfirm': 'Both pumps stop immediately and supply resumes automatically in {m} min. Extendable by {ext} min, up to {max} times.',
      'wc.modalRunning': 'Both pumps are stopped. Supply resumes automatically, or end early and move to cross-check.',
      'wc.remainingLabel': 'Remaining',
      'wc.factStart': 'Start',
      'wc.factBy': 'Operator',
      'wc.factExtend': 'Extended',
      'wc.endEarly': 'End early',
      'wc.extendBy': 'Extend {n} min',
      'wc.gotoCc': 'Go to cross-check',
      'wc.start': 'Start water change',
      'toast.wcStarted': 'Water change started · pumps stopped',
      'toast.wcExtended': 'Extended by 10 min',
      'action.cancel': 'Cancel',
      'action.close': 'Close',
      'action.later': 'Later',
      'warn.title': 'Water change ending',
      'warn.body': '{m} min until supply resumes. Extend by 10 min?',
      'warn.no': "Don't extend",
      'warn.yes': 'Extend 10 min',
      'toast.warnSkipped': 'Supply resumes when the timer ends',
      'cc.title': 'Cross-check',
      'cc.screenTitle': 'Cross-check',
      'cc.notStarted': 'Not started',
      'cc.empty': 'After a water change, the system picks one student to tap in for each check.',
      'cc.empty2': 'Tap an item, then the assigned student taps their card.',
      'cc.done': 'done',
      'cc.openBtn': 'Open cross-check',
      'cc.complete': 'Complete',
      'cc.items': 'Checks',
      'cc.confirmed': 'Confirmed',
      'cc.failed': 'Failed',
      'cc.raisedBy': 'Raised by',
      'cc.statusPass': 'Confirmed',
      'cc.statusFail': 'Failed',
      'cc.statusAbsent': 'Absent',
      'cc.statusPending': 'Tap card',
      'cc.unassigned': 'Unassigned',
      'cc.none': 'No checklist yet',
      'cc.headSub': "Each item is confirmed by the assigned student; absent students aren't picked again today",
      'cc.attendance': "Today's attendance",
      'cc.attendanceNote': 'Tap to mark absent',
      'toast.ccDone': 'Cross-check complete · water change finished',
      'toast.absent': 'Marked absent',
      'toast.present': 'Marked present',
      'card.title': 'Tap card',
      'card.body': 'Place the assigned student card on the reader',
      'card.titleAsk': "Tap {name}'s card",
      'card.bodyConfirm': 'Confirm: {title}',
      'toast.wrongCard': 'Needs {name}\'s card',
      'toast.itemConfirmed': '{title} confirmed',
      'roster.title': 'On duty today',
      'roster.countDuty': '{n} on duty',
      'roster.count': '{n} people',
      'roster.empty': 'No students imported yet',
      'roster.here': 'Here',
      'feed.title': 'Recent activity',
      'feed.empty': 'No activity yet',
      'sync.syncing': 'Syncing',
      'sync.synced': 'Synced',
      'sync.delayed': 'Delayed {s}s',
      'lock.locked': 'Locked · tap check-in to operate',
      'lock.unlocked': 'Unlocked · {who}',
      'lock.adminSuffix': ' · Admin',
      'lock.autoLocked': 'Auto-locked',
      'lock.loggedOut': 'Signed out',
      'toast.locked': 'Locked',
      'hint.default': 'Single-touch · everything can be done on this screen',
      'hint.debug': 'Long-press the brand 5 times for debug mode',
      'offline.banner': 'Offline · showing last synced data',
      'manual.title': 'Manual reading',
      'manual.sub': 'Enter after the reagent test; values sync to the cloud',
      'manual.save': 'Save & report',
      'toast.enterValue': 'Enter a value',
      'toast.reported': 'Reported',
      'debug.title': 'Debug mode',
      'debug.sub': 'Admin card only · actions are written to the cloud log',
      'debug.report': 'Send test message',
      'debug.reportSub': 'Write to cloud debug log',
      'debug.reload': 'Reload UI',
      'debug.reloadSub': 'Reload the kiosk page',
      'debug.reboot': 'Reboot system',
      'debug.rebootSub': 'reboot Raspberry Pi',
      'debug.screenOff': 'Screen off',
      'debug.screenOffSub': 'Turn HDMI output off',
      'debug.screenOn': 'Screen on',
      'debug.screenOnSub': 'Restore HDMI output',
      'debug.clear': 'Clear local log',
      'debug.clearSub': 'Affects this screen only',
      'debug.noLog': 'No messages yet',
      'debug.reported': 'Test message sent',
      'debug.reloaded': 'Reloading UI',
      'debug.sent': '{action} sent',
      'debug.simulated': '{action} simulated (demo)',
      'toast.rebooting': 'System rebooting',
      'toast.cmdSent': 'Command sent',
      'toast.adminCard': 'Admin card required',
      'toast.unknownCard': 'Unregistered card',
      'toast.alreadyChecked': '{who} checked in (already unlocked)',
      'toast.welcome': 'Welcome, {name}',
      'toast.checkinFail': 'Check-in failed: {msg}',
      'toast.demoSwipe': 'Demo swipe — {name}',
      'toast.noStudent': 'No students available to simulate',
      'name.admin': 'Admin',
      'toast.cloudFail': "Can't reach the cloud: {msg}"
    },
    zh: {
      'lang.label': '中文',
      'rail.cloudLabel': '雲端',
      'rail.box': '盒 B',
      'rail.wcLabel': '換水',
      'rail.online': '在線',
      'rail.offline': '離線',
      'rail.wcRunning': '換水中',
      'rail.wcPending': '待交收',
      'rail.wcIdle': '待機',
      'checkin.button': '刷卡簽到',
      'checkin.title': '請刷卡簽到',
      'checkin.hint': '把學生證放在讀卡器上，即可解鎖操作',
      'checkin.demoHint': '示範 · 連點讀卡器 3 次模擬刷卡（5 次為管理員）',
      'checkin.pick': '或選擇身份登入',
      'checkin.roleWho': '學生 / 老師',
      'checkin.rolePending': '簽到後繼續剛才的操作',
      'tank.title': '水位',
      'tank.waiting': '等待數據',
      'tank.low': '水位偏低',
      'tank.high': '水位偏高',
      'tank.ok': '水位正常',
      'tank.trend': '水位趨勢',
      'tank.target': '目標 230–260 mm',
      'tank.sensorLabel': '感測器',
      'tank.sensorName': '超聲波 A02',
      'tank.sensorOffline': '感測器離線',
      'tank.updatedLabel': '更新',
      'tank.justNow': '剛剛',
      'tank.stale': '逾時',
      'metric.salinity': '鹽度',
      'kpi.temp': '水溫',
      'kpi.manualTest': '手動測試',
      'kpi.rangeTemp': '24–28 °C',
      'kpi.rangePh': '6.5–8.4',
      'kpi.rangeTds': '0–400 ppm',
      'kpi.targetSal': '1.025 目標值',
      'state.waiting': '等待數據',
      'state.low': '偏低',
      'state.high': '偏高',
      'state.normal': '正常',
      'state.acidic': '偏酸',
      'state.alkaline': '偏鹼',
      'age.s': '{n}s 前',
      'age.m': '{n}m 前',
      'age.h': '{n}h 前',
      'age.d': '{n}d 前',
      'pumps.title': '水泵',
      'pump.topup': '補水泵',
      'pump.circ': '循環泵',
      'pump.standby': '待機',
      'pump.runningWc': '換水進行中',
      'pump.locked': '已鎖定',
      'pump.offline': '未能使用',
      'pump.ready': '可操作',
      'toast.pumpStarted': '{pump}已啟動',
      'toast.pumpStopped': '{pump}已停止',
      'wc.title': '一鍵換水',
      'wc.subStatic': '停止兩台水泵 · 30 分鐘後自動恢復供水',
      'wc.subIdle': '{m} 分鐘後自動恢復供水 · 可延長 {ext} 分鐘 ×{max}',
      'wc.ctaStart': '開始',
      'wc.ctaView': '查看',
      'wc.ctaCc': '交收',
      'wc.running': '換水進行中',
      'wc.subRunning': '剩餘 {time} · 12V / 24V 已停止 · 到時自動恢復供水',
      'wc.pending': '換水待交收',
      'wc.subPending': '請完成 checklist，逐項由指定同學刷卡確認',
      'wc.doneTitle': '上次換水已完成',
      'wc.subDone': '按一下可開始新一次換水',
      'wc.modalStart': '開始換水？',
      'wc.modalConfirm': '兩台水泵會立即停止，{m} 分鐘後自動恢復供水。期間可延長 {ext} 分鐘，最多 {max} 次。',
      'wc.modalRunning': '兩台水泵已停止。到時會自動恢復供水，也可提前結束並進入交收。',
      'wc.remainingLabel': '剩餘',
      'wc.factStart': '開始',
      'wc.factBy': '操作人',
      'wc.factExtend': '延長',
      'wc.endEarly': '提前結束',
      'wc.extendBy': '延長 {n} 分鐘',
      'wc.gotoCc': '進入交收',
      'wc.start': '開始換水',
      'toast.wcStarted': '換水開始 · 水泵已停止',
      'toast.wcExtended': '已延長 10 分鐘',
      'action.cancel': '取消',
      'action.close': '關閉',
      'action.later': '稍後',
      'warn.title': '換水即將結束',
      'warn.body': '距離自動恢復供水還有 {m} 分鐘。是否延長 10 分鐘？',
      'warn.no': '不延長',
      'warn.yes': '延長 10 分鐘',
      'toast.warnSkipped': '將於時間到後自動恢復供水',
      'cc.title': '交收 Cross-check',
      'cc.screenTitle': '換水交收',
      'cc.notStarted': '未開始',
      'cc.empty': '換水結束後，系統會為每一項檢查抽取一位同學刷卡確認。',
      'cc.empty2': '點選項目後，由指定同學刷卡確認。',
      'cc.done': '已完成',
      'cc.openBtn': '查看交收',
      'cc.complete': '已完成',
      'cc.items': '檢查項目',
      'cc.confirmed': '已確認',
      'cc.failed': '不通過',
      'cc.raisedBy': '發起',
      'cc.statusPass': '已確認',
      'cc.statusFail': '不通過',
      'cc.statusAbsent': '缺席',
      'cc.statusPending': '待刷卡',
      'cc.unassigned': '未分配',
      'cc.none': '尚未建立交收清單',
      'cc.headSub': '每項由指定同學刷卡確認；缺席的同學今日不會再被抽中',
      'cc.attendance': '今日出席',
      'cc.attendanceNote': '點一下可標記缺席',
      'toast.ccDone': '交收完成 · 換水已結束',
      'toast.absent': '已標記缺席',
      'toast.present': '已恢復出席',
      'card.title': '請刷卡',
      'card.body': '把指定同學的學生證放在讀卡器上',
      'card.titleAsk': '請 {name} 刷卡',
      'card.bodyConfirm': '確認：{title}',
      'toast.wrongCard': '需要 {name} 的卡',
      'toast.itemConfirmed': '{title} 已確認',
      'roster.title': '今日值日',
      'roster.countDuty': '{n} 人值日',
      'roster.count': '{n} 人',
      'roster.empty': '尚未匯入學生',
      'roster.here': '喺度',
      'feed.title': '最近事件',
      'feed.empty': '暫無事件',
      'sync.syncing': '同步中',
      'sync.synced': '已同步',
      'sync.delayed': '延遲 {s}s',
      'lock.locked': '未解鎖 · 請刷卡簽到後操作',
      'lock.unlocked': '已解鎖 · {who}',
      'lock.adminSuffix': ' · 管理員',
      'lock.autoLocked': '已自動鎖定',
      'lock.loggedOut': '已登出',
      'toast.locked': '已鎖定',
      'hint.default': '單點觸控 · 所有操作均可在此屏幕完成',
      'hint.debug': '長按左上標誌 5 次可進入調試模式',
      'offline.banner': '離線 · 顯示最後同步資料',
      'manual.title': '手動讀數',
      'manual.sub': '試劑測試後輸入，數值會同步到雲端',
      'manual.save': '確認並上報',
      'toast.enterValue': '請輸入數值',
      'toast.reported': '已上報',
      'debug.title': '調試模式',
      'debug.sub': '僅管理員卡可進入 · 操作會寫入雲端日誌',
      'debug.report': '上報測試訊息',
      'debug.reportSub': '寫入雲端 debug log',
      'debug.reload': '重載介面',
      'debug.reloadSub': '重新載入 kiosk 頁面',
      'debug.reboot': '重啟系統',
      'debug.rebootSub': 'reboot Raspberry Pi',
      'debug.screenOff': '熄屏',
      'debug.screenOffSub': '關閉 HDMI 輸出',
      'debug.screenOn': '亮屏',
      'debug.screenOnSub': '恢復 HDMI 輸出',
      'debug.clear': '清空本機日誌',
      'debug.clearSub': '只影響此屏幕',
      'debug.noLog': '尚無訊息',
      'debug.reported': '已上報測試訊息',
      'debug.reloaded': '重新載入介面',
      'debug.sent': '已送出 {action}',
      'debug.simulated': '已模擬 {action}（示範）',
      'toast.rebooting': '系統即將重啟',
      'toast.cmdSent': '指令已送出',
      'toast.adminCard': '需要管理員卡',
      'toast.unknownCard': '未登記的卡',
      'toast.alreadyChecked': '{who} 已簽到（已解鎖）',
      'toast.welcome': '歡迎，{name}',
      'toast.checkinFail': '簽到失敗：{msg}',
      'toast.demoSwipe': '示範刷卡 — {name}',
      'toast.noStudent': '未有可用學生模擬',
      'name.admin': '管理員',
      'toast.cloudFail': '無法連接雲端：{msg}'
    }
  };

  const LANG_KEY = 'pearl.kiosk.lang';
  let lang = localStorage.getItem(LANG_KEY) === 'zh' ? 'zh' : 'en';

  function t(key, vars) {
    const table = I18N[lang] || I18N.en;
    let s = table[key];
    if (s === undefined) s = I18N.en[key];
    if (s === undefined) return key;
    if (vars) {
      s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])));
    }
    return s;
  }

  const METRICS = [
    { key: 'no3', label: 'NO₃', unit: 'ppm' },
    { key: 'no2', label: 'NO₂', unit: 'ppm' },
    { key: 'nh4', label: 'NH₄', unit: 'ppm' },
    { key: 'po4', label: 'PO₄', unit: 'ppm' },
    { key: 'salinity', labelKey: 'metric.salinity', unit: 'SG' },
    { key: 'kh', label: 'KH', unit: 'dKH' },
    { key: 'ca', label: 'Ca', unit: 'ppm' },
    { key: 'mg', label: 'Mg', unit: 'ppm' }
  ];
  const metricLabel = (m) => (m.labelKey ? t(m.labelKey) : m.label);

  const LEVEL_MAX = 320;

  const app = {
    payload: null,
    identity: null,
    unlockUntil: 0,
    pending: null,
    awaiting: null,
    offset: 0,
    samples: [],
    lastKiosk: 0,
    manual: { metric: 'no3', value: '0' },
    debug: [],
    warnFor: null,
    tapTimes: [],
    lockKey: 'lock.locked'
  };

  /* ---------------- utils ---------------- */
  const pad = (n) => String(n).padStart(2, '0');
  const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  let toastTimer = null;
  function toast(msg, bad) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.toggle('bad', !!bad);
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  async function api(path, body, method) {
    const opts = { method: method || (body === undefined ? 'GET' : 'POST') };
    if (body !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, opts);
    let data = {};
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) {
      const err = new Error(data.error || data.message || `HTTP ${res.status}`);
      err.payload = data;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /* ---------------- audio ---------------- */
  let ac = null;
  function audio() {
    if (!ac) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) ac = new Ctx();
    }
    if (ac && ac.state === 'suspended') ac.resume();
    return ac;
  }
  function tone(freq, dur, type, gain, delay) {
    const ctx = audio();
    if (!ctx) return;
    const t0 = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain || 0.055, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }
  const beepOk = () => { tone(880, 0.09, 'sine', 0.05); tone(1320, 0.12, 'sine', 0.045, 0.09); };
  const beepDeny = () => { tone(190, 0.2, 'square', 0.05); tone(140, 0.24, 'square', 0.045, 0.16); };
  const beepTap = () => tone(620, 0.045, 'sine', 0.025);
  const alarm = () => {
    [0, 340, 680, 1020].forEach((d, i) => {
      tone(i % 2 ? 720 : 960, 0.2, 'triangle', 0.08, d / 1000);
    });
  };

  document.addEventListener('pointerdown', () => { audio(); }, { passive: true });

  /* ---------------- language ---------------- */
  function setLang(next) {
    lang = next === 'zh' ? 'zh' : 'en';
    localStorage.setItem(LANG_KEY, lang);
    applyLang();
  }

  function applyLang() {
    document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en';
    $$('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n;
      const attr = el.dataset.i18nAttr;
      if (attr) el.setAttribute(attr, t(key));
      else el.textContent = t(key);
    });
    $('langLabel').textContent = t('lang.label');

    renderChrome();
    if (app.payload) renderAll();
    if (isOpen('screenCheckin')) renderCheckinRole();
    if (isOpen('screenManual')) { renderMetricPick(); renderKeypadValue(); }
    if (isOpen('screenDebug')) renderDebugLog();
    if (!$('modalWarn').hidden) $('warnText').textContent = warnBody();
    if (!$('modalCard').hidden) renderCardPrompt();
  }

  $('langToggle').addEventListener('click', () => {
    beepTap();
    setLang(lang === 'zh' ? 'en' : 'zh');
  });

  /* ---------------- clock ---------------- */
  function tickClock() {
    const d = new Date();
    $('clock').textContent = hktClock(d);
    $('date').textContent = hktDate(d);

    if (app.identity) {
      const left = Math.max(0, app.unlockUntil - Date.now());
      if (left <= 0) lock('lock.autoLocked');
      else $('session').textContent = `${Math.floor(left / 60000)}:${pad(Math.floor(left % 60000 / 1000))}`;
    } else {
      $('session').textContent = '';
    }

    if (app.payload) {
      const age = Math.round((Date.now() - app.lastKiosk) / 1000);
      $('syncTag').textContent = age <= 20 ? t('sync.synced') : t('sync.delayed', { s: age });
      $('syncTag').className = 'tag' + (age > 20 ? ' warn' : '');
      $('offline').hidden = age <= 20;
    }
    tickWaterCountdown();
  }
  setInterval(tickClock, 500);

  /* ---------------- session ---------------- */
  function renderChrome() {
    const who = app.identity;
    if (who) {
      $('checkinBtn').classList.add('unlocked');
      $('checkinLabel').textContent = who.name;
      if (who.avatar) {
        $('whoAvatarImg').src = who.avatar;
        $('whoAvatar').hidden = false;
      }
      $('lockText').textContent = t('lock.unlocked', {
        who: who.name + (who.role === 'admin' ? t('lock.adminSuffix') : '')
      });
      $('hint').textContent = who.canDebug ? t('hint.debug') : t('hint.default');
    } else {
      $('checkinBtn').classList.remove('unlocked');
      $('checkinLabel').textContent = t('checkin.button');
      $('whoAvatar').hidden = true;
      $('whoAvatarImg').removeAttribute('src');
      $('lockText').textContent = t(app.lockKey || 'lock.locked');
      $('hint').textContent = t('hint.default');
    }
  }

  function applyIdentity(identity, minutes) {
    app.identity = identity;
    app.unlockUntil = Date.now() + minutes * 60000;
    document.body.classList.remove('locked');
    renderChrome();
    if (app.payload) renderRoster(app.payload.roster || []);
    $('session').textContent = '';
    closeScreen('screenCheckin');
    renderPumps();
    beepOk();
  }

  function lock(reasonKey) {
    app.identity = null;
    app.unlockUntil = 0;
    app.pending = null;
    app.lockKey = reasonKey || 'lock.locked';
    document.body.classList.add('locked');
    renderChrome();
    if (app.payload) renderRoster(app.payload.roster || []);
    $('session').textContent = '';
    closeScreen('screenCheckin');
    closeScreen('screenManual');
    closeScreen('screenDebug');
    renderPumps();
  }

  function touchSession() {
    if (!app.identity) return;
    const total = (app.identity.canDebug ? 30 : 10) * 60000;
    app.unlockUntil = Math.max(app.unlockUntil, Date.now()) + 0;
    app.unlockUntil = Date.now() + total;
  }
  document.addEventListener('pointerdown', touchSession, { passive: true });

  const isUnlocked = () => !!app.identity && Date.now() < app.unlockUntil;

  function requireUnlock(action) {
    if (isUnlocked()) { action(); return; }
    app.pending = action;
    openCheckin();
  }

  /* ---------------- screens ---------------- */
  function openScreen(id) { $(id).hidden = false; }
  function closeScreen(id) { $(id).hidden = true; }
  function isOpen(id) { return !$(id).hidden; }

  function renderCheckinRole() {
    $('checkinRole').textContent = app.pending ? t('checkin.rolePending') : t('checkin.roleWho');
    const hint = $('demoHint');
    if (hint) hint.hidden = !(app.payload && app.payload.demo);
  }

  /* ---------------- identity picker ---------------- */
  const OPERATORS = [
    { name: 'Wong Chi Wa', avatar: '/avatars/leo.jpg', role: 'admin', label: 'Teacher' },
    { name: 'Amy Chin Nga Man', avatar: '/avatars/amy.jpg', role: 'admin', label: 'Chairperson' },
    { name: 'Ella Cheung SN', avatar: '/avatars/ella.jpg', role: 'member', label: 'Student' }
  ];

  function renderOperators() {
    const grid = $('operatorGrid');
    if (!grid || grid.childElementCount) return;
    for (const op of OPERATORS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'op-card';
      b.innerHTML = `<img src="${op.avatar}" alt=""><span class="op-name"></span><span class="op-role"></span>`;
      b.querySelector('.op-name').textContent = op.name;
      b.querySelector('.op-role').textContent = op.label;
      b.addEventListener('click', () => doCheckin({ name: op.name, role: op.role, card: '', avatar: op.avatar }));
      grid.appendChild(b);
    }
  }

  function openCheckin() {
    renderCheckinRole();
    renderOperators();
    openScreen('screenCheckin');
  }

  $('checkinBtn').addEventListener('click', () => {
    if (isUnlocked()) { lock('lock.loggedOut'); toast(t('toast.locked')); return; }
    app.pending = null;
    openCheckin();
  });

  $$('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.close === 'screenCheckin') app.pending = null;
      closeScreen(btn.dataset.close);
    });
  });

  /* ---------------- demo card-swipe simulation ---------------- */
  /* Real hardware emits an 'auth' SSE event when a card is read. The
   * browser demo has no reader, so a multi-tap on the card visual
   * simulates a swipe: 3× = first on-duty student, 5× = admin card.
   * The on-screen hint is shown only when the server reports demo mode. */
  function pickDemoStudent() {
    const roster = (app.payload && app.payload.roster) || [];
    return roster.find((s) => s.onDuty && !s.absent)
      || roster.find((s) => !s.absent)
      || roster[0]
      || null;
  }

  function attachMultiTap(el, onCount) {
    if (!el) return;
    const taps = [];
    el.addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('button')) return;
      beepTap();
      const now = Date.now();
      for (let i = taps.length - 1; i >= 0; i--) if (now - taps[i] > 1600) taps.splice(i, 1);
      taps.push(now);
      onCount(taps.length);
    });
  }

  attachMultiTap(document.querySelector('#screenCheckin .card-reader'), (n) => {
    if (n === 3) {
      const s = pickDemoStudent();
      if (s) {
        toast(t('toast.demoSwipe', { name: s.name }));
        doCheckin({ card: String(s.uid), name: s.name, role: 'member' });
      } else {
        toast(t('toast.noStudent'), true);
      }
    } else if (n === 5) {
      toast(t('toast.demoSwipe', { name: t('name.admin') }));
      doCheckin({ card: 'admin-demo', name: t('name.admin'), role: 'admin' });
    }
  });

  attachMultiTap($('modalCard'), (n) => {
    if (n !== 3) return;
    const item = app.awaiting && app.awaiting.item;
    if (!item) return;
    const by = item.name || (pickDemoStudent() || {}).name || t('name.admin');
    onAuth({ event: 'unlock', card: String(item.uid || 'demo'), name: by, role: 'member' });
  });

  /* ---------------- data ---------------- */
  async function bootstrap() {
    try {
      const payload = await api('/api/pi/bootstrap');
      applyPayload(payload);
    } catch (err) {
      toast(t('toast.cloudFail', { msg: err.message }), true);
    }
  }

  function applyPayload(payload) {
    app.payload = payload;
    app.lastKiosk = Date.now();
    if (payload.serverTime) app.offset = payload.serverTime - Date.now();
    renderAll();
  }

  function renderAll() {
    const p = app.payload;
    if (!p) return;
    const s = p.state || {};
    const dev = s.device || {};
    const fresh = (Date.now() + app.offset - (s.ts || 0)) < 25000 && dev.online !== false;

    renderTank(dev, fresh, s);
    renderKpis(dev, fresh, s);
    renderPumps();
    renderManual(p.manual || []);
    renderWater(p.waterChange || { status: 'idle' });
    renderCrosscheck(p.crosscheck || null);
    renderRoster(p.roster || []);
    renderFeed(s.events || []);
    renderRail(p, dev, fresh);
    if (isOpen('screenChecklist')) renderChecklistScreen();
    if (isOpen('screenWater')) renderWaterScreen();
  }

  /* ---------------- tank ---------------- */
  function renderTank(dev, fresh, s) {
    const level = fresh ? num(dev.level) : NaN;
    const ratio = isFinite(level) ? clamp(level / LEVEL_MAX, 0, 1) : 0;
    $('water').style.height = `${(ratio * 100).toFixed(1)}%`;
    $('levelNum').textContent = isFinite(level) ? Math.round(level) : '--';
    $('levelPct').textContent = isFinite(level) ? `${Math.round(ratio * 100)}%` : '--%';
    document.querySelector('.tank').classList.toggle('live', isFinite(level));

    const mark = $('tankMark');
    mark.style.left = `${isFinite(level) ? (ratio * 100).toFixed(1) : 0}%`;
    mark.style.opacity = isFinite(level) ? '.8' : '0';

    const low = isFinite(level) && level < 200;
    const high = isFinite(level) && level > 300;
    const tag = $('tankTag');
    if (!fresh || !isFinite(level)) { tag.textContent = t('tank.waiting'); tag.className = 'tag'; }
    else if (low) { tag.textContent = t('tank.low'); tag.className = 'tag warn'; }
    else if (high) { tag.textContent = t('tank.high'); tag.className = 'tag warn'; }
    else { tag.textContent = t('tank.ok'); tag.className = 'tag ok'; }

    $('levelSensor').textContent = dev.levelValid === false ? t('tank.sensorOffline') : t('tank.sensorName');
    $('levelAge').textContent = fresh ? t('tank.justNow') : t('tank.stale');

    app.samples.push(isFinite(level) ? level : app.samples[app.samples.length - 1] || 0);
    if (app.samples.length > 40) app.samples.shift();
    const max = LEVEL_MAX;
    const pts = app.samples.map((v, i) => {
      const x = (i / Math.max(1, app.samples.length - 1)) * 160;
      const y = 42 - clamp(v / max, 0, 1) * 40;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    $('sparkLine').setAttribute('points', pts);
  }

  function scaleTicks() {
    const wrap = $('tankScale');
    wrap.innerHTML = '';
    [0, 80, 160, 240, 320].forEach((mm) => {
      const el = document.createElement('span');
      el.textContent = mm;
      el.style.bottom = `${(mm / LEVEL_MAX) * 100}%`;
      wrap.appendChild(el);
    });
  }
  scaleTicks();

  /* ---------------- kpis ---------------- */
  function tag(el, text, cls) {
    el.textContent = text;
    el.className = 'kpi-tag' + (cls ? ' ' + cls : '');
  }

  function note(id, cls, stateText, rangeKey) {
    const el = $(id);
    el.className = 'kpi-note' + (cls ? ' ' + cls : '');
    el.querySelector('span').textContent = `${stateText} · ${t(rangeKey)}`;
  }

  function renderKpis(dev, fresh, s) {
    const t0 = fresh ? num(dev.temp) : NaN;
    $('kTemp').textContent = isFinite(t0) ? t0.toFixed(1) : '--';
    if (!isFinite(t0)) {
      tag($('tTemp'), t('state.waiting'), 'idle');
      note('nTemp', 'idle', t('state.waiting'), 'kpi.rangeTemp');
    } else if (t0 < 24) {
      tag($('tTemp'), t('state.low'), 'warn');
      note('nTemp', 'warn', t('state.low'), 'kpi.rangeTemp');
    } else if (t0 > 28) {
      tag($('tTemp'), t('state.high'), 'warn');
      note('nTemp', 'warn', t('state.high'), 'kpi.rangeTemp');
    } else {
      tag($('tTemp'), t('state.normal'), '');
      note('nTemp', 'ok', t('state.normal'), 'kpi.rangeTemp');
    }

    const ph = fresh ? num(dev.ph) : NaN;
    $('kPh').textContent = isFinite(ph) ? ph.toFixed(2) : '--';
    if (!isFinite(ph)) {
      tag($('tPh'), t('state.waiting'), 'idle');
      note('nPh', 'idle', t('state.waiting'), 'kpi.rangePh');
    } else if (ph < 6.5) {
      tag($('tPh'), t('state.acidic'), 'warn');
      note('nPh', 'warn', t('state.acidic'), 'kpi.rangePh');
    } else if (ph > 8.4) {
      tag($('tPh'), t('state.alkaline'), 'warn');
      note('nPh', 'warn', t('state.alkaline'), 'kpi.rangePh');
    } else {
      tag($('tPh'), t('state.normal'), '');
      note('nPh', 'ok', t('state.normal'), 'kpi.rangePh');
    }

    const tds = fresh ? num(dev.tds) : NaN;
    $('kTds').textContent = isFinite(tds) ? Math.round(tds) : '--';
    if (!isFinite(tds)) {
      tag($('tTds'), t('state.waiting'), 'idle');
      note('nTds', 'idle', t('state.waiting'), 'kpi.rangeTds');
    } else if (tds > 400) {
      tag($('tTds'), t('state.high'), 'warn');
      note('nTds', 'warn', t('state.high'), 'kpi.rangeTds');
    } else {
      tag($('tTds'), t('state.normal'), '');
      note('nTds', 'ok', t('state.normal'), 'kpi.rangeTds');
    }

    const sal = latestManual('salinity');
    $('kSal').textContent = sal ? sal.value : '--';
    tag($('tSal'), sal ? fmtAge(sal.at) : t('kpi.manualTest'), sal ? '' : 'idle');
    note('nSal', sal ? 'ok' : 'idle', sal ? t('state.normal') : t('kpi.manualTest'), 'kpi.targetSal');
  }

  function latestManual(metric) {
    const list = ((app.payload && app.payload.manual) || []).filter((r) => r.metric === metric);
    return list[0] || null;
  }

  function fmtAge(at) {
    if (!at) return '—';
    const sec = Math.round((Date.now() + app.offset - at) / 1000);
    if (sec < 60) return t('age.s', { n: Math.max(0, sec) });
    if (sec < 3600) return t('age.m', { n: Math.round(sec / 60) });
    if (sec < 86400) return t('age.h', { n: Math.round(sec / 3600) });
    return t('age.d', { n: Math.round(sec / 86400) });
  }

  function renderManual(list) {
    const map = { no3: ['mNo3', 'aNo3'], po4: ['mPo4', 'aPo4'], salinity: ['mSal', 'aSal'], kh: ['mKh', 'aKh'] };
    Object.entries(map).forEach(([metric, [valId, ageId]]) => {
      const row = list.find((r) => r.metric === metric);
      $(valId).textContent = row ? row.value : '--';
      $(ageId).textContent = row ? fmtAge(row.at) : '—';
    });
  }

  /* ---------------- pumps ---------------- */
  function renderPumps() {
    const pumps = (app.payload && app.payload.state && app.payload.state.pumps) || {};
    const dev = (app.payload && app.payload.state && app.payload.state.device) || {};
    const offline = dev.online === false;
    const wc = (app.payload && app.payload.waterChange) || {};
    const locked = !isUnlocked();

    [['12v', 'topup', 'p12s', 'p12sw', 'pump12'], ['24v', 'filter', 'p24s', 'p24sw', 'pump24']]
      .forEach(([, key, stateId, swId, rowId]) => {
        const on = !!pumps[key];
        $(stateId).textContent = offline
          ? t('pump.offline').toUpperCase()
          : (pumps[key] === undefined ? '--' : (on ? 'RUNNING' : 'STOPPED'));
        $(swId).parentElement.classList.toggle('on', on && !offline);
        $(rowId).classList.toggle('locked', locked || offline);
      });

    const tagEl = $('pumpTag');
    if (offline) { tagEl.textContent = t('pump.offline'); tagEl.className = 'tag bad'; }
    else if (wc.status === 'active') { tagEl.textContent = t('pump.runningWc'); tagEl.className = 'tag warn'; }
    else if (locked) { tagEl.textContent = t('pump.locked'); tagEl.className = 'tag'; }
    else { tagEl.textContent = t('pump.ready'); tagEl.className = 'tag ok'; }
  }

  ['pump12', 'pump24'].forEach((id) => {
    $(id).addEventListener('click', () => {
      beepTap();
      const dev = (app.payload && app.payload.state && app.payload.state.device) || {};
      if (dev.online === false) { toast(t('pump.offline'), true); return; }
      const ch = $(id).dataset.ch;
      const pumps = (app.payload && app.payload.state && app.payload.state.pumps) || {};
      const key = ch === '12v' ? 'topup' : 'filter';
      const next = !pumps[key];
      requireUnlock(async () => {
        try {
          await api('/api/cmd', { cmd: 'pump', ch, on: next });
          const pumpName = ch === '12v' ? t('pump.topup') : t('pump.circ');
          toast(t(next ? 'toast.pumpStarted' : 'toast.pumpStopped', { pump: pumpName }));
          bootstrap();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  });

  /* ---------------- water change ---------------- */
  function wcRemaining() {
    const wc = (app.payload && app.payload.waterChange) || null;
    if (!wc || wc.status !== 'active' || !wc.endsAt) return 0;
    return Math.max(0, Math.round((wc.endsAt - (Date.now() + app.offset)) / 1000));
  }

  function fmtClock(sec) {
    const s = Math.max(0, Math.round(sec));
    return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  }

  function renderWater(wc) {
    const strip = $('wcStrip');
    const title = $('wcTitle');
    const sub = $('wcSub');
    const cta = $('wcCta');

    strip.classList.remove('running', 'checklist');
    if (wc.status === 'active') {
      strip.classList.add('running');
      title.textContent = t('wc.running');
      sub.textContent = t('wc.subRunning', { time: fmtClock(wcRemaining()) });
      cta.textContent = t('wc.ctaView');
    } else if (wc.status === 'checklist') {
      strip.classList.add('checklist');
      title.textContent = t('wc.pending');
      sub.textContent = t('wc.subPending');
      cta.textContent = t('wc.ctaCc');
    } else if (wc.status === 'done') {
      title.textContent = t('wc.doneTitle');
      sub.textContent = t('wc.subDone');
      cta.textContent = t('wc.ctaStart');
    } else {
      title.textContent = t('wc.title');
      sub.textContent = t('wc.subIdle', {
        m: wc.minutes || 30, ext: wc.extendMinutes || 10, max: wc.maxExtends || 3
      });
      cta.textContent = t('wc.ctaStart');
    }
  }

  $('wcStrip').addEventListener('click', () => {
    beepTap();
    requireUnlock(() => openWaterScreen());
  });

  function openWaterScreen() {
    renderWaterScreen();
    openScreen('screenWater');
  }

  function renderWaterScreen() {
    const wc = (app.payload && app.payload.waterChange) || { status: 'idle' };
    const running = wc.status === 'active';
    $('wcClock').hidden = !running;
    $('wcFacts').hidden = !running;
    $('wcModalTitle').textContent = running ? t('wc.running') : t('wc.modalStart');
    $('wcModalText').textContent = running
      ? t('wc.modalRunning')
      : t('wc.modalConfirm', { m: wc.minutes || 30, ext: wc.extendMinutes || 10, max: wc.maxExtends || 3 });
    $('wcStartAt').textContent = wc.startedAt
      ? new Date(wc.startedAt).toLocaleTimeString(lang === 'zh' ? 'zh-HK' : 'en-GB', { hour: '2-digit', minute: '2-digit' })
      : '—';
    $('wcByWho').textContent = (app.identity && app.identity.name) || wc.by || '—';
    $('wcExt').textContent = `${wc.extends || 0} / ${wc.maxExtends || 3}`;

    const actions = $('wcActions');
    if (running) {
      actions.innerHTML = `
        <button class="ghost-btn" id="wcCancel" type="button">${t('wc.endEarly')}</button>
        <button class="primary-btn" id="wcMain" type="button">${t('wc.extendBy', { n: wc.extendMinutes || 10 })}</button>`;
      $('wcCancel').addEventListener('click', () => finishWaterChange());
      $('wcMain').addEventListener('click', () => extendWaterChange());
    } else if (wc.status === 'checklist') {
      actions.innerHTML = `<button class="primary-btn wide" id="wcMain" type="button">${t('wc.gotoCc')}</button>`;
      $('wcMain').addEventListener('click', () => { closeScreen('screenWater'); openChecklist(); });
    } else {
      actions.innerHTML = `
        <button class="ghost-btn" id="wcCancel" type="button">${t('action.cancel')}</button>
        <button class="primary-btn" id="wcMain" type="button">${t('wc.start')}</button>`;
      $('wcCancel').addEventListener('click', () => closeScreen('screenWater'));
      $('wcMain').addEventListener('click', () => startWaterChange());
    }
    tickWaterCountdown();
  }

  async function startWaterChange() {
    try {
      await api('/api/pi/waterchange', { action: 'start', by: (app.identity && app.identity.name) || 'kiosk' });
      beepOk();
      toast(t('toast.wcStarted'));
      await bootstrap();
      renderWaterScreen();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function extendWaterChange() {
    try {
      await api('/api/pi/waterchange', { action: 'extend', by: (app.identity && app.identity.name) || 'kiosk' });
      beepOk();
      toast(t('toast.wcExtended'));
      app.warnFor = null;
      $('modalWarn').hidden = true;
      await bootstrap();
      renderWaterScreen();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function finishWaterChange() {
    try {
      await api('/api/pi/waterchange', { action: 'finish', by: (app.identity && app.identity.name) || 'kiosk' });
      beepOk();
      await bootstrap();
      closeScreen('screenWater');
      openChecklist();
    } catch (err) {
      toast(err.message, true);
    }
  }

  function ticketRing(sec) {
    const wc = (app.payload && app.payload.waterChange) || {};
    const total = Math.max(1, (wc.endsAt - wc.startedAt) / 1000);
    const frac = clamp(sec / total, 0, 1);
    $('wcRingFg').style.strokeDashoffset = String(653.45 * (1 - frac));
  }

  function tickWaterCountdown() {
    const wc = (app.payload && app.payload.waterChange) || null;
    const running = wc && wc.status === 'active';
    if (!running) return;

    const left = wcRemaining();
    $('wcCount').textContent = fmtClock(left);
    ticketRing(left);

    const warn = wc.warningSeconds || 120;
    if (left > 0 && left <= warn && app.warnFor !== wc.id) {
      app.warnFor = wc.id;
      openWarn();
    }
    if (isOpen('screenWater')) {
      $('wcCount').textContent = fmtClock(left);
    }
    if (wc.status === 'checklist') return;
    renderWater(wc);
  }

  function warnBody() {
    return t('warn.body', { m: Math.max(1, Math.round(wcRemaining() / 60)) });
  }

  function openWarn() {
    $('warnText').textContent = warnBody();
    $('modalWarn').hidden = false;
    alarm();
  }

  $('warnYes').addEventListener('click', () => extendWaterChange());
  $('warnNo').addEventListener('click', () => {
    $('modalWarn').hidden = true;
    toast(t('toast.warnSkipped'));
  });

  /* ---------------- cross-check ---------------- */
  function ccStats(cc) {
    const items = (cc && cc.items) || [];
    return {
      total: items.length,
      done: items.filter((i) => i.status !== 'pending').length,
      pass: items.filter((i) => i.status === 'pass').length,
      fail: items.filter((i) => i.status === 'fail').length
    };
  }

  function renderCrosscheck(cc) {
    const body = $('ccBody');
    const tagEl = $('ccTag');
    const openBtn = $('ccOpen');
    if (!cc) {
      tagEl.textContent = t('cc.notStarted');
      tagEl.className = 'tag';
      body.innerHTML = `<div class="cc-empty"><p>${esc(t('cc.empty'))}</p><p>${esc(t('cc.empty2'))}</p></div>`;
      openBtn.hidden = true;
      return;
    }
    const st = ccStats(cc);
    const complete = !!cc.completedAt || st.done === st.total;
    tagEl.textContent = complete ? t('cc.complete') : `${st.done}/${st.total}`;
    tagEl.className = 'tag' + (complete ? ' ok' : ' warn');
    const pct = st.total ? clamp(Math.round((st.done / st.total) * 100), 0, 100) : 0;
    body.innerHTML = `
      <div class="cc-prog"><b>${st.done}</b><span>/</span><b>${st.total}</b><span class="cc-prog-lbl">${esc(t('cc.done'))}</span></div>
      <div class="cc-bar"><i style="width:${pct}%"></i></div>
      <div class="cc-sub">${esc(t('cc.raisedBy'))} · <b>${cc.by ? esc(cc.by) : '—'}</b>${st.fail ? ` · ${esc(t('cc.failed'))} <b>${st.fail}</b>` : ''}</div>`;
    openBtn.hidden = false;
  }

  $('ccOpen').addEventListener('click', () => openChecklist());

  function openChecklist() {
    renderChecklistScreen();
    openScreen('screenChecklist');
  }

  function renderChecklistScreen() {
    const cc = (app.payload && app.payload.crosscheck) || null;
    const items = (cc && cc.items) || [];
    const st = ccStats(cc);
    $('ccDone').textContent = st.done;
    $('ccTotal').textContent = st.total;

    $('ccItems').innerHTML = items.length ? items.map((it, i) => {
      const cls = it.status === 'pass' ? 'done' : it.status === 'fail' ? 'fail' : '';
      const label = it.status === 'pass' ? t('cc.statusPass')
        : it.status === 'fail' ? t('cc.statusFail')
        : it.status === 'absent' ? t('cc.statusAbsent')
        : t('cc.statusPending');
      return `<button class="cc-item ${cls}" data-item="${esc(it.id)}" type="button">
        <span class="cc-num">${pad(i + 1)}</span>
        <span class="cc-main"><b>${esc(it.title)}</b><small>${esc(it.hint || '')}</small></span>
        <span class="cc-who"><b>${esc(it.name || t('cc.unassigned'))}</b><span>${esc(it.className || '')}</span></span>
        <span class="cc-status">${label}</span>
      </button>`;
    }).join('') : `<div class="cc-empty">${esc(t('cc.none'))}</div>`;

    const roster = (app.payload && app.payload.roster) || [];
    $('ccRoster').innerHTML = roster.map((s) => `
      <button class="cc-person ${s.absent ? 'absent' : ''}" data-uid="${s.uid}" type="button">
        ${esc(s.name)}<small>${esc(s.className || '')} ${esc(s.classNo || '')}</small>
      </button>`).join('');

    if (cc && cc.completedAt && !app.ccClosed) {
      app.ccClosed = true;
      toast(t('toast.ccDone'));
      setTimeout(() => { closeScreen('screenChecklist'); app.ccClosed = false; }, 5000);
    }
  }

  $('ccItems').addEventListener('click', (e) => {
    const btn = e.target.closest('.cc-item');
    if (!btn) return;
    const cc = app.payload && app.payload.crosscheck;
    if (!cc) return;
    const item = cc.items.find((i) => String(i.id) === btn.dataset.item);
    if (!item || item.status !== 'pending') return;
    beepTap();
    requireUnlock(() => askCardForItem(item));
  });

  $('ccRoster').addEventListener('click', (e) => {
    const btn = e.target.closest('.cc-person');
    if (!btn) return;
    const uid = Number(btn.dataset.uid);
    const absent = btn.classList.contains('absent');
    requireUnlock(async () => {
      try {
        await api('/api/pi/absence', { uid, absent: !absent });
        toast(t(!absent ? 'toast.absent' : 'toast.present'));
        await bootstrap();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });

  function renderCardPrompt() {
    const awaiting = app.awaiting;
    if (!awaiting || awaiting.mode !== 'crosscheck') return;
    $('cardTitle').textContent = t('card.titleAsk', { name: awaiting.item.name || t('cc.unassigned') });
    $('cardText').textContent = t('card.bodyConfirm', { title: awaiting.item.title });
  }

  function askCardForItem(item) {
    app.awaiting = { mode: 'crosscheck', item };
    renderCardPrompt();
    $('modalCard').hidden = false;
  }

  $('cardCancel').addEventListener('click', () => {
    app.awaiting = null;
    $('modalCard').hidden = true;
  });

  async function resolveCard(ev) {
    const awaiting = app.awaiting;
    if (!awaiting) return false;
    app.awaiting = null;
    $('modalCard').hidden = true;

    const by = ev.name || ev.card;
    if (awaiting.mode === 'crosscheck') {
      const expect = awaiting.item.name;
      if (expect && String(by).toLowerCase() !== String(expect).toLowerCase()) {
        beepDeny();
        toast(t('toast.wrongCard', { name: expect }), true);
        askCardForItem(awaiting.item);
        return true;
      }
      try {
        await api('/api/pi/crosscheck/item', {
          itemId: awaiting.item.id, by, result: 'pass'
        });
        beepOk();
        toast(t('toast.itemConfirmed', { title: awaiting.item.title }));
        await bootstrap();
      } catch (err) {
        beepDeny();
        toast(err.message, true);
      }
      return true;
    }
    return false;
  }

  /* ---------------- card reader events ---------------- */
  function onAuth(ev) {
    if (!ev || !ev.event) return;
    if (ev.event === 'denied') {
      beepDeny();
      toast(t('toast.unknownCard'), true);
      return;
    }
    if (ev.event !== 'unlock') return;

    if (app.awaiting) { resolveCard(ev); return; }

    if (isUnlocked()) {
      beepTap();
      toast(t('toast.alreadyChecked', { who: ev.name || ev.card }));
      return;
    }
    doCheckin(ev);
  }

  async function doCheckin(ev) {
    try {
      const res = await api('/api/pi/checkin', {
        card: ev.card, name: ev.name, role: ev.role
      });
      if (ev.avatar) res.identity.avatar = ev.avatar;
      applyIdentity(res.identity, res.sessionMinutes);
      toast(t('toast.welcome', { name: res.identity.name }));
      const pending = app.pending;
      app.pending = null;
      if (pending) setTimeout(pending, 260);
    } catch (err) {
      beepDeny();
      toast(t('toast.checkinFail', { msg: err.message }), true);
    }
  }

  /* ---------------- feed & rail ---------------- */
  function renderFeed(events) {
    const el = $('feed');
    if (!events.length) { el.innerHTML = `<div class="feed-empty">${esc(t('feed.empty'))}</div>`; return; }
    el.innerHTML = events.slice(0, 6).map((e) => {
      const d = new Date(e.at);
      const time = hktClock(d);
      const deny = /denied|fail|error/i.test(e.type + ' ' + e.message);
      return `<div class="feed-row ${deny ? 'deny' : ''}">
        <time>${time}</time><b>${esc(e.message)}</b><em>${esc(e.type)}</em></div>`;
    }).join('');
  }

  function renderRail(p, dev, fresh) {
    const online = fresh;
    const cloudEl = $('railCloud');
    cloudEl.className = 'rail-item ' + (online ? 'ok' : 'bad');
    cloudEl.querySelector('b').textContent = online ? t('rail.online') : t('rail.offline');

    const boxEl = $('railBox');
    boxEl.className = 'rail-item ' + (dev.online && fresh ? 'ok' : 'bad');
    boxEl.querySelector('b').textContent = dev.online && fresh ? t('rail.online') : t('rail.offline');

    const wc = p.waterChange || {};
    const wcEl = $('railWc');
    wcEl.className = 'rail-item ' + (wc.status === 'active' ? 'warn' : wc.status === 'checklist' ? 'warn' : 'ok');
    wcEl.querySelector('b').textContent = wc.status === 'active' ? t('rail.wcRunning')
      : wc.status === 'checklist' ? t('rail.wcPending') : t('rail.wcIdle');
  }

  function renderRoster(roster) {
    const el = $('roster');
    const duty = roster.filter((s) => s.onDuty);
    const list = duty.length ? duty : roster;
    $('rosterTag').textContent = duty.length
      ? t('roster.countDuty', { n: duty.length })
      : t('roster.count', { n: roster.length });
    const me = app.identity;
    const isMe = (s) => !!me && (
      (me.uid != null && String(me.uid) === String(s.uid))
      || String(me.name).toLowerCase() === String(s.name).toLowerCase()
    );
    el.innerHTML = list.slice(0, 9).map((s) => {
      const initials = s.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
      const here = isMe(s);
      return `<div class="person ${s.absent ? 'absent ' : ''}${here ? 'me' : ''}">
        <span class="ini">${esc(initials)}</span>
        <span style="min-width:0;flex:1">
          <span class="nm">${esc(s.name)}</span>
          <span class="meta">${esc(s.className || '')} ${esc(s.classNo || '')}</span>
        </span>
        ${here ? `<span class="here-tag">${esc(t('roster.here'))}</span>` : ''}
      </div>`;
    }).join('') || `<div class="feed-empty">${esc(t('roster.empty'))}</div>`;
  }

  /* ---------------- manual entry ---------------- */
  $$('.manual-tile').forEach((tile) => {
    tile.addEventListener('click', () => {
      beepTap();
      const metric = tile.dataset.manual;
      requireUnlock(() => openManual(metric));
    });
  });

  function openManual(metric) {
    app.manual.metric = metric;
    app.manual.value = '0';
    renderMetricPick();
    renderKeypadValue();
    openScreen('screenManual');
  }

  function renderMetricPick() {
    $('metricPick').innerHTML = METRICS.map((m) => (
      `<button data-metric="${m.key}" class="${app.manual.metric === m.key ? 'active' : ''}">${metricLabel(m)}</button>`
    )).join('');
  }

  $('metricPick').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-metric]');
    if (!btn) return;
    beepTap();
    app.manual.metric = btn.dataset.metric;
    app.manual.value = '0';
    renderMetricPick();
    renderKeypadValue();
  });

  function currentMetric() {
    return METRICS.find((m) => m.key === app.manual.metric) || METRICS[0];
  }

  function renderKeypadValue() {
    const m = currentMetric();
    $('vbLabel').textContent = metricLabel(m);
    $('vbUnit').textContent = m.unit;
    $('vbValue').textContent = app.manual.value;
  }

  $('keypad').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-key]');
    if (!btn) return;
    beepTap();
    const key = btn.dataset.key;
    let v = app.manual.value;
    if (key === 'del') v = v.length > 1 ? v.slice(0, -1) : '0';
    else if (key === '.') { if (!v.includes('.')) v += '.'; }
    else if (v === '0') v = key;
    else if (v.replace('.', '').length < 6) v += key;
    app.manual.value = v;
    renderKeypadValue();
  });

  $('manualSave').addEventListener('click', async () => {
    const value = Number(app.manual.value);
    if (!Number.isFinite(value)) return toast(t('toast.enterValue'), true);
    try {
      await api('/api/pi/manual', {
        metric: app.manual.metric,
        value,
        by: (app.identity && app.identity.name) || 'kiosk'
      });
      beepOk();
      toast(t('toast.reported'));
      closeScreen('screenManual');
      await bootstrap();
    } catch (err) {
      toast(err.message, true);
    }
  });

  /* ---------------- debug ---------------- */
  $('brand').addEventListener('click', () => {
    const now = Date.now();
    app.tapTimes = app.tapTimes.filter((x) => now - x < 3000);
    app.tapTimes.push(now);
    if (app.tapTimes.length >= 5) {
      app.tapTimes = [];
      if (app.identity && app.identity.canDebug) {
        openScreen('screenDebug');
        renderDebugLog();
      } else {
        toast(t('toast.adminCard'), true);
      }
    }
  });

  function debugLine(level, msg) {
    const d = new Date();
    app.debug.unshift({ level, msg, t: hktClock(d, true) });
    app.debug = app.debug.slice(0, 14);
    renderDebugLog();
  }

  function renderDebugLog() {
    $('debugLog').innerHTML = app.debug.length
      ? app.debug.map((l) => `<div class="lv-${l.level}">${l.t}  ${esc(l.msg)}</div>`).join('')
      : `<div>${esc(t('debug.noLog'))}</div>`;
  }

  $$('.debug-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.dataset.debug;
      beepTap();
      if (action === 'report') {
        const msg = `kiosk debug: state=${app.payload ? 'ok' : 'none'} age=${Math.round((Date.now() - app.lastKiosk) / 1000)}s`;
        try {
          await api('/api/pi/debug', { level: 'info', msg, by: (app.identity && app.identity.name) || 'kiosk' });
          debugLine('info', t('debug.reported'));
          toast(t('toast.reported'));
        } catch (err) { debugLine('error', err.message); }
      } else if (action === 'reload') {
        debugLine('info', t('debug.reloaded'));
        setTimeout(() => location.reload(), 300);
      } else if (action === 'clear') {
        app.debug = [];
        renderDebugLog();
      } else {
        try {
          const data = await api('/api/system', { action });
          if (data && data.simulated) {
            debugLine('warn', t('debug.simulated', { action }));
          } else {
            debugLine('warn', t('debug.sent', { action }));
          }
          toast(t(action === 'reboot' ? 'toast.rebooting' : 'toast.cmdSent'));
        } catch (err) {
          debugLine('error', `${action}: ${err.message}`);
          toast(err.message, true);
        }
      }
    });
  });

  /* ---------------- SSE ---------------- */
  function connect() {
    const es = new EventSource('/events');

    es.addEventListener('kiosk', (e) => {
      try { applyPayload(JSON.parse(e.data)); } catch { /* ignore */ }
    });

    es.addEventListener('auth', (e) => {
      try { onAuth(JSON.parse(e.data)); } catch { /* ignore */ }
    });

    es.addEventListener('wc_warning', () => {
      const wc = app.payload && app.payload.waterChange;
      if (wc && wc.status === 'active') openWarn();
    });

    es.addEventListener('debug', (e) => {
      try {
        const d = JSON.parse(e.data);
        debugLine(d.level || 'info', d.msg || '');
      } catch { /* ignore */ }
    });

    es.addEventListener('link', (e) => {
      try {
        const l = JSON.parse(e.data);
        if (!l.cloud) $('railCloud').querySelector('b').textContent = t('rail.offline');
      } catch { /* ignore */ }
    });

    es.onerror = () => {
      $('offline').hidden = false;
    };
  }

  /* ---------------- boot ---------------- */
  function fitCanvas() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const scale = Math.min(w / 1920, h / 1080);
    const x = (w - 1920 * scale) / 2;
    const y = (h - 1080 * scale) / 2;
    $('fit').style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }
  window.addEventListener('resize', fitCanvas);
  fitCanvas();

  applyLang();
  bootstrap();
  connect();
  setInterval(() => {
    if (Date.now() - app.lastKiosk > 12000) bootstrap();
  }, 30000);

  $('modalWarn').addEventListener('pointerdown', (e) => {
    if (e.target === $('modalWarn')) $('modalWarn').hidden = true;
  });
})();
