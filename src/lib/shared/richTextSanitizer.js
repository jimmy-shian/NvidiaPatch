// AUTO-SYNCED FROM shared/yesolve-web-kit/richTextSanitizer.js - DO NOT EDIT DIRECTLY.
// Run `node shared/sync-shared.mjs --app NvidiaPatch` (or `node ../shared/sync-shared.mjs --app NvidiaPatch`) to sync.

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

export const ALLOWED_HTML_TAGS = new Set([
  'B', 'STRONG', 'I', 'EM', 'U', 'S', 'DEL', 'MARK', 'CODE', 'PRE',
  'BR', 'P', 'DIV', 'SPAN', 'SMALL', 'BIG', 'SUB', 'SUP',
  'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'HR', 'A', 'IMG', 'FONT',
]);

export const ALLOWED_STYLE_PROPS = new Set([
  'color', 'background', 'background-color', 'font-size', 'font-weight', 'font-style',
  'text-align', 'text-decoration', 'border', 'border-left', 'border-radius',
  'padding', 'margin', 'display', 'opacity', 'letter-spacing', 'line-height',
]);

const STRIPPED_HTML_TAGS = new Set([
  'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'FORM', 'INPUT',
]);

export const DEFAULT_RICH_STYLE_THEME = Object.freeze({
  scopeClass: 'yesolve-ann-rich',
  h1Color: '#fff',
  h2Color: '#f8fafc',
  h3Color: '#e2e8f0',
  strongColor: '#fff',
  codeColor: '#93c5fd',
  blockquoteBorder: '#38bdf8',
  blockquoteBg: 'rgba(56,189,248,.08)',
  blockquoteColor: '#e2e8f0',
  linkColor: '#38bdf8',
});

export function isAllowedUrl(raw) {
  if (!raw) return false;
  const trimmed = String(raw).trim().toLowerCase();
  return trimmed.startsWith('https://') || trimmed.startsWith('http://');
}

export function escapeHtmlText(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function sanitizeInlineStyle(rawStyle) {
  if (!rawStyle) return '';
  const safe = [];
  for (const part of String(rawStyle).split(';')) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const prop = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (!ALLOWED_STYLE_PROPS.has(prop)) continue;
    if (/url\s*\(|expression\s*\(|javascript:/i.test(val)) continue;
    safe.push(`${prop}:${val}`);
  }
  return safe.join(';');
}

export function sanitizeRichHtml(dirtyHtml) {
  if (!dirtyHtml) return '';
  const htmlStr = String(dirtyHtml);
  if (typeof document === 'undefined') return escapeHtmlText(htmlStr);

  const tpl = document.createElement('template');
  tpl.innerHTML = htmlStr;

  const cleanNode = (node) => {
    if (node.nodeType === TEXT_NODE) return;
    if (node.nodeType !== ELEMENT_NODE) {
      node.remove();
      return;
    }
    const tag = node.tagName.toUpperCase();
    if (STRIPPED_HTML_TAGS.has(tag)) {
      node.remove();
      return;
    }
    Array.from(node.childNodes).forEach(cleanNode);
    if (!ALLOWED_HTML_TAGS.has(tag)) {
      const parent = node.parentNode;
      if (parent) {
        while (node.firstChild) parent.insertBefore(node.firstChild, node);
      }
      node.remove();
      return;
    }
    if (tag === 'FONT') {
      const span = document.createElement('span');
      const color = node.getAttribute('color');
      if (color && !/url\s*\(|expression\s*\(|javascript:/i.test(color)) {
        span.setAttribute('style', `color:${color.trim()}`);
      }
      while (node.firstChild) span.appendChild(node.firstChild);
      node.parentNode?.replaceChild(span, node);
      return;
    }
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      if (name === 'style') {
        const safeStyle = sanitizeInlineStyle(attr.value);
        if (safeStyle) node.setAttribute('style', safeStyle);
        else node.removeAttribute('style');
      } else if (tag === 'A' && name === 'href') {
        if (isAllowedUrl(attr.value)) {
          node.setAttribute('href', attr.value.trim());
          node.setAttribute('target', '_blank');
          node.setAttribute('rel', 'noopener noreferrer');
        } else {
          node.removeAttribute('href');
        }
      } else if (tag === 'IMG' && (name === 'src' || name === 'alt')) {
        if (name === 'src' && !isAllowedUrl(attr.value)) node.removeAttribute('src');
      } else {
        node.removeAttribute(attr.name);
      }
    }
  };

  Array.from(tpl.content.childNodes).forEach(cleanNode);
  return tpl.innerHTML;
}

export function applyInlineMarkdown(text) {
  const tokens = [];
  const masked = String(text ?? '').replace(/<\/?[a-zA-Z][^>]*>/g, (m) => {
    const key = `\u0000HTML${tokens.length}\u0000`;
    tokens.push(m);
    return key;
  });
  const out = masked
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/==([^=]+)==/g, '<mark>$1</mark>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  return out.replace(/\u0000HTML(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] || '');
}

export function renderRichTitleHtml(raw) {
  if (!raw || !String(raw).trim()) return '';
  return sanitizeRichHtml(applyInlineMarkdown(String(raw)));
}

export function renderRichAnnouncementHtml(raw) {
  if (!raw || !String(raw).trim()) return '';
  const src = String(raw).replace(/\r\n/g, '\n');
  const codeBlocks = [];
  const withCode = src.replace(/```[\w-]*\n([\s\S]*?)```/g, (_, code) => {
    const key = `\u0000CODE${codeBlocks.length}\u0000`;
    codeBlocks.push(`<pre><code>${escapeHtmlText(code.replace(/\n$/, ''))}</code></pre>`);
    return `\n${key}\n`;
  });
  const lines = withCode.split('\n');
  const blocks = [];
  let listType = null;
  let listItems = [];
  let paraLines = [];

  const flushPara = () => {
    if (!paraLines.length) return;
    const joined = paraLines.join('\n').trim();
    paraLines = [];
    if (!joined) return;
    if (/^<(div|p|h[1-4]|ul|ol|blockquote|hr|pre|table)\b/i.test(joined)) {
      blocks.push(applyInlineMarkdown(joined));
    } else {
      blocks.push(`<p>${applyInlineMarkdown(joined).replace(/\n/g, '<br>')}</p>`);
    }
  };
  const flushList = () => {
    if (!listType || !listItems.length) return;
    blocks.push(`<${listType}>${listItems.map((li) => `<li>${applyInlineMarkdown(li)}</li>`).join('')}</${listType}>`);
    listType = null;
    listItems = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\u0000CODE\d+\u0000$/.test(trimmed)) {
      flushPara(); flushList(); blocks.push(trimmed); continue;
    }
    if (!trimmed) { flushPara(); flushList(); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushPara(); flushList(); blocks.push('<hr>'); continue;
    }
    const h = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (h) { flushPara(); flushList(); blocks.push(`<h${h[1].length}>${applyInlineMarkdown(h[2])}</h${h[1].length}>`); continue; }
    const q = trimmed.match(/^>\s?(.*)$/);
    if (q) { flushPara(); flushList(); blocks.push(`<blockquote>${applyInlineMarkdown(q[1])}</blockquote>`); continue; }
    const ul = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ul) { flushPara(); if (listType && listType !== 'ul') flushList(); listType = 'ul'; listItems.push(ul[1]); continue; }
    const ol = trimmed.match(/^\d+\.\s+(.+)$/);
    if (ol) { flushPara(); if (listType && listType !== 'ol') flushList(); listType = 'ol'; listItems.push(ol[1]); continue; }
    flushList();
    paraLines.push(line);
  }
  flushPara();
  flushList();
  const combined = blocks.join('\n').replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)] || '');
  return sanitizeRichHtml(combined);
}

export function buildRichStyleCss(theme = {}) {
  const t = { ...DEFAULT_RICH_STYLE_THEME, ...theme };
  const s = `.${t.scopeClass}`;
  return `
${s} h1{font-size:1.25em;font-weight:800;color:${t.h1Color};margin:.45em 0 .3em;line-height:1.35}
${s} h2{font-size:1.12em;font-weight:700;color:${t.h2Color};margin:.45em 0 .25em;line-height:1.35}
${s} h3,${s} h4{font-size:1.02em;font-weight:700;color:${t.h3Color};margin:.4em 0 .2em;line-height:1.4}
${s} p{margin:.35em 0}${s} p:first-child{margin-top:0}${s} p:last-child{margin-bottom:0}
${s} strong,${s} b{font-weight:700;color:${t.strongColor}}
${s} em,${s} i{font-style:italic}
${s} u{text-decoration:underline;text-underline-offset:2px}
${s} s,${s} del{text-decoration:line-through;opacity:.75}
${s} mark{background:rgba(251,191,36,.24);color:#fde68a;padding:.08em .32em;border-radius:4px}
${s} code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;background:rgba(148,163,184,.16);color:${t.codeColor};padding:.1em .35em;border-radius:5px}
${s} pre{background:rgba(2,6,23,.72);border:1px solid rgba(148,163,184,.2);border-radius:10px;padding:10px 12px;overflow-x:auto;margin:.5em 0}
${s} pre code{background:transparent;padding:0;color:#cbd5e1;font-size:.85em}
${s} ul{list-style:disc;padding-left:1.25em;margin:.35em 0}
${s} ol{list-style:decimal;padding-left:1.35em;margin:.35em 0}
${s} li{margin:.2em 0}
${s} blockquote{border-left:3px solid ${t.blockquoteBorder};padding:.25em .75em;margin:.45em 0;background:${t.blockquoteBg};border-radius:0 8px 8px 0;color:${t.blockquoteColor}}
${s} hr{border:0;border-top:1px solid rgba(148,163,184,.25);margin:.7em 0}
${s} a{color:${t.linkColor};text-decoration:underline;text-underline-offset:2px;word-break:break-all}
${s} img{max-width:100%;border-radius:10px;margin:.45em 0;display:block}
`;
}

export const RICH_STYLE_CSS = buildRichStyleCss();
