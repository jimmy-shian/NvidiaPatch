import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import ScheduleTasksPanel from '../ScheduleTasksPanel';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, fallback, opts) => {
      let str = typeof fallback === 'string' ? fallback : key;
      if (opts && typeof opts === 'object') {
        for (const [k, v] of Object.entries(opts)) {
          str = str.replace(`{{${k}}}`, String(v));
        }
      }
      return str;
    }
  })
}));

describe('ScheduleTasksPanel Localized Skill Pills', () => {
  const mockSkills = [
    { id: 'daily-fortune', nameZh: '每日運勢簡報', icon: '🌅', description: '每日吉凶' },
    { id: 'bazi', nameZh: '八字命理占卜', icon: '🏮', description: '八字分析' },
    { id: 'tarot', nameZh: '經典塔羅解析', icon: '🃏', description: '塔羅占卜' }
  ];

  it('renders localized skill display names and icons on task cards instead of raw skillId', () => {
    const mockScheduledTasks = {
      tasks: [
        {
          id: 'task_1',
          name: '晨間運勢任務',
          prompt: '分析今日吉凶',
          time: '07:30',
          repeat: 'daily',
          enabled: true,
          nextRunAt: Date.now() + 3600000,
          skillIds: ['daily-fortune', 'bazi', 'tarot']
        }
      ],
      isLoading: false,
      selectedWidgetTaskId: 'task_1',
      selectTaskForWidget: () => {},
      saveTask: async () => {},
      deleteTask: async () => {},
      toggleTask: async () => {},
      executeTaskNow: async () => {}
    };

    const html = renderToString(
      React.createElement(ScheduleTasksPanel, {
        providerConfigs: {},
        skills: mockSkills,
        currentProviderId: 'nvidia',
        currentModelId: 'nvidia/test',
        scheduledTasks: mockScheduledTasks,
        conversations: []
      })
    );

    expect(html).toContain('🌅');
    expect(html).toContain('每日運勢簡報');
    expect(html).toContain('🏮');
    expect(html).toContain('八字命理占卜');
    expect(html).toContain('+1');
    expect(html).not.toContain('>daily-fortune<');
    // Skill badge row wraps within card width instead of overflowing with shrink-0
    expect(html).toContain('flex items-center flex-wrap gap-1 min-w-0 max-w-full');
    expect(html).not.toContain('flex items-center flex-wrap gap-1 shrink-0');
  });

  it('makes existing scheduled task cards clickable to edit and exposes an explicit edit button', () => {
    const mockScheduledTasks = {
      tasks: [
        {
          id: 'legacy_task_1',
          name: '舊版排程任務',
          prompt: '整理今日重點',
          time: '08:00',
          repeat: 'daily',
          enabled: true,
          nextRunAt: Date.now() + 3600000,
          skillIds: ['daily-fortune']
        }
      ],
      isLoading: false,
      selectedWidgetTaskId: 'legacy_task_1',
      selectTaskForWidget: () => {},
      saveTask: async () => {},
      deleteTask: async () => {},
      toggleTask: async () => {},
      executeTaskNow: async () => {}
    };

    const html = renderToString(
      React.createElement(ScheduleTasksPanel, {
        providerConfigs: {},
        skills: mockSkills,
        currentProviderId: 'nvidia',
        currentModelId: 'nvidia/test',
        scheduledTasks: mockScheduledTasks,
        conversations: []
      })
    );

    expect(html).toContain('role="button"');
    expect(html).toContain('aria-label="編輯任務"');
    expect(html).toContain('舊版排程任務');
    // Verbose bottom explanation card removed to reduce clutter
    expect(html).not.toContain('背景執行與小工具');
  });

  it('renders compact clickable latest result preview without redundant action button', () => {
    const mockScheduledTasks = {
      tasks: [
        {
          id: 'task_result_1',
          name: '晨間運勢',
          prompt: '今日吉凶',
          time: '05:30',
          repeat: 'daily',
          enabled: true,
          lastRunAt: Date.now(),
          lastRunStatus: 'success',
          lastRunSummary: '今日偏吉，適合出行。',
          conversationId: 'conv_task_1',
          runHistory: [
            {
              runId: 'run_1',
              conversationId: 'conv_task_1',
              title: '晨間運勢 (2026-11-20 05:30)',
              executedAt: Date.now(),
              status: 'success',
              summary: '今日偏吉，適合出行。'
            }
          ],
          nextRunAt: Date.now() + 3600000,
          skillIds: ['daily-fortune']
        }
      ],
      isLoading: false,
      selectedWidgetTaskId: 'task_result_1',
      selectTaskForWidget: () => {},
      saveTask: async () => {},
      deleteTask: async () => {},
      toggleTask: async () => {},
      executeTaskNow: async () => {},
      deleteRunHistory: async () => {},
      clearRunHistory: async () => {}
    };

    const html = renderToString(
      React.createElement(ScheduleTasksPanel, {
        providerConfigs: {},
        skills: mockSkills,
        currentProviderId: 'nvidia',
        currentModelId: 'nvidia/test',
        scheduledTasks: mockScheduledTasks,
        conversations: [],
        onSelectConversation: () => {}
      })
    );

    expect(html).toContain('今日偏吉，適合出行。');
    expect(html).toContain('歷史');
    expect(html).not.toContain('查看最新結果');
    expect(html).not.toContain('到時自動背景執行、推播通知並同步桌面小工具。');
  });
});
