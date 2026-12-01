/**
 * Scheduled task execution, stale task advancement, run history lifecycle, and regeneration sync.
 */
import { LocalDB } from '../storage/localDatabase';
import { NotificationService } from '../notifications/notificationService';
import { createProvider } from '../providers';
import { DEFAULT_NVIDIA_MODEL } from '../providers/NvidiaNimProvider';
import { NativeStreamClient } from '../network/nativeStreamClient';
import { getTemporalSystemContext } from '../agent/promptBuilder';
import { SkillManager } from '../skills/skillManager';
import {
  isScheduleConversation,
  formatScheduleRunTitle,
  calculateNextRunTime
} from './scheduleTime';
import {
  SCHEDULE_SUMMARY_DIRECTIVE,
  extractScheduleResultAndSummary,
  buildScheduleHistoryContext
} from './widgetSummaryFormatter';
import {
  MAX_RUN_HISTORY_PER_TASK,
  runningTaskIds,
  resolveProviderConfig,
  commitScheduleRunResult,
  applyLatestFromHistory
} from './scheduleState';
import { syncWidgetAndNativeSchedules } from './nativeScheduleBridge';

/**
 * Advances a stale task that missed its run window by more than 4 hours
 */
export async function advanceStaleTask(task, now = Date.now()) {
  const nextRun = calculateNextRunTime(task.time, task.repeat, new Date(now));
  const updated = {
    ...task,
    nextRunAt: nextRun
  };
  await LocalDB.saveScheduledTask(updated);
  return updated;
}

/**
 * Executes a single scheduled task with concurrency locks and atomic nextRunAt advancement
 */
export async function executeScheduledTask(task, {
  providerConfigs = null,
  skills = [],
  onSimulateChat = null,
  createProvider: customCreateProvider = null,
  force = false,
  startedAt: customStartedAt = null,
  runId: customRunId = null
} = {}) {
  if (!task || (!task.enabled && !force)) return null;

  if (runningTaskIds.has(task.id)) {
    console.warn(`[ScheduleEngine] Task ${task.id} (${task.name}) is already executing, skipping duplicate trigger`);
    return null;
  }

  runningTaskIds.add(task.id);
  NativeStreamClient.startBackgroundExecution(`正在背景執行排程：${task.name || '排程任務'}`);

  const startedAt = typeof customStartedAt === 'number' ? customStartedAt : Date.now();
  const runId = customRunId || `run_${task.id}_${startedAt}_${Math.random().toString(36).slice(2, 6)}`;
  let conversationId = `conv_task_${task.id}_${startedAt}`;
  const runTitle = formatScheduleRunTitle(task.name || '排程任務', startedAt);

  // ATOMIC ADVANCE: Update task nextRunAt in database IMMEDIATELY upon pickup
  // Preserve newer lastRunAt if another run already ran later
  const existingLatest = await LocalDB.getScheduledTask(task.id);
  const baseTaskForStart = existingLatest || task;
  const prevLastRunAt = baseTaskForStart.lastRunAt || 0;
  const effectiveStartedAt = typeof customStartedAt === 'number'
    ? customStartedAt
    : (force ? Math.max(startedAt, prevLastRunAt + 1) : startedAt);

  const nextRunAt = task.repeat === 'once'
    ? null
    : calculateNextRunTime(task.time, task.repeat, new Date(Math.max(effectiveStartedAt, prevLastRunAt)));

  if (typeof window !== 'undefined' && window.NativeStreamBridge && typeof window.NativeStreamBridge.markTaskRunningInJs === 'function') {
    try {
      window.NativeStreamBridge.markTaskRunningInJs(task.id, nextRunAt || 0);
    } catch (_) {}
  }

  let currentTaskRecord = {
    ...baseTaskForStart,
    scheduleId: task.id,
    lastRunAt: Math.max(effectiveStartedAt, prevLastRunAt),
    nextRunAt,
    enabled: task.repeat === 'once' ? false : task.enabled
  };
  await LocalDB.saveScheduledTask(currentTaskRecord);
  await syncWidgetAndNativeSchedules({
    selectedTaskId: force ? task.id : undefined,
    providerConfigs,
    skills
  });

  const historyContextBlock = buildScheduleHistoryContext(baseTaskForStart);
  const extraSystemPrompt = historyContextBlock
    ? `${historyContextBlock}\n\n${SCHEDULE_SUMMARY_DIRECTIVE}`
    : SCHEDULE_SUMMARY_DIRECTIVE;

  // If chat engine delegate is provided, execute isolated schedule run
  if (typeof onSimulateChat === 'function') {
    let isFailed = false;
    let finalSummary = '';
    try {
      const res = await onSimulateChat({
        taskId: task.id,
        runId,
        startedAt: effectiveStartedAt,
        existingConversationId: task.conversationId,
        title: task.name || '排程任務',
        runTitle,
        prompt: task.prompt || '執行排程任務',
        skillIds: task.skillIds || ['daily-fortune'],
        providerId: task.providerId,
        modelId: task.modelId,
        includeHistoryContext: Boolean(task.includeHistoryContext),
        extraSystemPrompt,
        shouldSwitchView: false
      });

      const resolvedConvId = res?.conversationId || conversationId;
      let rawResultText = res?.content || '';
      isFailed = Boolean(res?.isError);

      if (resolvedConvId) {
        conversationId = resolvedConvId;
        if (!rawResultText) {
          try {
            const msgs = await LocalDB.getMessages(resolvedConvId);
            const lastAsstMsg = [...msgs].reverse().find(m => m.role === 'assistant');
            rawResultText = lastAsstMsg?.content || lastAsstMsg?.thinkingContent || '';
          } catch (_) {}
        }
      }

      if (!rawResultText) {
        rawResultText = isFailed ? '[排程執行錯誤]: 無法取得 AI 回應' : '排程任務已執行完成。';
      } else if (/^\s*\[(?:排程執行)?錯誤\]|^\s*\n?\[錯誤\]:/m.test(rawResultText)) {
        isFailed = true;
      }

      const extracted = extractScheduleResultAndSummary(rawResultText, {
        isFailed,
        explicitSummary: res?.widgetSummary || null
      });
      finalSummary = extracted.summary;
      const completedAt = Date.now();

      // Ensure conversation metadata marks it as an isolated schedule run
      if (resolvedConvId) {
        const existingConv = await LocalDB.getConversation(resolvedConvId);
        await LocalDB.saveConversation({
          ...(existingConv || {}),
          id: resolvedConvId,
          title: existingConv?.title || runTitle,
          historyTitle: runTitle,
          taskName: task.name || '排程任務',
          type: 'schedule',
          scheduleId: task.id,
          runId,
          executedAt: effectiveStartedAt,
          completedAt,
          status: isFailed ? 'failed' : 'success',
          summary: finalSummary,
          updatedAt: completedAt
        });
      }

      const committed = await commitScheduleRunResult(task, {
        runId,
        conversationId: resolvedConvId,
        title: runTitle,
        executedAt: effectiveStartedAt,
        completedAt,
        status: isFailed ? 'failed' : 'success',
        summary: finalSummary,
        fullContent: extracted.fullContent,
        error: isFailed ? extracted.fullContent : null
      });
      currentTaskRecord = committed.updatedTask;

      await NotificationService.sendCompletionNotification({
        conversationId: resolvedConvId,
        taskId: task.id,
        title: isFailed
          ? `⚠️ 失敗: ${task.name || '排程任務'}`
          : `✅ 完成: ${task.name || '排程任務'}`,
        body: finalSummary || (isFailed ? '點擊查看錯誤詳情' : '排程任務已執行完成。'),
        isError: isFailed
      });
    } catch (err) {
      isFailed = true;
      const errFull = `[排程執行錯誤]: ${err?.message || '未知錯誤'}`;
      finalSummary = extractScheduleResultAndSummary(errFull, { isFailed: true }).summary;
      const completedAt = Date.now();

      const committed = await commitScheduleRunResult(task, {
        runId,
        conversationId: null,
        title: runTitle,
        executedAt: effectiveStartedAt,
        completedAt,
        status: 'failed',
        summary: finalSummary,
        fullContent: errFull,
        error: errFull
      });
      currentTaskRecord = committed.updatedTask;

      await NotificationService.sendCompletionNotification({
        conversationId: currentTaskRecord.conversationId,
        taskId: task.id,
        title: `⚠️ 失敗: ${task.name || '排程任務'}`,
        body: finalSummary,
        isError: true
      });
    } finally {
      runningTaskIds.delete(task.id);
      const taskLabel = task.name || '排程任務';
      const bgDoneText = isFailed
        ? `⚠️ 失敗: ${taskLabel}`
        : `✅ 完成: ${taskLabel}${finalSummary ? ` · ${finalSummary}` : ''}`;
      NativeStreamClient.stopBackgroundExecution(bgDoneText);
    }

    await syncWidgetAndNativeSchedules({
      selectedTaskId: force ? task.id : undefined,
      providerConfigs,
      skills
    });
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('scheduledTasksUpdated'));
    }
    return currentTaskRecord;
  }

  // 1. Fallback Headless: Always create an independent schedule conversation per run
  await LocalDB.saveConversation({
    id: conversationId,
    title: runTitle,
    historyTitle: runTitle,
    taskName: task.name || '排程任務',
    type: 'schedule',
    scheduleId: task.id,
    runId,
    executedAt: effectiveStartedAt,
    skillIds: task.skillIds || ['daily-fortune'],
    createdAt: effectiveStartedAt,
    updatedAt: effectiveStartedAt
  });

  const userMsgId = `msg_user_${effectiveStartedAt}`;
  const assistantMsgId = `msg_asst_${effectiveStartedAt + 1}`;

  // Save User Prompt
  const userMsg = {
    id: userMsgId,
    conversationId,
    role: 'user',
    content: task.prompt || '執行排程任務',
    createdAt: effectiveStartedAt,
    ordinal: 0
  };
  await LocalDB.saveMessage(userMsg);

  // 2. Resolve Provider & Execute AI (isolated from general chat history)
  const providerId = task.providerId || 'nvidia';
  const resolvedConfig = await resolveProviderConfig(providerId, providerConfigs);
  const resolvedModelId = task.modelId || resolvedConfig.defaultModel || DEFAULT_NVIDIA_MODEL;
  let rawFinalContent = '';
  let isFailed = false;

  try {
    const providerFactory = typeof customCreateProvider === 'function' ? customCreateProvider : createProvider;
    const provider = providerFactory(providerId, resolvedConfig);
    const activeSkills = (task.skillIds || []).map(id => skills.find(s => s.id === id)).filter(Boolean);

    let systemPrompt = '你是一個專業且守時的 AI 助手。現在正在執行使用者的定時排程任務，請根據使用者的需求給出詳實、精確且有幫助的分析。\n\n' + getTemporalSystemContext();
    try {
      const skillBlock = await SkillManager.buildSkillSystemMessage(task.skillIds || []);
      if (skillBlock) {
        systemPrompt += '\n\n' + skillBlock;
      } else if (activeSkills.length > 0) {
        systemPrompt += '\n\n' + activeSkills.map(s => `【技能: ${s.name || s.id}】\n${s.instructions || ''}`).join('\n\n');
      }
    } catch (_) {
      if (activeSkills.length > 0) {
        systemPrompt += '\n\n' + activeSkills.map(s => `【技能: ${s.name || s.id}】\n${s.instructions || ''}`).join('\n\n');
      }
    }

    systemPrompt += '\n\n' + extraSystemPrompt;

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: task.prompt }
    ];

    const stream = provider.sendMessageStream
      ? provider.sendMessageStream({
          model: resolvedModelId,
          messages,
          systemInstruction: systemPrompt
        })
      : provider.chatStream({
          model: resolvedModelId,
          messages
        });

    let accumulatedReasoning = '';

    for await (const chunk of stream) {
      if (chunk.type === 'error') {
        isFailed = true;
        rawFinalContent = `[排程執行錯誤]: ${chunk.text || chunk.delta || '串流傳輸錯誤'}`;
        break;
      }
      if (chunk.text) {
        rawFinalContent += chunk.text;
      } else if (chunk.content) {
        rawFinalContent += chunk.content;
      } else if (chunk.delta) {
        rawFinalContent += chunk.delta;
      }
      if (chunk.reasoning) {
        accumulatedReasoning += chunk.reasoning;
      }
    }

    if (!rawFinalContent.trim()) {
      if (accumulatedReasoning.trim()) {
        rawFinalContent = accumulatedReasoning.trim();
      } else if (!isFailed) {
        isFailed = true;
        rawFinalContent = '[排程執行結果為空或連線中斷]';
      }
    }
  } catch (err) {
    isFailed = true;
    rawFinalContent = `[排程執行錯誤]: ${err.message}`;
    console.error('[ScheduleEngine] Task execution error:', err);
  } finally {
    runningTaskIds.delete(task.id);
    const taskLabel = task.name || '排程任務';
    const previewSummary = extractScheduleResultAndSummary(rawFinalContent, { isFailed }).summary;
    const bgDoneText = isFailed
      ? `⚠️ 失敗: ${taskLabel}`
      : `✅ 完成: ${taskLabel}${previewSummary ? ` · ${previewSummary}` : ''}`;
    NativeStreamClient.stopBackgroundExecution(bgDoneText);
  }

  // 3. Separate full content & widget summary, save Assistant Message
  const completedAt = Date.now();
  const extracted = extractScheduleResultAndSummary(rawFinalContent, { isFailed });
  const assistantMsg = {
    id: assistantMsgId,
    conversationId,
    role: 'assistant',
    content: extracted.fullContent,
    widgetSummary: extracted.summary,
    createdAt: completedAt,
    startedAt,
    completedAt,
    durationMs: Math.max(0, completedAt - startedAt),
    ordinal: 1
  };
  await LocalDB.saveMessage(assistantMsg);

  await LocalDB.saveConversation({
    id: conversationId,
    title: runTitle,
    historyTitle: runTitle,
    taskName: task.name || '排程任務',
    type: 'schedule',
    scheduleId: task.id,
    runId,
    executedAt: startedAt,
    completedAt,
    status: isFailed ? 'failed' : 'success',
    summary: extracted.summary,
    updatedAt: completedAt
  });

  const committed = await commitScheduleRunResult(task, {
    runId,
    conversationId,
    title: runTitle,
    executedAt: effectiveStartedAt,
    completedAt,
    status: isFailed ? 'failed' : 'success',
    summary: extracted.summary,
    fullContent: extracted.fullContent,
    error: isFailed ? extracted.fullContent : null
  });
  currentTaskRecord = committed.updatedTask;

  // 4. Send Notification
  await NotificationService.sendCompletionNotification({
    conversationId,
    taskId: task.id,
    title: isFailed
      ? `⚠️ 失敗: ${task.name || '排程任務'}`
      : `✅ 完成: ${task.name || '排程任務'}`,
    body: extracted.summary || extracted.fullContent,
    isError: isFailed
  });

  // 5. Sync Widget Preferences & Native Alarms
  await syncWidgetAndNativeSchedules({
    selectedTaskId: force ? task.id : undefined,
    providerConfigs,
    skills
  });
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('scheduledTasksUpdated'));
  }

  return currentTaskRecord;
}

/**
 * Deletes a single historical run record (and its stored conversation) from a scheduled task
 * and refreshes latestResult + Android home screen widget.
 */
export async function deleteScheduleRunHistory(taskId, {
  runId = null,
  conversationId = null,
  providerConfigs = null,
  skills = []
} = {}) {
  if (!taskId) return null;
  const task = await LocalDB.getScheduledTask(taskId);
  if (!task) return null;

  const existingHistory = Array.isArray(task.runHistory) ? task.runHistory : [];
  const targetEntry = existingHistory.find(r =>
    r && ((runId && r.runId === runId) || (conversationId && r.conversationId === conversationId))
  );
  const convIdToDelete = conversationId || targetEntry?.conversationId || null;

  const remainingHistory = existingHistory.filter(r => {
    if (!r) return false;
    if (runId && r.runId === runId) return false;
    if (convIdToDelete && r.conversationId === convIdToDelete) return false;
    return true;
  });

  if (convIdToDelete) {
    try {
      await LocalDB.deleteConversation(convIdToDelete);
      await LocalDB.deleteConversationSummary(convIdToDelete);
    } catch (e) {
      console.warn('[ScheduleEngine] Delete history conversation failed:', e);
    }
  }

  // Also absorb any remaining legacy conversations for this task so latestResult stays accurate
  const allConvs = await LocalDB.getConversations();
  const seenConvIds = new Set(remainingHistory.map(r => r.conversationId).filter(Boolean));
  for (const conv of allConvs) {
    if (!conv || conv.id === convIdToDelete) continue;
    if (conv.scheduleId === taskId || conv.taskId === taskId) {
      if (!seenConvIds.has(conv.id)) {
        const execTime = conv.executedAt || conv.createdAt || conv.updatedAt || Date.now();
        remainingHistory.push({
          scheduleId: taskId,
          runId: conv.runId || `legacy_${conv.id}`,
          conversationId: conv.id,
          title: conv.historyTitle || formatScheduleRunTitle(task.name, execTime),
          executedAt: execTime,
          completedAt: conv.completedAt || conv.updatedAt || execTime,
          status: conv.status || 'success',
          summary: conv.summary || '',
          fullContent: null
        });
        seenConvIds.add(conv.id);
      }
    }
  }

  const updatedTask = applyLatestFromHistory(task, remainingHistory);
  await LocalDB.saveScheduledTask(updatedTask);
  await syncWidgetAndNativeSchedules({ providerConfigs, skills });

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('localDbConversationsUpdated'));
    window.dispatchEvent(new CustomEvent('scheduledTasksUpdated'));
  }

  return updatedTask;
}

/**
 * Clears all run history records and conversations belonging to a scheduled task.
 */
export async function clearScheduleRunHistory(taskId, {
  providerConfigs = null,
  skills = []
} = {}) {
  if (!taskId) return null;
  const task = await LocalDB.getScheduledTask(taskId);
  if (!task) return null;

  const convIdsToDelete = new Set();
  if (task.conversationId) convIdsToDelete.add(task.conversationId);
  if (task.latestResult?.conversationId) convIdsToDelete.add(task.latestResult.conversationId);
  for (const r of Array.isArray(task.runHistory) ? task.runHistory : []) {
    if (r?.conversationId) convIdsToDelete.add(r.conversationId);
  }
  const allConvs = await LocalDB.getConversations();
  for (const conv of allConvs) {
    if (conv && (conv.scheduleId === taskId || conv.taskId === taskId)) {
      convIdsToDelete.add(conv.id);
    }
  }

  for (const cid of convIdsToDelete) {
    try {
      await LocalDB.deleteConversation(cid);
      await LocalDB.deleteConversationSummary(cid);
    } catch (_) {}
  }

  const updatedTask = applyLatestFromHistory(task, []);
  await LocalDB.saveScheduledTask(updatedTask);
  await syncWidgetAndNativeSchedules({ providerConfigs, skills });

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('localDbConversationsUpdated'));
    window.dispatchEvent(new CustomEvent('scheduledTasksUpdated'));
  }

  return updatedTask;
}

/**
 * Resolves the parent scheduled task for a schedule conversation, including legacy records
 * that may not carry scheduleId/taskId metadata directly on the conversation object.
 */
async function resolveTaskForScheduleConversation(conv) {
  if (!conv) return null;
  const directId = conv.scheduleId || conv.taskId || null;
  if (directId) {
    const directTask = await LocalDB.getScheduledTask(directId);
    if (directTask) return directTask;
  }

  const allTasks = await LocalDB.getScheduledTasks();
  if (!Array.isArray(allTasks) || allTasks.length === 0) return null;

  for (const t of allTasks) {
    if (!t) continue;
    if (conv.id && (t.conversationId === conv.id || t.latestResult?.conversationId === conv.id)) {
      return t;
    }
    if (Array.isArray(t.runHistory) && t.runHistory.some(r =>
      r && ((conv.id && r.conversationId === conv.id) || (conv.runId && r.runId === conv.runId))
    )) {
      return t;
    }
    if (typeof conv.id === 'string' && t.id && conv.id.startsWith(`conv_task_${t.id}_`)) {
      return t;
    }
  }

  return null;
}

/**
 * Syncs an interactively updated (saved-and-sent, resent, follow-up, or regenerated)
 * schedule conversation back to its task's runHistory, latestResult, and home widget.
 */
export async function syncRegeneratedScheduleConversation(conv, {
  content = '',
  widgetSummary = '',
  isError = false,
  providerConfigs = null,
  skills = []
} = {}) {
  if (!conv || !isScheduleConversation(conv)) return null;
  const task = await resolveTaskForScheduleConversation(conv);
  if (!task) return null;
  const scheduleId = task.id;

  let rawText = content || '';
  if (!rawText && conv.id) {
    try {
      const msgs = await LocalDB.getMessages(conv.id);
      const lastAsst = [...msgs].reverse().find(m => m.role === 'assistant');
      rawText = lastAsst?.content || lastAsst?.thinkingContent || '';
    } catch (_) {}
  }

  const isFailed = Boolean(isError) || /^\s*\[(?:排程執行)?錯誤\]|^\s*\n?\[錯誤\]:/m.test(rawText);
  const extracted = extractScheduleResultAndSummary(
    rawText || (isFailed ? '[排程執行錯誤]: 無法取得 AI 回應' : '排程任務已執行完成。'),
    { isFailed, explicitSummary: widgetSummary || null }
  );

  const now = Date.now();
  await LocalDB.saveConversation({
    ...conv,
    type: 'schedule',
    scheduleId,
    status: isFailed ? 'failed' : 'success',
    summary: extracted.summary,
    completedAt: now,
    updatedAt: now
  });

  const existingHistory = Array.isArray(task.runHistory) ? [...task.runHistory] : [];
  const matchIdx = existingHistory.findIndex(r =>
    r && ((conv.runId && r.runId === conv.runId) || (conv.id && r.conversationId === conv.id))
  );

  const updatedEntry = {
    ...(matchIdx >= 0 ? existingHistory[matchIdx] : {}),
    scheduleId,
    runId: (matchIdx >= 0 && existingHistory[matchIdx].runId) || conv.runId || `run_${scheduleId}_${now}`,
    conversationId: conv.id,
    title: (matchIdx >= 0 && existingHistory[matchIdx].title) || conv.historyTitle || formatScheduleRunTitle(task.name, conv.executedAt || now),
    executedAt: (matchIdx >= 0 && existingHistory[matchIdx].executedAt) || conv.executedAt || conv.createdAt || now,
    completedAt: now,
    status: isFailed ? 'failed' : 'success',
    summary: extracted.summary,
    fullContent: extracted.fullContent,
    error: isFailed ? extracted.fullContent : null
  };

  if (matchIdx >= 0) {
    existingHistory[matchIdx] = updatedEntry;
  } else {
    existingHistory.unshift(updatedEntry);
  }

  const updatedTask = applyLatestFromHistory(task, existingHistory.slice(0, MAX_RUN_HISTORY_PER_TASK));
  await LocalDB.saveScheduledTask(updatedTask);

  const isLatestConv = updatedTask.conversationId === conv.id || updatedTask.latestRunId === updatedEntry.runId;
  await syncWidgetAndNativeSchedules({
    selectedTaskId: isLatestConv ? scheduleId : undefined,
    providerConfigs,
    skills
  });

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('localDbConversationsUpdated'));
    window.dispatchEvent(new CustomEvent('scheduledTasksUpdated'));
  }

  return updatedTask;
}
