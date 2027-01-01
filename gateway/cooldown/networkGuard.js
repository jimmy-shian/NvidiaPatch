/**
 * 全域網路中斷防護（Network Guard）
 *
 * 情境：切換 VPN / 網路波動時，fetch 會在極短時間內對「所有模型」連續失敗。
 * 舊行為：每次連線失敗都被判定為「模型層級失敗」→ 標記模型冷卻並切換下一個模型
 * → 整個模型庫在數秒內全部進入冷卻，造成「一次都跑完、全部失敗」。
 *
 * 新行為：
 *  1. 連線層失敗（fetch failed 等）記錄到全域連續失敗計數。
 *  2. 連續失敗達門檻（預設 3 次）後進入「網路暫停」狀態，採指數退避：
 *     10s → 20s → 40s → 60s（封頂）。
 *  3. 暫停期間，後續請求在發送前先等待剩餘暫停時間；等待期間不標記任何模型冷卻。
 *  4. 任何一次成功收到上游 HTTP 回應（無論 status），立即清除計數與暫停。
 */

const NETWORK_FAIL_THRESHOLD = 3;
const BASE_PAUSE_MS = 10000;
const MAX_PAUSE_MS = 60000;

let consecutiveNetworkFailures = 0;
let pausedUntil = 0;

function getNetworkFailures() {
  return consecutiveNetworkFailures;
}

function isNetworkPaused(now = Date.now()) {
  return pausedUntil > now;
}

/**
 * 記錄一次連線層失敗。達門檻時啟動／延長指數退避暫停。
 *
 * @returns {{ paused: boolean, pauseMs: number, consecutiveNetworkFailures: number }}
 */
function recordNetworkFailure(now = Date.now()) {
  consecutiveNetworkFailures += 1;
  if (consecutiveNetworkFailures >= NETWORK_FAIL_THRESHOLD) {
    // 指數退避：第 3 次失敗暫停 10s，之後 20s、40s、60s（封頂）
    const exponent = Math.min(consecutiveNetworkFailures - NETWORK_FAIL_THRESHOLD, 3);
    const pauseMs = Math.min(BASE_PAUSE_MS * Math.pow(2, exponent), MAX_PAUSE_MS);
    pausedUntil = Math.max(pausedUntil, now + pauseMs);
    return { paused: true, pauseMs, consecutiveNetworkFailures };
  }
  return { paused: false, pauseMs: 0, consecutiveNetworkFailures };
}

/**
 * 記錄成功收到上游 HTTP 回應（任何 status 皆代表網路已通），
 * 清除連續失敗計數與暫停狀態。
 */
function recordNetworkSuccess() {
  consecutiveNetworkFailures = 0;
  pausedUntil = 0;
}

/**
 * 目前距離網路暫停結束還需等待的毫秒數（0 表示未暫停）。
 */
function getNetworkPauseWaitMs(now = Date.now()) {
  if (!isNetworkPaused(now)) return 0;
  return pausedUntil - now;
}

/**
 * 等待網路暫停結束。
 *  - 每 500ms 檢查一次：若網路已恢復（其他請求收到回應而清除暫停）或 client 已斷線，提早返回。
 *  - waitMs <= 0 時直接返回。
 *
 * @param {Function|undefined} isClientGone - 檢查 client 是否已斷線
 * @param {number} waitMs - 需等待的毫秒數
 */
function waitForNetworkRecovery(isClientGone, waitMs) {
  if (!waitMs || waitMs <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      clearInterval(poll);
      resolve();
    }, waitMs);
    const poll = setInterval(() => {
      if (!isNetworkPaused() || (typeof isClientGone === 'function' && isClientGone())) {
        clearTimeout(timer);
        clearInterval(poll);
        resolve();
      }
    }, 500);
  });
}

/**
 * 測試用：重置所有狀態。
 */
function resetNetworkGuard() {
  consecutiveNetworkFailures = 0;
  pausedUntil = 0;
}

module.exports = {
  NETWORK_FAIL_THRESHOLD,
  BASE_PAUSE_MS,
  MAX_PAUSE_MS,
  getNetworkFailures,
  isNetworkPaused,
  recordNetworkFailure,
  recordNetworkSuccess,
  getNetworkPauseWaitMs,
  waitForNetworkRecovery,
  resetNetworkGuard
};
