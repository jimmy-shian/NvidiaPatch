/**
 * 視覺探測（probeModelVision）修復測試
 *
 * 1. HTTP 200 假成功（vLLM 未啟用 multimodal 夾帶錯誤）→ 必須判定「不支援」，
 *    而不是被 200 狀態碼誤判為「支援」（否則會與實際請求的學習結果無限翻轉）。
 * 2. force=true 必須真的重新發送探測（不能只回快取）。
 * 3. 探測逾時上限 30 秒（TEST_TIMEOUT_MS 經連動公式可達 540 秒，不能沿用）。
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
const path = require('path');
const fs = require('fs');
const { initDatabase, closeDatabase, apiKeys, settings } = require('../../database/database');
const { probeModelVision, getModelCapability, setModelVisionCapability, clearModelCapabilitiesCache } = require('../../gateway/utils/modelCapabilities');

const TEST_DB = path.join(__dirname, 'vision-probe-test.db');
const MULTIMODAL_ERR = 'Received multimodal data but multimodal processing is not enabled. Use --enable-multimodal flag';

describe('probeModelVision fixes', () => {
  beforeAll(() => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    initDatabase(TEST_DB);
    clearModelCapabilitiesCache();
    apiKeys.add('nvapi-probe-test-key');
    settings.save({ TEST_TIMEOUT_MS: 540000 }); // 模擬連動公式產生的 9 分鐘測試逾時
  });

  afterAll(() => {
    closeDatabase();
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  });

  beforeEach(() => {
    clearModelCapabilitiesCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('marks unsupported when probe gets HTTP 200 fake success with multimodal error', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ error: { message: MULTIMODAL_ERR } })
    });

    const result = await probeModelVision('probe/fake-success-model', { force: true });

    expect(result.supportsVision).toBe(false);
    expect(result.status).toBe('unsupported');
    expect(result.cached).toBe(false);
    // 能力暫存也必須學習為不支援（而非被 200 洗成支援）
    expect(getModelCapability('probe/fake-success-model')?.supportsVision).toBe(false);
  });

  it('marks supported when probe gets genuine HTTP 200', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { role: 'assistant', content: '.' } }] })
    });

    const result = await probeModelVision('probe/ok-model', { force: true });

    expect(result.supportsVision).toBe(true);
    expect(result.status).toBe('supported');
    expect(getModelCapability('probe/ok-model')?.supportsVision).toBe(true);
  });

  it('returns cached result instantly when force is not set (no upstream call)', async () => {
    setModelVisionCapability('probe/cached-model', false, { source: 'observed', detail: 'learned' });

    global.fetch = vi.fn();
    const result = await probeModelVision('probe/cached-model');

    expect(result.cached).toBe(true);
    expect(result.supportsVision).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('re-probes for real when force=true even if a learned record exists', async () => {
    setModelVisionCapability('probe/force-model', false, { source: 'observed', detail: 'learned earlier' });
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { role: 'assistant', content: '.' } }] })
    });

    const result = await probeModelVision('probe/force-model', { force: true });

    expect(result.cached).toBe(false);
    expect(result.supportsVision).toBe(true);
    expect(getModelCapability('probe/force-model')?.supportsVision).toBe(true);
  });

  it('caps per-attempt timeout at 30s despite TEST_TIMEOUT_MS=540s', async () => {
    // mock fetch：永不回應，只監聽 abort（30 秒後由探測的 setTimeout 觸發）
    global.fetch = vi.fn().mockImplementation((url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    }));

    vi.useFakeTimers();
    const startedAt = Date.now();
    let resolvedAt = 0;
    const pending = probeModelVision('probe/slow-model', { force: true }).then((r) => {
      resolvedAt = Date.now();
      return r;
    });
    pending.catch(() => {});

    // 快轉 65 秒：探測必須在 30 秒單次上限處中止，而不是等滿 TEST_TIMEOUT_MS（540 秒）
    await vi.advanceTimersByTimeAsync(65000);
    const result = await pending;

    expect(result.status).toBe('unknown');
    const elapsed = resolvedAt - startedAt;
    // 於 30 秒上限處結束（遠小於未修復前的 540 秒）
    expect(elapsed).toBeGreaterThanOrEqual(29000);
    expect(elapsed).toBeLessThanOrEqual(31000);
  });
});
