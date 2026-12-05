import React, { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Server, User, Sparkles, Plug, Info, ShieldCheck, Cloud, Key, ExternalLink } from 'lucide-react';
import { APP_VERSION } from '../../version';
import ProviderConfigTab from './ProviderConfigTab';
import PersonalContextTab from './PersonalContextTab';
import SkillsManagerTab from './SkillsManagerTab';
import MCPManagerTab from './MCPManagerTab';
import SearchProxyTab from './SearchProxyTab';

export const TAB_ORDER = ['providers', 'context', 'skills', 'mcp', 'searchProxy', 'about'];
export const PAGER_TRANSITION = 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)';
const DIRECTION_LOCK_THRESHOLD_PX = 10;

export function shouldSkipSwipeTarget(target) {
  if (!target) return false;
  if (typeof target.closest === 'function') {
    if (target.closest('input, textarea, select, [type="range"], [data-no-tab-swipe], .touch-none')) {
      return true;
    }
  }
  const tagName = target.tagName ? String(target.tagName).toUpperCase() : '';
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true;
  }
  if (target.getAttribute?.('type') === 'range') {
    return true;
  }
  return false;
}

export function applyEdgeRubberBand(rawDx, currentIndex, tabCount = TAB_ORDER.length, viewportWidth = 360) {
  const safeWidth = Math.max(1, viewportWidth || 360);
  const isAtFirstEdge = currentIndex <= 0 && rawDx > 0;
  const isAtLastEdge = currentIndex >= tabCount - 1 && rawDx < 0;

  if (isAtFirstEdge || isAtLastEdge) {
    const absDx = Math.abs(rawDx);
    const damped = (absDx * 0.35) / (1 + absDx / (safeWidth * 0.75));
    return Math.sign(rawDx) * damped;
  }

  return Math.max(-safeWidth, Math.min(safeWidth, rawDx));
}

export function resolveSwipeReleaseIndex(
  rawDx,
  velocityPxPerMs,
  currentIndex,
  tabCount = TAB_ORDER.length,
  viewportWidth = 360
) {
  const safeWidth = Math.max(1, viewportWidth || 360);
  const distanceThreshold = Math.max(48, safeWidth * 0.22);
  const isFastFling = Math.abs(velocityPxPerMs || 0) >= 0.35 && Math.abs(rawDx) >= 24;

  if ((rawDx < -distanceThreshold || (isFastFling && velocityPxPerMs < 0)) && currentIndex < tabCount - 1) {
    return currentIndex + 1;
  }
  if ((rawDx > distanceThreshold || (isFastFling && velocityPxPerMs > 0)) && currentIndex > 0) {
    return currentIndex - 1;
  }
  return currentIndex;
}

export default function SettingsModal({
  isOpen,
  onClose,
  providerConfigs,
  currentProviderId,
  onChangeProvider,
  onUpdateProviderConfig,
  onTestConnection,
  onSyncModels,
  availableModels,
  contextSettings,
  onUpdateContext,
  skills,
  onImportSkill,
  onSaveSkill,
  onDeleteSkill,
  onReorderSkills,
  mcpServers = [],
  onAddMcpServer,
  onToggleMcpServer,
  onDeleteMcpServer,
  onSyncMcpServer,
  onTestMcpConnection,
  workerSearchConfig,
  onUpdateWorkerSearchConfig,
  onTestWorkerSearchConnection
}) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState('providers');
  const tabRefs = useRef({});
  const viewportRef = useRef(null);
  const trackRef = useRef(null);
  const swipeStateRef = useRef(null);

  const activeIndex = Math.max(0, TAB_ORDER.indexOf(activeTab));
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  useEffect(() => {
    if (!isOpen) return;
    tabRefs.current[activeTab]?.scrollIntoView?.({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest'
    });
  }, [activeTab, isOpen]);

  // Synchronize track transform whenever activeIndex changes or modal opens
  useEffect(() => {
    if (!isOpen || !trackRef.current) return;
    const track = trackRef.current;
    track.style.transition = PAGER_TRANSITION;
    track.style.transform = `translate3d(-${activeIndex * 100}%, 0, 0)`;
  }, [activeIndex, isOpen]);

  // Attach native touch listeners (with { passive: false } on touchmove for horizontal lock)
  useEffect(() => {
    if (!isOpen) return;
    const viewport = viewportRef.current;
    if (!viewport) return;

    const handleTouchStart = (e) => {
      if (!e.touches || e.touches.length !== 1) {
        swipeStateRef.current = null;
        return;
      }
      if (!viewport.contains(e.target) || shouldSkipSwipeTarget(e.target)) {
        swipeStateRef.current = null;
        return;
      }

      const touch = e.touches[0];
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      swipeStateRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        originX: touch.clientX,
        lastX: touch.clientX,
        lastTime: now,
        velocity: 0,
        rawDx: 0,
        direction: null, // null | 'horizontal' | 'vertical'
        baseIndex: activeIndexRef.current,
        width: viewport.clientWidth || 360
      };
    };

    const handleTouchMove = (e) => {
      const state = swipeStateRef.current;
      if (!state || !e.touches || e.touches.length !== 1) return;

      const touch = e.touches[0];
      const totalDx = touch.clientX - state.startX;
      const totalDy = touch.clientY - state.startY;

      if (state.direction === null) {
        if (Math.abs(totalDx) < DIRECTION_LOCK_THRESHOLD_PX && Math.abs(totalDy) < DIRECTION_LOCK_THRESHOLD_PX) {
          return;
        }
        if (Math.abs(totalDx) > Math.abs(totalDy) * 1.15) {
          state.direction = 'horizontal';
          state.originX = touch.clientX;
          state.lastX = touch.clientX;
          state.lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (trackRef.current) {
            trackRef.current.style.transition = 'none';
          }
        } else {
          state.direction = 'vertical';
          return;
        }
      }

      if (state.direction !== 'horizontal') return;

      if (e.cancelable) {
        e.preventDefault();
      }

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const dt = now - state.lastTime;
      if (dt > 0) {
        const instantVel = (touch.clientX - state.lastX) / dt;
        state.velocity = state.velocity * 0.35 + instantVel * 0.65;
        state.lastX = touch.clientX;
        state.lastTime = now;
      }

      const rawDx = touch.clientX - state.originX;
      state.rawDx = rawDx;
      const offsetPx = applyEdgeRubberBand(rawDx, state.baseIndex, TAB_ORDER.length, state.width);

      if (trackRef.current) {
        const sign = offsetPx >= 0 ? '+' : '-';
        const absOffset = Math.abs(offsetPx);
        trackRef.current.style.transition = 'none';
        trackRef.current.style.transform = `translate3d(calc(-${state.baseIndex * 100}% ${sign} ${absOffset}px), 0, 0)`;
      }
    };

    const finishTouch = (isCancelled) => {
      const state = swipeStateRef.current;
      swipeStateRef.current = null;
      if (!state || state.direction !== 'horizontal') return;

      const targetIndex = isCancelled
        ? state.baseIndex
        : resolveSwipeReleaseIndex(state.rawDx, state.velocity, state.baseIndex, TAB_ORDER.length, state.width);

      if (trackRef.current) {
        trackRef.current.style.transition = PAGER_TRANSITION;
        trackRef.current.style.transform = `translate3d(-${targetIndex * 100}%, 0, 0)`;
      }

      if (targetIndex !== state.baseIndex) {
        setActiveTab(TAB_ORDER[targetIndex]);
      }
    };

    const handleTouchEnd = () => finishTouch(false);
    const handleTouchCancel = () => finishTouch(true);

    viewport.addEventListener('touchstart', handleTouchStart, { passive: true });
    viewport.addEventListener('touchmove', handleTouchMove, { passive: false });
    viewport.addEventListener('touchend', handleTouchEnd, { passive: true });
    viewport.addEventListener('touchcancel', handleTouchCancel, { passive: true });

    return () => {
      viewport.removeEventListener('touchstart', handleTouchStart);
      viewport.removeEventListener('touchmove', handleTouchMove);
      viewport.removeEventListener('touchend', handleTouchEnd);
      viewport.removeEventListener('touchcancel', handleTouchCancel);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 animate-fade-in safe-area-top safe-area-bottom">
      <div className="w-full max-w-lg bg-[#0e1420] border border-slate-800 rounded-3xl h-[90vh] max-h-[720px] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-[#111827]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="text-emerald-400" size={20} />
            <h3 className="font-bold text-white text-base">{t('settings.title')}</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-slate-800/80 bg-slate-900/60 overflow-x-auto scrollbar-none px-2 pt-1 shrink-0">
          <button
            ref={(el) => { tabRefs.current.providers = el; }}
            onClick={() => setActiveTab('providers')}
            className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition-all shrink-0 whitespace-nowrap ${
              activeTab === 'providers'
                ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10 rounded-t-lg'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Server size={14} />
            <span>{t('settings.tabs.providers')}</span>
          </button>

          <button
            ref={(el) => { tabRefs.current.context = el; }}
            onClick={() => setActiveTab('context')}
            className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition-all shrink-0 whitespace-nowrap ${
              activeTab === 'context'
                ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10 rounded-t-lg'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <User size={14} />
            <span>{t('settings.tabs.context')}</span>
          </button>

          <button
            ref={(el) => { tabRefs.current.skills = el; }}
            onClick={() => setActiveTab('skills')}
            className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition-all shrink-0 whitespace-nowrap ${
              activeTab === 'skills'
                ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10 rounded-t-lg'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles size={14} />
            <span>{t('settings.tabs.skills')}</span>
          </button>

          <button
            ref={(el) => { tabRefs.current.mcp = el; }}
            onClick={() => setActiveTab('mcp')}
            className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition-all shrink-0 whitespace-nowrap ${
              activeTab === 'mcp'
                ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10 rounded-t-lg'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Plug size={14} />
            <span>{t('settings.tabs.mcp', 'MCP 工具')}</span>
          </button>

          <button
            ref={(el) => { tabRefs.current.searchProxy = el; }}
            onClick={() => setActiveTab('searchProxy')}
            className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition-all shrink-0 whitespace-nowrap ${
              activeTab === 'searchProxy'
                ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10 rounded-t-lg'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Cloud size={14} />
            <span>{t('settings.tabs.searchProxy', '搜尋代理')}</span>
          </button>

          <button
            ref={(el) => { tabRefs.current.about = el; }}
            onClick={() => setActiveTab('about')}
            className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition-all shrink-0 whitespace-nowrap ${
              activeTab === 'about'
                ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10 rounded-t-lg'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Info size={14} />
            <span>{t('settings.tabs.about')}</span>
          </button>
        </div>

        {/* Linked Horizontal Swipe Pager Viewport */}
        <div
          ref={viewportRef}
          className="flex-1 min-h-0 overflow-hidden relative"
          style={{ touchAction: 'pan-y' }}
        >
          <div
            ref={trackRef}
            className="flex w-full h-full will-change-transform"
            style={{
              transform: `translate3d(-${activeIndex * 100}%, 0, 0)`,
              transition: PAGER_TRANSITION
            }}
          >
            {/* Panel 1: Providers */}
            <div
              className="w-full h-full shrink-0 overflow-y-auto p-4 sm:p-5"
              aria-hidden={activeTab !== 'providers'}
            >
              <ProviderConfigTab
                providerConfigs={providerConfigs}
                currentProviderId={currentProviderId}
                onChangeProvider={onChangeProvider}
                onUpdateProviderConfig={onUpdateProviderConfig}
                onTestConnection={onTestConnection}
                onSyncModels={onSyncModels}
                availableModels={availableModels}
              />
            </div>

            {/* Panel 2: Personal Context */}
            <div
              className="w-full h-full shrink-0 overflow-y-auto p-4 sm:p-5"
              aria-hidden={activeTab !== 'context'}
            >
              <PersonalContextTab
                contextSettings={contextSettings}
                onUpdateContext={onUpdateContext}
              />
            </div>

            {/* Panel 3: Skills Manager */}
            <div
              className="w-full h-full shrink-0 overflow-y-auto p-4 sm:p-5"
              aria-hidden={activeTab !== 'skills'}
            >
              <SkillsManagerTab
                skills={skills}
                onImportSkill={onImportSkill}
                onSaveSkill={onSaveSkill}
                onDeleteSkill={onDeleteSkill}
                onReorderSkills={onReorderSkills}
              />
            </div>

            {/* Panel 4: MCP Tools */}
            <div
              className="w-full h-full shrink-0 overflow-y-auto p-4 sm:p-5"
              aria-hidden={activeTab !== 'mcp'}
            >
              <MCPManagerTab
                mcpServers={mcpServers}
                onAddServer={onAddMcpServer}
                onToggleServer={onToggleMcpServer}
                onDeleteServer={onDeleteMcpServer}
                onSyncServer={onSyncMcpServer}
                onTestConnection={onTestMcpConnection}
              />
            </div>

            {/* Panel 5: Search Proxy */}
            <div
              className="w-full h-full shrink-0 overflow-y-auto p-4 sm:p-5"
              aria-hidden={activeTab !== 'searchProxy'}
            >
              <SearchProxyTab
                config={workerSearchConfig}
                onUpdateConfig={onUpdateWorkerSearchConfig}
                onTestConnection={onTestWorkerSearchConnection}
              />
            </div>

            {/* Panel 6: About */}
            <div
              className="w-full h-full shrink-0 overflow-y-auto p-4 sm:p-5"
              aria-hidden={activeTab !== 'about'}
            >
              <div className="space-y-4 text-xs text-slate-300">
                <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl flex flex-col items-center text-center gap-2">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center text-white font-extrabold text-xl shadow-lg shadow-emerald-950/50">
                    N
                  </div>
                  <h4 className="font-bold text-white text-base">{t('settings.about.title')}</h4>
                  <p className="text-slate-400 text-xs font-mono">{t('settings.about.version', { version: APP_VERSION })}</p>
                  <p className="text-slate-300 text-xs leading-relaxed max-w-sm mt-1">
                    {t('settings.about.desc')}
                  </p>
                </div>

                <div className="p-4 bg-slate-900/60 border border-slate-800 rounded-2xl space-y-2">
                  <h5 className="font-bold text-white text-xs">{t('settings.about.privacyTitle', '本機優先與隱私')}</h5>
                  <ul className="list-disc list-inside text-slate-400 space-y-1 text-[11px] leading-relaxed">
                    <li>{t('settings.about.privacy1', '免帳號登入。')}</li>
                    <li>{t('settings.about.privacy2', '對話、背景與技能僅存於本機。')}</li>
                    <li>{t('settings.about.privacy3', 'API Key 由本機安全加密保存。')}</li>
                  </ul>
                </div>

                <div className="p-4 bg-slate-900/60 border border-slate-800 rounded-2xl space-y-2.5">
                  <div className="flex items-center gap-1.5">
                    <Key size={13} className="text-emerald-400 shrink-0" />
                    <h5 className="font-bold text-white text-xs">{t('settings.about.apiKeyGuideTitle', 'NVIDIA API Key 申請說明')}</h5>
                  </div>
                  <ol className="list-decimal list-inside text-slate-400 space-y-1.5 text-[11px] leading-relaxed">
                    <li>{t('settings.about.apiKeyStep1', '前往 build.nvidia.com 註冊或登入 NVIDIA 帳號。')}</li>
                    <li>{t('settings.about.apiKeyStep2', '依畫面提示完成 Email 與手機簡訊驗證以啟用 API 存取權限。')}</li>
                    <li>{t('settings.about.apiKeyStep3', '點選右上角頭像進入「API Keys」，按「Generate API Key」建立 nvapi- 開頭金鑰。')}</li>
                    <li>{t('settings.about.apiKeyStep4', '立即複製金鑰，貼至「模型設定」頁籤的 API Key 欄位即可使用。')}</li>
                  </ol>
                  <a
                    href="https://build.nvidia.com/settings/api-keys"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25 text-[11px] font-semibold transition-colors"
                  >
                    <span>{t('settings.about.openNvidiaPortal', '前往 build.nvidia.com 申請')}</span>
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
