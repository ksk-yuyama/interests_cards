/* ローカル確認用：GASのサービスを最小限まねる（デプロイしない）
 * シートは localStorage に保存するので、参加者用で送った回答がファシリテーター用のプレビューにも出る。
 * ?as=staff@aoaoi.work（ファシリテーターのユーザー）／?ai=ng|bad|error（Geminiの返事を変える）／?fail=関数名／?reset=1（シートを初期化）
 */
(function () {
  const params = new URLSearchParams(location.search);
  const AS = params.has('as') ? params.get('as') : 'yuyama@aoaoi.jp';
  const DELAY = Number(params.get('delay') || 250);
  const FAIL = params.get('fail');
  const AI = params.get('ai') || 'ok';
  const KEY = 'mock_self_analysis_sheets';
  if (params.get('reset')) localStorage.removeItem(KEY);

  let data = null;
  try { data = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
  if (!data) {
    data = {
      'イベント': [['event_id', 'name', 'date', 'is_open', 'memo'], ['test', 'テスト用（本番前の確認）', '', true, ''], ['closed1', '受付停止中のイベント', '2026-12-04', false, '']],
      '回答': [['submitted_at', 'event_id', 'client_id', 'email', 'consent', 'desired_field', 'keywords', 'kw1', 'verb1', 'sent1', 'kw2', 'verb2', 'sent2', 'kw3', 'verb3', 'sent3', 'ai_status', 'needs_review', 'review_reason', 'approved', 'summary_comment', 'field1_name', 'field1_reason', 'field2_name', 'field2_reason', 'desired_field_hint', 'theme_hint', 'ai_at', 'ai_raw']],
      '進行': [['at', 'event_id', 'client_id', 'step']],
      '除外': [['event_id', 'verb', 'at', 'by']]
    };
  }
  const save = () => localStorage.setItem(KEY, JSON.stringify(data));
  window.__mockData = data;

  function makeSheet(name) {
    const rows = () => data[name];
    const width = () => Math.max(0, ...rows().map(r => r.length));
    const range = (r, c, n, m) => ({
      getValues: () => rows().slice(r - 1, r - 1 + (n || 1)).map(row => { const out = []; for (let i = 0; i < (m || 1); i++) out.push(row[c - 1 + i] === undefined ? '' : row[c - 1 + i]); return out; }),
      setValues: v => { v.forEach((row, i) => { const t = rows()[r - 1 + i] || (rows()[r - 1 + i] = []); row.forEach((x, j) => { t[c - 1 + j] = x; }); }); save(); return range(r, c, n, m); },
      setValue: x => { const t = rows()[r - 1] || (rows()[r - 1] = []); t[c - 1] = x; save(); },
      setFontWeight() { return this; }, insertCheckboxes() { return this; }
    });
    return {
      getName: () => name,
      getDataRange: () => range(1, 1, rows().length, width()),
      getLastRow: () => rows().length,
      getLastColumn: () => width(),
      getRange: (r, c, n, m) => range(r, c, n, m),
      appendRow: row => { rows().push(row.map(x => (x instanceof Date ? x.toISOString() : x))); save(); },
      deleteRow: i => { rows().splice(i - 1, 1); save(); },
      clear: () => { data[name] = []; save(); },
      setFrozenRows() {}, getSheetId: () => 12345
    };
  }
  const ss = {
    getSheetByName: n => (data[n] ? makeSheet(n) : null),
    insertSheet: n => { data[n] = []; save(); return makeSheet(n); },
    getUrl: () => 'https://docs.google.com/spreadsheets/d/MOCK/edit'
  };
  window.SpreadsheetApp = { openById: () => ss };
  window.Session = { getActiveUser: () => ({ getEmail: () => AS }) };
  const props = { SPREADSHEET_ID: 'MOCK', GEMINI_API_KEY: params.get('nokey') ? null : 'MOCK_KEY', PARTICIPANT_URL: location.origin + '/_dev/preview_participant.html' };
  window.PropertiesService = { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) };
  const cache = {};
  window.CacheService = { getScriptCache: () => ({ get: k => (cache[k] && cache[k].exp > Date.now() ? cache[k].v : null), put: (k, v, s) => { cache[k] = { v, exp: Date.now() + (params.get('nocache') ? 0 : s * 1000) }; } }) };
  window.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) };
  window.Utilities = {
    formatDate: d => `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`,
    sleep() {}
  };
  // Gemini の代わり：入力の動詞から返事を作る
  window.UrlFetchApp = {
    fetch: (url, opt) => {
      const body = JSON.parse(opt.payload);
      const user = body.contents[0].parts[0].text;
      const verbs = (user.match(/動詞：([^/]+)/g) || []).map(s => s.replace('動詞：', '').trim());
      const desired = (user.match(/志望・気になる学部：(.*)/) || [])[1] || '';
      if (AI === 'error') return { getResponseCode: () => 429, getContentText: () => '{"error":{"message":"quota"}}' };
      let text;
      if (AI === 'bad') text = 'すみません、JSONではありません';
      else {
        const o = {
          needs_review: verbs.every(v => /^[ぁ-ん]$/.test(v)),
          summary_comment: `「${verbs.join('・')}」という行動に共通して、人や物ごとにじっくり向き合う姿勢が見えます。対象が変わっても、その動きを楽しんでいるようです。`,
          fields: [
            { field_name: '心理・教育・人間科学', reason: `「${verbs[1] || verbs[0]}」から、相手の気持ちや意図を読み解こうとする姿勢が見えます。人の心の仕組みを考える学びにつながるかもしれません。` },
            { field_name: AI === 'ng' ? '心理学部' : 'スポーツ・健康科学', reason: AI === 'ng' ? 'あなたには心理学部が向いています。' : `「${verbs[0]}」を、チームの動きや作戦の面から掘り下げると面白そうです。` }
          ],
          desired_field_hint: desired && desired !== '（未入力）' ? `${desired}につなげるなら、「${verbs[0]}」の経験を人の行動を観察する視点として活かせるかもしれません。` : '',
          theme_hint: '身近な場面で、人がどんな言葉で動き出すのかを観察してみるのも面白そうです。'
        };
        text = JSON.stringify(o);
      }
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) };
    }
  };

  // google.script.run：本物と同じく、Date を含む戻り値は失敗させる
  const hasDate = v => v instanceof Date || (v && typeof v === 'object' && Object.values(v).some(hasDate));
  function runner(succ, fail) {
    return new Proxy({}, { get(_, prop) {
      if (prop === 'withSuccessHandler') return fn => runner(fn, fail);
      if (prop === 'withFailureHandler') return fn => runner(succ, fn);
      return (...args) => setTimeout(() => {
        try {
          if (FAIL === prop) throw new Error('Exception: ' + (params.get('failmsg') || 'MOCK_FAIL'));
          if (String(prop).endsWith('_')) throw new Error('private function');
          const raw = window[prop](...JSON.parse(JSON.stringify(args)));
          if (hasDate(raw)) throw new Error('戻り値に Date が含まれる（本番では受け渡せない）');
          succ && succ(raw === undefined ? undefined : JSON.parse(JSON.stringify(raw)));
        } catch (e) { fail && fail(e); }
      }, DELAY);
    } });
  }
  window.google = { script: { run: runner(null, null) } };
})();
