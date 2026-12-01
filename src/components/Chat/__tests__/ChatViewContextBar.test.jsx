import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import ChatView from '../ChatView';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, fallback, opts) => {
      let str = typeof fallback === 'string' ? fallback : key;
      if (opts && typeof opts === 'object') {
        for (const [k, v] of Object.entries(opts)) {
          str = str.replace(`{{${k}}}`, String(v));
        }
      }
      return str;
    }
  })
}));

describe('ChatView Context Usage Bar', () => {
  it('renders localized Chinese label and wrappable layout so 80% warning is never clipped', () => {
    const html = renderToString(
      React.createElement(ChatView, {
        conversation: { id: 'conv_ctx_1', title: '測試對話' },
        messages: [
          { id: 'm1', role: 'user', content: '問題 1' },
          { id: 'm2', role: 'assistant', content: '回覆 1' },
          { id: 'm3', role: 'user', content: '問題 2' }
        ],
        input: '',
        setInput: () => {},
        isStreaming: false,
        isReasoningActive: false,
        isCompressing: false,
        contextStats: {
          usedTokens: 105000,
          maxTokens: 128000,
          threshold: 102400,
          isNearLimit: true,
          isOverThreshold: true
        },
        onCompressContext: () => {},
        onSend: () => {},
        onStop: () => {},
        currentProviderName: 'NVIDIA',
        currentModelId: 'nvidia/test-model'
      })
    );

    expect(html).toContain('上下文');
    expect(html).not.toContain('Context:');
    expect(html).toContain('達 80% 上限');
    expect(html).toContain('flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0 flex-1');
    expect(html).not.toContain('flex items-center gap-1.5 truncate');
    // Bottom spacing should stay compact without extra pb-8 / h-6 blank gap
    expect(html).toContain('p-2 sm:p-4 pb-2');
    expect(html).not.toContain('pb-8');
    expect(html).not.toContain('h-6 w-full shrink-0');
  });
});
