/**
 * Web Content Sanitizer & Budget Controller
 * Enforces per-page and total token/character budgets and strips injection patterns.
 */
import { sanitizeExtractedText } from '../search/searchHtmlParsers';

/**
 * Sanitize webpage text and enforce character budget
 * @param {string} text
 * @param {Object} options
 * @returns {string} Sanitized clean text
 */
export function sanitizeWebContent(text, options = {}) {
  const { maxChars = 5000 } = options;
  return sanitizeExtractedText(text, {
    maxChars,
    stripHtml: false,
    normalizeWhitespace: false,
    truncationSuffix: '\n\n[... 內容過長已自動截斷 (Content truncated) ...]'
  });
}
