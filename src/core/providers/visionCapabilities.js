/**
 * Vision Capability Auto-Detection, Cache & Reactive Fallback Handler (Mobile)
 *
 * 1. Persistent capability cache (memory + localStorage) + subscriber notifications
 * 2. Active lightweight 1x1 PNG probe with rule-based 404 candidate retry
 * 3. Passive observation on every multimodal request (success -> supported, strict rejection -> unsupported)
 * 4. Reactive fallback repackaging when an upstream model rejects image inputs
 */
import { HttpClient } from '../network/httpClient';
import {
  resolveUpstreamModelId,
  generateModelIdCandidates,
  rememberResolvedModelId,
  forgetResolvedModelId,
  isNvidiaEndpointUrl
} from './modelResolver';

const VISION_STORAGE_KEY = 'nvidiapatch_vision_capabilities_v1';

export const TINY_PROBE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const visionCache = new Map(); // canonicalModelId -> { supportsVision, source, detail, checkedAt }
const listeners = new Set();
let isVisionCacheLoaded = false;

function getSafeStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch (_) {}
  return null;
}

function notifyListeners() {
  for (const fn of listeners) {
    try { fn(); } catch (_) {}
  }
}

function loadVisionCache() {
  if (isVisionCacheLoaded) return;
  isVisionCacheLoaded = true;
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(VISION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        if (k && v && typeof v === 'object' && typeof v.supportsVision === 'boolean') {
          visionCache.set(k, {
            supportsVision: v.supportsVision,
            source: v.source || 'probe',
            detail: v.detail || '',
            checkedAt: v.checkedAt || null
          });
        }
      }
    }
  } catch (_) {}
}

function persistVisionCache() {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(VISION_STORAGE_KEY, JSON.stringify(Object.fromEntries(visionCache.entries())));
  } catch (_) {}
}

function toCanonicalModelKey(modelId) {
  if (!modelId || typeof modelId !== 'string') return '';
  const trimmed = modelId.trim();
  if (!trimmed) return '';
  return resolveUpstreamModelId(trimmed);
}

export function subscribeVisionCapabilities(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getModelVisionRecord(modelId) {
  if (!modelId || typeof modelId !== 'string') return null;
  loadVisionCache();
  const raw = modelId.trim();
  const canonical = toCanonicalModelKey(raw);
  return visionCache.get(canonical) || visionCache.get(raw) || null;
}

export function getModelVisionCapability(modelId) {
  const record = getModelVisionRecord(modelId);
  if (!record) return 'unknown';
  return record.supportsVision ? 'supported' : 'unsupported';
}

export function getAllVisionCapabilities() {
  loadVisionCache();
  return Object.fromEntries(visionCache.entries());
}

export function setModelVisionCapability(modelId, supportsVision, { source = 'probe', detail = '' } = {}) {
  if (!modelId || typeof modelId !== 'string' || typeof supportsVision !== 'boolean') return null;
  loadVisionCache();
  const canonical = toCanonicalModelKey(modelId);
  if (!canonical) return null;

  const entry = {
    supportsVision,
    source,
    detail: String(detail || '').slice(0, 240),
    checkedAt: new Date().toISOString()
  };
  visionCache.set(canonical, entry);
  persistVisionCache();
  notifyListeners();
  return entry;
}

export function clearVisionCapabilitiesCache({ clearStorage = false } = {}) {
  visionCache.clear();
  isVisionCacheLoaded = false;
  if (clearStorage) {
    const storage = getSafeStorage();
    if (storage) {
      try { storage.removeItem(VISION_STORAGE_KEY); } catch (_) {}
    }
  }
  notifyListeners();
}

/**
 * Check whether a message list contains any image inputs (OpenAI image_url parts or images array)
 * @param {Array<Object>} messages
 * @returns {boolean}
 */
export function hasImagesInMessages(messages) {
  if (!Array.isArray(messages)) return false;
  return messages.some(m => {
    if (!m || typeof m !== 'object') return false;
    if (m.images && Array.isArray(m.images) && m.images.length > 0) return true;
    if (Array.isArray(m.content)) {
      return m.content.some(part => part && (part.type === 'image_url' || part.type === 'input_image' || Boolean(part.image_url)));
    }
    return false;
  });
}

/**
 * Strict vision-rejection check used before caching `unsupported` so generic 400s
 * (like max_tokens or tool schema errors) are never misclassified as non-vision.
 */
export function isStrictVisionRejectionError(err) {
  if (!err) return false;
  const msg = String(err.message || err.body || err || '').toLowerCase();
  if (!msg) return false;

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
    'invalid type for \'content\'',
    'invalid type for "content"',
    'at most 0 image'
  ];

  return explicitPatterns.some(kw => msg.includes(kw));
}

/**
 * Determine if an API error is likely caused by image / multimodal payload rejection
 * @param {Error|Object} err
 * @returns {boolean}
 */
export function isImageRejectionError(err) {
  if (!err) return false;
  const status = err.status || err.statusCode;
  const msg = String(err.message || err.body || '').toLowerCase();

  // Explicit keyword indications of vision/multimodal rejection
  const visionKeywords = [
    'image',
    'vision',
    'multimodal',
    'image_url',
    'expected a string',
    'expected string',
    'does not support',
    'not support',
    'invalid content',
    'invalid_request_error',
    'messages[',
    'content[',
    'schema validation'
  ];

  if (visionKeywords.some(kw => msg.includes(kw))) {
    return true;
  }

  // 400 Bad Request or 422 Unprocessable Entity often indicates payload schema mismatch
  if (status === 400 || status === 422) {
    return true;
  }

  return false;
}

/**
 * Passive observation helper called by providers when sending multimodal messages
 */
export function observeModelVisionResult(modelId, { hasImages = false, succeeded = false, err = null } = {}) {
  if (!hasImages || !modelId) return null;
  if (succeeded) {
    return setModelVisionCapability(modelId, true, { source: 'observed', detail: 'Succeeded with image input' });
  }
  const status = err?.status || err?.statusCode || Number(String(err?.message || '').match(/\bHTTP\s+(\d{3})\b/i)?.[1]) || 0;
  if ((status === 400 || status === 422 || status === 0) && isStrictVisionRejectionError(err)) {
    return setModelVisionCapability(modelId, false, {
      source: 'observed',
      detail: String(err?.body || err?.message || '')
    });
  }
  return null;
}

/**
 * Active lightweight 1x1 PNG probe for an OpenAI-compatible / NVIDIA NIM provider
 */
export async function probeProviderModelVision(provider, modelId, { force = false } = {}) {
  const trimmedModel = typeof modelId === 'string' ? modelId.trim() : '';
  if (!provider || !trimmedModel) {
    return {
      model: trimmedModel,
      resolvedModel: trimmedModel,
      supportsVision: null,
      status: 'unknown',
      detail: 'Missing provider or model ID'
    };
  }

  const isNvidia = provider.id === 'nvidia' || isNvidiaEndpointUrl(provider.baseUrl);
  const candidates = isNvidia ? generateModelIdCandidates(trimmedModel) : [trimmedModel];

  if (!force) {
    const cached = getModelVisionRecord(trimmedModel);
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

  if (isNvidia && !provider.apiKey) {
    return {
      model: trimmedModel,
      resolvedModel: candidates[0] || trimmedModel,
      supportsVision: null,
      status: 'unknown',
      detail: '請先填寫 NVIDIA API Key'
    };
  }

  const url = `${String(provider.baseUrl || '').replace(/\/+$/, '')}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json',
    ...(provider.apiKey ? { 'Authorization': `Bearer ${provider.apiKey}` } : {}),
    ...(provider.customHeaders || {})
  };
  const probeMessages = [
    {
      role: 'user',
      content: [
        { type: 'text', text: '.' },
        { type: 'image_url', image_url: { url: TINY_PROBE_PNG_DATA_URL } }
      ]
    }
  ];

  for (let candIdx = 0; candIdx < candidates.length; candIdx += 1) {
    const candidateModel = candidates[candIdx];
    try {
      const res = await HttpClient.request({
        url,
        method: 'POST',
        headers,
        body: {
          model: candidateModel,
          messages: probeMessages,
          max_tokens: 1,
          stream: false
        },
        timeout: 20000
      });

      if (res.ok) {
        if (isNvidia) rememberResolvedModelId(trimmedModel, candidateModel);
        const entry = setModelVisionCapability(candidateModel, true, {
          source: 'probe',
          detail: 'Probe HTTP 200'
        });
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

      const errText = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || '');
      if (res.status === 404) {
        if (isNvidia && candIdx === 0) forgetResolvedModelId(trimmedModel);
        if (isNvidia && candIdx < candidates.length - 1) continue;
        return {
          model: trimmedModel,
          resolvedModel: candidateModel,
          supportsVision: null,
          status: 'unknown',
          detail: `HTTP 404: ${errText.slice(0, 140)}`
        };
      }

      if (res.status === 400 || res.status === 422) {
        if (isNvidia) rememberResolvedModelId(trimmedModel, candidateModel);
        if (isStrictVisionRejectionError({ status: res.status, body: errText, message: errText })) {
          const entry = setModelVisionCapability(candidateModel, false, {
            source: 'probe',
            detail: errText.slice(0, 200)
          });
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
      }

      return {
        model: trimmedModel,
        resolvedModel: candidateModel,
        supportsVision: null,
        status: 'unknown',
        detail: `HTTP ${res.status}: ${errText.slice(0, 140)}`
      };
    } catch (err) {
      return {
        model: trimmedModel,
        resolvedModel: candidateModel,
        supportsVision: null,
        status: 'unknown',
        detail: err?.message || 'Probe failed'
      };
    }
  }

  return {
    model: trimmedModel,
    resolvedModel: candidates[0] || trimmedModel,
    supportsVision: null,
    status: 'unknown',
    detail: 'Unable to probe vision capability'
  };
}

/**
 * Repackage messages for text-only retry when an image rejection error occurs.
 * Replaces image payloads with explanatory text so the model can acknowledge and decide how to reply.
 *
 * @param {Array<Object>} messages
 * @param {string} modelId
 * @returns {Array<Object>} Repackaged messages without image payloads
 */
export function repackageMessagesWithoutImages(messages, modelId = '') {
  if (!Array.isArray(messages)) return [];
  const modelName = (modelId || '當前模型').split('/').pop();

  const buildNotice = (imageCount) =>
    `\n\n[系統通知：使用者在此訊息中附帶了 ${imageCount} 張圖片，但此模型（${modelName}）不支援圖片上傳功能（系統已自動略過圖片資料，模型看不到圖片內容）。請先簡短提示使用者此模型不支援圖片上傳功能、無法看到圖片，並直接依據使用者的文字內容繼續回覆，不要中斷對話。]`;

  return messages.map(m => {
    // Case A: Multimodal content array [ { type: 'text', text: ... }, { type: 'image_url', ... } ]
    if (Array.isArray(m.content)) {
      const textParts = m.content.filter(p => p && p.type === 'text').map(p => p.text);
      const imageCount = m.content.filter(p => p && (p.type === 'image_url' || p.type === 'input_image' || Boolean(p.image_url))).length;

      if (imageCount > 0) {
        const baseText = textParts.join('\n').trim();
        const mainText = baseText || '（使用者附帶了圖片）';

        return {
          ...m,
          content: mainText + buildNotice(imageCount)
        };
      }
      return m;
    }

    // Case B: Raw message with images array
    if (m.images && Array.isArray(m.images) && m.images.length > 0) {
      const baseText = typeof m.content === 'string' ? m.content.trim() : '';
      const mainText = baseText || '（使用者附帶了圖片）';
      const imageCount = m.images.length;

      return {
        ...m,
        content: mainText + buildNotice(imageCount),
        images: []
      };
    }

    return m;
  });
}
