import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCw, Bot, User, AlertTriangle, X, Loader2 } from 'lucide-react';
import MarkdownRenderer from '../shared/MarkdownRenderer';
import ThinkingBlock from './ThinkingBlock';
import OptionsBlock from './OptionsBlock';
import ToolCallCard, { StandaloneToolResultCard } from './ToolCallCard';
import MessageActionBar from './MessageActionBar';
import { parseOptionsBlocks, stripOptionsBlocks } from '../../core/utils/optionsParser';
import MeihuaShareModal from './MeihuaShareModal';

export default function MessageBubble({
  message,
  isLast,
  isStreaming,
  isReasoningActive,
  liveStatus,
  onRegenerate,
  onDelete,
  onEdit,
  onSelectOption,
  currentInput = undefined
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [draftText, setDraftText] = useState(message.content || '');
  const [editMeihuaNumbers, setEditMeihuaNumbers] = useState(null);
  const [expandedToolResults, setExpandedToolResults] = useState({});
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const [sharingMeihuaKey] = useState(null);
  const [previewImageUrl, setPreviewImageUrl] = useState(null);
  const [meihuaShareModalData, setMeihuaShareModalData] = useState(null);
  const meihuaCardRefs = useRef({});

  if (message.role === 'system') return null; // Never render hidden system messages

  const isUser = message.role === 'user';
  const isTool = message.role === 'tool';
  const isFailed = !isUser && (message.content?.includes('[錯誤]') || message.content?.includes('[Error]'));

  // Live timer for active streaming assistant turn
  useEffect(() => {
    if (!isStreaming || !isLast || isUser) return;
    const startTime = message.startedAt || message.createdAt || Date.now();
    setLiveElapsedMs(Date.now() - startTime);

    const timer = setInterval(() => {
      setLiveElapsedMs(Date.now() - startTime);
    }, 100);

    return () => clearInterval(timer);
  }, [isStreaming, isLast, isUser, message.startedAt, message.createdAt]);

  const handleCopy = async () => {
    try {
      const cleanText = stripOptionsBlocks(message.content || '');
      await navigator.clipboard.writeText(cleanText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy', err);
    }
  };

  const handleStartEdit = () => {
    const rawContent = message.content || '';
    const match = rawContent.match(/<meihua-numbers\s+n1="(\d+)"\s+n2="(\d+)"\s+n3="(\d+)"[^>]*>/i) ||
                  rawContent.match(/<meihua-numbers>(\d+)[,\s]+(\d+)[,\s]+(\d+)<\/meihua-numbers>/i);

    if (match) {
      setEditMeihuaNumbers([match[1], match[2], match[3]]);
      setDraftText(rawContent.replace(/<meihua-numbers[^>]*>.*?<\/meihua-numbers>|<meihua-numbers[^>]*\/>/gi, '').trim());
    } else {
      setEditMeihuaNumbers(null);
      setDraftText(rawContent);
    }
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftText(message.content || '');
    setEditMeihuaNumbers(null);
    setIsEditing(false);
  };

  const handleNumberChange = (index, value) => {
    const cleaned = value.replace(/\D/g, '').slice(0, 4);
    setEditMeihuaNumbers(prev => {
      if (!prev) return prev;
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });
  };

  const handleSaveEdit = () => {
    let finalContent = draftText.trim();
    if (editMeihuaNumbers && editMeihuaNumbers.length === 3) {
      const [n1, n2, n3] = editMeihuaNumbers.map(n => String(n).trim() || '1');
      finalContent = `<meihua-numbers n1="${n1}" n2="${n2}" n3="${n3}"></meihua-numbers> ${draftText.trim()}`.trimEnd();
    }
    if (finalContent) {
      onEdit?.(message.id, finalContent);
    }
    setIsEditing(false);
  };

  const handleDeleteConfirm = () => {
    onDelete?.(message.id);
    setIsConfirmingDelete(false);
  };

  const toggleToolResult = (id) => {
    setExpandedToolResults(prev => ({
      ...prev,
      [id]: !prev[id]
    }));
  };

  // Timestamp string
  const timestamp = message.startedAt || message.createdAt || Date.now();
  const timeStr = new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });

  // Duration display string
  let durationText = null;
  if (!isUser) {
    if (isStreaming && isLast) {
      const sec = Math.max(0.1, (liveElapsedMs / 1000)).toFixed(1);
      durationText = t('chat.processingTime', `處理中 ${sec}s`, { sec });
    } else if (message.durationMs !== undefined && message.durationMs !== null) {
      const sec = (message.durationMs / 1000).toFixed(1);
      durationText = t('chat.responseTime', `耗時 ${sec}s`, { sec });
    } else if (message.completedAt && message.startedAt) {
      const sec = ((message.completedAt - message.startedAt) / 1000).toFixed(1);
      durationText = t('chat.responseTime', `耗時 ${sec}s`, { sec });
    }
  }

  // Map ephemeral progress status
  const getLiveStatusText = () => {
    if (!liveStatus) return null;
    const { phase, meta = {} } = liveStatus;
    switch (phase) {
      case 'thinking':
        return t('chat.status.thinking', '思考推理中…');
      case 'searching':
        return meta.query
          ? t('chat.status.searchingQuery', `搜尋「${meta.query}」…`, { query: meta.query })
          : t('chat.status.searching', '搜尋資料中…');
      case 'retrying_query':
        return meta.relaxedQuery
          ? t('chat.status.retryingQuery', `改用「${meta.relaxedQuery}」重搜…`, { query: meta.relaxedQuery })
          : t('chat.status.retrying', '調整關鍵字重搜…');
      case 'reading': {
        const pagesCount = meta.pagesToReadCount || meta.count;
        if (meta.resultCount && pagesCount) {
          return t('chat.status.readingCount', `找到 ${meta.resultCount} 筆，閱讀 ${pagesCount} 個來源…`, {
            resultCount: meta.resultCount,
            count: pagesCount
          });
        }
        return pagesCount
          ? t('chat.status.readingPages', `閱讀 ${pagesCount} 個來源…`, { count: pagesCount })
          : t('chat.status.reading', '閱讀來源網頁…');
      }
      case 'using_tool':
        return t('chat.status.usingTool', `執行工具: ${meta.toolName || ''}…`, { toolName: meta.toolName || '' });
      case 'organizing':
        return t('chat.status.organizing', '整理回答中…');
      case 'generating':
        return t('chat.status.generating', '生成回覆中…');
      default:
        return null;
    }
  };

  const activeStatusText = isStreaming && isLast ? getLiveStatusText() : null;

  // ---------------------------------------------------------------------------
  // 等待狀態的「單一 spinner 擁有者」規則
  //   1. 思考中  -> ThinkingBlock 標題列（思考框）負責，氣泡狀態列讓位
  //   2. 工具執行中 -> 氣泡狀態列負責，工具卡改為靜態圖示
  //   3. 其他等待  -> 氣泡狀態列負責
  // ---------------------------------------------------------------------------
  const isReasoningNow = isStreaming && isLast && isReasoningActive;
  const hasActiveToolExecution = (message.toolExecutions || []).some(
    te => te.status === 'executing' || te.status === 'calling'
  );

  // 沒有 liveStatus 時的保底文案（避免等待期間畫面完全空白）
  const fallbackStatusText =
    isStreaming && isLast && !message.content && !isReasoningNow && !hasActiveToolExecution
      ? t('chat.status.waiting', '等待回覆中…')
      : null;

  const statusText = activeStatusText || fallbackStatusText;
  const statusRowVisible = !isUser && Boolean(statusText) && !isReasoningNow;

  // Render standalone Tool Result message if in history
  if (isTool) {
    return (
      <StandaloneToolResultCard
        message={message}
        isExpanded={Boolean(expandedToolResults[message.id])}
        onToggle={() => toggleToolResult(message.id)}
      />
    );
  }

  return (
    <div className={`flex flex-col my-2 px-1 sm:px-2 w-full ${isUser ? 'items-end' : 'items-start'}`}>
      {/* Sender Header with Time & Elapsed Duration */}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 mb-1 px-1 text-[11px] font-medium text-slate-400 select-none max-w-[94%] sm:max-w-[85%]">
        {isUser ? (
          <>
            <span className="font-mono text-slate-500 text-[10px] whitespace-nowrap">{timeStr}</span>
            <span className="text-slate-600">·</span>
            <span className="whitespace-nowrap">{t('chat.you', '您')}</span>
            <User size={12} className="text-slate-400 shrink-0" />
          </>
        ) : (
          <>
            <Bot size={13} className="text-emerald-400 shrink-0" />
            <span className="text-emerald-400 font-semibold break-all">{message.modelName || 'Assistant'}</span>
            <span className="text-slate-600 shrink-0">·</span>
            <span className="font-mono text-slate-500 text-[10px] whitespace-nowrap shrink-0">{timeStr}</span>
            {durationText && (
              <>
                <span className="text-slate-600 shrink-0">·</span>
                <span className="text-emerald-400/90 font-mono text-[10px] bg-emerald-950/40 border border-emerald-800/40 px-1.5 py-0.5 rounded whitespace-nowrap shrink-0">
                  {durationText}
                </span>
              </>
            )}
          </>
        )}
      </div>

      {/* Bubble Container */}
      <div
        className={`relative rounded-2xl p-3 sm:p-3.5 shadow-sm text-sm break-words overflow-hidden ${
          isUser
            ? 'max-w-[94%] sm:max-w-[85%] bg-gradient-to-br from-emerald-600 to-teal-700 text-white rounded-br-sm'
            : isFailed
              ? 'w-full max-w-[94%] sm:max-w-[85%] bg-rose-950/40 border border-rose-800/60 text-slate-100 rounded-bl-sm'
              : 'w-full max-w-[94%] sm:max-w-[85%] bg-slate-900 border border-slate-800 text-slate-100 rounded-bl-sm'
        }`}
      >
        {/* Ephemeral Progress Status Row (only during live streaming) */}
        {statusRowVisible && (
          <div className="flex items-center gap-2 text-xs text-emerald-300 bg-emerald-950/70 border border-emerald-800/60 rounded-xl px-2.5 py-1.5 mb-2.5 animate-fade-in shadow-inner">
            <Loader2 size={13} className="animate-spin text-emerald-400 shrink-0" />
            <span className="font-sans leading-tight truncate">{statusText}</span>
          </div>
        )}

        {/* Thinking process for Assistant */}
        {!isUser && (
          <ThinkingBlock
            thinkingContent={message.thinkingContent}
            isStreaming={isStreaming && isLast}
            isReasoningActive={isReasoningActive && isLast}
          />
        )}

        {/* Live Tool Executions within this assistant turn */}
        {!isUser && (
          <ToolCallCard
            toolExecutions={message.toolExecutions}
            expandedToolResults={expandedToolResults}
            onToggleToolResult={toggleToolResult}
            statusRowVisible={statusRowVisible}
            sharingMeihuaKey={sharingMeihuaKey}
            meihuaCardRefs={meihuaCardRefs}
            onOpenMeihuaShare={setMeihuaShareModalData}
          />
        )}

        {/* Message body / Edit Box */}
        {isEditing ? (
          <div className="flex flex-col gap-2 mt-1 min-w-[240px] max-w-full">
            {/* If message has Meihua random numbers, display editable numeric input fields */}
            {editMeihuaNumbers && (
              <div className="flex items-center justify-between p-2 rounded-xl bg-gradient-to-r from-rose-950/80 to-purple-950/80 border border-rose-500/40 text-rose-200 text-xs shadow-sm">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-rose-300 flex items-center gap-1 text-xs whitespace-nowrap">
                    🎲 {t('meihua.seedBadge', '靈動數')}
                  </span>
                  <div className="flex items-center gap-1 font-mono">
                    {editMeihuaNumbers.map((num, i) => (
                      <input
                        key={i}
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={4}
                        value={num}
                        onChange={(e) => handleNumberChange(i, e.target.value)}
                        className="w-12 sm:w-14 text-center py-1 px-1 rounded-lg bg-rose-900/80 border border-rose-500/60 text-white font-mono font-bold text-xs focus:border-rose-300 focus:bg-rose-900 focus:outline-none shadow-inner"
                        placeholder="0"
                      />
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditMeihuaNumbers(null)}
                  className="text-[11px] text-rose-400 hover:text-rose-200 px-1.5 py-0.5 rounded hover:bg-rose-900/40 transition-colors flex items-center gap-0.5 shrink-0"
                  title={t('meihua.removeSeed', '移除靈動數（改用時間起卦）')}
                >
                  <X size={12} />
                  <span>{t('app.remove', '移除')}</span>
                </button>
              </div>
            )}

            <textarea
              value={draftText}
              onChange={e => setDraftText(e.target.value)}
              className="w-full bg-slate-950/90 border border-slate-700 rounded-xl p-2.5 text-xs text-white resize-none outline-none focus:border-emerald-400 font-sans leading-relaxed select-text shadow-inner"
              rows={3}
              placeholder={t('chat.editPlaceholder', '編輯訊息內容…')}
              autoFocus
            />
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={handleCancelEdit}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors text-xs font-medium"
              >
                {t('app.cancel', '取消')}
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={!draftText.trim()}
                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 font-semibold text-white transition-colors disabled:opacity-40 text-xs shadow-sm shadow-emerald-950/30"
              >
                {t('chat.saveAndSend', '儲存並送出')}
              </button>
            </div>
          </div>
        ) : isUser ? (
          (() => {
            const rawContent = message.content || '';
            const match = rawContent.match(/<meihua-numbers\s+n1="(\d+)"\s+n2="(\d+)"\s+n3="(\d+)"[^>]*>/i) ||
                          rawContent.match(/<meihua-numbers>(\d+)[,\s]+(\d+)[,\s]+(\d+)<\/meihua-numbers>/i);

            const hasImages = Array.isArray(message.images) && message.images.length > 0;

            const renderImages = () => {
              if (!hasImages) return null;
              return (
                <div
                  className={`grid gap-1.5 mb-2 ${
                    message.images.length === 1
                      ? 'grid-cols-1'
                      : message.images.length === 2
                        ? 'grid-cols-2'
                        : 'grid-cols-2 sm:grid-cols-3'
                  }`}
                >
                  {message.images.map((img, idx) => {
                    const src = typeof img === 'string' ? img : img.url;
                    return (
                      <div
                        key={idx}
                        className="relative group rounded-xl overflow-hidden border border-white/10 bg-black/40 cursor-pointer shadow-sm hover:opacity-90 active:scale-[0.98] transition-all max-w-[280px]"
                        onClick={() => setPreviewImageUrl(src)}
                        title={t('chat.zoomImage', '放大檢視')}
                      >
                        <img
                          src={src}
                          alt={img.name || `Image ${idx + 1}`}
                          className="w-full h-auto max-h-56 object-cover"
                          loading="lazy"
                        />
                      </div>
                    );
                  })}
                </div>
              );
            };

            if (match) {
              const n1 = match[1];
              const n2 = match[2];
              const n3 = match[3];
              const cleanText = rawContent.replace(/<meihua-numbers[^>]*>.*?<\/meihua-numbers>|<meihua-numbers[^>]*\/>/gi, '').trim();

              return (
                <div className="space-y-1.5 max-w-full overflow-hidden select-text selectable-text">
                  {renderImages()}
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-gradient-to-r from-rose-950/80 to-purple-950/80 border border-rose-500/40 text-rose-200 text-xs shadow-sm">
                    <span className="font-semibold text-rose-300 flex items-center gap-1">🎲 {t('meihua.seedBadge', '靈動數')}</span>
                    <span className="px-1.5 py-0.5 rounded bg-rose-900/70 border border-rose-700/50 font-mono text-rose-100 font-bold text-[11px]">{n1}</span>
                    <span className="px-1.5 py-0.5 rounded bg-rose-900/70 border border-rose-700/50 font-mono text-rose-100 font-bold text-[11px]">{n2}</span>
                    <span className="px-1.5 py-0.5 rounded bg-rose-900/70 border border-rose-700/50 font-mono text-rose-100 font-bold text-[11px]">{n3}</span>
                  </div>
                  {cleanText && (
                    <div className="whitespace-pre-wrap break-words break-all leading-relaxed pt-0.5">
                      {cleanText}
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div className="max-w-full overflow-hidden select-text selectable-text">
                {renderImages()}
                {rawContent && (
                  <div className="whitespace-pre-wrap break-words break-all leading-relaxed">
                    {rawContent}
                  </div>
                )}
              </div>
            );
          })()
        ) : isFailed ? (
          <div className="space-y-2 max-w-full overflow-hidden">
            <div className="flex items-center gap-1.5 text-rose-400 font-semibold text-xs">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{t('chat.replyFailed', '回覆失敗')}</span>
            </div>
            <div className="text-xs text-rose-300/90 whitespace-pre-wrap break-words break-all leading-relaxed max-w-full overflow-hidden">
              {message.content}
            </div>
            <button
              type="button"
              onClick={onRegenerate}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600/30 hover:bg-rose-600/50 border border-rose-500/50 text-rose-200 text-xs font-semibold transition-all active:scale-95 mt-2"
            >
              <RotateCw size={13} />
              <span>{t('chat.retry', '重試')}</span>
            </button>
          </div>
        ) : (
          <div className="relative leading-relaxed">
            {message.content ? (
              <div className="relative">
                {(() => {
                  const displayContent = (message.content || '')
                    .replace(/<widget-summary\b[^>]*>[\s\S]*?(?:<\/widget-summary>|$)/gi, '')
                    .trim();
                  const parsedBlocks = parseOptionsBlocks(displayContent);
                  if (parsedBlocks.length === 1 && parsedBlocks[0].type === 'markdown') {
                    return <MarkdownRenderer content={displayContent} />;
                  }
                  return parsedBlocks.map((blk, bIdx) => {
                    if (blk.type === 'options') {
                      return (
                        <OptionsBlock
                          key={bIdx}
                          title={blk.title}
                          options={blk.options}
                          onSelectOption={onSelectOption}
                          currentInput={currentInput}
                        />
                      );
                    }
                    return <MarkdownRenderer key={bIdx} content={blk.content} />;
                  });
                })()}
                {isStreaming && isLast && (
                  <span className="inline-block w-2 h-4 ml-1 bg-emerald-400 animate-pulse align-middle rounded-sm shadow-sm shadow-emerald-400/50" />
                )}
              </div>
            ) : !isStreaming && message.toolExecutions && message.toolExecutions.length > 0 ? (
              <div className="text-xs text-slate-400 italic py-1">
                {t('chat.toolIntegrated', '已整合檢索資料。')}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Action buttons toolbar & Delete Confirmation */}
      {!isEditing && (
        <MessageActionBar
          isUser={isUser}
          isLast={isLast}
          isStreaming={isStreaming}
          isFailed={isFailed}
          copied={copied}
          isConfirmingDelete={isConfirmingDelete}
          onCopy={handleCopy}
          onStartEdit={handleStartEdit}
          onRegenerate={onRegenerate}
          onStartDelete={() => setIsConfirmingDelete(true)}
          onConfirmDelete={handleDeleteConfirm}
          onCancelDelete={() => setIsConfirmingDelete(false)}
        />
      )}

      {/* Fullscreen Image Preview Lightbox Modal */}
      {previewImageUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 animate-fade-in"
          onClick={() => setPreviewImageUrl(null)}
        >
          <div className="relative max-w-full max-h-full flex flex-col items-center">
            <button
              type="button"
              onClick={() => setPreviewImageUrl(null)}
              className="absolute -top-10 right-0 p-2 text-white/80 hover:text-white bg-white/10 hover:bg-white/20 rounded-full transition-colors cursor-pointer"
              title={t('app.close', '關閉')}
            >
              <X size={20} />
            </button>
            <img
              src={previewImageUrl}
              alt="Preview full"
              className="max-w-[95vw] max-h-[85vh] object-contain rounded-xl shadow-2xl border border-slate-700/50"
              onClick={e => e.stopPropagation()}
            />
          </div>
        </div>
      )}

      {/* Meihua Card High-Definition HTML Reconstruction Share Modal */}
      {meihuaShareModalData && (
        <MeihuaShareModal
          isOpen={Boolean(meihuaShareModalData)}
          onClose={() => setMeihuaShareModalData(null)}
          calc={meihuaShareModalData.calc}
          know={meihuaShareModalData.know}
        />
      )}
    </div>
  );
}
