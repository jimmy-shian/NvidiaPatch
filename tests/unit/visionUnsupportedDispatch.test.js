/**
 * 調度層消費 visionUnsupportedRetry 旗標測試（端到端：真實模組 + mock global.fetch）
 *
 * 模擬生產情境：vLLM 端點未啟用 multimodal，帶圖請求收到 HTTP 200 + 串流夾帶
 * "Received multimodal data but multimodal processing is not enabled"。
 *
 * 驗證：
 *  1. modelRound 收到 visionUnsupportedRetry 後轉換為 forceRetrySameModel 結果
 *  2. dispatchRequest 立即剝圖重試同一模型（重試請求的 body 已不含圖片）
 *  3. 達 MAX_ROUNDS 上限後正常放棄該模型（不會死循環）
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
const path = require('path');
const fs = require('fs');
const { initDatabase, closeDatabase, apiKeys } = require('../../database/database');
const { clearModelCapabilitiesCache, getModelCapability } = require('../../gateway/utils/modelCapabilities');
const { tryModelWithKeys } = require('../../gateway/chat/dispatch/modelRound');
const { dispatchRequest } = require('../../gateway/chat/dispatch/dispatchRequest');

const TEST_DB = path.join(__dirname, 'vision-dispatch-test.db');
const MULTIMODAL_ERR = 'Received multimodal data but multimodal processing is not enabled. Use --enable-multimodal flag to enable multimodal pro';

function sseChunk(obj) {
  return new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`);
}

function sseStream(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    }
  });
}

function createMockRes() {
  // 極簡 event emitter：end() 時同步發出 finish，讓 waitForResponseFinish 可解析
  const listeners = {};
  const emit = (ev) => { for (const fn of (listeners[ev] || []).slice()) fn(); };
  const res = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    on(ev, fn) { (listeners[ev] ||= []).push(fn); return res; },
    once(ev, fn) {
      const wrap = (...a) => { const i = (listeners[ev] || []).indexOf(wrap); if (i >= 0) listeners[ev].splice(i, 1); fn(...a); };
      wrap._orig = fn;
      (listeners[ev] ||= []).push(wrap);
      return res;
    },
    off(ev, fn) { listeners[ev] = (listeners[ev] || []).filter(l => l !== fn && l._orig !== fn); return res; },
    removeListener(ev, fn) { return res.off(ev, fn); },
    setHeader: vi.fn(),
    write: vi.fn(() => true),
    writeHead: vi.fn(),
    end: vi.fn(() => { res.writableEnded = true; emit('finish'); }),
    status: vi.fn(() => res),
    json: vi.fn()
  };
  return res;
}

function createContext({ originalBody, activeConfig, stream }) {
  const res = createMockRes();
  return {
    res,
    requestId: 'mock-dispatch',
    activeConfig,
    addLog: () => {},
    stream: !!stream,
    isClientGone: () => false,
    MAX_ROUNDS_PER_MODEL: 3,
    MAX_EMPTY_RESPONSE_RETRIES: 1,
    originalBody,
    sanitizedBody: originalBody
  };
}

describe('Dispatch layer consumes visionUnsupportedRetry flag (end-to-end)', () => {
  let originalFetch;

  beforeAll(() => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    initDatabase(TEST_DB);
    clearModelCapabilitiesCache();
    apiKeys.add('nvapi-vision-dispatch-test-key');
    originalFetch = global.fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
    closeDatabase();
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  });

  it('modelRound maps passthrough multimodal rejection to visionUnsupportedRetry result', async () => {
    clearModelCapabilitiesCache();
    // 每次呼叫都回新的 stream（ReadableStream 只能讀一次）
    global.fetch = vi.fn().mockImplementation(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/event-stream' }),
      body: sseStream([sseChunk({ error: { message: MULTIMODAL_ERR } })])
    }));

    const originalBody = {
      model: 'test/mr-model',
      stream: true,
      messages: [{ role: 'user', content: [
        { type: 'text', text: 'Describe' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,xxx' } }
      ] }]
    };
    const context = createContext({ originalBody, activeConfig: { STREAM_READ_TIMEOUT_MS: 5000, ENABLE_CONTENT_VALIDATION: false, KEY_CONCURRENCY_DELAY_MS: 0 }, stream: true });

    const result = await tryModelWithKeys({
      context,
      model: { model_id: 'test/mr-model', priority: 1 },
      roundNumber: 1,
      sanitizedBody: originalBody,
      MAX_EMPTY_RESPONSE_RETRIES: 1
    });

    expect(result.success).toBe(false);
    expect(result.forceRetrySameModel).toBe(true);
    expect(result.visionUnsupportedRetry).toBe(true);
    // 已學習此模型不支援圖片
    expect(getModelCapability('test/mr-model')?.supportsVision).toBe(false);
  });

  it('dispatchRequest strips images and retries same model; retry body has no image parts', async () => {
    clearModelCapabilitiesCache();

    // 第 1 次呼叫：multimodal 拒收；第 2 次呼叫：正常回應（capture 請求 body 驗證已剝圖）
    const capturedBodies = [];
    global.fetch = vi.fn().mockImplementation(async (url, options) => {
      const body = JSON.parse(options.body);
      capturedBodies.push(body);
      if (capturedBodies.length === 1) {
        return {
          ok: true, status: 200,
          headers: new Headers({ 'content-type': 'text/event-stream' }),
          body: sseStream([sseChunk({ error: { message: MULTIMODAL_ERR } })])
        };
      }
      return {
        ok: true, status: 200,
        headers: new Headers({ 'content-type': 'text/event-stream' }),
        body: sseStream([
          sseChunk({ choices: [{ index: 0, delta: { content: 'A red apple.' }, finish_reason: null }] }),
          sseChunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
        ])
      };
    });

    const originalBody = {
      model: 'test/strip-model',
      stream: true,
      messages: [{ role: 'user', content: [
        { type: 'text', text: 'Describe' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,yyy' } }
      ] }]
    };
    const context = createContext({ originalBody, activeConfig: { STREAM_READ_TIMEOUT_MS: 5000, ENABLE_CONTENT_VALIDATION: false, KEY_CONCURRENCY_DELAY_MS: 0, ROUND_DELAY_MS: 0 }, stream: true });

    await dispatchRequest({
      context,
      configuredModels: [{ model_id: 'test/strip-model', priority: 1, is_active: 1 }],
      sanitizedBody: originalBody
    });

    // 兩次上游呼叫
    expect(capturedBodies.length).toBe(2);
    // 第 1 次：帶圖
    const firstMsgs = capturedBodies[0].messages;
    const firstHasImage = firstMsgs.some(m => Array.isArray(m.content) && m.content.some(p => p?.type === 'image_url'));
    expect(firstHasImage).toBe(true);
    // 第 2 次：圖已剝除（content 變純字串 + 系統通知）
    const secondMsgs = capturedBodies[1].messages;
    const secondHasImage = secondMsgs.some(m => Array.isArray(m.content) && m.content.some(p => p?.type === 'image_url'));
    expect(secondHasImage).toBe(false);
    const secondUserMsg = secondMsgs.find(m => m.role === 'user');
    expect(typeof secondUserMsg.content).toBe('string');
    // 成功送回客戶端
    expect(context.res.writeHead).toHaveBeenCalled();
  });

  it('gives up model after MAX_ROUNDS when visionUnsupportedRetry repeats (no infinite loop)', async () => {
    clearModelCapabilitiesCache();
    // 每次呼叫都回新的 stream（ReadableStream 只能讀一次）
    global.fetch = vi.fn().mockImplementation(async () => ({
      ok: true, status: 200,
      headers: new Headers({ 'content-type': 'text/event-stream' }),
      body: sseStream([sseChunk({ error: { message: MULTIMODAL_ERR } })])
    }));

    const originalBody = {
      model: 'test/loop-model',
      stream: true,
      messages: [{ role: 'user', content: [
        { type: 'text', text: 'Describe' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,zzz' } }
      ] }]
    };
    const context = createContext({ originalBody, activeConfig: { STREAM_READ_TIMEOUT_MS: 5000, ENABLE_CONTENT_VALIDATION: false, KEY_CONCURRENCY_DELAY_MS: 0, ROUND_DELAY_MS: 0 }, stream: true });
    context.MAX_ROUNDS_PER_MODEL = 3;

    await dispatchRequest({
      context,
      configuredModels: [{ model_id: 'test/loop-model', priority: 1, is_active: 1 }],
      sanitizedBody: originalBody
    });

    // MAX_ROUNDS_PER_MODEL = 3 → 恰好 3 次上游呼叫後放棄，不會無限重試
    expect(global.fetch).toHaveBeenCalledTimes(3);
    // 503（無其他模型可切換）
    expect(context.res.status).toHaveBeenCalledWith(503);
  });
});
