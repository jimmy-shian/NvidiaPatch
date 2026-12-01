/**
 * Mojeek HTML Search Provider
 * Secondary fallback search provider that queries Mojeek's public web SERP.
 */
import { SearchProvider } from './SearchProvider';
import { HttpClient } from '../../network/httpClient';
import { parseMojeekHtml } from './searchHtmlParsers';

export class MojeekHtmlProvider extends SearchProvider {
  constructor() {
    super('mojeek');
  }

  /**
   * Parse Mojeek HTML SERP
   */
  parseHtml(html) {
    return parseMojeekHtml(html);
  }

  async search(query, options = {}) {
    const { timeout = 8000 } = options;
    const url = `https://www.mojeek.com/search?q=${encodeURIComponent(query)}`;

    const res = await HttpClient.request({
      url,
      method: 'GET',
      headers: {
        'Accept': 'text/html,application/xhtml+xml',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Gecko/20100101 Firefox/120.0'
      },
      timeout
    });

    if (!res.ok || !res.data) {
      throw new Error(`Mojeek HTTP ${res.status || 'Failed'}`);
    }

    const html = typeof res.data === 'string' ? res.data : String(res.data);
    const parsed = this.parseHtml(html);

    if (parsed.length === 0) {
      throw new Error('Mojeek returned 0 results');
    }

    return parsed;
  }
}
