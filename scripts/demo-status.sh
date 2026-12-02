#!/usr/bin/env bash
# デモ作成の状態をアプリに書き戻す（GitHub Actions から使う）
# 使い方: demo-status.sh <案件番号> <waiting|running|done|failed> [ログURL] [メッセージ]
# 必要な環境変数: APP_ORIGIN（例 https://kanryouhoukoku-kanri.pages.dev）, INTEGRATION_TOKEN（合言葉。出力しない）
set -euo pipefail
: "${APP_ORIGIN:?APP_ORIGIN が未設定です}" "${INTEGRATION_TOKEN:?INTEGRATION_TOKEN が未設定です}"
body=$(jq -n --arg c "$1" --arg s "$2" --arg l "${3:-}" --arg m "${4:-}" --arg t "$INTEGRATION_TOKEN" \
  '{caseNo:$c,state:$s,logUrl:$l,message:$m,token:$t}')
curl -sS -o /dev/null -w "demo-status %{http_code}\n" -X POST "$APP_ORIGIN/api/demo-status" \
  -H "Content-Type: application/json" --data-binary @- <<<"$body"
