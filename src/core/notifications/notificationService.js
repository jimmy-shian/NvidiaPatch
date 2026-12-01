/**
 * Local Notification Service for Background Task / Stream Completion
 * Supports Capacitor LocalNotifications on native Android with Web Notification fallback.
 */
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import {
  parseOptionsBlocks,
  stripOptionsBlocks,
  isMeaningfulRequirement
} from '../utils/optionsParser';

const AWAITING_REPLY_PATTERNS = [
  /[？?]\s*$/,
  /(?:請問|請提供|請告訴我|請輸入|請補充|請選擇|請確認|您想要|您希望|是否需要|需要我|要不要|回覆我|告訴我)/
];

function stripThinkAndFormatting(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const withoutThink = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*/gi, '');
  const base = withoutThink.trim() ? withoutThink : raw.replace(/<\/?think>/gi, '');
  return stripOptionsBlocks(base)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/^\s*[-*•●▪▸]\s+/gm, '')
    .replace(/\r\n/g, '\n')
    .trim();
}

function clampSingleLine(text, maxLen = 44) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLen - 1)).trim()}…`;
}

/**
 * Detects whether an AI response represents an intermediate stage waiting for
 * user input/reply (e.g., asking a follow-up question or presenting options
 * requiring user details), and extracts a clean single-line preview.
 */
export function detectAwaitingUserReply(rawContent = '') {
  const raw = typeof rawContent === 'string' ? rawContent : '';
  if (!raw.trim()) {
    return { awaitingReply: false, preview: '' };
  }

  const segments = parseOptionsBlocks(raw);
  const optionSegments = segments.filter((seg) => seg.type === 'options');
  const hasOptionRequiringInput = optionSegments.some((seg) =>
    (seg.options || []).some((opt) => isMeaningfulRequirement(opt?.requirement))
  );

  const cleanedBody = stripThinkAndFormatting(raw);
  const lines = cleanedBody
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^[-*_=#~]{2,}$/.test(line));

  const trailingLines = lines.slice(-2);
  const questionLine = [...trailingLines].reverse().find((line) =>
    AWAITING_REPLY_PATTERNS.some((re) => re.test(line))
  );

  const awaitingReply = Boolean(questionLine || hasOptionRequiringInput);
  const previewSource = awaitingReply
    ? (questionLine || lines[lines.length - 1] || lines[0] || '')
    : (lines[0] || cleanedBody);

  return {
    awaitingReply,
    preview: clampSingleLine(previewSource, 44)
  };
}

/**
 * Formats a concise foreground/stage status notification text so it never
 * stays stuck on "正在背景接收…" once a stage or full response finishes.
 */
export function formatStageNotificationText({
  title = '',
  content = '',
  isError = false,
  awaitingReply = null,
  stageLabel = ''
} = {}) {
  const cleanTitle = String(title || '').trim();
  const effectiveTitle = cleanTitle && cleanTitle !== '新對話' ? cleanTitle : '';

  if (isError) {
    const errPreview = clampSingleLine(stripThinkAndFormatting(content), 44);
    const detail = errPreview || effectiveTitle || '執行發生錯誤';
    return `⚠️ 失敗: ${detail}`;
  }

  if (stageLabel && String(stageLabel).trim()) {
    return `✅ 完成: ${clampSingleLine(stageLabel, 48)}`;
  }

  const detection = detectAwaitingUserReply(content);
  const isWaiting = awaitingReply !== null ? Boolean(awaitingReply) : detection.awaitingReply;

  if (isWaiting) {
    const detail = detection.preview || effectiveTitle || 'AI 正在等待您的回覆';
    return `✅ 完成: 等待回覆 · ${clampSingleLine(detail, 40)}`;
  }

  if (effectiveTitle && detection.preview && !detection.preview.startsWith(effectiveTitle)) {
    return `✅ 完成: ${clampSingleLine(`${effectiveTitle} · ${detection.preview}`, 48)}`;
  }
  return `✅ 完成: ${clampSingleLine(effectiveTitle || detection.preview || 'AI 回應已完成', 48)}`;
}

/**
 * Formats high-priority completion notification title with clear stage cues.
 */
export function formatCompletionTitle({
  title = '',
  content = '',
  isError = false,
  awaitingReply = null
} = {}) {
  const cleanTitle = String(title || '').trim();
  const effectiveTitle = cleanTitle && cleanTitle !== '新對話' ? cleanTitle : '';

  if (isError) {
    return `⚠️ 失敗: ${effectiveTitle || 'AI 回答發生錯誤'}`;
  }

  const isWaiting = awaitingReply !== null
    ? Boolean(awaitingReply)
    : detectAwaitingUserReply(content).awaitingReply;

  if (isWaiting) {
    return effectiveTitle
      ? `✅ 完成: ${effectiveTitle}（等待回覆）`
      : '✅ 完成: 等待您的回覆';
  }

  return effectiveTitle
    ? `✅ 完成: ${effectiveTitle}`
    : '✅ 完成: AI 回應已完成';
}

export const NotificationService = {
  isInitialized: false,
  actionHandler: null,

  /**
   * Request Notification permission (essential for Android 13+ and Web)
   */
  async requestPermission() {
    try {
      if (Capacitor.isNativePlatform()) {
        const status = await LocalNotifications.checkPermissions();
        if (status.display !== 'granted') {
          const req = await LocalNotifications.requestPermissions();
          return req.display === 'granted';
        }
        return true;
      } else if (typeof window !== 'undefined' && 'Notification' in window) {
        if (Notification.permission === 'default') {
          const perm = await Notification.requestPermission();
          return perm === 'granted';
        }
        return Notification.permission === 'granted';
      }
    } catch (e) {
      console.warn('[NotificationService] Failed to request permission:', e);
    }
    return false;
  },

  /**
   * Send background stream or task completion notification
   */
  async sendCompletionNotification({ conversationId, taskId = null, title, body, isError = false }) {
    try {
      const cleanTitle = title || (isError ? 'AI 回答發生錯誤' : 'AI 解卦/對話已完成');
      const rawBody = body || '';
      const stripBodyMeta = (str) => str
        .replace(/<options[\s\S]*?<\/options>/gi, '')
        .replace(/<options[\s\S]*/gi, '')
        .replace(/<option\b[^>]*?(?:\/>|>[\s\S]*?<\/option>)/gi, '')
        .replace(/<meihua-numbers[^>]*>.*?<\/meihua-numbers>/gi, '')
        .replace(/<meihua-numbers[^>]*\/>/gi, '')
        .replace(/[\r\n]+/g, ' ')
        .trim();
      const withoutThinkBody = stripBodyMeta(
        rawBody
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .replace(/<think>[\s\S]*/gi, '')
      );
      const cleanBody = (withoutThinkBody || stripBodyMeta(rawBody.replace(/<\/?think>/gi, ''))).slice(0, 120);
      const finalBody = cleanBody || (isError ? '點擊查看錯誤詳情' : '點擊查看完整分析內容');

      if (typeof window !== 'undefined' && window.NativeStreamBridge && typeof window.NativeStreamBridge.showCompletionNotification === 'function') {
        window.NativeStreamBridge.showCompletionNotification(
          cleanTitle,
          finalBody,
          conversationId || '',
          taskId || '',
          Boolean(isError)
        );
        return;
      }

      if (Capacitor.isNativePlatform()) {
        // Generate positive 31-bit integer ID for notification
        const notificationId = Math.floor(Math.random() * 2147483647);
        await LocalNotifications.schedule({
          notifications: [
            {
              id: notificationId,
              title: cleanTitle,
              body: finalBody,
              extra: { conversationId, taskId },
              schedule: { at: new Date(Date.now() + 100) },
              sound: 'default'
            }
          ]
        });
      } else if (typeof window !== 'undefined' && 'Notification' in window) {
        if (Notification.permission === 'granted') {
          const n = new Notification(cleanTitle, {
            body: finalBody,
            data: { conversationId, taskId }
          });
          n.onclick = () => {
            window.focus();
            if (typeof window.__onNotificationClick === 'function') {
              window.__onNotificationClick(conversationId, taskId);
            }
          };
        }
      }
    } catch (e) {
      console.warn('[NotificationService] Send notification failed:', e);
    }
  },

  /**
   * Listen to user clicking a notification
   */
  initActionListener(onAction) {
    this.actionHandler = onAction;
    if (this.isInitialized) return;
    this.isInitialized = true;

    if (Capacitor.isNativePlatform()) {
      LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
        const conversationId = action?.notification?.extra?.conversationId || null;
        const taskId = action?.notification?.extra?.taskId || null;
        if ((conversationId || taskId) && typeof this.actionHandler === 'function') {
          this.actionHandler(conversationId, taskId);
        }
      });
    }

    if (typeof window !== 'undefined') {
      window.__onNotificationClick = (conversationId, taskId = null) => {
        if ((conversationId || taskId) && typeof this.actionHandler === 'function') {
          this.actionHandler(conversationId, taskId);
        }
      };
    }
  }
};
