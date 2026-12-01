import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, MessageSquare, Trash2, Edit2, Check, X, Search, Settings, AlertTriangle, Clock } from 'lucide-react';
import ScheduleTasksPanel from './ScheduleTasksPanel';
import { isScheduleConversation } from '../../core/schedule/scheduleEngine';

export default function HistoryDrawer({
  isOpen,
  onClose,
  conversations = [],
  currentConversationId,
  onSelectConversation,
  onNewChat,
  onNewMeihuaChat,
  onRenameConversation,
  onDeleteConversation,
  onOpenSettings,
  providerConfigs,
  skills,
  currentProviderId,
  currentModelId,
  scheduledTasks,
  drawerTab: externalTab = null,
  onDrawerTabChange = null,
  highlightedTaskId = null
}) {
  const { t } = useTranslation();
  const [internalTab, setInternalTab] = useState('chats');
  const drawerTab = externalTab || internalTab;
  const setDrawerTab = onDrawerTabChange || setInternalTab;
  const [searchQuery, setSearchQuery] = useState('');
  const [editingConvId, setEditingConvId] = useState(null);
  const [editTitleText, setEditTitleText] = useState('');
  const [deletingConvId, setDeletingConvId] = useState(null);

  if (!isOpen) return null;

  const filtered = conversations.filter(c =>
    !isScheduleConversation(c) &&
    (c.title || t('app.newChat', '新對話')).toLowerCase().includes(searchQuery.toLowerCase())
  );

  const startRename = (conv, e) => {
    e.stopPropagation();
    setEditingConvId(conv.id);
    setEditTitleText(conv.title || t('app.newChat', '新對話'));
  };

  const saveRename = (convId, e) => {
    e?.stopPropagation();
    if (editTitleText.trim()) {
      onRenameConversation?.(convId, editTitleText.trim());
    }
    setEditingConvId(null);
  };

  const cancelRename = (e) => {
    e?.stopPropagation();
    setEditingConvId(null);
  };

  const confirmDelete = (convId, e) => {
    e.stopPropagation();
    setDeletingConvId(convId);
  };

  const executeDelete = (convId, e) => {
    e.stopPropagation();
    onDeleteConversation(convId);
    setDeletingConvId(null);
  };

  const cancelDelete = (e) => {
    e.stopPropagation();
    setDeletingConvId(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex">
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
      />

      {/* Drawer panel */}
      <div className="relative w-[86%] max-w-[330px] bg-[#0e1420] border-r border-slate-800/90 h-full flex flex-col z-10 shadow-2xl safe-area-top safe-area-bottom">
        {/* Header */}
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 font-bold text-sm">
              N
            </div>
            <span className="font-bold text-white text-sm font-sans tracking-wide">
              NvidiaPatch Chat
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X size={18} />
          </button>
        </div>

        {/* Navigation Tabs: Chats vs Scheduled Tasks */}
        <div className="flex border-b border-slate-800 bg-slate-950/60 p-1 mx-3 mt-2 rounded-xl">
          <button
            type="button"
            onClick={() => setDrawerTab('chats')}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors ${
              drawerTab === 'chats'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MessageSquare size={13} />
            <span>{t('drawer.chatHistory', '對話歷史')}</span>
          </button>
          <button
            type="button"
            onClick={() => setDrawerTab('schedule')}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors ${
              drawerTab === 'schedule'
                ? 'bg-slate-800 text-amber-300 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Clock size={13} className={drawerTab === 'schedule' ? "text-amber-400" : ""} />
            <span>{t('drawer.scheduleTasks', '任務排程')}</span>
          </button>
        </div>

        {drawerTab === 'schedule' ? (
          <ScheduleTasksPanel
            providerConfigs={providerConfigs}
            skills={skills}
            currentProviderId={currentProviderId}
            currentModelId={currentModelId}
            scheduledTasks={scheduledTasks}
            conversations={conversations}
            currentConversationId={currentConversationId}
            onSelectConversation={onSelectConversation}
            onDeleteConversation={onDeleteConversation}
            onCloseDrawer={onClose}
            highlightedTaskId={highlightedTaskId}
          />
        ) : (
          <>
            {/* New Chat Button */}
            <div className="p-3">
              <button
                onClick={() => {
                  onNewChat();
                  onClose();
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-semibold text-xs shadow-md shadow-emerald-950/40 transition-transform active:scale-95"
              >
                <Plus size={15} />
                <span>{t('app.newChat')}</span>
              </button>
              
              <button
                onClick={() => {
                  onNewMeihuaChat();
                  onClose();
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white font-semibold text-xs shadow-md shadow-rose-950/40 transition-transform active:scale-95 mt-2"
              >
                <span>🌸</span>
                <span>{t('app.newMeihuaChat')}</span>
              </button>
            </div>

            {/* Search */}
            <div className="px-3 pb-2">
              <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-900/90 border border-slate-800 rounded-xl text-xs text-slate-300">
                <Search size={13} className="text-slate-500 shrink-0" />
                <input
                  type="text"
                  placeholder={t('app.search')}
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="bg-transparent outline-none flex-1 text-white placeholder-slate-500 text-xs"
                />
              </div>
            </div>

            {/* Conversation List */}
            <div className="flex-1 overflow-y-auto px-3 py-1 space-y-1">
          {filtered.length === 0 ? (
            <div className="text-center py-8 text-slate-500 text-xs">
              {t('app.noHistory')}
            </div>
          ) : (
            filtered.map(conv => {
              const isSelected = conv.id === currentConversationId;
              const isEditing = editingConvId === conv.id;
              const isDeleting = deletingConvId === conv.id;

              if (isDeleting) {
                return (
                  <div
                    key={conv.id}
                    className="p-2 rounded-xl bg-rose-950/50 border border-rose-800/80 text-xs flex flex-col gap-1.5 animate-fade-in"
                  >
                    <div className="flex items-center gap-1 text-rose-300 text-[11px] font-semibold">
                      <AlertTriangle size={13} />
                      <span className="truncate">{t('app.confirmDelete', '確定要刪除此對話嗎？')}</span>
                    </div>
                    <div className="flex justify-end gap-1.5 pt-0.5">
                      <button
                        onClick={cancelDelete}
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px]"
                      >
                        {t('app.cancel', '取消')}
                      </button>
                      <button
                        onClick={(e) => executeDelete(conv.id, e)}
                        className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold text-[11px]"
                      >
                        {t('app.delete', '刪除')}
                      </button>
                    </div>
                  </div>
                );
              }

              if (isEditing) {
                return (
                  <div
                    key={conv.id}
                    className="p-2.5 rounded-xl bg-[#111827] border border-emerald-500/60 flex flex-col gap-2 animate-fade-in shadow-md"
                    onClick={e => e.stopPropagation()}
                  >
                    <input
                      type="text"
                      value={editTitleText}
                      onChange={e => setEditTitleText(e.target.value)}
                      className="w-full bg-black/70 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-emerald-400"
                      autoFocus
                      onKeyDown={e => {
                        if (e.key === 'Enter') saveRename(conv.id, e);
                        if (e.key === 'Escape') cancelRename(e);
                      }}
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={cancelRename}
                        className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium transition-colors"
                      >
                        {t('app.cancel', '取消')}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => saveRename(conv.id, e)}
                        disabled={!editTitleText.trim()}
                        className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] transition-colors disabled:opacity-40"
                      >
                        {t('app.confirm', '確認')}
                      </button>
                    </div>
                  </div>
                );
              }

              const isMeihua = conv.type === 'meihua' ||
                (Array.isArray(conv.skillIds) && conv.skillIds.includes('meihua')) ||
                (typeof conv.title === 'string' && (conv.title.includes('梅花') || conv.title.includes('meihua')));

              let cleanTitle = conv.title || '';
              if (cleanTitle.includes('<meihua-numbers')) {
                cleanTitle = cleanTitle.replace(/<meihua-numbers[^>]*>.*?<\/meihua-numbers>/gi, '').replace(/<meihua-numbers[^>]*\/>/gi, '').trim();
              }
              const displayTitle = cleanTitle || (isMeihua ? t('meihua.defaultTitle', '梅花易數占卜') : t('app.newChat', '新對話'));

              return (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between p-2.5 rounded-xl text-xs cursor-pointer transition-all border ${
                    isSelected
                      ? isMeihua
                        ? 'bg-rose-950/70 border-rose-500/50 text-rose-200 shadow-sm'
                        : 'bg-slate-800/90 border-emerald-500/40 text-emerald-300'
                      : isMeihua
                        ? 'border-rose-900/40 bg-rose-950/20 text-rose-300/90 hover:bg-rose-950/40 hover:text-rose-100 hover:border-rose-800/60'
                        : 'border-transparent text-slate-300 hover:bg-slate-800/40 hover:text-white'
                  }`}
                  onClick={() => {
                    onSelectConversation(conv.id);
                    onClose();
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1 pr-1">
                    {isMeihua ? (
                      <span className="text-xs shrink-0 select-none">🌸</span>
                    ) : (
                      <MessageSquare size={13} className={isSelected ? "text-emerald-400 shrink-0" : "text-slate-500 shrink-0"} />
                    )}
                    <span className="truncate">{displayTitle}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={(e) => startRename(conv, e)}
                      className="p-1 text-slate-500 hover:text-slate-200 opacity-60 hover:opacity-100 transition-opacity"
                      title={t('drawer.rename', '重新命名')}
                    >
                      <Edit2 size={12} />
                    </button>
                    <button
                      onClick={(e) => confirmDelete(conv.id, e)}
                      className="p-1 text-slate-500 hover:text-rose-400 opacity-60 hover:opacity-100 transition-opacity"
                      title={t('app.delete', '刪除')}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </>
    )}

        {/* Footer with Settings */}
        <div className="p-3 border-t border-slate-800/80 bg-slate-900/40">
          <button
            onClick={() => {
              onOpenSettings();
              onClose();
            }}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs transition-colors"
          >
            <Settings size={14} className="text-slate-400" />
            <span>{t('app.settings')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
