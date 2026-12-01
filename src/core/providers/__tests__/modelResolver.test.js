import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  resolveUpstreamModelId,
  generateModelIdCandidates,
  rememberResolvedModelId,
  forgetResolvedModelId,
  getCachedResolvedModelId,
  clearResolvedModelCache,
  normalizeSymbolKey,
  replaceUnderscoreWithDot,
  replaceVersionHyphenWithDot
} from '../modelResolver';
import { NvidiaNimProvider } from '../NvidiaNimProvider';
import { HttpClient } from '../../network/httpClient';
import { NativeStreamClient } from '../../network/nativeStreamClient';

describe('Upstream Model ID Resolver & Provider Integration (Mobile)', () => {
  beforeEach(() => {
    clearResolvedModelCache({ clearStorage: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should normalize symbol keys properly', () => {
    expect(normalizeSymbolKey('z-ai/glm-5-3-flash')).toBe('zai/glm53flash');
    expect(normalizeSymbolKey('z-ai/glm-5.3-flash')).toBe('zai/glm53flash');
    expect(normalizeSymbolKey('moonshotai/kimi-k3_1-pro')).toBe('moonshotai/kimik31pro');
  });

  it('should return exact valid dot or parameter-size IDs unchanged', () => {
    expect(resolveUpstreamModelId('z-ai/glm-5.3')).toBe('z-ai/glm-5.3');
    expect(resolveUpstreamModelId('z-ai/glm-5.3-flash')).toBe('z-ai/glm-5.3-flash');
    expect(resolveUpstreamModelId('google/gemma-2b')).toBe('google/gemma-2b');
    expect(resolveUpstreamModelId('google/gemma-3-12b-it')).toBe('google/gemma-3-12b-it');
    expect(resolveUpstreamModelId('deepseek-ai/deepseek-r1-0528')).toBe('deepseek-ai/deepseek-r1-0528');
  });

  it('should resolve underscore and version hyphen to dot purely by rules', () => {
    expect(resolveUpstreamModelId('z-ai/glm-5-3')).toBe('z-ai/glm-5.3');
    expect(resolveUpstreamModelId('z-ai/glm-5-3-flash')).toBe('z-ai/glm-5.3-flash');
    expect(resolveUpstreamModelId('moonshotai/kimi-k2-6')).toBe('moonshotai/kimi-k2.6');
    expect(resolveUpstreamModelId('moonshotai/kimi-k3_1-pro')).toBe('moonshotai/kimi-k3.1-pro');
    expect(resolveUpstreamModelId('microsoft/phi-3-5-moe-instruct')).toBe('microsoft/phi-3.5-moe-instruct');
    expect(replaceUnderscoreWithDot('vendor_x/new-model-4_2-pro')).toBe('vendor_x/new-model-4.2-pro');
    expect(replaceVersionHyphenWithDot('nvidia/nemotron-3-5-super-vl-120b-a12b')).toBe('nvidia/nemotron-3.5-super-vl-120b-a12b');
  });

  it('should fuzzy resolve unknown hyphen/dot variations against candidate list', () => {
    const candidates = ['custom/model-1.2.3-v1', 'foo/bar-9.0'];
    expect(resolveUpstreamModelId('custom/model-1-2-3-v1', candidates)).toBe('custom/model-1.2.3-v1');
    expect(resolveUpstreamModelId('foo/bar-9-0', candidates)).toBe('foo/bar-9.0');
  });

  it('should generate candidates and cache verified ID on remember/forget', () => {
    const cands = generateModelIdCandidates('moonshotai/kimi-k3_1-pro');
    expect(cands[0]).toBe('moonshotai/kimi-k3.1-pro');
    expect(cands).toContain('moonshotai/kimi-k3_1-pro');

    rememberResolvedModelId('acme/weird-1-2', 'acme/weird-1-2');
    expect(getCachedResolvedModelId('acme/weird-1-2')).toBe('acme/weird-1-2');
    expect(resolveUpstreamModelId('acme/weird-1-2')).toBe('acme/weird-1-2');

    forgetResolvedModelId('acme/weird-1-2');
    expect(resolveUpstreamModelId('acme/weird-1-2')).toBe('acme/weird-1.2');
  });

  it('NvidiaNimProvider retries next rule candidate on 404 and caches verified mapping on success', async () => {
    vi.spyOn(NativeStreamClient, 'isAvailable').mockReturnValue(false);
    const attemptedModels = [];
    const encoder = new TextEncoder();

    vi.spyOn(HttpClient, 'streamFetch').mockImplementation(async (_url, options) => {
      attemptedModels.push(options.body.model);
      if (options.body.model === 'acme/weird-1.2') {
        return {
          ok: false,
          status: 404,
          text: async () => '404 page not found'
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
                  value: encoder.encode('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n')
                };
              }
              return { done: true, value: undefined };
            }
          })
        }
      };
    });

    const provider = new NvidiaNimProvider({ apiKey: 'nvapi-test-key' });
    const chunks1 = [];
    for await (const c of provider.chatStream({
      model: 'acme/weird-1-2',
      messages: [{ role: 'user', content: 'hi' }]
    })) {
      chunks1.push(c);
    }

    expect(chunks1.some(c => c.content === 'OK')).toBe(true);
    expect(attemptedModels).toEqual(['acme/weird-1.2', 'acme/weird-1-2']);
    expect(getCachedResolvedModelId('acme/weird-1-2')).toBe('acme/weird-1-2');

    // Second request goes directly to cached verified ID
    attemptedModels.length = 0;
    for await (const _ of provider.chatStream({
      model: 'acme/weird-1-2',
      messages: [{ role: 'user', content: 'hi again' }]
    })) {}
    expect(attemptedModels).toEqual(['acme/weird-1-2']);
  });

  it('should keep original model ID if no match found', () => {
    expect(resolveUpstreamModelId('nonexistent/some-model')).toBe('nonexistent/some-model');
  });
});
