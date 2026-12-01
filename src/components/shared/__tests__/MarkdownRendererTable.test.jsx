import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import MarkdownRenderer, {
  renderContentWithLineBreaks,
  normalizeMathDelimiters,
  TableScrollContainer
} from '../MarkdownRenderer';

describe('Markdown Table & Line Break Transformer', () => {
  it('converts literal <br>, <br/>, <br /> strings into React <br /> elements', () => {
    const raw = '神：玄武<br>星：天英<br/>門：死門<br />干：癸 / 丙';
    const transformed = renderContentWithLineBreaks(raw);

    expect(Array.isArray(transformed)).toBe(true);
    // Split into 4 parts separated by 3 <br /> elements
    expect(transformed).toHaveLength(4);
    expect(transformed[0].props.children).toContain('神：玄武');
    expect(transformed[1].props.children).toBeDefined();
  });

  it('preserves ordinary strings without <br> tags untouched', () => {
    const raw = '單純文字內容，無任何換行標籤';
    const result = renderContentWithLineBreaks(raw);
    expect(result).toBe(raw);
  });

  it('recursively processes nested array of children', () => {
    const nested = ['前段文字', '<br>', '後段文字'];
    const result = renderContentWithLineBreaks(nested);
    expect(result).toHaveLength(3);
  });

  it('renders TableScrollContainer with proper touch-action and class structure', () => {
    expect(TableScrollContainer).toBeDefined();
    const html = renderToString(
      React.createElement(TableScrollContainer, null,
        React.createElement('tbody', null,
          React.createElement('tr', null,
            React.createElement('td', null, '測試內容')
          )
        )
      )
    );
    expect(html).toContain('table-scroll-container');
    expect(html).toContain('overflow-x-auto');
    expect(html).toContain('touch-action:pan-x pan-y');
    expect(html).toContain('overscroll-behavior-x:contain');
    expect(html).toContain('測試內容');
  });
});

describe('Markdown LaTeX Math Rendering', () => {
  it('renders inline $...$ and standalone $$...$$ LaTeX formulas via KaTeX', () => {
    const sample = [
      '設外層正方形邊長為 $s$，則 $s^2 = 20$',
      '正方形面積 = 對角線² ÷ 2：',
      '$$x = \\frac{s^2}{2} = \\frac{20}{2} = 10$$',
      '答案',
      '$$\\boxed{x = 10}$$'
    ].join('\n');

    const html = renderToString(React.createElement(MarkdownRenderer, { content: sample }));

    expect(html).toContain('katex');
    expect(html).toContain('katex-display');
    expect(html).toContain('katex-html');
    expect(html).toContain('mfrac');
    expect(html).toContain('fbox');
    expect(html).not.toContain('$$x =');
    expect(html).not.toContain('$s^2 = 20$');
  });

  it('supports \\(...\\) and \\[...\\] delimiters while leaving code blocks untouched', () => {
    const sample = [
      '行內公式 \\(a^2 + b^2 = c^2\\)',
      '\\[E = mc^2\\]',
      '行內程式 `$x + y$` 與 `\\(foo\\)`',
      '```bash',
      'echo "$HOME" && echo "\\[not_math\\]"',
      '```'
    ].join('\n');

    const normalized = normalizeMathDelimiters(sample);
    expect(normalized).toContain('$a^2 + b^2 = c^2$');
    expect(normalized).toContain('`$x + y$`');
    expect(normalized).toContain('`\\(foo\\)`');
    expect(normalized).toContain('echo "$HOME" && echo "\\[not_math\\]"');

    const html = renderToString(React.createElement(MarkdownRenderer, { content: sample }));
    expect(html).toContain('katex-display');
    expect(html).toContain('$x + y$');
  });
});
