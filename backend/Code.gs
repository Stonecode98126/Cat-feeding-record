// 花花餵食記錄 - Apps Script 後端
// 欄位：寫入時間 | 貓咪 | 餵食者 | 餵食時間 | 份量(匙) | 狀態 | 備註 | 食物種類 | 間隔(小時)
// 「食物種類」是新加在最後面的欄位，原有的七欄與舊資料都不用動；舊資料沒填的一律當作貓糧。
// 「間隔(小時)」在 I 欄：每一筆與「餵食時間」上一筆相差幾小時，由程式自動計算，不用手填。
// 修改後要到「部署 → 管理部署作業 → 編輯 → 新版本」重新部署，網址才會跑新的程式。

const SHEET_NAME = '餵食記錄';
const HEADERS = ['寫入時間', '貓咪', '餵食者', '餵食時間', '份量(匙)', '狀態', '備註', '食物種類', '間隔(小時)'];
const INTERVAL_COL = 9;   // I 欄
const FEEDERS = ['爸爸', '媽媽', '睿睿', '葳葳'];
const AMOUNTS = [1, 2, 3];                       // 貓糧幾匙
const FOODS = ['貓糧', '罐罐', '貓糧+罐罐'];      // 罐罐固定一罐，不記數量
const DEFAULT_FOOD = '貓糧';
const STATUSES = ['食慾良好', '正常吃完', '挑食/剩食', '食慾不佳'];
const RECENT_COUNT = 5;   // 「最近五筆」的筆數
const SCAN_ROWS = 300;    // 只讀最後這麼多列，試算表變長也不會變慢
const INTERVAL_COUNT = 16; // 曲線圖畫最近幾次間隔

// 讀取：上一餐、最近五筆、今日統計
function doGet(e) {
  try {
    return json(Object.assign({ ok: true }, summary_(getSheet_())));
  } catch (err) {
    return json({ ok: false, error: String(err.message || err) });
  }
}

// 寫入一筆餵食記錄
function doPost(e) {
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    lock.waitLock(10000);
    locked = true;
    const d = JSON.parse(e.postData.contents);

    if (FEEDERS.indexOf(d.feeder) === -1) throw new Error('餵食者不在名單內');
    const food = d.food || DEFAULT_FOOD;
    if (FOODS.indexOf(food) === -1) throw new Error('食物種類不在選項內');
    // 只吃罐罐不記匙數；有貓糧就必須是 1、2、3 匙
    const amount = food === '罐罐' ? 0 : Number(d.amount);
    if (food !== '罐罐' && AMOUNTS.indexOf(amount) === -1) throw new Error('貓糧份量不在選項內');
    if (STATUSES.indexOf(d.catStatus) === -1) throw new Error('狀態不在選項內');
    const t = new Date(Number(d.feedTime));
    if (isNaN(t.getTime())) throw new Error('餵食時間格式錯誤');
    if (t.getTime() > Date.now() + 5 * 60000) throw new Error('餵食時間不能晚於現在');

    const catName = String(d.catName || '花花').trim().slice(0, 10) || '花花';
    const note = String(d.note || '').trim().slice(0, 30);

    const sheet = getSheet_();

    // 同一人、同食物、同份量、餵食時間相差 1 分鐘內 → 視為重複送出，不再寫入
    const last = getRecords_(sheet)[0];
    const isDup = !!last && last.feeder === d.feeder && last.food === food && last.amount === amount &&
      Math.abs(last.time - t.getTime()) < 60000;

    if (!isDup) {
      sheet.appendRow([new Date(), catName, d.feeder, t, food === '罐罐' ? '' : amount, d.catStatus, note, food]);
      updateIntervals_(sheet); // 重算 I 欄：補登舊時間時，前後兩筆的間隔都會跟著更新
      SpreadsheetApp.flush();
    }

    return json(Object.assign({ ok: true, duplicate: isDup }, summary_(sheet)));
  } catch (err) {
    return json({ ok: false, error: String(err.message || err) });
  } finally {
    if (locked) lock.releaseLock();
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// 找記錄用的工作表：先找名稱，再找第一格是「寫入時間」的工作表，都沒有才新建
function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    const sheets = ss.getSheets();
    for (let i = 0; i < sheets.length; i++) {
      if (sheets[i].getLastRow() > 0 &&
          String(sheets[i].getRange(1, 1).getValue()).trim() === HEADERS[0]) {
        sheet = sheets[i];
        break;
      }
    }
  }
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
  }
  // 舊試算表欄位較少：補上後來新增的欄位標題（H「食物種類」、I「間隔(小時)」）
  if (sheet.getMaxColumns() < HEADERS.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), HEADERS.length - sheet.getMaxColumns());
  }
  for (let c = 8; c <= HEADERS.length; c++) {
    const cell = sheet.getRange(1, c);
    if (!String(cell.getValue()).trim()) cell.setValue(HEADERS[c - 1]);
  }
  return sheet;
}

// 前端需要的資料：上一餐、最近五筆、今日統計、兩餐間隔、試算表網址
function summary_(sheet) {
  const records = getRecords_(sheet);
  return {
    last: records[0] || null,
    recent: records.slice(0, RECENT_COUNT),
    today: getToday_(records),
    intervals: getIntervals_(records, INTERVAL_COUNT),
    sheetUrl: sheet.getParent().getUrl() + '#gid=' + sheet.getSheetId() // 網頁上「編修」按鈕要打開的試算表
  };
}

// 依「餵食時間」由新到舊排列；略過時間在未來的記錄
function getRecords_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const take = Math.min(lastRow - 1, SCAN_ROWS);
  const rows = sheet.getRange(lastRow - take + 1, 1, take, HEADERS.length).getValues();
  const limit = Date.now() + 5 * 60000;
  const list = [];
  rows.forEach(function (r) {
    const t = toTime_(r[3]) || toTime_(r[0]); // 餵食時間讀不到就改用寫入時間
    const amount = Number(r[4]);
    if (t && t <= limit && String(r[2]).trim() && !isNaN(amount)) {
      list.push({
        time: t,
        feeder: String(r[2]).trim(),
        amount: amount,
        food: FOODS.indexOf(String(r[7]).trim()) !== -1 ? String(r[7]).trim() : DEFAULT_FOOD,
        status: String(r[5] || '').trim(),
        note: String(r[6] || '').trim()
      });
    }
  });
  list.sort(function (a, b) { return b.time - a.time; });
  return list;
}

// 曲線圖用：最近 n 次「這一餐距離上一餐幾小時」，由舊到新排列
function getIntervals_(records, n) {
  const out = [];
  for (let i = 0; i < records.length - 1 && out.length < n; i++) {
    out.push({
      time: records[i].time,
      hours: Math.round((records[i].time - records[i + 1].time) / 36000) / 100,
      feeder: records[i].feeder
    });
  }
  return out.reverse();
}

// 重算整欄 I「間隔(小時)」：依餵食時間排序，每一筆減去前一筆；最早的一筆留白
function updateIntervals_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const rows = sheet.getRange(2, 1, lastRow - 1, 5).getValues();   // A～E 欄
  const limit = Date.now() + 5 * 60000;
  const items = [];
  rows.forEach(function (r, i) {
    const t = toTime_(r[3]) || toTime_(r[0]);
    // 與 getRecords_ 相同的條件，網頁上的曲線與 I 欄才會一致
    if (t && t <= limit && String(r[2]).trim() && !isNaN(Number(r[4]))) items.push({ row: i, t: t });
  });
  items.sort(function (a, b) { return a.t - b.t || a.row - b.row; });
  const values = rows.map(function () { return ['']; });
  for (let k = 1; k < items.length; k++) {
    values[items[k].row][0] = Math.round((items[k].t - items[k - 1].t) / 36000) / 100;
  }
  const range = sheet.getRange(2, INTERVAL_COL, lastRow - 1, 1);
  range.setNumberFormat('0.00');
  range.setValues(values);
}

// 手動補算：第一次換上這份程式後，在編輯器上方選「rebuildIntervals」按執行，舊資料的 I 欄就會補齊
function rebuildIntervals() {
  updateIntervals_(getSheet_());
}

// 在試算表裡手動改了 A～E 欄（時間、餵食者、份量），I 欄自動重算
function onEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  const isLog = sheet.getName() === SHEET_NAME ||
    String(sheet.getRange(1, 1).getValue()).trim() === HEADERS[0];
  if (!isLog || e.range.getRow() < 2 && e.range.getLastRow() < 2) return;
  if (e.range.getColumn() > 5) return;
  updateIntervals_(sheet);
}

// 試算表上方加一個選單，刪除整列之後可以手動重算
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('花花')
    .addItem('重新計算間隔（I 欄）', 'rebuildIntervals')
    .addToUi();
}

// 今天（以專案時區的日期為準）一共餵了幾匙貓糧、幾餐、有沒有吃罐罐
function getToday_(records) {
  const tz = Session.getScriptTimeZone();
  const dayKey = function (ms) { return Utilities.formatDate(new Date(ms), tz, 'yyyy-MM-dd'); };
  const today = dayKey(Date.now());
  let total = 0, count = 0, can = 0;
  records.forEach(function (r) {
    if (dayKey(r.time) === today) {
      total += r.amount;
      count++;
      if (r.food !== DEFAULT_FOOD) can++;
    }
  });
  return {
    date: Utilities.formatDate(new Date(), tz, 'M/d'),
    total: Math.round(total * 10) / 10,
    count: count,
    can: can // 今天有罐罐的餐數（罐罐不算進匙數）
  };
}

// 接受：日期儲存格、毫秒數字、「2026/10/25 下午 11:58:00」這類文字
// （刻意不用正規表示式，避免貼上時符號跑掉）
function toTime_(v) {
  if (v && typeof v.getTime === 'function') {
    const t = v.getTime();
    return isNaN(t) ? 0 : t;
  }
  if (typeof v === 'number') return v > 1e12 ? v : 0;
  if (typeof v !== 'string') return 0;

  const s = v.trim();
  if (!s) return 0;
  const upper = s.toUpperCase();
  const isPM = s.indexOf('下午') !== -1 || upper.indexOf('PM') !== -1;
  const isAM = s.indexOf('上午') !== -1 || upper.indexOf('AM') !== -1;

  // 把連續的數字一組一組取出來：年、月、日、時、分、秒
  const nums = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (ch >= '0' && ch <= '9') {
      cur += ch;
    } else if (cur) {
      nums.push(Number(cur));
      cur = '';
    }
  }
  if (cur) nums.push(Number(cur));
  if (nums.length < 3 || nums[0] < 2000) return 0;

  let hour = nums.length > 3 ? nums[3] : 0;
  if (isPM && hour < 12) hour += 12;
  if (isAM && hour === 12) hour = 0;

  const d = new Date(nums[0], nums[1] - 1, nums[2], hour, nums[4] || 0, nums[5] || 0);
  const t = d.getTime();
  return isNaN(t) ? 0 : t;
}
