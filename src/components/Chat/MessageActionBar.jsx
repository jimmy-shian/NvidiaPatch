import React from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Check, Trash2, Edit3, RotateCw } from 'lucide-react';

export default function MessageActionBar({
  isUser,
  isLast,
  isStreaming,
  isFailed,
  copied,
  isConfirmingDelete,
  onCopy,
  onStartEdit,
  onRegenerate,
  onStartDelete,
  onConfirmDelete,
  onCancelDelete
}) {
  const { t } = useTranslation();

  return (
    <div className="flex items-center gap-2 mt-1 px-1 text-slate-500 text-xs opacity-70 hover:opacity-100 transition-opacity">
      {isConfirmingDelete ? (
        <div className="flex items-center gap-1.5 bg-rose-950/80 border border-rose-800/80 rounded-lg px-2 py-0.5 text-[11px] text-rose-300 animate-fade-in">
          <span>{t('app.confirmDeleteShort', '確定刪除？')}</span>
          <button
            type="button"
            onClick={onConfirmDelete}
            className="px-1.5 py-0.2 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold"
          >
            {t('app.delete', '刪除')}
          </button>
          <button
            type="button"
            onClick={onCancelDelete}
            className="px-1.5 py-0.2 text-slate-400 hover:text-slate-200"
          >
            {t('app.cancel', '取消')}
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={onCopy}
            className="p-1 hover:text-slate-200 transition-colors"
            title={t('chat.copy', '複製內容')}
          >
            {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
          </button>

          {isUser && !isStreaming && (
            <button
              type="button"
              onClick={onStartEdit}
              className="p-1 hover:text-slate-200 transition-colors"
              title={t('chat.edit', '編輯訊息')}
            >
              <Edit3 size={12} />
            </button>
          )}

          {!isUser && isLast && !isStreaming && !isFailed && (
            <button
              type="button"
              onClick={onRegenerate}
              className="p-1 hover:text-slate-200 transition-colors"
              title={t('chat.regenerate', '重新生成')}
            >
              <RotateCw size={12} />
            </button>
          )}

          {!isStreaming && (
            <button
              type="button"
              onClick={onStartDelete}
              className="p-1 hover:text-rose-400 transition-colors"
              title={t('app.delete', '刪除')}
            >
              <Trash2 size={12} />
            </button>
          )}
        </>
      )}
    </div>
  );
}
