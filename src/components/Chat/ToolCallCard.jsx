import React from 'react';
import { useTranslation } from 'react-i18next';
import { Check, AlertTriangle, Loader2, Search, Globe, ChevronDown, ChevronRight, Plug, Share2 } from 'lucide-react';
import { formatToolProgressSummary, extractCleanQuery } from '../../core/utils/toolDisplayHelper';

export function StandaloneToolResultCard({ message, isExpanded, onToggle }) {
  const { t } = useTranslation();

  let parsedContent = null;
  try {
    parsedContent = typeof message.content === 'string' ? JSON.parse(message.content) : message.content;
  } catch (_) {
    parsedContent = message.content;
  }

  const queryStr = extractCleanQuery(parsedContent) || parsedContent?.query || '';
  const resultsList = Array.isArray(parsedContent?.results) ? parsedContent.results : [];
  const resultsCount = parsedContent?.resultCount ?? parsedContent?.count ?? resultsList.length;

  return (
    <div className="flex flex-col my-1.5 px-2 w-full items-start">
      <div className="max-w-[92%] sm:max-w-[85%] rounded-xl p-2.5 bg-slate-900/70 border border-slate-800 text-xs text-slate-300">
        <button
          type="button"
          onClick={onToggle}
          className="w-full flex items-center justify-between gap-2 text-left hover:text-white"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Globe size={13} className="text-emerald-400 shrink-0" />
            <span className="font-semibold text-emerald-300">{t('chat.searchToolResult', '搜尋結果:')}</span>
            <span className="text-slate-400 font-mono truncate">{queryStr || message.name || 'web_search'}</span>
            <span className="text-[10px] text-slate-500 bg-slate-800 px-1.5 py-0.2 rounded shrink-0">
              {t('chat.resultCount', `${resultsCount} 筆`, { count: resultsCount })}
            </span>
          </div>
          {isExpanded ? <ChevronDown size={13} className="text-slate-500 shrink-0" /> : <ChevronRight size={13} className="text-slate-500 shrink-0" />}
        </button>

        {isExpanded && (
          <div className="mt-2 pt-2 border-t border-slate-800 space-y-1.5 text-[11px] animate-fade-in">
            {resultsList.length > 0 ? (
              resultsList.map((r, i) => (
                <div key={i} className="p-1.5 rounded bg-black/40 border border-slate-800/80">
                  <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-400 hover:underline truncate block">
                    {r.title}
                  </a>
                  <p className="text-slate-400 mt-0.5 line-clamp-2">{r.snippet || r.content}</p>
                </div>
              ))
            ) : (
              <div className="p-2 rounded bg-black/30 text-slate-400 text-xs italic">
                {t('chat.noDirectWebResults', '無直接網頁結果，改由模型整合。')}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ToolCallCard({
  toolExecutions,
  expandedToolResults,
  onToggleToolResult,
  statusRowVisible,
  sharingMeihuaKey,
  meihuaCardRefs,
  onOpenMeihuaShare
}) {
  const { t } = useTranslation();

  if (!toolExecutions || toolExecutions.length === 0) return null;

  const allSearchCalls = toolExecutions.filter(item => item.toolName === 'web_search');

  return (
    <div className="my-1.5 space-y-1.5">
      {toolExecutions.map((te, idx) => {
        const isExec = te.status === 'executing' || te.status === 'calling';
        const isExpanded = Boolean(expandedToolResults[te.toolCallId || idx]);

        // Specialized rendering for Meihua Deterministic Calculation Engine
        if (te.toolName === 'meihua_calculation') {
          let parsedResult = te.result;
          if (typeof parsedResult === 'string') {
            try {
              parsedResult = JSON.parse(parsedResult);
            } catch (_) {}
          }
          const calc = parsedResult?.calculation;
          const know = parsedResult?.knowledge;

          const cardKey = te.toolCallId || `meihua_${idx}`;
          const isSharingThis = sharingMeihuaKey === cardKey;

          const handleShareCard = (e) => {
            e.stopPropagation();
            onOpenMeihuaShare?.({ calc, know, cardKey });
          };

          return (
            <div
              key={cardKey}
              ref={el => {
                if (meihuaCardRefs?.current) {
                  meihuaCardRefs.current[cardKey] = el;
                }
              }}
              className="rounded-xl bg-gradient-to-r from-rose-950/40 via-[#0e1420] to-purple-950/40 border border-rose-500/30 px-2.5 py-1.5 text-xs shadow-sm"
            >
              <div
                onClick={() => onToggleToolResult(cardKey)}
                className="flex items-center justify-between gap-1.5 cursor-pointer select-none"
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <div className="w-5 h-5 rounded-md bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center justify-center text-[11px] shrink-0">
                    🌸
                  </div>
                  <span className="font-bold text-rose-200 text-xs shrink-0">
                    {t('meihua.card.title', '梅花排盤')}
                  </span>
                  {calc?.primary?.hexagram && (
                    <span className="px-1.5 py-0.2 rounded text-[10px] bg-rose-950/90 text-rose-300 border border-rose-800/80 font-medium truncate">
                      {calc.primary.hexagram.fullName} ({t('meihua.card.movingLineShort', `動${calc.primary.movingLine}`, { line: calc.primary.movingLine })}) · 【{calc.tiYong?.relation}】
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 text-[10px] text-rose-300/80 shrink-0">
                  <span className="font-mono bg-rose-950/70 px-1.5 py-0.5 rounded border border-rose-800/50 text-rose-300">
                    {calc?.method === 'time' ? t('meihua.card.methodTime', '⏰ 時間') : calc?.randomNumbers ? `🎲 ${calc.randomNumbers.join(',')}` : t('meihua.card.methodNumbers', '🔢 數字')}
                  </span>
                  <button
                    type="button"
                    onClick={handleShareCard}
                    disabled={isSharingThis}
                    className="p-1 rounded-lg text-rose-300/80 hover:text-white hover:bg-rose-900/50 transition-colors"
                    title={t('meihua.card.shareTitle', '匯出圖片並分享')}
                  >
                    {isSharingThis ? <Loader2 size={13} className="animate-spin text-rose-300" /> : <Share2 size={13} />}
                  </button>
                  {isExpanded ? <ChevronDown size={13} className="text-rose-400" /> : <ChevronRight size={13} className="text-rose-400" />}
                </div>
              </div>

              {isExpanded && calc && (
                <div className="mt-2 pt-2 border-t border-rose-800/40 space-y-2 text-[11px] animate-fade-in text-slate-300">
                  {/* 3 Hexagram cards */}
                  <div className="grid grid-cols-3 gap-1.5 text-center">
                    <div className="p-1.5 rounded-xl bg-slate-900/90 border border-rose-800/40 space-y-0.5">
                      <div className="text-[10px] text-rose-400 font-semibold">{t('meihua.card.primaryLabel', '本卦（現狀）')}</div>
                      <div className="font-bold text-white text-xs">{calc.primary?.hexagram?.fullName}</div>
                      <div className="text-[10px] text-slate-400 font-mono">{calc.primary?.upper?.name}({calc.primary?.upper?.element}) / {calc.primary?.lower?.name}({calc.primary?.lower?.element})</div>
                      <div className="text-[10px] text-amber-400 font-bold">{t('meihua.card.movingLineFull', `動${calc.primary?.movingLine}爻`, { line: calc.primary?.movingLine })}</div>
                    </div>

                    <div className="p-2 rounded-xl bg-slate-900/90 border border-purple-800/40 space-y-0.5">
                      <div className="text-[10px] text-purple-400 font-semibold">{t('meihua.card.mutualLabel', '互卦（過程）')}</div>
                      <div className="font-bold text-white text-xs">{calc.mutual?.hexagram?.fullName}</div>
                      <div className="text-[10px] text-slate-400 font-mono">{calc.mutual?.upper?.name}({calc.mutual?.upper?.element}) / {calc.mutual?.lower?.name}({calc.mutual?.lower?.element})</div>
                      <div className="text-[10px] text-slate-500">{t('meihua.card.mutualFooter', '中段內應')}</div>
                    </div>

                    <div className="p-1.5 rounded-xl bg-slate-900/90 border border-sky-800/40 space-y-0.5">
                      <div className="text-[10px] text-sky-400 font-semibold">{t('meihua.card.changedLabel', '變卦（趨勢）')}</div>
                      <div className="font-bold text-white text-xs">{calc.changed?.hexagram?.fullName}</div>
                      <div className="text-[10px] text-slate-400 font-mono">{calc.changed?.upper?.name}({calc.changed?.upper?.element}) / {calc.changed?.lower?.name}({calc.changed?.lower?.element})</div>
                      <div className="text-[10px] text-slate-500">{t('meihua.card.changedFooter', '後續走向')}</div>
                    </div>
                  </div>

                  {/* Ti-Yong Dynamics */}
                  <div className="p-2 rounded-xl bg-black/40 border border-rose-800/30 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-rose-300">{t('meihua.card.tiYongTitle', '體用五行生剋')}</span>
                      <span className="px-2 py-0.5 rounded-full font-bold bg-rose-900/60 text-rose-200 border border-rose-700/60">
                        【{calc.tiYong?.relation}】
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-300 flex items-center justify-between pt-0.5">
                      <span>{t('meihua.card.tiLabel', '體卦')}【{know?.ti?.trigram?.name} ({know?.ti?.trigram?.element})】</span>
                      <span className="text-slate-500">vs</span>
                      <span>{t('meihua.card.yongLabel', '用卦')}【{know?.yong?.trigram?.name} ({know?.yong?.trigram?.element})】</span>
                    </div>
                    {know?.relationRule && (
                      <p className="text-[10px] text-slate-400 pt-1 border-t border-slate-800">
                        {know.relationRule.nature}：{know.relationRule.summary}（{know.relationRule.guidance}）
                      </p>
                    )}
                  </div>

                  {/* Knowledge Citations */}
                  {know?.primaryHexagram?.judgement && (
                    <div className="p-2 rounded-xl bg-black/30 border border-slate-800 text-[10px] space-y-1">
                      <div className="text-slate-400 font-semibold">{t('meihua.card.scriptureTitle', '周易經文：')}</div>
                      <p className="text-slate-300">{t('meihua.card.judgementTag', '【卦辭】')}{know.primaryHexagram.judgement}</p>
                      {know.movingLine && (
                        <p className="text-amber-300/90">{t('meihua.card.lineTag', '【爻辭】')}{know.movingLine.name}：{know.movingLine.text}</p>
                      )}
                    </div>
                  )}

                  <div className="text-[10px] text-emerald-400/90 flex items-center gap-1 font-mono">
                    <Check size={12} />
                    <span>{t('meihua.card.verifiedNote', '已完成數理排盤與體用判定。')}</span>
                  </div>

                  {/* Watermark branding footer for shared card */}
                  <div className="pt-1.5 flex items-center justify-between text-[9px] text-slate-500 border-t border-rose-900/30 font-mono">
                    <span>{t('meihua.card.watermark', '🌸 梅花易數排盤')}</span>
                    <span>NvidiaPatch Chat</span>
                  </div>
                </div>
              )}
            </div>
          );
        }

        const isMcp = te.toolName?.startsWith('mcp__') || te.toolName === 'request_mcp_connection' || te.toolName === 'search_mcp_tools';
        const currentSearchIndex = allSearchCalls.findIndex(item => (item.toolCallId || item) === (te.toolCallId || te));

        const progressSummary = formatToolProgressSummary({
          toolName: te.toolName,
          status: te.status,
          args: te.args,
          result: te.result,
          index: currentSearchIndex >= 0 ? currentSearchIndex : idx,
          totalSearchCalls: allSearchCalls.length,
          t
        });

        let parsedResult = te.result;
        if (typeof parsedResult === 'string') {
          try {
            parsedResult = JSON.parse(parsedResult);
          } catch (_) {}
        }
        const resultsList = Array.isArray(parsedResult?.results) ? parsedResult.results : (Array.isArray(parsedResult) ? parsedResult : []);

        return (
          <div key={te.toolCallId || idx} className="rounded-xl bg-slate-950/80 border border-slate-800 p-2 text-xs">
            <div
              onClick={() => te.result && onToggleToolResult(te.toolCallId || idx)}
              className="flex items-center justify-between gap-2 cursor-pointer select-none"
            >
              <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                {isExec && !statusRowVisible ? (
                  <Loader2 size={13} className="animate-spin text-emerald-400 shrink-0" />
                ) : isMcp ? (
                  <Plug size={13} className="text-emerald-400 shrink-0" />
                ) : (
                  <Search size={13} className="text-emerald-400 shrink-0" />
                )}
                <span className="font-semibold text-emerald-300 whitespace-nowrap shrink-0">
                  {progressSummary.title}
                </span>
                {progressSummary.detail && (
                  <span className="text-slate-400 font-mono truncate min-w-0 flex-1">
                    {progressSummary.detail}
                  </span>
                )}
              </div>

              {!isExec && te.result && (
                <div className="flex items-center gap-1 text-[10px] text-slate-400 shrink-0">
                  {progressSummary.isCloud && (
                    <span className="px-1.5 py-0.2 rounded bg-sky-950/80 text-sky-300 border border-sky-800/60 font-medium text-[9px] flex items-center gap-0.5">
                      ☁️ Cloud
                    </span>
                  )}
                  {progressSummary.badge && !progressSummary.isCloud && (
                    <span className="px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 border border-slate-700/60 font-mono text-[9px]">
                      {progressSummary.badge}
                    </span>
                  )}
                  {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </div>
              )}
            </div>

            {isExpanded && (
              <div className="mt-2 pt-2 border-t border-slate-800/80 space-y-1.5 text-[11px] animate-fade-in">
                {Array.isArray(parsedResult?.providerErrors) && parsedResult.providerErrors.length > 0 && (
                  <div className="p-2 rounded bg-amber-950/40 border border-amber-800/50 text-[10px] text-amber-300 space-y-1">
                    <div className="font-semibold flex items-center gap-1">
                      <AlertTriangle size={11} className="shrink-0 text-amber-400" />
                      <span>{t('chat.searchDiagnostics', '搜尋狀態：')}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {parsedResult.providerErrors.map((pe, peIdx) => (
                        <span key={peIdx} className="px-1.5 py-0.5 rounded bg-slate-900/80 border border-amber-800/40 font-mono text-[9px]">
                          {pe.provider}: {pe.errorKind === 'challenge' ? t('chat.searchChallengeFallback', '🛡️ 已降級') : pe.errorKind}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {parsedResult?.formattedText ? (
                  <div className="p-2 rounded bg-black/50 border border-slate-800/80 whitespace-pre-wrap font-mono text-slate-300 text-[11px]">
                    {parsedResult.formattedText}
                  </div>
                ) : resultsList.length > 0 ? (
                  resultsList.map((r, ri) => (
                    <div key={ri} className="p-1.5 rounded bg-black/50 border border-slate-800/80">
                      {r.url ? (
                        <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-400 hover:underline truncate block">
                          {r.title || r.name}
                        </a>
                      ) : (
                        <span className="font-semibold text-emerald-400 block">{r.name || r.title}</span>
                      )}
                      <p className="text-slate-400 mt-0.5 line-clamp-2">{r.snippet || r.content || r.description}</p>
                    </div>
                  ))
                ) : (
                  <div className="p-2 rounded bg-black/30 text-slate-400 text-xs italic font-mono">
                    {typeof parsedResult === 'object' ? JSON.stringify(parsedResult, null, 2) : String(parsedResult)}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
