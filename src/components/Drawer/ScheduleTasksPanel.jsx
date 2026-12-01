import React, { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Clock, Plus } from 'lucide-react';
import { useScheduledTasks } from '../../hooks/useScheduledTasks';
import { getSkillDisplayName } from '../Chat/ChatInput';
import { formatScheduleRunTitle } from '../../core/schedule/scheduleEngine';
import ScheduleTaskCard from './ScheduleTaskCard';
import ScheduleTaskForm from './ScheduleTaskForm';

export default function ScheduleTasksPanel({
  providerConfigs,
  skills = [],
  currentProviderId,
  currentModelId,
  scheduledTasks: passedScheduledTasks,
  conversations = [],
  currentConversationId = null,
  onSelectConversation,
  onDeleteConversation,
  onCloseDrawer,
  highlightedTaskId = null
}) {
  const { t } = useTranslation();

  // Use passed scheduledTasks from App root if provided, otherwise fallback to local hook
  const localScheduledTasks = useScheduledTasks({
    providerConfigs,
    skills,
    isReady: !passedScheduledTasks
  });
  const {
    tasks,
    selectedWidgetTaskId,
    selectTaskForWidget,
    saveTask,
    deleteTask,
    toggleTask,
    executeTaskNow,
    deleteRunHistory,
    clearRunHistory
  } = passedScheduledTasks || localScheduledTasks;

  const [editingTask, setEditingTask] = useState(null); // 'new' | taskId | null
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [time, setTime] = useState('08:00');
  const [repeat, setRepeat] = useState('daily');
  const [selectedSkills, setSelectedSkills] = useState(['daily-fortune']);
  const [pinToWidget, setPinToWidget] = useState(true);
  const [includeHistoryContext, setIncludeHistoryContext] = useState(false);
  const [expandedHistoryTaskIds, setExpandedHistoryTaskIds] = useState({});
  const [deletingTaskId, setDeletingTaskId] = useState(null);
  const [deletingHistoryKey, setDeletingHistoryKey] = useState(null);
  const [clearingHistoryTaskId, setClearingHistoryTaskId] = useState(null);
  const [executingTaskId, setExecutingTaskId] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSkillsMenuOpen, setIsSkillsMenuOpen] = useState(false);

  const effectiveWidgetTaskId = selectedWidgetTaskId || tasks[0]?.id || null;

  const selectableSkills = useMemo(
    () => (skills || []).filter(s => s && s.id !== 'meihua'),
    [skills]
  );

  const skillById = useMemo(() => {
    const map = new Map();
    for (const s of skills || []) {
      if (s?.id) map.set(s.id, s);
    }
    return map;
  }, [skills]);

  const resolveSkillInfo = (skillId) => {
    const found = skillById.get(skillId);
    if (found) {
      return {
        id: found.id,
        icon: found.icon || '⚡',
        name: getSkillDisplayName(found)
      };
    }
    return {
      id: skillId,
      icon: '⚡',
      name: getSkillDisplayName({ id: skillId })
    };
  };

  const validSelectedIds = useMemo(
    () => (selectedSkills || []).filter(id => id && id !== 'meihua'),
    [selectedSkills]
  );

  const toggleSelectedSkill = (skillId) => {
    setSelectedSkills(prev =>
      prev.includes(skillId) ? prev.filter(x => x !== skillId) : [...prev, skillId]
    );
  };

  const clearSelectedSkills = () => {
    setSelectedSkills([]);
  };

  const toggleHistoryExpanded = (taskId, e) => {
    e?.stopPropagation?.();
    setExpandedHistoryTaskIds(prev => ({
      ...prev,
      [taskId]: !prev[taskId]
    }));
  };

  const getMergedRunHistory = (task) => {
    const historyList = Array.isArray(task.runHistory) ? [...task.runHistory] : [];
    const seenConvIds = new Set(historyList.map(r => r?.conversationId).filter(Boolean));
    const seenRunIds = new Set(historyList.map(r => r?.runId).filter(Boolean));

    for (const conv of conversations) {
      if (!conv) continue;
      const belongsToTask =
        conv.scheduleId === task.id ||
        conv.taskId === task.id ||
        (task.conversationId && conv.id === task.conversationId);
      if (!belongsToTask) continue;
      if (seenConvIds.has(conv.id)) continue;
      if (conv.runId && seenRunIds.has(conv.runId)) continue;

      const execTime = conv.executedAt || conv.createdAt || conv.updatedAt || Date.now();
      historyList.push({
        scheduleId: task.id,
        runId: conv.runId || `legacy_${conv.id}`,
        conversationId: conv.id,
        title: conv.historyTitle || formatScheduleRunTitle(task.name, execTime),
        executedAt: execTime,
        completedAt: conv.completedAt || conv.updatedAt || execTime,
        status: conv.status || 'success',
        summary: conv.summary || ''
      });
      seenConvIds.add(conv.id);
    }

    return historyList.sort((a, b) => (b.executedAt || 0) - (a.executedAt || 0));
  };

  const handleOpenNew = () => {
    setEditingTask('new');
    setName(t('schedule.defaultTaskName', '晨間每日運勢'));
    setPrompt(t('schedule.defaultTaskPrompt', '分析今日吉凶與出行建議。'));
    setTime('07:30');
    setRepeat('daily');
    setSelectedSkills(['daily-fortune']);
    setPinToWidget(true);
    setIncludeHistoryContext(false);
    setIsSkillsMenuOpen(false);
  };

  const handleOpenEdit = (task) => {
    if (!task) return;
    setEditingTask(task.id);
    setName(task.name || '');
    setPrompt(task.prompt || '');
    setTime(task.time || '08:00');
    setRepeat(task.repeat || 'daily');
    setSelectedSkills(
      Array.isArray(task.skillIds)
        ? task.skillIds.filter(id => id && id !== 'meihua')
        : ['daily-fortune']
    );
    setPinToWidget(effectiveWidgetTaskId === task.id);
    setIncludeHistoryContext(Boolean(task.includeHistoryContext));
    setIsSkillsMenuOpen(false);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!name.trim() || !prompt.trim() || isSaving) return;

    try {
      setIsSaving(true);
      await saveTask({
        id: editingTask === 'new' ? null : editingTask,
        name: name.trim(),
        prompt: prompt.trim(),
        time,
        repeat,
        skillIds: validSelectedIds,
        providerId: currentProviderId || 'nvidia',
        modelId: currentModelId || '',
        pinToWidget,
        includeHistoryContext
      });
      setIsSkillsMenuOpen(false);
      setEditingTask(null);
    } catch (err) {
      console.warn('Save scheduled task error:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleManualRun = async (task, e) => {
    e?.stopPropagation?.();
    if (executingTaskId || !executeTaskNow) return;
    try {
      setExecutingTaskId(task.id);
      await executeTaskNow(task);
    } catch (err) {
      console.warn('Manual run task error:', err);
    } finally {
      setExecutingTaskId(null);
    }
  };

  const handleDeleteHistoryItem = async (taskId, run) => {
    if (!deleteRunHistory) return;
    try {
      await deleteRunHistory(taskId, {
        runId: run?.runId || null,
        conversationId: run?.conversationId || null
      });
      if (run?.conversationId && currentConversationId === run.conversationId) {
        onDeleteConversation?.(run.conversationId);
      }
    } catch (err) {
      console.warn('Delete schedule run history error:', err);
    } finally {
      setDeletingHistoryKey(null);
    }
  };

  const handleClearTaskHistory = async (taskId, runList = []) => {
    if (!clearRunHistory) return;
    try {
      const affectedCurrent = currentConversationId && runList.some(r => r?.conversationId === currentConversationId);
      await clearRunHistory(taskId);
      if (affectedCurrent) {
        onDeleteConversation?.(currentConversationId);
      }
    } catch (err) {
      console.warn('Clear schedule run history error:', err);
    } finally {
      setClearingHistoryTaskId(null);
      setDeletingHistoryKey(null);
    }
  };

  const formatNextRun = (timestamp) => {
    if (!timestamp) return t('schedule.unscheduled', '未排程');
    const d = new Date(timestamp);
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const h = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${m}/${day} ${h}:${min}`;
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto px-3.5 py-2.5 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-800">
        <div className="flex items-center gap-1.5 text-slate-300 font-semibold whitespace-nowrap shrink-0">
          <Clock size={14} className="text-amber-400 shrink-0" />
          <span>{t('schedule.title', '排程任務')}</span>
        </div>
        <button
          type="button"
          onClick={handleOpenNew}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs shadow-md transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus size={13} className="shrink-0" />
          <span>{t('schedule.addTask', '新增任務')}</span>
        </button>
      </div>

      {/* Task List */}
      <div className="space-y-2">
        {tasks.length === 0 ? (
          <div className="text-center py-8 px-2 text-slate-500 space-y-2">
            <Clock size={28} className="mx-auto text-slate-600 mb-1 animate-pulse" />
            <p className="font-semibold text-slate-300 text-xs">{t('schedule.emptyTitle', '尚無排程任務')}</p>
            <p className="text-xs text-slate-400 leading-relaxed text-pretty mx-auto">
              {t('schedule.emptyDesc', '設定時間自動執行 AI 分析並推播通知。')}
            </p>
          </div>
        ) : (
          tasks.map(task => (
            <ScheduleTaskCard
              key={task.id}
              task={task}
              isDeleting={deletingTaskId === task.id}
              isTaskRunning={executingTaskId === task.id}
              isPinnedWidget={effectiveWidgetTaskId === task.id}
              isHighlighted={highlightedTaskId === task.id}
              runHistoryList={getMergedRunHistory(task)}
              isHistoryExpanded={Boolean(expandedHistoryTaskIds[task.id])}
              deletingHistoryKey={deletingHistoryKey}
              clearingHistoryTaskId={clearingHistoryTaskId}
              resolveSkillInfo={resolveSkillInfo}
              formatNextRun={formatNextRun}
              onOpenEdit={handleOpenEdit}
              onManualRun={handleManualRun}
              onToggleTask={toggleTask}
              onStartDeleteTask={setDeletingTaskId}
              onCancelDeleteTask={() => setDeletingTaskId(null)}
              onConfirmDeleteTask={async (taskId) => {
                await deleteTask(taskId);
                setDeletingTaskId(null);
              }}
              onSelectForWidget={selectTaskForWidget}
              onToggleHistoryExpanded={toggleHistoryExpanded}
              onSelectConversation={onSelectConversation}
              onCloseDrawer={onCloseDrawer}
              onSetDeletingHistoryKey={setDeletingHistoryKey}
              onSetClearingHistoryTaskId={setClearingHistoryTaskId}
              onDeleteHistoryItem={handleDeleteHistoryItem}
              onClearTaskHistory={handleClearTaskHistory}
            />
          ))
        )}
      </div>

      {/* Enlarged Centered Modal Dialog for Task Creation & Editing */}
      <ScheduleTaskForm
        editingTask={editingTask}
        name={name}
        setName={setName}
        prompt={prompt}
        setPrompt={setPrompt}
        time={time}
        setTime={setTime}
        repeat={repeat}
        setRepeat={setRepeat}
        pinToWidget={pinToWidget}
        setPinToWidget={setPinToWidget}
        includeHistoryContext={includeHistoryContext}
        setIncludeHistoryContext={setIncludeHistoryContext}
        isSaving={isSaving}
        isSkillsMenuOpen={isSkillsMenuOpen}
        setIsSkillsMenuOpen={setIsSkillsMenuOpen}
        selectableSkills={selectableSkills}
        validSelectedIds={validSelectedIds}
        resolveSkillInfo={resolveSkillInfo}
        toggleSelectedSkill={toggleSelectedSkill}
        clearSelectedSkills={clearSelectedSkills}
        onSave={handleSave}
        onClose={() => setEditingTask(null)}
        onTestRunNow={() => {
          const taskToRun = tasks.find(t => t.id === editingTask);
          if (taskToRun) {
            handleManualRun(taskToRun);
            setEditingTask(null);
          }
        }}
      />
    </div>
  );
}
