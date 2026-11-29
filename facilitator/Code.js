/**
 * AOI 自己分析ゲーム【ファシリテーター用】（社内専用）
 *
 * 正本：aoi-marketing/apps-script/self-analysis/facilitator/（README参照）
 * デプロイ：次のユーザーとして実行＝自分（yuyama@aoaoi.jp）／アクセス＝花形のドメイン内
 * 初回：エディタで setupSheets() を実行 → ログに出るIDを participant/Code.js の SPREADSHEET_ID に入れる
 * Gemini：プロジェクトの設定 → スクリプト プロパティに GEMINI_API_KEY（必須）、GEMINI_MODEL（任意）、
 *   GEMINI_INTERVAL_MS（任意。呼び出しの間隔。既定 6500＝無料枠の1分10回に合わせる。有料枠にしたら 0 でよい）、
 *   GEMINI_THINKING（任意。考える量。既定 low。minimal／high／none〈指定しない〉）を入れる
 * 参加者URL：スクリプト プロパティ PARTICIPANT_URL に参加者用アプリの …/exec を入れると、画面に「?event=」付きで出る
 *
 * 権限
 *  - 社用アカウント（@aoaoi.jp / @aoaoi.work）：進行・動詞トップ5・除外・受付の開け閉め・イベント作成（個人情報は返さない）
 *  - MANAGERS のみ：AIの一括実行、AI結果の確認、事後メール用シートの作成（メールアドレスを扱う）
 */

const ALLOWED_DOMAINS = ['aoaoi.jp', 'aoaoi.work'];
const MANAGERS = ['yuyama@aoaoi.jp'];
const SPREADSHEET_NAME = '2026_MK_自己分析ゲーム';
const PROP_SPREADSHEET_ID = 'SPREADSHEET_ID';
const DEFAULT_MODEL = 'gemini-flash-lite-latest'; // 軽い最新版を自動で指す名前（2.5-flash は無料枠で404、3.8-flash は60秒でタイムアウト。2026-11-30）。固定したいときはスクリプト プロパティ GEMINI_MODEL
const VIEWPORT = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no';
const RE_EVENT_ID = /^[A-Za-z0-9_-]{1,32}$/;
const AI_TIME_BUDGET_MS = 270 * 1000; // GASの上限6分より手前で止める
const DEFAULT_INTERVAL_MS = 6500;     // 無料枠の回数制限（1分あたり）に合わせて間隔を空ける

const SHEETS = { event: 'イベント', resp: '回答', prog: '進行', excl: '除外' };
const HEADERS = {
  event: ['event_id', 'name', 'date', 'is_open', 'memo'],
  resp: ['submitted_at', 'event_id', 'client_id', 'email', 'consent', 'desired_field', 'keywords',
    'kw1', 'verb1', 'sent1', 'kw2', 'verb2', 'sent2', 'kw3', 'verb3', 'sent3',
    'ai_status', 'needs_review', 'review_reason', 'approved',
    'summary_comment', 'field1_name', 'field1_reason', 'field2_name', 'field2_reason',
    'desired_field_hint', 'theme_hint', 'ai_at', 'ai_raw'],
  prog: ['at', 'event_id', 'client_id', 'step'],
  excl: ['event_id', 'verb', 'at', 'by']
};
const AI_STATUS = { pending: '未処理', done: '完了', review: '要確認', error: 'エラー' };

/* ==========================================================================
   Webアプリの入口
   ========================================================================== */
function doGet() {
  const email = currentEmail_();
  if (!isAllowed_(email)) {
    return HtmlService.createHtmlOutput(
      '<p style="font-family:sans-serif;padding:24px;line-height:1.7">社用アカウント（@aoaoi.jp / @aoaoi.work）に切り替えて再読み込みしてください。</p>'
    ).setTitle('アクセス制限').addMetaTag('viewport', VIEWPORT);
  }
  const t = HtmlService.createTemplateFromFile('index');
  t.isManager = isManager_(email);
  return t.evaluate().setTitle('自己分析ゲーム｜ファシリテーター').addMetaTag('viewport', VIEWPORT);
}

function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/* ==========================================================================
   社用アカウントなら誰でも（個人情報は返さない）
   ========================================================================== */

/** イベント一覧＋選んだイベントの進行・動詞トップ5 */
function getDashboard(eventId) {
  const email = assertAllowed_();
  const ss = ss_();
  const events = readObjects_(ss, SHEETS.event)
    .filter(e => String(e.event_id).trim())
    .map(e => ({ id: String(e.event_id).trim(), name: String(e.name || ''), date: fmtDate_(e.date), isOpen: bool_(e.is_open) }));
  const id = String(eventId || '') || (events.length ? events[events.length - 1].id : '');
  const ev = events.find(e => e.id === id) || null;
  const participantUrl = PropertiesService.getScriptProperties().getProperty('PARTICIPANT_URL') || '';
  const out = { userEmail: email, isManager: isManager_(email), events: events, event: ev,
    participantUrl: ev && participantUrl ? participantUrl + '?event=' + encodeURIComponent(ev.id) : '' };
  if (!ev) return out;

  // 進行：端末ごとの最新のSTEP
  const latest = {};
  readObjects_(ss, SHEETS.prog).forEach(p => {
    if (String(p.event_id) !== id) return;
    latest[String(p.client_id)] = String(p.step);
  });
  const progress = { started: 0, step1: 0, step2: 0, step3: 0, done: 0 };
  Object.keys(latest).forEach(c => {
    progress.started++;
    const s = latest[c];
    if (s === '1') progress.step1++;
    else if (s === '2') progress.step2++;
    else if (s === '3') progress.step3++;
  });

  const resps = readObjects_(ss, SHEETS.resp).filter(r => String(r.event_id) === id);
  progress.done = resps.length;

  // 動詞トップ5（除外したものを除く）
  const excluded = excludedSet_(ss, id);
  const counts = {};
  const label = {};
  resps.forEach(r => {
    [r.verb1, r.verb2, r.verb3].forEach(v => {
      const key = normVerb_(v);
      if (!key) return;
      counts[key] = (counts[key] || 0) + 1;
      if (!label[key]) label[key] = String(v).replace(/^'/, '').trim();
    });
  });
  const ranked = Object.keys(counts).map(k => ({ key: k, verb: label[k], count: counts[k] }))
    .sort((a, b) => b.count - a.count || a.verb.localeCompare(b.verb, 'ja'));
  out.topVerbs = ranked.filter(x => !excluded.has(x.key)).slice(0, 5);
  out.excludedVerbs = ranked.filter(x => excluded.has(x.key)).map(x => ({ key: x.key, verb: x.verb, count: x.count }));

  // 匿名の「動詞 × 学問」つながり例（AIの確認が済んだものだけ・除外した動詞は出さない）
  const seen = {};
  out.links = [];
  resps.forEach(r => {
    const ok = String(r.ai_status) === AI_STATUS.done || (String(r.ai_status) === AI_STATUS.review && bool_(r.approved));
    if (!ok || !r.field1_name) return;
    const key = normVerb_(r.verb1);
    if (!key || excluded.has(key)) return;
    const pair = key + '→' + r.field1_name;
    if (seen[pair] || out.links.length >= 6) return;
    seen[pair] = true;
    out.links.push({ verb: label[key] || String(r.verb1), field: String(r.field1_name) });
  });

  out.progress = progress;
  out.ai = aiCounts_(resps);
  return out;
}

/** 動詞をトップ5から外す／戻す（ワンタップ除外） */
function setExcluded(eventId, verbKey, excluded) {
  const email = assertAllowed_();
  eventId = assertEventId_(eventId);
  const key = normVerb_(verbKey);
  if (!key) throw new Error('BAD_REQUEST');
  return withLock_(() => {
    const sh = sheet_(ss_(), SHEETS.excl);
    const values = sh.getDataRange().getValues();
    for (let i = values.length - 1; i >= 1; i--) {
      if (String(values[i][0]) === eventId && normVerb_(values[i][1]) === key) sh.deleteRow(i + 1);
    }
    if (excluded) sh.appendRow([eventId, cleanCell_(key), new Date(), email]);
    return { status: 'ok' };
  });
}

/** 受付の開け閉め（参加者アプリへの反映は最大30秒遅れる） */
function setEventOpen(eventId, open) {
  assertAllowed_();
  eventId = assertEventId_(eventId);
  return withLock_(() => {
    const sh = sheet_(ss_(), SHEETS.event);
    const values = sh.getDataRange().getValues();
    const h = values[0].map(x => String(x).trim());
    const cId = h.indexOf('event_id'), cOpen = h.indexOf('is_open');
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][cId]).trim() === eventId) {
        sh.getRange(i + 1, cOpen + 1).setValue(!!open);
        return { status: 'ok' };
      }
    }
    throw new Error('EVENT_NOT_FOUND');
  });
}

/** イベントを作る（作った直後は受付停止） */
function createEvent(eventId, name, date) {
  assertAllowed_();
  eventId = assertEventId_(eventId);
  name = String(name || '').trim().slice(0, 60);
  if (!name) throw new Error('BAD_REQUEST');
  return withLock_(() => {
    const sh = sheet_(ss_(), SHEETS.event);
    const exists = sh.getDataRange().getValues().slice(1).some(r => String(r[0]).trim() === eventId);
    if (exists) throw new Error('DUPLICATE_EVENT');
    sh.appendRow([eventId, cleanCell_(name), String(date || '').slice(0, 10), false, '']);
    return { status: 'ok' };
  });
}

/* ==========================================================================
   MANAGERS のみ（メールアドレス・個人の入力を扱う）
   ========================================================================== */

/** 未処理・エラーの回答に、AIの結果をまとめて付ける（時間切れの前に止め、続きは再実行） */
function runAi(eventId) {
  assertManager_();
  eventId = assertEventId_(eventId);
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('NO_API_KEY');
  const model = props.getProperty('GEMINI_MODEL') || DEFAULT_MODEL;
  const iv = Number(props.getProperty('GEMINI_INTERVAL_MS'));
  const interval = isFinite(iv) && props.getProperty('GEMINI_INTERVAL_MS') !== null ? Math.max(0, iv) : DEFAULT_INTERVAL_MS;

  const started = Date.now();
  let calls = 0;
  const sh = sheet_(ss_(), SHEETS.resp);
  const values = sh.getDataRange().getValues();
  const h = values[0].map(x => String(x).trim());
  const col = name => h.indexOf(name);
  const aiCols = ['ai_status', 'needs_review', 'review_reason', 'summary_comment', 'field1_name', 'field1_reason',
    'field2_name', 'field2_reason', 'desired_field_hint', 'theme_hint', 'ai_at', 'ai_raw'];
  if (aiCols.some(c => col(c) === -1)) throw new Error('SHEET_BROKEN');

  const result = { done: 0, review: 0, error: 0, remaining: 0, lastError: '' };
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (String(r[col('event_id')]) !== eventId) continue;
    const status = String(r[col('ai_status')] || AI_STATUS.pending);
    if (status !== AI_STATUS.pending && status !== AI_STATUS.error) continue;
    if (Date.now() - started > AI_TIME_BUDGET_MS) { result.remaining++; continue; }
    if (calls > 0 && interval) Utilities.sleep(interval);
    calls++;

    const entries = [1, 2, 3].map(n => ({
      keyword: unclean_(r[col('kw' + n)]), verb: unclean_(r[col('verb' + n)]), sentence: unclean_(r[col('sent' + n)])
    }));
    const desired = unclean_(r[col('desired_field')]);
    const out = generateOne_(key, model, entries, desired);
    const write = {
      ai_status: out.status, needs_review: out.needsReview, review_reason: out.reasons.join(' / '),
      summary_comment: out.summary, field1_name: out.f1n, field1_reason: out.f1r,
      field2_name: out.f2n, field2_reason: out.f2r, desired_field_hint: out.desiredHint,
      theme_hint: out.theme, ai_at: new Date(), ai_raw: String(out.raw || '').slice(0, 5000)
    };
    Object.keys(write).forEach(c => sh.getRange(i + 1, col(c) + 1).setValue(
      typeof write[c] === 'string' ? cleanCell_(write[c]) : write[c]));
    if (out.status === AI_STATUS.done) result.done++;
    else if (out.status === AI_STATUS.review) result.review++;
    else { result.error++; result.lastError = out.reasons.join(' / '); }
  }
  return result;
}

/** AIの結果の一覧（メールアドレスは伏せ字で返す） */
function getReview(eventId) {
  assertManager_();
  eventId = assertEventId_(eventId);
  const sh = sheet_(ss_(), SHEETS.resp);
  const values = sh.getDataRange().getValues();
  const h = values[0].map(x => String(x).trim());
  const items = [];
  for (let i = 1; i < values.length; i++) {
    const o = {};
    h.forEach((k, j) => { o[k] = values[i][j]; });
    if (String(o.event_id) !== eventId) continue;
    items.push({
      row: i + 1,
      email: maskEmail_(unclean_(o.email)),
      status: String(o.ai_status || AI_STATUS.pending),
      needsReview: bool_(o.needs_review),
      reason: String(o.review_reason || ''),
      approved: bool_(o.approved),
      desired: unclean_(o.desired_field),
      entries: [1, 2, 3].map(n => ({ keyword: unclean_(o['kw' + n]), verb: unclean_(o['verb' + n]), sentence: unclean_(o['sent' + n]) })),
      summary: unclean_(o.summary_comment),
      fields: [[o.field1_name, o.field1_reason], [o.field2_name, o.field2_reason]]
        .filter(f => f[0]).map(f => ({ name: unclean_(f[0]), reason: unclean_(f[1]) })),
      desiredHint: unclean_(o.desired_field_hint),
      theme: unclean_(o.theme_hint)
    });
  }
  return { items: items, counts: aiCounts_(items.map(x => ({ ai_status: x.status, approved: x.approved }))) };
}

/** 要確認の回答を「メールに入れてよい」にする／戻す */
function setApproved(eventId, row, approved) {
  assertManager_();
  eventId = assertEventId_(eventId);
  row = Number(row);
  return withLock_(() => {
    const sh = sheet_(ss_(), SHEETS.resp);
    if (!(row >= 2 && row <= sh.getLastRow())) throw new Error('BAD_REQUEST');
    const h = headers_(sh);
    const rowVals = sh.getRange(row, 1, 1, h.length).getValues()[0];
    if (String(rowVals[h.indexOf('event_id')]) !== eventId) throw new Error('BAD_REQUEST');
    sh.getRange(row, h.indexOf('approved') + 1).setValue(!!approved);
    return { status: 'ok' };
  });
}

/** 事後メールに差し込むためのシートを作る（AI完了、または要確認で承認済みの回答だけ） */
function buildMailSheet(eventId) {
  assertManager_();
  eventId = assertEventId_(eventId);
  const ss = ss_();
  const resps = readObjects_(ss, SHEETS.resp).filter(r => String(r.event_id) === eventId);
  const rows = [];
  let skipped = 0;
  resps.forEach(r => {
    const st = String(r.ai_status);
    const ok = st === AI_STATUS.done || (st === AI_STATUS.review && bool_(r.approved));
    if (!ok) { skipped++; return; }
    rows.push([unclean_(r.email), unclean_(r.desired_field), mailBody_(r)]);
  });
  const name = ('差し込み_' + eventId).slice(0, 90);
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clear();
  sh.getRange(1, 1, 1, 3).setValues([['email', 'desired_field', '本文']]).setFontWeight('bold');
  if (rows.length) sh.getRange(2, 1, rows.length, 3).setValues(rows.map(r => r.map(cleanCell_)));
  sh.setFrozenRows(1);
  return { count: rows.length, skipped: skipped, sheetName: name, url: ss.getUrl() + '#gid=' + sh.getSheetId() };
}

/* ==========================================================================
   エディタから実行する関数
   ========================================================================== */

/** 初回だけ：スプレッドシートを作り、IDをログに出す（既存のシートは消さない） */
function setupSheets() {
  const props = PropertiesService.getScriptProperties();
  let ss;
  const id = props.getProperty(PROP_SPREADSHEET_ID);
  if (id) ss = SpreadsheetApp.openById(id);
  else {
    ss = SpreadsheetApp.create(SPREADSHEET_NAME);
    props.setProperty(PROP_SPREADSHEET_ID, ss.getId());
  }
  Object.keys(SHEETS).forEach(k => {
    let sh = ss.getSheetByName(SHEETS[k]);
    if (!sh) sh = ss.insertSheet(SHEETS[k]);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, HEADERS[k].length).setValues([HEADERS[k]]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  });
  const ev = ss.getSheetByName(SHEETS.event);
  if (ev.getLastRow() < 2) ev.appendRow(['test', 'テスト用（本番前の確認）', '', true, '本番前の動作確認用。イベントで使う前に is_open を外す']);
  // チェックボックスは「入力規則」だけ付ける（insertCheckboxes は空の行に FALSE を入れ、追記が1001行目以降になるため）
  const checkbox = SpreadsheetApp.newDataValidation().requireCheckbox().build();
  ev.getRange(2, 4, ev.getMaxRows() - 1, 1).setDataValidation(checkbox);
  const resp = ss.getSheetByName(SHEETS.resp);
  ['consent', 'needs_review', 'approved'].forEach(c => {
    const j = HEADERS.resp.indexOf(c) + 1;
    resp.getRange(2, j, resp.getMaxRows() - 1, 1).setDataValidation(checkbox);
  });
  const first = ss.getSheetByName('シート1');
  if (first && ss.getSheets().length > 1) ss.deleteSheet(first);

  Logger.log('スプレッドシート：' + ss.getUrl());
  Logger.log('participant/Code.js の SPREADSHEET_ID に入れるID：' + ss.getId());
}

/** Gemini の接続確認（引き継ぎ書の例文で1回だけ呼ぶ。シートには書かない） */
function testGemini() {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('スクリプト プロパティに GEMINI_API_KEY を入れてください');
  const model = props.getProperty('GEMINI_MODEL') || DEFAULT_MODEL;
  const t0 = Date.now();
  const out = generateOne_(key, model, [
    { keyword: 'サッカー', verb: '競う', sentence: '試合で仲間と勝ち負けを競うのが好き' },
    { keyword: '映画', verb: '考察する', sentence: '観終わったあとに友達と結末を考察するのが好き' },
    { keyword: 'カフェ', verb: '話す', sentence: '静かな場所で友達とゆっくり話すのが好き' }
  ], '心理学部');
  Logger.log('モデル：' + model + '／かかった時間：' + Math.round((Date.now() - t0) / 1000) + '秒');
  Logger.log(JSON.stringify(out, null, 2));
}

/** 使えるモデルの一覧をログに出す（モデルが提供終了になったときに、GEMINI_MODEL に入れる名前を探す） */
function listModels() {
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('スクリプト プロパティに GEMINI_API_KEY を入れてください');
  const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': key }, muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('API_' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300));
  const models = (JSON.parse(res.getContentText()).models || [])
    .filter(m => (m.supportedGenerationMethods || []).indexOf('generateContent') !== -1)
    .map(m => m.name.replace('models/', ''));
  Logger.log('generateContent に使えるモデル：\n' + models.join('\n'));
  Logger.log('いまの設定：' + (PropertiesService.getScriptProperties().getProperty('GEMINI_MODEL') || DEFAULT_MODEL));
}

/* ==========================================================================
   Gemini
   ========================================================================== */
function generateOne_(key, model, entries, desired) {
  let lastRaw = '';
  let lastErr = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw;
    try {
      raw = callGemini_(key, model, systemPrompt_(), userPrompt_(entries, desired));
    } catch (e) {
      lastErr = String(e.message || e);
      if (/API_(400|401|403)/.test(lastErr)) break; // キー・設定の誤りは再試行しない
      Utilities.sleep(1500);
      continue;
    }
    lastRaw = raw;
    const obj = parseJson_(raw);
    if (obj) return evaluate_(obj, entries, desired, raw);
    lastErr = 'JSONとして読めない';
  }
  return { status: AI_STATUS.error, needsReview: true, reasons: [lastErr || '不明なエラー'], summary: '', f1n: '', f1r: '', f2n: '', f2r: '', desiredHint: '', theme: '', raw: lastRaw };
}

function callGemini_(key, model, system, user) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  const level = PropertiesService.getScriptProperties().getProperty('GEMINI_THINKING') || 'low';
  const send = withThinking => {
    const generationConfig = {
      responseMimeType: 'application/json',
      temperature: 0.6,
      maxOutputTokens: 4096 // 思考に使う分も含まれるため余裕を持たせる
    };
    // 考える量を抑えて返事を速くする（GASの通信は60秒で打ち切られる）。モデルが受け付けなければ外してやり直す
    if (withThinking && level !== 'none') generationConfig.thinkingConfig = { thinkingLevel: level };
    return UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': key },
      muteHttpExceptions: true,
      payload: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: generationConfig
      })
    });
  };
  let res = send(true);
  if (res.getResponseCode() === 400 && /thinking/i.test(res.getContentText())) res = send(false);
  const code = res.getResponseCode();
  const body = res.getContentText();
  if (code !== 200) throw new Error('API_' + code + ': ' + body.slice(0, 300));
  const data = JSON.parse(body);
  const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
  const text = parts.filter(p => !p.thought).map(p => p.text || '').join('');
  if (!text) throw new Error('EMPTY_RESPONSE: ' + String(((data.candidates || [])[0] || {}).finishReason || ''));
  return text;
}

function parseJson_(raw) {
  const s = String(raw || '').replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try {
    const o = JSON.parse(s);
    return o && typeof o === 'object' ? o : null;
  } catch (e) { return null; }
}

/** AIの返事を点検して、シートに書く形にする */
function evaluate_(o, entries, desired, raw) {
  const reasons = [];
  let needs = o.needs_review === true;
  if (needs) reasons.push('AIが要確認と判断');

  const fields = (Array.isArray(o.fields) ? o.fields : []).slice(0, 2).map(f => ({
    name: String((f && f.field_name) || '').trim(), reason: String((f && f.reason) || '').trim()
  })).filter(f => f.name);
  if (!fields.length && !needs) reasons.push('学部系統が空');
  if (fields.some(f => FIELD_LIST.indexOf(f.name) === -1)) reasons.push('17分類にない名称');

  const summary = String(o.summary_comment || '').trim();
  const theme = String(o.theme_hint || '').trim();
  let desiredHint = String(o.desired_field_hint || '').trim();
  if (!desired) desiredHint = '';
  if (!summary || (!theme && !needs)) reasons.push('項目が欠けている');

  const all = [summary, theme, desiredHint].concat(fields.map(f => f.reason)).join('\n');
  if (NG_PATTERNS.some(re => re.test(all))) reasons.push('断定・保証の言い回し');
  if (all.length > 900) reasons.push('長すぎる');

  const norm = s => String(s).normalize('NFKC').replace(/[\s「」『』。、！!？?]/g, '');
  const examples = EXAMPLE_SENTENCES.map(norm);
  if (entries.some(e => examples.indexOf(norm(e.sentence)) !== -1)) reasons.push('書き方の例をそのまま写している');

  if (reasons.length) needs = true;
  return {
    status: needs ? AI_STATUS.review : AI_STATUS.done,
    needsReview: needs,
    reasons: reasons,
    summary: summary,
    f1n: fields[0] ? fields[0].name : '', f1r: fields[0] ? fields[0].reason : '',
    f2n: fields[1] ? fields[1].name : '', f2r: fields[1] ? fields[1].reason : '',
    desiredHint: desiredHint,
    theme: theme,
    raw: raw
  };
}

/** 事後メールに差し込む本文 */
function mailBody_(r) {
  const lines = ['【あなたが書いた3つの「好きな行動」】'];
  [1, 2, 3].forEach(n => {
    lines.push(`・${unclean_(r['kw' + n])} → ${unclean_(r['verb' + n])}：「${unclean_(r['sent' + n])}」`);
  });
  lines.push('', '【3つに共通していそうなこと】', unclean_(r.summary_comment), '', '【つながりそうな学問の分野】');
  [[r.field1_name, r.field1_reason], [r.field2_name, r.field2_reason]].forEach(f => {
    if (f[0]) lines.push(`・${unclean_(f[0])}`, `　${unclean_(f[1])}`);
  });
  if (unclean_(r.desired_field_hint)) {
    lines.push('', `【気になっている分野（${unclean_(r.desired_field)}）とのつながり】`, unclean_(r.desired_field_hint));
  }
  if (unclean_(r.theme_hint)) lines.push('', '【探究テーマの種】', unclean_(r.theme_hint));
  lines.push('', '※このヒントは、あなたが書いた文をもとにAIが作成したものです。向き・不向きや進路を決めるものではありません。考えるきっかけとして使ってください。');
  return lines.join('\n');
}

/* ==========================================================================
   内部
   ========================================================================== */
function currentEmail_() {
  try { return String(Session.getActiveUser().getEmail() || '').trim().toLowerCase(); } catch (e) { return ''; }
}
function isAllowed_(email) {
  const at = email.lastIndexOf('@');
  return at > 0 && ALLOWED_DOMAINS.indexOf(email.slice(at + 1)) !== -1;
}
function isManager_(email) { return MANAGERS.indexOf(email) !== -1; }
function assertAllowed_() {
  const email = currentEmail_();
  if (!isAllowed_(email)) throw new Error('FORBIDDEN');
  return email;
}
function assertManager_() {
  const email = assertAllowed_();
  if (!isManager_(email)) throw new Error('FORBIDDEN');
  return email;
}
function assertEventId_(id) {
  id = String(id || '').trim();
  if (!RE_EVENT_ID.test(id)) throw new Error('BAD_REQUEST');
  return id;
}

function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty(PROP_SPREADSHEET_ID);
  if (!id) throw new Error('NOT_CONFIGURED');
  return SpreadsheetApp.openById(id);
}
function sheet_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh) throw new Error('SHEET_MISSING:' + name);
  return sh;
}
function headers_(sh) {
  return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
}
function readObjects_(ss, name) {
  const values = sheet_(ss, name).getDataRange().getValues();
  if (values.length < 2) return [];
  const h = values[0].map(x => String(x).trim());
  return values.slice(1).map(r => {
    const o = {};
    h.forEach((k, j) => { if (k) o[k] = r[j]; });
    return o;
  });
}
function excludedSet_(ss, eventId) {
  const set = new Set();
  readObjects_(ss, SHEETS.excl).forEach(x => {
    if (String(x.event_id) === eventId) set.add(normVerb_(x.verb));
  });
  return set;
}
function aiCounts_(rows) {
  const c = { pending: 0, done: 0, review: 0, reviewApproved: 0, error: 0 };
  rows.forEach(r => {
    const st = String(r.ai_status || AI_STATUS.pending);
    if (st === AI_STATUS.done) c.done++;
    else if (st === AI_STATUS.review) { c.review++; if (bool_(r.approved)) c.reviewApproved++; }
    else if (st === AI_STATUS.error) c.error++;
    else c.pending++;
  });
  return c;
}
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('BUSY');
  try { return fn(); } finally { lock.releaseLock(); }
}
/** 動詞の表記ゆれをまとめる（全角半角・空白） */
function normVerb_(v) {
  return String(v == null ? '' : v).replace(/^'/, '').normalize('NFKC').replace(/\s+/g, '').trim().slice(0, 20);
}
function fmtDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy/MM/dd');
  return String(v || '');
}
function maskEmail_(email) {
  const at = email.indexOf('@');
  if (at < 1) return '***';
  return email.slice(0, Math.min(2, at)) + '***' + email.slice(at);
}
function bool_(v) {
  if (v === true) return true;
  return ['TRUE', '1', 'YES', 'はい', '○', '◯'].indexOf(String(v).trim().toUpperCase()) !== -1;
}
/** シートに書くとき、数式として解釈されないように */
function cleanCell_(v) {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ');
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
/** cleanCell_ で付けた先頭の ' を外して読む */
function unclean_(v) {
  return String(v == null ? '' : v).replace(/^'(?=[=+\-@])/, '');
}
