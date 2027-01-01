/**
 * 單把金鑰請求（Send Single Request）
 *
 * 對 NVIDIA API 發送一次 chat/completions 請求，並依 HTTP 狀態碼分類
 * 處理結果：
 *
 *  - 200：記錄成功，回傳 response 物件供校驗模組使用
 *  - 429：設金鑰 30 秒冷卻，建議換下一把 Key（retryScope='key'）
 *  - 401/403：將金鑰停用，建議換下一把 Key（retryScope='key'）
 *  - 404 / 410：模型不存在或已下架，立即切換下一個模型（retryScope='model'）
 *  - >=500：上游伺服器異常，屬 server 端問題，立即切換下一個模型
 *           （retryScope='model', shouldFallbackModel=true）
 *  - 400：context limit 屬永久性錯誤（切換模型）；
 *         degraded / 伺服器錯誤屬 server 端問題（切換模型）；
 *         其餘為不可重試錯誤（retryScope='fatal'）
 *  - 其他 4xx：不可重試錯誤（retryScope='fatal'）
 *  - 網路連線異常：屬 server 端問題，立即切換下一個模型
 *  - 連線逾時：已等待完整逾時時間，屬 server 端問題，立即切換下一個模型
 *
 * 另含：
 *  - 排隊等待（金鑰冷卻跨 Session 排隊）
 *  - 逾時中斷（REQUEST_TIMEOUT_MS）
 *  - 客戶端中斷（AbortController + res close 監聽）
 */

const { apiKeys, stats } = require('../../../database');
const { addLog } = require('../../logs/logger');
const { reserveSlot, waitForSlot } = require('../keyQueue');
const { resolveChatCompletionsUrl, isCustomUpstreamUrl } = require('../../utils/urlHelper');
const { classify429Error } = require('../../engine/upstreamErrorDetector');
const {
  generateModelIdCandidates,
  rememberResolvedModelId,
  forgetResolvedModelId
} = require('../../utils/modelResolver');
const {
  hasImageContent,
  isUnsupportedVisionError,
  repackageMessagesWithoutImages,
  getModelCapability,
  observeVisionResult
} = require('../../utils/modelCapabilities');
const { applyUpstreamReasoningConversion } = require('../../utils/sanitize');
const { formatNetworkError } = require('../../utils/networkErrorHelper');
const {
  recordNetworkFailure,
  recordNetworkSuccess,
  getNetworkPauseWaitMs,
  waitForNetworkRecovery
} = require('../../cooldown/networkGuard');

async function readTextSafely(response) {
  try {
    return await response.text();
  } catch (err) {
    return '';
  }
}

function isContextLimitError(errText) {
  const lower = String(errText || '').toLowerCase();
  return lower.includes('context length')
    || lower.includes('context_length')
    || lower.includes('max_tokens')
    || lower.includes('max-tokens')
    || lower.includes('token limit')
    || lower.includes('too many tokens')
    || lower.includes('max context')
    || lower.includes('context window')
    || lower.includes('context_window');
}

function isDegradedError(errText) {
  return String(errText || '').toLowerCase().includes('degraded');
}

function isServerError(errText) {
  const lower = String(errText || '').toLowerCase();
  return lower.includes('internal server error')
    || lower.includes('server error')
    || lower.includes('internal error')
    || lower.includes('bad gateway')
    || lower.includes('service unavailable')
    || lower.includes('temporarily unavailable')
    || lower.includes('upstream')
    || lower.includes('backend')
    || lower.includes('gateway timeout')
    || lower.includes('504')
    || lower.includes('502')
    || lower.includes('503');
}

/**
 * 對指定模型+金鑰發送一次請求。
 *
 * @param {object} args
 * @param {object} args.context      - createChatContext() 產生的請求上下文
 * @param {object} args.model        - modelsConfig 模型物件
 * @param {object} args.key          - apiKeys 金鑰物件
 * @param {number} args.keyIndex
 * @param {Array}  args.availableKeys
 * @param {object} args.sanitizedBody - sanitizeChatCompletionBody() 結果
 * @returns {Promise<{success, retryScope, response?, errorText?, statusCode?, clientGone?, fatal?, shouldFallbackModel?}>}
 */
async function sendSingleRequest({ context, model, key, keyIndex, availableKeys, sanitizedBody }) {
  const { requestId, isClientGone, activeConfig, res } = context;
  const modelId = model.model_id;
  // 自訂端點（Ollama / LM Studio / vLLM / LocalAI）不做 NIM 專用過濾、ID 映射與轉換
  const isNvidiaEndpoint = !isCustomUpstreamUrl(activeConfig?.NVIDIA_API_URL || process.env.NVIDIA_API_URL);
  const candidateModelIds = isNvidiaEndpoint ? generateModelIdCandidates(modelId) : [modelId];
  const REQUEST_TIMEOUT_MS = activeConfig.REQUEST_TIMEOUT_MS;
  const requestHasImages = hasImageContent(sanitizedBody?.messages);

  const isNumericKey = typeof key.id === 'number';
  const preQueueStatus = isNumericKey ? apiKeys.getKeyStatus(key.id) : 'active';
  if (preQueueStatus !== 'active') {
    addLog('warning', `請求 #${requestId}：金鑰 ID ${key.id} 目前狀態為「${preQueueStatus}」（非 active），直接跳過。`);
    return { success: false, retryScope: 'key', errorText: `金鑰狀態為 ${preQueueStatus}` };
  }

  const { waitMs, scheduledTime } = reserveSlot(key.id, activeConfig);

  if (waitMs > 0) {
    addLog('info', `請求 #${requestId}：Key ID ${key.id} 已預約在 ${new Date(scheduledTime).toLocaleTimeString('zh-TW')} 送出（跨 Session 排隊等待 ${(waitMs / 1000).toFixed(2)} 秒）。`);
    await waitForSlot(res, waitMs);
  }

  const postSleepStatus = isNumericKey ? apiKeys.getKeyStatus(key.id) : 'active';
  if (postSleepStatus !== 'active') {
    addLog('warning', `請求 #${requestId}：金鑰 ID ${key.id} 在排隊等待期間狀態變更為「${postSleepStatus}」，取消本次發送。`);
    return { success: false, retryScope: 'key', errorText: `金鑰狀態已在等待期變更為 ${postSleepStatus}` };
  }

  if (isClientGone()) {
    addLog('warning', `請求 #${requestId}：金鑰排隊等待完成後檢測到用戶端已中斷連線，取消對 Key ID ${key.id} 的上游請求發送。`);
    return { success: false, clientGone: true, errorText: '用戶端已於等待期間中斷連線' };
  }

  const targetUrl = resolveChatCompletionsUrl(activeConfig?.NVIDIA_API_URL || process.env.NVIDIA_API_URL);

  // 全域網路中斷防護：切 VPN / 網路波動時避免連環失敗把所有模型打進冷卻
  const networkWaitMs = getNetworkPauseWaitMs();
  if (networkWaitMs > 0) {
    addLog('warning', `請求 #${requestId}：[網路中斷防護] 偵測到近期連續網路失敗，等待網路恢復 ${(networkWaitMs / 1000).toFixed(1)} 秒後再嘗試模型「${modelId}」。`);
    await waitForNetworkRecovery(isClientGone, networkWaitMs);
    if (isClientGone()) {
      addLog('warning', `請求 #${requestId}：客戶端已於網路恢復等待期間中斷連線，取消模型「${modelId}」的請求。`);
      return { success: false, clientGone: true, errorText: '用戶端已於網路恢復等待期間中斷連線' };
    }
  }

  for (let candIdx = 0; candIdx < candidateModelIds.length; candIdx += 1) {
    const upstreamModelId = candidateModelIds[candIdx];
    if (candIdx === 0 && upstreamModelId !== modelId) {
      addLog('info', `請求 #${requestId}：模型 ID「${modelId}」依規則優先嘗試上游 ID「${upstreamModelId}」。`);
    }

    let stripImagesForCandidate = requestHasImages && getModelCapability(upstreamModelId)?.supportsVision === false;
    let stripSynthesizedTemplateKwargs = false;
    if (stripImagesForCandidate) {
      addLog('info', `請求 #${requestId}：模型「${upstreamModelId}」已知不支援圖片上傳功能，略過圖片並送出文字與提示。`);
    }

    while (true) {
      const effectiveMessages = stripImagesForCandidate
        ? repackageMessagesWithoutImages(sanitizedBody.messages, upstreamModelId)
        : sanitizedBody.messages;

      const forwardBody = {
        ...sanitizedBody,
        model: upstreamModelId,
        messages: effectiveMessages,
        temperature: sanitizedBody.temperature !== undefined ? sanitizedBody.temperature : 1
      };

      const clientHadTemplateKwargs = sanitizedBody.chat_template_kwargs !== undefined;
      if (isNvidiaEndpoint) {
        applyUpstreamReasoningConversion(forwardBody, upstreamModelId);
      }
      if (stripSynthesizedTemplateKwargs && !clientHadTemplateKwargs) {
        delete forwardBody.chat_template_kwargs;
      }
      const hasSynthesizedTemplateKwargs = !clientHadTemplateKwargs && forwardBody.chat_template_kwargs !== undefined;

      const abortController = new AbortController();
      let abortReason = 'timeout';
      const timeoutId = setTimeout(() => {
        abortReason = 'timeout';
        abortController.abort();
      }, REQUEST_TIMEOUT_MS);

      const abortOnClientDisconnect = () => {
        if (!context.responseFinished() && !abortController.signal.aborted) {
          abortReason = 'client_disconnected';
          abortController.abort();
        }
      };
      res.once('close', abortOnClientDisconnect);

      try {
        const response = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${key.key_value || 'local-key'}`
          },
          body: JSON.stringify(forwardBody),
          signal: abortController.signal
        });

        clearTimeout(timeoutId);
        if (typeof res.off === 'function') {
          res.off('close', abortOnClientDisconnect);
        } else if (typeof res.removeListener === 'function') {
          res.removeListener('close', abortOnClientDisconnect);
        }

        // 收到任何上游 HTTP 回應（含 4xx/5xx）都代表網路層已通，解除全域網路暫停
        recordNetworkSuccess();

        if (response.ok) {
          if (isNvidiaEndpoint && rememberResolvedModelId(modelId, upstreamModelId) && upstreamModelId !== modelId) {
            addLog('info', `請求 #${requestId}：模型「${modelId}」已驗證對應上游 ID「${upstreamModelId}」並寫入暫存。`);
          }
          if (requestHasImages && !stripImagesForCandidate) {
            observeVisionResult(upstreamModelId, { hasImages: true, statusCode: response.status });
          }
          if (isNumericKey) apiKeys.recordSuccess(key.id);
          const passthroughEligible = activeConfig.ENABLE_CONTENT_VALIDATION === false;
          if (passthroughEligible && context.stream) {
            addLog('info', `請求 #${requestId}：模型「${modelId}」使用 Key ID ${key.id} 收到上游 HTTP 200，校驗已關閉，改採即時透傳以降低延遲。`);
            return { success: true, response, retryScope: 'none', passthrough: true, statusCode: response.status };
          }
          addLog('info', `請求 #${requestId}：模型「${modelId}」使用 Key ID ${key.id} 收到上游 HTTP 200，開始校驗回傳內容。`);
          return { success: true, response, retryScope: 'none', statusCode: response.status };
        }

        if (response.status === 429) {
          const errText = await readTextSafely(response);
          const classified = classify429Error(errText);
          const shortDetail = classified.detail.substring(0, 160);
          if (classified.isEndpointUnsupported) {
            addLog('warning', `請求 #${requestId}：[端點不支援 (HTTP 429)] 模型「${modelId}」不被此端點支援，切換下一個模型。原因：${shortDetail}`);
            stats.recordRequest(false, requestId);
            return { success: false, retryScope: 'model', shouldFallbackModel: true, statusCode: 429, errorText: `[端點不支援 (HTTP 429)] 模型「${modelId}」：${shortDetail}` };
          }
          if (classified.category === 'quota_exhausted') {
            addLog('warning', `請求 #${requestId}：[金鑰額度耗盡 (HTTP 429)] Key ID ${key.id} 額度不足，冷卻 30 秒並改用下一把 Key。原因：${shortDetail}`);
            if (isNumericKey) apiKeys.recordCooldown(key.id, 30, `Quota exhausted: ${shortDetail}`);
            stats.recordRequest(false, requestId);
            return { success: false, retryScope: 'key', statusCode: 429, errorText: `[金鑰額度耗盡 (HTTP 429)] ${shortDetail}` };
          }
          addLog('warning', `請求 #${requestId}：[API 端速率限制 (HTTP 429)] Key ID ${key.id} 觸發頻率限制，冷卻 30 秒並改用下一把 Key 繼續「${modelId}」。原因：${shortDetail}`);
          if (isNumericKey) apiKeys.recordCooldown(key.id, 30, shortDetail);
          stats.recordRequest(false, requestId);
          return { success: false, retryScope: 'key', statusCode: 429, errorText: `[API 端速率限制 (HTTP 429)] ${shortDetail}` };
        }

        if (response.status === 401 || response.status === 403) {
          const errText = await readTextSafely(response);
          addLog('error', `請求 #${requestId}：[API 端金鑰錯誤 (HTTP ${response.status})] Key ID ${key.id} 授權失敗或金鑰已失效，已設為停用，改用下一把 Key 繼續同一模型「${modelId}」。原因：${errText.substring(0, 160)}`);
          if (isNumericKey) apiKeys.updateStatus(key.id, 'inactive', `HTTP ${response.status}: Key revoked/invalid (${errText.substring(0, 80)})`);
          stats.recordRequest(false, requestId);
          return { success: false, retryScope: 'key', statusCode: response.status, errorText: `[API 端金鑰錯誤] HTTP ${response.status}: ${errText}` };
        }

        if (response.status === 404) {
          const errText = await readTextSafely(response);
          if (isNvidiaEndpoint && candIdx === 0) {
            forgetResolvedModelId(modelId);
          }
          if (isNvidiaEndpoint && candIdx < candidateModelIds.length - 1) {
            addLog('info', `請求 #${requestId}：候選模型 ID「${upstreamModelId}」回傳 HTTP 404，依規則重試下一個候選「${candidateModelIds[candIdx + 1]}」。`);
            break;
          }
          addLog('warning', `請求 #${requestId}：[API 端模型/端點不存在 (HTTP 404)] 模型「${modelId}」在端點不存在或不支援，判定為模型層級失敗，立即切換下一個模型。錯誤：${errText.substring(0, 160)}`);
          stats.recordRequest(false, requestId);
          return { success: false, retryScope: 'model', shouldFallbackModel: true, statusCode: 404, errorText: `[API 端端點錯誤] HTTP 404: ${errText || 'Model not found'}` };
        }

        if (response.status === 410) {
          const errText = await readTextSafely(response);
          addLog('warning', `請求 #${requestId}：[API 端模型已下架 (HTTP 410)] 模型「${modelId}」已終止服務或已下架（Gone），判定為模型層級失敗，立即切換下一個模型。錯誤：${errText.substring(0, 160)}`);
          stats.recordRequest(false, requestId);
          return { success: false, retryScope: 'model', shouldFallbackModel: true, statusCode: 410, errorText: `[API 端模型已下架] HTTP 410: ${errText || 'Model has reached end of life'}` };
        }

        if (response.status >= 500) {
          const errText = await readTextSafely(response);
          addLog('warning', `請求 #${requestId}：[API 端伺服器錯誤 (HTTP ${response.status})] 模型「${modelId}」上游伺服器異常，屬 server 端問題，立即切換下一個模型。錯誤：${errText.substring(0, 160)}`);
          stats.recordRequest(false, requestId);
          return { success: false, retryScope: 'model', shouldFallbackModel: true, statusCode: response.status, errorText: `[API 端伺服器錯誤] HTTP ${response.status}: ${errText || `Server Error ${response.status}`}` };
        }

        if (response.status === 400) {
          const errText = await readTextSafely(response);
          if (isNvidiaEndpoint) {
            rememberResolvedModelId(modelId, upstreamModelId);
          }
          if (hasSynthesizedTemplateKwargs && !stripSynthesizedTemplateKwargs && String(errText).toLowerCase().includes('chat_template_kwargs')) {
            stripSynthesizedTemplateKwargs = true;
            continue;
          }
          if (requestHasImages && !stripImagesForCandidate) {
            observeVisionResult(upstreamModelId, { hasImages: true, statusCode: 400, errText });
            if (isUnsupportedVisionError(errText)) {
              addLog('warning', `請求 #${requestId}：模型「${upstreamModelId}」不支援圖片上傳功能（HTTP 400），自動略過圖片並保留文字重送。`);
              stripImagesForCandidate = true;
              continue;
            }
          }
          if (isContextLimitError(errText)) {
            addLog('warning', `請求 #${requestId}：[輸入端長度超限 (HTTP 400)] 模型「${modelId}」提示詞超出上下文長度限制（Context Length Exceeded），判定為上下文超出，切換下一個模型。錯誤：${errText.substring(0, 160)}`);
            stats.recordRequest(false, requestId);
            return { success: false, retryScope: 'model', shouldFallbackModel: true, isContextLimit: true, statusCode: 400, errorText: `[輸入端長度超限] ${errText}` };
          }
          if (isDegradedError(errText)) {
            addLog('warning', `請求 #${requestId}：[API 端模型降級 (HTTP 400)] 模型「${modelId}」上游模型處於降級狀態，屬 server 端問題，立即切換下一個模型。錯誤：${errText.substring(0, 160)}`);
            stats.recordRequest(false, requestId);
            return { success: false, retryScope: 'model', shouldFallbackModel: true, statusCode: 400, errorText: `[API 端模型降級] ${errText}` };
          }
          if (isServerError(errText)) {
            addLog('warning', `請求 #${requestId}：[API 端伺服器錯誤 (HTTP 400)] 模型「${modelId}」上游回傳伺服器錯誤，屬 server 端問題，立即切換下一個模型。錯誤：${errText.substring(0, 160)}`);
            stats.recordRequest(false, requestId);
            return { success: false, retryScope: 'model', shouldFallbackModel: true, statusCode: 400, errorText: `[API 端伺服器錯誤] ${errText}` };
          }
          addLog('warning', `請求 #${requestId}：[輸入端格式/參數錯誤 (HTTP 400)] 模型「${modelId}」請求參數不相容或格式錯誤（${errText.substring(0, 160)}），判定為模型層級失敗，發起切換下一個模型重試。`);
          stats.recordRequest(false, requestId);
          return { success: false, retryScope: 'model', shouldFallbackModel: true, statusCode: 400, errorText: `[輸入端格式/參數錯誤] ${errText}` };
        }

        const errText = await readTextSafely(response);
        if (response.status === 422) {
          if (isNvidiaEndpoint) rememberResolvedModelId(modelId, upstreamModelId);
          if (requestHasImages && !stripImagesForCandidate) {
            observeVisionResult(upstreamModelId, { hasImages: true, statusCode: 422, errText });
            if (isUnsupportedVisionError(errText)) {
              addLog('warning', `請求 #${requestId}：模型「${upstreamModelId}」不支援圖片上傳功能（HTTP 422），自動略過圖片並保留文字重送。`);
              stripImagesForCandidate = true;
              continue;
            }
          }
        }
        addLog('warning', `請求 #${requestId}：[API 端異常狀態 (HTTP ${response.status})] 模型「${modelId}」回傳非預期狀態碼（${errText.substring(0, 160)}），發起切換下一個模型重試。`);
        apiKeys.recordFailure(key.id, `HTTP ${response.status}: ${errText.substring(0, 80)}`);
        stats.recordRequest(false, requestId);
        return { success: false, retryScope: 'model', shouldFallbackModel: true, statusCode: response.status, errorText: `[API 端異常] HTTP ${response.status}: ${errText}` };

      } catch (err) {
        clearTimeout(timeoutId);
        if (typeof res.off === 'function') {
          res.off('close', abortOnClientDisconnect);
        } else if (typeof res.removeListener === 'function') {
          res.removeListener('close', abortOnClientDisconnect);
        }

        if (err.name === 'AbortError') {
          if (abortReason === 'client_disconnected' || isClientGone()) {
            addLog('warning', `請求 #${requestId}：[用戶端中斷] 客戶端已中斷連線，取消模型「${modelId}」的 NVIDIA 請求。`);
            stats.recordRequest(false, requestId);
            return { success: false, clientGone: true, retryScope: 'client', errorText: '[用戶端中斷] 客戶端已中斷連線' };
          }
          const msg = `[API 端連線逾時] 請求逾時 ${REQUEST_TIMEOUT_MS / 1000} 秒（上游端點未在時限內建立回應）`;
          addLog('warning', `請求 #${requestId}：模型「${modelId}」使用 Key ID ${key.id} 發生連線逾時，已等待完整逾時時間，判定為模型層級失敗，立即切換下一個模型。`);
          apiKeys.recordFailure(key.id, msg);
          stats.recordRequest(false, requestId);
          return { success: false, retryScope: 'model', shouldFallbackModel: true, statusCode: 0, errorText: msg };
        }

        addLog('warning', `請求 #${requestId}：模型「${modelId}」使用 Key ID ${key.id} [API 端連線異常] 發生網路或連線錯誤，屬 server 端問題。錯誤：${formatNetworkError(err)}`);
        apiKeys.recordFailure(key.id, `Network Error: ${formatNetworkError(err)}`);
        stats.recordRequest(false, requestId);

        // 連線層失敗（fetch failed / ECONNRESET / DNS 失敗等）屬「網路層」問題而非模型問題：
        // 記錄全域連續失敗並可能觸發指數退避暫停；回傳為暫時性錯誤（重試同一模型，不標記模型冷卻）
        const guardResult = recordNetworkFailure();
        if (guardResult.paused) {
          addLog('warning', `請求 #${requestId}：[網路中斷防護] 已連續 ${guardResult.consecutiveNetworkFailures} 次連線失敗，全域暫停發送 ${(guardResult.pauseMs / 1000).toFixed(0)} 秒等待網路恢復（指數退避），此期間不會將模型標記為失敗。`);
        }
        const msg = `[API 端連線異常] ${formatNetworkError(err)}`;
        return { success: false, retryScope: 'model', shouldRetrySameModel: true, isTransient: true, transientFailure: true, statusCode: 0, errorText: msg };
      }
    }
  }
}

module.exports = {
  sendSingleRequest,
  isContextLimitError,
  isDegradedError,
  isServerError
};

