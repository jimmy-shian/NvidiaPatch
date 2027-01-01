/**
 * 模型測試路由 Handler（POST /api/test/chat）
 *
 * 與正式 chat 路由不同之處：
 *  - 不用排隊、不做模型順位調度，僅用一把 Key 試一次
 *  - Key 失敗時遞迴嘗試下一把，直到所有 Key 都失敗
 *  - 內容校驗失敗時以 throw ContentValidationError 觸發下一把 Key
 *  - 使用 TEST_TIMEOUT_MS 而非 REQUEST_TIMEOUT_MS
 */

const { apiKeys, settings } = require('../../database');
const { addLog } = require('../logs/logger');
const { sanitizeChatCompletionBody, applyUpstreamReasoningConversion } = require('../utils/sanitize');
const { smartValidate, formatValidationIssue, isUpstreamErrorContent, extractUpstreamErrorDetail } = require('../engine/contentValidator');
const { classify429Error } = require('../engine/upstreamErrorDetector');
const ContentValidationError = require('../errors/ContentValidationError');
const { resolveChatCompletionsUrl, isCustomUpstreamUrl } = require('../utils/urlHelper');
const {
  generateModelIdCandidates,
  rememberResolvedModelId,
  forgetResolvedModelId
} = require('../utils/modelResolver');
const {
  hasImageContent,
  isUnsupportedVisionError,
  repackageMessagesWithoutImages,
  getModelCapability,
  observeVisionResult
} = require('../utils/modelCapabilities');
const { isContextLimitError } = require('./upstream/sendSingleRequest');
const { formatNetworkError } = require('../utils/networkErrorHelper');

async function handleTestChat(req, res) {
  const { model, messages, stream } = req.body;
  if (!model || !messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'Model and messages array are required' });
  }

  const currentSettings = settings.get();
  const enableContentValidation = currentSettings.ENABLE_CONTENT_VALIDATION;
  const rawBaseUrl = currentSettings.NVIDIA_API_URL || process.env.NVIDIA_API_URL || 'https://integrate.api.nvidia.com/v1';
  const targetUrl = resolveChatCompletionsUrl(rawBaseUrl);
  const isCustomUrl = isCustomUpstreamUrl(rawBaseUrl);
  const candidateModels = isCustomUrl ? [model] : generateModelIdCandidates(model);

  const sanitized = sanitizeChatCompletionBody(req.body, { nvidiaEndpoint: !isCustomUrl });
  const cleanMessages = sanitized.messages;
  const requestHasImages = hasImageContent(cleanMessages);

  let activeKeys = apiKeys.getActiveKeys();
  if (activeKeys.length === 0) {
    if (isCustomUrl) {
      activeKeys = [{ id: 'local', key_value: 'local-key', status: 'active' }];
    } else {
      return res.status(503).json({ error: 'No active/healthy API Keys available in the Gateway pool.' });
    }
  }

  async function attemptTestChat(keyIndex, candIdx = 0, stripImages = false) {
    if (res.destroyed || res.writableEnded) {
      return;
    }

    if (keyIndex >= activeKeys.length) {
      addLog('error', `[模型測試] 所有可用 Key（${activeKeys.length} 把）都無法測試模型「${model}」。`);
      return res.status(502).json({
        error: {
          message: `模型「${model}」測試失敗：所有可用 Key 都無法完成請求。`,
          type: 'api_error',
          code: 'all_keys_failed'
        }
      });
    }

    const upstreamModel = candidateModels[candIdx] || model;
    if (candIdx === 0 && !stripImages && upstreamModel !== model) {
      addLog('info', `[模型測試] 模型 ID「${model}」依規則優先嘗試上游 ID「${upstreamModel}」。`);
    }

    const knownUnsupportedVision = requestHasImages && !stripImages && getModelCapability(upstreamModel)?.supportsVision === false;
    const effectiveStripImages = stripImages || knownUnsupportedVision;
    const effectiveMessages = effectiveStripImages
      ? repackageMessagesWithoutImages(cleanMessages, upstreamModel)
      : cleanMessages;

    if (knownUnsupportedVision) {
      addLog('info', `[模型測試] 模型「${upstreamModel}」已知不支援圖片上傳功能，略過圖片並送出文字與提示。`);
    }

    const forwardBody = {
      ...sanitized,
      model: upstreamModel,
      messages: effectiveMessages,
      stream: !!stream,
      temperature: sanitized.temperature !== undefined ? sanitized.temperature : 1
    };
    if (!isCustomUrl && (
      upstreamModel.toLowerCase().includes('glm')
      || ['none', 'minimal', 'disabled', 'off'].includes(String(forwardBody.reasoning_effort || '').trim().toLowerCase())
    )) {
      applyUpstreamReasoningConversion(forwardBody, upstreamModel);
    }

    const selectedKey = activeKeys[keyIndex];
    const isNumericKey = typeof selectedKey.id === 'number';
    addLog('info', `[模型測試] 使用 Key ...${selectedKey.key_value.substring(selectedKey.key_value.length - 8)} 測試模型「${upstreamModel}」（第 ${keyIndex + 1}/${activeKeys.length} 把）。`);

    const abortController = new AbortController();
    const testTimeoutMs = settings.get().TEST_TIMEOUT_MS || 60000;
    addLog('info', `[模型測試] 使用測試逾時 ${testTimeoutMs / 1000} 秒（TEST_TIMEOUT_MS）。`);

    let isTimedOut = false;
    let isClientDisconnected = false;
    let activeReader = null;

    const timeoutId = setTimeout(() => {
      isTimedOut = true;
      abortController.abort();
    }, testTimeoutMs);

    const onClientClose = () => {
      if (!res.writableEnded) {
        isClientDisconnected = true;
        abortController.abort();
        if (activeReader) {
          activeReader.cancel().catch(() => {});
        }
      }
    };
    const cleanupCloseListener = () => {
      if (typeof res.off === 'function') {
        res.off('close', onClientClose);
      } else if (typeof res.removeListener === 'function') {
        res.removeListener('close', onClientClose);
      }
    };
    if (typeof res.once === 'function') {
      res.once('close', onClientClose);
    }

    try {
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${selectedKey.key_value || 'local-key'}`
        },
        body: JSON.stringify(forwardBody),
        signal: abortController.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errText = await response.text();
        cleanupCloseListener();

        if (response.status === 404) {
          if (!isCustomUrl && candIdx === 0) {
            forgetResolvedModelId(model);
          }
          if (!isCustomUrl && candIdx < candidateModels.length - 1) {
            addLog('info', `[模型測試] 候選模型 ID「${upstreamModel}」回傳 HTTP 404，依規則重試下一個候選「${candidateModels[candIdx + 1]}」。`);
            return attemptTestChat(keyIndex, candIdx + 1);
          }
          const displayModel = upstreamModel !== model ? `${model} -> ${upstreamModel}` : model;
          addLog('error', `[模型測試] [API 端端點錯誤 (HTTP 404)] 模型「${displayModel}」在端點不存在或不支援：${errText.substring(0, 160)}`);
          return res.status(404).json({
            error: {
              message: `[API 端錯誤] 模型「${displayModel}」不存在或端點不支援（HTTP 404）：${errText}`,
              type: 'invalid_request_error',
              code: 'model_not_found'
            }
          });
        }

        if (response.status === 410) {
          addLog('error', `[模型測試] [API 端模型已下架 (HTTP 410)] 模型「${model}」已終止服務或下架：${errText.substring(0, 160)}`);
          return res.status(410).json({
            error: {
              message: `[API 端錯誤] 模型「${model}」已終止服務或下架（HTTP 410 Gone）：${errText}`,
              type: 'invalid_request_error',
              code: 'model_gone'
            }
          });
        }

        if (response.status === 400 || response.status === 422) {
          if (!isCustomUrl) {
            rememberResolvedModelId(model, upstreamModel);
          }
          if (requestHasImages && !effectiveStripImages) {
            observeVisionResult(upstreamModel, { hasImages: true, statusCode: response.status, errText });
            if (isUnsupportedVisionError(errText)) {
              addLog('warning', `[模型測試] 模型「${upstreamModel}」不支援圖片上傳功能（HTTP ${response.status}），自動略過圖片並保留文字重送。`);
              return attemptTestChat(keyIndex, candIdx, true);
            }
          }
          if (response.status === 400 && isContextLimitError(errText)) {
            addLog('warning', `[模型測試] [輸入端長度超限 (HTTP 400)] 模型「${model}」提示詞長度超出上限：${errText.substring(0, 160)}`);
            return res.status(400).json({
              error: {
                message: `[輸入端長度超限] 提示詞長度超出模型上下文上限（HTTP 400）：${errText}`,
                type: 'invalid_request_error',
                code: 'context_length_exceeded'
              }
            });
          }
          addLog('warning', `[模型測試] [輸入端格式/參數錯誤 (HTTP ${response.status})] 模型「${model}」收到 HTTP ${response.status}：${errText.substring(0, 160)}`);
          return res.status(response.status).json({
            error: {
              message: `[輸入端格式錯誤] 請求格式或參數不相容（HTTP ${response.status}）：${errText}`,
              type: 'invalid_request_error',
              code: 'invalid_request_error'
            }
          });
        }

        addLog('warning', `[模型測試] Key ID ${selectedKey.id} 收到 HTTP ${response.status}：${errText}`);

        if (response.status === 401 || response.status === 403) {
          addLog('error', `[模型測試] [API 端金鑰錯誤 (HTTP ${response.status})] Key ID ${selectedKey.id} 授權失敗，已標記為停用。`);
          if (isNumericKey) apiKeys.updateStatus(selectedKey.id, 'inactive', `HTTP ${response.status}: Key revoked/invalid`);
          return attemptTestChat(keyIndex + 1, candIdx);
        } else if (response.status === 429) {
          const classified = classify429Error(errText);
          const shortDetail = classified.detail.substring(0, 160);
          if (classified.isEndpointUnsupported) {
            addLog('warning', `[模型測試] [端點不支援 (HTTP 429)] 模型「${upstreamModel}」不被此端點支援。原因：${shortDetail}`);
            return res.status(400).json({
              error: {
                message: `[端點不支援 (HTTP 429)] 模型「${upstreamModel}」不被此端點支援：${shortDetail}`,
                type: 'endpoint_unsupported',
                code: 'endpoint_unsupported'
              }
            });
          }
          const label = classified.category === 'quota_exhausted' ? '金鑰額度耗盡' : 'API 端速率限制';
          addLog('warning', `[模型測試] [${label} (HTTP 429)] Key ID ${selectedKey.id} 進入 30 秒冷卻。原因：${shortDetail}`);
          if (isNumericKey) apiKeys.recordCooldown(selectedKey.id, 30, shortDetail);
          return attemptTestChat(keyIndex + 1, candIdx);
        } else if (response.status >= 500) {
          addLog('warning', `[模型測試] [API 端伺服器錯誤 (HTTP ${response.status})] 上游伺服器異常，嘗試下一把 Key。`);
          return attemptTestChat(keyIndex + 1, candIdx);
        }

        return res.status(response.status).json({
          error: {
            message: `[API 端異常狀態] HTTP ${response.status}: ${errText}`,
            type: 'invalid_request_error',
            code: 'test_chat_error'
          }
        });
      }

      if (!isCustomUrl && rememberResolvedModelId(model, upstreamModel) && upstreamModel !== model) {
        addLog('info', `[模型測試] 模型「${model}」已驗證對應上游 ID「${upstreamModel}」並寫入暫存。`);
      }
      if (requestHasImages && !effectiveStripImages) {
        observeVisionResult(upstreamModel, { hasImages: true, statusCode: response.status });
      }

      if (stream) {
        const reader = response.body.getReader();
        activeReader = reader;
        let fullContent = '';
        const noValidation = !enableContentValidation;
        let dataChunkCount = 0;
        let finishReason = null;
        let streamError = null;
        let refusalText = null;

        function writeStreamError(message, detail) {
          try {
            if (!res.headersSent) {
              res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform',
                'Connection': 'keep-alive',
                'X-Accel-Buffering': 'no'
              });
            }
            res.write(`data: ${JSON.stringify({
              id: `chatcmpl-test-${Date.now()}-error`,
              object: 'chat.completion.chunk',
              created: Math.floor(Date.now() / 1000),
              model,
              choices: [{
                index: 0,
                delta: { content: `\n\n[Gateway Error] ${message || ''}${detail ? ` (${detail})` : ''}` },
                finish_reason: 'stop'
              }]
            })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
          } catch (e) {
            // ignore
          }
        }

        let hasToolCalls = false;

        // [透傳體檢] ENABLE_CONTENT_VALIDATION=false 時，串流仍須攔截 200 假成功夾帶的
        // 上游錯誤（帶圖打 multimodal 未啟用的節點會拿到 200 + 錯誤 chunk，外觀成功實際拒收），
        // 否則錯誤 chunk 原樣轉發、Playground 解析不到內容 → 空回答且無任何錯誤提示。
        let inspectBuffer = '';
        let testStreamHasContent = false;
        let inspectedChunkCount = 0;
        const inspectDecoder = new TextDecoder();

        // 解析 SSE 行：回傳偵測到的上游錯誤訊息（或 null），並標記是否出現過內容
        function inspectSseLines(lines) {
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:') || trimmed.includes('[DONE]')) continue;
            try {
              const parsed = JSON.parse(trimmed.slice(5).trim());
              inspectedChunkCount += 1;
              if (parsed?.error) {
                return extractUpstreamErrorDetail(parsed.error) || 'upstream error';
              }
              if (parsed?.message && isUpstreamErrorContent(parsed.message)) {
                return String(parsed.message);
              }
              const c0 = parsed?.choices?.[0];
              const delta = c0?.delta;
              const msg = c0?.message;
              const content = (delta && (delta.content || delta.reasoning_content || delta.reasoning || delta.thought || delta.thinking))
                || (msg && (msg.content || msg.reasoning_content || msg.reasoning || msg.thought || msg.thinking))
                || c0?.text || c0?.content;
              if (typeof content === 'string' && content.trim()) {
                testStreamHasContent = true;
                if (content.length <= 500 && isUpstreamErrorContent(content)) {
                  return extractUpstreamErrorDetail(content) || content;
                }
              }
              if (delta?.tool_calls || delta?.function_call || msg?.tool_calls || msg?.function_call || c0?.finish_reason === 'tool_calls' || c0?.finish_reason === 'function_call') {
                hasToolCalls = true;
              }
            } catch (e) {
              // 非 JSON 行略過
            }
          }
          return null;
        }

        function inspectChunkForUpstreamError(rawValue) {
          inspectBuffer += inspectDecoder.decode(rawValue, { stream: true });
          const lines = inspectBuffer.split('\n');
          inspectBuffer = lines.pop() || '';
          return inspectSseLines(lines);
        }

        async function readTestStream() {
          while (true) {
            if (isClientDisconnected || res.destroyed || res.writableEnded) {
              await reader.cancel().catch(() => {});
              return;
            }
            const { done, value } = await reader.read();
            if (isClientDisconnected || res.destroyed || res.writableEnded) {
              await reader.cancel().catch(() => {});
              return;
            }
            if (done) {
              // 沖刷串流緩衝中殘留的最後一行（錯誤可能落在串流結尾且無換行）
              if (inspectBuffer) {
                const tailDetail = inspectSseLines([inspectBuffer + '\n']);
                if (tailDetail && !streamError) streamError = tailDetail;
                inspectBuffer = '';
              }
              if (noValidation) {
                // 透傳模式也要給使用者可見的回饋，避免「空回答且無錯誤」
                if (streamError) {
                  if (requestHasImages && !effectiveStripImages && isUnsupportedVisionError(streamError) && !res.headersSent) {
                    observeVisionResult(upstreamModel, { hasImages: true, statusCode: 200, errText: streamError });
                    addLog('warning', `[模型測試] 模型「${upstreamModel}」[圖片輸入不支援 (HTTP 200 假成功)] 上游未啟用多模態處理（${String(streamError).substring(0, 120)}），已記錄此模型不支援圖片，將自動略過圖片並保留文字重送。`);
                    clearTimeout(timeoutId);
                    cleanupCloseListener();
                    return attemptTestChat(keyIndex, candIdx, true);
                  }
                  addLog('error', `[模型測試] [API 端伺服器錯誤 (HTTP 200 假成功)] 透傳串流夾帶上游錯誤：${streamError}`);
                  writeStreamError('[API 端伺服器錯誤]', streamError);
                  return;
                }
                if (!testStreamHasContent && !hasToolCalls) {
                  const emptyDetail = inspectedChunkCount === 0
                    ? '[API 端異常] 上游建立連線但未發送任何 Chunk（0 chunks）即結束'
                    : `[模型回傳為空] 上游完成推論（接收 ${inspectedChunkCount} 個 Chunk，finish_reason="${finishReason || 'none'}"）但未產生文字內容`;
                  addLog('error', `[模型測試] 透傳串流回應為空：${emptyDetail}`);
                  writeStreamError('模型回傳空內容', emptyDetail);
                  return;
                }
              } else {
                // 1. 檢查上游錯誤（帶圖 + 拒圖錯誤 → 學習能力並剝圖重試同一把 Key）
                if (streamError || isUpstreamErrorContent(fullContent)) {
                  const errDetail = streamError || extractUpstreamErrorDetail(fullContent);
                  addLog('error', `[模型測試｜內容校驗] [API 端伺服器錯誤 (HTTP 200 假成功)] 串流內容為伺服器錯誤訊息：${errDetail}`);
                  if (requestHasImages && !effectiveStripImages && isUnsupportedVisionError(errDetail) && !res.headersSent) {
                    observeVisionResult(upstreamModel, { hasImages: true, statusCode: 200, errText: errDetail });
                    addLog('warning', `[模型測試] 模型「${upstreamModel}」[圖片輸入不支援 (HTTP 200 假成功)] 上游未啟用多模態處理（${String(errDetail).substring(0, 120)}），已記錄此模型不支援圖片，將自動略過圖片並保留文字重送。`);
                    return attemptTestChat(keyIndex, candIdx, true);
                  }
                  if (!res.headersSent) {
                    throw new ContentValidationError(`[API 端伺服器錯誤] ${errDetail}`);
                  }
                  writeStreamError('[API 端伺服器錯誤]', errDetail);
                  return;
                }

                // 2. 檢查審查 / 拒絕
                if (finishReason === 'content_filter' || refusalText) {
                  const refusalMsg = refusalText ? `，原因：${refusalText}` : '';
                  addLog('error', `[模型測試｜內容校驗] [輸入端內容審查 / 安全拒絕] 觸發上游安全審查機制（finish_reason="content_filter"${refusalMsg}）`);
                  if (!res.headersSent) {
                    throw new ContentValidationError(`[輸入端內容審查] 觸發安全審查機制${refusalMsg}`);
                  }
                  writeStreamError('[輸入端內容審查]', `觸發安全審查機制${refusalMsg}`);
                  return;
                }

                // 3. 檢查空內容
                if (!hasToolCalls && (!fullContent || !fullContent.trim())) {
                  let emptyDetail = '';
                  if (dataChunkCount === 0) {
                    emptyDetail = '[API 端異常] 上游建立連線但未發送任何 Chunk（0 chunks）即結束';
                  } else {
                    emptyDetail = `[模型回傳為空] 上游完成推論（接收 ${dataChunkCount} 個 Chunk，finish_reason="${finishReason || 'none'}"）但未產生文字內容`;
                  }
                  addLog('error', `[模型測試｜內容校驗] 串流回應被拒收：${emptyDetail}`);
                  if (!res.headersSent) {
                    throw new ContentValidationError(emptyDetail);
                  }
                  writeStreamError('模型回傳空內容', emptyDetail);
                  return;
                }

                // 4. 標記結構校驗
                if (fullContent && fullContent.trim()) {
                  const validation = smartValidate(fullContent);
                  if (!validation.valid) {
                    const issue = formatValidationIssue(validation);
                    addLog('error', `[模型測試｜內容校驗] [模型生成標記校驗失敗] 偵測到不合法或未閉合標籤：${issue}。`);
                    if (!res.headersSent) {
                      throw new ContentValidationError(fullContent);
                    }
                    writeStreamError('內容校驗失敗', issue);
                    return;
                  }
                }
              }
              if (!res.headersSent) {
                res.writeHead(200, {
                  'Content-Type': 'text/event-stream; charset=utf-8',
                  'Cache-Control': 'no-cache, no-transform',
                  'Connection': 'keep-alive',
                  'X-Accel-Buffering': 'no'
                });
              }
              res.write('data: [DONE]\n\n');
              res.end();
              return;
            }

            // [攔截] 上游錯誤 chunk：在任何寫出之前處理（剝圖重試或回報錯誤）
            if (!streamError) {
              const detected = inspectChunkForUpstreamError(value);
              if (detected) {
                streamError = detected;
                if (requestHasImages && !effectiveStripImages && isUnsupportedVisionError(detected)) {
                  observeVisionResult(upstreamModel, { hasImages: true, statusCode: 200, errText: detected });
                  addLog('warning', `[模型測試] 模型「${upstreamModel}」[圖片輸入不支援 (HTTP 200 假成功)] 上游未啟用多模態處理（${String(detected).substring(0, 120)}），已記錄此模型不支援圖片，將自動略過圖片並保留文字重送。`);
                  await reader.cancel().catch(() => {});
                  clearTimeout(timeoutId);
                  cleanupCloseListener();
                  return attemptTestChat(keyIndex, candIdx, true);
                }
                if (noValidation) {
                  addLog('error', `[模型測試] [API 端伺服器錯誤 (HTTP 200 假成功)] 透傳串流夾帶上游錯誤：${detected}`);
                  await reader.cancel().catch(() => {});
                  writeStreamError('[API 端伺服器錯誤]', detected);
                  return;
                }
                // validation 模式：錯誤 chunk 不轉發給客戶端，串流結束時由下方檢查拋出換下一把 Key
                continue;
              }
            }

            if (!res.headersSent) {
              res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform',
                'Connection': 'keep-alive',
                'X-Accel-Buffering': 'no'
              });
            }

            if (noValidation) {
              res.write(value);
              continue;
            }

            const text = new TextDecoder().decode(value, { stream: true });
            const lines = text.split('\n');
            for (const line of lines) {
              const trimmed = line.trim();
              if (trimmed.startsWith('data:') && !trimmed.includes('[DONE]')) {
                try {
                  const dataStr = trimmed.slice(5).trim();
                  const parsed = JSON.parse(dataStr);
                  dataChunkCount += 1;

                  if (parsed?.error) {
                    streamError = extractUpstreamErrorDetail(parsed.error);
                  } else if (parsed?.message && isUpstreamErrorContent(parsed.message)) {
                    streamError = String(parsed.message);
                  }

                  if (parsed.choices && parsed.choices[0]) {
                    const delta = parsed.choices[0].delta;
                    const msg = parsed.choices[0].message;
                    const txt = parsed.choices[0].text;
                    const content = parsed.choices[0].content;
                    const fReason = parsed.choices[0].finish_reason;
                    if (fReason && !finishReason) finishReason = fReason;
                    if (delta?.refusal || msg?.refusal) refusalText = delta?.refusal || msg?.refusal;

                    if (delta?.tool_calls || delta?.function_call || msg?.tool_calls || msg?.function_call || fReason === 'tool_calls' || fReason === 'function_call') {
                      hasToolCalls = true;
                    }
                    const add = (s) => { if (typeof s === 'string') fullContent += s; };
                    add(delta && delta.content);
                    add(delta && delta.reasoning_content);
                    add(delta && delta.reasoning);
                    add(delta && delta.thought);
                    add(delta && delta.thinking);
                    add(msg && msg.content);
                    add(msg && msg.reasoning_content);
                    add(msg && msg.reasoning);
                    add(msg && msg.thought);
                    add(msg && msg.thinking);
                    add(txt);
                    add(content);
                  }
                } catch (e) {
                  // ignore
                }
              }
            }
            res.write(value);
          }
        }

        try {
          await readTestStream();
        } catch (err) {
          if (isClientDisconnected || res.destroyed || res.writableEnded) {
            addLog('warning', `[模型測試] [用戶端中斷] 客戶端已終止串流，停止模型「${model}」測試。`);
            return;
          }
          if (err.name === 'ContentValidationError') {
            addLog('error', `[模型測試] 內容在送到前端前校驗失敗（${err.message}），改用下一把 Key 重新生成。`);
            cleanupCloseListener();
            return attemptTestChat(keyIndex + 1);
          }
          addLog('error', `[模型測試] [API 端串流錯誤] 串流讀取錯誤：${err.message}`);
          if (!res.headersSent) {
            cleanupCloseListener();
            return res.status(502).json({
              error: {
                message: `[API 端串流錯誤] 串流讀取錯誤：${err.message}`,
                type: 'api_error',
                code: 'stream_error'
              }
            });
          }
          try { res.end(); } catch (e) { /* ignore */ }
        } finally {
          activeReader = null;
          cleanupCloseListener();
        }
      } else {
        const json = await response.json();
        cleanupCloseListener();
        // 非串流：清理假串流字元後再校驗與回傳。
        const stripFake = (c) => {
          if (typeof c === 'string') return c.replace(/\uE000+/g, '');
          return c;
        };
        const target = json?.choices?.[0]?.message;
        const finishReason = json?.choices?.[0]?.finish_reason;
        if (target) {
          if (typeof target.content === 'string') target.content = stripFake(target.content);
          if (typeof target.reasoning_content === 'string') target.reasoning_content = stripFake(target.reasoning_content);
        }
        let contentToCheck = target?.content || target?.reasoning_content || '';

        if (enableContentValidation) {
          // 1. 檢查上游錯誤
          if (isUpstreamErrorContent(json) || (contentToCheck && isUpstreamErrorContent(contentToCheck))) {
            const errDetail = extractUpstreamErrorDetail(json) || extractUpstreamErrorDetail(contentToCheck);
            addLog('error', `[模型測試｜內容校驗] [API 端伺服器錯誤 (HTTP 200 假成功)] 上游回傳伺服器錯誤：${errDetail}`);
            return attemptTestChat(keyIndex + 1);
          }

          // 2. 檢查審查拒絕
          if (finishReason === 'content_filter' || target?.refusal) {
            const refusalMsg = target?.refusal ? `，原因：${target.refusal}` : '';
            addLog('error', `[模型測試｜內容校驗] [輸入端內容審查 / 安全拒絕] 觸發上游安全審查機制（finish_reason="content_filter"${refusalMsg}）`);
            return attemptTestChat(keyIndex + 1);
          }

          const validation = smartValidate(contentToCheck);
          if (!validation.valid) {
            const validationIssue = formatValidationIssue(validation);
            addLog('error', `[模型測試｜內容校驗] [模型生成標記校驗失敗] 偵測到不合法或未閉合標籤：${validationIssue}，改用下一把 Key 重新生成。`);
            return attemptTestChat(keyIndex + 1);
          }
        }

        res.json(json);
      }
    } catch (err) {
      clearTimeout(timeoutId);
      activeReader = null;
      cleanupCloseListener();

      if (isClientDisconnected || res.destroyed || res.writableEnded) {
        addLog('warning', `[模型測試] [用戶端中斷] 客戶端已中斷連線，停止模型「${model}」測試。`);
        return;
      }

      if (isTimedOut || err.name === 'AbortError') {
        addLog('error', `[模型測試] [API 端逾時] 模型「${model}」測試逾時（已達 ${testTimeoutMs / 1000} 秒），NVIDIA 上游端點無回應。`);
        if (!res.headersSent && !res.writableEnded) {
          return res.status(504).json({
            error: {
              message: `[API 端逾時] 模型「${model}」測試逾時（已達 ${testTimeoutMs / 1000} 秒），NVIDIA 上游端點無回應。`,
              type: 'timeout_error',
              code: 'model_timeout'
            }
          });
        }
        return;
      }

      addLog('warning', `[模型測試] [API 端連線異常] Key ID ${selectedKey.id} 請求失敗：${formatNetworkError(err)}`);
      return attemptTestChat(keyIndex + 1);
    }
  }

  await attemptTestChat(0);
}


module.exports = {
  handleTestChat
};