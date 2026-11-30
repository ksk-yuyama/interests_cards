# AOI 自己分析ゲーム（MKイベント用 / GAS＋スプシ＋Gemini API）

2026-11-29 着手。仕様は `仕様/20261129_引継ぎ書_自己分析ゲーム.md`（ドライブの引き継ぎ書の写し）。
進め方は大学カードクイズ（`apps-script/univ-quiz/`）と同じ。

## 分担

| | Gemini | Claude |
|---|---|---|
| 担当 | UIデザイン（見た目・画面遷移） | Code.gs、スプシ連携、Gemini API、ファシリテーター画面、事後メール連携、スマホ実機の調整、clasp での公開 |
| 持つファイル | ドライブ `01_UI案/` の中だけ | ドライブ `02_本番/` と、このフォルダ |
| 触らないもの | `02_本番/` | `01_UI案/`（読むだけ） |

UIの原本は Gemini の `_ui/aoi_self_analysis_ui_v2.html`。本番に取り込むときの直し（#1〜#8）は湯山さん了承済み（2026-11-29）。

## 受け渡し

1. Gemini が `01_UI案/` に新しい版を置く → 湯山さんが Claude に一言伝える（自動では拾わない）
2. Claude が差分だけを本番版に取り込む
3. 公開したものの写しを `02_本番/` に置く

- **コードの正本はこのフォルダ。** ドライブの `02_本番/` は写し
- **回答のスプシは共有ドライブに置かない。** 未成年のメールアドレスと自由記述が入るため、湯山さんのマイドライブ・共有なし

## ドライブ

共有ドライブ `23_社内使用アプリ/04_MKイベント自己分析ゲーム/`
https://drive.google.com/drive/folders/1C6HtNEKVcPx3B3rB5E6Q8FWFr-tUNnu0

| フォルダ | 持ち主 | ID |
|---|---|---|
| `01_UI案/` | Gemini | `1Ia_ypUoxf82vF5sjAlkxDIYbLNJKKhoh` |
| `02_本番/` | Claude | `18Yjy4Skd3eCWAhlsJrnAWrFtORgW2Tpt` |
| `03_仕様・メモ/` | 共通 | `1ZfHZEqBDNaMLGFh5EL4q3tm0T5segS1s` |

引き継ぎ書の原本はフォルダの直下（`AOI 自己分析ゲーム 実装引継ぎ書（Claude用）.md`）。

## GitHub

https://github.com/ksk-yuyama/interests_cards （非公開・湯山さん個人）。**このフォルダだけ**を送る。aoi-marketing のルートで：

```bash
git subtree push --prefix=apps-script/self-analysis self-analysis main
```

`git push` で main を送らない（マーケのリポジトリ全体が出る）。

## 構成（2026-11-29 実装）

アプリは2つ。**同じスプレッドシートを使う別々のGASプロジェクト**にしている（公開範囲が違うため）。

| | 参加者用 `participant/` | ファシリテーター用 `facilitator/` |
|---|---|---|
| 使う人 | 社外の高校生（ログインなし） | 社用アカウント。AI・メールは MANAGERS（yuyama@aoaoi.jp）だけ |
| 公開範囲 | 全員（`ANYONE_ANONYMOUS`） | ドメイン内（`DOMAIN`） |
| サーバーの関数 | イベント情報、進行の記録、回答の追記、自分のAIの結果（client_id で探す。メールアドレス・他人の回答は返さない） | 進行・動詞トップ5・除外・受付の開け閉め・イベント作成／AI一括実行・結果確認・差し込みシート作成 |
| ファイル | `Code.js` `index.html`（Gemini v2 に #1〜#8 の直し）`Logo.html` `Ai.js` `Prompt.js`（コピー） | `Code.js` `Ai.js` `Prompt.js` `index.html` `Logo.html` |

- 参加者のURL：`…/exec?event=イベントID`。受付中のイベントにしか回答できない（開け閉めはファシリテーター画面。反映まで最大30秒）
- 入力はスマホの中に一時保存する（再読み込み・タブ切り替えでも続きから）。送信は1端末1回
- **AIのヒントは、送信のあと参加者の完了画面に出す**（2026-11-30 湯山さん）。参加者用アプリがその場で Gemini を呼び、結果をシートにも書く（同じものが事後メールに入る）
  - 無料枠の回数制限に合わせ、1分あたり8回まで（参加者用のスクリプト プロパティ `GEMINI_RPM`）。超えた人は「順番待ち」で8秒おきに再試行し、約2分で出なければ「メールでお届けします」
  - 画面に出すのは点検を通った「完了」だけ。「要確認」「エラー」は画面に出さず、メールで届ける（人が確認してから）
  - 画面で作れなかった分（順番待ちのまま閉じた・エラー）は、イベント後にファシリテーター画面の「AIを実行」でまとめて付ける（1回約4分半まで。残りは再実行）
- AIの呼び出しと点検は `facilitator/Ai.js` `facilitator/Prompt.js` が正本。参加者用には `_dev/sync_shared.sh` でコピーする
- AIの返事は点検して、断定の言い回し・17分類にない名称・書き方の例の丸写し・AIが要確認とした回答を「要確認」で止める。要確認は人がOKしたものだけメールに入れる
- 「差し込み用シートを作る」で、メールアドレスと本文をシート `差し込み_イベントID` に書き出す。**メールの送信はしない**（いつものメールに差し込む）

### スプレッドシート `2026_MK_自己分析ゲーム`（湯山さんのマイドライブ・共有なし）

| シート | 列 |
|---|---|
| イベント | `event_id` `name` `date` `is_open` `memo` |
| 回答 | `submitted_at` `event_id` `client_id` `email` `consent` `desired_field` `keywords` `kw1〜3` `verb1〜3` `sent1〜3` `ai_status`（未処理／完了／要確認／エラー）`needs_review` `review_reason` `approved` `summary_comment` `field1_name` `field1_reason` `field2_name` `field2_reason` `desired_field_hint` `theme_hint` `ai_at` `ai_raw` |
| 進行 | `at` `event_id` `client_id` `step`（1／2／3／done） |
| 除外 | `event_id` `verb` `at` `by` |

### ローカル確認

`python3 _dev/build_preview.py` → `_dev/preview_participant.html?event=test` と `_dev/preview_facilitator.html`。
本物の Code.js をモックのシートで動かす。シートはブラウザに保存されるので、参加者用で送った回答がファシリテーター用に出る。
`?reset=1`（初期化）`?as=staff@aoaoi.work`（管理者以外）`?ai=ng|bad|error`（AIの返事を変える）`?nokey=1`

## 公開中（2026-11-29）

| | URL | エディタ |
|---|---|---|
| 参加者用 | https://script.google.com/macros/s/AKfycbwoacDyZLHMf3QEdyEHdC1gTZHvrp-wBVGyq0ghugTDFy0-QXxbCsZ9auVQ41saWatwlQ/exec?event=イベントID | https://script.google.com/d/1sz72vBdILvpJ0AgrdfAz-gVF1ULHpkkS4zpMIEu-sMM69QxmmIxBYwrl/edit |
| ファシリテーター用 | https://script.google.com/a/macros/aoaoi.jp/s/AKfycbzk11vaONmJdq-d8Wn4kK733uk_DTPRKDktPmRcp581jmPPm54uxP3lNugJ4naOARQK/exec | https://script.google.com/d/16lm1WVq9ER7qQQlC4ioQ-tNFocIBvHu_gOviT7eDmSeDstGVQlYEZFZO/edit |

- シート：`2026_MK_自己分析ゲーム`（`1jZ28whwcIqBqoEy5uaF3xdaQhTBYYnGauo09G8eus0k`。湯山さんのマイドライブ・共有なし）
- 更新するとき：各フォルダで `clasp push` → `clasp create-deployment -i <デプロイID> -d "説明"`（URLを変えない）
  - 参加者用のデプロイID：`AKfycbwoacDyZLHMf3QEdyEHdC1gTZHvrp-wBVGyq0ghugTDFy0-QXxbCsZ9auVQ41saWatwlQ`
  - ファシリテーター用のデプロイID：`AKfycbzk11vaONmJdq-d8Wn4kK733uk_DTPRKDktPmRcp581jmPPm54uxP3lNugJ4naOARQK`

## 初回の公開手順（湯山さんのアカウントで）

1. ファシリテーター用：`cd facilitator` → `clasp create --type standalone --title "自己分析ゲーム ファシリテーター" --rootDir .` → `clasp push`
2. エディタで `setupSheets` を実行 → ログのIDを `participant/Code.js` の `SPREADSHEET_ID` に入れる
3. 参加者用：`cd participant` → `clasp create --type standalone --title "AOI 自己分析ゲーム" --rootDir .` → `clasp push` → エディタで `authorize` を実行（権限の承認）→ デプロイ（全員）
4. ファシリテーター用のスクリプト プロパティに `GEMINI_API_KEY`（必須）、`PARTICIPANT_URL`（参加者用の …/exec）、`GEMINI_MODEL`（任意。既定 `gemini-flash-lite-latest`。提供終了・遅いときは `listModels` で探す）を入れる → エディタで `testGemini` → デプロイ（ドメイン内）
5. ファシリテーター画面の `test` イベントで、スマホから一通り試す。本番のイベントは「受付・イベント」で作る

⚠ Workspace の管理設定で「ドメイン外にウェブアプリを公開できない」になっていると、3の「全員」が選べない。その場合は管理者に確認する。

## 決まったこと（2026-11-29 湯山さん）

- プロンプトは「合わせた版」（安全弁・needs_review・志望学部あり）
- AIはイベント後にまとめて呼ぶ
- 事後メールは、AIの結果を人が確認してから、いつものメールに差し込む
- 最初に使うイベントと日付は、まだ決めない
- 学部系統は合格実績分析の17分類に揃える（`facilitator/Prompt.js` の `FIELD_LIST`）
- 参加者用のスクリプト プロパティにも `GEMINI_API_KEY` を入れる（完了画面でAIを呼ぶため）
- **Gemini API は無料枠で使う**（メールアドレスはAIに送らないため）。代わりに、STEP 3 に「名前・学校名・連絡先は書かないでね」を出し、同意文に「AIに送った内容は提供元（Google）がサービスの改善に使うことがある」と書く。呼び出しは6.5秒間隔（無料枠の1分10回に合わせる。スクリプト プロパティ `GEMINI_INTERVAL_MS` で変えられる）。ファシリテーター画面の一括実行は、50人分で約6分なので「AIを実行」は2回押す

## インタレストカード化（2026-11-30 公開）

ワークの流れ（発散→収束→動詞と文）はそのままにして、見せ方をカードにした。**変えたのは `participant/index.html` の画面だけ。** 送るデータ・シートの列・サーバーの関数・AI・ファシリテーター画面は変えていない。

| STEP | 変えたところ |
|---|---|
| 1 発散 | 書き出した言葉が1枚ずつカードになり、「手札」として並ぶ（×で外せる） |
| 2 収束 | シャッフルした手札から3枚を「引く」。引いた順に1〜3の番号が付く |
| 3 動詞と文 | 入力の下に「できあがるカード」を出し、書いたそばから反映する |
| 見出し | アプリ名・タブ名・ヘッダーを「インタレストカード」、トップの見出しを「3STEPで、あなたの「好き」をカードにしよう」に（2026-11-30 湯山さん）。旧見出し「あなたに合う学部が見つかるかも？」は「向いている」に近いので外した |
| 完了 | 3枚の**インタレストカード**（大きく＝本人の文／小さく＝#キーワード・#動詞）。AIのヒントはその下（今までどおり） |

- ローカルで全STEP・送信・AIの表示まで確認済み。**2026-11-30 公開（参加者用 @3・ファシリテーター用 @6、URLは同じ）**、GitHub interests_cards に送信済み。ドライブ `02_本番/` に写しを置いた（前の版は `02_本番/旧_20261129/`。Ai.js・Prompt.js は変更なし）
- ファシリテーター画面の名前も「インタレストカード｜ファシリテーター」に変えた（2026-11-30 湯山さん）。シート名 `2026_MK_自己分析ゲーム` は変えていない（参照しているIDは変わらないが、`SPREADSHEET_NAME` は新しく作るときの名前）
- ドライブのフォルダ名は `04_インタレストカード`、GitHub は `interests_cards` に改名（2026-11-30 湯山さん。途中で `self-analysis_cards` を経由）
- **ローカルのフォルダ名 `apps-script/self-analysis/` は変えない**（2026-11-30 湯山さん A）。変えると subtree の履歴がつながらず、GitHub への送信が上書きになるため

## 未決

- インタレストカード化：カードの裏面にAIのヒントを載せるか／公開する時期（イベントの合間に）

1. 同意文の文面の確認（参加者用 STEP 3 の「入力した内容の使い道」）。AIへの送信と無料枠の扱いを含むので、法務にも確認したい
