import { describe, it, expect } from 'vitest';
const { scanTags } = require('../../gateway/engine/fastTagScanner');
const { smartValidate } = require('../../gateway/engine/contentValidator');

describe('fastTagScanner / smartValidate', () => {
  it('validates tags spanning beyond 10,000 characters without truncation false positive', () => {
    const body = 'a'.repeat(15000);
    const content = `<response><section>${body}</section></response>`;
    const result = smartValidate(content);
    expect(result.valid).toBe(true);
    expect(result.unclosedTags).toEqual([]);
    expect(result.mismatchedTags).toEqual([]);
  });

  it('detects genuinely unclosed tags beyond 10,000 characters', () => {
    const content = `${'x'.repeat(12000)} <outer><inner>hello</outer>`;
    const result = smartValidate(content);
    expect(result.valid).toBe(true);

    const unclosed = `${'x'.repeat(12000)} <outer>hello`;
    const unclosedResult = smartValidate(unclosed);
    expect(unclosedResult.valid).toBe(false);
    expect(unclosedResult.unclosedTags).toContain('outer');
  });

  it('skips code blocks, inline code, comments, CDATA, processing instructions, URLs, generics, void and self-closing tags', () => {
    const content = [
      '```html\n<div><span>unclosed in fence\n```',
      '~~~xml\n<unclosed>\n~~~',
      'Inline `<unclosed>` code',
      '<!-- <unclosed> comment -->',
      '<![CDATA[<unclosed>]]>',
      '<?xml version="1.0"?>',
      'Link <https://example.com/a?b=1>',
      'Generics List<String> and Collections.<Integer>emptyList()',
      '<p>line1<br>line2<hr/><img src="a.png"></p>'
    ].join('\n');
    const result = scanTags(content);
    expect(result.valid).toBe(true);
  });

  it('completes 500KB content and pathological unclosed attribute input in O(n) time', () => {
    const large = `<doc>${'normal text <p>ok</p> '.repeat(25000)}</doc>`;
    const t0 = performance.now();
    const resLarge = smartValidate(large);
    const dtLarge = performance.now() - t0;
    expect(resLarge.valid).toBe(true);
    expect(dtLarge).toBeLessThan(100);

    const pathological = `<div ${"a='b' ".repeat(5000)}no closing bracket`;
    const t1 = performance.now();
    const resPath = smartValidate(pathological);
    const dtPath = performance.now() - t1;
    expect(resPath.valid).toBe(true);
    expect(dtPath).toBeLessThan(50);
  });
});
