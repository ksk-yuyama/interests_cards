#!/bin/sh
# facilitator/ の共通ファイル（AIの呼び出し・プロンプト）を participant/ にコピーする。直すのは facilitator/ のほうだけ
cd "$(dirname "$0")/.." || exit 1
for f in Ai.js Prompt.js; do
  { echo "// ⚠ このファイルは facilitator/$f のコピー（_dev/sync_shared.sh）。ここを直接直さない"; cat "facilitator/$f"; } > "participant/$f"
done
echo "copied: Ai.js Prompt.js"
