// AUTO-SYNCED FROM shared/yesolve-web-kit/studioAnnouncements.js - DO NOT EDIT DIRECTLY.
// Run `node shared/sync-shared.mjs --app NvidiaPatch` (or `node ../shared/sync-shared.mjs --app NvidiaPatch`) to sync.

export const STUDIO_ANNOUNCEMENTS_URL = 'https://home.yesolve-studio.workers.dev/announcements.json';

export const DEFAULT_ANNOUNCEMENT_STORAGE_KEYS = Object.freeze({
  seenIds: 'yesolve_announcements_seen_ids',
  dailyLast: 'yesolve_announcements_daily_last',
});

export const DEFAULT_ANNOUNCEMENT_TIMEOUT_MS = 6000;

export function localDateKey(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseJsonSafe(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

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

export function isEligible(appId, item, options = {}) {
  if (!item || !item.id || item.enabled === false) return false;
  if (!item.title?.trim() && !item.message?.trim()) return false;

  const targets = Array.isArray(item.apps)
    ? item.apps.map((a) => String(a).trim().toLowerCase())
    : [];
  const normalizedAppId = String(appId || '').trim().toLowerCase();
  if (targets.length > 0 && !targets.includes('all') && !targets.includes(normalizedAppId)) {
    return false;
  }

  const nowDate = options.now instanceof Date
    ? options.now
    : typeof options.now === 'number'
      ? new Date(options.now)
      : new Date();
  const nowMs = nowDate.getTime();

  if (item.start_at?.trim()) {
    const startMs = Date.parse(item.start_at.trim());
    if (!Number.isFinite(startMs) || nowMs < startMs) return false;
  }
  if (item.end_at?.trim()) {
    const endMs = Date.parse(item.end_at.trim());
    if (!Number.isFinite(endMs) || nowMs > endMs) return false;
  }

  const freq = String(item.frequency || 'once').trim().toLowerCase();
  if (freq === 'always') return true;

  const storage = resolveStorage(options.storage);
  if (freq === 'daily') {
    const dailyLastKey = options.dailyLastKey || DEFAULT_ANNOUNCEMENT_STORAGE_KEYS.dailyLast;
    const dailyMap = parseJsonSafe(safeGetItem(storage, dailyLastKey), {});
    return dailyMap[item.id] !== localDateKey(nowDate);
  }

  const seenIdsKey = options.seenIdsKey || DEFAULT_ANNOUNCEMENT_STORAGE_KEYS.seenIds;
  const seenIds = parseJsonSafe(safeGetItem(storage, seenIdsKey), []);
  return !Array.isArray(seenIds) || !seenIds.includes(item.id);
}

export function markDismissed(item, options = {}) {
  if (!item?.id) return;
  try {
    const freq = String(item.frequency || 'once').trim().toLowerCase();
    if (freq === 'always') return;

    const storage = resolveStorage(options.storage);
    if (!storage) return;

    const nowDate = options.now instanceof Date
      ? options.now
      : typeof options.now === 'number'
        ? new Date(options.now)
        : new Date();

    if (freq === 'daily') {
      const dailyLastKey = options.dailyLastKey || DEFAULT_ANNOUNCEMENT_STORAGE_KEYS.dailyLast;
      const dailyMap = parseJsonSafe(safeGetItem(storage, dailyLastKey), {});
      dailyMap[item.id] = localDateKey(nowDate);
      safeSetItem(storage, dailyLastKey, JSON.stringify(dailyMap));
      return;
    }

    const seenIdsKey = options.seenIdsKey || DEFAULT_ANNOUNCEMENT_STORAGE_KEYS.seenIds;
    const parsed = parseJsonSafe(safeGetItem(storage, seenIdsKey), []);
    const seenIds = Array.isArray(parsed) ? parsed : [];
    if (!seenIds.includes(item.id)) {
      seenIds.push(item.id);
      safeSetItem(storage, seenIdsKey, JSON.stringify(seenIds));
    }
  } catch {
    // ignore storage failures
  }
}

export function findEligibleAnnouncement(appId, list, options = {}) {
  if (!Array.isArray(list)) return null;
  return list.find((item) => isEligible(appId, item, options)) || null;
}

export async function fetchStudioAnnouncements(options = {}) {
  const url = options.url || STUDIO_ANNOUNCEMENTS_URL;
  const timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : DEFAULT_ANNOUNCEMENT_TIMEOUT_MS;
  const fetchFn = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return [];

  const externalSignal = options.signal;
  if (externalSignal?.aborted) return [];

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const onExternalAbort = () => controller?.abort();
  if (externalSignal && controller) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer =
    controller && timeoutMs > 0
      ? globalThis.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      signal: controller ? controller.signal : externalSignal,
    });
    if (!res || !res.ok) return [];
    const payload = await res.json();
    return Array.isArray(payload?.announcements) ? payload.announcements : [];
  } catch {
    return [];
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
    if (externalSignal && controller) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchEligibleAnnouncement(appId, options = {}) {
  const list = await fetchStudioAnnouncements(options);
  if (options.signal?.aborted) return null;
  return findEligibleAnnouncement(appId, list, options);
}
