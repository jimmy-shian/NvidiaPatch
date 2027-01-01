/**
 * sanitize 文字陣列壓平測試（flattenTextOnlyContentArrays via sanitizeChatCompletionBody）
 *
 * 情境：外部客戶端（Cline 等）即使純文字也把 content 包成 [{type:"text",text:...}]，
 * NVIDIA NIM（vLLM）會將陣列一律視為多模態資料而拒收，因此必須壓平為純字串。
 */
import { describe, it, expect } from 'vitest';
const { sanitizeChatCompletionBody } = require('../../gateway/utils/sanitize');

describe('flattenTextOnlyContentArrays (nvidiaEndpoint)', () => {
  it('flattens single text part array to plain string', () => {
    const body = {
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'You are a coding assistant.' }] },
        { role: 'user', content: [{ type: 'text', text: 'Hello' }] }
      ]
    };
    const s = sanitizeChatCompletionBody(body, { nvidiaEndpoint: true });
    expect(s.messages[0].content).toBe('You are a coding assistant.');
    expect(s.messages[1].content).toBe('Hello');
  });

  it('merges multiple text parts with newline', () => {
    const body = {
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Line 1' }, { type: 'text', text: 'Line 2' }] }
      ]
    };
    const s = sanitizeChatCompletionBody(body, { nvidiaEndpoint: true });
    expect(s.messages[0].content).toBe('Line 1\nLine 2');
  });

  it('keeps array intact when it contains image parts', () => {
    const body = {
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,xxx' } }] }
      ]
    };
    const s = sanitizeChatCompletionBody(body, { nvidiaEndpoint: true });
    expect(Array.isArray(s.messages[0].content)).toBe(true);
  });

  it('leaves plain string content untouched', () => {
    const body = { model: 'x', messages: [{ role: 'user', content: 'plain' }] };
    const s = sanitizeChatCompletionBody(body, { nvidiaEndpoint: true });
    expect(s.messages[0].content).toBe('plain');
  });

  it('keeps array format for custom endpoints (local Ollama etc.)', () => {
    const body = {
      model: 'x',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }]
    };
    const s = sanitizeChatCompletionBody(body, { nvidiaEndpoint: false });
    expect(Array.isArray(s.messages[0].content)).toBe(true);
  });

  it('handles empty string text parts gracefully', () => {
    const body = {
      model: 'x',
      messages: [{ role: 'user', content: [{ type: 'text', text: '' }, { type: 'text', text: 'real' }] }]
    };
    const s = sanitizeChatCompletionBody(body, { nvidiaEndpoint: true });
    expect(s.messages[0].content).toBe('real');
  });
});
