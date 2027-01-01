import { describe, it, expect } from 'vitest';
const { formatNetworkError } = require('../../gateway/utils/networkErrorHelper');

describe('formatNetworkError', () => {
  it('extracts undici cause code from fetch failed error', () => {
    const err = new Error('fetch failed');
    err.cause = Object.assign(new Error('connect timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' });
    expect(formatNetworkError(err)).toBe('fetch failed（原因：UND_ERR_CONNECT_TIMEOUT）');
  });

  it('extracts errno-style codes like ECONNRESET', () => {
    const err = new Error('fetch failed');
    err.cause = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET', errno: -4077 });
    expect(formatNetworkError(err)).toBe('fetch failed（原因：ECONNRESET）');
  });

  it('walks nested cause chains and prefers the deepest code', () => {
    const root = Object.assign(new Error('getaddrinfo ENOTFOUND integrate.api.nvidia.com'), { code: 'ENOTFOUND' });
    const middle = new Error('request to upstream failed');
    middle.cause = root;
    const err = new Error('fetch failed');
    err.cause = middle;
    expect(formatNetworkError(err)).toBe('fetch failed（原因：ENOTFOUND）');
  });

  it('falls back to deep cause message when no code exists', () => {
    const err = new Error('fetch failed');
    err.cause = new Error('certificate has expired');
    expect(formatNetworkError(err)).toBe('fetch failed（原因：certificate has expired）');
  });

  it('returns bare message when cause chain has nothing useful', () => {
    const err = new Error('fetch failed');
    expect(formatNetworkError(err)).toBe('fetch failed');
  });

  it('passes through non-fetch-failed errors unchanged', () => {
    const err = new Error('something exploded');
    expect(formatNetworkError(err)).toBe('something exploded');
  });

  it('handles circular cause chains without hanging', () => {
    const a = new Error('fetch failed');
    const b = new Error('fetch failed');
    a.cause = b;
    b.cause = a;
    expect(formatNetworkError(a)).toBe('fetch failed');
  });

  it('handles null and undefined input gracefully', () => {
    expect(formatNetworkError(null)).toBe('未知網路錯誤');
    expect(formatNetworkError(undefined)).toBe('未知網路錯誤');
  });
});
