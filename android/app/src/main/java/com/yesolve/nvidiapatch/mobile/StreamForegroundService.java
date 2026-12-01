package com.yesolve.nvidiapatch.mobile;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class StreamForegroundService extends Service {
    private static final String TAG = "NvidiaPatch";
    private static final long STOP_DELAY_MS = 5000L; // Stop service 5s after completion
    private static final long WAKE_LOCK_TIMEOUT_MS = 10L * 60 * 1000; // Strict 10-minute safety cap

    public static final String ACTION_RUN_SCHEDULED_ALARM = "com.yesolve.nvidiapatch.ACTION_RUN_SCHEDULED_ALARM";

    private static final Object lock = new Object();
    private static int activeStreams = 0;
    private static int backgroundTasks = 0;
    private static boolean running = false;
    private static Handler handler;
    private static Context appContext;
    private static PowerManager.WakeLock wakeLock;
    private static String currentNotificationText = "⏳ 正在背景維持 AI 服務…";
    private static String lastBackgroundReason = null;
    private static boolean isCompletedState = false;
    private static final ExecutorService alarmExecutor = Executors.newSingleThreadExecutor();

    public static void markTaskClaimedByJs(Context ctx, String taskId, long advancedNextRunAt) {
        NativeScheduleExecutor.markTaskClaimedByJs(ctx, taskId, advancedNextRunAt);
    }

    public static String getNativeTaskStateJson(Context ctx, String taskId) {
        return NativeScheduleExecutor.getNativeTaskStateJson(ctx, taskId);
    }

    private static final Runnable stopRunnable = new Runnable() {
        @Override
        public void run() {
            Context ctx;
            synchronized (lock) {
                if (activeStreams > 0 || backgroundTasks > 0 || !running) return;
                running = false;
                ctx = appContext;
            }
            if (ctx != null) {
                try {
                    ctx.stopService(new Intent(ctx, StreamForegroundService.class));
                } catch (Exception e) {
                    Log.d(TAG, "FGS stop failed: " + e.getMessage());
                }
            }
        }
    };

    private static void ensureServiceStarted(Context context) {
        if (context == null) return;
        boolean needStart;
        synchronized (lock) {
            if (handler != null) handler.removeCallbacks(stopRunnable);
            needStart = !running;
            appContext = context.getApplicationContext();
        }
        if (needStart) {
            Intent intent = new Intent(context.getApplicationContext(), StreamForegroundService.class);
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.getApplicationContext().startForegroundService(intent);
                } else {
                    context.getApplicationContext().startService(intent);
                }
            } catch (Exception e) {
                Log.d(TAG, "FGS start failed: " + e.getMessage());
            }
        } else {
            updateOngoingNotification(context.getApplicationContext());
        }
    }

    private static void updateOngoingNotification(Context context) {
        if (context == null) return;
        String textSnapshot;
        boolean ongoingFlag;
        synchronized (lock) {
            if (!running) return;
            textSnapshot = currentNotificationText;
            ongoingFlag = !isCompletedState;
        }
        ForegroundNotificationHelper.notifyOngoing(context, textSnapshot, ongoingFlag);
    }

    public static void updateNotificationStatus(Context context, String statusText) {
        if (context == null || statusText == null || statusText.trim().isEmpty()) return;
        String cleanText = statusText.trim();
        synchronized (lock) {
            currentNotificationText = cleanText;
            isCompletedState = ForegroundNotificationHelper.isTerminalStatusText(cleanText);
            if (!isCompletedState) {
                lastBackgroundReason = cleanText;
            }
        }
        updateOngoingNotification(context.getApplicationContext());
    }

    public static void streamStarted(Context context) {
        synchronized (lock) {
            activeStreams++;
            isCompletedState = false;
            currentNotificationText = "⏳ 正在背景接收 AI 回應…";
        }
        ensureServiceStarted(context);
    }

    public static void streamFinished(Context context) {
        boolean shouldScheduleStop = false;
        synchronized (lock) {
            if (activeStreams > 0) activeStreams--;
            if (activeStreams == 0 && backgroundTasks == 0) {
                releaseWakeLock();
                shouldScheduleStop = true;
                if (!ForegroundNotificationHelper.isTerminalStatusText(currentNotificationText)) {
                    currentNotificationText = "✅ 完成: AI 回應已就緒";
                    isCompletedState = true;
                }
            } else if (backgroundTasks > 0 && !ForegroundNotificationHelper.isTerminalStatusText(currentNotificationText)) {
                currentNotificationText = (lastBackgroundReason != null && !lastBackgroundReason.isEmpty())
                        ? lastBackgroundReason
                        : "⏳ 正在背景處理中…";
            }
        }
        if (context != null) {
            updateOngoingNotification(context.getApplicationContext());
        }
        if (shouldScheduleStop) {
            synchronized (lock) {
                if (running && handler != null) {
                    handler.postDelayed(stopRunnable, STOP_DELAY_MS);
                }
            }
        }
    }

    public static void backgroundWorkStarted(Context context, String reason) {
        synchronized (lock) {
            backgroundTasks++;
            String formatted = ForegroundNotificationHelper.normalizeProgressReason(reason);
            isCompletedState = ForegroundNotificationHelper.isTerminalStatusText(formatted);
            if (!isCompletedState) {
                lastBackgroundReason = formatted;
            }
            currentNotificationText = formatted;
        }
        ensureServiceStarted(context);
    }

    public static void backgroundWorkFinished(Context context) {
        backgroundWorkFinished(context, null);
    }

    public static void backgroundWorkFinished(Context context, String completionText) {
        boolean shouldScheduleStop = false;
        synchronized (lock) {
            if (backgroundTasks > 0) backgroundTasks--;
            if (completionText != null && !completionText.trim().isEmpty()) {
                String cleanText = completionText.trim();
                currentNotificationText = cleanText;
                isCompletedState = ForegroundNotificationHelper.isTerminalStatusText(cleanText);
            }
            if (activeStreams == 0 && backgroundTasks == 0) {
                releaseWakeLock();
                lastBackgroundReason = null;
                shouldScheduleStop = true;
                if (!ForegroundNotificationHelper.isTerminalStatusText(currentNotificationText)) {
                    currentNotificationText = "✅ 完成: 任務已完成";
                    isCompletedState = true;
                }
            } else if (activeStreams > 0 && !ForegroundNotificationHelper.isTerminalStatusText(currentNotificationText)) {
                currentNotificationText = "⏳ 正在背景接收 AI 回應…";
                isCompletedState = false;
            }
        }
        if (context != null) {
            updateOngoingNotification(context.getApplicationContext());
        }
        if (shouldScheduleStop) {
            synchronized (lock) {
                if (running && handler != null) {
                    handler.postDelayed(stopRunnable, STOP_DELAY_MS);
                }
            }
        }
    }

    public static void onScheduleAlarmTriggered(Context context) {
        if (context == null) return;
        Context ctx = context.getApplicationContext();
        backgroundWorkStarted(ctx, "正在喚醒排程任務…");
        Intent intent = new Intent(ctx, StreamForegroundService.class);
        intent.setAction(ACTION_RUN_SCHEDULED_ALARM);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(intent);
            } else {
                ctx.startService(intent);
            }
        } catch (Exception e) {
            Log.w(TAG, "onScheduleAlarmTriggered startForegroundService failed: " + e.getMessage());
            alarmExecutor.submit(() -> {
                try {
                    NativeScheduleExecutor.handleAlarmExecution(ctx);
                } finally {
                    backgroundWorkFinished(ctx);
                }
            });
        }
    }

    public static void showTaskCompletionNotification(
            Context context,
            String title,
            String body,
            String conversationId,
            String taskId,
            boolean isError
    ) {
        if (context == null) return;
        Context ctx = context.getApplicationContext();
        String postedTitle = ForegroundNotificationHelper.postTaskCompletionNotification(
                ctx, title, body, conversationId, taskId, isError);
        if (postedTitle == null) return;

        // Sync foreground service status so it never stays stuck on "正在背景接收..."
        boolean shouldSyncOngoing = false;
        synchronized (lock) {
            if (running && !ForegroundNotificationHelper.isTerminalStatusText(currentNotificationText)) {
                currentNotificationText = postedTitle;
                isCompletedState = true;
                shouldSyncOngoing = true;
            }
        }
        if (shouldSyncOngoing) {
            updateOngoingNotification(ctx);
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        synchronized (lock) {
            running = true;
            if (handler == null) handler = new Handler(Looper.getMainLooper());
            appContext = getApplicationContext();
            handler.removeCallbacks(stopRunnable);
        }
        startForegroundCompat();
        acquireWakeLock();

        if (intent != null && ACTION_RUN_SCHEDULED_ALARM.equals(intent.getAction())) {
            final Context ctx = getApplicationContext();
            alarmExecutor.submit(() -> {
                try {
                    NativeScheduleExecutor.handleAlarmExecution(ctx);
                } finally {
                    backgroundWorkFinished(ctx);
                }
            });
        } else {
            synchronized (lock) {
                if (activeStreams == 0 && backgroundTasks == 0 && handler != null) {
                    handler.postDelayed(stopRunnable, STOP_DELAY_MS);
                }
            }
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        synchronized (lock) {
            if (handler != null) handler.removeCallbacks(stopRunnable);
            handler = null;
            running = false;
            appContext = null;
        }
        releaseWakeLock();
        super.onDestroy();
    }

    private void startForegroundCompat() {
        String textSnapshot;
        boolean ongoingFlag;
        synchronized (lock) {
            textSnapshot = currentNotificationText;
            ongoingFlag = !isCompletedState;
        }
        Notification notification = ForegroundNotificationHelper.buildOngoingNotification(
                this, textSnapshot, ongoingFlag);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                startForeground(ForegroundNotificationHelper.NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                return;
            } catch (Exception e) {
                Log.d(TAG, "typed startForeground failed: " + e.getMessage());
            }
        }
        try {
            startForeground(ForegroundNotificationHelper.NOTIFICATION_ID, notification);
        } catch (Exception e) {
            Log.d(TAG, "startForeground failed: " + e.getMessage());
        }
    }

    private void acquireWakeLock() {
        synchronized (StreamForegroundService.class) {
            if (wakeLock != null && wakeLock.isHeld()) return;
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NvidiaPatch:llm_stream");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
        }
    }

    private static void releaseWakeLock() {
        synchronized (StreamForegroundService.class) {
            if (wakeLock != null) {
                try {
                    if (wakeLock.isHeld()) wakeLock.release();
                } catch (Exception ignored) {}
                wakeLock = null;
            }
        }
    }
}
