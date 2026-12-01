import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  Upload,
  Trash2,
  Edit3,
  RotateCcw,
  X,
  GripVertical,
  ArrowUpDown
} from 'lucide-react';
import MarkdownRenderer from '../shared/MarkdownRenderer';
import {
  moveItem,
  resolveTargetIndex,
  computeAutoScrollDelta
} from './skillDragUtils';

export function stripYamlFrontmatter(markdown) {
  if (!markdown || typeof markdown !== 'string') return '';
  return markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim();
}

function findScrollContainer(element) {
  if (typeof window === 'undefined') return null;
  let node = element?.parentElement || null;
  while (node && node !== document.body && node !== document.documentElement) {
    const overflowY = window.getComputedStyle(node).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

const SKILL_ZH_FALLBACKS = {
  bazi: '八字命理',
  ziwei: '紫微斗數',
  tarot: '經典塔羅',
  qimen: '奇門遁甲',
  liuyao: '六爻納甲',
  jingqian: '文王金錢卦',
  'daily-fortune': '每日運勢',
  dream: '周公解夢',
  naming: '生辰八字取名'
};

export default function SkillsManagerTab({
  skills = [],
  onImportSkill,
  onSaveSkill,
  onDeleteSkill,
  onReorderSkills
}) {
  const { t } = useTranslation();
  const [editingSkill, setEditingSkill] = useState(null);
  const [isCreating, setIsCreating] = useState(false);
  const [importText, setImportText] = useState('');
  const [showImportModal, setShowImportModal] = useState(false);
  const [confirmingSkillId, setConfirmingSkillId] = useState(null);
  const [detailSkill, setDetailSkill] = useState(null);

  // Pointer-based Drag and Drop state
  const [liveSkills, setLiveSkills] = useState(null);
  const [dragOverlay, setDragOverlay] = useState(null);
  const listRef = useRef(null);
  const itemRefs = useRef({});
  const overlayRef = useRef(null);
  const dragSessionRef = useRef(null);
  const suppressClickUntilRef = useRef(0);
  const onReorderSkillsRef = useRef(onReorderSkills);
  onReorderSkillsRef.current = onReorderSkills;

  // Filter out 'meihua' as it has its own dedicated chat
  const displaySkills = skills.filter(s => s.id !== 'meihua');
  const renderedSkills = liveSkills ?? displaySkills;

  const getSkillDisplayNameZh = (skill) => {
    return skill.nameZh || SKILL_ZH_FALLBACKS[skill.id] || skill.name || skill.id;
  };

  const getSkillDisplayNameEn = (skill) => {
    return skill.nameEn || (skill.name !== skill.nameZh ? skill.name : '') || skill.id;
  };

  const cleanupDragSession = () => {
    const session = dragSessionRef.current;
    if (!session) return;
    session.active = false;
    if (session.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(session.rafId);
      session.rafId = null;
    }
    if (typeof window !== 'undefined' && session.listeners) {
      window.removeEventListener('pointermove', session.listeners.onPointerMove);
      window.removeEventListener('pointerup', session.listeners.onPointerUp);
      window.removeEventListener('pointercancel', session.listeners.onPointerCancel);
      window.removeEventListener('touchmove', session.listeners.onTouchMove, { passive: false });
    }
    dragSessionRef.current = null;
  };

  useEffect(() => {
    return () => {
      cleanupDragSession();
    };
  }, []);

  const handleStartEdit = (skill) => {
    setEditingSkill({
      ...skill,
      nameZh: getSkillDisplayNameZh(skill),
      nameEn: getSkillDisplayNameEn(skill),
      rawContent: skill.rawContent || skill.instructions || ''
    });
    setIsCreating(false);
    setConfirmingSkillId(null);
  };

  const handleStartCreate = () => {
    setEditingSkill({
      id: '',
      nameZh: '',
      nameEn: '',
      name: '',
      description: '',
      icon: '⚡',
      toolsRequired: [],
      instructions: '',
      rawContent: ''
    });
    setIsCreating(true);
    setConfirmingSkillId(null);
  };

  const handleSaveEdit = async () => {
    const nameZh = editingSkill.nameZh?.trim() || '';
    const nameEn = editingSkill.nameEn?.trim() || '';
    const rawId = editingSkill.id?.trim() || '';
    const finalId = rawId || (nameEn ? nameEn.toLowerCase().replace(/\s+/g, '-') : '') || `skill_${Date.now()}`;
    const finalName = nameZh || nameEn || finalId;

    if (!finalName) return;

    await onSaveSkill({
      ...editingSkill,
      id: finalId,
      name: finalName,
      nameZh: nameZh || finalName,
      nameEn: nameEn || finalId,
      instructions: editingSkill.rawContent || editingSkill.instructions || ''
    });
    setEditingSkill(null);
    setIsCreating(false);
  };

  const handleConfirmAction = async (skillId, actionType) => {
    setConfirmingSkillId(null);
    if (onDeleteSkill) {
      await onDeleteSkill(skillId);
    }
  };

  const handleImportSubmit = async () => {
    if (!importText.trim()) return;
    await onImportSkill(importText);
    setImportText('');
    setShowImportModal(false);
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = event.target?.result;
      if (typeof content === 'string') {
        await onImportSkill(content, file.name.replace(/\.md$/, ''));
        setShowImportModal(false);
      }
    };
    reader.readAsText(file);
  };

  const evaluateReorder = () => {
    const session = dragSessionRef.current;
    if (!session || !session.active) return;

    const floatingTop = session.pointerY - session.offsetY;
    session.top = floatingTop;
    if (overlayRef.current) {
      overlayRef.current.style.transform = `translate3d(0, ${floatingTop}px, 0) scale(1.02)`;
    }

    const dragCenterY = floatingTop + session.height / 2;
    const itemRects = session.list.map((item) => {
      const el = itemRefs.current[item.id];
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    });

    const targetIndex = resolveTargetIndex(session.currentIndex, dragCenterY, itemRects);
    if (targetIndex !== session.currentIndex) {
      session.list = moveItem(session.list, session.currentIndex, targetIndex);
      session.currentIndex = targetIndex;
      setLiveSkills(session.list);
      setDragOverlay((prev) =>
        prev ? { ...prev, rankIndex: targetIndex, top: floatingTop } : prev
      );
    }
  };

  const handleGripPointerDown = (index, skill, e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.preventDefault();
    e.stopPropagation();

    cleanupDragSession();
    setConfirmingSkillId(null);

    const cardEl = itemRefs.current[skill.id] || e.currentTarget.closest('[data-skill-card]');
    if (!cardEl) return;

    const cardRect = cardEl.getBoundingClientRect();
    const scrollContainer = findScrollContainer(listRef.current);
    const initialList = displaySkills.slice();

    const finishDrag = async (commit) => {
      const activeSession = dragSessionRef.current;
      if (!activeSession) return;
      const { initialIndex, currentIndex, list: finalOrder } = activeSession;

      cleanupDragSession();
      setDragOverlay(null);
      suppressClickUntilRef.current = Date.now() + 200;

      if (commit && currentIndex !== initialIndex) {
        try {
          if (onReorderSkillsRef.current) {
            await onReorderSkillsRef.current(finalOrder.map((s) => s.id));
          }
        } finally {
          if (!dragSessionRef.current) {
            setLiveSkills(null);
          }
        }
      } else {
        setLiveSkills(null);
      }
    };

    const onPointerMove = (moveEvent) => {
      const activeSession = dragSessionRef.current;
      if (!activeSession || !activeSession.active) return;
      if (moveEvent.pointerId !== activeSession.pointerId) return;
      if (moveEvent.cancelable) moveEvent.preventDefault();

      activeSession.pointerY = moveEvent.clientY;
      evaluateReorder();
    };

    const onPointerUp = (upEvent) => {
      const activeSession = dragSessionRef.current;
      if (!activeSession || upEvent.pointerId !== activeSession.pointerId) return;
      finishDrag(true);
    };

    const onPointerCancel = (cancelEvent) => {
      const activeSession = dragSessionRef.current;
      if (!activeSession || cancelEvent.pointerId !== activeSession.pointerId) return;
      finishDrag(false);
    };

    const onTouchMove = (touchEvent) => {
      if (dragSessionRef.current?.active && touchEvent.cancelable) {
        touchEvent.preventDefault();
      }
    };

    const session = {
      pointerId: e.pointerId,
      skillId: skill.id,
      skill,
      initialIndex: index,
      currentIndex: index,
      list: initialList,
      left: cardRect.left,
      width: cardRect.width,
      height: cardRect.height,
      top: cardRect.top,
      offsetY: e.clientY - cardRect.top,
      pointerY: e.clientY,
      scrollContainer,
      rafId: null,
      active: true,
      listeners: {
        onPointerMove,
        onPointerUp,
        onPointerCancel,
        onTouchMove
      }
    };

    dragSessionRef.current = session;
    setLiveSkills(initialList);
    setDragOverlay({
      skill,
      rankIndex: index,
      left: cardRect.left,
      width: cardRect.width,
      height: cardRect.height,
      top: cardRect.top
    });

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('touchmove', onTouchMove, { passive: false });

    const autoScrollStep = () => {
      const activeSession = dragSessionRef.current;
      if (!activeSession || !activeSession.active) return;

      const container = activeSession.scrollContainer;
      if (container) {
        const containerRect = container.getBoundingClientRect();
        const delta = computeAutoScrollDelta(activeSession.pointerY, containerRect, 56, 12);
        if (delta !== 0) {
          const prevScrollTop = container.scrollTop;
          container.scrollTop += delta;
          if (container.scrollTop !== prevScrollTop) {
            evaluateReorder();
          }
        }
      }

      activeSession.rafId = requestAnimationFrame(autoScrollStep);
    };

    if (typeof requestAnimationFrame === 'function') {
      session.rafId = requestAnimationFrame(autoScrollStep);
    }
  };

  const renderSkillBadgesAndTitle = (skill, rankIndex) => {
    const displayNameZh = getSkillDisplayNameZh(skill);
    const displayNameEn = getSkillDisplayNameEn(skill);
    return (
      <>
        <span className="text-xl shrink-0">{skill.icon || '⚡'}</span>
        <div className="min-w-0 flex-1 space-y-0.5">
          {/* Line 1: Chinese Name + Tags */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-bold text-white text-xs sm:text-sm truncate">{displayNameZh}</span>
            {rankIndex < 4 && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 text-[9px] font-sans font-medium shrink-0">
                {t('settings.skills.priorityTag', '優先')}
              </span>
            )}
            {skill.isBuiltin && !skill.isOverridden && (
              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px] font-mono shrink-0">
                {t('settings.skills.builtinTag', '內建')}
              </span>
            )}
            {skill.isOverridden && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 text-[10px] font-mono border border-amber-500/30 shrink-0">
                {t('settings.skills.overriddenTag', '已覆寫')}
              </span>
            )}
            {skill.isCustom && !skill.isBuiltin && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 text-[10px] font-mono border border-emerald-500/30 shrink-0">
                {t('settings.skills.customTag', '自訂')}
              </span>
            )}
          </div>
          {/* Line 2: English ID */}
          {displayNameEn && (
            <div className="text-[11px] font-mono text-slate-400 leading-tight truncate">
              {displayNameEn}
            </div>
          )}
        </div>
      </>
    );
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="flex items-center justify-between gap-2 flex-nowrap">
        <h4 className="text-sm font-bold text-white truncate min-w-0">
          {t('settings.skills.title', '技能管理')}
        </h4>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setShowImportModal(true)}
            className="flex items-center gap-1 py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 transition-colors shrink-0 whitespace-nowrap"
          >
            <Upload size={12} />
            <span>{t('settings.skills.import', '匯入')}</span>
          </button>
          <button
            onClick={handleStartCreate}
            className="flex items-center gap-1 py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors shrink-0 whitespace-nowrap"
          >
            <Plus size={13} />
            <span>{t('settings.skills.create', '新增技能')}</span>
          </button>
        </div>
      </div>

      {/* Display Order Guidance Box */}
      <div className="p-3 bg-slate-900/60 border border-slate-800 rounded-xl space-y-1 text-slate-300">
        <div className="flex items-center gap-1.5 font-semibold text-white">
          <ArrowUpDown size={13} className="text-emerald-400" />
          <span>{t('settings.skills.orderTitle', '排序設定')}</span>
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          <GripVertical size={11} className="inline text-slate-400 mr-1" />
          {t('settings.skills.orderDesc', '拖曳圖示調整順序，前 4 項顯示為優先技能。')}
        </p>
      </div>

      {/* Skills List with Pointer Drag & Drop and Bilingual Layout */}
      <div ref={listRef} className="space-y-1.5 pb-4">
        {renderedSkills.map((skill, index) => {
          const isBeingDragged = dragOverlay?.skill?.id === skill.id;

          return (
            <div
              key={skill.id}
              data-skill-card={skill.id}
              ref={(el) => {
                if (el) {
                  itemRefs.current[skill.id] = el;
                } else {
                  delete itemRefs.current[skill.id];
                }
              }}
              className="relative"
            >
              <div
                onClick={() => {
                  if (Date.now() < suppressClickUntilRef.current || dragSessionRef.current) return;
                  setDetailSkill(skill);
                }}
                style={isBeingDragged ? { height: `${dragOverlay.height}px` } : undefined}
                className={`p-3 border rounded-xl flex flex-col gap-2 transition-all duration-150 ${
                  isBeingDragged
                    ? 'border-dashed border-emerald-500/50 bg-emerald-950/15 opacity-45'
                    : `bg-slate-900/90 cursor-pointer hover:bg-slate-800/80 ${
                        index < 4
                          ? 'border-emerald-500/30 shadow-sm'
                          : 'border-slate-800'
                      }`
                }`}
              >
                <div className={`flex items-center justify-between gap-2 ${isBeingDragged ? 'opacity-0 select-none' : ''}`}>
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {/* Drag Handle + Priority Rank Badge */}
                    <div className="flex items-center gap-1 shrink-0">
                      <div
                        data-no-tab-swipe="true"
                        style={{ touchAction: 'none' }}
                        onClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) => handleGripPointerDown(index, skill, e)}
                        className="touch-none select-none cursor-grab active:cursor-grabbing text-slate-500 hover:text-slate-300 p-1.5 -ml-1 rounded inline-flex items-center justify-center"
                        title={t('settings.skills.dragHint', '拖曳調整順序')}
                      >
                        <GripVertical size={15} />
                      </div>
                      <div
                        className={`w-5 h-5 rounded-lg flex items-center justify-center font-mono font-bold text-[10px] shrink-0 ${
                          index < 4
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {index + 1}
                      </div>
                    </div>

                    {/* Icon + Bilingual Title + Tags */}
                    {renderSkillBadgesAndTitle(skill, index)}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                    <button
                      onClick={() => handleStartEdit(skill)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                      title={t('settings.skills.edit', '編輯技能')}
                    >
                      <Edit3 size={14} />
                    </button>

                    {skill.isOverridden && (
                      <button
                        onClick={() => setConfirmingSkillId(prev => prev === skill.id ? null : skill.id)}
                        className="p-1.5 rounded-lg text-amber-400 hover:text-amber-300 hover:bg-amber-950/40 transition-colors"
                        title={t('settings.skills.restore', '還原預設')}
                      >
                        <RotateCcw size={14} />
                      </button>
                    )}

                    {skill.isCustom && !skill.isBuiltin && (
                      <button
                        onClick={() => setConfirmingSkillId(prev => prev === skill.id ? null : skill.id)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors"
                        title={t('settings.skills.delete', '刪除技能')}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Full-width confirmation bar below card header */}
                {!isBeingDragged && confirmingSkillId === skill.id && skill.isOverridden && (
                  <div className="mt-1 pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 bg-amber-950/50 border border-amber-500/40 rounded-lg px-2.5 py-1.5 animate-fade-in">
                    <span className="text-[11px] text-amber-300 font-medium">{t('settings.skills.confirmRestore', '還原？')}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => handleConfirmAction(skill.id, 'restore')}
                        className="px-2 py-0.5 rounded bg-amber-500 text-black text-[11px] font-bold hover:bg-amber-400"
                      >
                        {t('app.confirm', '確定')}
                      </button>
                      <button
                        onClick={() => setConfirmingSkillId(null)}
                        className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 hover:text-white text-[11px]"
                      >
                        {t('app.cancel', '取消')}
                      </button>
                    </div>
                  </div>
                )}

                {!isBeingDragged && confirmingSkillId === skill.id && skill.isCustom && !skill.isBuiltin && (
                  <div className="mt-1 pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 bg-rose-950/60 border border-rose-500/40 rounded-lg px-2.5 py-1.5 animate-fade-in">
                    <span className="text-[11px] text-rose-300 font-medium">{t('app.confirmDeleteShort', '確定刪除？')}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => handleConfirmAction(skill.id, 'delete')}
                        className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold hover:bg-rose-500"
                      >
                        {t('app.confirm', '確定')}
                      </button>
                      <button
                        onClick={() => setConfirmingSkillId(null)}
                        className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 hover:text-white text-[11px]"
                      >
                        {t('app.cancel', '取消')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Floating Drag Preview Portal */}
      {dragOverlay && (() => {
        const floatingTop = dragSessionRef.current?.top ?? dragOverlay.top;
        const overlayCard = (
          <div
            ref={overlayRef}
            style={{
              left: `${dragOverlay.left}px`,
              width: `${dragOverlay.width}px`,
              transform: `translate3d(0, ${floatingTop}px, 0) scale(1.02)`,
              willChange: 'transform'
            }}
            className="fixed top-0 z-[100] pointer-events-none p-3 border border-emerald-400 rounded-xl bg-slate-800/95 shadow-2xl ring-2 ring-emerald-400/35 flex flex-col gap-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <div className="flex items-center gap-1 shrink-0">
                  <div className="text-emerald-300 p-1.5 -ml-1 rounded inline-flex items-center justify-center">
                    <GripVertical size={15} />
                  </div>
                  <div
                    className={`w-5 h-5 rounded-lg flex items-center justify-center font-mono font-bold text-[10px] shrink-0 ${
                      dragOverlay.rankIndex < 4
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {dragOverlay.rankIndex + 1}
                  </div>
                </div>
                {renderSkillBadgesAndTitle(dragOverlay.skill, dragOverlay.rankIndex)}
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' && document.body
          ? createPortal(overlayCard, document.body)
          : overlayCard;
      })()}

      {/* Edit / Create Skill Modal with Bilingual Input Fields */}
      {editingSkill && (() => {
        const modal = (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
            <div className="w-full max-w-md bg-[#111827] border border-slate-700 rounded-2xl p-4 flex flex-col gap-3 shadow-2xl max-h-[85vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h4 className="font-bold text-white text-sm">
                  {isCreating ? t('settings.skills.create', '新增技能') : `${t('settings.skills.edit', '編輯技能')}: ${editingSkill.nameZh || editingSkill.name}`}
                </h4>
                <button onClick={() => setEditingSkill(null)} className="text-slate-400 hover:text-white">
                  <X size={16} />
                </button>
              </div>

              {/* Bilingual Name Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold flex items-center gap-1">
                    <span>{t('settings.skills.nameZh', '中文名稱')}</span>
                    <span className="text-[10px] text-emerald-400 font-normal">{t('settings.skills.nameZhHint', '（優先顯示）')}</span>
                  </label>
                  <input
                    type="text"
                    placeholder={t('settings.skills.nameZhPlaceholder', '例如：每日運勢大師')}
                    value={editingSkill.nameZh || ''}
                    onChange={e => setEditingSkill({ ...editingSkill, nameZh: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold flex items-center gap-1">
                    <span>{t('settings.skills.nameEn', '英文 ID')}</span>
                    <span className="text-[10px] text-slate-400 font-normal">{t('settings.skills.nameEnHint', '（識別碼）')}</span>
                  </label>
                  <input
                    type="text"
                    placeholder={t('settings.skills.nameEnPlaceholder', '例如：daily-fortune-master')}
                    value={editingSkill.nameEn || editingSkill.id || ''}
                    onChange={e => setEditingSkill({ ...editingSkill, nameEn: e.target.value, id: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none font-mono text-xs"
                  />
                </div>
              </div>

              {/* Icon & Description */}
              <div className="space-y-1">
                <label className="text-slate-300 font-semibold">{t('settings.skills.skillDescription', '技能說明')}</label>
                <input
                  type="text"
                  placeholder={t('settings.skills.skillDescPlaceholder', '簡述此技能的用途')}
                  value={editingSkill.description || ''}
                  onChange={e => setEditingSkill({ ...editingSkill, description: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none"
                />
              </div>

              {/* Prompt / Markdown Content */}
              <div className="space-y-1">
                <label className="text-slate-300 font-semibold">{t('settings.skills.skillContent', '系統提示詞 (Markdown)')}</label>
                <textarea
                  rows={8}
                  value={editingSkill.rawContent || editingSkill.instructions || ''}
                  onChange={e => setEditingSkill({ ...editingSkill, rawContent: e.target.value, instructions: e.target.value })}
                  placeholder={t('settings.skills.skillContentPlaceholder', '輸入系統提示詞...')}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2.5 text-white font-mono text-[11px] outline-none resize-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  onClick={() => setEditingSkill(null)}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-300 font-medium hover:bg-slate-700 transition-colors"
                >
                  {t('app.cancel', '取消')}
                </button>
                <button
                  onClick={handleSaveEdit}
                  className="px-4 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-semibold transition-colors"
                >
                  {t('app.save', '儲存')}
                </button>
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' && document.body ? createPortal(modal, document.body) : modal;
      })()}

      {/* Import Modal */}
      {showImportModal && (() => {
        const modal = (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
            <div className="w-full max-w-md bg-[#111827] border border-slate-700 rounded-2xl p-4 flex flex-col gap-3 shadow-2xl max-h-[85vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h4 className="font-bold text-white text-sm">{t('settings.skills.import', '匯入技能')}</h4>
                <button onClick={() => setShowImportModal(false)} className="text-slate-400 hover:text-white">
                  <X size={16} />
                </button>
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">{t('settings.skills.uploadMd', '上傳 .md 檔案')}</label>
                <input
                  type="file"
                  accept=".md,.txt"
                  onChange={handleFileUpload}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2 text-slate-300 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-emerald-600 file:text-white file:text-xs"
                />
              </div>

              <div className="text-center text-slate-500 text-[11px]">{t('settings.skills.or', '或')}</div>

              <div className="space-y-1">
                <label className="text-slate-300 font-semibold">{t('settings.skills.pasteMd', '貼上 Markdown 內容')}</label>
                <textarea
                  rows={6}
                  value={importText}
                  onChange={e => setImportText(e.target.value)}
                  placeholder="---\nname: my-skill\nname_zh: 我的自訂技能\ndescription: ...\n---\n# Instructions..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2 text-white font-mono text-[11px] outline-none resize-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  onClick={() => setShowImportModal(false)}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-300 font-medium hover:bg-slate-700 transition-colors"
                >
                  {t('app.cancel', '取消')}
                </button>
                <button
                  onClick={handleImportSubmit}
                  disabled={!importText.trim()}
                  className="px-4 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-semibold disabled:opacity-40 transition-colors"
                >
                  {t('settings.skills.import', '匯入')}
                </button>
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' && document.body ? createPortal(modal, document.body) : modal;
      })()}

      {/* Detail / Model Card Modal */}
      {detailSkill && (() => {
        const mdContent = stripYamlFrontmatter(detailSkill.instructions || detailSkill.rawContent || '');
        const modal = (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
            onClick={() => setDetailSkill(null)}
          >
            <div
              className="w-full max-w-lg bg-[#0f172a] border border-slate-700 rounded-2xl flex flex-col shadow-2xl max-h-[85vh] overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xl">{detailSkill.icon || '⚡'}</span>
                  <div className="min-w-0">
                    <h4 className="font-bold text-white text-sm truncate">
                      {getSkillDisplayNameZh(detailSkill)}
                    </h4>
                    {getSkillDisplayNameEn(detailSkill) && (
                      <div className="text-[11px] font-mono text-slate-400 truncate">{getSkillDisplayNameEn(detailSkill)}</div>
                    )}
                  </div>
                </div>
                <button onClick={() => setDetailSkill(null)} className="text-slate-400 hover:text-white shrink-0 ml-2">
                  <X size={16} />
                </button>
              </div>

              {/* Unified Scrollable Body: Description + Markdown Content */}
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
                {detailSkill.description && (
                  <div className="px-4 py-2.5 bg-slate-800/40 border-b border-slate-800 text-slate-300 text-xs leading-relaxed break-words">
                    {detailSkill.description}
                  </div>
                )}

                {mdContent ? (
                  <div className="px-4 py-3 min-w-0 max-w-full overflow-x-hidden">
                    <MarkdownRenderer content={mdContent} className="text-[13px] text-slate-200" />
                  </div>
                ) : (
                  <div className="px-4 py-6 text-center text-slate-500 text-xs">
                    {t('settings.skills.noContent', '尚無說明內容')}
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="flex justify-end gap-2 px-4 py-3 border-t border-slate-800 shrink-0">
                <button
                  onClick={() => { setDetailSkill(null); handleStartEdit(detailSkill); }}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-800 text-slate-300 font-medium hover:bg-slate-700 transition-colors text-xs"
                >
                  <Edit3 size={12} />
                  {t('settings.skills.edit', '編輯技能')}
                </button>
                <button
                  onClick={() => setDetailSkill(null)}
                  className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition-colors text-xs"
                >
                  {t('app.close', '關閉')}
                </button>
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' && document.body ? createPortal(modal, document.body) : modal;
      })()}
    </div>
  );
}
