package com.yesolve.nvidiapatch.mobile;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure text sanitization, summary extraction, and temporal context formatting utilities
 * for native scheduled task results and Android home-screen AppWidgets.
 */
final class WidgetSummaryParser {

    private static final Pattern CLOSED_SUMMARY_PATTERN =
            Pattern.compile("(?si)<widget-summary\\b[^>]*>([\\s\\S]*?)</widget-summary>");
    private static final Pattern OPEN_SUMMARY_PATTERN =
            Pattern.compile("(?si)<widget-summary\\b[^>]*>([\\s\\S]*)$");

    private WidgetSummaryParser() {}

    static String stripSummaryFormatting(String str) {
        if (str == null) return "";
        return str
                .replaceAll("(?si)<widget-summary\\b[^>]*>[\\s\\S]*?(?:</widget-summary>|$)", "")
                .replaceAll("(?si)<options[\\s\\S]*?</options>", "")
                .replaceAll("(?si)<options[\\s\\S]*", "")
                .replaceAll("(?si)<option\\b[^>]*?(?:/>|>[\\s\\S]*?</option>)", "")
                .replaceAll("(?i)<meihua-numbers[^>]*>.*?</meihua-numbers>", "")
                .replaceAll("(?i)<meihua-numbers[^>]*/>", "")
                .replaceAll("(?m)^#+\\s+", "")
                .replace("**", "")
                .replaceAll("(?s)```[\\s\\S]*?```", "")
                .replaceAll("`{1,3}[^`]*`{1,3}", "")
                .replaceAll("\\n{2,}", "\n")
                .trim();
    }

    static String stripWidgetSummaryTag(String raw) {
        if (raw == null) return "";
        String unwrapped = raw.replaceAll("(?si)```(?:xml|html)?\\s*\\r?\\n?\\s*(<widget-summary\\b[\\s\\S]*?</widget-summary>)\\s*\\r?\\n?\\s*```", "$1");
        return unwrapped
                .replaceAll("(?si)<widget-summary\\b[^>]*>[\\s\\S]*?(?:</widget-summary>|$)", "")
                .trim();
    }

    static boolean containsCjk(String text) {
        if (text == null) return false;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if ((c >= '\u4E00' && c <= '\u9FFF') || (c >= '\u3040' && c <= '\u30FF') || (c >= '\uAC00' && c <= '\uD7AF')) {
                return true;
            }
        }
        return false;
    }

    static String clampWidgetSummary(String raw, int maxCjk) {
        if (raw == null) return "";
        String normalized = raw.replaceAll("\\s+", " ").trim();
        if (normalized.isEmpty()) return "";
        int limit = containsCjk(normalized) ? maxCjk : 60;
        if (normalized.length() <= limit) return normalized;
        String slice = normalized.substring(0, limit);
        int minCut = (int) (limit * 0.55);
        for (int i = slice.length() - 1; i >= minCut; i--) {
            char ch = slice.charAt(i);
            if ("。！？!?".indexOf(ch) >= 0) {
                return slice.substring(0, i + 1).trim();
            }
            if ("，,；;、 ".indexOf(ch) >= 0) {
                String head = slice.substring(0, i).replaceAll("[，,；;、:\\s]+$", "").trim();
                if (head.length() >= 4) {
                    return head.length() + 1 <= limit ? (head + "…") : head;
                }
            }
        }
        return normalized.substring(0, Math.max(1, limit - 1)).trim() + "…";
    }

    static String cleanSummaryForDisplay(String raw) {
        if (raw == null) return "";
        String withoutThink = stripSummaryFormatting(
                raw.replaceAll("(?si)<think>[\\s\\S]*?</think>", "")
                   .replaceAll("(?si)<think>[\\s\\S]*", "")
        );
        if (!withoutThink.isEmpty()) {
            return withoutThink;
        }
        return stripSummaryFormatting(raw.replaceAll("(?i)</?think>", ""));
    }

    static String extractWidgetSummary(String raw, boolean isFailed) {
        String source = raw != null ? raw : "";
        String unwrapped = source.replaceAll("(?si)```(?:xml|html)?\\s*\\r?\\n?\\s*(<widget-summary\\b[\\s\\S]*?</widget-summary>)\\s*\\r?\\n?\\s*```", "$1");

        if (isFailed) {
            String errClean = cleanSummaryForDisplay(stripWidgetSummaryTag(unwrapped))
                    .replaceFirst("(?i)^\\[(?:排程執行)?錯誤\\][:：]?\\s*", "")
                    .replaceAll("\\s+", " ")
                    .trim();
            return clampWidgetSummary(errClean.isEmpty() ? "⚠️ 排程執行失敗" : ("⚠️ 失敗：" + errClean), 30);
        }

        Matcher closedMatcher = CLOSED_SUMMARY_PATTERN.matcher(unwrapped);
        String explicit = null;
        if (closedMatcher.find()) {
            explicit = closedMatcher.group(1);
        } else {
            Matcher openMatcher = OPEN_SUMMARY_PATTERN.matcher(unwrapped);
            if (openMatcher.find()) {
                explicit = openMatcher.group(1);
            }
        }

        if (explicit != null) {
            String cleanedExplicit = cleanSummaryForDisplay(explicit).replaceAll("\\s+", " ").trim();
            if (!cleanedExplicit.isEmpty()) {
                return clampWidgetSummary(cleanedExplicit, 30);
            }
        }

        String cleanedBody = cleanSummaryForDisplay(stripWidgetSummaryTag(unwrapped));
        if (cleanedBody.isEmpty()) return "排程任務已完成";

        String[] lines = cleanedBody.split("\\r?\\n");
        String bestSentence = null;
        int bestScore = -1;
        for (String rawLine : lines) {
            String line = rawLine.trim()
                    .replaceFirst("^[-*•●▪▸]+\\s*", "")
                    .replaceFirst("^\\d+[.)、]\\s*", "")
                    .replaceFirst("^(?:好的|沒問題|收到|了解|您好|哈囉|嗨)[，,！!。\\s]+", "")
                    .replaceFirst("^(?:以下(?:是|為您)?(?:整理|分析|說明|報告|摘要)?|為您(?:分析|整理|提供)如下)[：:，,\\s]*", "")
                    .trim();
            if (line.isEmpty() || line.matches("^[-*_=#~]{2,}$")) continue;
            if (line.matches("^(?:好的|沒問題|收到|了解|當然|您好|哈囉|嗨|以下(?:是|為您)?(?:整理|分析|說明|報告|建議)?)[！!。，,：:\\s]*$")) continue;

            String[] sentences = line.split("(?<=[。！？!?])\\s*");
            for (String sRaw : sentences) {
                String s = sRaw.trim();
                if (s.isEmpty()) continue;
                if (s.matches(".*(?:如下|分析如下)[：:]\\s*$") && lines.length > 1) continue;
                int score = 0;
                if (s.matches(".*(結論|總結|總評|綜合|核心|summary|conclusion).*")) score += 100;
                if (s.matches(".*(建議|重點|結果|狀態|提醒|注意|吉凶|大吉|中吉|小吉|平|凶|宜|忌|趨勢|風險|完成|成功|失敗).*")) score += 40;
                if (s.length() >= 6 && s.length() <= 45) score += 10;
                if (s.length() < 4) score -= 20;
                if (score > bestScore) {
                    bestScore = score;
                    bestSentence = s;
                }
            }
        }
        String chosen = (bestSentence != null ? bestSentence : cleanedBody)
                .replaceFirst("^(?:結論|總結|總評|綜合建議|綜合評斷|綜合評估|重點摘要|核心結論|執行結果)[：:\\s]+", "")
                .trim();
        return clampWidgetSummary(chosen.isEmpty() ? cleanedBody : chosen, 30);
    }

    static String formatWidgetScrollableContent(String raw) {
        String cleaned = cleanSummaryForDisplay(raw)
                .replace("\r\n", "\n")
                .replaceAll("(?m)^[-*_]{3,}\\s*$", "")
                .replaceAll("\\[([^\\]]+)\\]\\((https?://[^)]+)\\)", "$1")
                .replaceAll("(?m)^\\s*>\\s?", "")
                .replaceAll("[ \\t]+\\n", "\n")
                .replaceAll("\\n{3,}", "\n\n")
                .trim();
        if (cleaned.length() > 6000) {
            return cleaned.substring(0, 5999).trim() + "…";
        }
        return cleaned;
    }

    static String buildLiveTemporalContext() {
        TimeZone tz = TimeZone.getTimeZone("Asia/Taipei");
        Date now = new Date();
        SimpleDateFormat dateFmt = new SimpleDateFormat("yyyy年MM月dd日 (EEEE)", Locale.TAIWAN);
        SimpleDateFormat timeFmt = new SimpleDateFormat("HH:mm", Locale.TAIWAN);
        SimpleDateFormat yearFmt = new SimpleDateFormat("yyyy", Locale.TAIWAN);
        dateFmt.setTimeZone(tz);
        timeFmt.setTimeZone(tz);
        yearFmt.setTimeZone(tz);

        return "=== 當前即時時空背景 (CURRENT REAL-TIME TEMPORAL CONTEXT) ===\n"
                + "- 當前台北標準時間 (UTC+8): " + dateFmt.format(now) + " " + timeFmt.format(now) + "\n"
                + "- 當前公曆年份: " + yearFmt.format(now) + " 年\n"
                + "- 預設地理區域: 台灣 (Taiwan)\n"
                + "- 當使用者詢問「今天」、「現在」、「當前」、「最新」或每日運勢、吉凶分析時，請一律以此日期時間為準，勿要求使用者重新提供西元年月日。";
    }
}
