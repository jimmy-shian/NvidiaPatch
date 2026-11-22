/**
 * Upstream Model ID 規則式解析與驗證暫存模組
 *
 * 不寫死固定模型對照表，改以通用符號轉換規則產生候選清單：
 *  1. 優先使用先前實測已驗證成功的暫存映射（記憶體 + SQLite metadata 持久化）
 *  2. 若呼叫端提供即時候選清單（extraCandidates），進行符號歸一化比對
 *  3. 依通用命名規則產生候選（底線 _ → 小數點 .、版本連字號 - → 小數點 .、原始 ID、雙向回退）
 *  4. 上游請求遇到 HTTP 404 時自動依序嘗試下一個候選，命中可用端點後才寫入暫存
 */

const CACHE_METADATA_KEY = 'resolved_model_aliases_v1';

// 記憶體已驗證映射快取：rawModelId -> verifiedUpstreamModelId
const verifiedModelCache = new Map();
let isCacheLoadedFromDb = false;

function loadVerifiedCacheFromDb() {
  if (isCacheLoadedFromDb) return;
  try {
    const { getDb } = require('../../database/connection');
    const db = getDb();
    const row = db.prepare('SELECT value FROM metadata WHERE key = ?').get(CACHE_METADATA_KEY);
    if (row && typeof row.value === 'string' && row.value.trim()) {
      const parsed = JSON.parse(row.value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof k === 'string' && typeof v === 'string' && k.trim() && v.trim()) {
            verifiedModelCache.set(k.trim(), v.trim());
          }
        }
      }
    }
    isCacheLoadedFromDb = true;
  } catch (_) {
    // DB 尚未初始化（例如純單元測試）時僅使用記憶體快取，待 DB 就緒後再讀取
  }
}

function persistVerifiedCacheToDb() {
  try {
    const { getDb } = require('../../database/connection');
    const db = getDb();
    const obj = Object.fromEntries(verifiedModelCache.entries());
    db.prepare('INSERT OR REPLACE INTO metadata (key, value) VALUES (?, ?)').run(
      CACHE_METADATA_KEY,
      JSON.stringify(obj)
    );
  } catch (_) {
    // DB 尚未初始化時靜默略過，保留記憶體快取
  }
}

/**
 * 查詢已驗證暫存的模型 ID 映射
 */
function getCachedResolvedModelId(rawModelId) {
  if (!rawModelId || typeof rawModelId !== 'string') return null;
  const trimmed = rawModelId.trim();
  if (!trimmed) return null;
  loadVerifiedCacheFromDb();
  return verifiedModelCache.get(trimmed) || null;
}

/**
 * 僅在上游實測確認可用（非 404 / 410）後寫入暫存
 */
function rememberResolvedModelId(rawModelId, verifiedId) {
  if (!rawModelId || !verifiedId || typeof rawModelId !== 'string' || typeof verifiedId !== 'string') {
    return false;
  }
  const raw = rawModelId.trim();
  const resolved = verifiedId.trim();
  if (!raw || !resolved) return false;

  loadVerifiedCacheFromDb();
  if (verifiedModelCache.get(raw) === resolved) {
    return false;
  }
  verifiedModelCache.set(raw, resolved);
  persistVerifiedCacheToDb();
  return true;
}

/**
 * 當既有暫存項目反過來收到 404 時清除，避免卡死在過期映射
 */
function forgetResolvedModelId(rawModelId) {
  if (!rawModelId || typeof rawModelId !== 'string') return false;
  const raw = rawModelId.trim();
  if (!raw) return false;
  loadVerifiedCacheFromDb();
  if (!verifiedModelCache.has(raw)) return false;
  verifiedModelCache.delete(raw);
  persistVerifiedCacheToDb();
  return true;
}

/**
 * 取得目前所有已驗證暫存映射的唯讀複本
 */
function getAllVerifiedModelAliases() {
  loadVerifiedCacheFromDb();
  return Object.fromEntries(verifiedModelCache.entries());
}

/**
 * 清除快取（供測試或重置使用）
 */
function clearResolvedModelCache({ clearDb = false } = {}) {
  verifiedModelCache.clear();
  isCacheLoadedFromDb = false;
  if (clearDb) {
    try {
      const { getDb } = require('../../database/connection');
      const db = getDb();
      db.prepare('DELETE FROM metadata WHERE key = ?').run(CACHE_METADATA_KEY);
    } catch (_) {}
  }
}

/**
 * 移除特殊符號（-、.、_）並轉小寫，用於容錯對齊比對
 */
function normalizeSymbolKey(str) {
  if (!str || typeof str !== 'string') return '';
  return str.toLowerCase().replace(/[-_.]/g, '');
}

function splitProviderSlug(modelId) {
  const slashIdx = modelId.indexOf('/');
  if (slashIdx === -1) {
    return { provider: null, slug: modelId };
  }
  return {
    provider: modelId.slice(0, slashIdx),
    slug: modelId.slice(slashIdx + 1)
  };
}

function joinProviderSlug(provider, slug) {
  return provider !== null ? `${provider}/${slug}` : slug;
}

/**
 * 規則 1：將模型 slug 中的底線（_）轉為小數點（.）
 * 例：moonshotai/kimi-k3_1-pro -> moonshotai/kimi-k3.1-pro
 */
function replaceUnderscoreWithDot(modelId) {
  if (!modelId || typeof modelId !== 'string' || !modelId.includes('_')) return modelId;
  const { provider, slug } = splitProviderSlug(modelId);
  return joinProviderSlug(provider, slug.replace(/_/g, '.'));
}

/**
 * 規則 2：將模型 slug 中的版本號連字號（數字-數字）轉為小數點（數字.數字）
 * 排除後方緊跟參數量單位（如 12b、340b、1t）或 4 位日期戳（如 0528）
 * 例：z-ai/glm-5-3-flash -> z-ai/glm-5.3-flash、custom/model-1-2-3-v1 -> custom/model-1.2.3-v1
 */
function replaceVersionHyphenWithDot(modelId) {
  if (!modelId || typeof modelId !== 'string') return modelId;
  const { provider, slug } = splitProviderSlug(modelId);
  let next = slug;
  let prev;
  do {
    prev = next;
    next = next.replace(/(^|[-a-zA-Z.])(\d{1,2})-(\d{1,2})(?=-|$)/g, '$1$2.$3');
  } while (next !== prev);
  return joinProviderSlug(provider, next);
}

/**
 * 規則 3（低順位候補）：將連寫兩位版本號拆分補上小數點（例：glm-53-flash -> glm-5.3-flash）
 */
function splitCompactVersionDigits(modelId) {
  if (!modelId || typeof modelId !== 'string') return modelId;
  const { provider, slug } = splitProviderSlug(modelId);
  const next = slug.replace(/(^|[-a-zA-Z])([1-9])(\d)(?=-|$)/g, '$1$2.$3');
  return joinProviderSlug(provider, next);
}

/**
 * 雙向回退規則（低順位候補）：將版本小數點轉回連字號或底線，供極少數反向命名端點在 404 時嘗試
 */
function replaceVersionDotWithSeparator(modelId, separator) {
  if (!modelId || typeof modelId !== 'string' || !modelId.includes('.')) return modelId;
  const { provider, slug } = splitProviderSlug(modelId);
  const next = slug.replace(/(\d)\.(\d)/g, `$1${separator}$2`);
  return joinProviderSlug(provider, next);
}

function matchExtraCandidates(trimmed, extraCandidates) {
  if (!Array.isArray(extraCandidates) || extraCandidates.length === 0) return null;
  if (extraCandidates.includes(trimmed)) return trimmed;

  const { provider: targetProvider, slug: targetSlug } = splitProviderSlug(trimmed);
  const targetNorm = normalizeSymbolKey(trimmed);
  const targetSlugNorm = normalizeSymbolKey(targetSlug);

  const matched = extraCandidates.filter((cand) => {
    if (!cand || typeof cand !== 'string') return false;
    const { provider: candProvider, slug: candSlug } = splitProviderSlug(cand);
    if (targetProvider !== null && candProvider !== null) {
      if (candProvider.toLowerCase() !== targetProvider.toLowerCase()) return false;
      return normalizeSymbolKey(candSlug) === targetSlugNorm;
    }
    return normalizeSymbolKey(cand) === targetNorm;
  });

  const unique = [...new Set(matched)];
  return unique.length === 1 ? unique[0] : null;
}

/**
 * 依規則產生有序且去重的上游 Model ID 候選清單
 *
 * @param {string} rawModelId 使用者配置或請求傳入的模型 ID
 * @param {Array<string>} [extraCandidates=[]] 額外可用模型候選清單（可選）
 * @returns {Array<string>} 依嘗試優先順序排列的候選 Model ID 清單
 */
function generateModelIdCandidates(rawModelId, extraCandidates = []) {
  if (!rawModelId || typeof rawModelId !== 'string') return rawModelId ? [rawModelId] : [];
  const trimmed = rawModelId.trim();
  if (!trimmed) return [];

  const candidates = [];
  const add = (id) => {
    if (typeof id === 'string' && id.trim() && !candidates.includes(id.trim())) {
      candidates.push(id.trim());
    }
  };

  // 1. 若已有實測驗證通過的暫存映射，優先使用
  const cached = getCachedResolvedModelId(trimmed);
  if (cached) {
    add(cached);
  }

  // 2. 若呼叫端傳入即時可用清單（extraCandidates），優先比對唯一命中
  const extraMatch = matchExtraCandidates(trimmed, extraCandidates);
  if (extraMatch) {
    add(extraMatch);
  }

  // 3. 通用規則轉換：先處理 _ -> .，再處理版本號 - -> .
  const underscoreToDot = replaceUnderscoreWithDot(trimmed);
  const versionHyphenToDot = replaceVersionHyphenWithDot(underscoreToDot);

  if (underscoreToDot !== trimmed) {
    add(underscoreToDot);
  }
  if (versionHyphenToDot !== trimmed && versionHyphenToDot !== underscoreToDot) {
    add(versionHyphenToDot);
  }

  // 4. 保留原始輸入（避免誤傷原本就帶 - 或 _ 的端點）
  add(trimmed);

  // 5. 低順位候補：連寫兩位版本號（例如 glm-53 -> glm-5.3）與小數點雙向回退
  const compactSplit = splitCompactVersionDigits(trimmed);
  if (compactSplit !== trimmed) {
    add(compactSplit);
  }

  const baseForDotFallback = versionHyphenToDot.includes('.') ? versionHyphenToDot : trimmed;
  if (baseForDotFallback.includes('.')) {
    add(replaceVersionDotWithSeparator(baseForDotFallback, '-'));
    add(replaceVersionDotWithSeparator(baseForDotFallback, '_'));
  }

  return candidates;
}

/**
 * 取得最優先的上游 Model ID（向下相容既有的單值呼叫介面）
 *
 * @param {string} rawModelId 使用者配置或請求傳入的模型 ID
 * @param {Array<string>} [extraCandidates=[]] 額外可用模型候選清單（可選）
 * @returns {string} 最優先候選 Model ID
 */
function resolveUpstreamModelId(rawModelId, extraCandidates = []) {
  if (!rawModelId || typeof rawModelId !== 'string') return rawModelId;
  const trimmed = rawModelId.trim();
  if (!trimmed) return trimmed;
  const candidates = generateModelIdCandidates(trimmed, extraCandidates);
  return candidates[0] || trimmed;
}

module.exports = {
  resolveUpstreamModelId,
  generateModelIdCandidates,
  getCachedResolvedModelId,
  rememberResolvedModelId,
  forgetResolvedModelId,
  getAllVerifiedModelAliases,
  clearResolvedModelCache,
  normalizeSymbolKey,
  replaceUnderscoreWithDot,
  replaceVersionHyphenWithDot
};
