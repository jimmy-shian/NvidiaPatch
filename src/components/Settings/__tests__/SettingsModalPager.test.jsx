import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import SettingsModal, {
  TAB_ORDER,
  applyEdgeRubberBand,
  resolveSwipeReleaseIndex,
  shouldSkipSwipeTarget
} from '../SettingsModal';
import SearchProxyTab from '../SearchProxyTab';
import MCPManagerTab from '../MCPManagerTab';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, fallback) => (typeof fallback === 'string' ? fallback : key)
  })
}));

describe('SettingsModal Linked Horizontal Swipe Pager', () => {
  it('mounts all 6 tab panels side-by-side inside a horizontal translate3d track when open', () => {
    const html = renderToString(
      React.createElement(SettingsModal, {
        isOpen: true,
        onClose: () => {},
        providerConfigs: {},
        currentProviderId: 'nvidia',
        availableModels: [],
        contextSettings: {},
        skills: [],
        mcpServers: [],
        workerSearchConfig: {}
      })
    );

    expect(TAB_ORDER).toEqual(['providers', 'context', 'skills', 'mcp', 'searchProxy', 'about']);
    expect(html).toContain('translate3d(-0%, 0, 0)');
    // Verify content from multiple tabs is mounted simultaneously in the horizontal track
    expect(html).toContain('模型設定');
    expect(html).toContain('個人背景');
    expect(html).toContain('MCP 擴充工具');
    expect(html).toContain('搜尋代理');
    expect(html).toContain('本機優先與隱私');
    expect(html).toContain('NVIDIA API Key 申請說明');
    expect(html).toContain('https://build.nvidia.com/settings/api-keys');
  });

  it('applies edge rubber-band resistance at first and last tabs and 1:1 tracking in between', () => {
    // At first tab (index 0), dragging right (rawDx > 0) is damped
    const firstRight = applyEdgeRubberBand(120, 0, 6, 360);
    expect(firstRight).toBeGreaterThan(0);
    expect(firstRight).toBeLessThan(42);

    // At first tab (index 0), dragging left (rawDx < 0) moves 1:1
    expect(applyEdgeRubberBand(-120, 0, 6, 360)).toBe(-120);

    // At last tab (index 5), dragging left (rawDx < 0) is damped
    const lastLeft = applyEdgeRubberBand(-120, 5, 6, 360);
    expect(lastLeft).toBeLessThan(0);
    expect(lastLeft).toBeGreaterThan(-42);

    // Middle tab (index 2) moves 1:1 in both directions
    expect(applyEdgeRubberBand(95, 2, 6, 360)).toBe(95);
    expect(applyEdgeRubberBand(-95, 2, 6, 360)).toBe(-95);
  });

  it('resolves release target tab index by distance threshold, velocity fling, and bounds', () => {
    // Distance threshold (22% of 360 = 79.2px)
    expect(resolveSwipeReleaseIndex(-90, -0.1, 1, 6, 360)).toBe(2);
    expect(resolveSwipeReleaseIndex(90, 0.1, 1, 6, 360)).toBe(0);
    expect(resolveSwipeReleaseIndex(-30, -0.1, 1, 6, 360)).toBe(1);

    // Fast fling with smaller distance
    expect(resolveSwipeReleaseIndex(-35, -0.5, 2, 6, 360)).toBe(3);
    expect(resolveSwipeReleaseIndex(35, 0.5, 2, 6, 360)).toBe(1);

    // Clamped at edges
    expect(resolveSwipeReleaseIndex(150, 0.8, 0, 6, 360)).toBe(0);
    expect(resolveSwipeReleaseIndex(-150, -0.8, 5, 6, 360)).toBe(5);
  });

  it('skips drag when starting on INPUT, TEXTAREA, SELECT, or range controls', () => {
    expect(shouldSkipSwipeTarget({ tagName: 'INPUT' })).toBe(true);
    expect(shouldSkipSwipeTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(shouldSkipSwipeTarget({ tagName: 'SELECT' })).toBe(true);
    expect(shouldSkipSwipeTarget({ tagName: 'DIV', getAttribute: (k) => (k === 'type' ? 'range' : null) })).toBe(true);
    expect(shouldSkipSwipeTarget({ tagName: 'DIV', closest: () => null })).toBe(false);
  });
});

describe('Settings Tabs Deduplication', () => {
  it('merges SearchProxyTab overview banner and enable switch into one card', () => {
    const html = renderToString(
      React.createElement(SearchProxyTab, {
        config: { enabled: true, url: 'https://example.workers.dev', apiKey: '' },
        onUpdateConfig: () => {},
        onTestConnection: () => {}
      })
    );

    expect(html).toContain('搜尋代理');
    expect(html).toContain('優先經由 Worker 搜尋');
    expect(html).toContain('Worker 轉發，失敗改直連。');
    expect(html).toContain('aria-label="啟用代理搜尋"');
    // Should not render separate redundant header + enable toggle card
    expect(html).not.toContain('<span class="font-semibold text-white block">啟用代理搜尋</span>');
  });

  it('renders a single unified endpoint URL bar with copy and external link in MCPManagerTab', () => {
    const endpoint = 'https://botsz-tower-check-mcp.hf.space/mcp';
    const html = renderToString(
      React.createElement(MCPManagerTab, {
        mcpServers: [
          {
            id: '5c4f29306e62',
            displayName: 'MCP Server',
            canonicalEndpoint: endpoint,
            protocolVersion: '2026-07-28',
            enabled: true,
            tools: [{ name: 'get_monthly', providerToolName: 'mcp__5c4f293_get_monthly', description: 'test' }]
          }
        ],
        onAddServer: () => {},
        onToggleServer: () => {},
        onDeleteServer: () => {},
        onSyncServer: () => {}
      })
    );

    // Endpoint text displayed once inside card (not duplicated)
    expect(html).toContain(endpoint);
    expect(html).toContain('複製連結');
    expect(html).toContain('外部開啟');
    expect(html).not.toContain('端點連結');
  });
});
