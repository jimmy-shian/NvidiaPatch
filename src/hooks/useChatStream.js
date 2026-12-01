import { useState, useCallback, useRef } from 'react';
import { LocalDB } from '../core/storage/localDatabase';
import { AgentCore } from '../core/agent/agentCore';
import { createProvider } from '../core/providers';
import { ContextCompressor } from '../core/context/contextCompressor';
import { estimateFullContextTokens, normalizeApiUsage } from '../core/context/tokenManager';
import { getCompressionThreshold } from '../core/context/modelLimits';
import { generateTitleFromPrompt } from '../core/agent/titleGenerator';
import {
  NotificationService,
  formatStageNotificationText,
  formatCompletionTitle
} from '../core/notifications/notificationService';
import {
  isScheduleConversation,
  formatScheduleRunTitle,
  extractScheduleResultAndSummary,
  syncRegeneratedScheduleConversation,
  SCHEDULE_SUMMARY_DIRECTIVE
} from '../core/schedule/scheduleEngine';
import { NativeStreamClient } from '../core/network/nativeStreamClient';
import {
  buildInitialSkillToolExecutions,
  mergeToolStartExecutions,
  updateToolExecutionStatus,
  completeToolExecutionResult
} from './useChatToolApproval';

function upsertTrailingAssistantMessage(prev, assistantMsgId, currentMsgState) {
  if (prev.length === 0) return [currentMsgState];
  const lastIdx = prev.length - 1;
  const last = prev[lastIdx];
  if (!last || last.id !== assistantMsgId) {
    return [...prev, currentMsgState];
  }
  return [
    ...prev.slice(0, lastIdx),
    currentMsgState
  ];
}

function recordFinalizedRun(finalizedRunsSet, runId) {
  finalizedRunsSet.add(runId);
  // Bound the finalized runs Set to prevent unbounded memory growth in long sessions
  if (finalizedRunsSet.size > 50) {
    const toRemove = [...finalizedRunsSet].slice(0, finalizedRunsSet.size - 20);
    toRemove.forEach(id => finalizedRunsSet.delete(id));
  }
}

export function useChatStream({
  currentProviderId,
  currentModelId,
  providerConfigs,
  selectedSkillIds,
  setSelectedSkillIds,
  activeRunsRef,
  currentConversationIdRef,
  conversationsRef,
  setConversations,
  setCurrentConversationId,
  setMessages,
  setActiveSummary,
  setIsCompressing
}) {
  const [isStreaming, setIsStreaming] = useState(false);
  const [isReasoningActive, setIsReasoningActive] = useState(false);
  const [liveStatus, setLiveStatus] = useState(null); // Ephemeral progress UI state: { phase, meta }

  const finalizedRunsRef = useRef(new Set());
  const queuedFollowUpRef = useRef(null); // Follow-up messages queued while streaming

  const resetStreamViewState = useCallback(({ keepStreaming = false } = {}) => {
    if (!keepStreaming) {
      setIsStreaming(false);
    }
    setIsReasoningActive(false);
    setLiveStatus(null);
  }, []);

  const abortConversationRuns = useCallback((convId) => {
    if (!convId || !activeRunsRef?.current) return;
    for (const [rId, run] of activeRunsRef.current.entries()) {
      if (run.conversationId === convId) {
        run.agentCore?.abort();
        run.stopBackgroundExecution?.('✅ 完成: 已停止生成');
        activeRunsRef.current.delete(rId);
      }
    }
  }, [activeRunsRef]);

  // Shared execution engine for streaming chat response
  const executeChatStream = useCallback(async (historyMessages, options = {}) => {
    const streamConvId = options.targetConvId || currentConversationIdRef.current;
    const targetModelId = options.modelId || currentModelId;
    const targetProviderId = options.providerId || currentProviderId;
    const targetSkillIds = options.skillIds !== undefined ? options.skillIds : (selectedSkillIds || []);

    if (!targetModelId || historyMessages.length === 0 || !streamConvId) return { isError: true };

    const streamConv = conversationsRef.current.find(c => c.id === streamConvId)
      || (await LocalDB.getConversation(streamConvId));
    const isSchedConv = Boolean(options.isScheduledTask) || isScheduleConversation(streamConv);
    const shouldSyncScheduleWidget = isSchedConv && !options.managedByScheduleEngine && Boolean(streamConv);

    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const startedAt = Date.now();

    const activeConfig = providerConfigs[targetProviderId] || {};
    const provider = createProvider(targetProviderId, activeConfig);

    // 1. Dynamic 80% Context Compression check
    const compressionThreshold = getCompressionThreshold(targetModelId);
    const currentTokens = estimateFullContextTokens({
      systemPrompt: 'System',
      messages: historyMessages
    }).totalTokens;

    if (currentTokens >= compressionThreshold && historyMessages.length >= 3) {
      setIsCompressing(true);
      try {
        const autoCompResult = await ContextCompressor.compressIfNeeded({
          conversationId: streamConvId,
          messages: historyMessages,
          provider,
          model: targetModelId,
          force: false
        });
        if (autoCompResult?.compressed) {
          if (currentConversationIdRef.current === streamConvId) {
            setActiveSummary(autoCompResult.summary);
          }
        }
      } catch (compErr) {
        console.warn('[Auto compression failed, proceeding with standard request]:', compErr);
      } finally {
        setIsCompressing(false);
      }
    }

    // 2. Build model request messages (uses compressed summary if available)
    const modelRequestMessages = await ContextCompressor.buildRequestContextMessages({
      conversationId: streamConvId,
      messages: historyMessages
    });

    // 2.5 Pre-calculate deterministic skill calculations (e.g. Meihua Divination Engine)
    const initialToolExecutions = buildInitialSkillToolExecutions(historyMessages, targetSkillIds, startedAt);

    const assistantMsgId = `msg_${Date.now()}_a`;
    const assistantMsg = {
      id: assistantMsgId,
      conversationId: streamConvId,
      role: 'assistant',
      modelName: targetModelId.split('/').pop(),
      content: '',
      thinkingContent: '',
      tool_calls: null,
      toolExecutions: [...initialToolExecutions], // Live UI state: [{ toolCallId, toolName, status, args, result }]
      startedAt,
      createdAt: startedAt,
      ordinal: historyMessages.length
    };

    NativeStreamClient.startBackgroundExecution('正在背景接收 AI 回應…');
    let stoppedBackgroundExecution = false;
    const safeStopBackgroundExecution = (completionText = '') => {
      if (!stoppedBackgroundExecution) {
        stoppedBackgroundExecution = true;
        NativeStreamClient.stopBackgroundExecution(completionText);
      }
    };

    if (currentConversationIdRef.current === streamConvId) {
      setMessages([...historyMessages, assistantMsg]);
      setIsStreaming(true);
      setIsReasoningActive(true);
      setLiveStatus({ phase: 'thinking', meta: {} });
    }

    const agent = new AgentCore(provider);
    activeRunsRef.current.set(runId, {
      conversationId: streamConvId,
      agentCore: agent,
      liveAssistantMsg: assistantMsg,
      stopBackgroundExecution: safeStopBackgroundExecution
    });

    const payloadForAgent = modelRequestMessages.map(m => ({
      role: m.role,
      content: m.content,
      ...(m.images ? { images: m.images } : {}),
      ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
      ...(m.tool_call_id ? { tool_call_id: m.tool_call_id, name: m.name } : {})
    }));

    let accumulatedContent = '';
    let accumulatedThinking = '';
    let liveToolExecutions = [...initialToolExecutions];
    let latestReportedUsage = null;

    const updateLiveRunState = () => {
      const runRecord = activeRunsRef.current.get(runId);
      if (runRecord) {
        runRecord.liveAssistantMsg = {
          ...assistantMsg,
          content: accumulatedContent,
          thinkingContent: accumulatedThinking,
          tool_calls: assistantMsg.tool_calls || null,
          toolExecutions: [...liveToolExecutions]
        };
      }
    };

    let renderTimer = null;
    let lastRenderTime = 0;
    const RENDER_INTERVAL_MS = 40; // ~25 FPS throttling

    const commitUIRender = () => {
      if (renderTimer) {
        clearTimeout(renderTimer);
        renderTimer = null;
      }
      if (currentConversationIdRef.current !== streamConvId) return;
      const currentMsgState = {
        ...assistantMsg,
        content: accumulatedContent,
        thinkingContent: accumulatedThinking,
        toolExecutions: [...liveToolExecutions]
      };
      setMessages(prev => upsertTrailingAssistantMessage(prev, assistantMsgId, currentMsgState));
    };

    const scheduleUIRender = () => {
      if (currentConversationIdRef.current !== streamConvId) return;
      const now = Date.now();
      if (now - lastRenderTime >= RENDER_INTERVAL_MS) {
        lastRenderTime = now;
        if (renderTimer) {
          clearTimeout(renderTimer);
          renderTimer = null;
        }
        commitUIRender();
      } else if (!renderTimer) {
        renderTimer = setTimeout(() => {
          renderTimer = null;
          lastRenderTime = Date.now();
          commitUIRender();
        }, RENDER_INTERVAL_MS - (now - lastRenderTime));
      }
    };

    let streamHadError = false;
    let resolvedFinalContent = '';
    let resolvedWidgetSummary = '';

    await agent.runChat({
      runId,
      messages: payloadForAgent,
      model: targetModelId,
      selectedSkillIds: targetSkillIds,
      extraSystemPrompt: options.extraSystemPrompt || (isSchedConv ? SCHEDULE_SUMMARY_DIRECTIVE : ''),
      includeOptionsDirective: isSchedConv ? false : true,
      onThinking: (delta) => {
        accumulatedThinking += delta;
        updateLiveRunState();
        if (currentConversationIdRef.current === streamConvId) {
          setIsReasoningActive(true);
          scheduleUIRender();
        }
      },
      onContent: (delta) => {
        accumulatedContent += delta;
        updateLiveRunState();
        if (currentConversationIdRef.current === streamConvId) {
          setIsReasoningActive(false);
          scheduleUIRender();
        }
      },
      onStatusChange: (status) => {
        if (currentConversationIdRef.current === streamConvId) {
          setLiveStatus(status);
        }
        if (status?.phase && !stoppedBackgroundExecution) {
          const phaseTextMap = {
            searching: '⏳ 正在背景搜尋資料…',
            retrying: '⏳ 正在調整關鍵字重搜…',
            reading: '⏳ 正在背景閱讀來源網頁…',
            tool: status?.meta?.toolName
              ? `⏳ 正在背景執行工具：${status.meta.toolName}…`
              : '⏳ 正在背景執行工具…',
            organizing: '⏳ 正在整理 AI 回覆…',
            generating: '⏳ 正在背景接收 AI 回應…'
          };
          const mappedText = phaseTextMap[status.phase];
          if (mappedText) {
            NativeStreamClient.updateBackgroundNotification(mappedText);
          }
        }
      },
      onToolStart: (toolCalls) => {
        if (renderTimer) {
          clearTimeout(renderTimer);
          renderTimer = null;
        }
        accumulatedContent = ''; // Clear draft tool JSON arguments
        liveToolExecutions = mergeToolStartExecutions(liveToolExecutions, toolCalls);
        updateLiveRunState();
        if (currentConversationIdRef.current === streamConvId) {
          setIsReasoningActive(false);
          const currentMsgState = {
            ...assistantMsg,
            content: '',
            thinkingContent: accumulatedThinking,
            tool_calls: toolCalls,
            toolExecutions: [...liveToolExecutions]
          };
          setMessages(prev => upsertTrailingAssistantMessage(prev, assistantMsgId, currentMsgState));
        }
      },
      onToolStatus: ({ toolCallId, status, args }) => {
        liveToolExecutions = updateToolExecutionStatus(liveToolExecutions, { toolCallId, status, args });
        updateLiveRunState();
        if (currentConversationIdRef.current === streamConvId) {
          const currentMsgState = {
            ...assistantMsg,
            content: accumulatedContent,
            thinkingContent: accumulatedThinking,
            toolExecutions: [...liveToolExecutions]
          };
          setMessages(prev => upsertTrailingAssistantMessage(prev, assistantMsgId, currentMsgState));
        }
      },
      onToolResult: ({ toolCallId, args, result }) => {
        liveToolExecutions = completeToolExecutionResult(liveToolExecutions, { toolCallId, args, result });
        updateLiveRunState();
        if (currentConversationIdRef.current === streamConvId) {
          const currentMsgState = {
            ...assistantMsg,
            content: accumulatedContent,
            thinkingContent: accumulatedThinking,
            toolExecutions: [...liveToolExecutions]
          };
          setMessages(prev => upsertTrailingAssistantMessage(prev, assistantMsgId, currentMsgState));
        }
      },
      onUsage: (rawUsage) => {
        latestReportedUsage = normalizeApiUsage(rawUsage);
      },
      onDone: async (doneData) => {
        if (renderTimer) {
          clearTimeout(renderTimer);
          renderTimer = null;
        }
        if (finalizedRunsRef.current.has(runId)) return;
        recordFinalizedRun(finalizedRunsRef.current, runId);
        activeRunsRef.current.delete(runId);

        const completedAt = Date.now();
        const durationMs = completedAt - startedAt;

        const finalNormalizedUsage = doneData?.usage ? normalizeApiUsage(doneData.usage) : latestReportedUsage;
        let finalContentToDisplay = (doneData?.content || accumulatedContent || '').trim();
        let finalThinkingToDisplay = accumulatedThinking;

        if (!finalContentToDisplay && accumulatedThinking.trim()) {
          finalContentToDisplay = accumulatedThinking.replace(/<\/?think>/gi, '').trim();
          finalThinkingToDisplay = '';
        }

        // If content is merely raw JSON tool arguments, fallback to empty
        if (
          (finalContentToDisplay.startsWith('{') && finalContentToDisplay.endsWith('}') && finalContentToDisplay.includes('"query"')) ||
          (finalContentToDisplay.startsWith('```json') && finalContentToDisplay.includes('"query"'))
        ) {
          finalContentToDisplay = '';
        }

        let storedContent = finalContentToDisplay;
        let widgetSummary = null;
        if (isSchedConv) {
          const extracted = extractScheduleResultAndSummary(finalContentToDisplay, { isFailed: false });
          storedContent = extracted.fullContent;
          widgetSummary = extracted.summary;
          resolvedWidgetSummary = widgetSummary;
        }
        resolvedFinalContent = storedContent;

        const finalAssistantMsg = {
          ...assistantMsg,
          content: storedContent,
          ...(widgetSummary ? { widgetSummary } : {}),
          thinkingContent: finalThinkingToDisplay,
          tool_calls: assistantMsg.tool_calls || null,
          toolExecutions: liveToolExecutions,
          usage: finalNormalizedUsage,
          startedAt,
          completedAt,
          durationMs
        };

        // Persist single consolidated assistant message (avoids orphaned rows in DB)
        await LocalDB.saveMessage(finalAssistantMsg);

        // If the user interactively updated a scheduled task conversation (save & send / follow-up / regenerate),
        // immediately sync the updated summary & full content back to the scheduled task and desktop widget.
        if (shouldSyncScheduleWidget && !doneData?.aborted) {
          try {
            await syncRegeneratedScheduleConversation(streamConv, {
              content: storedContent || finalContentToDisplay,
              widgetSummary: widgetSummary || '',
              isError: false,
              providerConfigs
            });
          } catch (syncErr) {
            console.warn('[useMobileChat] Sync schedule conversation to widget failed:', syncErr);
          }
        }

        if (currentConversationIdRef.current === streamConvId) {
          setIsStreaming(false);
          setIsReasoningActive(false);
          setLiveStatus(null);
          setMessages(prev => {
            if (prev.length === 0) return prev;
            const lastIdx = prev.length - 1;
            return [
              ...prev.slice(0, lastIdx),
              finalAssistantMsg
            ];
          });
        }

        // Resolve initial title snapshot so foreground notification updates immediately upon completion
        const existingConvSnapshot = conversationsRef.current.find(c => c.id === streamConvId);
        const immediateStageText = doneData?.aborted
          ? '✅ 完成: 已停止生成'
          : formatStageNotificationText({
              title: existingConvSnapshot?.title || '',
              content: storedContent || finalContentToDisplay,
              isError: false
            });

        // Stop background execution lock held for this stream and update notification to completed state
        safeStopBackgroundExecution(immediateStageText);

        // Smart Title generation for first turn via LLM (skip for scheduled tasks to preserve task name)
        let resolvedTitle = null;
        if (historyMessages.length === 1 && historyMessages[0].role === 'user' && !isSchedConv) {
          try {
            const titleProvider = createProvider(currentProviderId, activeConfig);
            const generatedTitle = await generateTitleFromPrompt({
              prompt: historyMessages[0].content,
              provider: titleProvider,
              model: currentModelId
            });
            const existingConv = conversationsRef.current.find(c => c.id === streamConvId);
            const isMeihuaConv = existingConv?.type === 'meihua' || existingConv?.skillIds?.includes('meihua');
            const cleanTitle = isMeihuaConv && (!generatedTitle || generatedTitle === '新對話')
              ? '梅花易數占卜'
              : generatedTitle;

            if (cleanTitle && cleanTitle.length >= 2) {
              resolvedTitle = cleanTitle;
              await LocalDB.saveConversation({
                id: streamConvId,
                title: cleanTitle,
                ...(isMeihuaConv ? { type: 'meihua' } : {}),
                updatedAt: Date.now()
              });
              setConversations(prev => prev.map(c => c.id === streamConvId ? { ...c, title: cleanTitle, ...(isMeihuaConv ? { type: 'meihua' } : {}) } : c));
            }
          } catch (_) {}
        }

        // Resolve conversation title for background notification
        let convTitle = resolvedTitle;
        if (!convTitle) {
          const currentConv = conversationsRef.current.find(c => c.id === streamConvId);
          convTitle = currentConv?.title;
        }
        if (!convTitle) {
          try {
            const dbConv = await LocalDB.getConversation(streamConvId);
            convTitle = dbConv?.title;
          } catch (_) {}
        }

        // Refresh foreground notification text if a fresh conversation title was resolved
        if (resolvedTitle && !doneData?.aborted) {
          NativeStreamClient.updateBackgroundNotification(
            formatStageNotificationText({
              title: resolvedTitle,
              content: storedContent || finalContentToDisplay,
              isError: false
            })
          );
        }

        // Background stream completion notification for regular chats (scheduled tasks notify in scheduleEngine)
        const isBackground = typeof document !== 'undefined' && (document.hidden || currentConversationIdRef.current !== streamConvId);
        if (isBackground && !options.managedByScheduleEngine && !doneData?.aborted) {
          const notifContent = widgetSummary || storedContent || finalContentToDisplay;
          NotificationService.sendCompletionNotification({
            conversationId: streamConvId,
            title: formatCompletionTitle({
              title: convTitle || '',
              content: notifContent,
              isError: false
            }),
            body: notifContent,
            isError: false
          });
        }

        // Process follow-up message queued while streaming
        if (queuedFollowUpRef.current && queuedFollowUpRef.current.conversationId === streamConvId) {
          queuedFollowUpRef.current = null;
          setTimeout(async () => {
            const allMsgs = await LocalDB.getMessages(streamConvId);
            executeChatStream(allMsgs, {
              targetConvId: streamConvId,
              modelId: targetModelId,
              providerId: targetProviderId,
              skillIds: targetSkillIds
            });
          }, 300);
        }
      },
      onError: async (err) => {
        streamHadError = true;
        if (renderTimer) {
          clearTimeout(renderTimer);
          renderTimer = null;
        }
        safeStopBackgroundExecution(
          formatStageNotificationText({
            content: err?.message || '網路或模型回應異常',
            isError: true
          })
        );
        if (finalizedRunsRef.current.has(runId)) return;
        recordFinalizedRun(finalizedRunsRef.current, runId);
        activeRunsRef.current.delete(runId);

        const completedAt = Date.now();
        const durationMs = completedAt - startedAt;
        const errMsg = `\n[錯誤]: ${err.message}`;

        const finalAssistantMsg = {
          ...assistantMsg,
          content: (accumulatedContent || '') + errMsg,
          thinkingContent: accumulatedThinking,
          toolExecutions: liveToolExecutions,
          startedAt,
          completedAt,
          durationMs
        };

        await LocalDB.saveMessage(finalAssistantMsg);

        if (shouldSyncScheduleWidget) {
          try {
            await syncRegeneratedScheduleConversation(streamConv, {
              content: finalAssistantMsg.content,
              isError: true,
              providerConfigs
            });
          } catch (syncErr) {
            console.warn('[useMobileChat] Sync failed schedule conversation to widget failed:', syncErr);
          }
        }

        if (currentConversationIdRef.current === streamConvId) {
          setIsStreaming(false);
          setIsReasoningActive(false);
          setLiveStatus(null);
          setMessages(prev => {
            if (prev.length === 0) return prev;
            const lastIdx = prev.length - 1;
            return [
              ...prev.slice(0, lastIdx),
              finalAssistantMsg
            ];
          });
        }

        // Background error notification for regular chats (scheduled tasks notify in scheduleEngine)
        const isBackground = typeof document !== 'undefined' && (document.hidden || currentConversationIdRef.current !== streamConvId);
        if (isBackground && !options.managedByScheduleEngine) {
          let convTitle = conversationsRef.current.find(c => c.id === streamConvId)?.title;
          if (!convTitle) {
            try {
              convTitle = (await LocalDB.getConversation(streamConvId))?.title;
            } catch (_) {}
          }
          NotificationService.sendCompletionNotification({
            conversationId: streamConvId,
            title: formatCompletionTitle({
              title: convTitle || 'AI 回答失敗',
              isError: true
            }),
            body: `錯誤: ${err.message}`,
            isError: true
          });
        }
      }
    });

    return {
      isError: streamHadError,
      content: resolvedFinalContent,
      widgetSummary: resolvedWidgetSummary
    };
  }, [
    currentModelId,
    currentProviderId,
    providerConfigs,
    selectedSkillIds,
    activeRunsRef,
    currentConversationIdRef,
    conversationsRef,
    setConversations,
    setMessages,
    setActiveSummary,
    setIsCompressing
  ]);

  // Execute an isolated scheduled task run (never mixed into normal user chat history)
  const simulateUserChat = useCallback(async ({
    taskId = null,
    runId = null,
    startedAt: customStartedAt = null,
    existingConversationId = null,
    title,
    runTitle = null,
    prompt,
    skillIds,
    providerId,
    modelId,
    extraSystemPrompt = '',
    shouldSwitchView = false
  }) => {
    const startedAt = typeof customStartedAt === 'number' ? customStartedAt : Date.now();
    const resolvedRunId = runId || `run_${taskId || 'task'}_${startedAt}`;
    const convId = `conv_task_${taskId ? `${taskId}_` : ''}${startedAt}`;
    const pId = providerId || currentProviderId;
    const mId = modelId || currentModelId || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
    const skills = skillIds || ['daily-fortune'];
    const formattedTitle = runTitle || formatScheduleRunTitle(title || '排程任務', startedAt);

    const newConv = {
      id: convId,
      title: formattedTitle,
      historyTitle: formattedTitle,
      taskName: title || '排程任務',
      providerId: pId,
      modelId: mId,
      skillIds: skills,
      type: 'schedule',
      scheduleId: taskId,
      runId: resolvedRunId,
      executedAt: startedAt,
      createdAt: startedAt,
      updatedAt: startedAt
    };

    await LocalDB.saveConversation(newConv);
    setConversations(prev => [newConv, ...prev]);

    const userMsg = {
      id: `msg_${startedAt}_u`,
      conversationId: convId,
      role: 'user',
      content: prompt,
      createdAt: startedAt,
      ordinal: 0
    };

    await LocalDB.saveMessage(userMsg);

    if (shouldSwitchView) {
      currentConversationIdRef.current = convId;
      setCurrentConversationId(convId);
      setSelectedSkillIds(skills);
      setMessages([userMsg]);
    }

    // Launch real-time streaming generation in isolated schedule context
    const streamRes = await executeChatStream([userMsg], {
      targetConvId: convId,
      modelId: mId,
      providerId: pId,
      skillIds: skills,
      isScheduledTask: true,
      managedByScheduleEngine: true,
      taskId,
      runId: resolvedRunId,
      extraSystemPrompt: extraSystemPrompt || SCHEDULE_SUMMARY_DIRECTIVE
    });

    return {
      conversationId: convId,
      runId: resolvedRunId,
      isError: Boolean(streamRes?.isError),
      content: streamRes?.content || '',
      widgetSummary: streamRes?.widgetSummary || ''
    };
  }, [
    currentProviderId,
    currentModelId,
    executeChatStream,
    setConversations,
    currentConversationIdRef,
    setCurrentConversationId,
    setSelectedSkillIds,
    setMessages
  ]);

  // Stop Generation for current active conversation
  const stopGeneration = useCallback(() => {
    abortConversationRuns(currentConversationIdRef.current);
    resetStreamViewState();
  }, [abortConversationRuns, currentConversationIdRef, resetStreamViewState]);

  return {
    isStreaming,
    setIsStreaming,
    isReasoningActive,
    liveStatus,
    queuedFollowUpRef,
    resetStreamViewState,
    abortConversationRuns,
    executeChatStream,
    simulateUserChat,
    stopGeneration
  };
}
