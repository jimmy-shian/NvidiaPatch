export function syncTimeoutSettings(prevSettings, changedField, rawValue) {
  const value = Math.max(0, Number(rawValue) || 0);
  const next = { ...prevSettings, [changedField]: value };

  if (changedField !== 'KEY_CONCURRENCY_DELAY_MS' && changedField !== 'ROUND_DELAY_MS') {
    return next;
  }

  let keyDelay = Math.max(0, Number(next.KEY_CONCURRENCY_DELAY_MS) || 0);
  let roundDelay = Math.max(0, Number(next.ROUND_DELAY_MS) || 0);

  if (changedField === 'KEY_CONCURRENCY_DELAY_MS' && roundDelay < keyDelay) {
    roundDelay = keyDelay;
    next.ROUND_DELAY_MS = roundDelay;
  } else if (changedField === 'ROUND_DELAY_MS' && keyDelay > roundDelay && roundDelay > 0) {
    keyDelay = roundDelay;
    next.KEY_CONCURRENCY_DELAY_MS = keyDelay;
  }

  const baseWait = Math.max(keyDelay, roundDelay);
  const firstTokenTimeout = Math.max(20, baseWait * 4);
  const requestTimeout = Math.max(120, firstTokenTimeout * 3);
  const modelCooldown = Math.min(600, Math.max(60, baseWait * 10));

  next.FIRST_TOKEN_TIMEOUT_MS = firstTokenTimeout;
  next.REQUEST_TIMEOUT_MS = requestTimeout;
  next.STREAM_READ_TIMEOUT_MS = requestTimeout;
  next.TEST_TIMEOUT_MS = Math.max(requestTimeout, 60);
  next.MODEL_FAILURE_COOLDOWN_MS = modelCooldown;

  return next;
}
