/**
 * 網路層錯誤訊息輔助器（Network Error Message Helper）
 *
 * Node.js 內建 fetch（undici）在連線層失敗時拋出的例外，其 message
 * 幾乎都是通用的 "fetch failed"，真正的根本原因（TCP 逾時、連線被重置、
 * DNS 失敗、TLS 錯誤等）被包在 err.cause 鏈中。
 *
 * 本工具遞迴展開 cause 鏈，取出根本原因的 code / message，讓日誌能
 * 直接顯示像「fetch failed（原因：UND_ERR_CONNECT_TIMEOUT）」這樣的
 * 資訊，而不只是毫無診斷價值的 "fetch failed"。
 */

const KNOWN_CAUSE_PREFIXES = ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'UND_ERR', 'CERT_', 'ERR_TLS', 'ERR_SOCKET'];

function isUsefulCauseDetail(value) {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed === 'fetch failed') return false;
  if (trimmed === 'unknown error') return false;
  return true;
}

function findUsefulCause(err) {
  let current = err;
  const seen = new Set();
  let firstCauseMessage = '';
  // 第一輪：優先找 code（code 比 message 更精確）
  // cause 鏈可能很長或成環，限制深度並追蹤已訪問物件
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (seen.has(current)) break;
    seen.add(current);

    const code = current.code;
    if (isUsefulCauseDetail(code)) return String(code);

    // 記住第一個深層 message 作為 fallback
    if (depth > 0 && !firstCauseMessage && isUsefulCauseDetail(current.message)) {
      firstCauseMessage = String(current.message);
    }

    current = current.cause;
  }
  return firstCauseMessage;
}

/**
 * 將 fetch 例外轉為診斷用的單行字串。
 *
 * @param {Error} err - fetch 拋出的例外
 * @returns {string} 例：「fetch failed（原因：UND_ERR_CONNECT_TIMEOUT）」
 *                   無法取得原因時僅回傳 err.message
 */
function formatNetworkError(err) {
  const base = String((err && err.message) || '未知網路錯誤');

  // 非 fetch failed 類的通用 message（如 AbortError 以外的明確錯誤）保留原樣
  if (base !== 'fetch failed') {
    return base;
  }

  const cause = findUsefulCause(err);
  if (!cause) return base;

  const known = KNOWN_CAUSE_PREFIXES.some((prefix) => cause.startsWith(prefix));
  return known ? `fetch failed（原因：${cause}）` : `fetch failed（原因：${cause.substring(0, 120)}）`;
}

module.exports = {
  formatNetworkError
};
