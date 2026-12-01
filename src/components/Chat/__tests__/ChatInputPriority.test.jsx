import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import ChatInput from '../ChatInput';

// Mock react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, fallback) => fallback || key
  })
}));

describe('ChatInput Unified Attachment & Skills Trigger and Filter Functionality', () => {
  const mockSkills = [
    { id: 'bazi', name: '八字命理', icon: '🏮', description: '八字分析' },
    { id: 'ziwei', name: '紫微斗數', icon: '🌌', description: '紫微命盤' },
    { id: 'tarot', name: '經典塔羅', icon: '🃏', description: '塔羅占卜' },
    { id: 'qimen', name: '奇門遁甲', icon: '🧭', description: '奇門決策' },
    { id: 'liuyao', name: '六爻納甲', icon: '🪙', description: '六爻推算' },
    { id: 'meihua', name: '梅花易數', icon: '🌸', description: '專屬占卜' }
  ];

  it('merges image upload and skills selector into a single compact trigger button inside the input bar', () => {
    const html = renderToString(
      React.createElement(ChatInput, {
        input: '',
        setInput: () => {},
        isStreaming: false,
        onSend: () => {},
        onStop: () => {},
        availableSkills: mockSkills,
        selectedSkillIds: [],
        onToggleSkill: () => {},
        disabled: false
      })
    );

    // Unified trigger button should be rendered inside the input bar without a separate top skills row
    expect(html).toContain('附件與技能');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('lucide-image-plus');
    expect(html).not.toContain('技能（已選擇 0）');

    // 'meihua' is filtered out from general chat skills
    expect(html).not.toContain('🌸');
    expect(html).not.toContain('梅花易數');
  });

  it('shows numeric selection count badge on unified trigger button when skills are selected', () => {
    const html = renderToString(
      React.createElement(ChatInput, {
        input: '',
        setInput: () => {},
        isStreaming: false,
        onSend: () => {},
        onStop: () => {},
        availableSkills: mockSkills,
        selectedSkillIds: ['bazi', 'ziwei', 'meihua'],
        onToggleSkill: () => {},
        disabled: false
      })
    );

    // Should reflect 2 valid skills selected (excluding 'meihua') on badge & accessible label
    expect(html).toContain('技能（已選擇 2）');
    expect(html).toContain('>2</span>');
  });

  it('falls back to direct image picker button when skills selector is hidden and vision probe is absent', () => {
    const html = renderToString(
      React.createElement(ChatInput, {
        input: '',
        setInput: () => {},
        isStreaming: false,
        onSend: () => {},
        onStop: () => {},
        availableSkills: mockSkills,
        selectedSkillIds: [],
        onToggleSkill: () => {},
        hideSkillsSelector: true,
        disabled: false
      })
    );

    expect(html).toContain('lucide-image-plus');
    expect(html).not.toContain('附件與技能');
  });
});
