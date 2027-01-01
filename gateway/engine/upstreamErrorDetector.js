/**
 * 上游錯誤內容偵測器（Upstream Error Detector）
 *
 * 專門用於識別上游（如 NVIDIA NIM / OpenAI 相容節點）回傳 HTTP 200，
 * 但實質內容為伺服器錯誤、節點崩潰或降級的假成功回應。
 */

function extractUpstreamErrorDetail(content) {
  if (!content) return '';

  if (typeof content === 'object') {
    if (content.error) {
      if (typeof content.error === 'string') return content.error;
      if (typeof content.error === 'object') {
        return content.error.message || content.error.detail || JSON.stringify(content.error);
      }
    }
    if (content.message) return String(content.message);
    if (content.detail) return String(content.detail);
    try {
      return JSON.stringify(content);
    } catch {
      return '';
    }
  }

  const text = String(content || '').trim();
  if (!text) return '';

  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed.error) {
        if (typeof parsed.error === 'string') return parsed.error;
        if (typeof parsed.error === 'object') {
          return parsed.error.message || parsed.error.detail || JSON.stringify(parsed.error);
        }
      }
      if (parsed.message) return String(parsed.message);
      if (parsed.detail) return String(parsed.detail);
    } catch {
      // not valid JSON, fallback to text
    }
  }

  return text.length > 200 ? text.slice(0, 200) + '...' : text;
}

function isUpstreamErrorContent(content) {
  if (!content) return false;

  let text = '';
  if (typeof content === 'string') {
    text = content.trim();
  } else if (typeof content === 'object') {
    try {
      text = JSON.stringify(content);
    } catch {
      return false;
    }
  } else {
    return false;
  }

  if (text.length === 0) return false;

  // 上游錯誤訊息通常很簡短，大於 1200 字元的一般對話文字直接跳過
  if (text.length > 1200) return false;

  const lower = text.toLowerCase();

  // 1. 常見文字型錯誤
  if (
    lower === 'internal server error' ||
    lower === '"internal server error"' ||
    lower === 'bad gateway' ||
    lower === 'service unavailable' ||
    lower === 'gateway timeout' ||
    lower === 'model is degraded' ||
    lower === 'model is overloaded' ||
    lower === 'service temporarily overloaded' ||
    lower === 'rate limit exceeded'
  ) {
    return true;
  }

  // 2. HTTP 狀態碼前綴文字（如 "502 Bad Gateway" 或 "500 Internal Server Error"）
  if (/^\s*5\d{2}\s+(internal server error|bad gateway|service unavailable|gateway timeout|service temporarily overloaded)\s*$/i.test(lower)) {
    return true;
  }

  // 3. 關鍵錯誤片語
  if (
    lower.includes('service temporarily overloaded') ||
    lower.includes('upstream connect error') ||
    lower.includes('upstream connection error') ||
    lower.includes('model is overloaded') ||
    lower.includes('temporarily overloaded') ||
    lower.includes('backend connection failure') ||
    // vLLM 未啟用 multimodal 時拒收多模態資料（可能以純文字或 JSON 錯誤出現在 HTTP 200 串流中）
    lower.includes('multimodal processing is not enabled') ||
    lower.includes('received multimodal data')
  ) {
    return true;
  }

  // 4. JSON 格式錯誤
  if (lower.startsWith('{') || lower.startsWith('[') || lower.includes('"error"')) {
    try {
      const parsed = typeof content === 'object' ? content : JSON.parse(text);
      if (parsed) {
        // 直接包含 error 欄位
        if (parsed.error) return true;
        // 包含 message 且內容為 server error
        const msg = String(parsed.message || parsed?.data?.message || parsed?.detail || '').toLowerCase();
        if (
          msg.includes('internal server error') ||
          msg.includes('bad gateway') ||
          msg.includes('service unavailable') ||
          msg.includes('gateway timeout') ||
          msg.includes('temporarily overloaded') ||
          msg.includes('model is degraded') ||
          msg.includes('rate limit exceeded')
        ) {
          return true;
        }
      }
    } catch {
      // JSON 解析失敗但包含明確錯誤模式
      if (
        /internal\s+server\s+error/i.test(lower) ||
        /bad\s+gateway/i.test(lower) ||
        /service\s+unavailable/i.test(lower) ||
        /gateway\s+timeout/i.test(lower) ||
        /temporarily\s+overloaded/i.test(lower)
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * 永久性（不可重試）錯誤特徵。
 *
 * 這些錯誤源自「請求本身不合法」或「模型／端點不存在」，重試同一模型只會
 * 浪費時間與額度，必須立即切換到下一個模型。
 */
const PERMANENT_ERROR_PATTERNS = [
  /at most \d+ image/i,
  /may be provided in one prompt/i,
  /image\(s\) may be provided/i,
  /context length/i,
  /context_length/i,
  /max(?:imum)?[ _-]?tokens/i,
  /token limit/i,
  /too many tokens/i,
  /invalid[_ ]?request/i,
  /invalid[_ ]?api[_ ]?key/i,
  /incorrect api key/i,
  // multimodal 拒收＝請求端問題（帶圖打純文字模型），不屬於可重試的暫時性錯誤
  /multimodal/i,
  /unsupported/i,
  /not supported/i,
  /model not found/i,
  /unknown model/i,
  /does not exist/i,
  /no such model/i,
  /invalid[_ ]?function[_ ]?call/i,
  /tool[_ ]?call.*(?:not|invalid)/i,
  /unsupported[_ ]?value/i,
  /invalid[_ ]?parameter/i,
  /unprocessable entity/i,
  /bad request/i
];

/**
 * 暫時性（可重試）錯誤特徵。
 *
 * 對應 NVIDIA NIM 常見的節點級故障：內部服務崩潰、過載、連線異常、
 * 閘道超時等，重試同一模型有相當機率成功。
 */
const TRANSIENT_ERROR_PATTERNS = [
  /internal server error/i,
  /\binternal error\b/i,
  /\bserver error\b/i,
  /bad gateway/i,
  /service unavailable/i,
  /gateway timeout/i,
  /temporarily unavailable/i,
  /temporarily overloaded/i,
  /model is overloaded/i,
  /model is degraded/i,
  /\boverloaded\b/i,
  /upstream connect error/i,
  /upstream connection error/i,
  /backend connection failure/i,
  /upstream error/i,
  /upstream timeout/i,
  /try again/i,
  /resource exhausted/i,
  /insufficient capacity/i,
  /rate limit exceeded/i,
  /timed?[\s-]?out/i,
  /\btimeout\b/i,
  /\b5\d{2}\b/
];

/**
 * 判斷上游錯誤訊息屬於「暫時性（可重試）」或「永久性（需切換模型）」。
 *
 * 用途：區分 NVIDIA NIM 的兩類 HTTP 200 假成功 —
 *  - `Internal server error`（節點故障）→ 重試同一模型
 *  - `At most 8 image(s) may be provided in one prompt`（請求不合法）→ 立即切換模型
 *
 * @param {string|object} content - 上游回傳的錯誤內容
 * @returns {boolean} true 表示屬於暫時性錯誤，可重試同一模型
 */
function isTransientUpstreamError(content) {
  let text = '';
  if (typeof content === 'string') {
    text = content.trim();
  } else if (content && typeof content === 'object') {
    const detail = extractUpstreamErrorDetail(content);
    text = String(detail || '').trim();
  }

  if (!text) return false;

  // 先比對永久性特徵：請求端錯誤即使文字含有 server error 也不值得重試
  for (const pattern of PERMANENT_ERROR_PATTERNS) {
    if (pattern.test(text)) return false;
  }

  for (const pattern of TRANSIENT_ERROR_PATTERNS) {
    if (pattern.test(text)) return true;
  }

  return false;
}

const ENDPOINT_UNSUPPORTED_429_PATTERNS = [
  /not supported/i,
  /unsupported/i,
  /model not found/i,
  /unknown model/i,
  /no such model/i,
  /does not exist/i,
  /not available/i,
  /not deployed/i,
  /endpoint.*(?:not|invalid|unavailable|disabled)/i,
  /deprecated/i,
  /end of life/i,
  /model.*disabled/i
];

const QUOTA_EXHAUSTED_429_PATTERNS = [
  /insufficient[_ ]?quota/i,
  /quota.*exceeded/i,
  /out of credits/i,
  /credit.*exhausted/i,
  /billing/i,
  /free tier/i,
  /monthly limit/i,
  /daily limit/i
];

function classify429Error(errText) {
  const detail = extractUpstreamErrorDetail(errText) || String(errText || '').trim();
  const normalized = detail || 'HTTP 429 Too Many Requests';

  for (const pattern of ENDPOINT_UNSUPPORTED_429_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        isEndpointUnsupported: true,
        category: 'endpoint_unsupported',
        detail: normalized
      };
    }
  }

  for (const pattern of QUOTA_EXHAUSTED_429_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        isEndpointUnsupported: false,
        category: 'quota_exhausted',
        detail: normalized
      };
    }
  }

  return {
    isEndpointUnsupported: false,
    category: 'rate_limit',
    detail: normalized
  };
}

module.exports = {
  isUpstreamErrorContent,
  extractUpstreamErrorDetail,
  isTransientUpstreamError,
  classify429Error
};

