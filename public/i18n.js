'use strict';

/* =====================================================================
 * Pearl Cultivation Society — client-side i18n (繁體中文)
 *
 * Design:
 *   - English is the source-of-truth (default + fallback). Missing keys
 *     never blank the UI — they fall back to the original English text.
 *   - Static chrome in index.html uses data-i18n="English source" so the
 *     text can be restored and re-translated when the locale flips.
 *   - Everything rendered into #view / #modal is translated by walking
 *     the DOM (text nodes + placeholder/title/aria-label). A
 *     MutationObserver re-translates anything inserted later, so render
 *     functions stay untouched.
 *   - Server-returned dynamic strings (alerts, insights, events, …) are
 *     matched by an exact phrase map first, then by regex patterns for
 *     templated messages.
 * =================================================================== */

(function () {
  const STORAGE_KEY = 'pearl.locale';

  /* ------------------------------------------------------------------ */
  /* Exact phrase map (English → 繁體中文)                                */
  /* ------------------------------------------------------------------ */
  const zh = {
    /* ---- branding / chrome ---- */
    'Pearl Cultivation Society — Control Console': 'Pearl Cultivation Society — 控制台',
    'Smart Pearl Cultivation System': '智能珍珠養殖系統',
    'Pearl Cultivation Society · Web Console': 'Pearl Cultivation Society · 網上控制台',
    'Overview': '總覽',
    'Water quality': '水質',
    'Duty': '值日',
    'Students': '學生',
    'Attendance': '出席紀錄',
    'Roll call': '點名',
    'Cloud drive': '雲端硬碟',
    'Open drive': '開啟雲端硬碟',
    'Firmware': '韌體',
    'Offline': '離線',
    'Change avatar': '更換頭像',
    'Change password': '更改密碼',
    'Operations console': '管理頁面',
    'Reset a password': '重設密碼',
    'Sign out': '登出',
    'Credit': '關於',
    'Policy': '政策',
    'Privacy': '私隱',
    'Email': '電郵',
    'Password': '密碼',
    'Sign in': '登入',
    'Student · view only': '學生 · 只可檢視',
    'Close': '關閉',

    /* ---- roles / connection ---- */
    'Teacher': '老師',
    'Admin / Teacher': '管理員 / 老師',
    'Chairperson': '主席',
    'Student': '學生',
    'Live': '連線中',
    'Reconnecting': '重新連線中',

    /* ---- overview ---- */
    'Tank overview': '魚缸總覽',
    'Live readings, the water-level gauge and the year ahead.': '即時讀數、水位計及全年活動一覽。',
    'Test stage': '測試階段',
    'Normal': '正常',
    'Low water': '低水位',
    'Poor quality': '水質欠佳',
    'Overflow': '滿瀉',
    'Sensor lost': '感測器失聯',
    'Run a fault to test the alert flow.': '觸發故障以測試警報流程。',
    'Temperature': '溫度',
    'pH': 'pH',
    'TDS': 'TDS',
    'Water level': '水位',
    'Mode': '模式',
    'Optimal 20–28 °C': '最佳 20–28 °C',
    'Optimal 6.8–7.4': '最佳 6.8–7.4',
    'Lower is better': '越低越好',
    'A02YYUW · waiting': 'A02YYUW · 等待中',
    'A02YYUW · online': 'A02YYUW · 線上',
    'A02YYUW · sensor lost': 'A02YYUW · 感測器失聯',
    'Year at a glance': '全年一覽',
    'Edit': '編輯',
    'Pumps': '水泵',
    'Event log': '事件日誌',
    'Filtration': '過濾',
    'Top-up': '補水',
    'Standby': '待機',
    'Running': '運行中',
    'Circulation loop · 24 V DC': '循環迴路 · 24 V DC',
    'Auto refill · level interlock': '自動補水 · 液位連鎖',
    'Pump control is restricted to teachers and chairpersons.': '水泵控制只限老師及主席使用。',
    'Ultrasonic level valid': '超聲波液位正常',
    'Ultrasonic sensor lost': '超聲波感測器失聯',
    'Online': '線上',
    'Lost': '失聯',
    'Valid echo': '回波正常',
    'No echo': '無回波',
    'State': '狀態',
    'WiFi': 'WiFi',
    'IP': 'IP',
    'Uptime': '運行時間',
    'Free heap': '可用堆疊',
    'Firmware': '韌體',
    'Connected': '已連線',
    'Critical': '嚴重',
    'Warning': '警告',
    'Open water quality →': '開啟水質頁 →',
    'Pump command applied': '已套用水泵指令',
    'Normal conditions restored': '已恢復正常狀態',
    'Session expired': '登入時效已過',
    'STANDBY': '待機',
    'FAULT': '故障',

    /* ---- water quality ---- */
    'Seven days of readings, active warnings and a read on likely causes and next steps.': '過去七日的讀數、活動警報，以及可能成因與建議下一步。',
    'Refresh analysis': '重新整理分析',
    'Reading the week…': '正在讀取本週數據…',
    'Loading stored readings from the tank.': '正在載入魚缸已儲存的讀數。',
    'Level': '水位',
    'Readings cover the last seven days · axes are labelled with units.': '讀數涵蓋過去七日 · 軸線已標示單位。',
    'Warnings this week': '本週警報',
    'No warnings in the last seven days': '過去七日沒有警報',
    'Pearl Insight': '珍珠洞察',
    'Waiting for the weekly readings.': '等待每週讀數。',
    'No anomalies detected — the routine is working.': '沒有發現異常 — 日常運作正常。',
    'Key concerns': '主要關注',
    'Confidence': '信心度',
    'Reference ranges': '參考範圍',
    'From the test-kit log': '摘自測試劑日誌',
    'Temperature, pH and TDS come from the inline probe; NO₃, PO₄, GH and KH come from the manual test kit.': '溫度、pH 及 TDS 來自內嵌探針；NO₃、PO₄、GH 及 KH 來自手動測試劑。',
    'Test-kit log': '測試劑日誌',
    'Cells tinted red fall outside the reference band; green are in range. Transcribed from the tank record sheet.': '紅色儲存格超出參考範圍；綠色在範圍內。謄寫自魚缸記錄表。',
    'Water quality is stable': '水質穩定',
    'Attention needed this week': '本週需要留意',
    'Urgent water quality issue': '水質問題緊急',
    'Weekly analysis': '每週分析',
    'Likely causes': '可能成因',
    'Suggested actions': '建議行動',
    'Parameter': '參數',
    'Source': '來源',
    'Reference band': '參考區間',
    'Test kit': '測試劑',
    'Probe / pen': '探針 / 筆錶',
    'Date': '日期',
    'critical': '嚴重',
    'warning': '警告',

    /* ---- insight labels / causes / actions ---- */
    'Nitrate (NO3)': '硝酸鹽（NO3）',
    'Phosphate (PO4)': '磷酸鹽（PO4）',
    'GH (general hardness)': 'GH（總硬度）',
    'KH (carbonate hardness)': 'KH（碳酸硬度）',
    'Level sensor': '液位感測器',
    'Ammonia': '氨氮',
    'Nitrite': '亞硝酸鹽',
    'ORP': 'ORP',
    'NO₃': 'NO₃',
    'PO₄': 'PO₄',
    'GH': 'GH',
    'KH': 'KH',
    /* pH (from server ANALYSIS_RULES) */
    'Uneaten food and waste breaking down into acid': '殘餌及廢物分解成酸性物質',
    'Large water change without water conditioner or buffering': '大量換水但未加水質穩定劑或緩衝',
    'Probe drift from a stale calibration': '探針因校準過期而漂移',
    'Perform a 15–20% water change with conditioned water': '以穩定劑處理過的水換水 15–20%',
    'Siphon leftover food and clean the filter intake': '抽出殘餌並清潔濾水進水口',
    'Recalibrate the pH probe with 6.86 and 9.18 buffers': '用 6.86 及 9.18 緩衝液重新校準 pH 探針',
    /* TDS */
    'Evaporation concentrating dissolved solids between top-ups': '蒸發令溶解性固體在補水之間濃縮',
    'Overfeeding or excess food dissolving in the water': '過度餵食或過量飼料溶於水中',
    'Insufficient water exchange over the past week': '過去一週換水不足',
    'Top up with distilled water, not tank water': '以蒸餾水補水，不要用缸水',
    'Reduce feeding to one level scoop per session': '每次餵食減至一平匙',
    'Schedule a 20% water change within 24 hours': '24 小時內安排換水 20%',
    /* NO3 */
    'Overfeeding and infrequent water changes': '過度餵食及換水不頻密',
    'Insufficient plants or mature biofiltration': '水草不足或生化過濾未成熟',
    'Decaying plant matter releasing nitrate': '腐爛的水草釋放硝酸鹽',
    'Perform a 20–25% water change with conditioned water': '以穩定劑處理過的水換水 20–25%',
    'Reduce feeding and remove any uneaten food': '減少餵食並清除所有殘餌',
    'Add fast-growing plants or check the biofilter media': '加入生長快速的水草或檢查生化濾材',
    /* PO4 */
    'Tap water containing phosphate': '自來水含磷酸鹽',
    'Uneaten food and fish waste': '殘餌及魚隻廢物',
    'Filter media exhausted and no longer binding phosphate': '濾材已耗盡，不再吸附磷酸鹽',
    'Use conditioned or RO water for top-ups': '補水使用穩定劑處理過的水或 RO 水',
    'Cut feeding and siphon mulm from the substrate': '減少餵食並抽取底床沉積物',
    'Replace the phosphate-removing filter media': '更換除磷酸鹽濾材',
    /* GH */
    'Soft source water with few dissolved minerals': '水源偏軟，溶解性礦物質少',
    'Peat or driftwood leaching tannins and softening': '泥炭或沉木釋放單寧令水質變軟',
    'RO-only top-ups diluting the mineral content': '只用 RO 水補水稀釋了礦物質含量',
    'Remineralise with a GH+ supplement following the label': '依照標籤用 GH+ 補充劑重新礦化',
    'Add a small amount of coral or limestone chips': '加入少量珊瑚骨或石灰石碎石',
    'Test GH after each water change until it stabilises': '每次換水後測試 GH 直至穩定',
    /* KH */
    'Low buffering from soft source water': '水源偏軟令緩衝能力低',
    'Biological processes consuming carbonate': '生物過程消耗碳酸鹽',
    'Infrequent mineral top-ups letting the buffer drop': '不常補充礦物質令緩衝下降',
    'Add a KH buffer to stabilise the daily pH swing': '加入 KH 緩衝劑以穩定每日 pH 波動',
    'Increase aeration to off-gas excess CO2': '增加曝氣以驅走多餘 CO2',
    'Test KH weekly until the reading holds steady': '每週測試 KH 直至讀數穩定',
    /* temperature */
    'Afternoon sun through the 5/F frosted glass raising tank temperature': '午後陽光透過 5 樓磨砂玻璃令水溫上升',
    'Chiller or thermostat not cycling correctly': '冷水機或恆溫器循環不正常',
    'Return pump heat with reduced circulation': '回水泵熱力加上循環減少',
    'Close the blind during peak afternoon sun': '午後陽光最強時拉下百葉簾',
    'Check the chiller setpoint and probe placement': '檢查冷水機設定溫度及探針位置',
    'Increase surface agitation and confirm the filter pump is running': '增加水面擾動並確認濾水泵運行中',
    /* water level */
    'Evaporation faster than the top-up rate': '蒸發速度快過補水速度',
    'Loose tubing or a slow leak at the bulkhead': '喉管鬆脫或缸壁接頭緩慢漏水',
    'Top-up pump stopped early or the ultrasonic zero point drifted': '補水泵過早停止或超聲波零點漂移',
    'Check tubing joints and the drain valve for leaks': '檢查喉管接頭及排水閥有否漏水',
    'Test the top-up pump manually and re-check the ultrasonic zero point': '手動測試補水泵並重新核對超聲波零點',
    'Refill to the original level and watch the trend for an hour': '加水至原本水位並觀察趨勢一小時',
    /* level sensor */
    'Level sensor is offline': '液位感測器離線',
    'Ultrasonic sensor fouled by salt creep or condensation': '超聲波感測器被鹽結晶或凝結水污染',
    'Loose UART wiring on the sensor header': '感測器接頭上的 UART 線路鬆脫',
    'Wipe the sensor face and re-seat the connector': '抹淨感測器表面並重新插緊接頭',
    'Keep automatic top-up disabled until readings return': '讀數恢復前保持停用自動補水',
    'Insights summary': '洞察摘要',

    /* ---- alerts ---- */
    'Water level sensor offline — automatic top-up disabled': '水位感測器離線 — 已停用自動補水',
    'Level sensor offline': '液位感測器離線',

    /* ---- duty ---- */
    'Duty roster': '值日表',
    'Regular and temporary duty in one place. The panel reads this roster for PIC sign-off.': '恆常及臨時值日集中一處。面板會讀取此表作為值日同學簽到。',
    'Import roster': '匯入值日表',
    'Download template': '下載範本',
    'View only — sign in as Chairperson or Teacher to edit the roster.': '只可檢視 — 請以主席或老師登入以編輯值日表。',
    'Mon': '一',
    'Tue': '二',
    'Wed': '三',
    'Thu': '四',
    'Fri': '五',
    'Sat': '六',
    'Sun': '日',
    'Today': '今日',
    'No one assigned on this day': '此日沒有編配',
    'Add assignment': '新增編配',
    'Regular rotation or a one-off cover.': '恆常輪值或一次性替補。',
    'Type': '類型',
    'Student': '學生',
    'Note (optional)': '備註（選擇性）',
    'Regular duty': '恆常值日',
    'Temporary cover': '臨時替補',
    'e.g. exam-week swap': '例如：考試週調換',
    'Add to roster': '加入值日表',
    'Need to make a change?': '需要修改？',
    'Chairperson and teacher accounts can add or remove assignments.': '主席及老師帳戶可新增或移除編配。',
    'Sign in with a Chairperson or Teacher account to edit. Students stay read-only so everyone can check the schedule.': '請以主席或老師帳戶登入以編輯。學生帳戶保持只讀，方便所有人查看日程。',
    'Loop rotation': '循環輪值',
    'One group per duty day, members take turns. Nothing is saved until you confirm.': '每個值日天一個組別，組員輪流。未確認前不會儲存。',
    'Start date': '開始日期',
    'Weeks': '週數',
    'Days': '日期',
    'Students per day': '每日學生數',
    'Mon – Fri': '週一至週五',
    'Every day': '每日',
    'Mon / Wed / Fri': '週一 / 週三 / 週五',
    'Tue / Thu': '週二 / 週四',
    'Groups in rotation': '參與輪值的組別',
    'Preview': '預覽',
    'Create loop': '建立循環',
    'Drag to another day to reassign': '拖到另一日以重新編配',
    'Assignment moved': '已移動編配',
    'Assignment removed': '已移除編配',
    'Assignment added': '已新增編配',
    'Register a student first': '請先登記學生',
    'No assignment': '沒有編配',
    'Present': '出席',
    'Absent': '缺席',
    'Upcoming': '未來',
    'Remove': '移除',
    'No students registered': '未有登記學生',
    'Register students first to build a loop.': '請先登記學生以建立循環。',
    'Pick at least one group': '請至少選擇一個組別',
    'Preview only — nothing has been saved.': '僅供預覽 — 尚未儲存。',
    'Nothing to create': '沒有可建立的項目',
    'Import duty roster': '匯入值日表',
    'Upload a CSV or XLSX file. Columns: date (YYYY-MM-DD), uid or name, type (regular / temp), note. Assignments already on that day are skipped.': '上載 CSV 或 XLSX 檔案。欄目：date（YYYY-MM-DD）、uid 或 name、type（regular / temp）、note。當日已有的編配會被略過。',
    'Choose file': '選擇檔案',
    'Reading file…': '正在讀取檔案…',
    'No rows found. Make sure the header row matches the template.': '找不到列。請確定表頭列與範本相符。',
    'date': '日期',
    'uid': '卡號',
    'name': '姓名',
    'type': '類型',
    'note': '備註',
    'Could not read file': '無法讀取檔案',
    'Template downloaded (CSV + XLSX)': '已下載範本（CSV + XLSX）',

    /* ---- students ---- */
    'Student register with class and card number. Import a CSV or Excel file to update the cohort.': '學生名冊，連班別及卡號。可匯入 CSV 或 Excel 檔案更新名單。',
    'Import': '匯入',
    'Groups': '組別',
    'Add student': '新增學生',
    'Search name, class, class no. or card UID': '搜尋姓名、班別、班號或卡號',
    'Export CSV': '匯出 CSV',
    'Student': '學生',
    'Class': '班別',
    'Class no.': '班號',
    'Card UID': '卡號',
    'Group': '組別',
    'Actions': '操作',
    'No matching students': '沒有符合的學生',
    'No group': '沒有組別',
    'avatar locked': '頭像已鎖',
    'Delete': '刪除',
    'View only': '只可檢視',
    'Student removed': '已移除學生',
    '＋ Add new group…': '＋ 新增組別…',
    'Manage groups': '管理組別',
    'Add, rename and colour-code groups. Colours appear on the calendar, loop and attendance.': '新增、重新命名及為組別設定顏色。顏色會顯示在日曆、循環及出席紀錄。',
    'No groups yet — add one below.': '暫無組別 — 請在下方新增。',
    'Pick a colour': '選擇顏色',
    'Add': '新增',
    'Done': '完成',
    'Enter a group name': '請輸入組別名稱',
    'Group renamed': '已重新命名組別',
    'Manage badges': '管理徽章',
    'Create custom medals for the society. Pick an icon, upload one, or reuse an uploaded template.': '為學會自訂獎章。選擇圖示、上載圖片，或重用已上載的範本。',
    'New badge': '新徽章',
    'Name': '名稱',
    'e.g. Tank Guardian | 魚缸守護者': '例如：Tank Guardian | 魚缸守護者',
    'Type “English | 中文” to show a different name in each language.': '以「English | 中文」格式輸入，可為中英文各設一個顯示名稱。',
    'Icon': '圖示',
    'Upload image': '上載圖片',
    'Badge colour': '徽章顏色',
    'Create badge': '建立徽章',
    'Icon templates': '圖示範本',
    'Upload an icon once, then pick it for any badge.': '上載一次圖示，即可用於任何徽章。',
    'Upload template': '上載範本',
    'Existing badges': '現有徽章',
    'No custom badges yet — create one on the left.': '暫無自訂徽章 — 請在左方建立。',
    'Award a badge': '頒發徽章',
    'Chairpersons and teachers can hand a custom medal to any member.': '主席及老師可向任何會員頒發自訂獎章。',
    'Member': '會員',
    'Select a member…': '選擇會員…',
    'Save awards': '儲存頒發',
    'Change colour': '更改顏色',
    'Delete this badge? It is removed from every student.': '刪除此徽章？所有學生都會移除該徽章。',
    'Badge deleted': '已刪除徽章',
    'Template uploaded': '已上載範本',
    'Enter a badge name': '請輸入徽章名稱',
    'Pick a member first': '請先選擇會員',
    'Badges updated': '已更新徽章',
    'No templates yet.': '暫無範本。',
    'Create a badge first.': '請先建立徽章。',
    'Remove template': '移除範本',
    'Edit student': '編輯學生',
    'Card': '卡',
    'Scan the card on the reader': '請在讀卡器拍卡',
    'Scan card': '拍卡',
    'This card is fixed. Swipe a new card on the reader to reassign it.': '此卡已固定。請在讀卡器拍新卡以重新編配。',
    'Swipe the student\'s card on the reader — the panel fills this automatically.': '請在讀卡器拍學生卡 — 面板會自動填入。',
    'Full name': '全名',
    '5A': '5A',
    '12': '12',
    'Colour-coded groups make duty and attendance easy to scan.': '顏色編碼的組別讓值日及出席紀錄一目了然。',
    'Manage': '管理',
    'Medals': '獎章',
    'Custom badges awarded to this student.': '頒發給此學生的自訂徽章。',
    'No image': '沒有圖片',
    'Avatar locked': '頭像已鎖',
    'Photo': '照片',
    'Lock avatar — the student cannot replace this photo': '鎖定頭像 — 學生不能更換此相片',
    'Cancel': '取消',
    'Save student': '儲存學生',
    'Image is too large (max 6 MB)': '圖片過大（最大 6 MB）',
    'Could not read image': '無法讀取圖片',
    'Waiting…': '等待中…',
    'Hold the card near the reader…': '請將卡靠近讀卡器…',
    'Rescan': '重新拍卡',
    'No card detected — try again.': '偵測不到卡 — 請重試。',
    'Import students': '匯入學生',
    'CSV or Excel · reviewed before saving': 'CSV 或 Excel · 儲存前先審閱',
    'Spreadsheet file': '試算表檔案',
    '…or paste rows': '…或貼上列',
    '10011,Chan Siu Ming,5A,22,GP4': '10011,Chan Siu Ming,5A,22,GP4',
    'Review': '審閱',
    'No rows found to import': '找不到可匯入的列',
    'New': '新增',
    'Update': '更新',
    'Skip': '略過',
    'Review import': '審閱匯入',
    'Pearl Scribe cleaned the file and guessed which rows are new or updates.': 'Pearl Scribe 已清理檔案並估計哪些列是新增或更新。',
    'Edit anything below, then confirm.': '可編輯以下任何內容，然後確認。',
    'No.': '班號',
    'Back': '返回',
    'Confirm import': '確認匯入',
    'No valid rows to save': '沒有有效列可儲存',
    'Edit year plan': '編輯全年計劃',
    'CSV or Excel · replaces this year\'s activities': 'CSV 或 Excel · 會取代本年活動',
    'No valid activities found': '找不到有效活動',
    'Review year plan': '審閱全年計劃',
    'Pearl Scribe parsed the dates and normalised the activity kinds.': 'Pearl Scribe 已剖析日期並歸一化活動類別。',
    'Review the list — saving replaces this year\'s activities.': '請審閱清單 — 儲存後會取代本年活動。',
    'Title': '標題',
    'Kind': '類別',
    'Save year plan': '儲存全年計劃',
    'Nothing to save': '沒有可儲存的內容',
    'Event': '活動',
    'Meeting': '會議',
    'Maintenance': '保養',
    'Other': '其他',
    'OK': '確定',

    /* ---- attendance ---- */
    'Turn up, earn XP and climb the ranks. Every duty feeds your level, your rate and your badge collection.': '準時出席賺取 XP 並提升排名。每次值日都會影響你的等級、出席率及徽章收藏。',
    'Sort by': '排序',
    'Contribution': '貢獻',
    'XP': 'XP',
    'Attendance rate': '出席率',
    'How the leaderboard works': '排行榜計算方式',
    'XP & level': 'XP 及等級',
    'Every resolved duty grants XP. Fill the bar to climb a level — the dark pill shows your current level and title.': '每次已完成的值日都會獲得 XP。填滿進度條可升級 — 深色膠囊顯示你目前的等級及稱號。',
    'Present / absent': '出席 / 缺席',
    'Under the percentage, “12 present · 3 absent” counts the duties you turned up for and the ones you missed. Pending duties are not counted either way.': '在百分比下方，「12 出席 · 3 缺席」計算你出席及缺席的值日次數。待處理的值日不計入任何一方。',
    'Badges': '徽章',
    'Milestones such as a flawless run, plus any custom medals the society awards you.': '例如全勤等里程碑，以及學會頒發的任何自訂獎章。',
    'Rank': '排名',
    'Position on the board, sorted by contribution. The top three earn gold, silver and bronze badges.': '榜上位置，按貢獻排序。前三名可獲金、銀、銅徽章。',
    'Present duties divided by all resolved duties. “P · A” shows the present / absent counts behind the percentage.': '出席值日除以所有已完成值日。「P · A」顯示百分比背後的出席 / 缺席數字。',
    'The default sort: +2 for each present duty, −1 for each absence. Ties break on attendance rate, then name.': '預設排序：每次出席 +2，每次缺席 −1。同分時按出席率、再按姓名排序。',
    'No attendance records yet': '暫無出席紀錄',
    'Max level': '已達最高等級',

    /* ---- roll call ---- */
    'Take attendance at a group meeting. Everyone starts present, so you only tap the exceptions.': '在小組會議點名。所有人預設出席，你只需點擊例外。',
    'Export XLSX': '匯出 XLSX',
    'Meeting date': '會議日期',
    'All members': '全部會員',
    'Loading…': '載入中…',
    'Save roll call': '儲存點名',
    'Recent sessions': '最近的點名',
    'No members to export': '沒有可匯出的會員',
    'Attendance exported (XLSX)': '已匯出出席紀錄（XLSX）',
    'Attendance exported (CSV)': '已匯出出席紀錄（CSV）',
    'No roll calls saved yet.': '尚未儲存任何點名。',
    'Delete session': '刪除點名',
    'Delete this roll-call session?': '刪除此點名記錄？',
    'Session deleted': '已刪除點名',
    'No members in this group.': '此組別沒有會員。',
    'Late': '遲到',
    'No members to record': '沒有可記錄的會員',
    'Roll call saved': '已儲存點名',

    /* ---- firmware ---- */
    'Firmware / OTA': '韌體 / OTA',
    'Current image': '目前映像',
    'Idle': '閒置',
    'No OTA uploaded yet': '尚未上載 OTA',
    'Factory image': '出廠映像',
    'Drop a .bin firmware build': '拖放 .bin 韌體檔案',
    'or click to choose a file · max 12 MB': '或點擊選擇檔案 · 最大 12 MB',
    'Version is read from the filename, e.g. pearl_tank_v1.2.3.bin. The panel validates signatures before applying.': '版本讀自檔名，例如 pearl_tank_v1.2.3.bin。面板會在套用前驗證簽章。',
    'Upload history': '上載紀錄',
    'File': '檔案',
    'Version': '版本',
    'Status': '狀態',
    'Size': '大小',
    'No firmware uploads yet': '尚未有韌體上載',
    'done': '完成',
    'flashing': '燒錄中',
    'An upload is already in progress': '已有上載進行中',
    'Firmware file is larger than 12 MB': '韌體檔案大於 12 MB',
    'Up to date': '已是最新',
    'Flashing': '燒錄中',

    /* ---- levels & badges ---- */
    'Seaman': '見習水手',
    'Deckhand': '甲板水手',
    'Aquanaut': '潛水員',
    'Keeper': '飼養員',
    'Senior Keeper': '高級飼養員',
    'Pearl Master': '珍珠大師',
    'Grand Master': '宗師',
    'Legend': '傳奇',
    'First dive': '首次潛水',
    'Perfect week': '完美一週',
    'Century club': '百日會',
    'Flawless': '全勤',

    /* ---- docs ---- */

    /* ---- access / nav ---- */
    'You do not have permission to view this page.': '你沒有權限檢視此頁。',
    'This area is restricted. Switch to another tab to continue.': '此區域受限。請切換至其他分頁繼續。',

    /* ---- avatar editor ---- */
    'Upload an image or paste a link. Your initials show if an image can\'t load.': '上載圖片或貼上連結。若圖片無法載入，會顯示你的姓名縮寫。',
    'Paste link': '貼上連結',
    'PNG or JPG, under 6 MB. It is resized in your browser before saving.': 'PNG 或 JPG，6 MB 以下。儲存前會在你的瀏覽器中調整大小。',
    'A direct link to an image (https). Some sites block hotlinking.': '圖片的直接連結（https）。部分網站會阻止熱連結。',
    'Save avatar': '儲存頭像',
    'Choose an image first': '請先選擇圖片',
    'Enter a valid http(s) link': '請輸入有效的 http(s) 連結',
    'Saving…': '儲存中…',
    'Avatar updated': '已更新頭像',

    /* ---- password ---- */
    'Current password': '目前密碼',
    'New password': '新密碼',
    'Confirm new password': '確認新密碼',
    'Update password': '更新密碼',
    'New passwords do not match': '兩次輸入的新密碼不一致',
    'Password updated': '已更新密碼',
    'Teacher tool · set a new password for any account. The account is signed out everywhere.': '老師工具 · 為任何帳戶設定新密碼。該帳戶會在所有地方登出。',
    'Account': '帳戶',
    'Choose an account': '請選擇帳戶',
    'Password reset — that account must sign in again': '已重設密碼 — 該帳戶須重新登入',
    'Could not sign in': '無法登入',
    'Your session expired — please sign in again': '你的登入時效已過 — 請重新登入',

    /* ---- server error strings (shown via toast) ---- */
    'Incorrect email or password': '電郵或密碼不正確',
    'Too many sign-in attempts. Please try again later.': '登入嘗試次數過多。請稍後再試。',
    'Too many sign-in attempts for this account. Please try again later.': '此帳戶登入嘗試次數過多。請稍後再試。',
    'Not signed in': '未登入',
    'Sign in to continue': '請登入以繼續',
    'Only a teacher or chairperson can control the pumps': '只有老師或主席可控制水泵',
    'Device is in FAULT; clear the fault before remote pump control': '裝置處於 FAULT 狀態；請先清除故障才可遙控水泵',
    'Water level sensor offline; top-up pump blocked': '水位感測器離線；補水泵已鎖',
    'Water level is already high; top-up blocked': '水位已偏高；補水已鎖',
    'Unknown scenario': '未知場景',
    'Only a teacher account can manage firmware': '只有老師帳戶可管理韌體',
    'Empty firmware file': '韌體檔案為空',
    'Only a teacher or chairperson can view the student register': '只有老師或主席可檢視學生名冊',
    'Only a teacher account can register cards': '只有老師帳戶可登記卡',
    'Only a teacher account can register students': '只有老師帳戶可登記學生',
    'No student rows supplied': '沒有提供學生列',
    'Student not found': '找不到學生',
    'Only a teacher account can edit students': '只有老師帳戶可編輯學生',
    'Only a teacher account can manage groups': '只有老師帳戶可管理組別',
    'Group name is required': '必須輸入組別名稱',
    'Group already exists': '組別已存在',
    'Group not found': '找不到組別',
    'Only a chairperson or teacher can create badges': '只有主席或老師可建立徽章',
    'Badge name is required': '必須輸入徽章名稱',
    'Badge icon is required': '必須輸入徽章圖示',
    'Icon must be an image data URL': '圖示必須是圖片 data URL',
    'Icon is too large': '圖示過大',
    'Glyph icon is too long': '字符圖示過長',
    'Badge not found': '找不到徽章',
    'Only a chairperson or teacher can award badges': '只有主席或老師可頒發徽章',
    'Only a chairperson or teacher can upload icon templates': '只有主席或老師可上載圖示範本',
    'Template must be an image data URL': '範本必須是圖片 data URL',
    'Template is too large (max 180 KB)': '範本過大（最大 180 KB）',
    'Only a chairperson or teacher can manage icon templates': '只有主席或老師可管理圖示範本',
    'Only chairperson or teacher can edit duty': '只有主席或老師可編輯值日',
    'date must be YYYY-MM-DD': '日期必須為 YYYY-MM-DD',
    'uid must reference a registered student': 'uid 必須參照已登記的學生',
    'Already on duty for that date': '該日期已在值日名單',
    'Pick at least one group that has students': '請至少選擇一個有學生的組別',
    'month must be YYYY-MM': '月份必須為 YYYY-MM',
    'Only a teacher account can list accounts': '只有老師帳戶可列出帳戶',
    'Only a teacher account can reset passwords': '只有老師帳戶可重設密碼',
    'New password must be at least 6 characters': '新密碼至少須 6 個字元',
    'Account not found': '找不到帳戶',
    'Current password is incorrect': '目前密碼不正確',
    'Only a teacher or chairperson can view attendance': '只有老師或主席可檢視出席紀錄',
    'Only a teacher or chairperson can take roll call': '只有老師或主席可點名',
    'No valid entries': '沒有有效記錄',
    'Only a teacher or chairperson can delete roll calls': '只有主席或老師可刪除點名',
    'Only a teacher account can edit the year plan': '只有老師帳戶可編輯全年計劃',
    'No activities supplied': '沒有提供活動',
    'No valid activity rows': '沒有有效活動列',
    'Unknown API endpoint': '未知 API 端點',
    'Avatar is too large (max 400 KB encoded)': '頭像過大（編碼後最大 400 KB）',
    'Avatar must be an image upload or an http(s) link': '頭像必須是圖片上載或 http(s) 連結',

    /* ---- cloud drive ---- */
    'Upload files and folders, browse shared material and control who can open it.': '上載檔案與整個資料夾、瀏覽共用資料，並控制誰可以開啟。',
    'New folder': '新增資料夾',
    'Upload folder': '上載資料夾',
    'Upload files': '上載檔案',
    'My files': '我的檔案',
    'Shared with me': '與我共用',
    'Filter by name': '按名稱篩選',
    'Access': '權限',
    'Owner': '擁有者',
    'Updated': '更新時間',
    'Download': '下載',
    'Rename': '重新命名',
    'Move': '移動',
    'Open': '開啟',
    'Save': '儲存',
    'Create': '建立',
    'Role': '角色',
    'Folder': '資料夾',
    'Private': '私人',
    'Specific people': '指定成員',
    'Anyone signed in': '所有已登入成員',
    'Only you and administrators can open it.': '只有你與管理員可以開啟。',
    'Only the people listed below can open it.': '只有下方列出的人可以開啟。',
    'Inherits access from the folder above, plus the people listed below.': '繼承上一層資料夾的權限，再加上下方列出的人員。',
    'Every signed-in member can view it.': '所有已登入成員均可檢視。',
    'Manage access': '管理權限',
    'People with access': '可存取的人員',
    'Viewer': '檢視者',
    'Editor': '編輯者',
    'Copy link': '複製連結',
    'New name': '新名稱',
    'Folder name': '資料夾名稱',
    'Destination folder': '目標資料夾',
    'All files': '所有檔案',
    'All files (root)': '所有檔案（根目錄）',
    'Only folders you can edit are listed.': '只會列出你可以編輯的資料夾。',
    'Viewers can open and download. Editors can also upload, rename and move items in a folder.': '檢視者可開啟及下載；編輯者亦可上載、重新命名及移動資料夾內的項目。',
    'No one else has access yet.': '暫時未有其他人可存取。',
    'No files here yet.': '暫無檔案。',
    'No files here yet. Upload files or create a folder to begin.': '暫無檔案。上載檔案或建立資料夾開始使用。',
    'Nothing has been shared with you yet.': '暫時未有人與你共用檔案。',
    'No items match that filter.': '沒有符合篩選的項目。',
    'Drop files onto this panel to upload them to the current folder.': '將檔案拖放到此面板，即可上載到目前資料夾。',
    'Loading…': '載入中…',
    'e.g. Water reports': '例如：水質報告',
    'Folder created': '資料夾已建立',
    'Renamed': '已重新命名',
    'Moved': '已移動',
    'Deleted': '已刪除',
    'Access updated': '權限已更新',
    'Share link copied': '分享連結已複製',
    'Link copied — set access to "Anyone signed in" before sharing it': '已複製連結 — 分享前請將權限設為「所有已登入成員」',
    'Switch to My files to upload': '請先切換到「我的檔案」再上載',
    'Enter a folder name': '請輸入資料夾名稱',
    'Enter a name': '請輸入名稱',
    'Enter an email address': '請輸入電郵地址',
    'The owner already has full access': '擁有者已擁有完整權限',
    'That person is already on the list': '該成員已在名單中',
    'Could not load this folder': '無法載入此資料夾',
    'Sign in to use the cloud drive': '請先登入才可使用雲端硬碟',
    'Folder not found': '找不到資料夾',
    'Parent folder not found': '找不到上層資料夾',
    'Target folder not found': '找不到目標資料夾',
    'Item not found': '找不到項目',
    'You do not have access to this folder': '你沒有此資料夾的存取權限',
    'You do not have access to this file': '你沒有此檔案的存取權限',
    'You do not have access to this item': '你沒有此項目的存取權限',
    'You cannot edit this item': '你不可編輯此項目',
    'You cannot add items to this folder': '你不可在此資料夾新增項目',
    'You cannot add files to this folder': '你不可在此資料夾上載檔案',
    'You cannot move items into that folder': '你不可將項目移入該資料夾',
    'You cannot share this item': '你不可分享此項目',
    'Only the owner can delete this item': '只有擁有者可刪除此項目',
    'Only the owner can change access': '只有擁有者可更改權限',
    'Only files have share links': '只有檔案可產生分享連結',
    'Folders cannot be downloaded': '資料夾不可下載',
    'A folder cannot be moved inside itself': '資料夾不可移入自身',
    'An item cannot contain itself': '項目不可包含自身',
    'The uploaded file is empty': '上載的檔案是空的',
    'File name is required': '請提供檔案名稱',
    'Folder name is required': '請提供資料夾名稱',
    'Visibility must be private, restricted or public': '權限必須為私人、指定成員或公開',
    'Share link not found': '找不到分享連結',
    'This link is not public': '此連結並非公開',
    'File data is missing from storage': '儲存空間中找不到檔案資料',
    'Payload too large': '檔案過大（單檔上限 32 MB）',

    /* ---- cloud drive: trash + versions ---- */
    'Trash': '資源回收桶',
    'Recent': '最近',
    'Recently updated': '最近更新',
    'selected': '已選',
    'Select all': '全選',
    'Preview': '預覽',
    'Nothing has changed recently.': '最近沒有變更。',
    'Search all files': '搜尋所有檔案',
    'History': '版本記錄',
    'Version history': '版本記錄',
    'Current version': '目前版本',
    'Restore': '還原',
    'Delete forever': '永久刪除',
    'Delete permanently': '永久刪除',
    'In trash': '回收站',
    'Move to trash': '移到回收站',
    'Moved to trash': '已移到回收站',
    'Restored': '已還原',
    'Deleted permanently': '已永久刪除',
    'Upload new version': '上載新版本',
    'New version saved': '已儲存新版本',
    'Version restored': '已還原版本',
    'This folder and everything inside it will leave everyone’s view. You can restore it from the trash for 30 days.': '此資料夾及內裡所有項目會從所有人視線中移除，30 天內可從回收站還原。',
    'This file will leave everyone’s view. You can restore it from the trash for 30 days.': '此檔案會從所有人視線中移除，30 天內可從回收站還原。',
    'This cannot be undone. The folder and everything inside it will be erased.': '此操作無法復原，資料夾及內裡所有項目會被永久清除。',
    'This cannot be undone. The file and all its versions will be erased.': '此操作無法復原，檔案及所有版本會被永久清除。',
    'The last 10 versions are kept. Restoring an older version saves the current one as a new version.': '最多保留最近 10 個版本。還原舊版本時，目前版本會另存為新版本。',
    'Trash is empty. Deleted files stay here for 30 days.': '回收站是空的。已刪除的檔案會保留 30 天。',
    'Trash · items are removed automatically after 30 days': '資源回收桶 · 項目會在 30 天後自動清除',
    'No items match your search.': '沒有符合搜尋的項目。',
    'Could not search the drive': '無法搜尋雲端硬碟',
    'This item is not in the trash': '此項目不在回收站',
    'Only the owner can restore this item': '只有擁有者可還原此項目',
    'Version not found': '找不到該版本',
    'Version data is missing from storage': '儲存空間中找不到版本資料',
    'Only files have versions': '只有檔案有版本記錄',
    'You cannot edit this file': '你不可編輯此檔案',

    /* ---- lock screen ---- */
    'Lock screen': '鎖定螢幕',
    'Set lock PIN': '設定鎖定 PIN',
    'Change lock PIN': '更改鎖定 PIN',
    'Unlock': '解鎖',
    'Unlocked': '已解鎖',
    'Use password instead': '改用密碼',
    'Use PIN instead': '改用 PIN',
    'This console is locked': '此控制台已鎖定',
    'Enter your PIN': '輸入 PIN',
    'Enter your password': '輸入密碼',
    'Incorrect PIN or password': 'PIN 或密碼不正確',
    'PIN must be 4–8 digits': 'PIN 必須為 4–8 位數字',
    'PINs do not match': '兩次輸入的 PIN 不一致',
    'PIN saved': '已儲存 PIN',
    'PIN removed': '已移除 PIN',
    'New PIN': '新 PIN',
    'Confirm PIN': '確認 PIN',
    'Remove PIN': '移除 PIN',
    'Too many unlock attempts. Please try again later.': '嘗試次數過多，請稍後再試',
    'Lock PIN is only available to administrators and chairpersons': '只有管理員與主席可設定鎖定 PIN',

    /* ---- event log messages (exact) ---- */
    'Simulated ESP32-S3 panel connected': '已連接模擬 ESP32-S3 面板',
    'Top-up auto-stopped at the 300 mm cutoff': '補水於 300 毫米截止點自動停止',

    /* ---- event type tags ---- */
    'system': '系統',
    'pump': '水泵',
    'ota': 'OTA',
    'student': '學生',
    'duty': '值日',
    'account': '帳戶',
    'badge': '徽章',
    'activity': '活動',
    'rollcall': '點名',
    'group': '組別',

    /* ---- open platform ---- */
    'Open platform': '開放平台',
    'Open Platform': '開放平台',
    'How it works': '運作方式',
    'Dashboards': '看板',
    'Get access': '申請接入',
    'Application status': '申請狀態',
    'Apply': '申請',
    'Apply for access': '申請接入',
    'Apply for a key': '申請 API Key',
    'Open a dashboard': '開啟看板',
    'Open the dashboard': '開啟看板',
    'Open': '開啟',
    'Open portal': '開啟門戶',
    'Push readings': '推送讀數',
    'Stored history': '保存歷史',
    'Live dashboard': '即時看板',
    'Key control': '金鑰管理',
    'Process': '流程',
    'Society dashboards': '學會看板',
    'Dashboard slug': '看板代號',
    'Society name': '學會名稱',
    'Contact name': '聯絡人',
    'Website (optional)': '網站（選填）',
    'What will you monitor?': '你打算監測甚麼？',
    'Submit application': '提交申請',
    'Application code': '申請編號',
    'Check status': '查詢狀態',
    'Check your application': '查詢你的申請',
    'Society': '學會',
    'Contact': '聯絡人',
    'Purpose': '用途',
    'Applied': '申請時間',
    'Approve': '批准',
    'Reject': '拒絕',
    'Rotate key': '更換金鑰',
    'Suspend': '暫停',
    'Resume': '恢復',
    'API key': 'API Key',
    'Last ingest': '最後上報',
    'New API key': '新的 API Key',
    'Copy key': '複製金鑰',
    'Done': '完成',
    'Applications': '接入申請',
    'Connected societies': '已接入學會',
    'No applications yet': '暫無申請',
    'No connected societies yet': '暫無已接入学會',
    'Pending': '待審批',
    'Approved': '已批准',
    'Rejected': '已拒絕',
    'Suspended': '已暫停',
    'Pending review': '待審批',
    'Not approved': '未獲批准',
    'Application submitted': '申請已提交',
    'Application already pending': '申請已在審批中',
    'Your reference code': '你的申請編號',
    'Keep this code. A teacher will review your application, then issue an API key.': '請保存此編號。老師審批後會發出 API Key。',
    'Please fill in the society, contact, email and a short description.': '請填寫學會、聯絡人、電郵及簡短說明。',
    'Enter your application code and email.': '請輸入申請編號與電郵。',
    'This society has not pushed data.': '此學會尚未上報數據。',
    'No readings yet — this society has not pushed data.': '暫無讀數 — 此學會尚未上報數據。',
    'Enter the slug you received with your API key.': '輸入隨 API Key 提供的看板代號。',
    'Last update': '最後更新',
    'samples': '筆資料',
    'Time': '時間',
    'Temperature': '溫度',
    'Water level': '水位',
    'Refresh': '重新整理',
    'Loading dashboard…': '載入看板中…',
    'Checking…': '查詢中…',
    'Sending…': '傳送中…',
    'Submitted': '提交於',
    'Reviewed': '審批於',
    'Application': '申請',
    'Copied': '已複製',
    'Copy': '複製',
    'Copy failed': '複製失敗',
    'Reject this application?': '確定拒絕此申請？',
    'Rotate the key? The old key stops working immediately.': '確定更換金鑰？舊金鑰會即時失效。',
    'Approved — key issued': '已批准並發出金鑰',
    'Application rejected': '申請已拒絕',
    'Key rotated': '金鑰已更換',
    'Access suspended': '已暫停接入',
    'Access resumed': '已恢復接入',
    'FAQ': '常見問題',
    'Questions before you start': '開始前常見問題',
    'Everything below applies to every connected society.': '以下說明適用於所有接入学會。',
    'What can we send?': '可以推送甚麼數據？',
    'Temperature (°C), pH, TDS (ppm) and water level (%). At least one value per request; you can add your own timestamp.': '溫度（°C）、pH、TDS（ppm）與水位（%）。每次至少一個數值，亦可自行加上時間戳。',
    'How often can we push?': '可以多頻繁推送？',
    'Up to 120 requests per minute. We keep the latest 720 samples per society, and the dashboard shows the most recent 180.': '每分鐘最多 120 次。每個學會保留最近 720 筆，看板顯示最近 180 筆。',
    'Who can see our dashboard?': '誰可以看到我們的看板？',
    'Anyone with the dashboard link. Ask a teacher to suspend access if you need to take it offline.': '任何持有看板連結的人。如需下線，可請老師暫停接入。',
    'What if our key leaks?': '如果金鑰外洩怎麼辦？',
    'Ask for a key rotation in the operations console. The old key stops working immediately.': '在管理端更換金鑰即可，舊金鑰會即時失效。',
    'We only use your contact details to review this application. Dashboards show readings, never personal data.': '聯絡資料僅用於審批申請；看板只顯示讀數，不含個人資料。',
    'Last 24 hours': '最近 24 小時',
    'Last 7 days': '最近 7 天',
    'All time': '全部時間',
    'Time range': '時間範圍',
    'Auto': '自動',
    'Stale': '已過期',
    'Live': '即時',
    'No readings in the selected range.': '所選時間範圍內沒有讀數。',
    'Public dashboard': '公開看板',
    'Copy link': '複製連結',
    'Public dashboards': '公開看板',
    'Societies on the platform': '已接入的學會',
    'Every approved society has a public dashboard. Open one to see its latest readings.': '每個已批准的學會都有公開看板，點進去即可查看最新讀數。',
    'Loading dashboards…': '載入看板中…',
    'No public dashboards yet.': '暫無公開看板。',
    'No readings yet': '暫無讀數',
    'Updated': '更新於',
    'Embed': '嵌入',
    'Embed code copied': '嵌入碼已複製',
    'Embed code': '嵌入碼',
    'Dashboard not found': '找不到看板',
    'No data for 24h+': '超過 24 小時無數據',
    'Menu': '選單',
    'just now': '剛剛',
    'min ago': '分鐘前',
    'h ago': '小時前',
    'd ago': '天前'
  };

  /* ------------------------------------------------------------------ */
  /* Regex patterns for templated phrases. `out` may be a string or a   */
  /* function that receives the regex match and returns the translation. */
  /* ------------------------------------------------------------------ */
  const patterns = [
    /* generic numbers */
    { re: /^(\d+) events?$/, out: '$1 個事件' },
    { re: /^(\d+) alerts?$/, out: '$1 個警報' },
    { re: /^(\d+) assignments?$/, out: '$1 個編配' },
    { re: /^(\d+) duty days?$/, out: '$1 個值日天' },
    { re: /^(\d+) records?$/, out: '$1 筆記錄' },
    { re: /^(\d+) rows?$/, out: '$1 列' },
    { re: /^(\d+) items?$/, out: '$1 個項目' },
    { re: /^(\d+)%$/, out: '$1%' },
    { re: /^(\d+) XP$/, out: '$1 XP' },

    /* cloud drive */
    { re: /^(\d+) files? · (.+)$/, out: (match, n, size) => `${n} 個檔案 · ${size}` },
    { re: /^(\d+) files? uploaded$/, out: '$1 個檔案已上載' },
    { re: /^(\d+) files? uploaded into (\d+) new folders?$/, out: (match, n, folders) => `${n} 個檔案已上載到 ${folders} 個新資料夾` },
    { re: /^Delete (file|folder)$/, out: (match, kind) => (kind === 'folder' ? '刪除資料夾' : '刪除檔案') },
    { re: /^Version ([a-f0-9]{4})$/, out: '版本 $1' },
    { re: /^Search results for “(.+)”$/, out: '「$1」的搜尋結果' },
    { re: /^Move (\d+) items?$/, out: '移動 $1 個項目' },
    { re: /^Move (\d+) items? to trash$/, out: '將 $1 個項目移到回收站' },
    { re: /^(\d+) items? moved$/, out: '已移動 $1 個項目' },
    { re: /^(\d+) items? moved to trash$/, out: '已將 $1 個項目移到回收站' },
    { re: /^(\d+) items? could not be moved$/, out: '$1 個項目無法移動' },
    { re: /^(\d+) items? could not be moved to trash$/, out: '$1 個項目無法移到回收站' },
    { re: /^Preview failed \((\d+)\)$/, out: '無法預覽（$1）' },

    /* overview */
    { re: /^(\d+) on duty today$/, out: '今日 $1 人值日' },
    { re: /^(Ultrasonic level valid|Ultrasonic sensor lost) · (\d+) on duty today$/, out: (match, state, n) => `${translatePhrase(state)} · 今日 ${n} 人值日` },

    /* alert strip */
    {
      re: /^(\d+) active alerts? — (.*)$/,
      out: (match, n, msg) => `${n} 個活動警報 — ${translatePhrase(msg)}`
    },

    /* api error */
    { re: /^Request failed \((\d+)\)$/, out: '請求失敗（$1）' },

    /* quality status */
    {
      re: /^(\d+) warnings? between (.+) and (.+)\. Latest: (.*)\.$/,
      out: (match, n, from, to, latest) => `${n} 個警報介乎 ${from} 至 ${to}。最新：${translatePhrase(latest)}。`
    },
    {
      re: /^All readings between (.+) and (.+) stayed inside the safe band\.$/,
      out: '$1 至 $2 期間所有讀數均維持在安全範圍內。'
    },

    /* test-kit suffix must be stripped before evaluateWater (greedy band capture) */
    { re: /^(.*) \(test-kit\)$/, out: (match, inner) => `${translatePhrase(inner)}（測試劑）` },

    /* evaluateWater: "pH 6.20 is low of the reference band (6.8–7.4)" */
    {
      re: /^(.+?) (\d+(?:\.\d+)?(?:\s?\S+)?) is (low|high|out) of the reference band \((.+)\)$/,
      out: (match, label, value, whereKey, band) => {
        const where = { low: '偏低', high: '偏高', out: '偏離' }[whereKey] || whereKey;
        return `${translatePhrase(label)} ${value} ${where}參考區間（${band}）`;
      }
    },

    /* insight summary (healthy) */
    {
      re: /^All readings this week stayed inside the reference bands for temperature, pH, TDS and water level\. The tank is stable — keep the weekly routine unchanged\.$/,
      out: '本週所有讀數均維持在溫度、pH、TDS 及水位的參考範圍內。魚缸穩定 — 請維持每週例行程序不變。'
    },
    /* insight summary (with alerts) — parts is a comma list of "Label (message)" */
    {
      re: /^(\d+) alerts? across (\d+) days?\. The main concerns are (.*)\. The latest reading still suggests a fixable trend rather than a failed system\.$/,
      out: (match, n, days, partsRaw) => {
        /* Translate labels first — labels containing parentheses (e.g. "GH (general hardness)")
           would otherwise break the "Label (message)" split below. */
        const labels = ['Temperature','Water level','Level sensor','pH','TDS','Nitrate (NO3)','Phosphate (PO4)','GH (general hardness)','KH (carbonate hardness)'];
        let raw = partsRaw;
        for (const lab of labels) {
          const tr = translatePhrase(lab);
          if (tr !== lab) raw = raw.split(lab).join(tr);
        }
        const parts = raw.split(', ').map((seg) => {
          const sub = /^(.+?) \((.+)\)$/.exec(seg);
          if (sub) return `${translatePhrase(sub[1])}（${translatePhrase(sub[2])}）`;
          return translatePhrase(seg);
        }).join('、');
        return `${days} 日內出現 ${n} 個警報。主要關注為 ${parts}。最新讀數顯示這是可修正的趨勢，而非系統故障。`;
      }
    },

    /* alert message templates (server buildInsights) */
    { re: /^Level (\d+) mm critically low$/, out: '液位 $1 毫米嚴重偏低' },
    { re: /^Level (\d+) mm below band$/, out: '液位 $1 毫米低於範圍' },
    { re: /^Level (\d+) mm at overflow$/, out: '液位 $1 毫米達滿瀉' },
    { re: /^Level (\d+) mm high$/, out: '液位 $1 毫米偏高' },
    { re: /^(\d+) alerts$/, out: '$1 個警報' },

    /* currentAlerts (snapshot) */
    { re: /^Water level (\d+) mm is critically low \(min (\d+) mm\)$/, out: '水位 $1 毫米嚴重偏低（最低 $2 毫米）' },
    { re: /^Water level (\d+) mm is below the usual band$/, out: '水位 $1 毫米低於一般範圍' },
    { re: /^Water level (\d+) mm is at the overflow limit$/, out: '水位 $1 毫米已達滿瀉上限' },
    { re: /^Water level (\d+) mm is high$/, out: '水位 $1 毫米偏高' },

    /* duty calendar / day */
    { re: /^\+(\d+) more$/, out: '另外 $1 個' },
    { re: /^(\d+) students? assigned$/, out: '已編配 $1 位學生' },
    { re: /^(\d+) of (\d+) students$/, out: '$1 / $2 位學生' },
    { re: /^No\.(\S+)$/, out: '班號$1' },

    /* loop preview */
    { re: /^\+ (\d+) more duty days in this loop$/, out: '此循環另有 $1 個值日天' },
    { re: /^Create (\d+) assignments?$/, out: '建立 $1 個編配' },

    /* loop saved toast */
    { re: /^(\d+) added$/, out: '新增 $1' },
    { re: /^(\d+) already on duty$/, out: '$1 個已在值日名單' },
    { re: /^Loop saved · (.*)$/, out: (match, rest) => `已儲存循環 · ${rest.split('，').map((p) => translatePhrase(p)).join('，')}` },

    /* duty import */
    {
      re: /^(\d+) rows? parsed · (\d+) with a valid date\. Confirm to import\.$/,
      out: '已剖析 $1 列 · 其中 $2 列日期有效。確認後匯入。'
    },
    { re: /^Import (\d+) rows?$/, out: '匯入 $1 列' },
    { re: /^Imported (\d+) · skipped (\d+)$/, out: '已匯入 $1 · 略過 $2' },
    { re: /^Could not read file: (.*)$/, out: '無法讀取檔案：$1' },

    /* confirm / prompt dialogs */
    { re: /^Remove (.+) \((\d+)\)\?$/, out: '移除 $1（$2）？' },
    {
      re: /^Delete group (.+)\? Students keep their label but lose the colour\.$/,
      out: '刪除組別 $1？學生會保留標籤但失去顏色。'
    },
    { re: /^New group name \(e\.g\. GP5\):$/, out: '新組別名稱（例如 GP5）：' },
    { re: /^Badge "(.+)" created$/, out: '已建立徽章「$1」' },

    /* attendance leaderboard */
    { re: /^Next: (\d+) XP$/, out: '下一等級：$1 XP' },
    { re: /^(\d+) present · (\d+) absent$/, out: '$1 出席 · $2 缺席' },

    /* roll call */
    { re: /^(\d+) saved$/, out: '已儲存 $1 個' },
    { re: /^(\d+) present · (\d+) late · (\d+) absent$/, out: '$1 出席 · $2 遲到 · $3 缺席' },
    { re: /^(\d+)P · (\d+)L · (\d+)A$/, out: '$1出 · $2遲 · $3缺' },

    /* firmware */
    { re: /^Updated (.+)$/, out: '更新於 $1' },
    { re: /^Installed from (.+)$/, out: '安裝自 $1' },
    { re: /^Uploading (.+)$/, out: '正在上載 $1' },
    {
      re: /^Complete — (.+) installed as (.+)$/,
      out: '完成 — 已安裝 $1 為 $2'
    },
    { re: /^Flashing (.+) · (\d+)%$/, out: '燒錄中 $1 · $2%' },
    { re: /^Firmware updated to (.+)$/, out: '韌體已更新至 $1' },

    /* event log templated messages */
    { re: /^Firmware upload started: (.*)$/, out: '開始上載韌體：$1' },
    { re: /^Avatar updated by (.*)$/, out: '$1 更新了頭像' },
    { re: /^Password changed by (.*)$/, out: '$1 更改了密碼' },
    {
      re: /^Remote command: (.*)$/,
      out: (match, rest) => {
        const sub = rest
          .replace(/\bfilter ON\b/g, '過濾 開')
          .replace(/\bfilter OFF\b/g, '過濾 關')
          .replace(/\btop-up ON\b/g, '補水 開')
          .replace(/\btop-up OFF\b/g, '補水 關');
        return `遙控指令：${sub}`;
      }
    },
    { re: /^Card swipe detected: (.*)$/, out: '偵測到拍卡：$1' },
    { re: /^Card registered: (.*) \((\d+)\)$/, out: '已登記卡：$1（$2）' },
    { re: /^Card updated: (.*)$/, out: '已更新卡：$1' },
    { re: /^Card removed: (.*)$/, out: '已移除卡：$1' },
    {
      re: /^CSV import: (\d+) added, (\d+) updated$/,
      out: 'CSV 匯入：新增 $1，更新 $2'
    },
    { re: /^Group added: (.*)$/, out: '已新增組別：$1' },
    { re: /^Group renamed: (.*) → (.*)$/, out: '已重新命名組別：$1 → $2' },
    { re: /^Group removed: (.*)$/, out: '已移除組別：$1' },
    { re: /^Badge created: (.*)$/, out: '已建立徽章：$1' },
    { re: /^Badges updated for (.*) by (.*)$/, out: '$2 更新了 $1 的徽章' },
    { re: /^Badge removed: (.*)$/, out: '已移除徽章：$1' },
    { re: /^Icon template uploaded: (.*)$/, out: '已上載圖示範本：$1' },
    { re: /^Temporary duty (.+): (.*)$/, out: '臨時值日 $1：$2' },
    { re: /^On duty (.+): (.*)$/, out: '值日 $1：$2' },
    { re: /^Duty reassigned to (.*)$/, out: '值日已重新編配至 $1' },
    { re: /^Duty removed (.*)$/, out: '已移除值日 $1' },
    {
      re: /^Loop rotation added (\d+) assignments? from (.*)$/,
      out: '循環輪值自 $2 起新增 $1 個編配'
    },
    { re: /^Import added (\d+) duty assignments?$/, out: '匯入新增 $1 個值日編配' },
    { re: /^Password reset for (.*) by (.*)$/, out: '$2 為 $1 重設了密碼' },
    {
      re: /^Roll call saved for (.*) on (.*)$/,
      out: (match, group, date) => `已儲存 ${date} 的${group === 'all groups' ? '全部會員' : group}點名`
    },
    {
      re: /^Year plan updated: (\d+) activities for (\d+)$/,
      out: '已更新全年計劃：$2 年 $1 項活動'
    },
    { re: /^Card (\d+)$/, out: '卡 $1' },

    /* duty note */
    { re: /^Loop · (.*)$/, out: '循環 · $1' }
  ];

  /* 'Exam-week cover' is a static exact phrase (duty note seed) */
  zh['Exam-week cover'] = '考試週替補';

  /* ---- leaderboard: total score + bonus points ---- */
  zh['Turn up, keep the tank running and earn bonus points for everything else you do. Total score decides the ranking.'] = '準時值日維持魚缸運作，其餘貢獻亦可加分。總分決定排名。';
  zh['Total score'] = '總分';
  zh['Attendance XP'] = '出席 XP';
  zh['Bonus points'] = '加分';
  zh['Watching'] = '觀察中';
  zh['Not ranked yet'] = '未入排名';
  zh['+ Points'] = '+ 加分';
  zh['Attendance XP plus every bonus point you have been given. This is the number the board ranks on — so turning up matters, but so does speaking up in meetings.'] = '出席 XP 加上你獲得的所有加分。排行榜以此總分排名 — 所以出席重要，會議上發言同樣重要。';
  zh['“12 present · 3 absent” counts the duties you turned up for and the ones you missed. Pending duties are not counted either way, and approved leave never counts as an absence.'] = '「12 出席 · 3 缺席」計算你出席及缺席的值日次數。待處理的值日不計入任何一方，已批請假亦不當作缺席。';
  zh['Position on the board by total score; equal scores share a rank. The top three earn gold, silver and bronze badges.'] = '按總分排列；同分同名次。前三名可獲金、銀、銅徽章。';
  zh['The chairperson or a teacher can award points for answering questions in a meeting, service, competitions or covering a duty. Each award shows who gave it and can be undone.'] = '主席或老師可為會議答題、服務、比賽或代值日加分。每筆加分都會顯示由誰發出，並可撤銷。';
  zh['New members need three settled duties before they enter the ranking, so one lucky week cannot put them on top. Until then they are listed as “Watching” below the board.'] = '新成員需完成三次已結算值日才正式入排名，避免一星期好運就衝上榜首。在此之前會列於榜下方的「觀察中」。';
  zh['Recent bonus points'] = '最近加分';
  zh['Every manual award is listed here with who gave it, so the score stays transparent. A chairperson can undo their own award; a teacher can undo any.'] = '所有手動加分都會在此列出並顯示發出者，保持分數透明。主席可撤銷自己發出的加分，老師可撤銷任何一筆。';
  zh['Give bonus points'] = '加分';
  zh['Reason'] = '原因類別';
  zh['Category'] = '類別';
  zh['Points'] = '分數';
  zh['Add points'] = '加分';
  zh['Undo'] = '撤銷';
  zh['Undo this award?'] = '撤銷這筆加分？';
  zh['Bonus points added'] = '已加分';
  zh['Award removed'] = '已撤銷加分';
  zh['No bonus points awarded yet.'] = '暫無加分記錄。';
  zh['Meeting answer'] = '會議答題';
  zh['In-depth answer'] = '深入回答';
  zh['Service'] = '服務';
  zh['Competition'] = '比賽';
  zh['Covered a duty'] = '代班值日';
  zh['e.g. Answered the coral question in the October meeting'] = '例如：在十月會議回答了珊瑚的問題';

  /* ---- 龍虎榜：簽到與小遊戲 ---- */
  zh['Leaderboard'] = '龍虎榜';
  zh['One board, one number: every point you earn. Turn up for duty, check in daily and win points in the mini games.'] = '一個榜、一個數字：你賺到的每一分。準時值日、每日簽到、玩小遊戲都可以加分。';
  zh['My points'] = '我的積分';
  zh['points'] = '分';
  zh['pts'] = '分';
  zh['You'] = '你';
  zh['Daily check-in'] = '每日簽到';
  zh['Sign in once a day for points. Seven days in a row adds a bonus.'] = '每日簽到一次即可得分，連續七日更有額外獎勵。';
  zh['day streak'] = '連續日數';
  zh['Check in'] = '簽到';
  zh['Mini games'] = '小遊戲';
  zh['Daily'] = '每日';
  zh['Fishing'] = '釣魚';
  zh['Twenty seconds, three fish. Up to 15 points a run.'] = '二十秒、三條魚，每次最多 15 分。';
  zh['Daily quiz'] = '每日問答';
  zh['Five questions on pearls and tank care. 2 points each.'] = '五條關於珍珠與魚缸保養的題目，每題 2 分。';
  zh['No members on the board yet'] = '榜上暫時未有成員';
  zh['How points are earned: 20 for each duty you attend, 5 for a daily check-in, up to 15 in Fishing and 10 in the quiz, plus daily and weekly task rewards and any bonus award.'] = '積分來源：出席值日 +20、每日簽到 +5、釣魚最多 15 分、問答最多 10 分，另有每日／每週任務獎勵及加分獎項。';
  zh['Only the chairperson and teachers see this list. Every award shows who gave it and can be undone.'] = '只有主席及老師可見此清單。每筆加分都會顯示發出者並可撤銷。';
  zh['Link your student card first'] = '請先綁定學生卡';
  zh['Link your student card in “Class & student card” to check in and play.'] = '請在「班級與學生卡」綁定學生卡，即可簽到及玩遊戲。';
  zh['Earn 20 points to enter the ranking — check in or play a mini game today.'] = '賺取 20 分即可正式上榜 — 今日就簽到或玩個小遊戲。';
  zh['Every point on this board came from duty, check-ins, games or a bonus award.'] = '榜上每一分都來自值日、簽到、小遊戲或加分獎勵。';
  zh['Link your card first'] = '請先綁定學生卡';
  zh['No runs left today'] = '今日次數已用完';
  zh['Not played yet today'] = '今日尚未挑戰';
  zh['Move your pointer across the pond and click when a fish swims under the hook. Three points a catch, 20 seconds a run.'] = '移動游標，魚游到魚鉤下方時點擊。每釣到一條 3 分，每次 20 秒。';
  zh['Start fishing'] = '開始釣魚';
  zh['No fishing runs left today'] = '今日釣魚次數已用完';
  zh['No runs left today — come back tomorrow.'] = '今日次數已用完 — 明天再來。';
  zh['Great haul!'] = '大豐收！';
  zh['Nice work.'] = '表現不錯。';
  zh['Keep practising.'] = '繼續練習。';
  zh['Five questions, 2 points each. One attempt per day — check your answers before you submit.'] = '五條題目，每題 2 分。每日只可挑戰一次 — 提交前請先檢查答案。';
  zh['Submit answers'] = '提交答案';
  zh['Cancel'] = '取消';

  /* ---- daily / weekly tasks ---- */
  zh['Tasks'] = '任務';
  zh['Daily & weekly'] = '每日及每週';
  zh['Weekly'] = '每週';
  zh['Done'] = '已完成';
  zh['Completed'] = '已完成';
  zh['Link your student card to see tasks.'] = '綁定學生卡後即可查看任務。';
  zh['No tasks right now.'] = '暫無任務。';
  zh['Play one mini game'] = '完成一次小遊戲';
  zh['Clear one level'] = '通過一關';
  zh['Clear three levels'] = '通過三關';
  zh['Clear five levels'] = '通過五關';
  zh['Play 10 minutes of mini games'] = '遊玩小遊戲合共 10 分鐘';
  zh['Score 300 points in mini games'] = '小遊戲合共取得 300 分';
  zh['Complete one water change'] = '完成一次換水';
  zh['Level cleared!'] = '通關！';

  /* ---- coin shop ---- */
  zh['Coin shop'] = '金幣商店';
  zh['Spend the coins you earn from tasks and achievements. Balance:'] = '用任務同成就賺返嚟嘅金幣。餘額：';
  zh['Buy'] = '購買';
  zh['Equip'] = '裝備';
  zh['Equipped'] = '已裝備';
  zh['Purchased'] = '已購買';
  zh['Extra fishing run'] = '額外釣魚次數';
  zh['One more run in the pond today.'] = '今日可以再釣一次。';
  zh['Teal frame'] = '湖水綠頭像框';
  zh['A calm teal ring around your avatar.'] = '為頭像加上湖水綠光環。';
  zh['Gold frame'] = '金色頭像框';
  zh['A warm gold ring for the board.'] = '為榜上頭像加上金色光環。';
  zh['Pearl frame'] = '珍珠頭像框';
  zh['An iridescent pearl glow.'] = '珍珠般嘅虹彩光暈。';
  zh['Explorer'] = '探險家';
  zh['Shown next to your name on the board.'] = '顯示喺榜上你嘅名字旁邊。';
  zh['Pearl Keeper'] = '珍珠守護者';
  zh['For members who keep the tank running.'] = '送給一直照顧魚缸嘅成員。';
  zh['Custom badge'] = '自訂徽章';
  zh['Design your own badge, shown next to your name.'] = '自己設計徽章，顯示喺你名字旁邊。';
  zh['Design badge'] = '設計徽章';
  zh['My badge'] = '我的徽章';
  zh['Design the badge shown next to your name on the board.'] = '設計一個顯示喺榜上你名字旁邊嘅徽章。';
  zh['Icon'] = '圖示';
  zh['Colour'] = '顏色';
  zh['Save badge'] = '儲存徽章';
  zh['Your badge'] = '你的徽章';
  zh['Give your badge a name'] = '請輸入徽章名稱';

  /* ---- achievements ---- */
  zh['Achievements'] = '成就';
  zh['Link your student card to collect achievements.'] = '綁定學生卡後即可收集成就。';
  zh['First cast'] = '第一竿';
  zh['Play your first mini game'] = '完成第一次小遊戲';
  zh['Fisher'] = '釣魚達人';
  zh['Catch ten fish in total'] = '累計釣到十條魚';
  zh['Perfect quiz'] = '滿分問答';
  zh['Answer every question correctly'] = '全部題目答對';
  zh['Seven in a row'] = '連續七日';
  zh['Check in seven days in a row'] = '連續七日簽到';
  zh['Loyal member'] = '忠實成員';
  zh['Check in thirty times'] = '累計簽到三十次';
  zh['Water keeper'] = '換水先鋒';
  zh['Complete five water changes'] = '完成五次換水';
  zh['Task master'] = '任務高手';
  zh['Finish twenty tasks'] = '完成二十個任務';
  zh['Podium'] = '登上頒獎台';
  zh['Reach the top three of the board'] = '進入龍虎榜前三名';

  /* ---- account class + student card ---- */
  zh['Class & student card'] = '班級與學生卡';
  zh['Not available'] = '未能使用';
  zh['Box B is not connected — pump state is not available.'] = 'Box B 未連接，暫時讀取不到水泵狀態。';
  zh['Calendar sync'] = '日曆同步';
  zh['Import a Google Calendar export, download this plan as .ics, or subscribe to it from Google Calendar.'] = '可匯入 Google 日曆匯出檔、下載 .ics，或喺 Google 日曆訂閱呢個日程。';
  zh['Import .ics file'] = '匯入 .ics 檔案';
  zh['Import file'] = '匯入檔案';
  zh['Download .ics'] = '下載 .ics';
  zh['Copy subscribe link'] = '複製訂閱連結';
  zh['Year plan editor'] = '年度計劃編輯';
  zh['Add activity'] = '新增活動';
  zh['Activity added'] = '已新增活動';
  zh['Activity removed'] = '已刪除活動';
  zh['Nothing on this day'] = '這天沒有活動';
  zh['Choose an .ics file first'] = '請先選擇一個 .ics 檔案';
  zh['Remove this activity?'] = '要刪除這個活動嗎？';
  zh['Subscribe link copied'] = '已複製訂閱連結';
  zh['Sync'] = '同步';
  zh['Previous month'] = '上一個月';
  zh['Next month'] = '下一個月';
  zh['One-off events, meetings and maintenance days appear in the calendar and the ICS feed.'] = '一次性活動、會議同保養日會顯示喺日曆同 ICS 訂閱中。';
  zh['Link card'] = '綁定學生卡';
  zh['Link student cards'] = '綁定學生卡';
  zh['Scan a card with the reader or type the number, then press Enter. Students cannot link their own card.'] = '用讀卡器拍卡或直接輸入卡號，按 Enter 即完成。學生不可自行綁定。';
  zh['Class editing'] = '班級修改權限';
  zh['Allow students to edit their class details themselves'] = '允許學生自行修改班級資料';
  zh["When off, a student's change is saved as a request and a teacher must approve it."] = '關閉時，學生的修改會變成申請，需老師批准後才生效。';
  zh['Link a card'] = '綁定一張卡';
  zh['Card UID'] = '卡號';
  zh['Unlink card'] = '解除綁定';
  zh['Pending class change requests'] = '待批班級修改申請';
  zh['No pending requests'] = '暫無待批申請';
  zh['Currently linked'] = '目前綁定';
  zh['No card linked yet.'] = '尚未綁定學生卡';
  zh['Select an account first'] = '請先選擇帳戶';
  zh['Card linked'] = '已綁定卡';
  zh['Card unlinked'] = '已解除綁定';
  zh['Approve'] = '批准';
  zh['Reject'] = '拒絕';
  zh['Class change approved'] = '已批准班級修改';
  zh['Request rejected'] = '已拒絕申請';
  zh['Unlink this card from the account?'] = '要解除此帳戶的學生卡綁定嗎？';
  zh['Students may edit their class details'] = '學生可自行修改班級';
  zh['Class changes now need approval'] = '班級修改改為需要審批';
  zh['Not linked'] = '未綁定';
  zh['Your class change is waiting for a teacher to approve it.'] = '你的班級修改正等待老師批准。';
  zh['Changes are saved immediately.'] = '修改會即時生效。';
  zh['A change is sent to a teacher and only applies after approval.'] = '修改會送交老師，批准後才生效。';
  zh['Request sent — a teacher will approve it'] = '已提交申請，等待老師批准';
  zh['student'] = '學生';
  zh['card'] = '卡';
  zh['Class (optional)'] = '班別（可留空）';
  zh['Class no. (optional)'] = '班號（可留空）';
  zh['Linked student card (optional)'] = '連結學生卡（可留空）';
  zh['Linked student card'] = '連結學生卡';
  zh['Linked card UID'] = '連結卡號';
  zh['optional'] = '可留空';
  zh['Add your class details, or link a student card so the class and class number stay in sync. Every field can be left blank — a teacher may belong to a class too.'] = '填寫你的班級資料，或連結學生卡讓班別及班號自動同步。所有欄位均可留空 — 老師亦可能同時屬於某一班。';
  zh['Blank class fields fall back to the linked card, so updating the student register keeps your profile current.'] = '空白的班級欄位會自動採用已連結學生卡的資料，更新學生名冊即可同步。';
  zh['Class details saved'] = '已儲存班級資料';
  zh['e.g. 10234'] = '例如 10234';

  /* ---- Cloud drive：grid、顏色標籤、預覽、線上編輯器 ---- */
  zh['New document'] = '新文件';
  zh['Document title'] = '文件名稱';
  zh['Leave blank to use the template name'] = '留空則使用模板名稱';
  zh['Start from a template. Each one is saved as an editable Markdown file inside this drive.'] = '由模板開始，每份都會存成可編輯的 Markdown 檔案。';
  zh['Activity plan'] = '活動計劃';
  zh['Run sheet, supplies, risks'] = '流程、物資、風險';
  zh['Meeting minutes'] = '會議記錄';
  zh['Attendees, decisions, actions'] = '出席、決定、待辦';
  zh['Tank log'] = '魚缸日誌';
  zh['Daily readings and observations'] = '每日讀數與觀察';
  zh['Water change record'] = '換水紀錄';
  zh['Before and after parameters'] = '換水前後水質';
  zh['Equipment guide'] = '設備說明';
  zh['Steps, safety, troubleshooting'] = '步驟、安全、疑難排解';
  zh['Document created'] = '已建立文件';
  zh['Document saved'] = '已儲存文件';
  zh['Saved'] = '已儲存';
  zh['Loading preview…'] = '正在載入預覽…';
  zh['Preview is not available for this file type'] = '此檔案類型暫不支援預覽';
  zh['This document has no readable text'] = '此文件沒有可讀文字';
  zh['This spreadsheet cannot be read'] = '無法讀取此試算表';
  zh['This presentation cannot be read'] = '無法讀取此簡報';
  zh['No text on this slide'] = '此頁沒有文字';
  zh['Grid view'] = '格狀檢視';
  zh['List view'] = '清單檢視';
  zh['Label color'] = '顏色標籤';
  zh['Colour'] = '顏色';
  zh['Colours help members visually group folders at a glance.'] = '顏色可讓成員一眼分辨不同的資料夾。';
  zh['Colors help members visually group folders at a glance.'] = '顏色可讓成員一眼分辨不同的資料夾。';
  zh['No color'] = '不設顏色';
  zh['Color applied'] = '已套用顏色';
  zh['Color removed'] = '已移除顏色';
  zh['Text file'] = '文字檔';
  zh['Edit'] = '編輯';
  zh['Preview'] = '預覽';
  zh['Open in editor'] = '在編輯器開啟';

  /* ---- Society Dashboard (/society) ---- */
  zh['Society Dashboard'] = '學會看板';
  zh['Society sign in'] = '學會登入';
  zh['Society access'] = '學會登入';
  zh['Sign in to your society dashboard'] = '登入你的學會看板';
  zh['Managers use the account name issued when the application was approved. Students use their email address.'] = '管理員使用申請獲批時發出的帳戶名稱；學生使用電郵地址。';
  zh['Society manager'] = '學會管理員';
  zh['Account name'] = '帳戶名稱';
  zh['Your account name'] = '你的帳戶名稱';
  zh['you@example.com'] = 'you@example.com';
  zh['Open the public IoT platform'] = '開啟公開 IoT 平台';
  zh['Your society'] = '你的學會';
  zh['Public page'] = '公開頁面';
  zh['Last sign-in'] = '最後登入';
  zh['Add a student with an email address and a temporary password. They must choose a new password at first sign-in. Passwords can be reset but never viewed.'] = '以電郵及臨時密碼新增學生。學生首次登入時必須設定新密碼。密碼只可重設，永不顯示。';
  zh['Student name'] = '學生姓名';
  zh['Temporary password'] = '臨時密碼';
  zh['Leave blank to generate'] = '留空則自動產生';
  zh['Add student'] = '新增學生';
  zh['No students yet'] = '尚未有學生';
  zh['Enter your account name and password'] = '請輸入帳戶名稱及密碼';
  zh['New password must be at least 6 characters'] = '新密碼至少需要 6 個字元';
  zh['The two new passwords do not match'] = '兩次輸入的新密碼不一致';
  zh['Current password'] = '目前密碼';
  zh['New password'] = '新密碼';
  zh['Confirm new password'] = '確認新密碼';
  zh['Save password'] = '儲存密碼';
  zh['Choose a new password with at least 6 characters.'] = '請設定至少 6 個字元的新密碼。';
  zh['This account still uses a temporary password. Choose a new password to continue.'] = '此帳戶仍使用臨時密碼，請設定新密碼後繼續。';
  zh['Give this to the student now. It is not stored in a readable form, so it cannot be shown again.'] = '請立即把此密碼交給學生。系統不會保存可讀副本，之後無法再次顯示。';
  zh['Never'] = '從未';
  zh['Active'] = '使用中';
  zh['Reset password'] = '重設密碼';
  zh['Remove'] = '移除';
  zh['Student removed'] = '已移除學生';
  zh['Remove this student? Their dashboard access stops immediately.'] = '確定移除這位學生？其看板存取會即時失效。';
  zh['Reset this student password? The old password stops working immediately.'] = '確定重設這位學生的密碼？舊密碼會即時失效。';
  zh['Time range'] = '時間範圍';
  zh['Last 24 hours'] = '最近 24 小時';
  zh['Last 7 days'] = '最近 7 天';
  zh['All time'] = '全部時間';
  zh['Custom layout'] = '自訂版型';
  zh['Default layout'] = '預設版型';
  zh['No readings in the selected range.'] = '所選時間範圍內沒有讀數。';
  zh['No readings yet — this society has not pushed data.'] = '暫無讀數 — 此學會尚未上報數據。';
  zh['Copy'] = '複製';

  /* ---- ops console: society credentials ---- */
  zh['New credentials'] = '新憑證';
  zh['Copy these now — they will not be shown again.'] = '請立即複製，之後不再顯示。';
  zh['Copy credentials'] = '複製憑證';
  zh['Manager'] = '管理員';
  zh['Reset manager password'] = '重設管理員密碼';
  zh['Reset the society manager password? The old password stops working immediately.'] = '確定重設學會管理員密碼？舊密碼會即時失效。';
  zh['Manager password reset'] = '已重設管理員密碼';
  zh['Back to the main console'] = '返回主站';

  /* ---- fragments split by inline <b>/<code> tags (pages.js quality note) ---- */
  zh['Cells tinted'] = '儲存格染成';
  zh['red'] = '紅色';
  zh['fall outside the reference band;'] = '超出參考範圍；';
  zh['green'] = '綠色';
  zh['are in range. Transcribed from the tank record sheet.'] = '在範圍內。謄寫自魚缸記錄表。';

  /* ---- full-year activity seed titles (overview calendar) ---- */
  zh['Tank setup & cycling'] = '魚缸設定及養水';
  zh['Water-change workshop'] = '換水工作坊';
  zh['Mid-term equipment check'] = '中期器材檢查';
  zh['Open day · tank tours'] = '開放日 · 魚缸導賞';
  zh['Pearl harvest'] = '珍珠採收';
  zh['Member meeting'] = '會員會議';
  zh['Summer deep clean'] = '夏季深層清潔';
  zh['New term briefing'] = '新學期簡報';
  zh['Pearl cultivation expo'] = '珍珠養殖博覽';
  zh['Filter media replacement'] = '更換濾材';
  zh['Year-end gathering'] = '年末聚餐';

  /* ---- documents (Credit / Policy / Privacy) body fragments ---- */
  zh['Built with'] = '建構技術';
  zh['ESP32-S3 · ESP-IDF · LVGL 8.3 firmware'] = 'ESP32-S3 · ESP-IDF · LVGL 8.3 韌體';
  zh['A02YYUW ultrasonic level sensing · 125 kHz EM4100 cards'] = 'A02YYUW 超聲波液位感測 · 125 kHz EM4100 卡';
  zh['Google Apps Script + Google Sheets production data layer'] = 'Google Apps Script + Google Sheets 生產數據層';
  zh['Visual direction follows the society logo and the frosted-glass film on the 5/F tank room windows.'] = '視覺方向參考學會標誌及 5 樓魚缸房玻璃窗的磨砂貼膜。';
  zh['Operating rules'] = '操作規則';
  zh['Hardware interlocks — ultrasonic high-level cutoff and relay isolation — remain authoritative over any remote command.'] = '硬件連鎖 — 超聲波高液位截止及繼電器隔離 — 仍凌駕任何遙控指令。';
  zh['Refill is blocked whenever the water-level reading is invalid.'] = '每當水位讀數無效時，補水會被封鎖。';
  zh['Only chairperson and teacher accounts may edit the duty roster.'] = '只有主席及老師帳戶可編輯值日表。';
  zh['Water-quality suggestions are decision support, not a substitute for testing the water.'] = '水質建議屬決策輔助，不能代替實際測水。';
  zh['What is stored'] = '儲存內容';
  zh['Student name, class, class number, card UID, group and optional avatar'] = '學生姓名、班別、班號、卡號、組別及選擇性頭像';
  zh['Duty assignments and attendance outcomes'] = '值日編配及出席結果';
  zh['Weekly water readings and firmware upload history'] = '每週水質讀數及韌體上載紀錄';
  zh['What is not collected'] = '不收集內容';
  zh['No analytics, advertising or third-party trackers'] = '不設分析、廣告或第三方追蹤器';
  zh['No cookies, recordings or browser fingerprinting'] = '不設 Cookie、錄音或瀏覽器指紋辨識';
  zh['No real credentials or contact data'] = '不收集真實憑證或聯絡資料';

  /* ---- 帳號狀態 / 密碼可見 ---- */
  zh['Status'] = '狀態';
  zh['Copy'] = '複製';
  zh['Show'] = '顯示';
  zh['Created'] = '建立時間';
  zh['Last sign-in'] = '最近登入';
  zh['Create password'] = '建立密碼';
  zh['Password created — open Share to show or copy it'] = '密碼已建立 —— 開 Share 可顯示或複製。';
  zh['Hide'] = '隱藏';
  zh['Account created — click Show password to reveal it'] = '帳號已建立 —— 按「顯示密碼」才看到密碼。';
  zh['Show password'] = '顯示密碼';
  zh['This account only has a hashed password, so it cannot be shown. Use Reset password to set a new one.'] = '此帳號只存有不可逆的密碼雜湊，無法顯示；請用「Reset password」重設一組新密碼。';
  zh['Password ready'] = '密碼已就緒';
  zh['Password shown again — unchanged'] = '再次顯示，密碼未變';
  zh['This password stays the same — reopening Share shows the same code. The member must change it after the first sign-in.'] = '這組密碼固定不變，再次開 Share 會看到同一個；成員首次登入後必須自行更改。';
  zh['Same code every time. Ask the member to change it right after signing in.'] = '每次都是同一組密碼，請提醒成員登入後立即更改。';
  zh['Set a new password'] = '設定新密碼';
  zh['First sign-in: choose your own password before using the console.'] = '首次登入：請先設定自己的密碼，才可以使用控制台。';
  zh['You must change your password before continuing'] = '請先更改密碼才可繼續。';
  zh['Account created'] = '帳號已建立';

  /* ---- 帳號政策（主站提示） ---- */
  zh['Set your avatar'] = '設定你的頭像';
  zh['An administrator has asked you to choose a new avatar before continuing.'] = '管理員要求你先設定新頭像，才可繼續使用。';
  zh['Avatar changes are locked for this account — ask an administrator'] = '此帳戶的頭像已被管理員鎖定，請聯絡管理員。';
  zh['Avatar will be cleared when you save'] = '儲存後會清除頭像';

  /* ---- 副站：管理頁（ops.html） ---- */
  zh['Admin'] = '管理';
  zh['Admin console'] = '管理控制台';
  zh['Water change'] = '換水';
  zh['Checklist'] = '交收清單';
  zh['Manual readings'] = '手動讀數';
  zh['Debug log'] = '調試日誌';
  zh['Attendance'] = '出席';
  zh['Accounts'] = '帳號';
  zh['Sign in'] = '登入';
  zh['Sign out'] = '登出';
  zh['Email'] = '電郵';
  zh['Password'] = '密碼';
  zh['Water change & handover'] = '換水與交收';
  zh['Run the change on the Pi screen; this page shows status and history.'] = '換水流程在樹莓派屏幕操作；這裏查看狀態與歷史。';
  zh['Current status'] = '目前狀態';
  zh['remaining'] = '剩餘';
  zh['Started'] = '開始時間';
  zh['Extensions'] = '延長次數';
  zh['Operator'] = '操作人';
  zh['Pumps'] = '水泵';
  zh['Latest cross-check'] = '最近交收';
  zh['Water change history'] = '換水歷史';
  zh['Start'] = '開始';
  zh['End'] = '結束';
  zh['Status'] = '狀態';
  zh['Idle'] = '待機';
  zh['In progress'] = '換水中';
  zh['Awaiting handover'] = '待交收';
  zh['Completed'] = '完成';
  zh['Cancelled'] = '已取消';
  zh['items checked'] = '項已核對';
  zh['Checked at'] = '交收時間';
  zh['Failed'] = '不通過';
  zh['Checked by'] = '檢查人';
  zh['No records yet'] = '暫無記錄';
  zh['Handover checklist'] = '交收清單內容';
  zh['After a water change the Pi asks students to check each item. Edit them here.'] = '換水結束後，屏幕會逐項抽取同學核對。此處修改題目。';
  zh['+ Add item'] = '+ 新增項目';
  zh['Item name'] = '項目名稱';
  zh['Hint shown to students'] = '提示（給同學看的細節）';
  zh['Not configured yet'] = '尚未設定';
  zh['Restore defaults'] = '還原預設';
  zh['Drag to reorder'] = '拖曳排序';
  zh['Order updated — remember to save'] = '已更新順序，記得儲存';
  zh['Keep holding and drag to reorder'] = '繼續按住並拖動排序';
  zh['Save'] = '儲存';
  zh['Saved'] = '已儲存';
  zh['Save failed'] = '儲存失敗';
  zh['Maximum 12 items'] = '最多 12 項';
  zh['At least one item is required'] = '至少要有一項';
  zh['Restored — remember to save'] = '已還原，記得按儲存';
  zh['Reagent results typed on the Pi screen, newest first.'] = '由老師在觸控屏幕輸入的試劑測試結果，最新在前。';
  zh['Refresh'] = '重新整理';
  zh['All'] = '全部';
  zh['Time'] = '時間';
  zh['Metric'] = '項目';
  zh['Value'] = '數值';
  zh['Entered by'] = '輸入人';
  zh['Note'] = '備註';
  zh['No readings yet'] = '暫無讀數';
  zh['Messages from the Pi debug page and device events.'] = '由屏幕調試頁面發送的訊息，以及裝置事件。';
  zh['No logs yet'] = '暫無日誌';
  zh["Today's attendance"] = '今日出席';
  zh['Absent students are skipped by the cross-check draw.'] = '標記缺席的同學不會被抽中做 cross-check。';
  zh['Present'] = '出席';
  zh['Absent'] = '缺席';
  zh['No students imported'] = '尚未匯入學生';
  zh['Load failed'] = '載入失敗';
  zh['Update failed'] = '更新失敗';
  zh['Create accounts, assign roles and control avatars.'] = '建立帳號、分配權限、管理頭像。';
  zh['+ New account'] = '+ 新增帳號';
  zh['Name'] = '姓名';
  zh['Role'] = '權限';
  zh['Avatar rule'] = '頭像規則';
  zh['Actions'] = '操作';
  zh['Built-in'] = '內建';
  zh['Edit'] = '編輯';
  zh['Remove'] = '刪除';
  zh['Reset password'] = '重設密碼';
  zh['New account'] = '新增帳號';
  zh['Edit account'] = '編輯帳號';
  zh['Initial password'] = '初始密碼';
  zh['New password'] = '新密碼';
  zh['Confirm new password'] = '確認新密碼';
  zh['Current password'] = '目前密碼';
  zh['My password'] = '我的密碼';
  zh['Update password'] = '更新密碼';
  zh['Members may change their own avatar'] = '允許用戶自行修改頭像';
  zh['Locked — only an administrator can change it'] = '禁止修改 — 只有管理員可改';
  zh['Force this member to set a new avatar'] = '強制此用戶下次登入更換頭像';
  zh['Clear avatar'] = '清除頭像';
  zh['Clear the avatar to force a new one on next sign-in.'] = '清除頭像後，該用戶下次登入必須重新上載。';
  zh['Self-service'] = '可自行修改';
  zh['Locked'] = '已鎖定';
  zh['Must change'] = '待更換';
  zh['No avatar'] = '無頭像';
  zh['No accounts yet'] = '尚未建立帳號';
  zh['Share'] = '分享';
  zh['Share account'] = '分享帳號';
  zh['Login address'] = '登入網址';
  zh['Copy link'] = '複製連結';
  zh['Copy invite'] = '複製邀請內容';
  zh['Issue temporary password'] = '產生臨時密碼';
  zh['Temporary password issued'] = '已產生臨時密碼';
  zh['Passwords are stored hashed, so the current one cannot be displayed. Issue a temporary password to hand over.'] = '密碼以雜湊保存，無法顯示原密碼。需要交收時，可為此帳號產生一個臨時密碼。';
  zh['Shown only once. Every signed-in device for this account has been signed out.'] = '只顯示一次。此帳號所有已登入的裝置已被登出。';
  zh['Copied'] = '已複製';
  zh['Copy failed — select the text manually'] = '複製失敗，請手動選取文字';
  zh['Pearl Cultivation Society · account details'] = 'Pearl Cultivation Society · 帳號登入資料';
  zh['Sign in, then change your password from the avatar menu.'] = '登入後請由右上角頭像選單更改密碼。';
  zh['Delete this account?'] = '確定刪除此帳號？';
  zh['Account created'] = '帳號已建立';
  zh['Account updated'] = '帳號已更新';
  zh['Account removed'] = '帳號已刪除';
  zh['Password updated'] = '密碼已更新';
  zh['Password reset — that account must sign in again'] = '密碼已重設，該帳號需重新登入';
  zh['Passwords do not match'] = '兩次輸入的密碼不一致';
  zh['Password must be at least 6 characters'] = '密碼至少 6 個字元';
  zh['Accounts are issued by the system administrator'] = '帳號由系統管理員發出';
  zh['Enter a valid email address'] = '請輸入有效的電郵地址';
  zh['Name is required'] = '請輸入姓名';
  zh['Initial password must be at least 6 characters'] = '初始密碼至少 6 個字元';
  zh['An account with this email already exists'] = '此電郵已有帳號';
  zh['Account not found'] = '找不到帳號';
  zh['Incorrect email or password'] = '電郵或密碼不正確';
  zh['The built-in administrator stays a teacher'] = '內建管理員必須保持老師權限';
  zh['The built-in administrator cannot be removed'] = '內建管理員不可刪除';
  zh['The built-in administrator name comes from ADMIN_NAME'] = '內建管理員姓名由 ADMIN_NAME 決定';
  zh['Keep at least one teacher account'] = '至少要保留一個老師帳號';
  zh['You cannot remove your own account'] = '不可刪除自己的帳號';
  zh['Only a teacher account can create accounts'] = '只有老師帳戶可建立帳號';
  zh['Only a teacher account can edit accounts'] = '只有老師帳戶可編輯帳號';
  zh['Only a teacher account can remove accounts'] = '只有老師帳戶可刪除帳號';
  zh['Only a teacher account can list accounts'] = '只有老師帳戶可查看帳號';
  zh['Only a teacher account can reset passwords'] = '只有老師帳戶可重設密碼';
  zh['Account limit reached (50)'] = '帳號數目已達上限（50）';
  zh['Unknown role'] = '未知的權限';
  zh['Avatar must be an image upload'] = '頭像必須是上載的圖片';
  zh['Avatar is too large (max 400 KB encoded)'] = '頭像過大（編碼後上限 400 KB）';
  zh['Avatar changes are locked for this account - ask an administrator'] = '此帳戶的頭像已被管理員鎖定，請聯絡管理員。';

  /* ---- 品牌與開放平台 ---- */
  zh['Pearl Cultivation Society — Control Console'] = 'Pearl Cultivation Society — 控制台';
  zh['Pearl Cultivation Society — Admin'] = 'Pearl Cultivation Society — 管理頁';
  zh['Pearl Cultivation Society — Page not found'] = 'Pearl Cultivation Society — 找不到頁面';
  zh['IoT Open Platform — Pearl Cultivation Society'] = 'IoT Open Platform — Pearl Cultivation Society';
  zh['Powered by Pearl Cultivation Society'] = '由 Pearl Cultivation Society 提供';
  zh['Other societies push water-quality readings here; we store them and render a dashboard you can share. No server of your own.'] = '其他學會把水質讀數推到這裏，我們代為儲存並產生可分享的看板，毋須自設伺服器。';
  zh['Applications are reviewed by the platform team. You will receive an application code to check the status later.'] = '申請由平台團隊審核。你會收到申請編號，之後可查詢狀態。';

  /* ---- 嵌入建構器 ---- */
  zh['Build your embed'] = '自訂嵌入看板';
  zh['Add widgets, drag to reorder, then copy the iframe code.'] = '加入組件、拖曳排序，然後複製 iframe 代碼。';
  zh['Card title'] = '卡片標題';
  zh['Theme'] = '主題';
  zh['Light'] = '淺色';
  zh['Dark'] = '深色';
  zh['Height'] = '高度';
  zh['Density'] = '密度';
  zh['Cozy'] = '舒適';
  zh['Compact'] = '緊湊';
  zh['Add a widget'] = '加入組件';
  zh['Number'] = '數字';
  zh['Gauge'] = '儀錶';
  zh['Chart'] = '圖表';
  zh['Table'] = '表格';
  zh['Status'] = '狀態';
  zh['Image'] = '圖片';
  zh['Text'] = '文字';
  zh['Drag a row to reorder. Each widget can be a quarter, third, half or full width.'] = '拖曳列可排序；每個組件可設四分之一、三分之一、一半或全寬。';
  zh['Copy embed code'] = '複製嵌入代碼';
  zh['Open preview'] = '開啟預覽';
  zh['Metric'] = '指標';
  zh['Rows'] = '列數';
  zh['rows'] = '列';
  zh['Image URL'] = '圖片網址';
  zh['Caption'] = '說明';
  zh['Your text'] = '文字內容';
  zh['Width'] = '寬度';
  zh['Quarter'] = '四分之一';
  zh['Third'] = '三分之一';
  zh['Half'] = '一半';
  zh['Full'] = '全寬';
  zh['Remove'] = '移除';
  zh['No widgets yet — add one above.'] = '尚未加入組件 — 請從上方新增。';
  zh['Copied'] = '已複製';
  zh['Copy this code'] = '請複製以下代碼';

  /* ---- 嵌入看板 ---- */
  zh['Just now'] = '剛剛';
  zh['hours ago'] = '小時前';
  zh['days ago'] = '天前';
  zh['Not enough readings yet'] = '讀數不足，暫時無法繪圖';
  zh['Recent readings'] = '最近讀數';
  zh['Station'] = '站點';
  zh['Latest'] = '最新';
  zh['Add an image URL'] = '請輸入圖片網址';
  zh['This embed is missing its society.'] = '此嵌入缺少學會參數。';

  /* ---- 看板編輯器 ---- */
  zh['API docs'] = 'API 文件';
  zh['Dashboard editor'] = '看板編輯器';
  zh['Add widgets, drag to reorder, then save the layout or copy the iframe code.'] = '加入組件、拖曳排序，然後儲存版型或複製 iframe 代碼。';
  zh['Edit dashboard'] = '編輯看板';
  zh['Publish'] = '發佈';
  zh['Save to dashboard'] = '儲存到看板';
  zh['Reset layout'] = '重設版型';
  zh['The API key you received with your dashboard slug is needed to save. It stays in this browser tab only.'] = '儲存需要申請時取得的 API 金鑰，金鑰只保留在目前瀏覽器分頁。';
  zh['Paste the API key you received with your dashboard slug.'] = '請貼上申請時取得的 API 金鑰。';
  zh['Layout saved. The public dashboard and /embed now use it.'] = '版型已儲存，公開看板及 /embed 會即時採用。';
  zh['Layout reset to the default arrangement.'] = '已重設為預設版型。';
  zh['Custom layout'] = '自訂版型';
  zh['Default layout'] = '預設版型';
  zh['Open platform'] = '開放平台';
  zh['Example'] = '範例';

  /* ---- API 文件頁 ---- */
  zh['API reference'] = 'API 參考';
  zh['Quick start'] = '快速開始';
  zh['Ingest'] = '上報數據';
  zh['Ingest readings'] = '上報讀數';
  zh['Layout'] = '版型';
  zh['Dashboard layout'] = '看板版型';
  zh['Public read'] = '公開讀取';
  zh['Authentication'] = '身份驗證';
  zh['Read back'] = '讀回數據';
  zh['Errors and limits'] = '錯誤與限制';
  zh['On this page'] = '本頁內容';
  zh['Changelog'] = '更新記錄';
  zh['Base URL'] = '基礎網址';
  zh['Version'] = '版本';
  zh['Format'] = '格式';
  zh['Timezone'] = '時區';
  zh['What you can do'] = '可以做什麼';
  zh['Write (API key)'] = '寫入（需 API 金鑰）';
  zh['Read (public)'] = '讀取（公開）';
  zh['Apply (public)'] = '申請（公開）';
  zh['Widget types'] = '組件類型';
  zh['Example layout'] = '版型範例';
  zh['Drag a widget to move it, drag its corner to resize, then publish.'] = '拖曳組件可移動、拖右下角可調整寬度，完成後按儲存。';
  zh['Undo'] = '復原';
  zh['Unsaved'] = '未儲存';
  zh['Card'] = '卡片';
  zh['Title'] = '標題';
  zh['Drag to move'] = '拖曳移動';
  zh['Move earlier'] = '向前移';
  zh['Move later'] = '向後移';
  zh['Select a widget on the canvas to change it.'] = '在畫布上點選組件即可修改。';
  zh['Widget settings'] = '組件設定';
  zh['Remove widget'] = '移除組件';
  zh['Add a widget to start.'] = '先加入一個組件。';
  zh['Every widget can be a quarter, third, half or full width. Click one to change its settings.'] = '每個組件可設為四分一、三分一、一半或全寬；點選即可修改設定。';
  zh['Embed code'] = '嵌入代碼';
  zh['Dashboard editor'] = '看板編輯器';

  /* ================================================================== */

  function getLocale() {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'zh' ? 'zh' : 'en';
    } catch { return 'en'; }
  }

  function translatePhrase(text) {
    if (text === null || text === undefined) return text;
    if (getLocale() !== 'zh') return text;
    const s = String(text);
    if (Object.prototype.hasOwnProperty.call(zh, s)) return zh[s];
    for (const p of patterns) {
      if (!p) continue;
      p.re.lastIndex = 0;
      if (p.re.test(s)) {
        return typeof p.out === 'function' ? s.replace(p.re, p.out) : s.replace(p.re, p.out);
      }
    }
    return s;
  }

  /* User-entered names may carry "English | 中文"; pick the part for the current locale. */
  function localizeName(text) {
    if (text === null || text === undefined) return text;
    const s = String(text);
    const i = s.indexOf('|');
    if (i < 0) return s;
    const en = s.slice(0, i).trim();
    const zhPart = s.slice(i + 1).trim();
    if (getLocale() === 'zh') return zhPart || en || s;
    return en || zhPart || s;
  }

  /* Walk a root and translate every text node + labelled attribute. */
  function translateDom(root) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        const tag = p.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'INPUT') {
          return NodeFilter.FILTER_REJECT;
        }
        if (p.isContentEditable) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    for (const node of nodes) {
      const raw = node.nodeValue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const translated = translatePhrase(trimmed);
      if (translated !== trimmed) {
        const lead = /^\s*/.exec(raw)[0];
        const trail = /\s*$/.exec(raw)[0];
        node.nodeValue = lead + translated + trail;
      }
    }
    const attrs = ['placeholder', 'title', 'aria-label'];
    root.querySelectorAll('[placeholder],[title],[aria-label]').forEach((el) => {
      for (const attr of attrs) {
        const v = el.getAttribute(attr);
        if (v) {
          const tv = translatePhrase(v);
          if (tv !== v) el.setAttribute(attr, tv);
        }
      }
    });
    /* Bilingual user names: data-bi18n-name holds the raw "en | 中文" source. */
    root.querySelectorAll('[data-bi18n-name]').forEach((el) => {
      const next = localizeName(el.getAttribute('data-bi18n-name') || '');
      if (el.textContent !== next) el.textContent = next;
    });
    root.querySelectorAll('[data-bi18n-title]').forEach((el) => {
      const next = localizeName(el.getAttribute('data-bi18n-title') || '');
      if (el.getAttribute('title') !== next) el.setAttribute('title', next);
    });
  }

  /* Restore static chrome from data-i18n source attributes, then translate. */
  function applyStatic() {
    const locale = getLocale();
    document.documentElement.lang = locale === 'zh' ? 'zh-Hant' : 'en';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = translatePhrase(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.setAttribute('placeholder', translatePhrase(el.getAttribute('data-i18n-placeholder')));
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      el.setAttribute('title', translatePhrase(el.getAttribute('data-i18n-title')));
    });
    document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
      el.setAttribute('aria-label', translatePhrase(el.getAttribute('data-i18n-aria-label')));
    });
    if (window.__pearlOriginalTitle) {
      document.title = translatePhrase(window.__pearlOriginalTitle);
    }
    translateDom(document.body);
  }

  function setLocale(locale) {
    const next = locale === 'zh' ? 'zh' : 'en';
    try { localStorage.setItem(STORAGE_KEY, next); } catch {}
    document.documentElement.lang = next === 'zh' ? 'zh-Hant' : 'en';
    applyStatic();
    window.dispatchEvent(new CustomEvent('localechange', { detail: { locale: next } }));
  }

  /*
   * 主站（控制台）與副站（管理頁）同源，共用 localStorage['pearl.locale']。
   * 任何一邊切換語言，另一邊收到 storage 事件即時跟隨，毋須重新載入。
   */
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    const next = event.newValue === 'zh' ? 'zh' : 'en';
    document.documentElement.lang = next === 'zh' ? 'zh-Hant' : 'en';
    applyStatic();
    window.dispatchEvent(new CustomEvent('localechange', { detail: { locale: next } }));
  });

  /* Debounced DOM observer: translate anything inserted/changed later. */
  let observer = null;
  let pending = false;
  function scheduleTranslate() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      const view = document.getElementById('view');
      const modal = document.getElementById('modal');
      if (view) translateDom(view);
      if (modal && !modal.classList.contains('hidden')) translateDom(modal);
    });
  }
  function startObserver() {
    if (observer) return;
    observer = new MutationObserver(() => scheduleTranslate());
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  /* Expose globals for manual use (t() alias, explicit calls). */
  window.t = translatePhrase;
  window.getLocale = getLocale;
  window.setLocale = setLocale;
  window.applyI18n = applyStatic;
  window.translatePhrase = translatePhrase;
  window.localizeName = localizeName;
  window.translateDom = translateDom;

  /* Language toggle button in the top bar. */
  function syncToggle() {
    const btn = document.getElementById('langToggle');
    if (!btn) return;
    btn.textContent = getLocale() === 'zh' ? 'English' : '繁體中文';
    btn.setAttribute('aria-label', getLocale() === 'zh' ? 'Switch to English' : '切換至繁體中文');
  }
  function bindToggle() {
    const btn = document.getElementById('langToggle');
    if (!btn || btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => setLocale(getLocale() === 'zh' ? 'en' : 'zh'));
  }
  window.addEventListener('localechange', syncToggle);

  /* Init: capture original title, apply saved locale, start observer. */
  window.__pearlOriginalTitle = document.title;
  applyStatic();
  startObserver();
  syncToggle();
  bindToggle();
  /* The toggle may render after this script (it is in the static DOM, so it
     is already present); re-bind on next tick just in case. */
  setTimeout(() => { syncToggle(); bindToggle(); }, 0);
})();
