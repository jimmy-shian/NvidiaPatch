import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import path from 'path';
import fs from 'fs';
import { EventEmitter } from 'events';
import { buildApiMessages } from '../../src/hooks/usePlaygroundChat';

const dbPath = path.join(__dirname, 'playground-chat-test.db');

const { initDatabase, closeDatabase, apiKeys, settings } = require('../../database');
const { handleTestChat } = require('../../gateway/chat/testChat');
const { clearResolvedModelCache, getCachedResolvedModelId } = require('../../gateway/utils/modelResolver');
const {
  probeModelVision,
  getModelCapability,
  clearModelCapabilitiesCache
} = require('../../gateway/utils/modelCapabilities');

function createMockRes() {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    body: null,
    chunks: [],
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.headersSent = true;
      this.writableEnded = true;
      this.body = payload;
      return this;
    },
    writeHead(code) {
      this.statusCode = code;
      this.headersSent = true;
    },
    write(chunk) {
      this.chunks.push(chunk);
    },
    end() {
      this.writableEnded = true;
    }
  });
}

describe('Playground Chat & Test Endpoint', () => {
  const originalFetch = global.fetch;

  beforeAll(() => {
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    initDatabase(dbPath);
    apiKeys.add('nvapi-playground-test-key-0001');
  });

  it('probeModelVision uses user TEST_TIMEOUT_MS setting for probe requests', async () => {
    settings.save({ TEST_TIMEOUT_MS: 2000 });
    let probeAborted = false;
    global.fetch = vi.fn().mockImplementation((_url, options) => {
      options.signal.addEventListener('abort', () => {
        probeAborted = true;
      });
      return new Promise((resolve) => {
        options.signal.addEventListener('abort', () => resolve({ ok: false, status: 499, text: async () => 'aborted' }), { once: true });
      });
    });

    const startedAt = Date.now();
    const result = await probeModelVision('moonshotai/kimi-k3_1-pro');
    const elapsedMs = Date.now() - startedAt;

    expect(result.status).toBe('unknown');
    expect(probeAborted).toBe(true);
    expect(elapsedMs).toBeGreaterThanOrEqual(1900);
    expect(elapsedMs).toBeLessThan(5000);

    settings.save({ TEST_TIMEOUT_MS: 60000 });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    clearResolvedModelCache({ clearDb: true });
    clearModelCapabilitiesCache({ clearDb: true });
    settings.save({ NVIDIA_API_URL: 'https://integrate.api.nvidia.com/v1' });
  });

  afterAll(() => {
    closeDatabase();
    for (const suffix of ['', '-wal', '-shm']) {
      const target = dbPath + suffix;
      if (fs.existsSync(target)) {
        try { fs.unlinkSync(target); } catch (_) {}
      }
    }
  });

  it('buildApiMessages strips UI fields, skips error/empty assistant replies, and formats multimodal images', () => {
    const history = [
      {
        id: 'u1',
        role: 'user',
        content: 'What is in this image?',
        images: [
          {
            id: 'img1',
            url: 'https://assets.ngc.nvidia.com/products/api-catalog/phi-3-5-vision/example1b.jpg',
            name: 'example1b.jpg'
          }
        ],
        createdAt: 100
      },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Error (HTTP 404): model_not_found',
        thinkingContent: 'internal',
        isError: true,
        model: 'moonshotai/kimi-k3_1-pro'
      },
      {
        id: 'a2',
        role: 'assistant',
        content: '',
        aborted: true
      },
      {
        id: 'a3',
        role: 'assistant',
        content: 'It shows a sample chart.',
        thinkingContent: 'step by step',
        model: 'moonshotai/kimi-k3.1-pro'
      },
      {
        id: 'u2',
        role: 'user',
        content: 'Summarize it.'
      }
    ];

    const messages = buildApiMessages(history, []);
    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'What is in this image?' },
          {
            type: 'image_url',
            image_url: {
              url: 'https://assets.ngc.nvidia.com/products/api-catalog/phi-3-5-vision/example1b.jpg'
            }
          }
        ]
      },
      {
        role: 'assistant',
        content: 'It shows a sample chart.'
      },
      {
        role: 'user',
        content: 'Summarize it.'
      }
    ]);
  });

  it('handleTestChat maps moonshotai/kimi-k3_1-pro to moonshotai/kimi-k3.1-pro and forwards multimodal payload & params', async () => {
    let capturedBody = null;
    global.fetch = vi.fn().mockImplementation((_url, options) => {
      capturedBody = JSON.parse(options.body);
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'chatcmpl-kimi-test',
          choices: [{ message: { role: 'assistant', content: 'Hello from Kimi' }, finish_reason: 'stop' }]
        })
      });
    });

    const req = {
      body: {
        model: 'moonshotai/kimi-k3_1-pro',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'What is in this image?' },
              {
                type: 'image_url',
                image_url: { url: 'https://assets.ngc.nvidia.com/products/api-catalog/phi-3-5-vision/example1b.jpg' }
              }
            ]
          }
        ],
        max_tokens: 16384,
        reasoning_effort: 'low',
        stream: false
      }
    };
    const res = createMockRes();

    await handleTestChat(req, res);

    expect(res.statusCode).toBe(200);
    expect(capturedBody.model).toBe('moonshotai/kimi-k3.1-pro');
    expect(capturedBody.max_tokens).toBe(16384);
    expect(capturedBody.reasoning_effort).toBe('low');
    const userMessage = capturedBody.messages.find(m => m.role === 'user');
    expect(Array.isArray(userMessage.content)).toBe(true);
    expect(userMessage.content[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'https://assets.ngc.nvidia.com/products/api-catalog/phi-3-5-vision/example1b.jpg' }
    });
  });

  it('handleTestChat does not rewrite underscore model IDs for custom endpoints', async () => {
    settings.save({ NVIDIA_API_URL: 'http://127.0.0.1:11434/v1' });
    let capturedBody = null;
    global.fetch = vi.fn().mockImplementation((_url, options) => {
      capturedBody = JSON.parse(options.body);
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'chatcmpl-local-test',
          choices: [{ message: { role: 'assistant', content: 'local ok' }, finish_reason: 'stop' }]
        })
      });
    });

    const req = {
      body: {
        model: 'my_custom_model_v1',
        messages: [{ role: 'user', content: 'hi' }],
        stream: false
      }
    };
    const res = createMockRes();

    await handleTestChat(req, res);

    expect(res.statusCode).toBe(200);
    expect(capturedBody.model).toBe('my_custom_model_v1');
  });

  it('handleTestChat cancels upstream stream when client aborts mid-stream', async () => {
    let readerCancelled = false;
    let upstreamAborted = false;

    global.fetch = vi.fn().mockImplementation((_url, options) => {
      options.signal.addEventListener('abort', () => {
        upstreamAborted = true;
      });
      const encoder = new TextEncoder();
      let chunkSent = false;
      const body = {
        getReader: () => ({
          read: async () => {
            if (!chunkSent) {
              chunkSent = true;
              return {
                done: false,
                value: encoder.encode('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n')
              };
            }
            return new Promise((resolve) => {
              options.signal.addEventListener('abort', () => resolve({ done: true, value: undefined }), { once: true });
            });
          },
          cancel: async () => {
            readerCancelled = true;
          }
        })
      };
      return Promise.resolve({ ok: true, status: 200, body });
    });

    const req = {
      body: {
        model: 'moonshotai/kimi-k3_1-pro',
        messages: [{ role: 'user', content: 'Stream something long' }],
        stream: true
      }
    };
    const res = createMockRes();
    const origWrite = res.write.bind(res);
    res.write = (chunk) => {
      origWrite(chunk);
      // 收到第一個 chunk 後模擬前端點擊「終止執行」斷開連線
      setTimeout(() => res.emit('close'), 10);
    };

    await handleTestChat(req, res);

    expect(res.chunks.length).toBeGreaterThanOrEqual(1);
    expect(upstreamAborted).toBe(true);
    expect(readerCancelled).toBe(true);
  });

  it('handleTestChat retries next rule candidate on 404 and caches verified ID once it succeeds', async () => {
    const attemptedModels = [];
    global.fetch = vi.fn().mockImplementation((_url, options) => {
      const parsed = JSON.parse(options.body);
      attemptedModels.push(parsed.model);
      // 模擬該模型上游實際吃的是原名（帶連字號），第一個規則候選 1.2 回 404
      if (parsed.model === 'acme/weird-1.2') {
        return Promise.resolve({
          ok: false,
          status: 404,
          text: async () => '404 page not found'
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'chatcmpl-fallback-ok',
          choices: [{ message: { role: 'assistant', content: 'Found on retry!' }, finish_reason: 'stop' }]
        })
      });
    });

    const req1 = {
      body: {
        model: 'acme/weird-1-2',
        messages: [{ role: 'user', content: 'hi' }],
        stream: false
      }
    };
    const res1 = createMockRes();
    await handleTestChat(req1, res1);

    expect(res1.statusCode).toBe(200);
    expect(attemptedModels).toEqual(['acme/weird-1.2', 'acme/weird-1-2']);
    expect(getCachedResolvedModelId('acme/weird-1-2')).toBe('acme/weird-1-2');

    // 第二次呼叫直接命中快取，不再打 404
    attemptedModels.length = 0;
    const res2 = createMockRes();
    await handleTestChat(req1, res2);
    expect(res2.statusCode).toBe(200);
    expect(attemptedModels).toEqual(['acme/weird-1-2']);
  });

  it('probeModelVision detects and caches supported and unsupported vision models', async () => {
    let fetchCalls = 0;
    global.fetch = vi.fn().mockImplementation((_url, options) => {
      fetchCalls += 1;
      const body = JSON.parse(options.body);
      if (body.model === 'moonshotai/kimi-k3.1-pro') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ choices: [{ message: { content: 'ok' } }] })
        });
      }
      return Promise.resolve({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { message: 'Model does not support image_url / vision input' } })
      });
    });

    const supported = await probeModelVision('moonshotai/kimi-k3_1-pro');
    expect(supported.supportsVision).toBe(true);
    expect(supported.resolvedModel).toBe('moonshotai/kimi-k3.1-pro');
    expect(fetchCalls).toBe(1);

    // 再次探測應直接命中快取
    const cachedHit = await probeModelVision('moonshotai/kimi-k3_1-pro');
    expect(cachedHit.supportsVision).toBe(true);
    expect(cachedHit.cached).toBe(true);
    expect(fetchCalls).toBe(1);

    const unsupported = await probeModelVision('textonly/llm-7b');
    expect(unsupported.supportsVision).toBe(false);
    expect(getModelCapability('textonly/llm-7b')?.supportsVision).toBe(false);
  });

  it('handleTestChat strips image and resends user text with notice on vision rejection without aborting', async () => {
    const sentPayloads = [];
    global.fetch = vi.fn().mockImplementation((_url, options) => {
      const body = JSON.parse(options.body);
      sentPayloads.push(body);
      const hasImagePart = body.messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
      if (hasImagePart) {
        return Promise.resolve({
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ error: { message: 'Model does not support image_url / vision input' } })
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'chatcmpl-text-fallback-ok',
          choices: [{ message: { role: 'assistant', content: '此模型不支援圖片，但我已收到您的文字問題。' }, finish_reason: 'stop' }]
        })
      });
    });

    const req = {
      body: {
        model: 'textonly/model-v1',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: '幫我總結這張圖的重點並解釋什麼是 RAG' },
              { type: 'image_url', image_url: { url: 'https://example.com/demo.jpg' } }
            ]
          }
        ],
        stream: false
      }
    };
    const res = createMockRes();
    await handleTestChat(req, res);

    expect(res.statusCode).toBe(200);
    expect(sentPayloads.length).toBe(2);
    const retryUserMsg = sentPayloads[1].messages.find(m => m.role === 'user');
    expect(typeof retryUserMsg.content).toBe('string');
    expect(retryUserMsg.content).toContain('幫我總結這張圖的重點並解釋什麼是 RAG');
    expect(retryUserMsg.content).toContain('不支援圖片上傳功能');
    expect(retryUserMsg.content).toContain('看不到圖片');
    expect(getModelCapability('textonly/model-v1')?.supportsVision).toBe(false);

    // 第二次帶圖呼叫已知不支援模型時，直接送出純文字與提示，不先吃 400
    sentPayloads.length = 0;
    const res2 = createMockRes();
    await handleTestChat(req, res2);
    expect(res2.statusCode).toBe(200);
    expect(sentPayloads.length).toBe(1);
    const directUserMsg = sentPayloads[0].messages.find(m => m.role === 'user');
    expect(typeof directUserMsg.content).toBe('string');
    expect(directUserMsg.content).toContain('幫我總結這張圖的重點並解釋什麼是 RAG');
    expect(directUserMsg.content).toContain('不支援圖片上傳功能');
  });

  it('passthrough test chat detects HTTP 200 fake-success multimodal rejection, learns capability and strips images', async () => {
    clearModelCapabilitiesCache();
    settings.save({ ENABLE_CONTENT_VALIDATION: false }); // 生產情境：校驗關閉 + stream=true → 透傳

    const MULTIMODAL_ERR = 'Received multimodal data but multimodal processing is not enabled. Use --enable-multimodal flag';
    const encoder = new TextEncoder();
    const sentPayloads = [];
    global.fetch = vi.fn().mockImplementation((_url, options) => {
      const body = JSON.parse(options.body);
      sentPayloads.push(body);
      const hasImagePart = body.messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
      if (hasImagePart) {
        // vLLM 未啟用 multimodal：HTTP 200 + 串流夾帶錯誤 chunk（假成功）
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: { message: MULTIMODAL_ERR } })}\n\n`));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          }
        });
        return Promise.resolve({ ok: true, status: 200, body: stream });
      }
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"index":0,"delta":{"content":"這張圖是經費計畫表。"}}]}\n\n'));
          controller.enqueue(encoder.encode('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        }
      });
      return Promise.resolve({ ok: true, status: 200, body: stream });
    });

    const req = {
      body: {
        model: 'fakepass/model-v1',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: '這張圖在講啥?' },
              { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
            ]
          }
        ],
        stream: true
      }
    };
    const res = createMockRes();
    await handleTestChat(req, res);

    // 剝圖重試：上游被呼叫 2 次
    expect(sentPayloads.length).toBe(2);
    const retryUserMsg = sentPayloads[1].messages.find(m => m.role === 'user');
    expect(typeof retryUserMsg.content).toBe('string');
    expect(retryUserMsg.content).toContain('這張圖在講啥?');
    // 能力已學習為不支援
    expect(getModelCapability('fakepass/model-v1')?.supportsVision).toBe(false);
    // 客戶端有收到真正的內容（而非空回答或錯誤 JSON 原樣轉發）
    const allChunks = res.chunks.map(c => (typeof c === 'string' ? c : new TextDecoder().decode(c))).join('');
    expect(allChunks).toContain('這張圖是經費計畫表。');
    expect(allChunks).toContain('[DONE]');
    expect(allChunks).not.toContain('multimodal');

    settings.save({ ENABLE_CONTENT_VALIDATION: true }); // 還原預設，避免影響其他測試
  });
});
