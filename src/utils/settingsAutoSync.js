/**
 * 逾時參數連動計算（Timeout Settings Auto-Sync）
 *
 * 使用者的心智模型：「重試等待 = 網路波動的預期恢復時間」。
 * 切 VPN / 網路切換時，斷線通常持續 5～30 秒，因此：
 *
 *  - ROUND_DELAY_MS 與 KEY_CONCURRENCY_DELAY_MS 互相約束（較大者為基準）
 *  - 首 Token 逾時必須涵蓋「等待 + 上游建立連線 + 模型出首字」→ 基準 × 6
 *  - 請求逾時必須涵蓋完整請求生命週期 → 首 Token 逾時 × 3
 *  - 模型失敗冷卻只需涵蓋短暫故障 → 基準 × 5（不超過請求逾時）
 *
 * 全部設下限，避免使用者填 0 造成 Gateway 死鎖。
 */

const LIMITS = {
  FIRST_TOKEN_MIN_SEC: 15,
  REQUEST_MIN_SEC: 60,
  STREAM_MIN_SEC: 60,
  TEST_MIN_SEC: 60,
  COOLDOWN_MIN_SEC: 5,
  COOLDOWN_MAX_SEC: 300
};

export function syncTimeoutSettings(prevSettings, changedField, rawValue) {
  const value = Math.max(0, Number(rawValue) || 0);
  const next = { ...prevSettings, [changedField]: value };

  if (changedField !== 'KEY_CONCURRENCY_DELAY_MS' && changedField !== 'ROUND_DELAY_MS') {
    return next;
  }

  let keyDelay = Math.max(0, Number(next.KEY_CONCURRENCY_DELAY_MS) || 0);
  let roundDelay = Math.max(0, Number(next.ROUND_DELAY_MS) || 0);

  // 兩者互相約束：金鑰防併發等待不可高於每輪重試等待（反之亦然），取較大值為連動基準
  if (changedField === 'KEY_CONCURRENCY_DELAY_MS' && roundDelay < keyDelay) {
    roundDelay = keyDelay;
    next.ROUND_DELAY_MS = roundDelay;
  } else if (changedField === 'ROUND_DELAY_MS' && keyDelay > roundDelay && roundDelay > 0) {
    keyDelay = roundDelay;
    next.KEY_CONCURRENCY_DELAY_MS = keyDelay;
  }

  const baseWait = Math.max(keyDelay, roundDelay);

  // 連動公式（v2）：以「網路波動預期恢復時間」為基準的正比關係
  const firstTokenTimeout = Math.max(LIMITS.FIRST_TOKEN_MIN_SEC, baseWait * 6);
  const requestTimeout = Math.max(LIMITS.REQUEST_MIN_SEC, firstTokenTimeout * 3);
  const streamTimeout = Math.max(LIMITS.STREAM_MIN_SEC, requestTimeout);
  const modelCooldown = Math.min(
    LIMITS.COOLDOWN_MAX_SEC,
    Math.max(LIMITS.COOLDOWN_MIN_SEC, baseWait * 5)
  );

  next.FIRST_TOKEN_TIMEOUT_MS = firstTokenTimeout;
  next.REQUEST_TIMEOUT_MS = requestTimeout;
  next.STREAM_READ_TIMEOUT_MS = streamTimeout;
  next.TEST_TIMEOUT_MS = Math.max(requestTimeout, LIMITS.TEST_MIN_SEC);
  next.MODEL_FAILURE_COOLDOWN_MS = modelCooldown;

  return next;
}
