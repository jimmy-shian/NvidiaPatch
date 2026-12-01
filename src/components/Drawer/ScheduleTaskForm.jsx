import React, { useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, X, Play, Loader2, ChevronDown, ChevronUp } from 'lucide-react';
import { getSkillDisplayName } from '../Chat/ChatInput';

const PRIORITY_SKILLS_COUNT = 4;

export default function ScheduleTaskForm({
  editingTask,
  name,
  setName,
  prompt,
  setPrompt,
  time,
  setTime,
  repeat,
  setRepeat,
  pinToWidget,
  setPinToWidget,
  includeHistoryContext,
  setIncludeHistoryContext,
  isSaving,
  isSkillsMenuOpen,
  setIsSkillsMenuOpen,
  selectableSkills,
  validSelectedIds,
  resolveSkillInfo,
  toggleSelectedSkill,
  clearSelectedSkills,
  onSave,
  onClose,
  onTestRunNow
}) {
  const { t } = useTranslation();
  const skillsContainerRef = useRef(null);

  useEffect(() => {
    if (!isSkillsMenuOpen || !editingTask) return;

    const handleDocumentClick = (e) => {
      if (skillsContainerRef.current && !skillsContainerRef.current.contains(e.target)) {
        setIsSkillsMenuOpen(false);
      }
    };

    const handleKeyDownEsc = (e) => {
      if (e.key === 'Escape') {
        setIsSkillsMenuOpen(false);
      }
    };

    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('keydown', handleKeyDownEsc);

    return () => {
      document.removeEventListener('click', handleDocumentClick);
      document.removeEventListener('keydown', handleKeyDownEsc);
    };
  }, [isSkillsMenuOpen, editingTask, setIsSkillsMenuOpen]);

  if (!editingTask) return null;

  const isNew = editingTask === 'new';
  const selectedSkillsCount = validSelectedIds.length;

  const modal = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in safe-area-top safe-area-bottom"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-lg bg-[#0f172a] border border-slate-700/80 rounded-3xl shadow-2xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Fixed Modal Header (does not scroll) */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-800 bg-[#111827]">
          <h3 className="text-base sm:text-lg font-bold text-white font-sans tracking-wide truncate">
            {isNew ? t('schedule.addTask', '新增任務') : t('schedule.editTask', '編輯任務')}
          </h3>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
            title={t('app.close', '關閉')}
            aria-label={t('app.close', '關閉')}
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Form with Scrollable Body and Fixed Footer */}
        <form onSubmit={onSave} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                {t('schedule.taskNameLabel', '任務名稱')}
              </label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder={t('schedule.taskNamePlaceholder', '例：晨間運勢')}
                className="w-full bg-black/60 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-emerald-500 transition-colors shadow-inner"
                required
                autoFocus={isNew}
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                {t('schedule.promptLabel', '提示詞')}
              </label>
              <textarea
                value={prompt}
                onChange={e => setPrompt(e.target.value)}
                placeholder={t('schedule.promptPlaceholder', '輸入排程指令...')}
                rows={3}
                className="w-full bg-black/60 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-emerald-500 transition-colors shadow-inner resize-none leading-relaxed"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                  {t('schedule.timeLabel', '執行時間')}
                </label>
                <input
                  type="time"
                  value={time}
                  onChange={e => setTime(e.target.value)}
                  className="w-full bg-black/60 border border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-100 outline-none focus:border-emerald-500 transition-colors font-mono"
                  required
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                  {t('schedule.repeatLabel', '重複頻率')}
                </label>
                <select
                  value={repeat}
                  onChange={e => setRepeat(e.target.value)}
                  className="w-full bg-black/60 border border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-100 outline-none focus:border-emerald-500 transition-colors"
                >
                  <option value="daily">{t('schedule.repeatDaily', '每天')}</option>
                  <option value="weekly:1,2,3,4,5">{t('schedule.repeatWorkdays', '工作日')}</option>
                  <option value="once">{t('schedule.repeatOnce', '僅執行一次')}</option>
                </select>
              </div>
            </div>

            {/* Unified Compact Bound Skills Picker */}
            <div ref={skillsContainerRef} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <label className="text-xs font-semibold text-slate-300 leading-snug">
                    {t('schedule.bindSkillsLabel', '綁定技能')}
                  </label>
                  <span
                    className={`shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap ${
                      selectedSkillsCount > 0
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                        : 'bg-slate-800 text-slate-400 border border-slate-700/60'
                    }`}
                  >
                    {selectedSkillsCount > 0
                      ? t('schedule.skillsBoundCount', `已選 ${selectedSkillsCount}`, { count: selectedSkillsCount })
                      : t('schedule.skillsNone', '未選')}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0 ml-auto">
                  {selectedSkillsCount > 0 && (
                    <button
                      type="button"
                      onClick={clearSelectedSkills}
                      className="px-1.5 py-0.5 text-[11px] text-slate-400 hover:text-rose-400 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {t('schedule.clearShort', '清除')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsSkillsMenuOpen(prev => !prev)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700/80 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>
                      {isSkillsMenuOpen
                        ? t('schedule.skillsPickerClose', '完成')
                        : t('schedule.skillsPickerOpen', '選擇')}
                    </span>
                    {isSkillsMenuOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                </div>
              </div>

              {/* Collapsed Summary Bar (Hidden when Expanded to avoid duplication) */}
              {!isSkillsMenuOpen ? (
                <button
                  type="button"
                  onClick={() => setIsSkillsMenuOpen(true)}
                  className="w-full text-left px-3 py-2 rounded-xl bg-black/50 hover:bg-slate-900/80 border border-slate-700/80 transition-colors cursor-pointer"
                >
                  {selectedSkillsCount === 0 ? (
                    <span className="text-xs text-slate-500">
                      {t('schedule.skillsEmptyHint', '點擊選擇技能…')}
                    </span>
                  ) : (
                    <div className="flex items-center flex-wrap gap-1.5">
                      {validSelectedIds.slice(0, 4).map(id => {
                        const info = resolveSkillInfo(id);
                        return (
                          <span
                            key={id}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 max-w-full"
                          >
                            <span className="shrink-0">{info.icon}</span>
                            <span className="truncate max-w-[200px]">{info.name}</span>
                          </span>
                        );
                      })}
                      {selectedSkillsCount > 4 && (
                        <span className="px-2 py-0.5 rounded-lg text-[11px] font-mono bg-slate-800 text-slate-300 border border-slate-700/60">
                          +{selectedSkillsCount - 4}
                        </span>
                      )}
                    </div>
                  )}
                </button>
              ) : (
                /* Expanded Single-Column Checklist (one skill per row for full readability) */
                <div className="p-2 rounded-2xl bg-slate-950/95 border border-slate-700/90 max-h-64 overflow-y-auto animate-fade-in">
                  <div className="flex flex-col gap-1.5">
                    {selectableSkills.map((skill, index) => {
                      const isChecked = validSelectedIds.includes(skill.id);
                      const isPriority = index < PRIORITY_SKILLS_COUNT;
                      const displayName = getSkillDisplayName(skill);
                      return (
                        <button
                          key={skill.id}
                          type="button"
                          onClick={() => toggleSelectedSkill(skill.id)}
                          className={`w-full min-w-0 flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-left text-xs transition-all border cursor-pointer ${
                            isChecked
                              ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-200 font-semibold'
                              : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:bg-slate-800/70'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span className="text-sm shrink-0">{skill.icon || '⚡'}</span>
                            <span className="break-words leading-snug">{displayName}</span>
                            {isPriority && !isChecked && (
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400/80 shrink-0" />
                            )}
                          </div>
                          <div
                            className={`w-4 h-4 rounded flex items-center justify-center text-[10px] shrink-0 ${
                              isChecked
                                ? 'bg-emerald-500 text-white'
                                : 'border border-slate-600 bg-black/40'
                            }`}
                          >
                            {isChecked ? '✓' : ''}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-900/70 border border-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={pinToWidget}
                onChange={e => setPinToWidget(e.target.checked)}
                className="w-4 h-4 accent-emerald-500 rounded shrink-0"
              />
              <span className="text-xs text-slate-200 font-medium">
                {t('schedule.pinWidgetCheckbox', '同步小工具')}
              </span>
            </label>

            <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-900/70 border border-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeHistoryContext}
                onChange={e => setIncludeHistoryContext(e.target.checked)}
                className="w-4 h-4 accent-emerald-500 rounded shrink-0"
              />
              <span className="text-xs text-slate-200 font-medium">
                {t('schedule.includeHistoryCheckbox', '引用前次摘要')}
              </span>
            </label>
          </div>

          {/* Fixed Modal Action Buttons Footer */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-t border-slate-800 bg-[#0f172a]">
            {!isNew && (
              <button
                type="button"
                onClick={onTestRunNow}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-800/40 text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Play size={13} />
                <span>{t('schedule.testRunNow', '立即測試')}</span>
              </button>
            )}

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
              >
                {t('app.cancel', '取消')}
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs shadow-lg shadow-emerald-950/40 transition-all active:scale-95 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                {isSaving ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>{t('schedule.saving', '儲存中…')}</span>
                  </>
                ) : (
                  <>
                    <Check size={14} />
                    <span>{isNew ? t('schedule.confirmAdd', '確認新增') : t('app.save', '儲存')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== 'undefined' && document.body ? createPortal(modal, document.body) : modal;
}
