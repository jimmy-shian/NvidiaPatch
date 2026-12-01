/**
 * Upstream Model ID 規則式解析與驗證暫存模組（Mobile）
 *
 * 不寫死固定模型對照表，改以通用符號轉換規則產生候選清單：
 *  1. 優先使用先前實測已驗證成功的暫存映射（記憶體 + localStorage 持久化）
 *  2. 若呼叫端提供即時候選清單（extraCandidates），進行符號歸一化比對
 *  3. 依通用命名規則產生候選（底線 _ → 小數點 .、版本連字號 - → 小數點 .、原始 ID、雙向回退）
 *  4. 上游請求遇到 HTTP 404 時自動依序嘗試下一個候選，命中可用端點後才寫入暫存
 */

const STORAGE_KEY = 'nvidiapatch_verified_model_aliases_v1';

const verifiedModelCache = new Map();
let isCacheLoaded = false;

function getSafeStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch (_) {}
  return null;
}

function loadVerifiedCache() {
  if (isCacheLoaded) return;
  isCacheLoaded = true;
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof k === 'string' && typeof v === 'string' && k.trim() && v.trim()) {
          verifiedModelCache.set(k.trim(), v.trim());
        }
      }
    }
  } catch (_) {}
}

function persistVerifiedCache() {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(verifiedModelCache.entries())));
  } catch (_) {}
}

export function getCachedResolvedModelId(rawModelId) {
  if (!rawModelId || typeof rawModelId !== 'string') return null;
  const trimmed = rawModelId.trim();
  if (!trimmed) return null;
  loadVerifiedCache();
  return verifiedModelCache.get(trimmed) || null;
}

export function rememberResolvedModelId(rawModelId, verifiedId) {
  if (!rawModelId || !verifiedId || typeof rawModelId !== 'string' || typeof verifiedId !== 'string') {
    return false;
  }
  const raw = rawModelId.trim();
  const resolved = verifiedId.trim();
  if (!raw || !resolved) return false;

  loadVerifiedCache();
  if (verifiedModelCache.get(raw) === resolved) {
    return false;
  }
  verifiedModelCache.set(raw, resolved);
  persistVerifiedCache();
  return true;
}

export function forgetResolvedModelId(rawModelId) {
  if (!rawModelId || typeof rawModelId !== 'string') return false;
  const raw = rawModelId.trim();
  if (!raw) return false;
  loadVerifiedCache();
  if (!verifiedModelCache.has(raw)) return false;
  verifiedModelCache.delete(raw);
  persistVerifiedCache();
  return true;
}

export function getAllVerifiedModelAliases() {
  loadVerifiedCache();
  return Object.fromEntries(verifiedModelCache.entries());
}

export function clearResolvedModelCache({ clearStorage = false } = {}) {
  verifiedModelCache.clear();
  isCacheLoaded = false;
  if (clearStorage) {
    const storage = getSafeStorage();
    if (storage) {
      try { storage.removeItem(STORAGE_KEY); } catch (_) {}
    }
  }
}

export function normalizeSymbolKey(str) {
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

export function replaceUnderscoreWithDot(modelId) {
  if (!modelId || typeof modelId !== 'string' || !modelId.includes('_')) return modelId;
  const { provider, slug } = splitProviderSlug(modelId);
  return joinProviderSlug(provider, slug.replace(/_/g, '.'));
}

export function replaceVersionHyphenWithDot(modelId) {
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

function splitCompactVersionDigits(modelId) {
  if (!modelId || typeof modelId !== 'string') return modelId;
  const { provider, slug } = splitProviderSlug(modelId);
  const next = slug.replace(/(^|[-a-zA-Z])([1-9])(\d)(?=-|$)/g, '$1$2.$3');
  return joinProviderSlug(provider, next);
}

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

export function isNvidiaEndpointUrl(baseUrl = '') {
  const lower = String(baseUrl || '').toLowerCase();
  return lower.includes('integrate.api.nvidia.com') || lower.includes('build.nvidia.com');
}

export function generateModelIdCandidates(rawModelId, extraCandidates = []) {
  if (!rawModelId || typeof rawModelId !== 'string') return rawModelId ? [rawModelId] : [];
  const trimmed = rawModelId.trim();
  if (!trimmed) return [];

  const candidates = [];
  const add = (id) => {
    if (typeof id === 'string' && id.trim() && !candidates.includes(id.trim())) {
      candidates.push(id.trim());
    }
  };

  // 1. 已驗證暫存映射優先
  const cached = getCachedResolvedModelId(trimmed);
  if (cached) {
    add(cached);
  }

  // 2. 即時候選清單唯一命中
  const extraMatch = matchExtraCandidates(trimmed, extraCandidates);
  if (extraMatch) {
    add(extraMatch);
  }

  // 3. 通用規則轉換：_ -> . 與版本號 - -> .
  const underscoreToDot = replaceUnderscoreWithDot(trimmed);
  const versionHyphenToDot = replaceVersionHyphenWithDot(underscoreToDot);

  if (underscoreToDot !== trimmed) {
    add(underscoreToDot);
  }
  if (versionHyphenToDot !== trimmed && versionHyphenToDot !== underscoreToDot) {
    add(versionHyphenToDot);
  }

  // 4. 保留原始輸入
  add(trimmed);

  // 5. 低順位候補：連寫兩位版本號拆分與小數點雙向回退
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

export function resolveUpstreamModelId(rawModelId, extraCandidates = []) {
  if (!rawModelId || typeof rawModelId !== 'string') return rawModelId;
  const trimmed = rawModelId.trim();
  if (!trimmed) return trimmed;
  const candidates = generateModelIdCandidates(trimmed, extraCandidates);
  return candidates[0] || trimmed;
}
