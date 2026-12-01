package com.yesolve.nvidiapatch.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Executes due scheduled tasks natively in the background (when WebView is closed or inactive),
 * manages JS-claim deduplication, performs Chat Completions HTTP calls, and updates AppWidget prefs.
 */
final class NativeScheduleExecutor {

    private static final String TAG = "NvidiaPatch";
    private static final String PREFS_NAME = "CapacitorStorage";
    private static final String KEY_PENDING_NATIVE_RESULTS = "pending_native_task_results";
    private static final String KEY_WIDGET_LATEST_TASK = "widget_latest_task";
    private static final String KEY_WIDGET_TASKS_LIST = "widget_tasks_list";
    private static final String KEY_WIDGET_SELECTED_TASK_ID = "widget_selected_task_id";

    private static final Set<String> nativeRunningTaskIds = ConcurrentHashMap.newKeySet();
    private static final Map<String, Long> jsClaimedTasks = new ConcurrentHashMap<>();

    private NativeScheduleExecutor() {}

    static void markTaskClaimedByJs(Context ctx, String taskId, long advancedNextRunAt) {
        if (taskId == null || taskId.trim().isEmpty()) return;
        String cleanId = taskId.trim();
        jsClaimedTasks.put(cleanId, System.currentTimeMillis() + 5L * 60L * 1000L);
        if (ctx == null) return;
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String rawSync = prefs.getString(ScheduleAlarmReceiver.KEY_NATIVE_TASKS_SYNC, null);
            if (rawSync != null && !rawSync.trim().isEmpty()) {
                JSONArray arr = new JSONArray(rawSync);
                boolean changed = false;
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject obj = arr.optJSONObject(i);
                    if (obj != null && cleanId.equals(obj.optString("id", "").trim())) {
                        if (advancedNextRunAt > 0L) {
                            obj.put("nextRunAt", advancedNextRunAt);
                        } else {
                            obj.put("nextRunAt", JSONObject.NULL);
                            obj.put("enabled", false);
                        }
                        changed = true;
                        break;
                    }
                }
                if (changed) {
                    prefs.edit().putString(ScheduleAlarmReceiver.KEY_NATIVE_TASKS_SYNC, arr.toString()).commit();
                    ScheduleAlarmReceiver.scheduleNextAlarm(ctx);
                }
            }
        } catch (Exception ignored) {}
    }

    static String getNativeTaskStateJson(Context ctx, String taskId) {
        if (taskId == null || taskId.trim().isEmpty()) return "{\"running\":false}";
        String cleanId = taskId.trim();
        boolean isRunning = nativeRunningTaskIds.contains(cleanId);
        long nextRunAt = 0L;
        long lastRunAt = 0L;
        if (ctx != null) {
            try {
                SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                String rawSync = prefs.getString(ScheduleAlarmReceiver.KEY_NATIVE_TASKS_SYNC, null);
                if (rawSync != null && !rawSync.trim().isEmpty()) {
                    JSONArray arr = new JSONArray(rawSync);
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject obj = arr.optJSONObject(i);
                        if (obj != null && cleanId.equals(obj.optString("id", "").trim())) {
                            nextRunAt = obj.optLong("nextRunAt", 0L);
                            lastRunAt = obj.optLong("lastRunAt", 0L);
                            break;
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        try {
            JSONObject out = new JSONObject();
            out.put("running", isRunning);
            out.put("nextRunAt", nextRunAt > 0L ? nextRunAt : JSONObject.NULL);
            out.put("lastRunAt", lastRunAt > 0L ? lastRunAt : JSONObject.NULL);
            return out.toString();
        } catch (Exception e) {
            return "{\"running\":" + isRunning + "}";
        }
    }

    static void handleAlarmExecution(Context ctx) {
        if (MainActivity.isWebViewActive()) {
            MainActivity.notifyAlarmTriggeredToWebView();
            try {
                Thread.sleep(2500L);
            } catch (InterruptedException ignored) {}
        }
        executeDueTasksNatively(ctx);
    }

    static long calculateNextRunTimeMs(String timeStr, String repeat, long fromMillis) {
        int hour = 8;
        int minute = 0;
        try {
            String[] parts = (timeStr != null && !timeStr.isEmpty() ? timeStr : "08:00").split(":");
            if (parts.length >= 1) hour = Integer.parseInt(parts[0].trim());
            if (parts.length >= 2) minute = Integer.parseInt(parts[1].trim());
        } catch (Exception ignored) {}

        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(fromMillis);
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, minute);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);

        if (cal.getTimeInMillis() <= fromMillis) {
            cal.add(Calendar.DAY_OF_MONTH, 1);
        }

        if (repeat != null && repeat.startsWith("weekly:")) {
            Set<Integer> allowedDays = new HashSet<>();
            String[] dayParts = repeat.replace("weekly:", "").split(",");
            for (String dp : dayParts) {
                try {
                    allowedDays.add(Integer.parseInt(dp.trim()));
                } catch (Exception ignored) {}
            }
            if (!allowedDays.isEmpty()) {
                for (int i = 0; i < 7; i++) {
                    int jsDay = cal.get(Calendar.DAY_OF_WEEK) - 1; // Sun=1->0, Mon=2->1 ... Sat=7->6
                    if (allowedDays.contains(jsDay)) {
                        return cal.getTimeInMillis();
                    }
                    cal.add(Calendar.DAY_OF_MONTH, 1);
                }
            }
        }
        return cal.getTimeInMillis();
    }

    static void executeDueTasksNatively(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String rawSync = prefs.getString(ScheduleAlarmReceiver.KEY_NATIVE_TASKS_SYNC, null);
        if (rawSync == null || rawSync.trim().isEmpty()) {
            return;
        }

        JSONArray tasksArr;
        try {
            tasksArr = new JSONArray(rawSync);
        } catch (Exception e) {
            Log.w(TAG, "executeDueTasksNatively invalid JSON: " + e.getMessage());
            return;
        }

        long now = System.currentTimeMillis();
        for (int i = 0; i < tasksArr.length(); i++) {
            JSONObject taskObj = tasksArr.optJSONObject(i);
            if (taskObj == null) continue;

            String taskId = taskObj.optString("id", "").trim();
            if (taskId.isEmpty()) continue;
            boolean enabled = taskObj.optBoolean("enabled", false);
            long nextRunAt = taskObj.optLong("nextRunAt", 0L);

            if (!enabled || nextRunAt <= 0L) continue;
            if (nextRunAt > now) continue;

            // Stale guard (> 4 hours overdue)
            if (now - nextRunAt > 4L * 3600L * 1000L) {
                long newNext = calculateNextRunTimeMs(taskObj.optString("time", "08:00"), taskObj.optString("repeat", "daily"), now);
                try {
                    taskObj.put("nextRunAt", newNext);
                    prefs.edit().putString(ScheduleAlarmReceiver.KEY_NATIVE_TASKS_SYNC, tasksArr.toString()).commit();
                } catch (Exception ignored) {}
                continue;
            }

            Long jsClaimExpiry = jsClaimedTasks.get(taskId);
            if (jsClaimExpiry != null && jsClaimExpiry > now) {
                continue;
            }

            if (!nativeRunningTaskIds.add(taskId)) {
                continue;
            }

            String scheduleId = taskObj.optString("scheduleId", taskId).trim();
            if (scheduleId.isEmpty()) scheduleId = taskId;
            String taskName = taskObj.optString("name", "排程任務");
            String prompt = taskObj.optString("prompt", "執行排程任務");
            String timeStr = taskObj.optString("time", "08:00");
            String repeat = taskObj.optString("repeat", "daily");
            String providerId = taskObj.optString("providerId", "nvidia");
            String modelId = taskObj.optString("modelId", "nvidia/nemotron-3.5-super-vl-120b-a12b");
            String baseUrl = taskObj.optString("baseUrl", "https://integrate.api.nvidia.com/v1");
            String apiKey = taskObj.optString("apiKey", "");
            String systemPrompt = taskObj.optString("systemPrompt", "你是一個專業且守時的 AI 助手。");
            if (!systemPrompt.contains("CURRENT REAL-TIME TEMPORAL CONTEXT")) {
                systemPrompt = WidgetSummaryParser.buildLiveTemporalContext() + "\n\n" + systemPrompt;
            }
            if (!systemPrompt.contains("<widget-summary>")) {
                systemPrompt += "\n\n請在完整回覆最後附上 <widget-summary>10～30個中文字內的核心結論摘要</widget-summary>。";
            }
            JSONArray skillIds = taskObj.optJSONArray("skillIds");

            long startedAt = System.currentTimeMillis();
            String runId = "run_" + scheduleId + "_" + startedAt;
            long advancedNextRun = "once".equals(repeat) ? 0L : calculateNextRunTimeMs(timeStr, repeat, startedAt);

            StreamForegroundService.backgroundWorkStarted(ctx, "正在背景執行排程：" + taskName);
            String finalStatusText = null;

            try {
                // Atomic advance in native sync prefs before running network call
                taskObj.put("lastRunAt", startedAt);
                if ("once".equals(repeat)) {
                    taskObj.put("enabled", false);
                    taskObj.put("nextRunAt", JSONObject.NULL);
                } else {
                    taskObj.put("nextRunAt", advancedNextRun);
                }
                prefs.edit().putString(ScheduleAlarmReceiver.KEY_NATIVE_TASKS_SYNC, tasksArr.toString()).commit();
                ScheduleAlarmReceiver.scheduleNextAlarm(ctx);

                // Show running status on widget
                updateWidgetTaskStatus(ctx, scheduleId, runId, taskName, "⏳ 正在背景執行排程分析中…", "⏳ 正在背景執行排程分析中…", null, "running", timeStr, startedAt, startedAt);

                String convId = "conv_task_" + scheduleId + "_" + startedAt;
                String finalContent;
                boolean isFailed = false;

                if (apiKey.trim().isEmpty() && !"ollama".equalsIgnoreCase(providerId)) {
                    isFailed = true;
                    finalContent = "[排程執行錯誤]: 尚未設定 API Key，請開啟 App 至設定填寫後再試。";
                } else {
                    String[] resultPair = callChatCompletions(baseUrl, apiKey, modelId, systemPrompt, prompt);
                    finalContent = resultPair[0];
                    isFailed = "true".equals(resultPair[1]);
                }

                long completedAt = System.currentTimeMillis();
                if (!isFailed && finalContent != null) {
                    String withoutThinkCheck = finalContent
                            .replaceAll("(?si)<think>[\\s\\S]*?</think>", "")
                            .replaceAll("(?si)<think>[\\s\\S]*", "")
                            .trim();
                    if (withoutThinkCheck.isEmpty() && finalContent.matches("(?si).*<think>.*")) {
                        finalContent = finalContent.replaceAll("(?i)</?think>", "").trim();
                    }
                }
                String cleanedSummary = WidgetSummaryParser.extractWidgetSummary(finalContent, isFailed);
                String storedContent = isFailed ? finalContent : WidgetSummaryParser.stripWidgetSummaryTag(finalContent);
                if (storedContent.isEmpty()) {
                    storedContent = cleanedSummary;
                }

                // Append to pending_native_task_results so JS LocalDB imports it automatically
                JSONArray pendingArr;
                try {
                    String existingPending = prefs.getString(KEY_PENDING_NATIVE_RESULTS, "[]");
                    pendingArr = new JSONArray(existingPending != null && !existingPending.isEmpty() ? existingPending : "[]");
                } catch (Exception e) {
                    pendingArr = new JSONArray();
                }

                JSONObject record = new JSONObject();
                record.put("scheduleId", scheduleId);
                record.put("taskId", scheduleId);
                record.put("runId", runId);
                record.put("taskName", taskName);
                record.put("prompt", prompt);
                record.put("conversationId", convId);
                record.put("userMsgId", "msg_task_u_" + startedAt);
                record.put("assistantMsgId", "msg_task_a_" + completedAt);
                record.put("content", storedContent);
                record.put("summary", cleanedSummary);
                record.put("executedAt", startedAt);
                record.put("startedAt", startedAt);
                record.put("completedAt", completedAt);
                record.put("isFailed", isFailed);
                record.put("nextRunAt", advancedNextRun > 0 ? advancedNextRun : JSONObject.NULL);
                record.put("repeat", repeat);
                record.put("skillIds", skillIds != null ? skillIds : new JSONArray().put("daily-fortune"));
                record.put("providerId", providerId);
                record.put("modelId", modelId);
                pendingArr.put(record);

                // Update native sync conversationId too
                taskObj.put("conversationId", convId);
                prefs.edit()
                        .putString(KEY_PENDING_NATIVE_RESULTS, pendingArr.toString())
                        .putString(ScheduleAlarmReceiver.KEY_NATIVE_TASKS_SYNC, tasksArr.toString())
                        .commit();

                String scrollableFullContent = WidgetSummaryParser.formatWidgetScrollableContent(storedContent);
                if (scrollableFullContent.isEmpty()) {
                    scrollableFullContent = cleanedSummary;
                }

                updateWidgetTaskStatus(
                        ctx,
                        scheduleId,
                        runId,
                        taskName,
                        cleanedSummary,
                        scrollableFullContent,
                        convId,
                        isFailed ? "failed" : "success",
                        timeStr,
                        startedAt,
                        completedAt
                );

                String notifTitle = (isFailed ? "⚠️ 失敗: " : "✅ 完成: ") + taskName;
                finalStatusText = isFailed
                        ? ("⚠️ 失敗: " + taskName)
                        : ("✅ 完成: " + taskName + (cleanedSummary != null && !cleanedSummary.isEmpty() ? (" · " + cleanedSummary) : ""));
                StreamForegroundService.showTaskCompletionNotification(ctx, notifTitle, cleanedSummary, convId, scheduleId, isFailed);
                MainActivity.notifyNativeTaskCompletedToWebView();
            } catch (Exception e) {
                finalStatusText = "⚠️ 失敗: " + taskName;
                Log.w(TAG, "Native scheduled task execution failed: " + e.getMessage());
            } finally {
                nativeRunningTaskIds.remove(taskId);
                StreamForegroundService.backgroundWorkFinished(ctx, finalStatusText);
            }
        }
    }

    private static String[] callChatCompletions(String baseUrl, String apiKey, String modelId, String systemPrompt, String prompt) {
        final int[] tokenTiers = new int[]{32768, 16384, 8192, 4096};
        String cleanBase = (baseUrl != null && !baseUrl.trim().isEmpty())
                ? baseUrl.trim().replaceAll("/+$", "")
                : "https://integrate.api.nvidia.com/v1";

        for (int i = 0; i < tokenTiers.length; i++) {
            int maxTokens = tokenTiers[i];
            HttpURLConnection conn = null;
            try {
                URL url = new URL(cleanBase + "/chat/completions");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setDoInput(true);
                conn.setDoOutput(true);
                conn.setConnectTimeout(30000);
                conn.setReadTimeout(180000);
                conn.setUseCaches(false);
                conn.setRequestProperty("Connection", "close");
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("Accept", "application/json, text/event-stream");
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Android; Mobile) NvidiaPatchChat/1.0");
                if (apiKey != null && !apiKey.trim().isEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer " + apiKey.trim());
                }

                JSONObject body = new JSONObject();
                body.put("model", modelId != null && !modelId.trim().isEmpty() ? modelId : "nvidia/nemotron-3.5-super-vl-120b-a12b");
                JSONArray msgs = new JSONArray();
                JSONObject sysMsg = new JSONObject();
                sysMsg.put("role", "system");
                sysMsg.put("content", systemPrompt);
                msgs.put(sysMsg);
                JSONObject usrMsg = new JSONObject();
                usrMsg.put("role", "user");
                usrMsg.put("content", prompt);
                msgs.put(usrMsg);
                body.put("messages", msgs);
                body.put("temperature", 0.7);
                body.put("max_tokens", maxTokens);
                body.put("stream", false);

                byte[] outBytes = body.toString().getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(outBytes.length);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(outBytes);
                    os.flush();
                }

                int code = conn.getResponseCode();
                InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
                StringBuilder sb = new StringBuilder();
                if (is != null) {
                    try (BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = reader.readLine()) != null) {
                            sb.append(line).append('\n');
                        }
                    }
                }
                String rawResp = sb.toString().trim();

                if (code < 200 || code >= 300) {
                    if ((code == 400 || code == 422) && i < tokenTiers.length - 1) {
                        String lowerErr = rawResp.toLowerCase(Locale.ROOT);
                        boolean isNonTokenError = lowerErr.contains("api key")
                                || lowerErr.contains("unauthorized")
                                || lowerErr.contains("model not found");
                        if (!isNonTokenError) {
                            Log.d(TAG, "Scheduled task HTTP " + code + " with max_tokens=" + maxTokens + ", stepping down to " + tokenTiers[i + 1]);
                            continue;
                        }
                    }
                    return new String[]{"[排程執行錯誤]: HTTP " + code + " " + rawResp, "true"};
                }

                if (rawResp.startsWith("data:")) {
                    // Handle SSE fallback if server ignored stream:false
                    StringBuilder sseText = new StringBuilder();
                    StringBuilder sseReasoning = new StringBuilder();
                    String[] lines = rawResp.split("\\n");
                    for (String l : lines) {
                        String t = l.trim();
                        if (!t.startsWith("data:")) continue;
                        String payload = t.substring(5).trim();
                        if ("[DONE]".equals(payload)) break;
                        try {
                            JSONObject chunk = new JSONObject(payload);
                            JSONArray choices = chunk.optJSONArray("choices");
                            if (choices != null && choices.length() > 0) {
                                JSONObject delta = choices.getJSONObject(0).optJSONObject("delta");
                                if (delta != null) {
                                    if (delta.has("content") && !delta.isNull("content")) {
                                        sseText.append(delta.optString("content", ""));
                                    }
                                    if (delta.has("reasoning_content") && !delta.isNull("reasoning_content")) {
                                        sseReasoning.append(delta.optString("reasoning_content", ""));
                                    }
                                }
                            }
                        } catch (Exception ignored) {}
                    }
                    String out = sseText.toString().trim();
                    if (!out.isEmpty()) {
                        return new String[]{out, "false"};
                    }
                    String outReasoning = sseReasoning.toString().trim();
                    if (!outReasoning.isEmpty()) {
                        return new String[]{outReasoning, "false"};
                    }
                    return new String[]{"[排程執行結果為空]", "true"};
                }

                JSONObject respJson = new JSONObject(rawResp);
                JSONArray choices = respJson.optJSONArray("choices");
                if (choices != null && choices.length() > 0) {
                    JSONObject first = choices.getJSONObject(0);
                    JSONObject msg = first.optJSONObject("message");
                    if (msg != null) {
                        String content = !msg.isNull("content") ? msg.optString("content", "").trim() : "";
                        if (!content.isEmpty()) {
                            return new String[]{content, "false"};
                        }
                        String reasoning = !msg.isNull("reasoning_content") ? msg.optString("reasoning_content", "").trim() : "";
                        if (!reasoning.isEmpty()) {
                            return new String[]{reasoning, "false"};
                        }
                        String reasoningAlt = !msg.isNull("reasoning") ? msg.optString("reasoning", "").trim() : "";
                        if (!reasoningAlt.isEmpty()) {
                            return new String[]{reasoningAlt, "false"};
                        }
                    }
                }
                return new String[]{"[排程執行結果為空]", "true"};
            } catch (Exception e) {
                return new String[]{"[排程執行錯誤]: " + (e.getMessage() != null ? e.getMessage() : "網路連線異常"), "true"};
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }
        }
        return new String[]{"[排程執行結果為空]", "true"};
    }

    private static void updateWidgetTaskStatus(
            Context ctx,
            String scheduleId,
            String runId,
            String title,
            String summary,
            String fullContent,
            String conversationId,
            String status,
            String timeStr,
            long executedAt,
            long updatedAt
    ) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String rawList = prefs.getString(KEY_WIDGET_TASKS_LIST, "[]");
            JSONArray arr = new JSONArray(rawList != null && !rawList.isEmpty() ? rawList : "[]");
            String resolvedFullContent = (fullContent != null && !fullContent.trim().isEmpty())
                    ? fullContent
                    : summary;

            JSONObject updatedEntry = null;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item != null) {
                    String itemId = item.optString("scheduleId", "").trim();
                    if (itemId.isEmpty()) itemId = item.optString("taskId", "").trim();
                    if (scheduleId.equals(itemId)) {
                        long existingExecutedAt = item.optLong("executedAt", 0L);
                        if (existingExecutedAt > executedAt && !"running".equals(status)) {
                            // Do not allow older async completion to overwrite newer execution
                            return;
                        }
                        item.put("scheduleId", scheduleId);
                        item.put("taskId", scheduleId);
                        if (runId != null) item.put("runId", runId);
                        item.put("title", title);
                        item.put("summary", summary);
                        item.put("fullContent", resolvedFullContent);
                        item.put("lastRunStatus", status);
                        item.put("executedAt", executedAt);
                        item.put("updatedAt", updatedAt);
                        if (timeStr != null) item.put("time", timeStr);
                        if (conversationId != null) item.put("conversationId", conversationId);
                        updatedEntry = item;
                        break;
                    }
                }
            }

            if (updatedEntry == null) {
                updatedEntry = new JSONObject();
                updatedEntry.put("scheduleId", scheduleId);
                updatedEntry.put("taskId", scheduleId);
                if (runId != null) updatedEntry.put("runId", runId);
                updatedEntry.put("title", title);
                updatedEntry.put("summary", summary);
                updatedEntry.put("fullContent", resolvedFullContent);
                updatedEntry.put("lastRunStatus", status);
                updatedEntry.put("executedAt", executedAt);
                updatedEntry.put("updatedAt", updatedAt);
                if (timeStr != null) updatedEntry.put("time", timeStr);
                if (conversationId != null) updatedEntry.put("conversationId", conversationId);
                arr.put(updatedEntry);
            }

            SharedPreferences.Editor editor = prefs.edit();
            editor.putString(KEY_WIDGET_TASKS_LIST, arr.toString());

            String selectedId = prefs.getString(KEY_WIDGET_SELECTED_TASK_ID, "");
            if (selectedId == null || selectedId.trim().isEmpty() || selectedId.equals(scheduleId)) {
                editor.putString(KEY_WIDGET_SELECTED_TASK_ID, scheduleId);
                editor.putString(KEY_WIDGET_LATEST_TASK, updatedEntry.toString());
            }
            editor.commit();
            TaskWidgetProvider.refreshAllWidgets(ctx);
        } catch (Exception e) {
            Log.w(TAG, "updateWidgetTaskStatus failed: " + e.getMessage());
        }
    }
}
