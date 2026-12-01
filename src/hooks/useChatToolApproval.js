import { useState, useEffect, useCallback } from 'react';
import { GlobalApprovalController } from '../core/mcp/policies/MCPApprovalController';
import { NativeStreamClient } from '../core/network/nativeStreamClient';
import { NotificationService, formatStageNotificationText } from '../core/notifications/notificationService';
import { runMeihuaPipeline } from '../core/meihua';

/**
 * Pure helper: pre-calculates deterministic skill tool executions (e.g. Meihua Divination Engine)
 * before starting an LLM agent stream.
 */
export function buildInitialSkillToolExecutions(historyMessages, targetSkillIds, startedAt) {
  const initialToolExecutions = [];
  if (targetSkillIds && targetSkillIds.includes('meihua')) {
    const lastUserMsg = [...historyMessages].reverse().find(m => m.role === 'user');
    if (lastUserMsg && lastUserMsg.content) {
      try {
        const meihuaPipeline = runMeihuaPipeline(lastUserMsg.content);
        initialToolExecutions.push({
          toolCallId: `meihua_calc_${startedAt}`,
          toolName: 'meihua_calculation',
          status: 'completed',
          args: {
            method: meihuaPipeline.calculation.method,
            question: meihuaPipeline.parsedQuestion,
            randomNumbers: meihuaPipeline.calculation.randomNumbers,
            date: meihuaPipeline.calculation.date
          },
          result: {
            calculation: meihuaPipeline.calculation,
            knowledge: meihuaPipeline.knowledge
          }
        });
      } catch (err) {
        console.warn('[Meihua Calculation Hook Error]:', err);
      }
    }
  }
  return initialToolExecutions;
}

/**
 * Pure helper: merges newly started tool calls into the live tool execution list without duplicates.
 */
export function mergeToolStartExecutions(liveToolExecutions, toolCalls) {
  const newToolCalls = toolCalls.map(tc => ({
    toolCallId: tc.id,
    toolName: tc.function.name,
    status: 'calling',
    args: tc.function.arguments
  }));
  const existingIds = new Set(liveToolExecutions.map(te => te.toolCallId));
  return [
    ...liveToolExecutions,
    ...newToolCalls.filter(tc => !existingIds.has(tc.toolCallId))
  ];
}

/**
 * Pure helper: updates status/args for an in-flight tool execution.
 */
export function updateToolExecutionStatus(liveToolExecutions, { toolCallId, status, args }) {
  return liveToolExecutions.map(te =>
    te.toolCallId === toolCallId ? { ...te, status, args } : te
  );
}

/**
 * Pure helper: records completed result for an in-flight tool execution.
 */
export function completeToolExecutionResult(liveToolExecutions, { toolCallId, args, result }) {
  return liveToolExecutions.map(te =>
    te.toolCallId === toolCallId ? { ...te, status: 'completed', args, result } : te
  );
}

/**
 * Hook bridging GlobalApprovalController interactive MCP connection/tool approval requests
 * with foreground/background notification updates.
 */
export function useChatToolApproval() {
  const [request, setRequest] = useState(null);

  useEffect(() => {
    // Register approval handler with global controller
    GlobalApprovalController.setApprovalHandler(({ type, payload }) => {
      return new Promise((resolve) => {
        setRequest({ type, payload, resolve });

        const targetName = type === 'connection'
          ? (payload?.url || 'MCP 連線')
          : (payload?.toolName || payload?.serverName || 'MCP 工具');
        const stageLabel = `等待授權確認（${targetName}）`;
        NativeStreamClient.updateBackgroundNotification(
          formatStageNotificationText({ stageLabel })
        );
        if (typeof document !== 'undefined' && document.hidden) {
          NotificationService.sendCompletionNotification({
            conversationId: '',
            title: `✅ 完成: ${stageLabel}`,
            body: 'AI 等待您的安全授權確認，點擊返回決定是否允許。',
            isError: false
          });
        }
      });
    });

    return () => {
      GlobalApprovalController.setApprovalHandler(null);
    };
  }, []);

  const handleDecision = useCallback((allowed, trustScope = 'chat_session') => {
    setRequest(prev => {
      if (!prev) return null;
      NativeStreamClient.updateBackgroundNotification(
        allowed ? '⏳ 正在背景繼續處理…' : '✅ 完成: 已拒絕授權'
      );
      prev.resolve({ allowed, trustScope });
      return null;
    });
  }, []);

  return {
    request,
    handleDecision
  };
}
