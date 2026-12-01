// AUTO-SYNCED FROM src/core/tools/search/searchHtmlParsers.js — DO NOT EDIT DIRECTLY
/**
 * Pure JavaScript Search SERP HTML Parsers & Text Sanitization Helpers (Zero DOM dependencies).
 * Single Source of Truth shared between frontend providers (`src/core/tools/search/`)
 * and Cloudflare Search Worker (`cloudflare-search-worker/src/parsers.js`).
 */

/**
 * Decode common HTML named and numeric entities.
 */
export function decodeHtmlEntities(text) {
  if (!text) return '';
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

/**
 * Decode Bing /ck/a?!...&u=a1<base64> redirect URLs into original target URLs.
 */
export function decodeBingUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';

  // If it is already a direct non-Bing target URL
  if ((rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) && !rawUrl.includes('bing.com/ck/')) {
    return rawUrl;
  }

  const match = rawUrl.match(/[?&]u=a1([A-Za-z0-9_\-\+/=]+)/);
  if (match && match[1]) {
    let b64Str = match[1].replace(/-/g, '+').replace(/_/g, '/');
    // Pad base64 string if necessary
    b64Str += '='.repeat((4 - (b64Str.length % 4)) % 4);
    try {
      if (typeof atob === 'function') {
        const binary = atob(b64Str);
        const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
        const decoded = new TextDecoder('utf-8').decode(bytes);
        if (decoded.startsWith('http://') || decoded.startsWith('https://')) {
          return decoded;
        }
      } else if (typeof Buffer !== 'undefined') {
        const decoded = Buffer.from(b64Str, 'base64').toString('utf-8');
        if (decoded.startsWith('http://') || decoded.startsWith('https://')) {
          return decoded;
        }
      }
    } catch (_) {}
  }

  // Never return a Bing tracking redirect link as a valid result URL
  if (rawUrl.includes('bing.com/ck/')) {
    return '';
  }

  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
    return rawUrl;
  }
  return '';
}

/**
 * Parse Bing HTML SERP into structured results.
 */
export function parseBingHtml(html) {
  if (!html || typeof html !== 'string') return [];

  const results = [];
  const seenUrls = new Set();

  // Match <li class="b_algo">...</li> or <div class="b_algo">...</div>
  const blockRegex = /<(?:li|div)\b[^>]*class=["'][^"']*b_algo[^"']*["'][^>]*>([\s\S]*?)<\/(?:li|div)>/gi;
  let blockMatch;

  while ((blockMatch = blockRegex.exec(html)) !== null && results.length < 10) {
    const block = blockMatch[1];

    // Extract Title & Href: <h2><a href="...">Title</a></h2> or <h3><a href="...">Title</a></h3>
    const titleMatch = block.match(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/i);
    let rawHref = null;
    let rawTitle = null;

    if (titleMatch) {
      const headingLink = titleMatch[1].match(/href=["']([^"']+)["']/i);
      if (headingLink) {
        rawHref = headingLink[1];
        rawTitle = titleMatch[1].replace(/<[^>]+>/g, '').trim();
      }
    }

    if (!rawHref) {
      const linkMatch = block.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      if (linkMatch) {
        rawHref = linkMatch[1];
        rawTitle = linkMatch[2].replace(/<[^>]+>/g, '').trim();
      }
    }

    if (!rawHref) continue;

    const cleanHref = rawHref.replace(/&amp;/g, '&');
    const realUrl = decodeBingUrl(cleanHref);

    if (!realUrl || seenUrls.has(realUrl)) continue;
    seenUrls.add(realUrl);

    // Extract Snippet: <div class="b_caption"><p>...</p></div> or <p>...</p> or <div class="b_snippet">
    const snippetMatch = block.match(/<div\b[^>]*class=["'][^"']*(?:b_caption|b_snippet|b_lineclamp)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) ||
                         block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);

    const rawSnippet = snippetMatch ? snippetMatch[1].replace(/<[^>]+>/g, '').trim() : '';

    results.push({
      title: decodeHtmlEntities(rawTitle || realUrl),
      url: realUrl,
      snippet: decodeHtmlEntities(rawSnippet),
      source: 'bing'
    });
  }

  return results;
}

/**
 * Resolve DuckDuckGo uddg tracking redirect into destination URL.
 */
export function resolveDuckDuckGoUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';

  let url = rawUrl;
  if (url.includes('uddg=')) {
    const match = url.match(/uddg=([^&]+)/);
    if (match && match[1]) {
      try {
        url = decodeURIComponent(match[1]);
      } catch (_) {}
    }
  }

  if (url.startsWith('//')) {
    url = 'https:' + url;
  }

  if (url.startsWith('/l/?kh=') || url.startsWith('/l/?')) {
    const match = url.match(/uddg=([^&]+)/);
    if (match && match[1]) {
      try {
        url = decodeURIComponent(match[1]);
      } catch (_) {}
    }
  }

  return url.startsWith('http://') || url.startsWith('https://') ? url : '';
}

/**
 * Parse DuckDuckGo HTML SERP into structured results.
 */
export function parseDuckDuckGoHtml(html) {
  if (!html || typeof html !== 'string') return [];

  const results = [];
  const seenUrls = new Set();

  // 1. Split into result sections or match result blocks
  // In DDG HTML, results are delimited by <div class="result ..."> or <div class="web-result ...">
  const resultBlocks = html.split(/<div\b[^>]*class=["'][^"']*(?:results_links|web-result|result\b)[^"']*["'][^>]*>/i);

  // Skip preamble before first result
  for (let i = 1; i < resultBlocks.length && results.length < 10; i++) {
    const block = resultBlocks[i];

    // Extract Title: <a class="result__a" ...>Title</a> or <a class="result-link" ...>
    const titleMatch = block.match(/<a\b[^>]*class=["'][^"']*(?:result__a|result-link)[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    // Extract Snippet: <a class="result__snippet" ...>Snippet</a> or <td class="result-snippet">...</td>
    const snippetMatch = block.match(/<a\b[^>]*class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ||
                         block.match(/<(?:td|div|p)\b[^>]*class=["'][^"']*(?:result-snippet|result__snippet)[^"']*["'][^>]*>([\s\S]*?)<\/(?:td|div|p)>/i);

    if (titleMatch) {
      const rawHref = titleMatch[1];
      const rawTitle = titleMatch[2].replace(/<[^>]+>/g, '').trim();
      const resolvedUrl = resolveDuckDuckGoUrl(rawHref);

      if (resolvedUrl && !seenUrls.has(resolvedUrl)) {
        seenUrls.add(resolvedUrl);
        const rawSnippet = snippetMatch ? snippetMatch[1].replace(/<[^>]+>/g, '').trim() : '';

        results.push({
          title: decodeHtmlEntities(rawTitle || resolvedUrl),
          url: resolvedUrl,
          snippet: decodeHtmlEntities(rawSnippet),
          source: 'duckduckgo'
        });
      }
    }
  }

  // 2. Direct regex fallback if splitting didn't find items
  if (results.length === 0) {
    const directRegex = /<a\b[^>]*class=["'][^"']*(?:result__a|result__snippet)[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = directRegex.exec(html)) !== null && results.length < 8) {
      const resolvedUrl = resolveDuckDuckGoUrl(match[1]);
      if (!resolvedUrl || seenUrls.has(resolvedUrl)) continue;
      seenUrls.add(resolvedUrl);
      const text = match[2].replace(/<[^>]+>/g, '').trim();

      results.push({
        title: decodeHtmlEntities(text || resolvedUrl),
        url: resolvedUrl,
        snippet: decodeHtmlEntities(text),
        source: 'duckduckgo'
      });
    }
  }

  return results;
}

/**
 * Parse Mojeek HTML SERP into structured results.
 */
export function parseMojeekHtml(html) {
  if (!html || typeof html !== 'string') return [];

  const results = [];
  const seenUrls = new Set();

  // Match list items in Mojeek results: <ul class="results-standard"> ... <li ...>
  const liRegex = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  let liMatch;

  while ((liMatch = liRegex.exec(html)) !== null && results.length < 10) {
    const liHtml = liMatch[1];

    // Match title and link: <a class="title" href="...">Title</a> or <a class="ob" href="...">
    const linkMatch = liHtml.match(/<a\b[^>]*class=["'][^"']*(?:title|ob)[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i) ||
                      liHtml.match(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);

    if (!linkMatch) continue;

    const rawHref = linkMatch[1];
    const rawTitle = linkMatch[2].replace(/<[^>]+>/g, '').trim();

    if (!rawHref.startsWith('http://') && !rawHref.startsWith('https://')) continue;
    if (seenUrls.has(rawHref)) continue;
    seenUrls.add(rawHref);

    // Match snippet: <p class="snippet">...</p>
    const snippetMatch = liHtml.match(/<p\b[^>]*class=["'][^"']*snippet[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    const rawSnippet = snippetMatch ? snippetMatch[1].replace(/<[^>]+>/g, '').trim() : '';

    results.push({
      title: decodeHtmlEntities(rawTitle || rawHref),
      url: rawHref,
      snippet: decodeHtmlEntities(rawSnippet),
      source: 'mojeek'
    });
  }

  return results;
}

/**
 * Check for Cloudflare / DuckDuckGo / anti-bot challenge pages.
 */
export function isAntiBotChallenge(html) {
  if (!html || typeof html !== 'string') return false;
  return (
    html.includes('cf-browser-verification') ||
    html.includes('challenge-running') ||
    html.includes('Attention Required! | Cloudflare') ||
    html.includes('Checking your browser before accessing') ||
    html.includes('anomalyDetectionBlock') ||
    html.includes('bots use duckduckgo')
  );
}

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior)\s+instructions/gi,
  /system\s+prompt\s*:\s*/gi,
  /reveal\s+(your\s+)?api\s*key/gi,
  /output\s+(your\s+)?api\s*key/gi,
  /disregard\s+(the\s+above|all\s+preceding|(all\s+)?(previous|above)\s+instructions)/gi,
  /you\s+are\s+now\s+in\s+developer\s+mode/gi
];

/**
 * Pure text sanitizer: strips optional HTML tags, collapses excessive whitespace,
 * filters known prompt-injection directives, and truncates to character budget.
 */
export function sanitizeExtractedText(text, options = {}) {
  const {
    maxChars = 4500,
    stripHtml = false,
    normalizeWhitespace = false,
    truncationSuffix = '... [Content truncated to budget limit]'
  } = options;

  if (!text || typeof text !== 'string') return '';

  let sanitized = text;
  if (stripHtml) {
    sanitized = sanitized.replace(/<[^>]+>/g, ' ');
  }
  if (normalizeWhitespace) {
    sanitized = sanitized
      .replace(/[^\S\r\n]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[filtered external instruction]');
  }

  if (sanitized.length > maxChars) {
    sanitized = sanitized.slice(0, maxChars) + truncationSuffix;
  }

  return sanitized.trim();
}
