/**
 * Bing HTML Search Provider
 * Scrapes public web SERP from Bing without requiring API keys or user servers.
 * Decodes base64 url-safe u=a1 redirect tracking URLs into genuine target URLs.
 */
import { SearchProvider } from './SearchProvider';
import { HttpClient } from '../../network/httpClient';
import { decodeBingUrl, parseBingHtml } from './searchHtmlParsers';

export class BingHtmlProvider extends SearchProvider {
  constructor() {
    super('bing');
  }

  /**
   * Decode Bing /ck/a?!...&u=a1<base64> redirect URLs into original target URLs
   */
  decodeBingUrl(rawUrl) {
    return decodeBingUrl(rawUrl);
  }

  /**
   * Parse Bing HTML SERP into structured results
   */
  parseHtml(html) {
    return parseBingHtml(html);
  }

  async search(query, options = {}) {
    const { timeout = 8000 } = options;
    const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-tw`;

    const res = await HttpClient.request({
      url,
      method: 'GET',
      headers: {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
      },
      timeout
    });

    if (!res.ok || !res.data) {
      throw new Error(`Bing HTTP ${res.status || 'Failed'}`);
    }

    const html = typeof res.data === 'string' ? res.data : String(res.data);
    const parsed = this.parseHtml(html);

    if (parsed.length === 0) {
      throw new Error('Bing returned 0 results');
    }

    return parsed;
  }
}
