/**
 * Capacitor Preferences & Android NativeStreamBridge synchronization for AppWidget and AlarmManager.
 */
import { Preferences } from '@capacitor/preferences';
import { LocalDB } from '../storage/localDatabase';
import { DEFAULT_NVIDIA_MODEL } from '../providers/NvidiaNimProvider';
import { SkillManager } from '../skills/skillManager';
import { calculateNextRunTime, formatScheduleRunTitle } from './scheduleTime';
import {
  SCHEDULE_SUMMARY_DIRECTIVE,
  cleanTaskSummary,
  formatWidgetScrollableContent,
  extractScheduleResultAndSummary,
  buildScheduleHistoryContext
} from './widgetSummaryFormatter';
import {
  isTaskExecuting,
  resolveProviderConfig,
  commitScheduleRunResult
} from './scheduleState';

let inMemorySelectedWidgetTaskId = null;

async function safePrefGet(key) {
  try {
    if (typeof Preferences?.get === 'function') {
      const res = await Preferences.get({ key });
      return res?.value ?? null;
    }
  } catch (_) {}
  return null;
}

async function safePrefSet(key, value) {
  try {
    if (typeof Preferences?.set === 'function') {
      await Preferences.set({ key, value: value == null ? '' : String(value) });
    }
  } catch (_) {}
}

/**
 * Reads the currently selected task ID for the home screen widget
 */
export async function getSelectedWidgetTaskId() {
  if (
    typeof window !== 'undefined' &&
    window.NativeStreamBridge &&
    typeof window.NativeStreamBridge.getWidgetSelectedTaskId === 'function'
  ) {
    try {
      const nativeId = window.NativeStreamBridge.getWidgetSelectedTaskId();
      if (nativeId && nativeId !== 'null' && nativeId !== 'undefined') {
        const trimmed = String(nativeId).trim();
        if (trimmed) {
          inMemorySelectedWidgetTaskId = trimmed;
          return trimmed;
        }
      }
    } catch (_) {}
  }
  const stored = await safePrefGet('widget_selected_task_id');
  if (stored && stored !== 'null' && stored !== 'undefined') {
    inMemorySelectedWidgetTaskId = stored;
    return stored;
  }
  return inMemorySelectedWidgetTaskId;
}

/**
 * Persists the selected task ID for the home screen widget
 */
export async function setSelectedWidgetTaskId(taskId) {
  const normalized = taskId && taskId !== 'null' && taskId !== 'undefined' ? String(taskId) : null;
  inMemorySelectedWidgetTaskId = normalized;
  await safePrefSet('widget_selected_task_id', normalized || '');
  return normalized;
}

/**
 * Write latest task result into Preferences for Android AppWidget consumption
 */
export async function writeWidgetLatestTask({
  title,
  summary,
  fullContent = null,
  conversationId,
  taskId,
  scheduleId = null,
  runId = null,
  executedAt = null,
  time = null,
  lastRunStatus = null,
  updatedAt = null,
  skipNativeBridge = false
}) {
  try {
    const cleanSummary = cleanTaskSummary(summary).slice(0, 300);
    const cleanFullContent = formatWidgetScrollableContent(fullContent || summary || '');
    const resolvedScheduleId = scheduleId || taskId || null;

    const payloadObj = {
      title: title || '今日排程任務',
      summary: cleanSummary || '點擊開啟 NvidiaPatch 查看完整內容。',
      fullContent: cleanFullContent || cleanSummary || '點擊開啟 NvidiaPatch 查看完整內容。',
      updatedAt: updatedAt || Date.now(),
      conversationId: conversationId || null,
      taskId: resolvedScheduleId,
      scheduleId: resolvedScheduleId,
      runId: runId || null,
      executedAt: executedAt || null
    };
    if (time) payloadObj.time = time;
    if (lastRunStatus) payloadObj.lastRunStatus = lastRunStatus;

    const payload = JSON.stringify(payloadObj);

    // 1. Capacitor Preferences
    await Preferences.set({
      key: 'widget_latest_task',
      value: payload
    });

    // 2. Direct Android Native AppWidget refresh via NativeStreamBridge
    if (!skipNativeBridge && typeof window !== 'undefined' && window.NativeStreamBridge && typeof window.NativeStreamBridge.updateWidget === 'function') {
      try {
        window.NativeStreamBridge.updateWidget(payload);
      } catch (bridgeErr) {
        console.warn('[ScheduleEngine] NativeStreamBridge.updateWidget failed:', bridgeErr);
      }
    }
    return payloadObj;
  } catch (err) {
    console.warn('[ScheduleEngine] Write widget latest task failed:', err);
    return null;
  }
}

/**
 * Builds task payload for Android native AlarmManager & StreamForegroundService
 */
async function buildNativeScheduledTasksPayload(allTasks, providerConfigs, skills = []) {
  const nativeList = [];
  for (const t of allTasks) {
    const providerId = t.providerId || 'nvidia';
    const cfg = await resolveProviderConfig(providerId, providerConfigs);
    const skillIds = Array.isArray(t.skillIds) && t.skillIds.length > 0 ? t.skillIds : ['daily-fortune'];
    let systemPrompt = '你是一個專業且守時的 AI 助手。現在正在執行使用者的定時排程任務，請根據使用者的需求給出詳實、精確且有幫助的分析。';
    try {
      const skillBlock = await SkillManager.buildSkillSystemMessage(skillIds);
      if (skillBlock) {
        systemPrompt += '\n\n' + skillBlock;
      } else if (skills && skills.length > 0) {
        const matched = skillIds.map(id => skills.find(s => s.id === id)).filter(Boolean);
        if (matched.length > 0) {
          systemPrompt += '\n\n' + matched.map(s => `【技能: ${s.name || s.id}】\n${s.instructions || ''}`).join('\n\n');
        }
      }
    } catch (_) {}

    const historyBlock = buildScheduleHistoryContext(t);
    if (historyBlock) {
      systemPrompt += '\n\n' + historyBlock;
    }
    systemPrompt += '\n\n' + SCHEDULE_SUMMARY_DIRECTIVE;

    nativeList.push({
      id: t.id,
      scheduleId: t.id,
      name: t.name || '排程任務',
      prompt: t.prompt || '',
      time: t.time || '08:00',
      repeat: t.repeat || 'daily',
      enabled: Boolean(t.enabled),
      includeHistoryContext: Boolean(t.includeHistoryContext),
      nextRunAt: t.nextRunAt || null,
      conversationId: t.conversationId || null,
      skillIds,
      providerId,
      modelId: t.modelId || cfg.defaultModel || DEFAULT_NVIDIA_MODEL,
      baseUrl: cfg.baseUrl || 'https://integrate.api.nvidia.com/v1',
      apiKey: cfg.apiKey || '',
      systemPrompt
    });
  }
  return nativeList;
}

/**
 * Imports any scheduled task results completed by Android native background service while app was closed
 */
export async function syncPendingNativeTaskResults() {
  if (typeof window === 'undefined' || !window.NativeStreamBridge || typeof window.NativeStreamBridge.consumePendingNativeTaskResults !== 'function') {
    return false;
  }

  try {
    const raw = window.NativeStreamBridge.consumePendingNativeTaskResults();
    if (!raw || !raw.trim() || raw.trim() === '[]') return false;

    const results = JSON.parse(raw);
    if (!Array.isArray(results) || results.length === 0) return false;

    let imported = false;
    for (const item of results) {
      if (!item || !item.conversationId) continue;

      const startedAt = item.executedAt || item.startedAt || Date.now();
      const completedAt = item.completedAt || startedAt;
      const scheduleId = item.scheduleId || item.taskId || null;
      const runId = item.runId || `run_${scheduleId || 'native'}_${startedAt}`;
      const skillIds = Array.isArray(item.skillIds) && item.skillIds.length > 0 ? item.skillIds : ['daily-fortune'];
      const isFailed = Boolean(item.isFailed);

      let resolvedContent = item.content || '';
      if (resolvedContent && /<think>/i.test(resolvedContent)) {
        const stripped = resolvedContent
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .replace(/<think>[\s\S]*/gi, '')
          .trim();
        if (!stripped) {
          resolvedContent = resolvedContent.replace(/<\/?think>/gi, '').trim();
        }
      }

      const extracted = extractScheduleResultAndSummary(resolvedContent, {
        isFailed,
        explicitSummary: item.summary || null
      });

      const runTitle = formatScheduleRunTitle(item.taskName || '排程任務', startedAt);

      await LocalDB.saveConversation({
        id: item.conversationId,
        title: item.title || item.taskName || '排程任務',
        historyTitle: runTitle,
        taskName: item.taskName || '排程任務',
        skillIds,
        providerId: item.providerId || 'nvidia',
        modelId: item.modelId || DEFAULT_NVIDIA_MODEL,
        type: 'schedule',
        scheduleId,
        runId,
        executedAt: startedAt,
        completedAt,
        status: isFailed ? 'failed' : 'success',
        summary: extracted.summary,
        createdAt: startedAt,
        updatedAt: completedAt
      });

      const userMsgId = item.userMsgId || `msg_task_u_${startedAt}`;
      const assistantMsgId = item.assistantMsgId || `msg_task_a_${completedAt}`;

      await LocalDB.saveMessage({
        id: userMsgId,
        conversationId: item.conversationId,
        role: 'user',
        content: item.prompt || '執行排程任務',
        createdAt: startedAt,
        ordinal: 0
      });

      await LocalDB.saveMessage({
        id: assistantMsgId,
        conversationId: item.conversationId,
        role: 'assistant',
        modelName: (item.modelId || DEFAULT_NVIDIA_MODEL).split('/').pop(),
        content: extracted.fullContent,
        widgetSummary: extracted.summary,
        createdAt: completedAt,
        startedAt,
        completedAt,
        durationMs: Math.max(0, completedAt - startedAt),
        ordinal: 1
      });

      if (scheduleId) {
        const existingTask = await LocalDB.getScheduledTask(scheduleId);
        if (existingTask) {
          const nextRunAt = existingTask.repeat === 'once'
            ? null
            : (item.nextRunAt || calculateNextRunTime(existingTask.time, existingTask.repeat, new Date(completedAt)));
          await commitScheduleRunResult(existingTask, {
            runId,
            conversationId: item.conversationId,
            title: runTitle,
            executedAt: startedAt,
            completedAt,
            status: isFailed ? 'failed' : 'success',
            summary: extracted.summary,
            fullContent: extracted.fullContent,
            error: isFailed ? (item.content || extracted.summary) : null
          }, {
            nextRunAt,
            enabled: existingTask.repeat === 'once' ? false : existingTask.enabled
          });
        }
      }
      imported = true;
    }

    return imported;
  } catch (err) {
    console.warn('[ScheduleEngine] syncPendingNativeTaskResults failed:', err);
    return false;
  }
}

/**
 * Syncs all scheduled tasks with Android Home Screen Widget and native AlarmManager
 */
export async function syncWidgetAndNativeSchedules({
  tasks = null,
  selectedTaskId = undefined,
  providerConfigs = null,
  skills = []
} = {}) {
  try {
    const imported = await syncPendingNativeTaskResults();
    const allTasks = (Array.isArray(tasks) && !imported) ? tasks : await LocalDB.getScheduledTasks();
    const resolvedSelectedId = selectedTaskId !== undefined ? selectedTaskId : await getSelectedWidgetTaskId();

    const widgetTasks = [];
    for (const t of allTasks) {
      const latest = t.latestResult || null;
      const effectiveStatus = isTaskExecuting(t.id)
        ? 'running'
        : (latest?.status || t.lastRunStatus || null);

      let summary = '';
      let fullContent = '';
      if (effectiveStatus === 'running') {
        summary = '⏳ 正在背景執行排程分析中…';
        fullContent = summary;
      } else if (effectiveStatus === 'failed') {
        const errCandidate = cleanTaskSummary(latest?.summary || t.lastRunSummary || t.lastRunError || '')
          .replace(/^\[(?:排程執行)?錯誤\][:：]?\s*/i, '')
          .trim();
        summary = errCandidate.startsWith('⚠️')
          ? errCandidate
          : `⚠️ 失敗：${errCandidate || '執行發生錯誤'}`;
        fullContent = formatWidgetScrollableContent(latest?.fullContent || t.lastRunFullContent || t.lastRunError || summary);
      } else {
        let rawFull = latest?.fullContent || t.lastRunFullContent || '';
        const explicitSummary = latest?.summary || t.lastRunSummary;
        if (explicitSummary && explicitSummary !== '排程任務已執行完成。') {
          summary = cleanTaskSummary(explicitSummary);
        } else if (rawFull) {
          summary = extractScheduleResultAndSummary(rawFull).summary;
        }

        const fallbackConvId = latest?.conversationId || t.conversationId || null;
        if ((!rawFull || !summary) && fallbackConvId) {
          // Legacy migration or fullContent lookup when task predates fullContent/latestResult
          try {
            const msgs = await LocalDB.getMessages(fallbackConvId);
            const lastAsstMsg = [...msgs].reverse().find(m => m.role === 'assistant');
            const rawCandidate = lastAsstMsg?.content || lastAsstMsg?.thinkingContent || '';
            if (rawCandidate) {
              if (!rawFull) rawFull = rawCandidate;
              if (!summary) summary = extractScheduleResultAndSummary(rawCandidate).summary;
            }
          } catch (_) {}
        }
        fullContent = formatWidgetScrollableContent(rawFull || summary);
      }

      if (!summary) {
        summary = t.prompt ? `待執行：${t.prompt.slice(0, 30)}` : '點擊開啟 NvidiaPatch 設定排程';
      }
      if (!fullContent) {
        fullContent = summary;
      }

      widgetTasks.push({
        scheduleId: t.id,
        taskId: t.id,
        runId: latest?.runId || t.latestRunId || null,
        title: t.name || '排程任務',
        summary: summary.slice(0, 300),
        fullContent,
        time: t.time || '08:00',
        repeat: t.repeat || 'daily',
        enabled: Boolean(t.enabled),
        nextRunAt: t.nextRunAt || null,
        executedAt: latest?.executedAt || t.lastRunAt || null,
        lastRunAt: latest?.executedAt || t.lastRunAt || null,
        lastRunStatus: effectiveStatus,
        updatedAt: latest?.completedAt || t.lastCompletedAt || t.lastRunAt || t.updatedAt || Date.now(),
        conversationId: latest?.conversationId || t.conversationId || null
      });
    }

    const activeTask = widgetTasks.length > 0
      ? (widgetTasks.find(w => w.taskId === resolvedSelectedId) ||
         widgetTasks.find(w => w.enabled) ||
         widgetTasks[0])
      : null;

    const effectiveSelectedId = activeTask ? activeTask.taskId : null;
    inMemorySelectedWidgetTaskId = effectiveSelectedId;

    const widgetTasksJson = JSON.stringify(widgetTasks);
    await safePrefSet('widget_tasks_list', widgetTasksJson);
    await safePrefSet('widget_selected_task_id', effectiveSelectedId || '');

    if (typeof window !== 'undefined' && window.NativeStreamBridge && typeof window.NativeStreamBridge.syncScheduledTasks === 'function') {
      try {
        const nativePayload = await buildNativeScheduledTasksPayload(allTasks, providerConfigs, skills);
        window.NativeStreamBridge.syncScheduledTasks(JSON.stringify(nativePayload));
      } catch (syncErr) {
        console.warn('[ScheduleEngine] syncScheduledTasks failed:', syncErr);
      }
    }

    const hasAtomicWidgetSync = typeof window !== 'undefined'
      && window.NativeStreamBridge
      && typeof window.NativeStreamBridge.syncWidgetState === 'function';

    // Write widget_latest_task last so Preferences listeners and tests observe the final active widget state
    let latestPayloadObj = null;
    if (activeTask) {
      latestPayloadObj = await writeWidgetLatestTask({
        title: activeTask.title,
        summary: activeTask.summary,
        fullContent: activeTask.fullContent,
        conversationId: activeTask.conversationId,
        taskId: activeTask.taskId,
        scheduleId: activeTask.scheduleId,
        runId: activeTask.runId,
        executedAt: activeTask.executedAt,
        time: activeTask.time,
        lastRunStatus: activeTask.lastRunStatus,
        updatedAt: activeTask.updatedAt,
        skipNativeBridge: hasAtomicWidgetSync
      });
    } else {
      latestPayloadObj = await writeWidgetLatestTask({
        title: '每日排程運勢',
        summary: '尚未設定排程任務，點擊開啟 NvidiaPatch 新增排程。',
        fullContent: '尚未設定排程任務，點擊開啟 NvidiaPatch 新增排程。',
        conversationId: null,
        taskId: null,
        scheduleId: null,
        runId: null,
        executedAt: null,
        skipNativeBridge: hasAtomicWidgetSync
      });
    }

    if (hasAtomicWidgetSync) {
      try {
        window.NativeStreamBridge.syncWidgetState(
          widgetTasksJson,
          effectiveSelectedId || '',
          latestPayloadObj ? JSON.stringify(latestPayloadObj) : ''
        );
      } catch (widgetSyncErr) {
        console.warn('[ScheduleEngine] NativeStreamBridge.syncWidgetState failed:', widgetSyncErr);
      }
    }

    return { widgetTasks, selectedTaskId: effectiveSelectedId };
  } catch (err) {
    console.warn('[ScheduleEngine] syncWidgetAndNativeSchedules failed:', err);
    return { widgetTasks: [], selectedTaskId: null };
  }
}
