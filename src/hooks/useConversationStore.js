import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { LocalDB } from '../core/storage/localDatabase';
import { createProvider } from '../core/providers';
import { ContextCompressor } from '../core/context/contextCompressor';
import { estimateFullContextTokens, projectNextTurnContext } from '../core/context/tokenManager';
import { getCompressionThreshold, getModelContextInfo } from '../core/context/modelLimits';
import {
  syncPendingNativeTaskResults,
  isScheduleConversation
} from '../core/schedule/scheduleEngine';

export function useConversationStore({
  currentProviderId,
  currentModelId,
  providerConfigs,
  selectedSkillIds,
  setSelectedSkillIds,
  input,
  setInput,
  activeRunsRef,
  onStreamingStateChange
}) {
  const [conversations, setConversations] = useState([]);
  const [currentConversationId, setCurrentConversationId] = useState(null);
  const [isConversationsLoaded, setIsConversationsLoaded] = useState(false);
  const [convReloadToken, setConvReloadToken] = useState(0);
  const [messages, setMessages] = useState([]);
  const [activeSummary, setActiveSummary] = useState(null);
  const [isCompressing, setIsCompressing] = useState(false);
  const [compressionToast, setCompressionToast] = useState(null);

  const currentConversationIdRef = useRef(null);
  currentConversationIdRef.current = currentConversationId;

  const conversationsRef = useRef([]);
  conversationsRef.current = conversations;

  const onStreamingStateChangeRef = useRef(onStreamingStateChange);
  onStreamingStateChangeRef.current = onStreamingStateChange;

  const loadMessagesGenRef = useRef(0); // Anti-race condition generation counter
  const cleanedConvsRef = useRef(new Set());

  // Load conversations on mount and whenever native background execution updates LocalDB
  const loadConversations = useCallback(async ({ preserveSelection = true } = {}) => {
    try {
      await syncPendingNativeTaskResults();
      const rawList = await LocalDB.getConversations();
      let scheduledTasks = [];
      try {
        scheduledTasks = await LocalDB.getScheduledTasks();
      } catch (_) {}
      const knownScheduleConvIds = new Set();
      const convIdToTaskId = new Map();
      for (const t of scheduledTasks) {
        if (!t) continue;
        if (t.conversationId) {
          knownScheduleConvIds.add(t.conversationId);
          convIdToTaskId.set(t.conversationId, t.id);
        }
        if (t.latestResult?.conversationId) {
          knownScheduleConvIds.add(t.latestResult.conversationId);
          convIdToTaskId.set(t.latestResult.conversationId, t.id);
        }
        if (Array.isArray(t.runHistory)) {
          for (const r of t.runHistory) {
            if (r?.conversationId) {
              knownScheduleConvIds.add(r.conversationId);
              convIdToTaskId.set(r.conversationId, t.id);
            }
          }
        }
      }

      const validList = [];
      for (const conv of rawList) {
        const msgs = await LocalDB.getMessages(conv.id);
        if (msgs && msgs.length > 0) {
          const isSched = isScheduleConversation(conv) || knownScheduleConvIds.has(conv.id);
          const hasMeihuaFeature = !isSched && (conv.type === 'meihua' ||
            (Array.isArray(conv.skillIds) && conv.skillIds.includes('meihua')));

          let cleanTitle = conv.title || '';
          if (cleanTitle.includes('<meihua-numbers')) {
            cleanTitle = cleanTitle.replace(/<meihua-numbers[^>]*>.*?<\/meihua-numbers>/gi, '').replace(/<meihua-numbers[^>]*\/>/gi, '').trim();
          }

          const inferredScheduleId = isSched ? (conv.scheduleId || conv.taskId || convIdToTaskId.get(conv.id) || null) : null;
          const normalizedConv = {
            ...conv,
            ...(isSched
              ? { type: 'schedule', ...(inferredScheduleId ? { scheduleId: inferredScheduleId } : {}) }
              : (hasMeihuaFeature ? { type: 'meihua' } : {})),
            title: cleanTitle || conv.title || '新對話'
          };

          if (
            normalizedConv.type !== conv.type ||
            normalizedConv.title !== conv.title ||
            normalizedConv.scheduleId !== conv.scheduleId
          ) {
            await LocalDB.saveConversation(normalizedConv);
          }

          validList.push(normalizedConv);
        } else {
          await LocalDB.deleteConversation(conv.id);
          await LocalDB.deleteConversationSummary(conv.id);
        }
      }

      const generalConvs = validList.filter(c => !isScheduleConversation(c));

      if (generalConvs.length > 0) {
        setConversations(prev => {
          // Preserve any current unsaved draft conversation if it's currently selected
          const currId = currentConversationIdRef.current;
          const draftCurr = currId && !validList.some(c => c.id === currId)
            ? prev.find(c => c.id === currId)
            : null;
          return draftCurr ? [draftCurr, ...validList] : validList;
        });
        let targetId = generalConvs[0].id;
        if (preserveSelection && currentConversationIdRef.current && validList.some(c => c.id === currentConversationIdRef.current)) {
          targetId = currentConversationIdRef.current;
        }
        if (!currentConversationIdRef.current || (!preserveSelection && targetId !== currentConversationIdRef.current)) {
          currentConversationIdRef.current = targetId;
          setCurrentConversationId(targetId);
        } else if (currentConversationIdRef.current === targetId) {
          setConvReloadToken(t => t + 1);
        }
      } else if (!currentConversationIdRef.current) {
        const draftConv = {
          id: `conv_${Date.now()}`,
          title: '新對話',
          providerId: currentProviderId,
          modelId: currentModelId,
          skillIds: (selectedSkillIds || []).filter(id => id !== 'meihua')
        };
        setConversations([draftConv, ...validList]);
        currentConversationIdRef.current = draftConv.id;
        setCurrentConversationId(draftConv.id);
      } else {
        setConversations(prev => {
          const currId = currentConversationIdRef.current;
          const draftCurr = currId && !validList.some(c => c.id === currId)
            ? prev.find(c => c.id === currId && !isScheduleConversation(c))
            : null;
          return draftCurr ? [draftCurr, ...validList] : validList;
        });
      }
    } finally {
      setIsConversationsLoaded(true);
    }
  }, []);

  useEffect(() => {
    loadConversations();
    const handleDbUpdated = () => {
      loadConversations({ preserveSelection: true });
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('localDbConversationsUpdated', handleDbUpdated);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('localDbConversationsUpdated', handleDbUpdated);
      }
    };
  }, [loadConversations]);

  // Load messages, summary, and skill settings with Anti-Race Condition Generation Protection
  useEffect(() => {
    if (!currentConversationId) return;

    const currentGen = ++loadMessagesGenRef.current;

    async function loadMessagesAndSummary() {
      const msgs = await LocalDB.getMessages(currentConversationId);
      const summary = await LocalDB.getConversationSummary(currentConversationId);
      if (loadMessagesGenRef.current !== currentGen) return; // Stale query discarded

      // Check if current conversation has an active background stream running
      let activeRunForConv = null;
      if (activeRunsRef?.current) {
        for (const run of activeRunsRef.current.values()) {
          if (run.conversationId === currentConversationId) {
            activeRunForConv = run;
            break;
          }
        }
      }
      onStreamingStateChangeRef.current?.(Boolean(activeRunForConv));

      // CRITICAL: If an active stream exists with a live in-flight assistant message not yet in DB, keep it in view!
      if (activeRunForConv?.liveAssistantMsg) {
        if (!msgs.some(m => m.id === activeRunForConv.liveAssistantMsg.id)) {
          setMessages([...msgs, activeRunForConv.liveAssistantMsg]);
        } else {
          setMessages(msgs);
        }
      } else {
        setMessages(msgs);
      }
      setActiveSummary(summary || null);

      const conv = await LocalDB.getConversation(currentConversationId);
      if (loadMessagesGenRef.current !== currentGen) return;

      const convSkills = Array.isArray(conv?.skillIds)
        ? conv.skillIds
        : (conv?.type === 'meihua' ? ['meihua'] : []);
      setSelectedSkillIds(convSkills);

      // Lazy one-time cleanup: only scan for orphaned protocol rows once per conversation per session
      if (!cleanedConvsRef.current.has(currentConversationId)) {
        cleanedConvsRef.current.add(currentConversationId);
        // Bound cleanup tracker to prevent unbounded memory growth
        if (cleanedConvsRef.current.size > 30) {
          const oldest = [...cleanedConvsRef.current].slice(0, cleanedConvsRef.current.size - 15);
          oldest.forEach(id => cleanedConvsRef.current.delete(id));
        }
        // Only scan DB if loaded messages actually contain orphans (fast in-memory check first)
        const hasOrphans = msgs.some(m => m.role === 'tool' || (m.role === 'assistant' && !m.content?.trim() && !m.thinkingContent?.trim() && (!m.toolExecutions || m.toolExecutions.length === 0)));
        if (hasOrphans) {
          await LocalDB.cleanupOrphanedToolMessages(currentConversationId);
          // Re-read after cleanup
          if (loadMessagesGenRef.current === currentGen) {
            const cleaned = await LocalDB.getMessages(currentConversationId);
            setMessages(cleaned);
          }
        }
      }
    }
    loadMessagesAndSummary();
  }, [currentConversationId, convReloadToken]);

  // Calculate live Context Token usage & Model limit (accounting for active compressed summary)
  const contextStats = useMemo(() => {
    const contextInfo = getModelContextInfo(currentModelId);
    const maxTokens = contextInfo.limit;
    const threshold = getCompressionThreshold(currentModelId);

    // Empty conversation has strictly 0 tokens
    if (messages.length === 0 && !input.trim()) {
      return {
        usedTokens: 0,
        maxTokens,
        threshold,
        isNearLimit: false,
        isOverThreshold: false,
        provenance: contextInfo.provenance,
        isAuthoritative: false
      };
    }

    // If an active summary exists, compute tokens based on the summary + remaining unsummarized messages
    if (activeSummary && activeSummary.summarizedUntilMessageId) {
      const lastIdx = messages.findIndex(m => m.id === activeSummary.summarizedUntilMessageId);
      const unsummarized = lastIdx !== -1 ? messages.slice(lastIdx + 1) : messages;

      const projectedTokens = estimateFullContextTokens({
        systemPrompt: 'System Prompt + Context',
        summary: activeSummary.summary || '',
        messages: unsummarized,
        currentInput: input
      }).totalTokens;

      const isNearLimit = projectedTokens >= Math.floor(threshold * 0.9);
      const isOverThreshold = projectedTokens >= threshold;

      return {
        usedTokens: projectedTokens,
        maxTokens,
        threshold,
        isNearLimit,
        isOverThreshold,
        provenance: 'compressed_summary',
        isAuthoritative: false
      };
    }

    // Find latest message with authoritative API usage
    let latestApiUsage = null;
    let messagesSinceLastUsage = [];

    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.usage && m.usage.totalTokens > 0) {
        latestApiUsage = m.usage;
        messagesSinceLastUsage = messages.slice(i + 1);
        break;
      }
    }

    if (!latestApiUsage) {
      messagesSinceLastUsage = messages;
    }

    const projectedTokens = projectNextTurnContext({
      lastAuthoritativeUsage: latestApiUsage,
      newMessagesSinceLastTurn: messagesSinceLastUsage,
      currentInput: input,
      systemPrompt: 'System Prompt + Context'
    });

    const isNearLimit = projectedTokens >= Math.floor(threshold * 0.9);
    const isOverThreshold = projectedTokens >= threshold;

    return {
      usedTokens: projectedTokens,
      maxTokens,
      threshold,
      isNearLimit,
      isOverThreshold,
      provenance: contextInfo.provenance,
      isAuthoritative: Boolean(latestApiUsage)
    };
  }, [currentModelId, messages, input, activeSummary]);

  const cleanupEmptyDraftConversation = useCallback(async (convId) => {
    if (!convId) return false;
    const currMsgs = await LocalDB.getMessages(convId);
    if (currMsgs.length === 0) {
      await LocalDB.deleteConversation(convId);
      await LocalDB.deleteConversationSummary(convId);
      return true;
    }
    return false;
  }, []);

  // Create new conversation (In-memory draft until first message is sent)
  const createDraftChat = useCallback(async ({ type = null } = {}) => {
    setActiveSummary(null);

    const currId = currentConversationIdRef.current;
    await cleanupEmptyDraftConversation(currId);

    const isMeihua = type === 'meihua';
    const newConv = {
      id: `conv_${Date.now()}`,
      title: isMeihua ? '梅花易數占卜' : '新對話',
      providerId: currentProviderId,
      modelId: currentModelId,
      skillIds: isMeihua ? ['meihua'] : (selectedSkillIds || []).filter(id => id !== 'meihua'),
      ...(isMeihua ? { type: 'meihua' } : {})
    };

    setConversations(prev => {
      const filtered = prev.filter(c => c.id !== currId || messages.length > 0);
      return [newConv, ...filtered];
    });
    setCurrentConversationId(newConv.id);
    if (isMeihua) {
      setSelectedSkillIds(['meihua']);
    } else {
      setSelectedSkillIds(prev => (Array.isArray(prev) ? prev.filter(id => id !== 'meihua') : []));
    }
    setMessages([]);
    setInput('');
  }, [currentProviderId, currentModelId, selectedSkillIds, messages.length, setSelectedSkillIds, setInput, cleanupEmptyDraftConversation]);

  // Select conversation WITHOUT aborting ongoing background streams
  const selectConversation = useCallback(async (convId, options = {}, { isStreaming = false } = {}) => {
    if (!convId) return false;
    const { forceReload = false } = options || {};
    const currId = currentConversationIdRef.current;

    // Ensure conversation exists in local conversations state if generated in background
    const dbConv = await LocalDB.getConversation(convId);
    if (dbConv) {
      setConversations(prev => {
        if (prev.some(c => c.id === convId)) {
          return prev.map(c => c.id === convId ? { ...c, ...dbConv } : c);
        }
        return [dbConv, ...prev];
      });
    }

    if (convId === currId) {
      if (forceReload) {
        setConvReloadToken(t => t + 1);
      }
      return false;
    }

    // Clean up current conversation if it is completely empty and not streaming
    if (currId && messages.length === 0 && !isStreaming) {
      const deleted = await cleanupEmptyDraftConversation(currId);
      if (deleted) {
        setConversations(prev => prev.filter(c => c.id !== currId));
      }
    }

    setActiveSummary(null);

    // If input contains leftover meihua numbers, clean it up when switching conversations
    setInput(prev => prev.replace(/<meihua-numbers[^>]*>.*?<\/meihua-numbers>|<meihua-numbers[^>]*\/>/gi, '').trimStart());

    // Switch active conversation ID (background generation continues untouched)
    currentConversationIdRef.current = convId;
    setCurrentConversationId(convId);
    setConvReloadToken(t => t + 1);
    return true;
  }, [messages.length, setInput, cleanupEmptyDraftConversation]);

  // Rename conversation
  const renameConversation = useCallback(async (convId, newTitle) => {
    const trimmed = newTitle?.trim();
    if (!trimmed) return;
    await LocalDB.saveConversation({
      id: convId,
      title: trimmed,
      updatedAt: Date.now()
    });
    setConversations(prev => prev.map(c => c.id === convId ? { ...c, title: trimmed } : c));
  }, []);

  // Delete conversation (caller aborts any active stream runs for convId first)
  const deleteConversationRecord = useCallback(async (convId) => {
    await LocalDB.deleteConversation(convId);
    await LocalDB.deleteConversationSummary(convId);

    setConversations(prev => {
      const updated = prev.filter(c => c.id !== convId);
      const updatedGeneral = updated.filter(c => !isScheduleConversation(c));
      if (currentConversationId === convId) {
        if (updatedGeneral.length > 0) {
          setCurrentConversationId(updatedGeneral[0].id);
        } else {
          const draftConv = {
            id: `conv_${Date.now()}`,
            title: '新對話',
            providerId: currentProviderId,
            modelId: currentModelId,
            skillIds: selectedSkillIds || []
          };
          setCurrentConversationId(draftConv.id);
          return [draftConv, ...updated];
        }
      }
      return updated;
    });
  }, [currentConversationId, currentProviderId, currentModelId, selectedSkillIds]);

  // Delete single message
  const deleteMessage = useCallback(async (msgId) => {
    await LocalDB.deleteMessage(msgId);
    setMessages(prev => prev.filter(m => m.id !== msgId));
    await ContextCompressor.invalidateSummaryIfNeeded(currentConversationId, msgId, messages);
    const updatedSummary = await LocalDB.getConversationSummary(currentConversationId);
    setActiveSummary(updatedSummary || null);
  }, [currentConversationId, messages]);

  // Manual Context Compression action
  const compressContext = useCallback(async ({ isStreaming = false } = {}) => {
    if (messages.length < 2 || isCompressing || isStreaming) return;
    setIsCompressing(true);

    const activeConfig = providerConfigs[currentProviderId] || {};
    const provider = createProvider(currentProviderId, activeConfig);
    const tokensBefore = contextStats.usedTokens;

    try {
      const result = await ContextCompressor.compressIfNeeded({
        conversationId: currentConversationId,
        messages,
        provider,
        model: currentModelId,
        force: true
      });

      if (result.compressed) {
        setActiveSummary(result.summary);
        const afterEstimate = estimateFullContextTokens({
          systemPrompt: 'System',
          summary: result.summary?.summary || '',
          messages: messages.slice(-result.recentCount),
          currentInput: input
        });
        const tokensAfter = afterEstimate.totalTokens;
        setCompressionToast(`上下文已壓縮 (${tokensBefore.toLocaleString()} → ${tokensAfter.toLocaleString()} tokens)`);
        setTimeout(() => setCompressionToast(null), 4000);
      } else {
        setCompressionToast('目前歷史訊息量適中，無需重複壓縮');
        setTimeout(() => setCompressionToast(null), 3000);
      }
    } catch (err) {
      console.error('[Manual compression error]:', err);
      setCompressionToast('壓縮暫時無法完成，保留原有完整歷史');
      setTimeout(() => setCompressionToast(null), 3000);
    } finally {
      setIsCompressing(false);
    }
  }, [messages, isCompressing, providerConfigs, currentProviderId, currentConversationId, currentModelId, contextStats.usedTokens, input]);

  return {
    conversations,
    setConversations,
    conversationsRef,
    currentConversationId,
    setCurrentConversationId,
    currentConversationIdRef,
    isConversationsLoaded,
    messages,
    setMessages,
    activeSummary,
    setActiveSummary,
    isCompressing,
    setIsCompressing,
    compressionToast,
    contextStats,
    loadConversations,
    createDraftChat,
    selectConversation,
    renameConversation,
    deleteConversationRecord,
    deleteMessage,
    compressContext
  };
}
