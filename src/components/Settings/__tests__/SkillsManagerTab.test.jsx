import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import SkillsManagerTab, { stripYamlFrontmatter } from '../SkillsManagerTab';
import {
  moveItem,
  resolveTargetIndex,
  computeAutoScrollDelta
} from '../skillDragUtils';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, fallback) => (typeof fallback === 'string' ? fallback : key)
  })
}));

describe('skillDragUtils', () => {
  describe('moveItem', () => {
    it('moves items immutably forward and backward', () => {
      const original = ['a', 'b', 'c', 'd'];

      const movedDown = moveItem(original, 0, 2);
      expect(movedDown).toEqual(['b', 'c', 'a', 'd']);
      expect(original).toEqual(['a', 'b', 'c', 'd']);

      const movedUp = moveItem(original, 3, 1);
      expect(movedUp).toEqual(['a', 'd', 'b', 'c']);
      expect(original).toEqual(['a', 'b', 'c', 'd']);
    });

    it('returns a shallow copy without throwing on same or out-of-range indices', () => {
      const original = ['a', 'b'];
      expect(moveItem(original, 1, 1)).toEqual(['a', 'b']);
      expect(moveItem(original, -1, 1)).toEqual(['a', 'b']);
      expect(moveItem(original, 0, 5)).toEqual(['a', 'b']);
      expect(moveItem(original, 0, 1)).not.toBe(original);
    });
  });

  describe('resolveTargetIndex', () => {
    const rects = [
      { top: 0, bottom: 60 },     // mid 30
      { top: 66, bottom: 126 },   // mid 96
      { top: 132, bottom: 192 },  // mid 162
      { top: 198, bottom: 258 }   // mid 228
    ];

    it('keeps current index when drag center does not cross adjacent midpoints', () => {
      expect(resolveTargetIndex(1, 96, rects)).toBe(1);
      expect(resolveTargetIndex(1, 35, rects)).toBe(1);
      expect(resolveTargetIndex(1, 160, rects)).toBe(1);
    });

    it('moves across single or multiple slots downward in one frame', () => {
      expect(resolveTargetIndex(0, 100, rects)).toBe(1);
      expect(resolveTargetIndex(0, 240, rects)).toBe(3);
      expect(resolveTargetIndex(1, 300, rects)).toBe(3);
    });

    it('moves across single or multiple slots upward in one frame', () => {
      expect(resolveTargetIndex(3, 150, rects)).toBe(2);
      expect(resolveTargetIndex(3, 20, rects)).toBe(0);
      expect(resolveTargetIndex(2, -10, rects)).toBe(0);
    });
  });

  describe('computeAutoScrollDelta', () => {
    const containerRect = { top: 100, bottom: 500 };

    it('returns 0 in the middle zone and right on edge thresholds', () => {
      expect(computeAutoScrollDelta(300, containerRect, 56, 12)).toBe(0);
      expect(computeAutoScrollDelta(156, containerRect, 56, 12)).toBe(0);
      expect(computeAutoScrollDelta(444, containerRect, 56, 12)).toBe(0);
    });

    it('returns smooth negative speed near top edge and clamps at -maxSpeed', () => {
      expect(computeAutoScrollDelta(128, containerRect, 56, 12)).toBeCloseTo(-6, 5);
      expect(computeAutoScrollDelta(100, containerRect, 56, 12)).toBe(-12);
      expect(computeAutoScrollDelta(40, containerRect, 56, 12)).toBe(-12);
    });

    it('returns smooth positive speed near bottom edge and clamps at +maxSpeed', () => {
      expect(computeAutoScrollDelta(472, containerRect, 56, 12)).toBeCloseTo(6, 5);
      expect(computeAutoScrollDelta(500, containerRect, 56, 12)).toBe(12);
      expect(computeAutoScrollDelta(580, containerRect, 56, 12)).toBe(12);
    });
  });
});

describe('SkillsManagerTab SSR layout & drag grip attributes', () => {
  const sampleSkills = [
    { id: 'bazi', nameZh: '八字命理', nameEn: 'bazi-master', icon: '☯️', isBuiltin: true },
    { id: 'ziwei', nameZh: '紫微斗數', nameEn: 'ziwei-master', icon: '🔮', isBuiltin: true },
    { id: 'meihua', nameZh: '梅花易數', nameEn: 'meihua', icon: '🌸', isBuiltin: true }
  ];

  it('renders single-row header without subtitle, unified scrolling without max-h-[50vh], pointer grip handle, and no reorderFeedback', () => {
    const html = renderToString(
      React.createElement(SkillsManagerTab, {
        skills: sampleSkills,
        onImportSkill: () => {},
        onSaveSkill: () => {},
        onDeleteSkill: () => {},
        onReorderSkills: () => {}
      })
    );

    // Header: single row flex-nowrap without subtitle
    expect(html).toContain('flex items-center justify-between gap-2 flex-nowrap');
    expect(html).toContain('truncate min-w-0');
    expect(html).toContain('技能管理');
    expect(html).toContain('匯入');
    expect(html).toContain('新增技能');
    expect(html).not.toContain('settings.skills.subtitle');
    expect(html).not.toContain('管理對話中啟用的專業技能模組');
    expect(html).not.toContain('管理內建與自訂技能');

    // Unified scrolling: no inner max-h-[50vh] scroll box
    expect(html).not.toContain('max-h-[50vh]');
    expect(html).toContain('space-y-1.5 pb-4');

    // Grip handle: pointer-drag attributes and swipe protection, no HTML5 draggable
    expect(html).toContain('data-no-tab-swipe="true"');
    expect(html).toContain('touch-none');
    expect(html).toContain('touch-action:none');
    expect(html).not.toContain('draggable="true"');

    // No reorder feedback toast markup
    expect(html).not.toContain('reorderedToast');
    expect(html).not.toContain('已移至第');

    // Still filters out 'meihua' and displays other skills
    expect(html).toContain('八字命理');
    expect(html).toContain('紫微斗數');
    expect(html).not.toContain('梅花易數');
  });

  it('strips YAML frontmatter cleanly before rendering skill detail Markdown', () => {
    const rawWithFrontmatter = '---\nname: liuyao-grandmaster\ndescription: test\n---\n\n# 六爻納甲\n\n| A | B |\n|---|---|\n| 1 | 2 |';
    const cleaned = stripYamlFrontmatter(rawWithFrontmatter);
    expect(cleaned).not.toContain('name: liuyao-grandmaster');
    expect(cleaned.startsWith('# 六爻納甲')).toBe(true);
    expect(stripYamlFrontmatter('# Plain Title\nbody')).toBe('# Plain Title\nbody');
  });
});
