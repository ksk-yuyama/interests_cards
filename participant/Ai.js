// ⚠ このファイルは facilitator/Ai.js のコピー（_dev/sync_shared.sh）。ここを直接直さない
/**
 * Gemini の呼び出しと、返事の点検（参加者用・ファシリテーター用で共通）
 * ⚠ 正本は facilitator/Ai.js。participant/ には _dev/sync_shared.sh でコピーする（直接直さない）
 */
const DEFAULT_MODEL = 'gemini-flash-lite-latest'; // 軽い最新版を自動で指す名前（2.5-flash は無料枠で404、3.8-flash は60秒でタイムアウト。2026-11-30）。固定したいときはスクリプト プロパティ GEMINI_MODEL
const AI_STATUS = { pending: '未処理', working: '処理中', done: '完了', review: '要確認', error: 'エラー' };
const AI_STALE_MS = 3 * 60 * 1000; // 「処理中」のまま3分たったら、途中で切れたとみなして作り直す

/** 1行分のAIの結果をシートに書く（h＝見出しの配列、row＝行番号） */
function writeAiResult_(sh, row, h, out) {
  const write = {
    ai_status: out.status, needs_review: out.needsReview, review_reason: out.reasons.join(' / '),
    summary_comment: out.summary, field1_name: out.f1n, field1_reason: out.f1r,
    field2_name: out.f2n, field2_reason: out.f2r, desired_field_hint: out.desiredHint,
    theme_hint: out.theme, ai_at: new Date(), ai_raw: String(out.raw || '').slice(0, 5000)
  };
  Object.keys(write).forEach(c => {
    const j = h.indexOf(c);
    if (j === -1) return;
    const v = write[c];
    sh.getRange(row, j + 1).setValue(typeof v === 'string' ? aiCell_(v) : v);
  });
}

function isStale_(at) {
  const t = at instanceof Date ? at.getTime() : Date.parse(String(at || ''));
  return !isFinite(t) || Date.now() - t > AI_STALE_MS;
}

/** 数式として解釈されないように */
function aiCell_(v) {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ');
  return /^[=+\-@]/.test(s) ? "'" + s : s;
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

