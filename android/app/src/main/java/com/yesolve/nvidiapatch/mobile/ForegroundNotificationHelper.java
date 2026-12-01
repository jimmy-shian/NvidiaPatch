package com.yesolve.nvidiapatch.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationCompat;

/**
 * Notification channel setup, status classification, ongoing foreground notification builder,
 * and high-priority task completion notification dispatcher.
 */
final class ForegroundNotificationHelper {

    private static final String TAG = "NvidiaPatch";
    static final String CHANNEL_ID = "llm_stream_channel";
    static final String RESULT_CHANNEL_ID = "task_result_channel";
    static final int NOTIFICATION_ID = 1001;

    private ForegroundNotificationHelper() {}

    static boolean isTerminalStatusText(String text) {
        if (text == null) return false;
        String t = text.trim();
        return t.startsWith("完成")
                || t.startsWith("✅")
                || t.startsWith("💬")
                || t.startsWith("⚠️")
                || t.contains("完成:")
                || t.contains("完成：")
                || t.contains("等待回覆")
                || t.contains("等待確認")
                || t.contains("等待補充");
    }

    static String normalizeProgressReason(String reason) {
        if (reason == null || reason.trim().isEmpty()) {
            return "⏳ 正在背景接收 AI 回應…";
        }
        String cleanReason = reason.trim();
        if (cleanReason.startsWith("stream_") || "background_task".equals(cleanReason)) {
            return "⏳ 正在背景接收 AI 回應…";
        }
        if (cleanReason.startsWith("⏳") || isTerminalStatusText(cleanReason)) {
            return cleanReason;
        }
        return "⏳ " + cleanReason;
    }

    static Notification buildOngoingNotification(Context context, String textSnapshot, boolean ongoingFlag) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm != null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID, "AI 背景服務", NotificationManager.IMPORTANCE_LOW);
                nm.createNotificationChannel(channel);
            }
        }
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(context, NOTIFICATION_ID, intent, piFlags);
        return new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(context.getString(R.string.app_name))
                .setContentText(textSnapshot)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(textSnapshot))
                .setOngoing(ongoingFlag)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setContentIntent(pendingIntent)
                .build();
    }

    static void notifyOngoing(Context context, String textSnapshot, boolean ongoingFlag) {
        if (context == null) return;
        try {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, buildOngoingNotification(context, textSnapshot, ongoingFlag));
            }
        } catch (Exception e) {
            Log.d(TAG, "updateOngoingNotification failed: " + e.getMessage());
        }
    }

    /**
     * Posts a high-priority task/chat completion notification.
     * Returns the normalized title if posted, or null if skipped/failed.
     */
    static String postTaskCompletionNotification(
            Context context,
            String title,
            String body,
            String conversationId,
            String taskId,
            boolean isError
    ) {
        if (context == null) return null;
        Context ctx = context.getApplicationContext();

        try {
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            if (nm == null) return null;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel channel = new NotificationChannel(
                        RESULT_CHANNEL_ID,
                        "排程與分析結果通知",
                        NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("排程任務與背景對話執行完成或失敗通知");
                channel.enableVibration(true);
                nm.createNotificationChannel(channel);
            }

            String cleanConvId = (conversationId != null && !conversationId.trim().isEmpty()
                    && !"null".equalsIgnoreCase(conversationId.trim())
                    && !"undefined".equalsIgnoreCase(conversationId.trim()))
                    ? conversationId.trim() : null;
            String cleanTaskId = (taskId != null && !taskId.trim().isEmpty()
                    && !"null".equalsIgnoreCase(taskId.trim())
                    && !"undefined".equalsIgnoreCase(taskId.trim()))
                    ? taskId.trim() : null;

            String cleanTitle = (title != null && !title.trim().isEmpty())
                    ? title.trim()
                    : (isError ? "⚠️ 排程執行失敗" : "✅ 排程任務已完成");
            String cleanBody = WidgetSummaryParser.cleanSummaryForDisplay(body != null ? body : "").replace('\n', ' ').trim();
            if (cleanBody.length() > 140) {
                cleanBody = cleanBody.substring(0, 140) + "…";
            }
            if (cleanBody.isEmpty()) {
                cleanBody = isError ? "點擊查看錯誤詳情" : "點擊查看完整分析結果";
            }

            Intent intent = new Intent(ctx, MainActivity.class);
            intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            intent.putExtra("navSource", "notification");
            if (cleanConvId != null) {
                intent.putExtra("conversationId", cleanConvId);
            }
            if (cleanTaskId != null) {
                intent.putExtra("taskId", cleanTaskId);
            }
            String uriStr = "nvidiapatch://notification/"
                    + Uri.encode(cleanTaskId != null ? cleanTaskId : "none")
                    + "/"
                    + Uri.encode(cleanConvId != null ? cleanConvId : "none")
                    + "?t=" + System.currentTimeMillis();
            intent.setData(Uri.parse(uriStr));

            int notifId = (int) ((System.currentTimeMillis() & 0x7FFFFFFFL) % 1000000L) + 2000;
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                piFlags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pendingIntent = PendingIntent.getActivity(ctx, notifId, intent, piFlags);

            Notification notification = new NotificationCompat.Builder(ctx, RESULT_CHANNEL_ID)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle(cleanTitle)
                    .setContentText(cleanBody)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(cleanBody))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setAutoCancel(true)
                    .setContentIntent(pendingIntent)
                    .build();

            nm.notify(notifId, notification);
            return cleanTitle;
        } catch (SecurityException se) {
            Log.w(TAG, "Notification permission denied: " + se.getMessage());
            return null;
        } catch (Exception e) {
            Log.w(TAG, "showTaskCompletionNotification failed: " + e.getMessage());
            return null;
        }
    }
}
