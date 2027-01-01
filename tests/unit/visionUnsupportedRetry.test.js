/**
 * 「HTTP 200 假成功夾帶 multimodal 拒收錯誤」偵測 + 學習測試
 *
 * 情境：外部客戶端帶圖請求打到未啟用 --enable-multimodal 的 vLLM 端點，
 * 上游回 HTTP 200 + 串流夾帶 "Received multimodal data but multimodal
 * processing is not enabled"——外觀成功、實際拒收。
 *
 * 驗證兩件事：
 *  1. 偵測層：isUpstreamErrorContent / isTransientUpstreamError 正確分類
 *  2. 學習層：observeVisionResult 對 HTTP 200 假成功學習 supportsVision=false
 * （重試層的行為見 visionUnsupportedDispatch.test.js）
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
const path = require('path');
const fs = require('fs');
const { initDatabase, closeDatabase } = require('../../database/database');
const { clearModelCapabilitiesCache, getModelCapability } = require('../../gateway/utils/modelCapabilities');
const { isUpstreamErrorContent, isTransientUpstreamError } = require('../../gateway/engine/upstreamErrorDetector');
const { validateSuccessfulResponse } = require('../../gateway/chat/upstream/responseValidator');

const TEST_DB = path.join(__dirname, 'vision-unsupported-test.db');
const MULTIMODAL_ERR = 'Received multimodal data but multimodal processing is not enabled. Use --enable-multimodal flag to enable multimodal pro';

function createMockRes() {
  // 極簡 event emitter：end() 時同步發出 finish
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

function sseChunk(obj) {
  return new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`);
}

describe('Vision unsupported detection & learning (HTTP 200 fake success)', () => {
  beforeAll(() => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    initDatabase(TEST_DB);
    clearModelCapabilitiesCache();
  });

  afterAll(() => {
    closeDatabase();
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  });

  beforeEach(() => {
    clearModelCapabilitiesCache();
  });

  it('detects multimodal rejection as upstream error (plain text and JSON)', () => {
    expect(isUpstreamErrorContent(MULTIMODAL_ERR)).toBe(true);
    expect(isUpstreamErrorContent({ error: { message: MULTIMODAL_ERR } })).toBe(true);
    expect(isTransientUpstreamError(MULTIMODAL_ERR)).toBe(false);
  });

  it('learns supportsVision=false from HTTP 200 fake success with multimodal error', () => {
    const { observeVisionResult } = require('../../gateway/utils/modelCapabilities');
    const learned = observeVisionResult('test/vision-model', { hasImages: true, statusCode: 200, errText: MULTIMODAL_ERR });
    expect(learned.supportsVision).toBe(false);
    expect(learned.source).toBe('observed');

    const cap = getModelCapability('test/vision-model');
    expect(cap.supportsVision).toBe(false);
  });

  it('does NOT mark vision-capable model as unsupported on genuine HTTP 200 success', () => {
    const { observeVisionResult } = require('../../gateway/utils/modelCapabilities');
    const learned = observeVisionResult('test/ok-model', { hasImages: true, statusCode: 200, errText: '' });
    expect(learned.supportsVision).toBe(true);
  });

  it('flags visionUnsupportedRetry when stream validation sees multimodal error with images in request', async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(sseChunk({ error: { message: MULTIMODAL_ERR } }));
        controller.close();
      }
    });

    const mockRes = createMockRes();
    const { createChatContext } = require('../../gateway/chat/context/chatContext');
    const originalBody = {
      model: 'test/stream-model',
      stream: true,
      messages: [
        { role: 'user', content: [
          { type: 'text', text: 'What is this?' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,xxx' } }
        ] }
      ]
    };
    const context = createChatContext({
      req: { body: originalBody },
      res: mockRes,
      originalBody,
      activeConfig: { STREAM_READ_TIMEOUT_MS: 5000, ENABLE_CONTENT_VALIDATION: true }
    });

    const result = await validateSuccessfulResponse({
      context,
      model: { model_id: 'test/stream-model' },
      selectedKey: { id: 1 },
      result: { response: { body: stream } }
    });

    expect(result.success).toBe(false);
    expect(result.visionUnsupportedRetry).toBe(true);
    expect(result.forceRetrySameModel).toBe(true);
    expect(result.transientFailure).toBeUndefined();

    // 學習已發生：能力暫存現在標記此模型不支援圖片
    const cap = getModelCapability('test/stream-model');
    expect(cap.supportsVision).toBe(false);
  });

  it('does NOT flag visionUnsupportedRetry when request has no images', async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(sseChunk({ error: { message: MULTIMODAL_ERR } }));
        controller.close();
      }
    });

    const mockRes = createMockRes();
    const { createChatContext } = require('../../gateway/chat/context/chatContext');
    const originalBody = {
      model: 'test/noimg-model',
      stream: true,
      messages: [{ role: 'user', content: 'plain text only' }]
    };
    const context = createChatContext({
      req: { body: originalBody },
      res: mockRes,
      originalBody,
      activeConfig: { STREAM_READ_TIMEOUT_MS: 5000, ENABLE_CONTENT_VALIDATION: true }
    });

    const result = await validateSuccessfulResponse({
      context, model: { model_id: 'test/noimg-model' }, selectedKey: { id: 1 }, result: { response: { body: stream } }
    });

    expect(result.success).toBe(false);
    expect(result.visionUnsupportedRetry).toBeUndefined();
    // 無圖時維持原本行為：非暫時性錯誤 → 切換模型
    expect(result.forceFallbackModel).toBe(true);
  });

  it('flags visionUnsupportedRetry via passthrough stream path (production scenario)', async () => {
    // 生產情境：ENABLE_CONTENT_VALIDATION=false + stream=true → passthrough
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(sseChunk({ error: { message: MULTIMODAL_ERR } }));
        controller.close();
      }
    });

    const mockRes = createMockRes();
    const { createChatContext } = require('../../gateway/chat/context/chatContext');
    const originalBody = {
      model: 'test/passthrough-model',
      stream: true,
      messages: [
        { role: 'user', content: [
          { type: 'text', text: 'Describe this image' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,yyy' } }
        ] }
      ]
    };
    const context = createChatContext({
      req: { body: originalBody },
      res: mockRes,
      originalBody,
      activeConfig: { STREAM_READ_TIMEOUT_MS: 5000, ENABLE_CONTENT_VALIDATION: false }
    });

    const result = await validateSuccessfulResponse({
      context,
      model: { model_id: 'test/passthrough-model' },
      selectedKey: { id: 1 },
      result: { passthrough: true, response: { body: stream } }
    });

    expect(result.success).toBe(false);
    expect(result.visionUnsupportedRetry).toBe(true);

    const cap = getModelCapability('test/passthrough-model');
    expect(cap.supportsVision).toBe(false);
  });
});
