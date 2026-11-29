/**
 * AOI 自己分析ゲーム【参加者用】（MKイベントで高校生がスマホで使う）
 *
 * 正本：aoi-marketing/apps-script/self-analysis/participant/（README参照）
 * デプロイ：次のユーザーとして実行＝自分（yuyama@aoaoi.jp）／アクセス＝全員（ログイン不要）
 * 参加者のURL：…/exec?event=イベントID（ファシリテーター用アプリの「イベント」で作り、受付中にしたものだけ回答できる）
 *
 * ⚠ 誰でも呼べる関数なので、ここに置くのは「受付中イベントへの回答の追記」と「進行の記録」だけ。
 *   読み出し（回答・メールアドレス・集計）は一切しない。集計はファシリテーター用アプリ（ドメイン内のみ）で行う。
 */

// ファシリテーター用アプリの setupSheets() を実行したあと、ログに出るIDをここに入れて clasp push する
const SPREADSHEET_ID = '1jZ28whwcIqBqoEy5uaF3xdaQhTBYYnGauo09G8eus0k';

const SHEETS = { event: 'イベント', resp: '回答', prog: '進行' };
const VIEWPORT = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no';
const RE_EVENT_ID = /^[A-Za-z0-9_-]{1,32}$/;
const RE_CLIENT_ID = /^[A-Za-z0-9]{16,40}$/;
const RE_EMAIL = /^[^\s@<>()"',;:]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const VALID_STEPS = ['1', '2', '3', 'done'];
const LIMITS = { keywords: 40, keyword: 30, verb: 20, sentence: 80, desired: 40, email: 120 };

/* ==========================================================================
   Webアプリの入口
   ========================================================================== */
function doGet(e) {
  const raw = String((e && e.parameter && e.parameter.event) || '').trim();
  const t = HtmlService.createTemplateFromFile('index');
  t.eventId = RE_EVENT_ID.test(raw) ? raw : '';
  return t.evaluate()
    .setTitle('AOI 自己分析ゲーム')
    .addMetaTag('viewport', VIEWPORT);
}

function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/* ==========================================================================
   フロントから呼ぶ関数（google.script.run）
   ========================================================================== */

/** 開いたとき：イベントが受付中か（イベント名だけ返す） */
function getEventInfo(eventId) {
  const ev = findEvent_(String(eventId || ''));
  if (!ev) return { ok: false, reason: 'NOT_FOUND' };
  if (!ev.isOpen) return { ok: false, reason: 'CLOSED', name: ev.name };
  return { ok: true, name: ev.name };
}

/** 各STEPに入ったとき：ファシリテーター画面の進捗用（中身は送らない） */
function reportProgress(eventId, clientId, step) {
  eventId = String(eventId || '');
  clientId = String(clientId || '');
  step = String(step || '');
  if (!RE_EVENT_ID.test(eventId) || !RE_CLIENT_ID.test(clientId) || VALID_STEPS.indexOf(step) === -1) {
    throw new Error('BAD_REQUEST');
  }
  const ev = findEvent_(eventId);
  if (!ev || !ev.isOpen) return { status: 'closed' };
  withLock_(() => sheet_(SHEETS.prog).appendRow([new Date(), eventId, clientId, step]));
  return { status: 'ok' };
}

/** 完了して送信：回答を1行追記（同じ端末からの二重送信は1件として扱う） */
function submitWork(p) {
  p = p || {};
  const eventId = String(p.eventId || '');
  const clientId = String(p.clientId || '');
  if (!RE_EVENT_ID.test(eventId) || !RE_CLIENT_ID.test(clientId)) throw new Error('BAD_REQUEST');

  const ev = findEvent_(eventId);
  if (!ev) throw new Error('EVENT_NOT_FOUND');
  if (!ev.isOpen) throw new Error('EVENT_CLOSED');

  if (p.consent !== true) throw new Error('NO_CONSENT');
  const email = String(p.email || '').trim();
  if (email.length > LIMITS.email || !RE_EMAIL.test(email)) throw new Error('BAD_EMAIL');

  const keywords = (Array.isArray(p.keywords) ? p.keywords : [])
    .map(k => String(k || '').trim()).filter(Boolean);
  if (keywords.length < 3 || keywords.length > LIMITS.keywords) throw new Error('BAD_REQUEST');
  if (keywords.some(k => k.length > LIMITS.keyword)) throw new Error('BAD_REQUEST');

  const entries = Array.isArray(p.entries) ? p.entries : [];
  if (entries.length !== 3) throw new Error('BAD_REQUEST');
  const cells = [];
  entries.forEach(en => {
    const kw = String((en && en.keyword) || '').trim();
    const verb = String((en && en.verb) || '').trim();
    const sentence = String((en && en.sentence) || '').trim();
    if (keywords.indexOf(kw) === -1) throw new Error('BAD_REQUEST');
    if (!verb || !sentence || verb.length > LIMITS.verb || sentence.length > LIMITS.sentence) throw new Error('BAD_REQUEST');
    cells.push(cleanCell_(kw), cleanCell_(verb), cleanCell_(sentence));
  });
  const desired = String(p.desiredField || '').trim().slice(0, LIMITS.desired);

  return withLock_(() => {
    const sh = sheet_(SHEETS.resp);
    const headers = headers_(sh);
    const cEvent = headers.indexOf('event_id');
    const cClient = headers.indexOf('client_id');
    if (cEvent === -1 || cClient === -1) throw new Error('SHEET_BROKEN');
    if (sh.getLastRow() >= 2) {
      const rows = sh.getRange(2, 1, sh.getLastRow() - 1, headers.length).getValues();
      if (rows.some(r => String(r[cEvent]) === eventId && String(r[cClient]) === clientId)) {
        return { status: 'duplicate' };
      }
    }
    const row = {
      submitted_at: new Date(), event_id: eventId, client_id: clientId,
      email: cleanCell_(email), consent: true, desired_field: cleanCell_(desired),
      keywords: keywords.map(cleanCell_).join('、'),
      kw1: cells[0], verb1: cells[1], sent1: cells[2],
      kw2: cells[3], verb2: cells[4], sent2: cells[5],
      kw3: cells[6], verb3: cells[7], sent3: cells[8],
      ai_status: '未処理', needs_review: false, approved: false
    };
    sh.appendRow(headers.map(h => (h in row ? row[h] : '')));
    sheet_(SHEETS.prog).appendRow([new Date(), eventId, clientId, 'done']);
    return { status: 'ok' };
  });
}

/** エディタで1回だけ実行：権限を承認し、シートにつながるか確かめる（デプロイの前に） */
function authorize() {
  const sh = sheet_(SHEETS.event);
  Logger.log('つながりました：イベント ' + Math.max(0, sh.getLastRow() - 1) + '件');
}

/* ==========================================================================
   内部
   ========================================================================== */
function ss_() {
  if (!SPREADSHEET_ID) throw new Error('NOT_CONFIGURED');
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function sheet_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('SHEET_MISSING:' + name);
  return sh;
}

function headers_(sh) {
  return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
}

/** イベントシートから1件探す（CacheService で30秒だけ覚えて、50人同時の読み込みを減らす） */
function findEvent_(eventId) {
  if (!RE_EVENT_ID.test(eventId)) return null;
  const cache = CacheService.getScriptCache();
  const key = 'ev_' + eventId;
  const hit = cache.get(key);
  if (hit) return hit === 'null' ? null : JSON.parse(hit);

  const sh = sheet_(SHEETS.event);
  const values = sh.getDataRange().getValues();
  const h = values[0].map(x => String(x).trim());
  const cId = h.indexOf('event_id'), cName = h.indexOf('name'), cOpen = h.indexOf('is_open');
  let ev = null;
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][cId]).trim() === eventId) {
      ev = { name: String(values[i][cName] || ''), isOpen: bool_(values[i][cOpen]) };
      break;
    }
  }
  cache.put(key, ev ? JSON.stringify(ev) : 'null', 30);
  return ev;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('BUSY');
  try { return fn(); } finally { lock.releaseLock(); }
}

function bool_(v) {
  if (v === true) return true;
  return ['TRUE', '1', 'YES', 'はい', '○', '◯'].indexOf(String(v).trim().toUpperCase()) !== -1;
}

/** 数式として解釈されないように（=,+,-,@ で始まる文字列の先頭に ' を付ける） */
function cleanCell_(v) {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim();
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
