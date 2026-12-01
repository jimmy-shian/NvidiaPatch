import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  NotificationService,
  detectAwaitingUserReply,
  formatStageNotificationText,
  formatCompletionTitle
} from '../notificationService';
import { LocalNotifications } from '@capacitor/local-notifications';

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true
  }
}));

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
    requestPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
    schedule: vi.fn().mockResolvedValue({}),
    addListener: vi.fn()
  }
}));

describe('NotificationService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requests notification permission on native platform', async () => {
    const granted = await NotificationService.requestPermission();
    expect(granted).toBe(true);
    expect(LocalNotifications.checkPermissions).toHaveBeenCalled();
  });

  it('schedules notification with clean title and truncated body', async () => {
    const longText = '這是一段非常長的解卦回答內容。'.repeat(20);
    await NotificationService.sendCompletionNotification({
      conversationId: 'conv_123',
      title: '乾為天卦象解析',
      body: longText,
      isError: false
    });

    expect(LocalNotifications.schedule).toHaveBeenCalledTimes(1);
    const callArgs = LocalNotifications.schedule.mock.calls[0][0];
    const n = callArgs.notifications[0];

    expect(n.title).toBe('乾為天卦象解析');
    expect(n.body.length).toBeLessThanOrEqual(120);
    expect(n.extra.conversationId).toBe('conv_123');
  });

  it('handles error notification gracefully', async () => {
    await NotificationService.sendCompletionNotification({
      conversationId: 'conv_error',
      title: '',
      body: '網路連線逾時',
      isError: true
    });

    const callArgs = LocalNotifications.schedule.mock.calls[0][0];
    const n = callArgs.notifications[0];
    expect(n.title).toBe('AI 回答發生錯誤');
    expect(n.body).toBe('網路連線逾時');
  });

  it('prefers NativeStreamBridge.showCompletionNotification and strips <think>/<options> tags', async () => {
    const originalWindow = globalThis.window;
    const showSpy = vi.fn();
    globalThis.window = {
      NativeStreamBridge: {
        showCompletionNotification: showSpy
      }
    };

    try {
      await NotificationService.sendCompletionNotification({
        conversationId: 'conv_bridge_1',
        taskId: 'task_bridge_1',
        title: '排程完成：運勢',
        body: '<think>思考內容</think>今日諸事順遂。<options title="下一步"><option label="詳解" /></options>',
        isError: false
      });

      expect(showSpy).toHaveBeenCalledTimes(1);
      expect(showSpy).toHaveBeenCalledWith(
        '排程完成：運勢',
        '今日諸事順遂。',
        'conv_bridge_1',
        'task_bridge_1',
        false
      );
      expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    } finally {
      globalThis.window = originalWindow;
    }
  });

  it('updates actionHandler on subsequent initActionListener calls without duplicate listeners', () => {
    const originalWindow = globalThis.window;
    globalThis.window = {};
    NotificationService.isInitialized = false;

    try {
      const firstCb = vi.fn();
      const secondCb = vi.fn();

      NotificationService.initActionListener(firstCb);
      NotificationService.initActionListener(secondCb);

      expect(LocalNotifications.addListener).toHaveBeenCalledTimes(1);

      globalThis.window.__onNotificationClick('conv_99', 'task_99');
      expect(firstCb).not.toHaveBeenCalled();
      expect(secondCb).toHaveBeenCalledWith('conv_99', 'task_99');
    } finally {
      globalThis.window = originalWindow;
      NotificationService.isInitialized = false;
    }
  });

  it('detects stage completion when AI asks a follow-up question or requires user details', () => {
    const questionResult = detectAwaitingUserReply(
      '<think>思考中</think>我已初步整理方向。\n請問您想優先評估工作運勢還是財運？'
    );
    expect(questionResult.awaitingReply).toBe(true);
    expect(questionResult.preview).toContain('請問您想優先評估工作運勢還是財運？');

    const optionReqResult = detectAwaitingUserReply(
      '請選擇想分析的項目：<options title="請選擇"><option label="生辰八字" requirement="請提供出生年月日時" /></options>'
    );
    expect(optionReqResult.awaitingReply).toBe(true);

    const finalAnswerResult = detectAwaitingUserReply(
      '今日整體運勢偏吉，適合專注完成重要專案。\n<options title="延伸探索"><option label="查看明日運勢" requirement="無" /></options>'
    );
    expect(finalAnswerResult.awaitingReply).toBe(false);
    expect(finalAnswerResult.preview).toContain('今日整體運勢偏吉');
  });

  it('formats stage and final notification texts cleanly with 完成 prefix', () => {
    const waitingText = formatStageNotificationText({
      title: '職涯分析',
      content: '已整理兩個選項，請問您目前偏好哪一個方案？'
    });
    expect(waitingText).toContain('完成: 等待回覆');
    expect(waitingText).toContain('請問您目前偏好哪一個方案？');

    const finalText = formatStageNotificationText({
      title: '每日運勢',
      content: '今日貴人運佳，宜主動溝通。'
    });
    expect(finalText).toMatch(/^✅ 完成:/);
    expect(finalText).toContain('每日運勢');

    const interactiveStage = formatStageNotificationText({
      stageLabel: '等待補充參數（weather_lookup）'
    });
    expect(interactiveStage).toBe('✅ 完成: 等待補充參數（weather_lookup）');

    const errorText = formatStageNotificationText({
      content: '網路逾時',
      isError: true
    });
    expect(errorText).toBe('⚠️ 失敗: 網路逾時');

    expect(formatCompletionTitle({ title: '職涯分析', content: '請問您的目標城市是？' }))
      .toBe('✅ 完成: 職涯分析（等待回覆）');
    expect(formatCompletionTitle({ title: '每日運勢', content: '今日吉。' }))
      .toBe('✅ 完成: 每日運勢');
  });
});
