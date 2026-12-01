import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  hasImagesInMessages,
  isImageRejectionError,
  repackageMessagesWithoutImages,
  getModelVisionCapability,
  clearVisionCapabilitiesCache,
  probeProviderModelVision
} from '../visionCapabilities';
import { clearResolvedModelCache, getCachedResolvedModelId } from '../modelResolver';
import { NvidiaNimProvider } from '../NvidiaNimProvider';
import { HttpClient } from '../../network/httpClient';
import { NativeStreamClient } from '../../network/nativeStreamClient';

describe('Vision Reactive Fallback & Repackaging Handler', () => {
  it('correctly detects whether messages contain image inputs', () => {
    expect(hasImagesInMessages([])).toBe(false);
    expect(hasImagesInMessages([
      { role: 'user', content: '純文字訊息' }
    ])).toBe(false);

    // With images array
    expect(hasImagesInMessages([
      { role: 'user', content: '請看這張圖', images: ['data:image/png;base64,...'] }
    ])).toBe(true);

    // With OpenAI multimodal parts array
    expect(hasImagesInMessages([
      {
        role: 'user',
        content: [
          { type: 'text', text: '請看這張圖' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,...' } }
        ]
      }
    ])).toBe(true);
  });

  it('identifies image rejection errors accurately', () => {
    // Standard HTTP 400 Bad Request
    expect(isImageRejectionError({ status: 400, message: 'Bad Request' })).toBe(true);
    // Explicit vision / multimodal error messages
    expect(isImageRejectionError({ message: 'Model does not support vision or image_url' })).toBe(true);
    expect(isImageRejectionError({ message: 'Invalid content: expected a string' })).toBe(true);
    expect(isImageRejectionError({ message: 'multimodal input is not supported for this model' })).toBe(true);

    // Unrelated errors should not be flagged if status is not 400/422
    expect(isImageRejectionError({ status: 401, message: 'Invalid API Key' })).toBe(false);
    expect(isImageRejectionError({ status: 429, message: 'Rate limit exceeded' })).toBe(false);
  });

  it('repackages messages by stripping image_url and injecting clear notice for the model', () => {
    const originalMessages = [
      { role: 'system', content: 'You are an assistant.' },
      {
        role: 'user',
        content: [
          { type: 'text', text: '請幫我看這張紫微斗數命盤圖片' },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,...' } }
        ]
      }
    ];

    const repackaged = repackageMessagesWithoutImages(originalMessages, 'deepseek-ai/deepseek-chat');

    // System prompt remains unchanged
    expect(repackaged[0].content).toBe('You are an assistant.');

    // User message is converted to text string without image parts
    expect(typeof repackaged[1].content).toBe('string');
    expect(repackaged[1].content).toContain('請幫我看這張紫微斗數命盤圖片');
    expect(repackaged[1].content).toContain('[系統通知：使用者在此訊息中附帶了 1 張圖片');
    expect(repackaged[1].content).toContain('deepseek-chat');
    expect(repackaged[1].content).toContain('不支援圖片上傳功能');
    expect(repackaged[1].content).toContain('看不到圖片');
    expect(repackaged[1].content).toContain('依據使用者的文字內容繼續回覆');
    expect(repackaged[1].content).not.toContain('切換至支援視覺辨識的模型');
  });

  it('repackages messages with images array format', () => {
    const originalMessages = [
      {
        role: 'user',
        content: '',
        images: ['https://example.com/1.png', 'https://example.com/2.png']
      }
    ];

    const repackaged = repackageMessagesWithoutImages(originalMessages, 'meta/llama-3.1-8b-instruct');

    expect(typeof repackaged[0].content).toBe('string');
    expect(repackaged[0].images).toEqual([]);
    expect(repackaged[0].content).toContain('2 張圖片');
    expect(repackaged[0].content).toContain('llama-3.1-8b-instruct');
  });

  describe('Vision Auto-Detection Probe & Passive Caching', () => {
    beforeEach(() => {
      clearVisionCapabilitiesCache({ clearStorage: true });
      clearResolvedModelCache({ clearStorage: true });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('probes vision support with 1x1 PNG, resolves underscore model IDs, and caches result', async () => {
      let requestCount = 0;
      vi.spyOn(HttpClient, 'request').mockImplementation(async ({ body }) => {
        requestCount += 1;
        if (body.model === 'moonshotai/kimi-k3.1-pro') {
          return { ok: true, status: 200, data: { choices: [{ message: { content: 'ok' } }] } };
        }
        return {
          ok: false,
          status: 400,
          data: { error: { message: 'Model does not support image_url / vision input' } }
        };
      });

      const provider = new NvidiaNimProvider({ apiKey: 'nvapi-test' });
      const res1 = await probeProviderModelVision(provider, 'moonshotai/kimi-k3_1-pro');
      expect(res1.supportsVision).toBe(true);
      expect(res1.resolvedModel).toBe('moonshotai/kimi-k3.1-pro');
      expect(getModelVisionCapability('moonshotai/kimi-k3_1-pro')).toBe('supported');
      expect(getCachedResolvedModelId('moonshotai/kimi-k3_1-pro')).toBe('moonshotai/kimi-k3.1-pro');
      expect(requestCount).toBe(1);

      // Second call uses cache without calling HttpClient again
      const res2 = await probeProviderModelVision(provider, 'moonshotai/kimi-k3_1-pro');
      expect(res2.cached).toBe(true);
      expect(requestCount).toBe(1);

      const textOnlyRes = await probeProviderModelVision(provider, 'meta/text-only-8b');
      expect(textOnlyRes.supportsVision).toBe(false);
      expect(getModelVisionCapability('meta/text-only-8b')).toBe('unsupported');
    });

    it('NvidiaNimProvider repackages images on vision rejection and passively caches unsupported', async () => {
      vi.spyOn(NativeStreamClient, 'isAvailable').mockReturnValue(false);
      const encoder = new TextEncoder();
      let calls = 0;
      vi.spyOn(HttpClient, 'streamFetch').mockImplementation(async (_url, options) => {
        calls += 1;
        if (calls === 1) {
          return {
            ok: false,
            status: 400,
            text: async () => 'Model does not support vision or image_url'
          };
        }
        let sent = false;
        return {
          ok: true,
          status: 200,
          body: {
            getReader: () => ({
              read: async () => {
                if (!sent) {
                  sent = true;
                  return {
                    done: false,
                    value: encoder.encode('data: {"choices":[{"delta":{"content":"我目前不支援圖片"}}]}\n\ndata: [DONE]\n\n')
                  };
                }
                return { done: true, value: undefined };
              }
            })
          }
        };
      });

      const provider = new NvidiaNimProvider({ apiKey: 'nvapi-test' });
      const chunks = [];
      for await (const c of provider.chatStream({
        model: 'textonly/model-1b',
        messages: [{ role: 'user', content: '看這張圖', images: ['data:image/png;base64,AAA'] }]
      })) {
        chunks.push(c);
      }

      expect(calls).toBe(2);
      expect(chunks.some(c => c.content === '我目前不支援圖片')).toBe(true);
      expect(getModelVisionCapability('textonly/model-1b')).toBe('unsupported');

      // Second call on known-unsupported model sends text + notice directly without wasting a 400 round-trip
      const capturedSecondBodies = [];
      HttpClient.streamFetch.mockImplementation(async (_url, options) => {
        capturedSecondBodies.push(options.body);
        let sent = false;
        return {
          ok: true,
          status: 200,
          body: {
            getReader: () => ({
              read: async () => {
                if (!sent) {
                  sent = true;
                  return {
                    done: false,
                    value: encoder.encode('data: {"choices":[{"delta":{"content":"收到文字問題，已回覆"}}]}\n\ndata: [DONE]\n\n')
                  };
                }
                return { done: true, value: undefined };
              }
            })
          }
        };
      });

      const chunks2 = [];
      for await (const c of provider.chatStream({
        model: 'textonly/model-1b',
        messages: [{ role: 'user', content: '請順便解釋梅花易數', images: ['data:image/png;base64,BBB'] }]
      })) {
        chunks2.push(c);
      }

      expect(capturedSecondBodies.length).toBe(1);
      const sentUserMsg = capturedSecondBodies[0].messages.find(m => m.role === 'user');
      expect(typeof sentUserMsg.content).toBe('string');
      expect(sentUserMsg.content).toContain('請順便解釋梅花易數');
      expect(sentUserMsg.content).toContain('不支援圖片上傳功能');
      expect(chunks2.some(c => c.content === '收到文字問題，已回覆')).toBe(true);
      expect(getModelVisionCapability('textonly/model-1b')).toBe('unsupported');
    });
  });
});
