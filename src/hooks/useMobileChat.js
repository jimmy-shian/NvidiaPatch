import { useState, useCallback, useRef } from 'react';
import { LocalDB } from '../core/storage/localDatabase';
import { ContextCompressor } from '../core/context/contextCompressor';
import { cleanFallbackTitle } from '../core/agent/titleGenerator';
import {
  isScheduleConversation,
  syncRegeneratedScheduleConversation
} from '../core/schedule/scheduleEngine';
import { useConversationStore } from './useConversationStore';
import { useChatStream } from './useChatStream';

export function useMobileChat({
  currentProviderId,
  currentModelId,
  providerConfigs,
  selectedSkillIds,
  setSelectedSkillIds,
  contextSettings
}) {
  const [input, setInput] = useState('');
  const [attachedImages, setAttachedImages] = useState([]);

  // Active runs registry: runId -> { conversationId, agentCore, liveAssistantMsg, stopBackgroundExecution }
  const activeRunsRef = useRef(new Map());
  const setIsStreamingRef = useRef(null);

  const addImages = useCallback((newImages) => {
    if (!newImages) return;
    const list = Array.isArray(newImages) ? newImages : [newImages];
    setAttachedImages(prev => [...prev, ...list]);
  }, []);

  const removeImage = useCallback((id) => {
    setAttachedImages(prev => prev.filter(img => img.id !== id));
  }, []);

  const clearImages = useCallback(() => {
    setAttachedImages([]);
  }, []);

  const store = useConversationStore({
    currentProviderId,
    currentModelId,
    providerConfigs,
    selectedSkillIds,
    setSelectedSkillIds,
    input,
    setInput,
    activeRunsRef,
    onStreamingStateChange: (active) => setIsStreamingRef.current?.(active)
  });

  const stream = useChatStream({
    currentProviderId,
    currentModelId,
    providerConfigs,
    selectedSkillIds,
    setSelectedSkillIds,
    activeRunsRef,
    currentConversationIdRef: store.currentConversationIdRef,
    conversationsRef: store.conversationsRef,
    setConversations: store.setConversations,
    setCurrentConversationId: store.setCurrentConversationId,
    setMessages: store.setMessages,
    setActiveSummary: store.setActiveSummary,
    setIsCompressing: store.setIsCompressing
  });

  setIsStreamingRef.current = stream.setIsStreaming;

  const newChat = useCallback(async () => {
    stream.resetStreamViewState();
    await store.createDraftChat({ type: null });
  }, [stream.resetStreamViewState, store.createDraftChat]);

  const newMeihuaChat = useCallback(async () => {
    stream.resetStreamViewState();
    await store.createDraftChat({ type: 'meihua' });
  }, [stream.resetStreamViewState, store.createDraftChat]);

  const selectConversation = useCallback(async (convId, options = {}) => {
    const switched = await store.selectConversation(convId, options, { isStreaming: stream.isStreaming });
    if (switched) {
      stream.resetStreamViewState({ keepStreaming: true });
    }
  }, [store.selectConversation, stream.isStreaming, stream.resetStreamViewState]);

  const deleteConversation = useCallback(async (convId) => {
    stream.abortConversationRuns(convId);
    await store.deleteConversationRecord(convId);
  }, [stream.abortConversationRuns, store.deleteConversationRecord]);

  const compressContext = useCallback(async () => {
    await store.compressContext({ isStreaming: stream.isStreaming });
  }, [store.compressContext, stream.isStreaming]);

  // Send new user message (supports queuing/sending while streaming)
  const sendMessage = useCallback(async (customText = null) => {
    const textToSend = (typeof customText === 'string' ? customText : input).trim();
    const hasImages = attachedImages.length > 0;
    if ((!textToSend && !hasImages) || !currentModelId) return;

    const currId = store.currentConversationId;
    const currConv = store.conversations.find(c => c.id === currId);

    // If stream is currently active, queue message with auxiliary prompt: [使用者又說: ...]
    if (stream.isStreaming) {
      const followUpText = `使用者又說: ${textToSend}`;
      const followUpMsg = {
        id: `msg_${Date.now()}_u`,
        conversationId: currId,
        role: 'user',
        content: followUpText,
        ...(hasImages ? { images: attachedImages.map(img => img.url) } : {}),
        createdAt: Date.now(),
        ordinal: store.messages.length + 1
      };

      await LocalDB.saveMessage(followUpMsg);
      store.setMessages(prev => [...prev, followUpMsg]);
      setInput('');
      setAttachedImages([]);
      stream.queuedFollowUpRef.current = followUpMsg;
      return;
    }

    const userMsg = {
      id: `msg_${Date.now()}_u`,
      conversationId: currId,
      role: 'user',
      content: textToSend,
      ...(hasImages ? { images: attachedImages.map(img => img.url) } : {}),
      createdAt: Date.now(),
      ordinal: store.messages.length
    };

    // If this is the first message in this conversation, persist conversation record to LocalDB
    if (store.messages.length === 0) {
      const isMeihuaConv = currConv?.type === 'meihua' || /<meihua-numbers/i.test(textToSend);

      const initialTitle = isMeihuaConv
        ? (textToSend ? cleanFallbackTitle(textToSend) : '梅花易數占卜')
        : (textToSend ? cleanFallbackTitle(textToSend) : '圖片分析');
      const finalTitle = (initialTitle && initialTitle !== '新對話') ? initialTitle : (isMeihuaConv ? '梅花易數占卜' : '新對話');

      const convToSave = {
        id: currId,
        title: currConv?.title && currConv.title !== '新對話' && !currConv.title.includes('<meihua-numbers') ? currConv.title : finalTitle,
        providerId: currentProviderId,
        modelId: currentModelId,
        skillIds: isMeihuaConv && !selectedSkillIds?.includes('meihua') ? [...(selectedSkillIds || []), 'meihua'] : (selectedSkillIds || []),
        ...(isMeihuaConv ? { type: 'meihua' } : (currConv?.type ? { type: currConv.type } : {})),
        updatedAt: Date.now()
      };
      await LocalDB.saveConversation(convToSave);
      store.setConversations(prev => prev.map(c => c.id === currId ? { ...c, ...convToSave, title: convToSave.title } : c));
    }

    await LocalDB.saveMessage(userMsg);
    setInput('');
    setAttachedImages([]);

    await stream.executeChatStream([...store.messages, userMsg]);
  }, [
    input,
    attachedImages,
    currentModelId,
    stream.isStreaming,
    stream.queuedFollowUpRef,
    stream.executeChatStream,
    store.currentConversationId,
    store.messages,
    store.conversations,
    store.setMessages,
    store.setConversations,
    currentProviderId,
    selectedSkillIds
  ]);

  // Regenerate / Retry response
  const regenerate = useCallback(async () => {
    if (store.messages.length === 0 || stream.isStreaming) return;

    stream.abortConversationRuns(store.currentConversationId);

    let baseHistory = [...store.messages];
    const lastMsg = baseHistory[baseHistory.length - 1];

    if (lastMsg.role === 'assistant') {
      await LocalDB.deleteMessage(lastMsg.id);
      baseHistory = baseHistory.slice(0, -1);
    }

    if (baseHistory.length === 0) return;

    await stream.executeChatStream(baseHistory);
  }, [store.messages, stream.isStreaming, store.currentConversationId, stream.abortConversationRuns, stream.executeChatStream]);

  // Edit message
  const editMessage = useCallback(async (msgId, newContent) => {
    const targetIdx = store.messages.findIndex(m => m.id === msgId);
    if (targetIdx === -1) return;

    const targetMsg = store.messages[targetIdx];
    const updatedMsg = { ...targetMsg, content: newContent };

    await LocalDB.updateMessage(msgId, { content: newContent });

    if (targetMsg.role === 'user') {
      await ContextCompressor.invalidateSummaryIfNeeded(store.currentConversationId, msgId, store.messages);
      const updatedSummary = await LocalDB.getConversationSummary(store.currentConversationId);
      store.setActiveSummary(updatedSummary || null);
      await LocalDB.deleteMessagesAfter(store.currentConversationId, targetMsg.createdAt);
      const newHistory = [...store.messages.slice(0, targetIdx), updatedMsg];
      store.setMessages(newHistory);
      await stream.executeChatStream(newHistory);
    } else {
      const updatedList = store.messages.map(m => m.id === msgId ? updatedMsg : m);
      store.setMessages(updatedList);
      const activeConv = store.conversationsRef.current.find(c => c.id === store.currentConversationId)
        || (store.currentConversationId ? await LocalDB.getConversation(store.currentConversationId) : null);
      const lastAssistantMsg = [...updatedList].reverse().find(m => m.role === 'assistant');
      if (activeConv && isScheduleConversation(activeConv) && lastAssistantMsg?.id === msgId) {
        try {
          await syncRegeneratedScheduleConversation(activeConv, {
            content: newContent,
            isError: false,
            providerConfigs
          });
        } catch (syncErr) {
          console.warn('[useMobileChat] Sync edited assistant message to widget failed:', syncErr);
        }
      }
    }
  }, [
    store.messages,
    store.currentConversationId,
    store.conversationsRef,
    store.setActiveSummary,
    store.setMessages,
    providerConfigs,
    stream.executeChatStream
  ]);

  return {
    conversations: store.conversations,
    currentConversationId: store.currentConversationId,
    isConversationsLoaded: store.isConversationsLoaded,
    messages: store.messages,
    input,
    setInput,
    activeSummary: store.activeSummary,
    isStreaming: stream.isStreaming,
    isReasoningActive: stream.isReasoningActive,
    isCompressing: store.isCompressing,
    liveStatus: stream.liveStatus,
    contextStats: store.contextStats,
    compressionToast: store.compressionToast,
    compressContext,
    newChat,
    newMeihuaChat,
    selectConversation,
    renameConversation: store.renameConversation,
    deleteConversation,
    sendMessage,
    simulateUserChat: stream.simulateUserChat,
    stopGeneration: stream.stopGeneration,
    regenerate,
    deleteMessage: store.deleteMessage,
    editMessage,
    attachedImages,
    setAttachedImages,
    addImages,
    removeImage,
    clearImages
  };
}
