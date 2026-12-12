import { describe, it, expect } from 'vitest';
import { syncTimeoutSettings } from '../../src/utils/settingsAutoSync';
const { classify429Error } = require('../../gateway/engine/upstreamErrorDetector');

describe('syncTimeoutSettings', () => {
  it('auto-syncs dependent timeouts and cooldown when KEY_CONCURRENCY_DELAY_MS changes', () => {
    const base = {
      KEY_CONCURRENCY_DELAY_MS: 5,
      ROUND_DELAY_MS: 3,
      FIRST_TOKEN_TIMEOUT_MS: 20,
      REQUEST_TIMEOUT_MS: 120,
      STREAM_READ_TIMEOUT_MS: 120,
      TEST_TIMEOUT_MS: 60,
      MODEL_FAILURE_COOLDOWN_MS: 60
    };
    const next = syncTimeoutSettings(base, 'KEY_CONCURRENCY_DELAY_MS', 15);
    expect(next.KEY_CONCURRENCY_DELAY_MS).toBe(15);
    expect(next.ROUND_DELAY_MS).toBe(15);
    expect(next.FIRST_TOKEN_TIMEOUT_MS).toBe(60);
    expect(next.REQUEST_TIMEOUT_MS).toBe(180);
    expect(next.STREAM_READ_TIMEOUT_MS).toBe(180);
    expect(next.TEST_TIMEOUT_MS).toBe(180);
    expect(next.MODEL_FAILURE_COOLDOWN_MS).toBe(150);
  });

  it('auto-syncs dependent timeouts when ROUND_DELAY_MS changes and prevents key delay conflict', () => {
    const base = {
      KEY_CONCURRENCY_DELAY_MS: 20,
      ROUND_DELAY_MS: 20,
      FIRST_TOKEN_TIMEOUT_MS: 80,
      REQUEST_TIMEOUT_MS: 240,
      STREAM_READ_TIMEOUT_MS: 240,
      TEST_TIMEOUT_MS: 240,
      MODEL_FAILURE_COOLDOWN_MS: 200
    };
    const next = syncTimeoutSettings(base, 'ROUND_DELAY_MS', 10);
    expect(next.ROUND_DELAY_MS).toBe(10);
    expect(next.KEY_CONCURRENCY_DELAY_MS).toBe(10);
    expect(next.FIRST_TOKEN_TIMEOUT_MS).toBe(40);
    expect(next.REQUEST_TIMEOUT_MS).toBe(120);
    expect(next.STREAM_READ_TIMEOUT_MS).toBe(120);
    expect(next.TEST_TIMEOUT_MS).toBe(120);
    expect(next.MODEL_FAILURE_COOLDOWN_MS).toBe(100);
  });
});

describe('classify429Error', () => {
  it('classifies endpoint/model unsupported 429 as endpoint_unsupported', () => {
    const res = classify429Error('{"error":{"message":"Model is not supported on this endpoint"}}');
    expect(res.isEndpointUnsupported).toBe(true);
    expect(res.category).toBe('endpoint_unsupported');
  });

  it('classifies quota exhaustion 429 as quota_exhausted', () => {
    const res = classify429Error('{"error":{"message":"You exceeded your current quota, please check billing"}}');
    expect(res.isEndpointUnsupported).toBe(false);
    expect(res.category).toBe('quota_exhausted');
  });

  it('classifies generic Too Many Requests as rate_limit', () => {
    const res = classify429Error('{"status":429,"title":"Too Many Requests"}');
    expect(res.isEndpointUnsupported).toBe(false);
    expect(res.category).toBe('rate_limit');
  });
});
