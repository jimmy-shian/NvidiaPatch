import React from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2, Edit2, Play, Loader2, Pin, History, ChevronDown, ChevronRight } from 'lucide-react';
import { formatScheduleRunTitle } from '../../core/schedule/scheduleEngine';

export default function ScheduleTaskCard({
  task,
  isDeleting,
  isTaskRunning,
  isPinnedWidget,
  isHighlighted,
  runHistoryList,
  isHistoryExpanded,
  deletingHistoryKey,
  clearingHistoryTaskId,
  resolveSkillInfo,
  formatNextRun,
  onOpenEdit,
  onManualRun,
  onToggleTask,
  onStartDeleteTask,
  onCancelDeleteTask,
  onConfirmDeleteTask,
  onSelectForWidget,
  onToggleHistoryExpanded,
  onSelectConversation,
  onCloseDrawer,
  onSetDeletingHistoryKey,
  onSetClearingHistoryTaskId,
  onDeleteHistoryItem,
  onClearTaskHistory
}) {
  const { t } = useTranslation();

  if (isDeleting) {
    return (
      <div
        className="p-3 rounded-2xl bg-rose-950/70 border border-rose-800/80 text-xs flex flex-col gap-2 animate-fade-in shadow-lg"
      >
        <div className="flex items-center gap-1.5 text-rose-300 font-semibold">
          <Trash2 size={14} className="shrink-0 text-rose-400" />
          <span className="truncate">{t('schedule.confirmDeleteTask', '確定刪除任務？')}</span>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancelDeleteTask}
            className="px-3 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
          >
            {t('app.cancel', '取消')}
          </button>
          <button
            type="button"
            onClick={() => onConfirmDeleteTask(task.id)}
            className="px-3 py-1 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold shadow-md transition-colors"
          >
            {t('app.delete', '刪除')}
          </button>
        </div>
      </div>
    );
  }

  const latestResult = task.latestResult || null;
  const latestConvId = latestResult?.conversationId || task.conversationId || null;
  const latestSummary = latestResult?.summary || task.lastRunSummary || '';
  const latestStatus = latestResult?.status || task.lastRunStatus || null;

  return (
    <div
      onClick={() => onOpenEdit(task)}
      role="button"
      tabIndex={0}
      aria-label={t('schedule.editTaskHint', '編輯任務')}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onOpenEdit(task);
        }
      }}
      className={`group p-3 rounded-2xl border transition-all cursor-pointer ${
        isHighlighted ? 'ring-2 ring-amber-400/80 ' : ''
      }${
        task.enabled
          ? 'bg-slate-900/90 border-slate-800 hover:border-slate-700 shadow-sm'
          : 'bg-slate-950/40 border-slate-900 opacity-60'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div
          className="flex-1 min-w-0 flex items-center gap-1.5"
          title={t('schedule.editTaskHint', '編輯任務')}
        >
          <span className="font-semibold text-slate-100 truncate block group-hover:text-emerald-300 transition-colors">
            {task.name}
          </span>
          {latestStatus === 'success' && (
            <span
              className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
              title={t('schedule.statusDone', '完成')}
            />
          )}
          {latestStatus === 'failed' && (
            <span
              className="w-2 h-2 rounded-full bg-rose-400 shrink-0"
              title={t('schedule.statusFailed', '失敗')}
            />
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Manual Run Now Button */}
          <button
            type="button"
            onClick={(e) => onManualRun(task, e)}
            disabled={isTaskRunning}
            className="p-1.5 text-slate-400 hover:text-emerald-300 rounded-lg hover:bg-emerald-950/40 transition-colors disabled:opacity-40 cursor-pointer"
            title={t('schedule.runNowHint', '立即執行')}
            aria-label={t('schedule.runNowHint', '立即執行')}
          >
            {isTaskRunning ? (
              <Loader2 size={13} className="animate-spin text-emerald-400" />
            ) : (
              <Play size={13} />
            )}
          </button>

          {/* Toggle Switch */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleTask(task.id, !task.enabled);
            }}
            className={`w-8 h-4.5 flex items-center rounded-full p-0.5 transition-colors cursor-pointer ${
              task.enabled ? 'bg-emerald-600 justify-end' : 'bg-slate-700 justify-start'
            }`}
            title={task.enabled ? t('schedule.disableHint', '停用排程') : t('schedule.enableHint', '啟用排程')}
          >
            <div className="w-3.5 h-3.5 rounded-full bg-white shadow-sm" />
          </button>

          {/* Delete Trigger */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStartDeleteTask(task.id);
            }}
            className="p-1.5 text-slate-500 hover:text-rose-400 rounded-lg hover:bg-rose-950/30 transition-colors cursor-pointer"
            title={t('schedule.deleteHint', '刪除排程')}
            aria-label={t('schedule.deleteHint', '刪除排程')}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {/* Compact Schedule Time + Skills */}
      <div className="mt-1.5 space-y-1.5 text-[10px] text-slate-400">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono text-amber-400 font-bold bg-amber-950/50 border border-amber-800/40 px-1.5 py-0.5 rounded-md shrink-0">
            ⏰ {task.time}
          </span>
          <span className="truncate">
            {task.repeat === 'daily'
              ? t('schedule.repeatDailyShort', '每天')
              : task.repeat === 'once'
                ? t('schedule.repeatOnceShort', '單次')
                : t('schedule.repeatWorkdaysShort', '工作日')} · {t('schedule.nextRun', '下次')} {formatNextRun(task.nextRunAt)}
          </span>
        </div>

        {task.skillIds && task.skillIds.length > 0 && (() => {
          const resolvedTaskSkills = task.skillIds
            .filter(Boolean)
            .map(id => resolveSkillInfo(id));
          if (resolvedTaskSkills.length === 0) return null;
          const visibleSkills = resolvedTaskSkills.slice(0, 2);
          const extraCount = resolvedTaskSkills.length - visibleSkills.length;
          const fullTooltip = resolvedTaskSkills.map(s => `${s.icon} ${s.name}`).join('、');
          return (
            <div className="flex items-center flex-wrap gap-1 min-w-0 max-w-full" title={fullTooltip}>
              {visibleSkills.map(s => (
                <span
                  key={s.id}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-300/90 border border-emerald-500/25 max-w-full"
                >
                  <span className="shrink-0">{s.icon}</span>
                  <span className="truncate max-w-[96px]">{s.name}</span>
                </span>
              ))}
              {extraCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-slate-800/80 text-slate-400 border border-slate-700/50 font-mono whitespace-nowrap shrink-0">
                  {`+${extraCount}`}
                </span>
              )}
            </div>
          );
        })()}
      </div>

      {/* Clickable Latest Result Summary Preview */}
      {(latestSummary || latestStatus) && (
        <div
          role={latestConvId && onSelectConversation ? 'button' : undefined}
          tabIndex={latestConvId && onSelectConversation ? 0 : undefined}
          onClick={(e) => {
            if (latestConvId && onSelectConversation) {
              e.stopPropagation();
              onSelectConversation(latestConvId, { forceReload: true });
              onCloseDrawer?.();
            }
          }}
          onKeyDown={(e) => {
            if (latestConvId && onSelectConversation && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              e.stopPropagation();
              onSelectConversation(latestConvId, { forceReload: true });
              onCloseDrawer?.();
            }
          }}
          className={`mt-2 px-2.5 py-2 rounded-xl border text-[11px] leading-snug transition-colors ${
            latestStatus === 'failed'
              ? 'bg-rose-950/25 border-rose-800/40 text-rose-200 hover:bg-rose-950/40'
              : 'bg-slate-950/75 border-slate-800/80 text-slate-300 hover:border-slate-700 hover:bg-slate-900/90'
          } ${latestConvId && onSelectConversation ? 'cursor-pointer' : ''}`}
        >
          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 mb-0.5">
            <span className="font-medium">
              {latestStatus === 'failed'
                ? `⚠️ ${t('schedule.statusFailed', '失敗')}`
                : t('schedule.latestSummaryLabel', '最新結果')}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {task.lastRunAt && (
                <span className="font-mono text-slate-500">{formatNextRun(task.lastRunAt)}</span>
              )}
              {latestConvId && onSelectConversation && (
                <span className="text-amber-300/90 font-semibold flex items-center">
                  {t('schedule.viewResult', '查看')}
                  <ChevronRight size={11} />
                </span>
              )}
            </div>
          </div>
          <p className="break-words line-clamp-2 text-slate-200/90">
            {latestSummary || (latestStatus === 'failed' ? '⚠️ 排程執行失敗' : '排程任務已完成')}
          </p>
        </div>
      )}

      {/* Compact Single-Row Footer Actions: Widget Pin & History Toggle */}
      <div className="mt-2 flex items-center justify-between gap-1.5 pt-1.5 border-t border-slate-800/50">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelectForWidget?.(task.id);
          }}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
            isPinnedWidget
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
              : 'bg-slate-800/60 text-slate-400 hover:text-slate-200 border border-slate-700/50'
          }`}
        >
          <Pin size={10} />
          <span>{isPinnedWidget ? t('schedule.widgetPinned', '小工具中') : t('schedule.pinToWidget', '設為小工具')}</span>
        </button>

        {runHistoryList.length > 0 && (
          <button
            type="button"
            onClick={(e) => onToggleHistoryExpanded(task.id, e)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold bg-slate-800/60 text-slate-300 hover:text-white border border-slate-700/50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <History size={10} />
            <span>{t('schedule.historyRecords', '歷史')} ({runHistoryList.length})</span>
            {isHistoryExpanded ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
          </button>
        )}
      </div>

      {/* Expandable Run History List (Dated Records with Delete) */}
      {isHistoryExpanded && runHistoryList.length > 0 && (
        <div
          className="mt-2 pt-2 border-t border-slate-800/60 space-y-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          {runHistoryList.length > 1 && (
            <div className="flex items-center justify-between px-0.5 text-[10px]">
              <span className="text-slate-500">
                {t('schedule.historyRecords', '歷史')} ({runHistoryList.length})
              </span>
              {clearingHistoryTaskId === task.id ? (
                <div className="flex items-center gap-1.5">
                  <span className="text-rose-300">
                    {t('schedule.confirmClearHistory', `清空 ${runHistoryList.length} 筆？`, { count: runHistoryList.length })}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSetClearingHistoryTaskId(null)}
                    className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700 cursor-pointer"
                  >
                    {t('app.cancel', '取消')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onClearTaskHistory(task.id, runHistoryList)}
                    className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-semibold hover:bg-rose-500 cursor-pointer"
                  >
                    {t('app.delete', '刪除')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onSetDeletingHistoryKey(null);
                    onSetClearingHistoryTaskId(task.id);
                  }}
                  className="text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
                >
                  {t('schedule.clearAllHistory', '清空全部')}
                </button>
              )}
            </div>
          )}

          {runHistoryList.map((run, rIdx) => {
            const runConvId = run.conversationId;
            const historyKey = `${task.id}::${run.runId || runConvId || rIdx}`;
            const isConfirmingDel = deletingHistoryKey === historyKey;
            let historyTimeLabel = '';
            if (run.executedAt) {
              const d = new Date(run.executedAt);
              if (!Number.isNaN(d.getTime())) {
                const m = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                const h = String(d.getHours()).padStart(2, '0');
                const min = String(d.getMinutes()).padStart(2, '0');
                historyTimeLabel = `${m}/${day} ${h}:${min}`;
              }
            }
            const displayTitle = historyTimeLabel || run.title || formatScheduleRunTitle(task.name, run.executedAt);
            const isRunFailed = run.status === 'failed';

            if (isConfirmingDel) {
              return (
                <div
                  key={historyKey}
                  className="px-2.5 py-1.5 rounded-xl bg-rose-950/60 border border-rose-800/70 flex items-center justify-between gap-2 text-[10px]"
                >
                  <span className="text-rose-200 font-medium truncate">
                    {t('schedule.confirmDeleteHistory', '確定刪除？')}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSetDeletingHistoryKey(null)}
                      className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                    >
                      {t('app.cancel', '取消')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteHistoryItem(task.id, run)}
                      className="px-2 py-0.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                    >
                      {t('app.delete', '刪除')}
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={historyKey}
                className="flex items-center gap-1 rounded-xl bg-slate-950/80 hover:bg-slate-800/70 border border-slate-800/80 transition-colors pr-1"
              >
                <button
                  type="button"
                  disabled={!runConvId || !onSelectConversation}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (runConvId && onSelectConversation) {
                      onSelectConversation(runConvId, { forceReload: true });
                      onCloseDrawer?.();
                    }
                  }}
                  className="flex-1 min-w-0 text-left px-2.5 py-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1.5 text-[10px]">
                    <span className="font-mono text-slate-300 font-medium truncate">{displayTitle}</span>
                    <span className={isRunFailed ? 'text-rose-400 shrink-0' : 'text-emerald-400 shrink-0'}>
                      {isRunFailed ? '⚠️' : '✅'}
                    </span>
                  </div>
                  {run.summary && (
                    <p className="text-[10px] text-slate-400 truncate mt-0.5">{run.summary}</p>
                  )}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetClearingHistoryTaskId(null);
                    onSetDeletingHistoryKey(historyKey);
                  }}
                  className="p-1.5 text-slate-500 hover:text-rose-400 rounded-lg hover:bg-rose-950/40 transition-colors shrink-0 cursor-pointer"
                  title={t('schedule.deleteHistoryHint', '刪除紀錄')}
                  aria-label={t('schedule.deleteHistoryHint', '刪除紀錄')}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
