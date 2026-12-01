/**
 * OpenAICompatibleProvider - Custom OpenAI Compatible API Adapter
 * (NVIDIA NIM, OpenAI, OpenRouter, Groq, DeepSeek, Local Ollama, LM Studio, etc.)
 * 
 * Features:
 * 1. Unified Multi-Field SSE Parser (reasoning, content, tool_calls, usage, finish_reason).
 * 2. Usage-first parsing (supports chunks containing only usage metadata).
 * 3. Tool Calling Capability State Machine (supported / unsupported / unknown with graceful fallback).
 * 4. Android Native Stream & Web Fetch fallback.
 */
import { ProviderAdapter } from './ProviderAdapter';
import { HttpClient } from '../network/httpClient';
import { NativeStreamClient } from '../network/nativeStreamClient';
import { sanitizeLog } from '../security/secureStorage';
import {
  generateModelIdCandidates,
  rememberResolvedModelId,
  forgetResolvedModelId,
  isNvidiaEndpointUrl
} from './modelResolver';
import {
  hasImagesInMessages,
  isImageRejectionError,
  repackageMessagesWithoutImages,
  getModelVisionCapability,
  observeModelVisionResult,
  probeProviderModelVision
} from './visionCapabilities';
import { sanitizeMessagesForApi, hasToolProtocolMessages, convertToolHistoryToObservationMessages } from '../network/messageSanitizer';

export const TOKEN_FALLBACK_TIERS = [32768, 16384, 8192, 4096];

export function getNextTokenTier(currentMaxTokens) {
  return TOKEN_FALLBACK_TIERS.find(tier => tier < currentMaxTokens) ?? null;
}

export function isMaxTokensRejection(status, errMsg = '') {
  const lower = String(errMsg).toLowerCase();
  if (status !== 400 && status !== 422 && !lower.includes('max_tokens') && !lower.includes('max_completion_tokens')) {
    return false;
  }
  return (
    lower.includes('max_tokens') ||
    lower.includes('max_completion_tokens') ||
    lower.includes('context_length') ||
    lower.includes('context length') ||
    lower.includes('context window') ||
    lower.includes('token limit') ||
    lower.includes('too large') ||
    lower.includes('less than or equal') ||
    lower.includes('exceed')
  );
}

export class OpenAICompatibleProvider extends ProviderAdapter {
  constructor(config = {}) {
    super({
      id: config.id || 'openai_compat',
      name: config.name || 'OpenAI Compatible',
      baseUrl: config.baseUrl || 'https://api.openai.com/v1',
      apiKey: config.apiKey || '',
      ...config
    });
    this.toolCapabilities = new Map(); // modelId -> 'supported' | 'unsupported' | 'unknown'
    this.supportsStreamOptions = true;
  }

  async testConnection() {
    try {
      const res = await HttpClient.request({
        url: `${this.baseUrl}/models`,
        method: 'GET',
        headers: {
          ...(this.apiKey ? { 'Authorization': `Bearer ${this.apiKey}` } : {}),
          ...this.customHeaders
        },
        timeout: 10000
      });

      if (res.ok) {
        const count = Array.isArray(res.data?.data) ? res.data.data.length : 0;
        return { success: true, message: `連線成功 (獲取到 ${count} 個可用模型)` };
      }
      return { success: false, message: `HTTP ${res.status}: ${JSON.stringify(res.data)}` };
    } catch (err) {
      return { success: false, message: sanitizeLog(err.message) };
    }
  }

  async listModels() {
    try {
      const res = await HttpClient.request({
        url: `${this.baseUrl}/models`,
        method: 'GET',
        headers: {
          ...(this.apiKey ? { 'Authorization': `Bearer ${this.apiKey}` } : {}),
          ...this.customHeaders
        }
      });

      if (res.ok && Array.isArray(res.data?.data)) {
        return res.data.data.map(m => ({
          id: m.id,
          name: m.id,
          vendor: this.name,
          created: m.created
        }));
      }
      return [];
    } catch (err) {
      console.error('[OpenAICompatible listModels error]:', sanitizeLog(err.message));
      return [];
    }
  }

  /**
   * Unified SSE line parser:
   * 1. Extracts top-level usage first (even if choices array is empty)
   * 2. Extracts reasoning across all vendor formats
   * 3. Extracts regular content
   * 4. Extracts tool_calls
   * 5. Extracts finish_reason
   * Does NOT early-return and drop co-existing fields.
   */
  _parseSseLine(line) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith('data:')) return null;
    const dataStr = trimmed.slice(5).trim();
    if (dataStr === '[DONE]') {
      return { type: 'done', delta: '' };
    }

    try {
      const chunk = JSON.parse(dataStr);
      const res = {
        type: 'chunk',
        reasoning: null,
        content: null,
        tool_calls: null,
        usage: null,
        finish_reason: null
      };

      // 1. Top-level usage extraction (important for usage-only final chunks)
      if (chunk.usage && typeof chunk.usage === 'object') {
        res.usage = chunk.usage;
      }

      const choice = chunk.choices?.[0];
      if (choice) {
        if (choice.finish_reason) {
          res.finish_reason = choice.finish_reason;
        }

        const delta = choice.delta || choice.message;
        if (delta) {
          // Multi-format reasoning extraction
          const rawReasoning = delta.reasoning_content ||
            delta.reasoning ||
            delta.thinking ||
            delta.thought ||
            delta.thoughts ||
            delta.analysis ||
            choice.reasoning_content ||
            choice.reasoning ||
            choice.thinking;

          if (rawReasoning && typeof rawReasoning === 'string') {
            res.reasoning = rawReasoning.replace(/\uE000+/g, '');
          }

          // Content extraction
          if (delta.content && typeof delta.content === 'string') {
            res.content = delta.content.replace(/\uE000+/g, '');
          }

          // Tool calls extraction
          if (delta.tool_calls && Array.isArray(delta.tool_calls)) {
            res.tool_calls = delta.tool_calls;
          }
        }
      }

      if (res.usage || res.reasoning || res.content || res.tool_calls || res.finish_reason) {
        return res;
      }
    } catch (_) {
      // Ignore unparseable line
    }
    return null;
  }

  /**
   * Tool calling capability check with state machine
   */
  getToolCallingCapability(modelId) {
    if (!modelId) return 'unsupported';
    if (this.toolCapabilities.has(modelId)) {
      return this.toolCapabilities.get(modelId);
    }
    const lower = modelId.toLowerCase();
    // Known supported models
    if (
      lower.includes('gpt-4') || lower.includes('gpt-3.5') ||
      lower.includes('claude-3') || lower.includes('mistral') ||
      lower.includes('llama-3.1') || lower.includes('llama-3.3') ||
      lower.includes('qwen2.5') || lower.includes('qwen-2.5') ||
      lower.includes('deepseek-chat')
    ) {
      return 'supported';
    }
    // Known unsupported models
    if (
      lower.includes('embed') || lower.includes('rerank') ||
      lower.includes('guard') || lower.includes('reward')
    ) {
      return 'unsupported';
    }
    return 'unknown';
  }

  supportsToolCalling(modelId) {
    return this.getToolCallingCapability(modelId) !== 'unsupported';
  }

  setToolCallingCapability(modelId, capability) {
    this.toolCapabilities.set(modelId, capability);
  }

  async probeVision(modelId, options = {}) {
    return probeProviderModelVision(this, modelId, options);
  }

  async *chatStream({ model, messages, temperature = 0.7, max_tokens = 32768, signal, tools = null, silent = false }) {
    const isNvidia = isNvidiaEndpointUrl(this.baseUrl);
    const candidateModels = isNvidia ? generateModelIdCandidates(model) : [model];
    let candIdx = 0;
    let targetModel = candidateModels[0] || model;
    let activeTools = (tools && tools.length > 0 && this.supportsToolCalling(targetModel)) ? tools : null;
    const requestHasImages = hasImagesInMessages(messages);

    const buildPayload = (includeTools, includeUsage, maxTokensLimit = max_tokens, modelOverride = targetModel, targetMessages = messages) => ({
      model: modelOverride,
      messages: sanitizeMessagesForApi(targetMessages),
      temperature,
      max_tokens: maxTokensLimit,
      stream: true,
      ...(includeTools && activeTools ? { tools: activeTools, tool_choice: 'auto' } : {}),
      ...(includeUsage && this.supportsStreamOptions ? { stream_options: { include_usage: true } } : {})
    });

    const headers = {
      ...(this.apiKey ? { 'Authorization': `Bearer ${this.apiKey}` } : {}),
      ...this.customHeaders
    };

    const url = `${this.baseUrl}/chat/completions`;

    // Internal execution generator
    const executeStream = async function* (payload) {
      // 1. Android Native Streaming
      if (NativeStreamClient.isAvailable()) {
        const nativeStream = NativeStreamClient.stream({
          url,
          headers,
          body: payload,
          signal,
          silent
        });

        for await (const line of nativeStream) {
          const parsed = this._parseSseLine(line);
          if (parsed) {
            yield parsed;
            if (parsed.type === 'done') return;
          }
        }
        yield { type: 'done', delta: '' };
        return;
      }

      // 2. Web Fetch Stream
      const response = await HttpClient.streamFetch(url, {
        headers,
        body: payload,
        signal
      });

      if (!response.ok) {
        const errorText = await response.text();
        const err = new Error(`API Error (HTTP ${response.status}): ${sanitizeLog(errorText)}`);
        err.status = response.status;
        err.body = errorText;
        throw err;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const parsed = this._parseSseLine(line);
          if (parsed) {
            yield parsed;
            if (parsed.type === 'done') return;
          }
        }
      }

      yield { type: 'done', delta: '' };
    }.bind(this);

    const MAX_RETRIES = 2;
    let retryCount = 0;
    let contentChunksCount = 0;
    let currentMaxTokens = max_tokens;

    while (true) {
      const stripImagesUpfront = requestHasImages && getModelVisionCapability(targetModel) === 'unsupported';
      const activeMessages = stripImagesUpfront
        ? repackageMessagesWithoutImages(messages, targetModel)
        : messages;

      try {
        const payload = buildPayload(Boolean(activeTools), true, currentMaxTokens, targetModel, activeMessages);
        for await (const chunk of executeStream(payload)) {
          if (chunk.content || chunk.delta) {
            contentChunksCount++;
          }
          yield chunk;
        }
        if (isNvidia) rememberResolvedModelId(model, targetModel);
        if (requestHasImages && !stripImagesUpfront) {
          observeModelVisionResult(targetModel, { hasImages: true, succeeded: true });
        }
        return;
      } catch (err) {
        if (err.name === 'AbortError' || signal?.aborted) {
          yield { type: 'done', delta: '' };
          return;
        }

        const errMsg = (err.message || '').toLowerCase();
        const status = err.status || Number((err.message || '').match(/\bHTTP\s+(\d{3})\b/i)?.[1]) || 0;

        if (isNvidia && status === 404 && contentChunksCount === 0) {
          if (candIdx === 0) forgetResolvedModelId(model);
          if (candIdx < candidateModels.length - 1) {
            candIdx += 1;
            targetModel = candidateModels[candIdx];
            activeTools = (tools && tools.length > 0 && this.supportsToolCalling(targetModel)) ? tools : null;
            continue;
          }
        }

        const isTransient = errMsg.includes('abort') || errMsg.includes('reset') || errMsg.includes('closed') || errMsg.includes('broken pipe') || errMsg.includes('eof') || errMsg.includes('timeout') || errMsg.includes('network') || errMsg.includes('連線');
        const isTemporary = status === 429 || status === 500 || status === 502 || status === 503 || status === 504 || (isTransient && contentChunksCount === 0);

        if (isTemporary && retryCount < MAX_RETRIES) {
          retryCount++;
          const backoffMs = 1000 * Math.pow(2, retryCount - 1);
          yield {
            type: 'chunk',
            reasoning: `\n[暫時性連線異常 (${status ? 'HTTP ' + status : '網路中斷'}) - 正在進行第 ${retryCount}/${MAX_RETRIES} 次自動重試 (${backoffMs / 1000}s)...]\n`
          };
          await new Promise(r => setTimeout(r, backoffMs));
          continue;
        }

        if (isNvidia && (status === 400 || status === 422)) {
          rememberResolvedModelId(model, targetModel);
        }

        const nextTokenTier = (contentChunksCount === 0 && isMaxTokensRejection(status, errMsg))
          ? getNextTokenTier(currentMaxTokens)
          : null;
        if (nextTokenTier !== null) {
          currentMaxTokens = nextTokenTier;
          continue;
        }

        // 1. Reactive Image Rejection Fallback (收到錯誤，自己重發包裝) & 被動記錄不支援圖片
      if (requestHasImages && isImageRejectionError(err)) {
        observeModelVisionResult(targetModel, { hasImages: true, succeeded: false, err });
        console.warn(`[OpenAICompatibleProvider] 模型「${targetModel}」拒絕圖片輸入或報錯，自動重發純文字包裝訊息...`);
        const repackagedMessages = repackageMessagesWithoutImages(messages, targetModel);
        const imageFallbackPayload = buildPayload(Boolean(activeTools), false, currentMaxTokens, targetModel, repackagedMessages);

        try {
          for await (const chunk of executeStream(imageFallbackPayload)) {
            yield chunk;
          }
          return;
        } catch (imageRetryErr) {
          console.warn('[OpenAICompatibleProvider] 圖片重發失敗，繼續常規重試:', imageRetryErr);
        }
      }

      // 2. Check if error was caused by stream_options or tools / role: 'tool'
      const hasToolHistory = hasToolProtocolMessages(messages);
      const isToolError = (activeTools || hasToolHistory) && (errMsg.includes('tool') || errMsg.includes('function') || errMsg.includes('extra') || status === 400 || status === 422);
      const isStreamOptionError = this.supportsStreamOptions && (errMsg.includes('stream_options') || status === 400);

      if (isToolError || isStreamOptionError) {
        if (isToolError) {
          this.setToolCallingCapability(model, 'unsupported');
          activeTools = null;
        }
        if (isStreamOptionError) {
          this.supportsStreamOptions = false;
        }

        // Retry without unsupported options (convert role:'tool' to observation messages if needed)
        try {
          let finalMessages = hasImagesInMessages(messages)
            ? repackageMessagesWithoutImages(messages, targetModel)
            : messages;
          if (isToolError && hasToolProtocolMessages(finalMessages)) {
            finalMessages = convertToolHistoryToObservationMessages(finalMessages);
          }
          const fallbackPayload = {
            ...buildPayload(false, false, currentMaxTokens),
            messages: sanitizeMessagesForApi(finalMessages)
          };
          for await (const chunk of executeStream(fallbackPayload)) {
            yield chunk;
          }
          return;
        } catch (retryErr) {
          const retryErrMsg = (retryErr.message || '').toLowerCase();
          const retryStatus = retryErr.status || Number((retryErr.message || '').match(/\bHTTP\s+(\d{3})\b/i)?.[1]) || 0;
          const retryTier = isMaxTokensRejection(retryStatus, retryErrMsg) ? getNextTokenTier(currentMaxTokens) : null;
          if (retryTier !== null) {
            currentMaxTokens = retryTier;
            continue;
          }
          yield { type: 'error', delta: `連線失敗: ${sanitizeLog(retryErr.message)}` };
          return;
        }
      }

      yield { type: 'error', delta: `連線失敗: ${sanitizeLog(err.message)}` };
      return;
    }
  }
}
}
