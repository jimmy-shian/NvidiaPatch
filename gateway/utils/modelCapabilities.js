/**
 * 模型能力偵測與暫存模組（目前支援 Vision / 圖片輸入自動偵測）
 *
 * 運作方式：
 *  1. 記憶體 + SQLite metadata 持久化暫存，避免重複消耗 API 額度
 *  2. 被動學習：平常帶圖請求收到 200 自動標記支援；收到明確拒圖 400/422 自動標記不支援
 *  3. 主動輕量探測：以 1x1 透明 PNG + max_tokens=1 實測目標端點，並結合 modelResolver 404 候選重試
 */

const { apiKeys, settings } = require('../../database');
const { addLog } = require('../logs/logger');
const { resolveChatCompletionsUrl, isCustomUpstreamUrl } = require('./urlHelper');
const {
  resolveUpstreamModelId,
  generateModelIdCandidates,
  rememberResolvedModelId,
  forgetResolvedModelId
} = require('./modelResolver');
const { formatNetworkError } = require('./networkErrorHelper');

const CAPABILITIES_METADATA_KEY = 'model_capabilities_v1';

// 極小 1x1 透明 PNG（68 bytes），用於最低成本實測模型是否支援 image_url
const TINY_PROBE_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const capabilitiesCache = new Map(); // canonicalModelId -> { supportsVision, source, detail, checkedAt }
let isCapabilitiesLoaded = false;

function loadCapabilitiesFromDb() {
  if (isCapabilitiesLoaded) return;
  try {
    const { getDb } = require('../../database/connection');
    const db = getDb();
    const row = db.prepare('SELECT value FROM metadata WHERE key = ?').get(CAPABILITIES_METADATA_KEY);
    if (row && typeof row.value === 'string' && row.value.trim()) {
      const parsed = JSON.parse(row.value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (k && v && typeof v === 'object' && typeof v.supportsVision === 'boolean') {
            capabilitiesCache.set(k, {
              supportsVision: v.supportsVision,
              source: v.source || 'probe',
              detail: v.detail || '',
              checkedAt: v.checkedAt || null
            });
          }
        }
      }
    }
    isCapabilitiesLoaded = true;
  } catch (_) {
    // DB 尚未初始化時僅用記憶體快取
  }
}

function persistCapabilitiesToDb() {
  try {
    const { getDb } = require('../../database/connection');
    const db = getDb();
    const obj = Object.fromEntries(capabilitiesCache.entries());
    db.prepare('INSERT OR REPLACE INTO metadata (key, value) VALUES (?, ?)').run(
      CAPABILITIES_METADATA_KEY,
      JSON.stringify(obj)
    );
  } catch (_) {
    // DB 尚未初始化時略過
  }
}

function toCanonicalKey(modelId) {
  if (!modelId || typeof modelId !== 'string') return '';
  const trimmed = modelId.trim();
  if (!trimmed) return '';
  return resolveUpstreamModelId(trimmed);
}

/**
 * 檢查 OpenAI messages 陣列是否包含圖片輸入
 */
function hasImageContent(messages) {
  if (!Array.isArray(messages)) return false;
  return messages.some((msg) => {
    if (!msg || typeof msg !== 'object') return false;
    if (Array.isArray(msg.images) && msg.images.length > 0) return true;
    if (Array.isArray(msg.content)) {
      return msg.content.some((part) => {
        if (!part || typeof part !== 'object') return false;
        return part.type === 'image_url' || part.type === 'input_image' || Boolean(part.image_url);
      });
    }
    return false;
  });
}

/**
 * 將包含圖片的 messages 轉為純文字格式，保留使用者文字並附加「不支援圖片上傳／看不到圖片」說明，
 * 讓模型仍可針對文字內容正常回覆而不中斷執行。
 */
function repackageMessagesWithoutImages(messages, modelId = '') {
  if (!Array.isArray(messages)) return [];
  const modelName = (modelId || '當前模型').split('/').pop();

  const buildNotice = (imageCount) =>
    `\n\n[系統通知：使用者在此訊息中附帶了 ${imageCount} 張圖片，但此模型（${modelName}）不支援圖片上傳功能（系統已自動略過圖片資料，模型看不到圖片內容）。請先簡短提示使用者此模型不支援圖片上傳功能、無法看到圖片，並直接依據使用者的文字內容繼續回覆，不要中斷對話。]`;

  return messages.map((msg) => {
    if (!msg || typeof msg !== 'object') return msg;

    if (Array.isArray(msg.content)) {
      const textParts = msg.content
        .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text);
      const imageCount = msg.content.filter(
        (part) => part && (part.type === 'image_url' || part.type === 'input_image' || Boolean(part.image_url))
      ).length;

      if (imageCount > 0) {
        const baseText = textParts.join('\n').trim() || '（使用者附帶了圖片）';
        const cleaned = { ...msg, content: baseText + buildNotice(imageCount) };
        delete cleaned.images;
        return cleaned;
      }
      return msg;
    }

    if (Array.isArray(msg.images) && msg.images.length > 0) {
      const baseText = typeof msg.content === 'string' && msg.content.trim()
        ? msg.content.trim()
        : '（使用者附帶了圖片）';
      const cleaned = { ...msg, content: baseText + buildNotice(msg.images.length) };
      delete cleaned.images;
      return cleaned;
    }

    return msg;
  });
}

/**
 * 判斷錯誤訊息是否明確代表上游模型不支援圖片／多模態輸入
 * （避免把 max_tokens / rate limit / auth 錯誤誤判為不支援圖片）
 */
function isUnsupportedVisionError(errText) {
  const lower = String(errText || '').toLowerCase();
  if (!lower) return false;

  const explicitPatterns = [
    'image_url',
    'input_image',
    'image input',
    'images are not supported',
    'does not support image',
    'doesn\'t support image',
    'not support image',
    'not support vision',
    'does not support vision',
    'cannot process image',
    'cannot read image',
    'vision is not supported',
    'multimodal',
    'multi-modal',
    'not a vlm',
    'only supports text',
    'text-only',
    'unsupported content type',
    'unknown content type',
    'invalid content type',
    'content must be a string',
    'expected a string',
    'expected string',
    'must be string',
    'string_type',
    'not of type \'string\'',
    'not of type "string"',
    'invalid type for \'content\'',
    'invalid type for "content"',
    'at most 0 image'
  ];

  return explicitPatterns.some((pattern) => lower.includes(pattern));
}

function getModelCapability(modelId) {
  if (!modelId || typeof modelId !== 'string') return null;
  loadCapabilitiesFromDb();
  const raw = modelId.trim();
  const canonical = toCanonicalKey(raw);
  return capabilitiesCache.get(canonical) || capabilitiesCache.get(raw) || null;
}

function getAllModelCapabilities() {
  loadCapabilitiesFromDb();
  return Object.fromEntries(capabilitiesCache.entries());
}

function setModelVisionCapability(modelId, supportsVision, { source = 'probe', detail = '' } = {}) {
  if (!modelId || typeof modelId !== 'string' || typeof supportsVision !== 'boolean') return null;
  loadCapabilitiesFromDb();
  const canonical = toCanonicalKey(modelId);
  if (!canonical) return null;

  const entry = {
    supportsVision,
    source,
    detail: String(detail || '').slice(0, 240),
    checkedAt: new Date().toISOString()
  };
  capabilitiesCache.set(canonical, entry);
  persistCapabilitiesToDb();
  return entry;
}

function clearModelCapabilitiesCache({ clearDb = false } = {}) {
  capabilitiesCache.clear();
  isCapabilitiesLoaded = false;
  if (clearDb) {
    try {
      const { getDb } = require('../../database/connection');
      const db = getDb();
      db.prepare('DELETE FROM metadata WHERE key = ?').run(CAPABILITIES_METADATA_KEY);
    } catch (_) {}
  }
}

/**
 * 從實際請求回應中被動學習模型的圖片支援能力
 */
function observeVisionResult(modelId, { hasImages = false, statusCode = 0, errText = '' } = {}) {
  if (!hasImages || !modelId) return null;
  if (statusCode >= 200 && statusCode < 300) {
    // HTTP 200 但內容夾帶「不支援圖片／multimodal」錯誤（vLLM 假成功）→ 仍判定為不支援
    if (errText && isUnsupportedVisionError(errText)) {
      return setModelVisionCapability(modelId, false, { source: 'observed', detail: `HTTP 200 fake success: ${errText}` });
    }
    return setModelVisionCapability(modelId, true, { source: 'observed', detail: 'HTTP 200 with image input' });
  }
  if ((statusCode === 400 || statusCode === 422) && isUnsupportedVisionError(errText)) {
    return setModelVisionCapability(modelId, false, { source: 'observed', detail: errText });
  }
  return null;
}

/**
 * 主動輕量探測模型是否支援圖片輸入
 * 使用 1x1 透明 PNG + max_tokens=1，並自動支援 404 候選 ID 規則重試
 */
async function probeModelVision(modelId, { force = false } = {}) {
  if (!modelId || typeof modelId !== 'string' || !modelId.trim()) {
    return {
      model: modelId || '',
      resolvedModel: modelId || '',
      supportsVision: null,
      status: 'unknown',
      detail: 'Model ID is required'
    };
  }

  const trimmedModel = modelId.trim();
  const currentSettings = settings.get();
  // 探測是輕量請求（1x1 PNG + max_tokens=1）：單次逾時上限 30 秒。
  // TEST_TIMEOUT_MS 經連動公式可達 540 秒（9 分鐘），直接沿用會讓探測卡死數分鐘。
  const probeTimeoutMs = Math.min(Number(currentSettings.TEST_TIMEOUT_MS) || 30000, 30000);
  const probeDeadline = Date.now() + 60000; // 整體探測（含多 Key／多候選）上限 60 秒
  const probeMaxKeys = 3;                   // 能力探測不需輪完整批 Key
  const rawBaseUrl = currentSettings.NVIDIA_API_URL || process.env.NVIDIA_API_URL || 'https://integrate.api.nvidia.com/v1';
  const targetUrl = resolveChatCompletionsUrl(rawBaseUrl);
  const isCustomUrl = isCustomUpstreamUrl(rawBaseUrl);
  const candidates = isCustomUrl ? [trimmedModel] : generateModelIdCandidates(trimmedModel);

  if (!force) {
    const cached = getModelCapability(trimmedModel);
    if (cached) {
      return {
        model: trimmedModel,
        resolvedModel: candidates[0] || trimmedModel,
        supportsVision: cached.supportsVision,
        status: cached.supportsVision ? 'supported' : 'unsupported',
        source: cached.source,
        detail: cached.detail,
        checkedAt: cached.checkedAt,
        cached: true
      };
    }
  }

  let activeKeys = apiKeys.getActiveKeys();
  if (activeKeys.length === 0) {
    if (isCustomUrl) {
      activeKeys = [{ id: 'local', key_value: 'local-key', status: 'active' }];
    } else {
      return {
        model: trimmedModel,
        resolvedModel: candidates[0] || trimmedModel,
        supportsVision: null,
        status: 'unknown',
        detail: 'No active API keys available for vision probe'
      };
    }
  }

  const probeMessages = [
    {
      role: 'user',
      content: [
        { type: 'text', text: '.' },
        { type: 'image_url', image_url: { url: TINY_PROBE_PNG_DATA_URL } }
      ]
    }
  ];

  let lastDetail = '';
  let lastStatus = 0;

  for (let keyIdx = 0; keyIdx < Math.min(activeKeys.length, probeMaxKeys); keyIdx += 1) {
    const selectedKey = activeKeys[keyIdx];
    const isNumericKey = typeof selectedKey.id === 'number';
    let shouldTryNextKey = false;

    for (let candIdx = 0; candIdx < candidates.length; candIdx += 1) {
      if (Date.now() > probeDeadline) {
        lastDetail = '探測逾時（整體上限 60 秒）';
        break;
      }
      const candidateModel = candidates[candIdx];
      const abortController = new AbortController();
      const timeoutId = setTimeout(() => abortController.abort(), probeTimeoutMs);

      try {
        const response = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${selectedKey.key_value || 'local-key'}`
          },
          body: JSON.stringify({
            model: candidateModel,
            messages: probeMessages,
            max_tokens: 1,
            stream: false
          }),
          signal: abortController.signal
        });

        clearTimeout(timeoutId);
        lastStatus = response.status;

        if (response.ok) {
          if (!isCustomUrl) rememberResolvedModelId(trimmedModel, candidateModel);
          // HTTP 200 假成功防呆：vLLM 未啟用 multimodal 時會以 200 夾帶拒收錯誤，
          // 若不解讀內容會把「不支援」誤翻成「支援」，與實際請求的學習結果無限翻轉。
          const okBodyText = typeof response.text === 'function'
            ? await response.text().catch(() => '')
            : '';
          if (okBodyText && isUnsupportedVisionError(okBodyText)) {
            const entry = setModelVisionCapability(candidateModel, false, {
              source: 'probe',
              detail: `HTTP 200 fake success: ${okBodyText.slice(0, 200)}`
            });
            addLog('info', `[視覺探測] 模型「${candidateModel}」HTTP 200 但內容夾帶 multimodal 拒收錯誤，判定為不支援圖片。`);
            return {
              model: trimmedModel,
              resolvedModel: candidateModel,
              supportsVision: false,
              status: 'unsupported',
              source: entry.source,
              detail: entry.detail,
              checkedAt: entry.checkedAt,
              cached: false
            };
          }
          const entry = setModelVisionCapability(candidateModel, true, {
            source: 'probe',
            detail: 'Probe HTTP 200'
          });
          addLog('info', `[能力偵測] 模型「${candidateModel}」支援圖片輸入（Vision Probe HTTP 200）。`);
          return {
            model: trimmedModel,
            resolvedModel: candidateModel,
            supportsVision: true,
            status: 'supported',
            source: entry.source,
            detail: entry.detail,
            checkedAt: entry.checkedAt,
            cached: false
          };
        }

        const errText = await response.text().catch(() => '');
        lastDetail = errText;

        if (response.status === 404) {
          if (!isCustomUrl && candIdx === 0) {
            forgetResolvedModelId(trimmedModel);
          }
          if (candIdx < candidates.length - 1) {
            addLog('info', `[能力偵測] 模型「${candidateModel}」回傳 404，嘗試下一個候選 ID「${candidates[candIdx + 1]}」。`);
            continue;
          }
          return {
            model: trimmedModel,
            resolvedModel: candidateModel,
            supportsVision: null,
            status: 'unknown',
            detail: `HTTP 404: ${errText.slice(0, 160)}`
          };
        }

        if (response.status === 410) {
          return {
            model: trimmedModel,
            resolvedModel: candidateModel,
            supportsVision: null,
            status: 'unknown',
            detail: `HTTP 410: ${errText.slice(0, 160)}`
          };
        }

        if (response.status === 400 || response.status === 422) {
          if (!isCustomUrl) rememberResolvedModelId(trimmedModel, candidateModel);
          if (isUnsupportedVisionError(errText)) {
            const entry = setModelVisionCapability(candidateModel, false, {
              source: 'probe',
              detail: errText.slice(0, 200)
            });
            addLog('info', `[能力偵測] 模型「${candidateModel}」不支援圖片輸入（HTTP ${response.status}）。`);
            return {
              model: trimmedModel,
              resolvedModel: candidateModel,
              supportsVision: false,
              status: 'unsupported',
              source: entry.source,
              detail: entry.detail,
              checkedAt: entry.checkedAt,
              cached: false
            };
          }
          return {
            model: trimmedModel,
            resolvedModel: candidateModel,
            supportsVision: null,
            status: 'unknown',
            detail: `HTTP ${response.status}: ${errText.slice(0, 160)}`
          };
        }

        if (response.status === 401 || response.status === 403) {
          if (isNumericKey) apiKeys.updateStatus(selectedKey.id, 'inactive', `HTTP ${response.status}: Key revoked/invalid`);
          shouldTryNextKey = true;
          break;
        }
        if (response.status === 429) {
          if (isNumericKey) apiKeys.recordCooldown(selectedKey.id, 30, '429 Rate Limit Exceeded');
          shouldTryNextKey = true;
          break;
        }
        if (response.status >= 500) {
          shouldTryNextKey = true;
          break;
        }

        return {
          model: trimmedModel,
          resolvedModel: candidateModel,
          supportsVision: null,
          status: 'unknown',
          detail: `HTTP ${response.status}: ${errText.slice(0, 160)}`
        };
      } catch (err) {
        clearTimeout(timeoutId);
        lastDetail = formatNetworkError(err) || 'Network error';
        shouldTryNextKey = true;
        break;
      }
    }

    if (!shouldTryNextKey) break;
  }

  return {
    model: trimmedModel,
    resolvedModel: candidates[0] || trimmedModel,
    supportsVision: null,
    status: 'unknown',
    detail: lastStatus ? `HTTP ${lastStatus}: ${lastDetail.slice(0, 160)}` : (lastDetail || 'Unable to probe vision capability')
  };
}

module.exports = {
  TINY_PROBE_PNG_DATA_URL,
  hasImageContent,
  repackageMessagesWithoutImages,
  isUnsupportedVisionError,
  getModelCapability,
  getAllModelCapabilities,
  setModelVisionCapability,
  clearModelCapabilitiesCache,
  observeVisionResult,
  probeModelVision
};
