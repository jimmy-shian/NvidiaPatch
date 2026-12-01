/**
 * Cloudflare Worker Search Proxy & HTML Extractor
 *
 * Endpoints:
 * - GET /health -> { status: "ok", version: "1.0.0" }
 * - GET /search?q=...&lang=zh-TW&max=8
 * - GET /fetch?url=...&maxChars=4500
 */
import { routeRequest } from './router.js';

export default {
  async fetch(request, env, ctx) {
    return routeRequest(request, env, ctx);
  }
};
