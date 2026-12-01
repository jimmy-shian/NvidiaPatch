/**
 * Formatting, sanitization, and summary extraction helpers for scheduled task output & home widgets.
 */
import { formatScheduleRunTitle } from './scheduleTime';

export const WIDGET_SUMMARY_MAX_CJK_CHARS = 30;
export const WIDGET_SUMMARY_MAX_ASCII_CHARS = 60;
export const WIDGET_FULL_CONTENT_MAX_CHARS = 6000;

export const SCHEDULE_SUMMARY_DIRECTIVE = `=== 🔴 桌面小工具摘要規範 (WIDGET SUMMARY DIRECTIVE) ===
這是系統定時排程任務。請先產出完整詳實的 Markdown 回覆，接著務必在整則回覆的最末端，另附一組精簡桌面摘要標籤：
<widget-summary>10～30個中文字內的核心結論摘要</widget-summary>
規範：
1. 摘要必須真實反映本次任務的實際執行結果與重要結論、關鍵資訊或任務狀態，禁止截取空泛前言。
2. 禁止寒暄文字（例如「好的」、「以下為您分析」），直接給出結論重點，控制在 10～30 個中文字內。
3. 不可將 <widget-summary> 包裹在程式碼區塊內，必須置於完整回覆最末端。
4. 排程任務為自動執行報告，無需輸出 <options> 互動按鈕。`;

/**
 * Cleans markdown, reasoning <think> blocks, <options> blocks, <widget-summary>, and meihua tags for display
 */
export function cleanTaskSummary(rawText) {
  if (!rawText || typeof rawText !== 'string') return '';
  const stripFormatting = (str) => str
    .replace(/<widget-summary\b[^>]*>[\s\S]*?(?:<\/widget-summary>|$)/gi, '')
    .replace(/<options[\s\S]*?<\/options>/gi, '')
    .replace(/<options[\s\S]*/gi, '')
    .replace(/<option\b[^>]*?(?:\/>|>[\s\S]*?<\/option>)/gi, '')
    .replace(/<meihua-numbers[^>]*>.*?<\/meihua-numbers>/gi, '')
    .replace(/<meihua-numbers[^>]*\/>/gi, '')
    .replace(/^#+\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`{1,3}[^`]*`{1,3}/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim();

  const withoutThink = stripFormatting(
    rawText
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/<think>[\s\S]*/gi, '')
  );
  if (withoutThink) return withoutThink;

  return stripFormatting(rawText.replace(/<\/?think>/gi, ''));
}

/**
 * Formats full schedule reply text for scrollable home-screen widget display.
 * Preserves readable paragraph line breaks while stripping markdown/internal tags.
 */
export function formatWidgetScrollableContent(rawText, maxChars = WIDGET_FULL_CONTENT_MAX_CHARS) {
  if (!rawText || typeof rawText !== 'string') return '';
  const cleaned = cleanTaskSummary(rawText)
    .replace(/\r\n/g, '\n')
    .replace(/^[-*_]{3,}\s*$/gm, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trim()}…`;
}

export function clampWidgetSummary(rawSummary, maxCjk = WIDGET_SUMMARY_MAX_CJK_CHARS) {
  const normalized = String(rawSummary || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  const hasCjk = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(normalized);
  const limit = hasCjk ? maxCjk : WIDGET_SUMMARY_MAX_ASCII_CHARS;
  if (normalized.length <= limit) return normalized;

  const slice = normalized.slice(0, limit);
  const minCut = Math.floor(limit * 0.55);
  for (let i = slice.length - 1; i >= minCut; i--) {
    const ch = slice[i];
    if ('。！？!?'.includes(ch)) {
      return slice.slice(0, i + 1).trim();
    }
    if ('，,；;、 '.includes(ch)) {
      const head = slice.slice(0, i).replace(/[，,；;、:\s]+$/, '').trim();
      if (head.length >= 4) {
        return head.length + 1 <= limit ? `${head}…` : head;
      }
    }
  }
  return `${normalized.slice(0, Math.max(1, limit - 1)).trim()}…`;
}

/**
 * Fallback summary generator when the LLM did not emit <widget-summary>.
 * Skips boilerplate greetings and prioritizes conclusion/status/recommendation sentences.
 */
export function buildFallbackWidgetSummary(rawText, maxCjkChars = WIDGET_SUMMARY_MAX_CJK_CHARS) {
  const cleaned = cleanTaskSummary(rawText);
  if (!cleaned) return '';

  const rawLines = cleaned
    .split(/\r?\n/)
    .map(l => l.trim().replace(/^[-*•●▪▸]+\s*/, '').replace(/^\d+[.)、]\s*/, '').trim())
    .filter(l => l && !/^[-*_=#~]{2,}$/.test(l));

  const greetingOnlyRe = /^(?:好的|沒問題|收到|了解|當然|您好|哈囉|嗨|以下(?:是|為您)?(?:整理|分析|說明|報告|建議)?|為您(?:分析|整理|說明|提供)(?:如下)?)[！!。，,：:\s]*$/i;
  const leadingGreetingRe = /^(?:好的|沒問題|收到|了解|您好|哈囉|嗨)[，,！!。\s]+/;
  const introLeadRe = /^(?:以下(?:是|為您)?(?:整理|分析|說明|報告|摘要)?|為您(?:分析|整理|提供)如下)[：:，,\s]*/;

  const mergedLines = [];
  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i]
      .replace(leadingGreetingRe, '')
      .replace(introLeadRe, '')
      .trim();
    if (!line || greetingOnlyRe.test(line)) continue;
    // Skip pure intro headers like "詳細分析如下：" when other lines exist
    if (/(?:如下|分析如下)[：:]\s*$/.test(line) && rawLines.length > 1) continue;

    // Pair short heading label with following substantive sentence if compact
    if (
      line.length <= 8 &&
      !/[。！？!?：:]$/.test(line) &&
      i + 1 < rawLines.length
    ) {
      const nextLine = rawLines[i + 1]
        .replace(leadingGreetingRe, '')
        .replace(introLeadRe, '')
        .trim();
      if (nextLine && !greetingOnlyRe.test(nextLine)) {
        mergedLines.push(`${line}：${nextLine}`);
        i++;
        continue;
      }
    }
    mergedLines.push(line);
  }

  const candidateSource = mergedLines.length > 0 ? mergedLines.join('\n') : cleaned;
  const sentences = candidateSource
    .split(/(?<=[。！？!?])\s*|\n+/)
    .map(s => s.trim())
    .filter(Boolean);

  if (sentences.length === 0) {
    return clampWidgetSummary(cleaned, maxCjkChars);
  }

  const strongConclusionRe = /(結論|總結|總評|綜合|核心|summary|conclusion)/i;
  const domainConclusionRe = /(建議|重點|結果|狀態|提醒|注意|吉凶|大吉|中吉|小吉|平|凶|宜|忌|趨勢|風險|完成|成功|失敗)/i;
  const labelPrefixRe = /^(?:結論|總結|總評|綜合建議|綜合評斷|綜合評估|重點摘要|核心結論|執行結果)[：:\s]+/;

  let bestSentence = null;
  let bestScore = -1;

  sentences.forEach((s, idx) => {
    if (/(?:如下|說明如下)[：:]\s*$/.test(s) && sentences.length > 1) return;
    let score = 0;
    if (strongConclusionRe.test(s)) score += 100;
    if (domainConclusionRe.test(s)) score += 40;
    // Slight preference for later sentences when strong conclusion markers exist, or first substantive sentence
    if (idx === sentences.length - 1 && sentences.length > 1) score += 5;
    if (s.length >= 6 && s.length <= 45) score += 10;
    if (s.length < 4) score -= 20;
    if (score > bestScore) {
      bestScore = score;
      bestSentence = s;
    }
  });

  const chosen = (bestSentence || sentences[0]).replace(labelPrefixRe, '').trim() || sentences[0];
  return clampWidgetSummary(chosen, maxCjkChars);
}

/**
 * Separates full response text and concise home-screen widget summary from an LLM schedule reply.
 */
export function extractScheduleResultAndSummary(rawText, { isFailed = false, explicitSummary = null } = {}) {
  const source = typeof rawText === 'string' ? rawText : '';
  const unwrapped = source.replace(
    /```(?:xml|html)?\s*\r?\n?\s*(<widget-summary\b[\s\S]*?<\/widget-summary>)\s*\r?\n?\s*```/gi,
    '$1'
  );

  const closedMatch = unwrapped.match(/<widget-summary\b[^>]*>([\s\S]*?)<\/widget-summary>/i);
  const openMatch = !closedMatch ? unwrapped.match(/<widget-summary\b[^>]*>([\s\S]*)$/i) : null;
  const tagSummary = closedMatch?.[1] ?? openMatch?.[1] ?? '';

  const fullContent = unwrapped
    .replace(/<widget-summary\b[^>]*>[\s\S]*?(?:<\/widget-summary>|$)/gi, '')
    .trim();

  if (isFailed) {
    const errClean = cleanTaskSummary(fullContent || unwrapped)
      .replace(/^\[(?:排程執行)?錯誤\][:：]?\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const failSummary = clampWidgetSummary(errClean ? `⚠️ 失敗：${errClean}` : '⚠️ 排程執行失敗');
    return {
      fullContent: fullContent || '[排程執行錯誤]: 無法取得 AI 回應',
      summary: failSummary || '⚠️ 排程執行失敗',
      hasExplicitSummary: false
    };
  }

  const candidateExplicit = explicitSummary || tagSummary;
  const cleanedExplicit = cleanTaskSummary(candidateExplicit).replace(/\s+/g, ' ').trim();
  if (cleanedExplicit) {
    return {
      fullContent,
      summary: clampWidgetSummary(cleanedExplicit),
      hasExplicitSummary: true
    };
  }

  const fallbackSummary = buildFallbackWidgetSummary(fullContent || unwrapped) || '排程任務已完成';
  return {
    fullContent,
    summary: fallbackSummary,
    hasExplicitSummary: false
  };
}

/**
 * Builds optional prior-run context ONLY when the task explicitly opts into history context.
 */
export function buildScheduleHistoryContext(task) {
  if (!task || !task.includeHistoryContext) return '';
  const history = Array.isArray(task.runHistory) ? task.runHistory : [];
  const successfulRuns = history
    .filter(r => r && r.status !== 'failed' && (r.summary || r.fullContent))
    .slice(0, 3);

  if (successfulRuns.length > 0) {
    const lines = successfulRuns.map(r => {
      const dateStr = formatScheduleRunTitle('', r.executedAt).replace(/^\S+\s*\(/, '').replace(/\)$/, '');
      const excerpt = cleanTaskSummary(r.summary || r.fullContent).slice(0, 120);
      return `- [${dateStr}] ${excerpt}`;
    });
    return `=== 近期排程歷史參考 (OPT-IN PREVIOUS RUNS) ===\n${lines.join('\n')}`;
  }

  if (task.lastRunStatus !== 'failed' && task.lastRunSummary && task.lastRunSummary !== '排程任務已執行完成。') {
    return `=== 前次排程結果參考 ===\n${cleanTaskSummary(task.lastRunSummary).slice(0, 200)}`;
  }

  return '';
}
