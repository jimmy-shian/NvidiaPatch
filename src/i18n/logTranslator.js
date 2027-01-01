/**
 * Dynamically translates server-generated log messages into English or Japanese.
 * If the target language is Traditional Chinese (zh-TW) or undefined, returns the original message.
 */
const translationRules = [
  // 1. Settings & API actions
  {
    regex: /已更新參數設定：每輪等待 (.*?)秒, 請求逾時 (.*?)秒, 串流逾時 (.*?)秒, 測試逾時 (.*?)秒, 模型失敗冷卻 (.*?)秒, 金鑰防併發等待 (.*?)秒, URL: (.*?), PORT: (.*?), 最大重試: (.*?)輪, 空回傳重試: (.*?)次, 內容校驗: (.*?), 實際單價: Prompt (.*?) \/ Completion (.*?) \((.*?)\/百萬tokens\), 參考單價: Prompt (.*?) \/ Completion (.*?)$/,
    en: "Updated settings: Round delay $1s, Request timeout $2s, Stream timeout $3s, Test timeout $4s, Model cooldown $5s, Key concurrency delay $6s, URL: $7, PORT: $8, Max retry: $9 rounds, Empty response retry: $10 times, Content validation: $11, Actual pricing: Prompt $12 / Completion $13 ($14/M tokens), Reference pricing: Prompt $15 / Completion $16",
    ja: "設定を更新しました：ラウンド遅延 $1秒、要求タイムアウト $2秒、ストリームタイムアウト $3秒、テストタイムアウト $4秒、モデルクールダウン $5秒、キー同時実行遅延 $6秒、URL: $7、PORT: $8、最大試行: $9ラウンド、空レスポンス再試行: $10回、コンテンツ検証: $11、実際価格: プロンプト $12 / 補完 $13 ($14/百万tokens)、参考価格: プロンプト $15 / 補完 $16"
  },
  {
    regex: /已清空 Token 累加計數與使用量日誌。/,
    en: "Cleared token usage statistics and logs.",
    ja: "Token統計情報と使用状況ログをクリアしました。"
  },
  {
    regex: /已新增 API Key：(.*)/,
    en: "Added API Key: $1",
    ja: "APIキーを追加しました: $1"
  },
  {
    regex: /已刪除 API Key ID：(.*)/,
    en: "Deleted API Key ID: $1",
    ja: "APIキーIDを削除しました: $1"
  },
  {
    regex: /開始手動測試所有 API Key 連線狀態。/,
    en: "Started manual testing of all API keys connection status.",
    ja: "すべてのAPIキーの接続ステータスの手動テストを開始しました。"
  },
  {
    regex: /API Key 測試完成：(\d+)\/(\d+) 把 Key 可用。/,
    en: "API Key testing completed: $1/$2 keys available.",
    ja: "APIキーテスト完了: $1/$2 個のキーが利用可能です。"
  },
  {
    regex: /已更新第 (\d+) 組模型順位：(.*)/,
    en: "Updated priority for Model Group $1: $2",
    ja: "グループ $1 のモデル優先度を更新しました: $2"
  },
  {
    regex: /已切換目前使用的模型順位組別為第 (\d+) 組。/,
    en: "Switched active model priority group to Group $1.",
    ja: "現在使用中のモデル優先度グループを第 $1 グループに切り替えました。"
  },
  {
    regex: /開始從 NVIDIA Build 目錄同步 Free Endpoint 模型清單。/,
    en: "Started syncing Free Endpoint models from NVIDIA Build directory.",
    ja: "NVIDIA Build ディレクトリから Free Endpoint モデルリストの同期を開始しました。"
  },
  {
    regex: /Free Endpoint 模型清單同步完成：解析 (\d+) 個，入庫 (\d+) 個(.*)。來源：(.*)/,
    en: "Free Endpoint models sync completed: parsed $1, saved $2$3. Source: $4",
    ja: "Free Endpoint モデルリスト同期完了: 解析 $1 個、保存 $2 個$3。ソース: $4"
  },
  {
    regex: /同步模型失敗：(.*)/,
    en: "Failed to sync models: $1",
    ja: "モデルの同期に失敗しました: $1"
  },
  {
    regex: /已新增自訂規範：「(.*?)」/,
    en: "Added custom rule: \"$1\"",
    ja: "カスタム開発規範を追加しました: 「$1」"
  },
  {
    regex: /已更新自訂規範 ID：(.*)/,
    en: "Updated custom rule ID: $1",
    ja: "カスタム開発規範IDを更新しました: $1"
  },
  {
    regex: /已刪除自訂規範 ID：(.*)/,
    en: "Deleted custom rule ID: $1",
    ja: "カスタム開発規範IDを削除しました: $1"
  },
  {
    regex: /已手動清除 (\d+) 個模型的暫時跳過冷卻狀態。/,
    en: "Manually cleared cooldown status for $1 models.",
    ja: "$1 個のモデルのテンポラリスキップ状態を手動でクリアしました。"
  },
  {
    regex: /模型「(.*?)」已進入 (\d+) 秒暫時跳過狀態；原因：(.*)/,
    en: "Model \"$1\" entered $2s temporary cooldown; Reason: $3",
    ja: "モデル「$1」は $2 秒間のテンポラリスキップ状態に入りました。原因: $3"
  },

  // 2. Request details - Prefixes with 請求 #ID
  {
    regex: /請求 #(\d+) 已收到（stream=(true|false)），(由客戶端 API Key\/Header 指定第 (\d+) 組|使用目前啟用的第 (\d+) 組)模型順位，開始調度。/,
    en: "Request #$1 received (stream=$2), scheduling models ($3).",
    ja: "リクエスト #$1 を受信しました (stream=$2)。$3のモデル優先度を使用してスケジューリングを開始します。"
  },
  {
    regex: /請求 #(\d+)：HTTP 回應完成但狀態碼為 (\d+)。/,
    en: "Request #$1: HTTP response completed with status code $2.",
    ja: "リクエスト #$1：HTTPレスポンス完了（ステータスコード: $2）。"
  },
  {
    regex: /請求 #(\d+)：客戶端在 Gateway 回傳完成前中斷連線，停止後續模型調度。/,
    en: "Request #$1: Client disconnected before gateway finished response; stopping subsequent model scheduling.",
    ja: "リクエスト #$1：Gatewayの返記完了前にクライアントの接続が切断されたため、以降のモデルスケジュールを停止します。"
  },
  {
    regex: /請求 #(\d+) 已拒絕：(.*)/,
    en: "Request #$1 rejected: $2",
    ja: "リクエスト #$1 は拒否されました: $2"
  },
  {
    regex: /請求 #(\d+)：金鑰 ID (\d+) 目前狀態為「(.*?)」（非 active），直接跳過。/,
    en: "Request #$1: Key ID $2 is currently \"$3\" (not active), skipping directly.",
    ja: "リクエスト #$1：キーID $2 は現在「$3」状態（非アクティブ）のため、スキップします。"
  },
  {
    regex: /請求 #(\d+)：Key ID (\d+) 已預約在 (.*?) 送出（跨 Session 排隊等待 (.*?) 秒）。/,
    en: "Request #$1: Key ID $2 reserved to send at $3 (queuing $4 seconds across sessions).",
    ja: "リクエスト #$1：キーID $2 は $3 に送信が予約されました（セッション間待機時間: $4 秒）。"
  },
  {
    regex: /請求 #(\d+)：金鑰 ID (\d+) 在排隊等待期間狀態變更為「(.*?)」，取消本次發送。/,
    en: "Request #$1: Key ID $2 status changed to \"$3\" during queuing wait; cancelled sending.",
    ja: "リクエスト #$1：キーID $2 が待機期間中に「$3」状態に変更されたため、送信をキャンセルしました。"
  },
  {
    regex: /請求 #(\d+)：金鑰排隊等待完成後檢測到用戶端已中斷連線，取消對 Key ID (\d+) 的 NVIDIA 請求發送。/,
    en: "Request #$1: Detected client disconnection after key queue completion; cancelled NVIDIA request for Key ID $2.",
    ja: "リクエスト #$1：キーの待機完了後にクライアント切断を検出したため、キーID $2 への NVIDIA リクエスト送信をキャンセルしました。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」使用 Key ID (\d+) 收到 NVIDIA HTTP 200，開始校驗回傳內容。/,
    en: "Request #$1: Model \"$2\" using Key ID $3 received NVIDIA HTTP 200; validating response content.",
    ja: "リクエスト #$1：モデル「$2」はキーID $3 を使用して NVIDIA HTTP 200 を受信しました。レスポンスの検証を開始します。"
  },
  {
    regex: /請求 #(\d+)：Key ID (\d+) 遇到 429 速率限制，該 Key 進入 30 秒冷卻，改用下一把 Key 繼續同一模型「(.*?)」。/,
    en: "Request #$1: Key ID $2 hit 429 Rate Limit (30s cooldown); rotating to next key for model \"$3\".",
    ja: "リクエスト #$1：キーID $2 が 429 レート制限に達しました (30秒間クールダウン)。次のキーを使用してモデル「$3」を再試行します。"
  },
  {
    regex: /請求 #(\d+)：Key ID (\d+) 回傳 HTTP (\d+)，已設為停用，改用下一把 Key 繼續同一模型「(.*?)」。/,
    en: "Request #$1: Key ID $2 returned HTTP $3 (marked inactive); rotating to next key for model \"$4\".",
    ja: "リクエスト #$1：キーID $2 が HTTP $3 を返しました。無効に設定し、次のキーを使用してモデル「$4」を再試行します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」回傳 HTTP 404，判定為模型層級失敗，立即切換下一個模型。錯誤：(.*)/,
    en: "Request #$1: Model \"$2\" returned HTTP 404 (model-level failure); switching to next model immediately. Error: $3",
    ja: "リクエスト #$1：モデル「$2」が HTTP 404 を返しました。モデルエラーと判定し、次のモデルに切り替えます。エラー: $3"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」回傳 HTTP (\d+)，判定為模型層級失敗，立即切換下一個模型。錯誤：(.*)/,
    en: "Request #$1: Model \"$2\" returned HTTP $3 (model-level failure); switching to next model immediately. Error: $4",
    ja: "リクエスト #$1：モデル「$2」が HTTP $3 を返しました。モデルエラーと判定し、次のモデルに切り替えます。エラー: $4"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」回傳 HTTP 400（長度超出限制），判定為模型層級失敗，立即切換下一個模型。錯誤：(.*)/,
    en: "Request #$1: Model \"$2\" returned HTTP 400 (context length limit exceeded); switching to next model immediately. Error: $3",
    ja: "リクエスト #$1：モデル「$2」が HTTP 400（コンテキスト長の上限超過）を返しました。モデルエラーと判定し、次のモデルに切り替えます。エラー: $3"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」回傳 HTTP 400（模型已降級），判定為模型層級失敗，立即切換下一個模型。錯誤：(.*)/,
    en: "Request #$1: Model \"$2\" returned HTTP 400 (model degraded); switching to next model immediately. Error: $3",
    ja: "リクエスト #$1：モデル「$2」が HTTP 400（モデル已デグレード）。モデルエラーと判定し、次のモデルに切り替えます。エラー: $3"
  },
  {
    regex: /請求 #(\d+)：NVIDIA 回傳不可重試的 HTTP (\d+)，停止本次調度。錯誤：(.*)/,
    en: "Request #$1: NVIDIA returned non-retryable HTTP $2; stopping dispatch. Error: $3",
    ja: "リクエスト #$1：NVIDIA から再試行不可能な HTTP $2 が返されました。スケジュールを停止します。エラー: $3"
  },
  {
    regex: /請求 #(\d+)：客戶端已中斷連線，取消模型「(.*?)」的 NVIDIA 請求。/,
    en: "Request #$1: Client disconnected; cancelled NVIDIA request for model \"$2\".",
    ja: "リクエスト #$1：クライアントの接続が切断されました。モデル「$2」の NVIDIA リクエストをキャンセルします。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」使用 Key ID (\d+) 發生逾時，立即切換下一個模型，不再測試此模型的其他 Key。/,
    en: "Request #$1: Model \"$2\" using Key ID $3 timed out; switching to next model immediately (no other keys for this model will be tested).",
    ja: "リクエスト #$1：キーID $3 を使用したモデル「$2」でタイムアウトが発生しました。次のモデルに直ちに切り替えます（同モデルの他のキーはテストしません）。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」使用 Key ID (\d+) \[API 端連線異常\] 發生網路或連線錯誤，屬 server 端問題。錯誤：(.*)/,
    en: "Request #$1: Model \"$2\" using Key ID $3 hit network/connection error (server-side issue). Error: $4",
    ja: "リクエスト #$1：キーID $3 を使用したモデル「$2」でネットワークエラーが発生しました（サーバー側の問題）。エラー: $4"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」使用 Key ID (\d+) 發生網路或連線錯誤，立即切換下一個模型。錯誤：(.*)/,
    en: "Request #$1: Model \"$2\" using Key ID $3 hit network error; switching to next model immediately. Error: $4",
    ja: "リクエスト #$1：キーID $3 を使用したモデル「$2」でネットワークエラーが発生しました。次のモデルに直ちに切り替えます。エラー: $4"
  },
  {
    regex: /請求 #(\d+)：\[網路中斷防護\] 偵測到近期連續網路失敗，等待網路恢復 ([\d.]+) 秒後再嘗試模型「(.*?)」。/,
    en: "Request #$1: [Network outage guard] Consecutive network failures detected; waiting $2s for network recovery before retrying model \"$3\".",
    ja: "リクエスト #$1：[ネットワーク断ガード] 連続するネットワーク障害を検出。回復まで $2 秒待ってからモデル「$3」を再試行します。"
  },
  {
    regex: /請求 #(\d+)：\[網路中斷防護\] 已連續 (\d+) 次連線失敗，全域暫停發送 (\d+) 秒等待網路恢復（指數退避），此期間不會將模型標記為失敗。/,
    en: "Request #$1: [Network outage guard] $2 consecutive connection failures; pausing all upstream sends for $3s (exponential backoff). Models will not be marked as failed during this period.",
    ja: "リクエスト #$1：[ネットワーク断ガード] $2 回連続で接続失敗。指数バックオフにより $3 秒間すべての送信を一時停止します。この間、モデルは失敗としてマークされません。"
  },
  {
    regex: /請求 #(\d+)：\[網路中斷防護\] 客戶端已於網路恢復等待期間中斷連線，取消模型「(.*?)」的請求。/,
    en: "Request #$1: [Network outage guard] Client disconnected while waiting for network recovery; cancelled request for model \"$2\".",
    ja: "リクエスト #$1：[ネットワーク断ガード] ネットワーク回復待ちの間にクライアントが切断されました。モデル「$2」のリクエストをキャンセルします。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」\[圖片輸入不支援 \(HTTP 200 假成功\)\] 上游未啟用多模態處理（(.*?)），已記錄此模型不支援圖片，將自動略過圖片並保留文字重送。/,
    en: "Request #$1: Model \"$2\" [Image input unsupported (HTTP 200 fake success)] Upstream multimodal processing is not enabled ($3); recorded that this model does not support images, will strip images and resend text only.",
    ja: "リクエスト #$1：モデル「$2」[画像入力非対応 (HTTP 200 偽成功)] アップストリームでマルチモーダル処理が無効です（$3）。このモデルは画像非対応と記録し、画像を除外してテキストのみで再送します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」不支援圖片輸入（已記錄能力），立即略過圖片並重試同一模型。/,
    en: "Request #$1: Model \"$2\" does not support image input (capability recorded); stripping images and retrying the same model immediately.",
    ja: "リクエスト #$1：モデル「$2」は画像入力に対応していません（能力を記録済み）。画像を除外して同じモデルを即時再試行します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」第 (\d+) 輪因不支援圖片輸入觸發剝圖重試，立即重試同一模型。/,
    en: "Request #$1: Model \"$2\" round $3 triggered image-stripping retry due to unsupported image input; retrying the same model immediately.",
    ja: "リクエスト #$1：モデル「$2」の第 $3 ラウンドで画像入力非対応により画像除外再試行が発生。同じモデルを即時再試行します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」因不支援圖片輸入已自動剝圖，立即重試（不等待）。/,
    en: "Request #$1: Model \"$2\" images stripped automatically due to unsupported image input; retrying immediately (no wait).",
    ja: "リクエスト #$1：モデル「$2」は画像入力非対応のため画像を自動除外し、待機なしで即時再試行します。"
  },
  {
    regex: /請求 #(\d+)：客戶端已於網路恢復等待期間中斷連線，取消模型「(.*?)」的請求。/,
    en: "Request #$1: Client disconnected while waiting for network recovery; cancelled request for model \"$2\".",
    ja: "リクエスト #$1：ネットワーク回復待ちの間にクライアントが切断されました。モデル「$2」のリクエストをキャンセルします。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」串流內容校驗失敗（(.*?)），判定為回傳格式失敗，改用下一把 Key 重試同一模型。/,
    en: "Request #$1: Model \"$2\" stream content validation failed ($3); retrying same model with next key.",
    ja: "リクエスト #$1：モデル「$2」のストリームコンテンツ検証に失敗しました（$3）。フォーマットエラーと判定し、次のキーで同モデルを再試行します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」串流讀取發生逾時（(.*?)），判定為模型層級失敗，立即切換下一個模型。/,
    en: "Request #$1: Model \"$2\" stream read timed out ($3); switching to next model immediately.",
    ja: "リクエスト #$1：モデル「$2」のストリーム読み込みがタイムアウトしました（$3）。モデルエラーと判定し、次のモデルに直ちに切り替えます。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」串流讀取或校驗失敗（(.*?)），判定為回傳格式失敗，改用下一把 Key 重試同一模型。/,
    en: "Request #$1: Model \"$2\" stream read/validation failed ($3); retrying same model with next key.",
    ja: "リクエスト #$1：モデル「$2」のストリーム読み込みまたは検証に失敗しました（$3）。フォーマットエラーと判定し、次のキーで同モデルを再試行します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」JSON 內容校驗失敗（(.*?)），判定為回傳格式失敗，改用下一把 Key 重試同一模型。/,
    en: "Request #$1: Model \"$2\" JSON validation failed ($3); retrying same model with next key.",
    ja: "リクエスト #$1：モデル「$2」の JSON 検証に失敗しました（$3）。フォーマットエラーと判定し、次のキーで同モデルを再試行します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」JSON 解析失敗（(.*?)），判定為回傳格式失敗，改用下一把 Key 重試同一模型。/,
    en: "Request #$1: Model \"$2\" JSON parsing failed ($3); retrying same model with next key.",
    ja: "リクエスト #$1：モデル「$2」の JSON 解析に失敗しました（$3）。フォーマットエラーと判定し、次のキーで同モデルを再試行します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」無法嘗試，因為目前沒有健康的 API Key。/,
    en: "Request #$1: Model \"$2\" cannot be tried because no healthy API keys are available.",
    ja: "リクエスト #$1：利用可能な健康なAPIキーがないため、モデル「$2」を試行できません。"
  },
  {
    regex: /請求 #(\d+)：第 (\d+)\/(\d+) 輪，嘗試模型「(.*?)」（順位 (\d+)），可用 Key 數：(\d+)。/,
    en: "Request #$1: Round $2/$3, trying model \"$4\" (Priority $5), available keys: $6.",
    ja: "リクエスト #$1：第 $2/$3 ラウンド、モデル「$4」（順位 $5）を試行中。利用可能キー数: $6。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」使用 (.*?)（Key (.*?)\/(.*?)，ID (\d+)）。/,
    en: "Request #$1: Model \"$2\" using $3 (Key $4/$5, ID $6).",
    ja: "リクエスト #$1：モデル「$2」が $3 を使用中（キー $4/$5、ID $6）。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」回傳格式失敗（(.*?)），觸發同模型重試。/,
    en: "Request #$1: Model \"$2\" format failure ($3); retrying same model.",
    ja: "リクエスト #$1：モデル「$2」のフォーマットエラー（$3）。同モデルの再試行をトリガーします。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」發生模型層級失敗（(.*?)），立即略過剩餘 Key 並切換下一個模型。/,
    en: "Request #$1: Model \"$2\" hit model-level failure ($3); skipping remaining keys and switching to next model.",
    ja: "リクエスト #$1：モデル「$2」でモデルエラーが発生しました（$3）。残りのキーをスキップして次のモデルに切り替えます。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」遇到 Key 層級錯誤，繼續嘗試下一把 Key。/,
    en: "Request #$1: Model \"$2\" hit key-level error; rotating to next key.",
    ja: "リクエスト #$1：モデル「$2」でキーエラーが発生しました。次のキーを試します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」本輪所有 Key 都因 Key 層級錯誤失敗。/,
    en: "Request #$1: Model \"$2\" - all keys in this round failed due to key-level errors.",
    ja: "リクエスト #$1：モデル「$2」はこのラウンドのすべてのキーがキーエラーのため失敗しました。"
  },
  {
    regex: /請求 #(\d+)：已成功使用模型「(.*?)」（順位 (\d+)）完成回傳，HTTP 回應已送達客戶端（(.*?) ms）。\[Tokens: (.*?)\]/,
    en: "Request #$1: Successfully completed response using model \"$2\" (Priority $3) in $4 ms. [Tokens: $5]",
    ja: "リクエスト #$1：モデル「$2」（順位 $3）を使用して正常にレスポンスを返却しました。クライアント到達時間: $4 ms。[Tokens: $5]"
  },
  {
    regex: /請求 #(\d+)：已成功使用模型「(.*?)」（順位 (\d+)）完成回傳，HTTP 回應已送達客戶端（(.*?) ms）。/,
    en: "Request #$1: Successfully completed response using model \"$2\" (Priority $3) in $4 ms.",
    ja: "リクエスト #$1：モデル「$2」（順位 $3）を使用して正常にレスポンスを返却しました。クライアント到達時間: $4 ms。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」在 Gateway 包裝回傳時失敗（(.*?)），改切下一個模型。/,
    en: "Request #$1: Model \"$2\" packaging response failed ($3); switching to next model.",
    ja: "リクエスト #$1：モデル「$2」のレスポンスパッケージ化に失敗しました（$3）。次のモデルに切り替えます。"
  },
  {
    regex: /請求 #(\d+)：目前沒有健康的 API Key，停止模型切換。/,
    en: "Request #$1: No healthy API keys available; stopping model switching.",
    ja: "リクエスト #$1：健康なAPIキーがありません。モデル切り替えを停止します。"
  },
  {
    regex: /請求 #(\d+)：遇到不可重試錯誤 HTTP (\d+)，停止調度。/,
    en: "Request #$1: Encountered non-retryable HTTP $2; stopping dispatch.",
    ja: "リクエスト #$1：再試行不可能な HTTP $2 エラーに遭遇しました。スケジュールを停止します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」第 (\d+) 輪判定為模型層級失敗，跳過剩餘輪次並切換下一個模型。/,
    en: "Request #$1: Model \"$2\" round $3 hit model-level failure; skipping remaining rounds and switching to next model.",
    ja: "リクエスト #$1：モデル「$2」の第 $3 ラウンドでモデルエラーが検出されました。残りのラウンドをスキップし、次のモデルに切り替えます。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」第 (\d+) 輪回傳格式失敗，立即重試同一模型。/,
    en: "Request #$1: Model \"$2\" round $3 format validation failed; retrying same model immediately.",
    ja: "リクエスト #$1：モデル「$2」の第 $3 ラウンドでフォーマット検証に失敗しました。直ちに同モデルを再試行します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」第 (\d+) 輪僅發生 Key 層級錯誤。/,
    en: "Request #$1: Model \"$2\" round $3 only encountered key-level errors.",
    ja: "リクエスト #$1：モデル「$2」の第 $3 ラウンドでキーエラーのみが発生しました。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」未能完成本次請求，嘗試下一個模型。/,
    en: "Request #$1: Model \"$2\" failed to complete request; trying next model.",
    ja: "リクエスト #$1：モデル「$2」はリクエストを完了できませんでした。次のモデルを試します。"
  },
  {
    regex: /請求 #(\d+)：所有模型都無法完成請求(.*)。/,
    en: "Request #$1: All configured models failed to complete request$2.",
    ja: "リクエスト #$1：設定されたすべてのモデルでリクエストを完了できませんでした$2。"
  },
  {
    regex: /請求 #(\d+)：客戶端已中斷，停止後續模型調度。/,
    en: "Request #$1: Client disconnected; stopping subsequent model dispatching.",
    ja: "リクエスト #$1：クライアント接続が切断されました。スケジュールを停止します。"
  },
  {
    regex: /請求 #(\d+)：客戶端已中斷，停止模型順位調度。/,
    en: "Request #$1: Client disconnected; stopping model priority scheduling.",
    ja: "リクエスト #$1：クライアント接続が切断されました。モデル優先度スケジュールを停止します。"
  },
  {
    regex: /請求 #(\d+)：開始調度模型「(.*?)」（順位 (\d+)）。/,
    en: "Request #$1: Started scheduling model \"$2\" (Priority $3).",
    ja: "リクエスト #$1：モデル「$2」（順位 $3）のスケジュールを開始します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」第 (\d+) 輪回傳格式失敗，立即重試同一模型。/,
    en: "Request #$1: Model \"$2\" round $3 format validation failed; retrying same model immediately.",
    ja: "リクエスト #$1：モデル「$2」の第 $3 ラウンドでフォーマットエラーが発生しました。直ちに同モデルを再試行します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」因回傳格式失敗立即重試，不等待。/,
    en: "Request #$1: Model \"$2\" format validation failed; retrying same model immediately without delay.",
    ja: "リクエスト #$1：モデル「$2」はフォーマットエラーのため、待機なしで直ちに再試行します。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」只有 Key 層級錯誤，等待 (.*?) 秒後進入第 (\d+) 輪。/,
    en: "Request #$1: Model \"$2\" only hit key errors; waiting $3s to enter Round $4.",
    ja: "リクエスト #$1：モデル「$2」でキーエラーのみが発生しました。$3秒待機した後に第 $4 ラウンドに入ります。"
  },
  {
    regex: /請求 #(\d+)：Gateway 調度流程發生未預期錯誤：(.*)/,
    en: "Request #$1: Gateway dispatch encountered an unexpected error: $2",
    ja: "リクエスト #$1：Gateway スケジュールプロセスで予期しないエラーが発生しました: $2"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」第 (\d+) 輪判定為模型層級失敗（原因：(.*?)），跳過剩餘輪次並切換下一個模型。/,
    en: "Request #$1: Model \"$2\" round $3 hit model-level failure (Reason: $4); skipping remaining rounds and switching to next model.",
    ja: "リクエスト #$1：モデル「$2」の第 $3 ラウンドでモデルエラーが検出されました（原因: $4）。残りのラウンドをスキップし、次のモデルに切り替えます。"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」\[API 端伺服器錯誤 \(HTTP 200 假成功\)\] (.*)/,
    en: "Request #$1: Model \"$2\" [Upstream Server Error (HTTP 200 fake success)] $3",
    ja: "リクエスト #$1：モデル「$2」[APIサーバーエラー (HTTP 200 偽成功)] $3"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」\[輸入端內容審查 \/ 安全拒絕\] (.*)/,
    en: "Request #$1: Model \"$2\" [Input Content Moderation / Safety Refusal] $3",
    ja: "リクエスト #$1：モデル「$2」[入力コンテンツ審査 / 安全拒否] $3"
  },
  {
    regex: /請求 #(\d+)：模型「(.*?)」\[API 端讀取超時\] (.*)/,
    en: "Request #$1: Model \"$2\" [Upstream Read Timeout] $3",
    ja: "リクエスト #$1：モデル「$2」[API読み込みタイムアウト] $3"
  },
  {
    regex: /\[模型測試\] 使用 Key (.*?) 測試模型「(.*?)」（第 (\d+)\/(\d+) 把）。/,
    en: "[Key Test] Testing model \"$2\" using key $1 (Key $3/$4).",
    ja: "[モデルテスト] キー $1 を使用してモデル「$2」をテスト中 (キー $3/$4)。"
  },
  {
    regex: /\[模型測試\] Key ID (\d+) 收到 NIM HTTP (\d+)：(.*)/,
    en: "[Key Test] Key ID $1 received HTTP $2: $3",
    ja: "[モデルテスト] キーID $1 は NIM HTTP $2 を受信しました: $3"
  },
  {
    regex: /\[模型測試\] 模型「(.*?)」\[圖片輸入不支援 \(HTTP 200 假成功\)\] 上游未啟用多模態處理（(.*?)），已記錄此模型不支援圖片，將自動略過圖片並保留文字重送。/,
    en: "[Model Test] Model \"$1\" [Image input unsupported (HTTP 200 fake success)] Upstream multimodal processing is not enabled ($2); recorded that this model does not support images, will strip images and resend text only.",
    ja: "[モデルテスト] モデル「$1」[画像入力非対応 (HTTP 200 偽成功)] アップストリームでマルチモーダル処理が無効です（$2）。このモデルは画像非対応と記録し、画像を除外してテキストのみで再送します。"
  },
  {
    regex: /\[模型測試\] \[API 端伺服器錯誤 \(HTTP 200 假成功\)\] 透傳串流夾帶上游錯誤：(.*)/,
    en: "[Model Test] [Upstream server error (HTTP 200 fake success)] Passthrough stream carried an upstream error: $1",
    ja: "[モデルテスト] [APIサーバーエラー (HTTP 200 偽成功)] パススルーストリームにアップストリームエラーが含まれています: $1"
  },
  {
    regex: /\[模型測試\] 透傳串流回應為空：(.*)/,
    en: "[Model Test] Passthrough stream returned empty: $1",
    ja: "[モデルテスト] パススルーストリームが空で返りました: $1"
  }
];


export function translateLogMessage(message, lang) {
  if (message === undefined || message === null) return "";
  if (typeof message !== 'string') {
    return String(message);
  }
  if (!lang || lang.startsWith("zh")) {
    return message;
  }

  const isJa = lang.startsWith("ja");
  const isEn = lang.startsWith("en");

  // Common word translations applied after regex replacement
  const translateCommonWords = (text) => {
    if (isEn) {
      return text
        .replace(/啟用/g, "enabled")
        .replace(/停用/g, "disabled");
    } else if (isJa) {
      return text
        .replace(/啟用/g, "有効")
        .replace(/停用/g, "無効");
    }
    return text;
  };

  for (const rule of translationRules) {
    if (rule.regex.test(message)) {
      const replacement = isJa ? rule.ja : (isEn ? rule.en : null);
      if (replacement) {
        return translateCommonWords(message.replace(rule.regex, replacement));
      }
    }
  }

  // Fallback direct translations for partial words if no exact pattern matched
  let translated = message;
  if (isEn) {
    translated = translated
      .replace(/已更新參數設定/g, "Updated settings")
      .replace(/已成功使用模型/g, "Successfully used model")
      .replace(/已新增自訂規範/g, "Added custom rule")
      .replace(/已更新自訂規範/g, "Updated custom rule")
      .replace(/已刪除自訂規範/g, "Deleted custom rule");
  } else if (isJa) {
    translated = translated
      .replace(/已更新參數設定/g, "設定を更新しました")
      .replace(/已成功使用模型/g, "モデルの使用に成功しました")
      .replace(/已新增自訂規範/g, "カスタム開発規範を追加しました")
      .replace(/已更新自訂規範/g, "カスタム開発規範を更新しました")
      .replace(/已刪除自訂規範/g, "カスタム開発規範を削除しました");
  }

  return translateCommonWords(translated);
}
