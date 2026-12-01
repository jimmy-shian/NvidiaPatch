/**
 * Shared runtime state, provider resolution, and runHistory commit helpers for scheduled tasks.
 */
import { LocalDB } from '../storage/localDatabase';
import { PROVIDER_TYPES } from '../providers';
import { DEFAULT_NVIDIA_MODEL } from '../providers/NvidiaNimProvider';
import { SecureStorage } from '../security/secureStorage';
import { formatScheduleRunTitle } from './scheduleTime';

export const MAX_RUN_HISTORY_PER_TASK = 30;

export const runningTaskIds = new Set();

/**
 * Checks if a task is currently executing
 */
export function isTaskExecuting(taskId) {
  return runningTaskIds.has(taskId);
}

/**
 * Resolves provider config with defensive fallback to SecureStorage & LocalDB
 */
export async function resolveProviderConfig(providerId, providerConfigs) {
  const pid = providerId || 'nvidia';
  const passedCfg = (providerConfigs && providerConfigs[pid]) || {};
  const providerMeta = PROVIDER_TYPES.find(p => p.id === pid);
  let baseUrl = passedCfg.baseUrl || '';
  let apiKey = passedCfg.apiKey || '';
  let defaultModel = passedCfg.defaultModel || '';

  if (!apiKey || !baseUrl) {
    try {
      if (!apiKey) {
        apiKey = (await SecureStorage.getItem(`api_key_${pid}`)) || '';
      }
      if (!baseUrl || !defaultModel) {
        const dbConfigs = await LocalDB.getProviderConfigs();
        const dbCfg = dbConfigs.find(c => c.id === pid);
        if (dbCfg) {
          if (!baseUrl && dbCfg.baseUrl) baseUrl = dbCfg.baseUrl;
          if (!defaultModel && dbCfg.defaultModel) defaultModel = dbCfg.defaultModel;
        }
      }
    } catch (_) {}
  }

  return {
    ...passedCfg,
    id: pid,
    baseUrl: baseUrl || providerMeta?.defaultEndpoint || 'https://integrate.api.nvidia.com/v1',
    apiKey,
    defaultModel: defaultModel || (pid === 'nvidia' ? DEFAULT_NVIDIA_MODEL : '')
  };
}

/**
 * Merges a completed run record into a scheduled task's runHistory and promotes it
 * to latestResult ONLY if its executedAt is >= the existing latest executedAt.
 * Prevents out-of-order async completions from overwriting newer results.
 */
export async function commitScheduleRunResult(task, runData, { extraTaskFields = {} } = {}) {
  const scheduleId = task.id;
  const latestFromDb = scheduleId ? await LocalDB.getScheduledTask(scheduleId) : null;
  const baseTask = latestFromDb || task;

  const runRecord = {
    scheduleId,
    runId: runData.runId,
    conversationId: runData.conversationId || null,
    title: runData.title || formatScheduleRunTitle(baseTask.name, runData.executedAt),
    executedAt: runData.executedAt,
    completedAt: runData.completedAt || runData.executedAt,
    status: runData.status,
    summary: runData.summary,
    fullContent: runData.fullContent,
    error: runData.error || null
  };

  const existingHistory = Array.isArray(baseTask.runHistory) ? baseTask.runHistory : [];
  const mergedHistory = [
    runRecord,
    ...existingHistory.filter(r => r && r.runId !== runRecord.runId && (!runRecord.conversationId || r.conversationId !== runRecord.conversationId))
  ]
    .sort((a, b) => {
      if ((b.executedAt || 0) !== (a.executedAt || 0)) {
        return (b.executedAt || 0) - (a.executedAt || 0);
      }
      return (b.completedAt || 0) - (a.completedAt || 0);
    })
    .slice(0, MAX_RUN_HISTORY_PER_TASK);

  const currentLatestExecutedAt = baseTask.latestResult?.executedAt ?? baseTask.lastRunAt ?? 0;
  const shouldPromoteLatest = runRecord.executedAt >= currentLatestExecutedAt;

  const updatedTask = {
    ...baseTask,
    ...extraTaskFields,
    scheduleId,
    runHistory: mergedHistory,
    ...(shouldPromoteLatest ? {
      conversationId: runRecord.conversationId || baseTask.conversationId || null,
      latestRunId: runRecord.runId,
      lastRunAt: runRecord.executedAt,
      lastCompletedAt: runRecord.completedAt,
      lastRunStatus: runRecord.status,
      lastRunSummary: runRecord.summary,
      lastRunFullContent: runRecord.fullContent,
      lastRunError: runRecord.status === 'failed' ? (runRecord.error || runRecord.summary) : null,
      latestResult: {
        scheduleId,
        runId: runRecord.runId,
        executedAt: runRecord.executedAt,
        completedAt: runRecord.completedAt,
        status: runRecord.status,
        summary: runRecord.summary,
        fullContent: runRecord.fullContent,
        conversationId: runRecord.conversationId
      }
    } : {})
  };

  await LocalDB.saveScheduledTask(updatedTask);
  return { updatedTask, runRecord, promotedLatest: shouldPromoteLatest };
}

/**
 * Rebuilds latestResult and top-level latest fields on a task from its remaining runHistory
 */
export function applyLatestFromHistory(task, remainingHistory) {
  const sorted = [...(remainingHistory || [])].sort((a, b) => {
    if ((b?.executedAt || 0) !== (a?.executedAt || 0)) {
      return (b?.executedAt || 0) - (a?.executedAt || 0);
    }
    return (b?.completedAt || 0) - (a?.completedAt || 0);
  });

  const newest = sorted[0] || null;
  if (!newest) {
    return {
      ...task,
      runHistory: [],
      conversationId: null,
      latestRunId: null,
      lastRunAt: null,
      lastCompletedAt: null,
      lastRunStatus: null,
      lastRunSummary: null,
      lastRunFullContent: null,
      lastRunError: null,
      latestResult: null
    };
  }

  return {
    ...task,
    runHistory: sorted,
    conversationId: newest.conversationId || null,
    latestRunId: newest.runId || null,
    lastRunAt: newest.executedAt || null,
    lastCompletedAt: newest.completedAt || newest.executedAt || null,
    lastRunStatus: newest.status || 'success',
    lastRunSummary: newest.summary || null,
    lastRunFullContent: newest.fullContent || null,
    lastRunError: newest.status === 'failed' ? (newest.error || newest.summary || null) : null,
    latestResult: {
      scheduleId: task.id,
      runId: newest.runId || null,
      executedAt: newest.executedAt || null,
      completedAt: newest.completedAt || newest.executedAt || null,
      status: newest.status || 'success',
      summary: newest.summary || null,
      fullContent: newest.fullContent || null,
      conversationId: newest.conversationId || null
    }
  };
}
