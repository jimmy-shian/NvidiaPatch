/**
 * Cloudflare Worker webpage validation, HTMLRewriter streaming extraction, and text sanitization.
 */
import { decodeHtmlEntities, sanitizeExtractedText } from './parsers.js';

/**
 * Validate external URL against basic SSRF (protocol & internal hostname check).
 */
export function isValidExternalUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Sanitize extracted text for Worker response payload.
 */
export function sanitizeText(text, maxChars = 4500) {
  return sanitizeExtractedText(text, {
    maxChars,
    stripHtml: true,
    normalizeWhitespace: true,
    truncationSuffix: '... [Content truncated to budget limit]'
  });
}

/**
 * Stream extract text from response using Cloudflare HTMLRewriter.
 */
export async function extractContentStream(response, maxChars = 4500) {
  let title = '';
  let metaDesc = '';
  const textChunks = [];
  let currentLength = 0;
  let isStopped = false;

  const rewriter = new HTMLRewriter()
    .on('title', {
      text(textChunk) {
        if (!isStopped && textChunk.text) {
          title += textChunk.text;
        }
      }
    })
    .on('meta[name="description"]', {
      element(element) {
        const content = element.getAttribute('content');
        if (content && !metaDesc) metaDesc = content;
      }
    })
    .on('meta[property="og:description"]', {
      element(element) {
        const content = element.getAttribute('content');
        if (content && !metaDesc) metaDesc = content;
      }
    })
    .on('meta[property="og:title"]', {
      element(element) {
        const content = element.getAttribute('content');
        if (content && !title) title = content;
      }
    })
    .on('p, article, li, h1, h2, h3, h4, blockquote', {
      text(textChunk) {
        if (isStopped) return;
        const t = textChunk.text;
        if (t && t.trim()) {
          textChunks.push(t);
          currentLength += t.length;
          if (currentLength >= maxChars) {
            isStopped = true;
          }
        }
      }
    });

  const transformed = rewriter.transform(response);
  const reader = transformed.body.getReader();

  try {
    while (true) {
      const { done } = await reader.read();
      if (done || isStopped) break;
    }
  } catch (_) {
    // Stream reading finished or aborted
  } finally {
    try {
      reader.cancel();
    } catch (_) {}
  }

  const rawText = textChunks.join(' ');
  const cleanContent = sanitizeText(rawText, maxChars);
  const cleanTitle = decodeHtmlEntities(title.trim());
  const cleanSnippet = decodeHtmlEntities(metaDesc.trim()) || cleanContent.slice(0, 200) + '...';

  return {
    title: cleanTitle,
    snippet: cleanSnippet,
    content: cleanContent
  };
}
