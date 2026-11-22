import { describe, it, expect, beforeEach } from 'vitest';
const {
  resolveUpstreamModelId,
  generateModelIdCandidates,
  rememberResolvedModelId,
  forgetResolvedModelId,
  getCachedResolvedModelId,
  clearResolvedModelCache,
  normalizeSymbolKey,
  replaceUnderscoreWithDot,
  replaceVersionHyphenWithDot
} = require('../../gateway/utils/modelResolver');

describe('modelResolver (rule-based + verified cache)', () => {
  beforeEach(() => {
    clearResolvedModelCache();
  });

  it('should normalize symbol keys properly', () => {
    expect(normalizeSymbolKey('z-ai/glm-5-3-flash')).toBe('zai/glm53flash');
    expect(normalizeSymbolKey('z-ai/glm-5.3-flash')).toBe('zai/glm53flash');
    expect(normalizeSymbolKey('moonshotai/kimi-k3_1-pro')).toBe('moonshotai/kimik31pro');
  });

  it('should keep already-valid dot IDs and parameter-size IDs unchanged as first candidate', () => {
    expect(resolveUpstreamModelId('z-ai/glm-5.3')).toBe('z-ai/glm-5.3');
    expect(resolveUpstreamModelId('z-ai/glm-5.3-flash')).toBe('z-ai/glm-5.3-flash');
    expect(resolveUpstreamModelId('google/gemma-2b')).toBe('google/gemma-2b');
    expect(resolveUpstreamModelId('google/gemma-3-12b-it')).toBe('google/gemma-3-12b-it');
    expect(resolveUpstreamModelId('nvidia/nemotron-4-340b-instruct')).toBe('nvidia/nemotron-4-340b-instruct');
    expect(resolveUpstreamModelId('deepseek-ai/deepseek-r1-0528')).toBe('deepseek-ai/deepseek-r1-0528');
    expect(resolveUpstreamModelId('moonshotai/kimi-k3.1-pro')).toBe('moonshotai/kimi-k3.1-pro');
  });

  it('should resolve underscore and version-hyphen to dot purely by rules', () => {
    expect(resolveUpstreamModelId('z-ai/glm-5-3')).toBe('z-ai/glm-5.3');
    expect(resolveUpstreamModelId('z-ai/glm-5-3-flash')).toBe('z-ai/glm-5.3-flash');
    expect(resolveUpstreamModelId('z-ai/glm-5_3-flash')).toBe('z-ai/glm-5.3-flash');
    expect(resolveUpstreamModelId('moonshotai/kimi-k2-6')).toBe('moonshotai/kimi-k2.6');
    expect(resolveUpstreamModelId('moonshotai/kimi-k3_1-pro')).toBe('moonshotai/kimi-k3.1-pro');
    expect(resolveUpstreamModelId('moonshotai/kimi-k3-1-pro')).toBe('moonshotai/kimi-k3.1-pro');
    expect(resolveUpstreamModelId('minimaxai/minimax-m3_1-flash')).toBe('minimaxai/minimax-m3.1-flash');
    expect(resolveUpstreamModelId('nvidia/nemotron-3_5-super-vl-120b-a12b')).toBe('nvidia/nemotron-3.5-super-vl-120b-a12b');
    expect(resolveUpstreamModelId('microsoft/phi-3-5-moe-instruct')).toBe('microsoft/phi-3.5-moe-instruct');
    expect(replaceVersionHyphenWithDot('nvidia/riva-translate-4b-instruct-v1-1')).toBe('nvidia/riva-translate-4b-instruct-v1.1');
  });

  it('should map underscore to dot for unseen model slugs while preserving provider', () => {
    expect(replaceUnderscoreWithDot('vendor_org/model-4_2-pro')).toBe('vendor_org/model-4.2-pro');
    expect(resolveUpstreamModelId('future-ai/model-4_2-pro')).toBe('future-ai/model-4.2-pro');
    expect(resolveUpstreamModelId('vendor_org/model-2_5')).toBe('vendor_org/model-2.5');
    expect(resolveUpstreamModelId('kimi-k3_1-pro')).toBe('kimi-k3.1-pro');
  });

  it('should generate ordered candidates including original ID for 404 fallback retry', () => {
    const cands = generateModelIdCandidates('moonshotai/kimi-k3_1-pro');
    expect(cands[0]).toBe('moonshotai/kimi-k3.1-pro');
    expect(cands).toContain('moonshotai/kimi-k3_1-pro');
    expect(cands).toContain('moonshotai/kimi-k3-1-pro');

    const compactCands = generateModelIdCandidates('z-ai/glm-53-flash');
    expect(compactCands[0]).toBe('z-ai/glm-53-flash');
    expect(compactCands).toContain('z-ai/glm-5.3-flash');
  });

  it('should prioritize cached verified alias after rememberResolvedModelId and clear on forget', () => {
    expect(getCachedResolvedModelId('vendor/special-1-2')).toBeNull();
    expect(resolveUpstreamModelId('vendor/special-1-2')).toBe('vendor/special-1.2');

    // 假設實測發現上游其實用原名 vendor/special-1-2 才回 200
    rememberResolvedModelId('vendor/special-1-2', 'vendor/special-1-2');
    expect(resolveUpstreamModelId('vendor/special-1-2')).toBe('vendor/special-1-2');

    forgetResolvedModelId('vendor/special-1-2');
    expect(resolveUpstreamModelId('vendor/special-1-2')).toBe('vendor/special-1.2');
  });

  it('should fuzzy resolve against extraCandidates when provided', () => {
    const candidates = ['custom/model-1.2.3-v1', 'foo/bar-9.0'];
    expect(resolveUpstreamModelId('custom/model-1-2-3-v1', candidates)).toBe('custom/model-1.2.3-v1');
    expect(resolveUpstreamModelId('foo/bar-9-0', candidates)).toBe('foo/bar-9.0');
    expect(resolveUpstreamModelId('custom/my_local_model', ['custom/my_local_model'])).toBe('custom/my_local_model');
  });

  it('should keep original model ID if no rule applies', () => {
    expect(resolveUpstreamModelId('nonexistent/some-model')).toBe('nonexistent/some-model');
  });
});
