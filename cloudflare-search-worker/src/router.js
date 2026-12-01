/**
 * Cloudflare Worker HTTP router, auth, rate limiting, and search cascade handlers.
 */
import {
  parseBingHtml,
  parseDuckDuckGoHtml,
  parseMojeekHtml,
  isAntiBotChallenge
} from './parsers.js';
import {
  isValidExternalUrl,
  extractContentStream
} from './contentExtractor.js';

// Simple in-memory rate limiting map (IP -> timestamps)
const rateLimitMap = new Map();

/**
 * Check simple IP rate limit: max 30 requests per 60 seconds
 */
export function isRateLimited(clientIp) {
  if (!clientIp) return false;
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxRequests = 30;

  const timestamps = rateLimitMap.get(clientIp) || [];
  const validTimestamps = timestamps.filter(ts => now - ts < windowMs);

  if (validTimestamps.length >= maxRequests) {
    rateLimitMap.set(clientIp, validTimestamps);
    return true;
  }

  validTimestamps.push(now);
  rateLimitMap.set(clientIp, validTimestamps);

  // Periodically clean stale entries if map gets too large
  if (rateLimitMap.size > 2000) {
    for (const [ip, tsList] of rateLimitMap.entries()) {
      if (tsList.length === 0 || now - tsList[tsList.length - 1] > windowMs) {
        rateLimitMap.delete(ip);
      }
    }
  }

  return false;
}

/**
 * Execute search cascade: Bing -> DuckDuckGo -> Mojeek
 */
export async function executeSearchCascade(query, lang = 'zh-TW', max = 8) {
  const providers = ['bing', 'duckduckgo', 'mojeek'];
  const providerErrors = [];

  for (const provider of providers) {
    try {
      let results = [];
      if (provider === 'bing') {
        const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=${encodeURIComponent(lang.toLowerCase())}`;
        const res = await fetch(bingUrl, {
          headers: {
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': `${lang},zh;q=0.9,en-US;q=0.8,en;q=0.7`,
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
          }
        });
        if (!res.ok) {
          providerErrors.push({ provider: 'bing', errorKind: `http_${res.status}`, status: res.status });
          continue;
        }
        const html = await res.text();
        if (isAntiBotChallenge(html)) {
          providerErrors.push({ provider: 'bing', errorKind: 'challenge' });
          continue;
        }
        results = parseBingHtml(html);
      } else if (provider === 'duckduckgo') {
        const res = await fetch('https://html.duckduckgo.com/html/', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'text/html,application/xhtml+xml',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Gecko/20100101 Firefox/120.0',
            'Referer': 'https://html.duckduckgo.com/'
          },
          body: `q=${encodeURIComponent(query)}&b=`
        });
        if (!res.ok) {
          providerErrors.push({ provider: 'duckduckgo', errorKind: `http_${res.status}`, status: res.status });
          continue;
        }
        const html = await res.text();
        if (isAntiBotChallenge(html)) {
          providerErrors.push({ provider: 'duckduckgo', errorKind: 'challenge' });
          continue;
        }
        results = parseDuckDuckGoHtml(html);
      } else if (provider === 'mojeek') {
        const mojeekUrl = `https://www.mojeek.com/search?q=${encodeURIComponent(query)}`;
        const res = await fetch(mojeekUrl, {
          headers: {
            'Accept': 'text/html,application/xhtml+xml',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Gecko/20100101 Firefox/120.0'
          }
        });
        if (!res.ok) {
          providerErrors.push({ provider: 'mojeek', errorKind: `http_${res.status}`, status: res.status });
          continue;
        }
        const html = await res.text();
        if (isAntiBotChallenge(html)) {
          providerErrors.push({ provider: 'mojeek', errorKind: 'challenge' });
          continue;
        }
        results = parseMojeekHtml(html);
      }

      if (results && results.length > 0) {
        return {
          query,
          effectiveProvider: provider,
          results: results.slice(0, max),
          count: Math.min(results.length, max),
          providerErrors,
          error: null,
          errorKind: null
        };
      } else {
        providerErrors.push({ provider, errorKind: 'no_results' });
      }
    } catch (err) {
      providerErrors.push({
        provider,
        errorKind: err.name === 'TimeoutError' ? 'timeout' : 'network_error',
        message: err.message
      });
    }
  }

  // All providers failed
  const primaryErrorKind = providerErrors.find(e => e.errorKind === 'challenge')?.errorKind ||
                           providerErrors.find(e => e.errorKind?.startsWith('http_'))?.errorKind ||
                           'no_results';

  return {
    query,
    effectiveProvider: null,
    results: [],
    count: 0,
    providerErrors,
    error: 'All search providers in worker cascade failed',
    errorKind: primaryErrorKind
  };
}

async function handleSearchRequest(url, ctx, cache, corsHeaders) {
  const q = (url.searchParams.get('q') || '').trim();
  const lang = url.searchParams.get('lang') || 'zh-TW';
  const max = parseInt(url.searchParams.get('max') || '8', 10);

  if (!q) {
    return new Response(JSON.stringify({
      query: '',
      effectiveProvider: null,
      results: [],
      count: 0,
      error: 'Missing search query parameter q',
      errorKind: 'invalid_parameter'
    }), {
      status: 400,
      headers: corsHeaders
    });
  }

  // Check Cache API (30 min cache for search results)
  const cacheKeyUrl = new URL(url.origin + '/search');
  cacheKeyUrl.searchParams.set('q', q);
  cacheKeyUrl.searchParams.set('lang', lang);
  cacheKeyUrl.searchParams.set('max', String(max));
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });

  if (cache) {
    const cachedRes = await cache.match(cacheKey);
    if (cachedRes) {
      const resClone = new Response(cachedRes.body, cachedRes);
      resClone.headers.set('X-Cache-Status', 'HIT');
      return resClone;
    }
  }

  const searchResult = await executeSearchCascade(q, lang, max);
  const res = new Response(JSON.stringify(searchResult), {
    status: searchResult.error ? (searchResult.errorKind === 'challenge' ? 502 : 200) : 200,
    headers: {
      ...corsHeaders,
      'Cache-Control': 'public, max-age=1800',
      'X-Cache-Status': 'MISS'
    }
  });

  if (cache && !searchResult.error && searchResult.results?.length > 0) {
    ctx.waitUntil(cache.put(cacheKey, res.clone()));
  }

  return res;
}

async function handleFetchRequest(url, ctx, cache, corsHeaders) {
  const targetUrl = (url.searchParams.get('url') || '').trim();
  const maxChars = parseInt(url.searchParams.get('maxChars') || '4500', 10);

  if (!targetUrl || !isValidExternalUrl(targetUrl)) {
    return new Response(JSON.stringify({
      ok: false,
      url: targetUrl,
      error: 'Invalid, missing or forbidden target URL',
      errorKind: 'invalid_url'
    }), {
      status: 400,
      headers: corsHeaders
    });
  }

  // Cache API (1 hour cache for fetched pages)
  const cacheKeyUrl = new URL(url.origin + '/fetch');
  cacheKeyUrl.searchParams.set('url', targetUrl);
  cacheKeyUrl.searchParams.set('maxChars', String(maxChars));
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });

  if (cache) {
    const cachedRes = await cache.match(cacheKey);
    if (cachedRes) {
      const resClone = new Response(cachedRes.body, cachedRes);
      resClone.headers.set('X-Cache-Status', 'HIT');
      return resClone;
    }
  }

  try {
    const pageRes = await fetch(targetUrl, {
      headers: {
        'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
      }
    });

    if (!pageRes.ok) {
      return new Response(JSON.stringify({
        ok: false,
        url: targetUrl,
        error: `HTTP ${pageRes.status}`,
        errorKind: `http_${pageRes.status}`
      }), {
        status: 200,
        headers: corsHeaders
      });
    }

    // Check content type
    const contentType = pageRes.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('text/plain') && !contentType.includes('application/xhtml+xml')) {
      return new Response(JSON.stringify({
        ok: false,
        url: targetUrl,
        error: `Unsupported content type: ${contentType}`,
        errorKind: 'unsupported_content_type'
      }), {
        status: 200,
        headers: corsHeaders
      });
    }

    const extracted = await extractContentStream(pageRes, maxChars);

    if (!extracted.content || extracted.content.length < 50) {
      return new Response(JSON.stringify({
        ok: false,
        url: targetUrl,
        title: extracted.title || targetUrl,
        error: 'Insufficient readable text in webpage',
        errorKind: 'insufficient_text'
      }), {
        status: 200,
        headers: corsHeaders
      });
    }

    const resultObj = {
      ok: true,
      title: extracted.title || targetUrl,
      url: targetUrl,
      snippet: extracted.snippet,
      content: extracted.content,
      error: null
    };

    const res = new Response(JSON.stringify(resultObj), {
      status: 200,
      headers: {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=3600',
        'X-Cache-Status': 'MISS'
      }
    });

    if (cache) {
      ctx.waitUntil(cache.put(cacheKey, res.clone()));
    }

    return res;
  } catch (err) {
    return new Response(JSON.stringify({
      ok: false,
      url: targetUrl,
      error: err.message || 'Fetch failed',
      errorKind: err.name === 'TimeoutError' ? 'timeout' : 'fetch_error'
    }), {
      status: 200,
      headers: corsHeaders
    });
  }
}

export async function routeRequest(request, env, ctx) {
  const url = new URL(request.url);
  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';

  // CORS preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Api-Key, Authorization',
        'Access-Control-Max-Age': '86400'
      }
    });
  }

  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'application/json; charset=utf-8'
  };

  // Health check endpoint (public, unauthenticated for quick connection test)
  if (url.pathname === '/health') {
    return new Response(JSON.stringify({ status: 'ok', version: '1.0.0' }), {
      status: 200,
      headers: corsHeaders
    });
  }

  // Secret validation
  const expectedSecret = env.API_KEY;
  if (expectedSecret) {
    const providedSecret = request.headers.get('X-Api-Key') || url.searchParams.get('key');
    if (!providedSecret || providedSecret !== expectedSecret) {
      return new Response(JSON.stringify({
        error: 'Unauthorized. Invalid or missing X-Api-Key',
        errorKind: 'unauthorized'
      }), {
        status: 401,
        headers: corsHeaders
      });
    }
  }

  // Rate limiting check
  if (isRateLimited(clientIp)) {
    return new Response(JSON.stringify({
      error: 'Too many requests. Rate limit exceeded (30 req / 60s)',
      errorKind: 'rate_limited'
    }), {
      status: 429,
      headers: { ...corsHeaders, 'Retry-After': '60' }
    });
  }

  // Cache instance
  let cache = null;
  try {
    cache = caches.default;
  } catch (_) {}

  if (url.pathname === '/search') {
    return handleSearchRequest(url, ctx, cache, corsHeaders);
  }

  if (url.pathname === '/fetch') {
    return handleFetchRequest(url, ctx, cache, corsHeaders);
  }

  return new Response(JSON.stringify({ error: 'Endpoint not found', errorKind: 'not_found' }), {
    status: 404,
    headers: corsHeaders
  });
}
