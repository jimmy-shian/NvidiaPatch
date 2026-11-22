import { useState, useCallback, useRef, useEffect } from 'react';
import { buildSkillSystemMessage } from '../components/Playground/divinationSkills';

let msgIdSeq = 0;
function createMessageId(prefix = 'msg') {
  msgIdSeq += 1;
  return `${prefix}-${Date.now()}-${msgIdSeq}`;
}

function stripFakeChars(value) {
  return typeof value === 'string' ? value.replace(/\uE000+/g, '') : value;
}

function waitAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function extractReadableError(status, rawText) {
  if (!rawText) return `Error (HTTP ${status}): Unable to test model`;
  try {
    const parsed = JSON.parse(rawText);
    const msg = parsed?.error?.message || parsed?.error || parsed?.message;
    if (typeof msg === 'string' && msg.trim()) {
      return `Error (HTTP ${status}): ${msg.trim()}`;
    }
  } catch (_) {
    // 非 JSON 時維持原樣
  }
  return `Error (HTTP ${status}): ${rawText}`;
}

/**
 * 將前端對話歷史轉換為標準 OpenAI / NVIDIA NIM API messages 陣列
 * - 剔除前端 UI 專用欄位（id, thinkingContent, model, isError, aborted 等）
 * - 跳過錯誤回覆或未產出文字的空白助手訊息，避免汙染上下文
 * - 支援多模態圖片附件（image_url）
 */
export function buildApiMessages(history, selectedSkillIds = []) {
  const apiMessages = [];
  const skillSystemMessage = buildSkillSystemMessage(selectedSkillIds);
  if (skillSystemMessage) {
    apiMessages.push({ role: 'system', content: skillSystemMessage });
  }

  for (const msg of history || []) {
    if (!msg || !msg.role) continue;
    if (msg.isError) continue;

    if (msg.role === 'user') {
      const text = typeof msg.content === 'string' ? msg.content : '';
      const images = Array.isArray(msg.images) ? msg.images.filter(img => img && img.url) : [];
      if (images.length > 0) {
        const parts = [];
        if (text.trim()) {
          parts.push({ type: 'text', text });
        }
        for (const img of images) {
          parts.push({
            type: 'image_url',
            image_url: { url: img.url }
          });
        }
        apiMessages.push({ role: 'user', content: parts });
      } else {
        apiMessages.push({ role: 'user', content: text });
      }
      continue;
    }

    if (msg.role === 'assistant') {
      const text = typeof msg.content === 'string' ? msg.content : '';
      if (!text.trim()) continue;
      apiMessages.push({ role: 'assistant', content: text });
      continue;
    }

    if (msg.role === 'system' && typeof msg.content === 'string' && msg.content.trim()) {
      apiMessages.push({ role: 'system', content: msg.content });
    }
  }

  return apiMessages;
}

export default function usePlaygroundChat(gatewayUrl, adminToken) {
  const [selectedTestModel, setSelectedTestModel] = useState('');
  const [chatHistory, setChatHistory] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [isChatting, setIsChatting] = useState(false);
  const [selectedSkillIds, setSelectedSkillIds] = useState([]);
  const [attachedImages, setAttachedImages] = useState([]);
  const [reasoningEffort, setReasoningEffort] = useState('');
  const [maxTokens, setMaxTokens] = useState('');
  const [temperature, setTemperature] = useState('');
  const [modelCapabilities, setModelCapabilities] = useState({});
  const [verifiedModelAliases, setVerifiedModelAliases] = useState({});
  const [isProbingVision, setIsProbingVision] = useState(false);

  const chatHistoryRef = useRef(chatHistory);
  chatHistoryRef.current = chatHistory;

  const isChattingRef = useRef(isChatting);
  isChattingRef.current = isChatting;

  const abortControllerRef = useRef(null);
  const activeRequestIdRef = useRef(0);

  const refreshModelCapabilities = useCallback(async () => {
    try {
      let data = null;
      if (window.electronAPI?.adminRequest) {
        const res = await window.electronAPI.adminRequest('GET', '/api/models/capabilities');
        if (res?.ok && res.data) data = res.data;
      } else {
        const res = await fetch(gatewayUrl + '/api/models/capabilities', {
          headers: adminToken ? { 'Authorization': `Bearer ${adminToken}` } : {}
        });
        if (res.ok) data = await res.json();
      }
      if (data && typeof data === 'object') {
        if (data.capabilities && typeof data.capabilities === 'object') {
          setModelCapabilities(data.capabilities);
        }
        if (data.aliases && typeof data.aliases === 'object') {
          setVerifiedModelAliases(data.aliases);
        }
      }
    } catch (_) {
      // ignore if gateway is offline
    }
  }, [gatewayUrl, adminToken]);

  useEffect(() => {
    refreshModelCapabilities();
  }, [refreshModelCapabilities]);

  const handleProbeVision = useCallback(async (modelId, { force = false } = {}) => {
    const target = (modelId || selectedTestModel || '').trim();
    if (!target || isProbingVision) return null;
    setIsProbingVision(true);
    try {
      const res = await fetch(gatewayUrl + '/api/test/probe-vision', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(adminToken ? { 'Authorization': `Bearer ${adminToken}` } : {})
        },
        body: JSON.stringify({ model: target, force })
      });
      if (!res.ok) return null;
      const result = await res.json();
      await refreshModelCapabilities();
      return result;
    } catch (_) {
      return null;
    } finally {
      setIsProbingVision(false);
    }
  }, [selectedTestModel, isProbingVision, gatewayUrl, adminToken, refreshModelCapabilities]);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, []);

  const addImageAttachment = useCallback((url, name = '') => {
    const cleanUrl = typeof url === 'string' ? url.trim() : '';
    if (!cleanUrl) return;
    setAttachedImages(prev => [
      ...prev,
      {
        id: createMessageId('img'),
        url: cleanUrl,
        name: name || (cleanUrl.startsWith('data:') ? 'image' : cleanUrl.split('/').pop()?.split('?')[0] || 'image')
      }
    ]);
  }, []);

  const removeImageAttachment = useCallback((imageId) => {
    setAttachedImages(prev => prev.filter(img => img.id !== imageId));
  }, []);

  const clearImageAttachments = useCallback(() => {
    setAttachedImages([]);
  }, []);

  const handleStopGeneration = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  const executeChatRequest = useCallback(async (historyBeforeAssistant, targetModel) => {
    if (!targetModel || isChattingRef.current) return;

    const requestId = activeRequestIdRef.current + 1;
    activeRequestIdRef.current = requestId;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const assistantId = createMessageId('assistant');
    const assistantMsg = {
      id: assistantId,
      role: 'assistant',
      content: '',
      thinkingContent: '',
      model: targetModel,
      isError: false,
      aborted: false,
      createdAt: Date.now()
    };

    const nextHistory = [...historyBeforeAssistant, assistantMsg];
    setChatHistory(nextHistory);
    setIsChatting(true);

    const apiMessages = buildApiMessages(historyBeforeAssistant, selectedSkillIds);
    const requestPayload = {
      model: targetModel,
      messages: apiMessages,
      stream: true
    };

    if (reasoningEffort) {
      requestPayload.reasoning_effort = reasoningEffort;
    }
    const parsedMaxTokens = Number.parseInt(maxTokens, 10);
    if (Number.isFinite(parsedMaxTokens) && parsedMaxTokens > 0) {
      requestPayload.max_tokens = parsedMaxTokens;
    }
    const parsedTemp = Number.parseFloat(temperature);
    if (temperature !== '' && Number.isFinite(parsedTemp) && parsedTemp >= 0 && parsedTemp <= 2) {
      requestPayload.temperature = parsedTemp;
    }

    const updateAssistant = (updater) => {
      setChatHistory(prev => prev.map(m => (m.id === assistantId ? updater(m) : m)));
    };

    const processSseLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') return;
      try {
        const chunk = JSON.parse(dataStr);
        const choice = chunk?.choices?.[0];
        const delta = choice?.delta;
        if (!delta) return;

        const rawReasoning = delta.reasoning_content ?? delta.reasoning ?? delta.thought ?? delta.thinking;
        if (rawReasoning) {
          const cleanReasoning = stripFakeChars(rawReasoning);
          if (cleanReasoning) {
            updateAssistant(m => ({
              ...m,
              thinkingContent: (m.thinkingContent || '') + cleanReasoning
            }));
          }
        }
        if (delta.content) {
          const cleanContent = stripFakeChars(delta.content);
          if (cleanContent) {
            updateAssistant(m => ({
              ...m,
              content: (m.content || '') + cleanContent
            }));
          }
        }
      } catch (_) {
        // ignore malformed SSE chunk
      }
    };

    // 暫時性錯誤（503/502/504）的自動重試次數上限
    const MAX_TEMPORARY_RETRIES = 1;
    let temporaryRetryCount = 0;

    try {
      while (true) {
        const res = await fetch(gatewayUrl + '/api/test/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(adminToken ? { 'Authorization': `Bearer ${adminToken}` } : {})
          },
          body: JSON.stringify(requestPayload),
          signal: controller.signal
        });

        if (!res.ok) {
          const text = await res.text();
          const isTemporary = res.status === 503 || res.status === 502 || res.status === 504;
          if (isTemporary && temporaryRetryCount < MAX_TEMPORARY_RETRIES) {
            temporaryRetryCount += 1;
            console.log(`收到 HTTP ${res.status}（暫時性錯誤），自動重試第 ${temporaryRetryCount} 次。`);
            await waitAbortable(2000, controller.signal);
            continue;
          }
          const errMessage = extractReadableError(res.status, text);
          updateAssistant(m => ({
            ...m,
            content: errMessage,
            isError: true
          }));
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            for (const line of lines) {
              processSseLine(line);
            }
          }
          buffer += decoder.decode();
          if (buffer.trim()) {
            for (const line of buffer.split('\n')) {
              processSseLine(line);
            }
          }
        } finally {
          try {
            reader.releaseLock();
          } catch (_) {}
        }
        break;
      }
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        updateAssistant(m => ({
          ...m,
          aborted: true
        }));
      } else {
        updateAssistant(m => ({
          ...m,
          content: `Connection error: ${err.message}`,
          isError: true
        }));
      }
    } finally {
      if (activeRequestIdRef.current === requestId) {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setIsChatting(false);
        refreshModelCapabilities();
      }
    }
  }, [gatewayUrl, adminToken, selectedSkillIds, reasoningEffort, maxTokens, temperature, refreshModelCapabilities]);

  const handleSendTestMessage = useCallback(async (e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const trimmedText = chatInput.trim();
    if ((!trimmedText && attachedImages.length === 0) || !selectedTestModel || isChattingRef.current) return;

    const userMsg = {
      id: createMessageId('user'),
      role: 'user',
      content: trimmedText,
      ...(attachedImages.length > 0 ? { images: attachedImages.map(img => ({ ...img })) } : {}),
      createdAt: Date.now()
    };

    const nextBase = [...chatHistoryRef.current, userMsg];
    setChatInput('');
    setAttachedImages([]);
    await executeChatRequest(nextBase, selectedTestModel);
  }, [chatInput, attachedImages, selectedTestModel, executeChatRequest]);

  const handleClearChat = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsChatting(false);
    setChatHistory([]);
  }, []);

  const handleEditMessage = useCallback(async (messageId, newContent, { resend = false } = {}) => {
    if (isChattingRef.current) return;
    const current = chatHistoryRef.current;
    const targetIdx = current.findIndex(m => m.id === messageId);
    if (targetIdx === -1) return;

    const target = current[targetIdx];
    const trimmed = typeof newContent === 'string' ? newContent.trim() : '';
    const hasImages = Array.isArray(target.images) && target.images.length > 0;
    if (!trimmed && !hasImages) return;

    const updatedMsg = {
      ...target,
      content: trimmed,
      isError: false,
      aborted: false
    };

    if (resend && target.role === 'user' && selectedTestModel) {
      const truncated = [...current.slice(0, targetIdx), updatedMsg];
      await executeChatRequest(truncated, selectedTestModel);
      return;
    }

    setChatHistory(prev => prev.map(m => (m.id === messageId ? updatedMsg : m)));
  }, [selectedTestModel, executeChatRequest]);

  const handleResendMessage = useCallback(async (messageId) => {
    if (isChattingRef.current || !selectedTestModel) return;
    const current = chatHistoryRef.current;
    const targetIdx = current.findIndex(m => m.id === messageId);
    if (targetIdx === -1) return;

    const target = current[targetIdx];
    if (target.role === 'user') {
      const truncated = current.slice(0, targetIdx + 1);
      await executeChatRequest(truncated, selectedTestModel);
      return;
    }

    if (target.role === 'assistant') {
      // 找到該助手回覆之前最近一則使用者訊息，從該點重新生成
      let userIdx = targetIdx - 1;
      while (userIdx >= 0 && current[userIdx].role !== 'user') {
        userIdx -= 1;
      }
      if (userIdx < 0) return;
      const truncated = current.slice(0, userIdx + 1);
      await executeChatRequest(truncated, selectedTestModel);
    }
  }, [selectedTestModel, executeChatRequest]);

  const handleDeleteMessage = useCallback((messageId) => {
    if (isChattingRef.current) return;
    setChatHistory(prev => prev.filter(m => m.id !== messageId));
  }, []);

  return {
    selectedTestModel,
    setSelectedTestModel,
    chatHistory,
    setChatHistory,
    chatInput,
    setChatInput,
    isChatting,
    selectedSkillIds,
    setSelectedSkillIds,
    attachedImages,
    addImageAttachment,
    removeImageAttachment,
    clearImageAttachments,
    reasoningEffort,
    setReasoningEffort,
    maxTokens,
    setMaxTokens,
    temperature,
    setTemperature,
    modelCapabilities,
    verifiedModelAliases,
    isProbingVision,
    handleProbeVision,
    refreshModelCapabilities,
    handleSendTestMessage,
    handleStopGeneration,
    handleClearChat,
    handleEditMessage,
    handleResendMessage,
    handleDeleteMessage
  };
}
