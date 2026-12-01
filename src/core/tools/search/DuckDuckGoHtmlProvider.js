/**
 * DuckDuckGo HTML Search Provider
 * Scrapes DuckDuckGo's public HTML SERP without requiring JavaScript execution or API keys.
 */
import { SearchProvider } from './SearchProvider';
import { HttpClient } from '../../network/httpClient';
import {
  resolveDuckDuckGoUrl,
  parseDuckDuckGoHtml,
  isAntiBotChallenge
} from './searchHtmlParsers';

export class DuckDuckGoHtmlProvider extends SearchProvider {
  constructor() {
    super('duckduckgo');
  }

  /**
   * Resolve DuckDuckGo uddg tracking redirect into destination URL
   */
  resolveDuckDuckGoUrl(rawUrl) {
    return resolveDuckDuckGoUrl(rawUrl);
  }

  /**
   * Parse HTML SERP into structured results
   */
  parseHtml(html) {
    return parseDuckDuckGoHtml(html);
  }

  async search(query, options = {}) {
    const { timeout = 8000 } = options;
    const url = 'https://html.duckduckgo.com/html/';

    const res = await HttpClient.request({
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'text/html,application/xhtml+xml',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Gecko/20100101 Firefox/120.0',
        'Referer': 'https://html.duckduckgo.com/'
      },
      data: `q=${encodeURIComponent(query)}&b=`,
      timeout
    });

    if (!res.ok || !res.data) {
      throw new Error(`DuckDuckGo HTTP ${res.status || 'Failed'}`);
    }

    const html = typeof res.data === 'string' ? res.data : String(res.data);

    // Detect bot block / anomaly
    if (isAntiBotChallenge(html) || html.includes('captcha')) {
      throw new Error('DuckDuckGo rate limit / bot challenge encountered');
    }

    const parsed = this.parseHtml(html);
    if (parsed.length === 0) {
      throw new Error('DuckDuckGo returned 0 results');
    }

    return parsed;
  }
}
