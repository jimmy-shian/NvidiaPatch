package com.yesolve.nvidiapatch.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class TaskWidgetProvider extends AppWidgetProvider {

    private static final String PREFS_NAME = "CapacitorStorage";
    private static final String KEY_WIDGET_LATEST_TASK = "widget_latest_task";
    private static final String KEY_WIDGET_TASKS_LIST = "widget_tasks_list";
    private static final String KEY_WIDGET_SELECTED_TASK_ID = "widget_selected_task_id";

    public static final String ACTION_WIDGET_PREV_TASK = "com.yesolve.nvidiapatch.ACTION_WIDGET_PREV_TASK";
    public static final String ACTION_WIDGET_NEXT_TASK = "com.yesolve.nvidiapatch.ACTION_WIDGET_NEXT_TASK";

    static class WidgetTaskSnapshot {
        String title = "每日排程運勢";
        String summary = "點擊開啟 NvidiaPatch 設定排程分析。";
        String fullContent = "點擊開啟 NvidiaPatch 設定排程分析。";
        String timeStr = "未排程";
        String conversationId = null;
        String taskId = null;
        String lastRunStatus = null;
        int chosenIdx = 0;
        int totalTasks = 0;
        long updatedAt = 0L;
    }

    private static String optCleanString(JSONObject obj, String key) {
        if (obj == null || !obj.has(key) || obj.isNull(key)) return null;
        String val = obj.optString(key, "").trim();
        if (val.isEmpty() || "null".equalsIgnoreCase(val) || "undefined".equalsIgnoreCase(val)) {
            return null;
        }
        return val;
    }

    static WidgetTaskSnapshot resolveActiveTask(Context context) {
        WidgetTaskSnapshot snap = new WidgetTaskSnapshot();
        if (context == null) return snap;

        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String rawList = prefs.getString(KEY_WIDGET_TASKS_LIST, null);
            String selectedId = prefs.getString(KEY_WIDGET_SELECTED_TASK_ID, null);
            if (selectedId != null) {
                selectedId = selectedId.trim();
                if (selectedId.isEmpty() || "null".equalsIgnoreCase(selectedId) || "undefined".equalsIgnoreCase(selectedId)) {
                    selectedId = null;
                }
            }

            JSONObject chosenObj = null;
            if (rawList != null && !rawList.trim().isEmpty()) {
                JSONArray arr = new JSONArray(rawList);
                snap.totalTasks = arr.length();
                if (snap.totalTasks > 0) {
                    int chosenIdx = 0;
                    if (selectedId != null) {
                        for (int i = 0; i < snap.totalTasks; i++) {
                            JSONObject item = arr.optJSONObject(i);
                            String itemId = optCleanString(item, "scheduleId");
                            if (itemId == null) itemId = optCleanString(item, "taskId");
                            if (selectedId.equals(itemId)) {
                                chosenIdx = i;
                                break;
                            }
                        }
                    }
                    chosenObj = arr.optJSONObject(chosenIdx);
                    snap.chosenIdx = chosenIdx;
                }
            }

            if (chosenObj == null) {
                String rawJson = prefs.getString(KEY_WIDGET_LATEST_TASK, null);
                if (rawJson != null && !rawJson.trim().isEmpty()) {
                    chosenObj = new JSONObject(rawJson);
                    String fallbackId = optCleanString(chosenObj, "scheduleId");
                    if (fallbackId == null) fallbackId = optCleanString(chosenObj, "taskId");
                    if (fallbackId != null) {
                        snap.chosenIdx = 0;
                        snap.totalTasks = 1;
                    }
                }
            }

            if (chosenObj != null) {
                String t = optCleanString(chosenObj, "title");
                if (t != null) snap.title = t;
                String s = optCleanString(chosenObj, "summary");
                if (s != null) snap.summary = s;
                String fc = optCleanString(chosenObj, "fullContent");
                snap.fullContent = (fc != null && !fc.isEmpty()) ? fc : snap.summary;
                snap.conversationId = optCleanString(chosenObj, "conversationId");
                snap.taskId = optCleanString(chosenObj, "scheduleId");
                if (snap.taskId == null) snap.taskId = optCleanString(chosenObj, "taskId");
                snap.lastRunStatus = optCleanString(chosenObj, "lastRunStatus");
                snap.updatedAt = chosenObj.optLong("updatedAt", 0L);
                String scheduledTime = optCleanString(chosenObj, "time");

                if ("running".equals(snap.lastRunStatus)) {
                    snap.timeStr = "執行中…";
                } else if ("failed".equals(snap.lastRunStatus)) {
                    snap.timeStr = scheduledTime != null ? ("失敗 · " + scheduledTime) : "執行失敗";
                    if (!snap.summary.startsWith("⚠️") && !snap.summary.contains("失敗")) {
                        snap.summary = "⚠️ 失敗：" + snap.summary;
                    }
                    if (!snap.fullContent.startsWith("⚠️") && !snap.fullContent.contains("失敗") && !snap.fullContent.contains("錯誤")) {
                        snap.fullContent = "⚠️ 失敗：" + snap.fullContent;
                    }
                } else if (snap.updatedAt > 0L && snap.conversationId != null) {
                    SimpleDateFormat sdf = new SimpleDateFormat("HH:mm", Locale.getDefault());
                    snap.timeStr = sdf.format(new Date(snap.updatedAt));
                } else if (scheduledTime != null) {
                    snap.timeStr = "⏰ " + scheduledTime;
                }
            }
        } catch (Exception ignored) {}

        return snap;
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
        if (appWidgetIds != null && appWidgetIds.length > 0) {
            appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetIds, R.id.widget_content_list);
        }
    }

    public static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_task_layout);
        WidgetTaskSnapshot snap = resolveActiveTask(context);

        views.setTextViewText(R.id.widget_task_title, snap.title);
        views.setTextViewText(R.id.widget_task_time, snap.timeStr);
        views.setTextViewText(R.id.widget_empty_view, snap.summary);

        // Single compact top-right switch button (visible only when > 1 schedule)
        if (snap.totalTasks > 1) {
            views.setViewVisibility(R.id.widget_btn_switch, View.VISIBLE);
            String switchLabel = (snap.chosenIdx + 1) + "/" + snap.totalTasks + " ⇄";
            views.setTextViewText(R.id.widget_btn_switch, switchLabel);
        } else {
            views.setViewVisibility(R.id.widget_btn_switch, View.GONE);
        }

        String footerText;
        if ("running".equals(snap.lastRunStatus)) {
            footerText = "NvidiaPatch · 正在背景執行排程";
        } else if ("failed".equals(snap.lastRunStatus)) {
            footerText = "NvidiaPatch · 點擊查看失敗原因";
        } else if (snap.conversationId != null) {
            footerText = "NvidiaPatch · 可上下捲動，點擊開啟完整對話";
        } else if (snap.taskId != null) {
            footerText = "NvidiaPatch · 點擊查看排程";
        } else {
            footerText = "NvidiaPatch · 點擊新增排程";
        }
        views.setTextViewText(R.id.widget_footer, footerText);

        int immutableFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            immutableFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        // Top-right switch button cycles to next schedule
        Intent switchIntent = new Intent(context, TaskWidgetProvider.class);
        switchIntent.setAction(ACTION_WIDGET_NEXT_TASK);
        switchIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        PendingIntent switchPi = PendingIntent.getBroadcast(context, 3000 + appWidgetId, switchIntent, immutableFlags);
        views.setOnClickPendingIntent(R.id.widget_btn_switch, switchPi);

        // Scrollable ListView backed by TaskWidgetRemoteViewsService
        Intent serviceIntent = new Intent(context, TaskWidgetRemoteViewsService.class);
        serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        serviceIntent.setData(Uri.parse("nvidiapatch://widget_list/" + appWidgetId));
        views.setRemoteAdapter(R.id.widget_content_list, serviceIntent);
        views.setEmptyView(R.id.widget_content_list, R.id.widget_empty_view);

        // PendingIntent template for clicking items inside scrollable ListView (must be MUTABLE on Android 12+ for fillInIntent)
        Intent templateIntent = new Intent(context, MainActivity.class);
        templateIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        templateIntent.putExtra("navSource", "widget");
        if (snap.conversationId != null) {
            templateIntent.putExtra("conversationId", snap.conversationId);
        }
        if (snap.taskId != null) {
            templateIntent.putExtra("taskId", snap.taskId);
        }
        int templateFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            templateFlags |= PendingIntent.FLAG_MUTABLE;
        }
        PendingIntent templatePi = PendingIntent.getActivity(context, appWidgetId * 10 + 2, templateIntent, templateFlags);
        views.setPendingIntentTemplate(R.id.widget_content_list, templatePi);

        // Direct open-app PendingIntent for header area & footer
        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        openIntent.putExtra("navSource", "widget");
        if (snap.conversationId != null) {
            openIntent.putExtra("conversationId", snap.conversationId);
        }
        if (snap.taskId != null) {
            openIntent.putExtra("taskId", snap.taskId);
        }
        String uriStr = "nvidiapatch://widget/"
                + Uri.encode(snap.taskId != null ? snap.taskId : "none")
                + "/"
                + Uri.encode(snap.conversationId != null ? snap.conversationId : "none")
                + "?w=" + appWidgetId;
        openIntent.setData(Uri.parse(uriStr));

        PendingIntent openPi = PendingIntent.getActivity(context, appWidgetId * 10 + 1, openIntent, immutableFlags);
        views.setOnClickPendingIntent(R.id.widget_header_open_area, openPi);
        views.setOnClickPendingIntent(R.id.widget_footer, openPi);
        views.setOnClickPendingIntent(R.id.widget_empty_view, openPi);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    private static void cycleSelectedTask(Context context, int delta) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String rawList = prefs.getString(KEY_WIDGET_TASKS_LIST, null);
            if (rawList == null || rawList.trim().isEmpty()) return;

            JSONArray arr = new JSONArray(rawList);
            int len = arr.length();
            if (len <= 1) return;

            String selectedId = prefs.getString(KEY_WIDGET_SELECTED_TASK_ID, null);
            int currentIdx = 0;
            if (selectedId != null && !selectedId.trim().isEmpty()) {
                for (int i = 0; i < len; i++) {
                    JSONObject item = arr.optJSONObject(i);
                    String itemId = optCleanString(item, "scheduleId");
                    if (itemId == null) itemId = optCleanString(item, "taskId");
                    if (selectedId.equals(itemId)) {
                        currentIdx = i;
                        break;
                    }
                }
            }

            int nextIdx = (currentIdx + delta + len) % len;
            JSONObject nextObj = arr.optJSONObject(nextIdx);
            if (nextObj == null) return;

            String nextTaskId = optCleanString(nextObj, "scheduleId");
            if (nextTaskId == null) nextTaskId = optCleanString(nextObj, "taskId");
            SharedPreferences.Editor editor = prefs.edit();
            editor.putString(KEY_WIDGET_SELECTED_TASK_ID, nextTaskId != null ? nextTaskId : "");
            editor.putString(KEY_WIDGET_LATEST_TASK, nextObj.toString());
            editor.commit();
        } catch (Exception ignored) {}
    }

    public static void refreshAllWidgets(Context context) {
        if (context == null) return;
        AppWidgetManager appWidgetManager = AppWidgetManager.getInstance(context);
        ComponentName thisAppWidget = new ComponentName(context.getPackageName(), TaskWidgetProvider.class.getName());
        int[] appWidgetIds = appWidgetManager.getAppWidgetIds(thisAppWidget);
        if (appWidgetIds != null && appWidgetIds.length > 0) {
            for (int appWidgetId : appWidgetIds) {
                updateAppWidget(context, appWidgetManager, appWidgetId);
            }
            appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetIds, R.id.widget_content_list);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null) {
            String action = intent.getAction();
            if (ACTION_WIDGET_PREV_TASK.equals(action)) {
                cycleSelectedTask(context, -1);
                refreshAllWidgets(context);
                return;
            } else if (ACTION_WIDGET_NEXT_TASK.equals(action)) {
                cycleSelectedTask(context, 1);
                refreshAllWidgets(context);
                return;
            }
        }
        refreshAllWidgets(context);
    }
}
