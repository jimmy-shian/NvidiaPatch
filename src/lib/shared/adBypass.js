// AUTO-SYNCED FROM shared/yesolve-web-kit/adBypass.js - DO NOT EDIT DIRECTLY.
// Run `node shared/sync-shared.mjs --app NvidiaPatch` (or `node ../shared/sync-shared.mjs --app NvidiaPatch`) to sync.

export const DEFAULT_AD_BYPASS_KEY = 'yesolve_ad_bypass';
export const DEFAULT_AD_BYPASS_RESET_TOKEN_KEY = 'yesolve_ad_bypass_reset_token';
export const DEFAULT_BACKDOOR_WINDOW_MS = 5000;
export const DEFAULT_BACKDOOR_CLICKS = 5;

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function safeGetItem(storage, key) {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(storage, key, value) {
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // ignore storage failures
  }
}

export function extractResetToken(tokenOrConfig) {
  if (typeof tokenOrConfig === 'string') {
    return tokenOrConfig;
  }
  if (tokenOrConfig && typeof tokenOrConfig === 'object' && typeof tokenOrConfig.token === 'string') {
    return tokenOrConfig.token;
  }
  return '';
}

export function syncAdBypassResetToken(tokenOrConfig, options = {}) {
  const token = extractResetToken(tokenOrConfig);
  if (!token) return false;

  const storage = resolveStorage(options.storage);
  if (!storage) return false;

  const bypassKey = options.bypassKey || DEFAULT_AD_BYPASS_KEY;
  const resetTokenKey = options.resetTokenKey || DEFAULT_AD_BYPASS_RESET_TOKEN_KEY;

  if (safeGetItem(storage, resetTokenKey) !== token) {
    safeSetItem(storage, bypassKey, 'false');
    safeSetItem(storage, resetTokenKey, token);
    return true;
  }
  return false;
}

export function isAdBypassed(options = {}) {
  const storage = resolveStorage(options.storage);
  const bypassKey = options.bypassKey || DEFAULT_AD_BYPASS_KEY;
  return safeGetItem(storage, bypassKey) === 'true';
}

export function setAdBypassed(bypassed, options = {}) {
  const storage = resolveStorage(options.storage);
  const bypassKey = options.bypassKey || DEFAULT_AD_BYPASS_KEY;
  safeSetItem(storage, bypassKey, bypassed ? 'true' : 'false');
}

export function resolveAdBypass(tokenOrConfig, options = {}) {
  if (tokenOrConfig !== undefined && tokenOrConfig !== null) {
    syncAdBypassResetToken(tokenOrConfig, options);
  }
  return isAdBypassed(options);
}

export function createAdBypassBackdoor(options = {}) {
  const windowMs =
    typeof options.windowMs === 'number' && options.windowMs > 0
      ? options.windowMs
      : DEFAULT_BACKDOOR_WINDOW_MS;
  const requiredClicks =
    typeof options.requiredClicks === 'number' && options.requiredClicks > 0
      ? options.requiredClicks
      : DEFAULT_BACKDOOR_CLICKS;
  const persistBypass = options.persistBypass !== false;
  const nowFn = typeof options.now === 'function' ? options.now : Date.now;
  const storageOptions = {
    bypassKey: options.bypassKey,
    resetTokenKey: options.resetTokenKey,
    storage: options.storage,
  };

  let timestamps = [];

  const prune = (nowMs) => {
    timestamps = timestamps.filter((t) => nowMs - t <= windowMs);
  };

  return {
    recordClick(nowMs) {
      const ts = typeof nowMs === 'number' ? nowMs : nowFn();
      prune(ts);
      timestamps.push(ts);
      if (timestamps.length >= requiredClicks) {
        timestamps = [];
        if (persistBypass) {
          setAdBypassed(true, storageOptions);
        }
        options.onTrigger?.();
        return true;
      }
      return false;
    },
    reset() {
      timestamps = [];
    },
    getClickCount(nowMs) {
      const ts = typeof nowMs === 'number' ? nowMs : nowFn();
      prune(ts);
      return timestamps.length;
    },
  };
}
