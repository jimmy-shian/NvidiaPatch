import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import useGatewayApi from './hooks/useGatewayApi';
import useRealtimeEvents from './hooks/useRealtimeEvents';
import useNotifications from './hooks/useNotifications';
import usePlaygroundChat from './hooks/usePlaygroundChat';
import useToast from './hooks/useToast';

import useKeysState from './hooks/useKeysState';
import useModelsState from './hooks/useModelsState';
import useRulesState from './hooks/useRulesState';
import useSettingsState from './hooks/useSettingsState';
import useLogsState from './hooks/useLogsState';
import useStatsState from './hooks/useStatsState';

import ToastContainer from './components/shared/ToastContainer';
import ConfirmationModal from './components/shared/ConfirmationModal';
import RulesPanel from './components/Rules/RulesPanel';
import Sidebar from './components/shared/Sidebar';
import SettingsModal from './components/shared/SettingsModal';
import OverviewPanel from './components/Dashboard/OverviewPanel';
import LogsPanel from './components/Dashboard/LogsPanel';
import TokensPanel from './components/Dashboard/TokensPanel';
import KeysPanel from './components/Keys/KeysPanel';
import ModelsPanel from './components/Models/ModelsPanel';
import PlaygroundPanel from './components/Playground/PlaygroundPanel';

export default function App() {
  const { t } = useTranslation();
  const { toasts, showToast, removeToast } = useToast(1500);

  const readInitialGatewayPort = () => {
    if (window.electronAPI && window.electronAPI.getGatewayPort) {
      try {
        const port = window.electronAPI.getGatewayPort();
        if (port) return Number(port);
      } catch (e) {
        console.error('Failed to get gateway port via IPC:', e);
      }
    }
    return 4000;
  };

  const [gatewayPort, setGatewayPort] = useState(readInitialGatewayPort);
  const GATEWAY_URL = `http://127.0.0.1:${gatewayPort}`;
  const getGatewayUrl = useCallback(() => GATEWAY_URL, [GATEWAY_URL]);

  const [adminToken] = useState('bypass');
  const api = useGatewayApi(GATEWAY_URL, adminToken);
  const hasLocalAdminBridge = Boolean(window.electronAPI?.adminRequest);

  const [activeTab, setActiveTab] = useState('dashboard');
  const [dashboardSubTab, setDashboardSubTab] = useState('overview');
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'theme-dark');
  const [isPageVisible, setIsPageVisible] = useState(() => (
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true
  ));
  const [copiedId, setCopiedId] = useState(null);
  const [apiError, setApiError] = useState('');
  const [gatewayHealth, setGatewayHealth] = useState(null);
  const [gatewayState, setGatewayState] = useState('STOPPED');
  const gatewayStateRef = useRef(gatewayState);
  gatewayStateRef.current = gatewayState;
  const [isOperatingGateway, setIsOperatingGateway] = useState(false);
  const [restartNotice, setRestartNotice] = useState(null);
  const restartNoticeTimerRef = useRef(null);


  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: '',
    cancelText: '',
    type: 'danger',
    onConfirm: () => {}
  });

  const showConfirm = useCallback((options) => {
    return new Promise((resolve) => {
      setConfirmModal({
        isOpen: true,
        title: options.title || '',
        message: options.message || '',
        confirmText: options.confirmText || '',
        cancelText: options.cancelText || '',
        type: options.type || 'danger',
        onConfirm: () => {
          setConfirmModal(prev => ({ ...prev, isOpen: false }));
          resolve(true);
        },
        onCancel: () => {
          setConfirmModal(prev => ({ ...prev, isOpen: false }));
          resolve(false);
        }
      });
    });
  }, []);

  const {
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
    handleSendTestMessage,
    handleStopGeneration,
    handleClearChat,
    handleEditMessage,
    handleResendMessage,
    handleDeleteMessage
  } = usePlaygroundChat(GATEWAY_URL, adminToken);

  const fetchDataPromiseRef = useRef(null);
  const lastFetchStartedAtRef = useRef(0);
  const pendingForceFetchRef = useRef(false);
  const retryFetchTimerRef = useRef(null);
  const FETCH_DATA_DEDUPE_MS = 1500;

  const fetchData = useCallback(async (options = {}) => {
    if (fetchDataPromiseRef.current) {
      if (options.force) {
        pendingForceFetchRef.current = true;
      }
      return fetchDataPromiseRef.current;
    }

    const now = Date.now();
    if (!options.force && now - lastFetchStartedAtRef.current < FETCH_DATA_DEDUPE_MS) {
      return Promise.resolve();
    }
    lastFetchStartedAtRef.current = now;

    const runFetch = async () => {
      let hasCriticalFailure = false;
      const trackError = (label) => (err) => {
        hasCriticalFailure = true;
        console.error(`${label}:`, err);
      };

      try {
        const promises = [
          api.fetchKeys().then(data => keysState.setKeys(data || [])).catch(trackError('keys')),
          api.fetchModels().then(data => modelsState.setModels(data || [])).catch(trackError('models')),
          api.fetchModelGroups().then(data => {
            modelsState.setActiveModelGroup(data.activeGroup || 1);
            modelsState.setModelGroups(data.groups || []);
          }).catch(trackError('modelGroups')),
          api.fetchAvailableModels().then(data => {
            modelsState.setAvailableModels(data.models || []);
            modelsState.setLastSyncTime(data.lastSyncTime || null);
            modelsState.setLastSyncSource(data.lastSyncSource || null);
            modelsState.setExpectedModelCount(data.expectedCount || null);
            modelsState.setLastParsedModelCount(data.parsedCount ?? null);
            modelsState.setLastSavedModelCount(data.savedCount ?? null);
            if (data.models?.length > 0) setSelectedTestModel(prev => prev || data.models[0].id);
          }).catch(trackError('availModels')),
          api.fetchRules().then(data => rulesState.setRules(data || [])).catch(trackError('rules')),
          api.fetchSettings().then(data => settingsState.setSettingsData(data)).catch(trackError('settings')),
          api.fetchTokenUsage().then(data => statsState.setTokenUsageData(data)).catch(err => console.error('tokenUsage:', err)),
          api.fetchLogs().then(data => logsState.setLogs(data || [])).catch(err => console.error('logs:', err)),
          api.fetchStats().then(data => statsState.setStats(data)).catch(trackError('stats')),
        ];
        await Promise.all(promises);

        if (hasCriticalFailure && gatewayStateRef.current === 'RUNNING') {
          setApiError('Unable to connect to Gateway.');
          if (!options.isRetry && !retryFetchTimerRef.current) {
            retryFetchTimerRef.current = setTimeout(() => {
              retryFetchTimerRef.current = null;
              if (gatewayStateRef.current === 'RUNNING') {
                fetchData({ force: true, isRetry: true });
              }
            }, 1000);
          }
        } else {
          setApiError('');
        }
      } catch (err) {
        if (gatewayStateRef.current === 'RUNNING') {
          setApiError('Unable to connect to Gateway.');
        } else {
          setApiError('');
        }
      } finally {
        fetchDataPromiseRef.current = null;
        if (pendingForceFetchRef.current) {
          pendingForceFetchRef.current = false;
          if (gatewayStateRef.current === 'RUNNING' || hasLocalAdminBridge || !window.electronAPI) {
            fetchData({ force: true });
          }
        }
      }
    };

    fetchDataPromiseRef.current = runFetch();
    return fetchDataPromiseRef.current;
  }, [api, setSelectedTestModel, hasLocalAdminBridge]);


  // Dedicated modular state hooks
  const keysState = useKeysState(api, fetchData, showConfirm, showToast);
  const modelsState = useModelsState(api, fetchData, setSelectedTestModel, showToast);
  const rulesState = useRulesState(api, fetchData, showToast);
  const settingsState = useSettingsState(api);
  const logsState = useLogsState(api);
  const statsState = useStatsState(api, showConfirm, showToast);

  const { notifyAllKeysDown } = useNotifications();

  useEffect(() => {
    document.documentElement.className = theme;
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    return () => {
      if (restartNoticeTimerRef.current) clearTimeout(restartNoticeTimerRef.current);
      if (retryFetchTimerRef.current) clearTimeout(retryFetchTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (adminToken && (hasLocalAdminBridge || gatewayState === 'RUNNING' || !window.electronAPI)) {
      fetchData();
    }
  }, [adminToken, gatewayState, hasLocalAdminBridge, fetchData]);

  useEffect(() => {
    if (activeTab === 'keys') {
      keysState.loadKeys();
    }
  }, [activeTab, keysState.loadKeys]);

  useEffect(() => {
    const nextPort = Number(settingsState.settingsData?.PORT);
    if (Number.isFinite(nextPort) && nextPort > 0) {
      setGatewayPort((prev) => (prev === nextPort ? prev : nextPort));
    }
  }, [settingsState.settingsData?.PORT]);

  const checkGatewayHealth = useCallback(async () => {
    try {
      const data = await api.checkHealth();
      setGatewayHealth(data);
      return data;
    } catch (err) {
      setGatewayHealth(null);
      return null;
    }
  }, [api]);

  useEffect(() => {
    if (!window.electronAPI) return;

    if (window.electronAPI.getGatewayState) {
      window.electronAPI.getGatewayState().then(res => {
        if (res?.port) {
          setGatewayPort(Number(res.port));
        }
        if (res && res.state) {
          gatewayStateRef.current = res.state;
          setGatewayState(res.state);
          if (res.state === 'RUNNING') {
            checkGatewayHealth();
            fetchData({ force: true });
          }
        }
      }).catch(console.error);
    }

    const unsubs = [];
    if (window.electronAPI.onGatewayStateChanged) {
      unsubs.push(window.electronAPI.onGatewayStateChanged((data) => {
        if (data?.port) {
          setGatewayPort(Number(data.port));
        }
        if (data && data.state) {
          gatewayStateRef.current = data.state;
          setGatewayState(data.state);
          if (data.state === 'RUNNING') {
            checkGatewayHealth();
            fetchData({ force: true });
          } else if (data.state === 'STOPPED') {
            setGatewayHealth(null);
            setApiError('');
          }
        }
      }));
    }

    if (window.electronAPI.onGatewayStarted) {
      unsubs.push(window.electronAPI.onGatewayStarted((data) => {
        if (data?.port) {
          setGatewayPort(Number(data.port));
        }
      }));
    }

    if (window.electronAPI.onGatewayRestarted) {
      unsubs.push(window.electronAPI.onGatewayRestarted(() => {
        gatewayStateRef.current = 'RUNNING';
        setGatewayState('RUNNING');
        checkGatewayHealth();
        fetchData({ force: true });
      }));
    }

    return () => {
      unsubs.forEach(fn => typeof fn === 'function' && fn());
    };
  }, [checkGatewayHealth, fetchData]);

  useEffect(() => {
    if (keysState.keys.length > 0 && keysState.keys.every(k => k.status === 'inactive' || k.status === 'cooldown')) {
      notifyAllKeysDown();
    }
  }, [keysState.keys, notifyAllKeysDown]);

  const sseConnected = useRealtimeEvents(GATEWAY_URL, adminToken, {
    onLogs: (data) => { logsState.handleSseLog(data); },
    onStats: (data) => { statsState.setStats(data); },
    onKeys: (data) => { if (data.action !== 'test') fetchData(); },
    onModels: () => { fetchData(); },
    onRules: () => { fetchData(); },
    onSettings: (data) => {
      settingsState.setSettingsData(data);
      if (window.electronAPI?.notifySettingsUpdated) {
        window.electronAPI.notifySettingsUpdated();
      }
    },
    onTokenUsage: () => { statsState.loadTokenUsage(); },
    onHealth: (data) => { setGatewayHealth(data); },
    onReconnect: () => { fetchData({ force: true }); }
  }, isPageVisible && (!window.electronAPI || gatewayState === 'RUNNING'));

  useEffect(() => {
    const handleVisibilityChange = () => {
      const visible = document.visibilityState === 'visible';
      setIsPageVisible(visible);
      if (visible && adminToken) {
        if (hasLocalAdminBridge || gatewayState === 'RUNNING' || !window.electronAPI) {
          fetchData();
        }
        if (gatewayState === 'RUNNING' || !window.electronAPI) {
          checkGatewayHealth();
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [adminToken, fetchData, checkGatewayHealth, gatewayState, hasLocalAdminBridge]);

  useEffect(() => {
    if (!sseConnected && gatewayState !== 'RUNNING') {
      setGatewayHealth(null);
    }
  }, [sseConnected, gatewayState]);

  const showRestartNotice = useCallback((type, message) => {
    if (restartNoticeTimerRef.current) clearTimeout(restartNoticeTimerRef.current);
    setRestartNotice({ type, message });
    showToast(type, message, 1500);
    restartNoticeTimerRef.current = setTimeout(() => {
      setRestartNotice(null);
      restartNoticeTimerRef.current = null;
    }, 1500);
  }, [showToast]);

  const handleStartGateway = useCallback(async () => {
    if (isOperatingGateway) return;
    setIsOperatingGateway(true);
    showRestartNotice('info', t('gateway.startingNotice'));

    if (window.electronAPI?.startGateway) {
      const res = await window.electronAPI.startGateway();
      if (res?.success) {
        showRestartNotice('success', t('gateway.startedNotice'));
        setGatewayState('RUNNING');
        checkGatewayHealth();
        fetchData({ force: true });
      } else {
        showRestartNotice('error', res?.error || 'Gateway start failed');
      }
    }
    setIsOperatingGateway(false);
  }, [isOperatingGateway, checkGatewayHealth, showRestartNotice, fetchData, t]);

  const handleStopGateway = useCallback(async () => {
    if (isOperatingGateway) return;
    const ok = await showConfirm({
      title: t('common.confirm'),
      message: t('common.confirmStopGateway'),
      type: 'danger'
    });
    if (!ok) return;

    setIsOperatingGateway(true);
    showRestartNotice('info', t('gateway.stoppingNotice'));

    if (window.electronAPI?.stopGateway) {
      const res = await window.electronAPI.stopGateway();
      if (res?.success) {
        showRestartNotice('success', t('gateway.stoppedNotice'));
        setGatewayState('STOPPED');
        setGatewayHealth(null);
        setApiError('');
      } else {
        showRestartNotice('error', res?.error || 'Gateway stop failed');
      }
    }
    setIsOperatingGateway(false);
  }, [isOperatingGateway, showConfirm, showRestartNotice, t]);

  const handleRestartGateway = useCallback(async () => {
    if (isOperatingGateway) return;
    const ok = await showConfirm({
      title: t('common.confirm'),
      message: t('common.confirmRestartGateway'),
      type: 'danger'
    });
    if (!ok) return;

    setIsOperatingGateway(true);
    showRestartNotice('info', t('gateway.restartingNotice'));

    try {
      await api.resetCooldowns();
    } catch (_) {}

    if (window.electronAPI?.restartGateway) {
      const res = await window.electronAPI.restartGateway();
      if (res?.success) {
        showRestartNotice('success', t('gateway.restartedNotice'));
        setGatewayState('RUNNING');
        checkGatewayHealth();
        fetchData({ force: true });
      } else {
        showRestartNotice('error', res?.error || 'Gateway restart failed');
      }
    } else {
      try {
        await api.resetCooldowns();
        showRestartNotice('success', 'Cooldowns cleared, Gateway still running.');
        fetchData();
      } catch (err) {
        showRestartNotice('error', `Restart failed: ${err.message}`);
      }
    }

    setIsOperatingGateway(false);
  }, [isOperatingGateway, api, checkGatewayHealth, showRestartNotice, fetchData, t, showConfirm]);

  const handleRestartApp = useCallback(async () => {
    const ok = await showConfirm({
      title: t('common.confirm'),
      message: t('common.confirmRestartApp'),
      type: 'danger'
    });
    if (!ok) return;
    if (window.electronAPI?.restartApp) {
      window.electronAPI.restartApp();
    }
  }, [t, showConfirm]);

  const copyToClipboard = (text, id) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    showToast('success', t('rules.copied') || '已複製到剪貼簿！', 1500);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        stats={statsState.stats}
        rulesCount={rulesState.rules.length}
        gatewayHealth={gatewayHealth}
        gatewayState={gatewayState}
        isOperatingGateway={isOperatingGateway}
        handleStartGateway={handleStartGateway}
        handleStopGateway={handleStopGateway}
        handleRestartGateway={handleRestartGateway}
        restartNotice={restartNotice}
        theme={theme}
        setTheme={setTheme}
        settingsData={settingsState.settingsData}
        setTempSettings={settingsState.setTempSettings}
        setIsSettingsModalOpen={settingsState.setIsSettingsModalOpen}
        handleRestartApp={handleRestartApp}
        apiError={apiError}
      />


      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', margin: '12px 12px 12px 6px', overflow: 'hidden' }}>
        {activeTab === 'dashboard' && (
          <div className="animate-fade-in" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '16px', overflow: 'hidden' }}>
            <div className="glass-panel" style={{ padding: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  className={`btn ${dashboardSubTab === 'overview' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '8px 14px', fontSize: '14px' }}
                  onClick={() => setDashboardSubTab('overview')}
                >
                  <span>{t('dashboard.overview')}</span>
                </button>
                <button
                  className={`btn ${dashboardSubTab === 'logs' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '8px 14px', fontSize: '14px' }}
                  onClick={() => setDashboardSubTab('logs')}
                >
                  <span>{t('dashboard.logs')}</span>
                </button>
                <button
                  className={`btn ${dashboardSubTab === 'tokens' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '8px 14px', fontSize: '14px' }}
                  onClick={() => setDashboardSubTab('tokens')}
                >
                  <span>{t('dashboard.tokens')}</span>
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--text-muted)' }}>
                <span>{t('common.sse')}</span>
                <div style={{
                  width: '6px', height: '6px', borderRadius: '50%',
                  backgroundColor: sseConnected ? 'var(--status-active)' : 'var(--status-inactive)',
                  boxShadow: sseConnected ? '0 0 6px var(--status-active-glow-start)' : 'none'
                }} />
              </div>
            </div>

            {dashboardSubTab === 'overview' && (
              <OverviewPanel
                stats={statsState.stats}
                models={modelsState.models}
                activeModelGroup={modelsState.activeModelGroup}
                copiedId={copiedId}
                copyToClipboard={copyToClipboard}
                getTotalRequests={statsState.getTotalRequests}
                calculateSuccessRate={statsState.calculateSuccessRate}
                getGatewayUrl={getGatewayUrl}
                gatewayPort={settingsState.settingsData?.PORT || gatewayPort}
                settingsData={settingsState.settingsData}
                hoveredHourlyIndex={statsState.hoveredHourlyIndex}
                setHoveredHourlyIndex={statsState.setHoveredHourlyIndex}
              />
            )}

            {dashboardSubTab === 'logs' && (
              <LogsPanel
                logs={logsState.logs}
                fetchData={fetchData}
                theme={theme}
              />
            )}

            {dashboardSubTab === 'tokens' && (
              <TokensPanel
                tokenUsageData={statsState.tokenUsageData}
                api={api}
                setTokenUsageData={statsState.setTokenUsageData}
                clearTokenUsage={statsState.clearTokenUsage}
                availableModels={modelsState.availableModels}
                expandedTokenLogId={statsState.expandedTokenLogId}
                setExpandedTokenLogId={statsState.setExpandedTokenLogId}
                expandedTokenLogTabs={statsState.expandedTokenLogTabs}
                setExpandedTokenLogTabs={statsState.setExpandedTokenLogTabs}
              />
            )}
          </div>
        )}

        {activeTab === 'keys' && (
          <KeysPanel
            keys={keysState.keys}
            newKey={keysState.newKey}
            setNewKey={keysState.setNewKey}
            keyTestNotice={keysState.keyTestNotice}
            isTestingKeys={keysState.isTestingKeys}
            handleTestKeys={keysState.handleTestKeys}
            handleAddKey={keysState.handleAddKey}
            handleDeleteKey={keysState.handleDeleteKey}
          />
        )}

        {activeTab === 'models' && (
          <ModelsPanel
            models={modelsState.models}
            setModels={modelsState.setModels}
            modelGroups={modelsState.modelGroups}
            activeModelGroup={modelsState.activeModelGroup}
            availableModels={modelsState.availableModels}
            lastSyncTime={modelsState.lastSyncTime}
            lastSyncSource={modelsState.lastSyncSource}
            expectedModelCount={modelsState.expectedModelCount}
            lastParsedModelCount={modelsState.lastParsedModelCount}
            lastSavedModelCount={modelsState.lastSavedModelCount}
            isSyncingModels={modelsState.isSyncingModels}
            syncNotice={modelsState.syncNotice}
            searchTerm={modelsState.searchTerm}
            setSearchTerm={modelsState.setSearchTerm}
            selectedCategory={modelsState.selectedCategory}
            setSelectedCategory={modelsState.setSelectedCategory}
            handleSyncModels={modelsState.handleSyncModels}
            handleSwitchModelGroup={modelsState.handleSwitchModelGroup}
            handleMovePriority={modelsState.handleMovePriority}
            handleRemoveModelFromPriority={modelsState.handleRemoveModelFromPriority}
            handleAddModelToPriority={modelsState.handleAddModelToPriority}
            saveModelPriorities={modelsState.saveModelPriorities}
            buildModelsFromOrder={modelsState.buildModelsFromOrder}
          />
        )}

        {activeTab === 'playground' && (
          <PlaygroundPanel
            availableModels={modelsState.playgroundModels}
            selectedTestModel={selectedTestModel}
            setSelectedTestModel={setSelectedTestModel}
            chatHistory={chatHistory}
            setChatHistory={setChatHistory}
            chatInput={chatInput}
            setChatInput={setChatInput}
            isChatting={isChatting}
            selectedSkillIds={selectedSkillIds}
            setSelectedSkillIds={setSelectedSkillIds}
            attachedImages={attachedImages}
            addImageAttachment={addImageAttachment}
            removeImageAttachment={removeImageAttachment}
            reasoningEffort={reasoningEffort}
            setReasoningEffort={setReasoningEffort}
            maxTokens={maxTokens}
            setMaxTokens={setMaxTokens}
            temperature={temperature}
            setTemperature={setTemperature}
            modelCapabilities={modelCapabilities}
            verifiedModelAliases={verifiedModelAliases}
            isProbingVision={isProbingVision}
            handleProbeVision={handleProbeVision}
            handleSendTestMessage={handleSendTestMessage}
            handleStopGeneration={handleStopGeneration}
            handleClearChat={handleClearChat}
            handleEditMessage={handleEditMessage}
            handleResendMessage={handleResendMessage}
            handleDeleteMessage={handleDeleteMessage}
            showToast={showToast}
          />
        )}

        {activeTab === 'rules' && (
          <RulesPanel
            rules={rulesState.rules}
            newRuleTitle={rulesState.newRuleTitle}
            setNewRuleTitle={rulesState.setNewRuleTitle}
            newRuleContent={rulesState.newRuleContent}
            setNewRuleContent={rulesState.setNewRuleContent}
            onAddRule={rulesState.handleAddRule}
            onDeleteRule={rulesState.handleDeleteRule}
            onUpdateRule={rulesState.handleUpdateRule}
            onCopy={copyToClipboard}
            copiedId={copiedId}
          />
        )}
      </div>

      <SettingsModal
        isOpen={settingsState.isSettingsModalOpen}
        tempSettings={settingsState.tempSettings}
        setTempSettings={settingsState.setTempSettings}
        settingsData={settingsState.settingsData}
        setIsSettingsModalOpen={settingsState.setIsSettingsModalOpen}
        saveSettings={settingsState.saveSettings}
        showToast={showToast}
      />

      <ConfirmationModal
        isOpen={confirmModal.isOpen}
        title={confirmModal.title}
        message={confirmModal.message}
        onConfirm={confirmModal.onConfirm}
        onCancel={confirmModal.onCancel}
        confirmText={confirmModal.confirmText}
        cancelText={confirmModal.cancelText}
        type={confirmModal.type}
      />

      <ToastContainer toasts={toasts} removeToast={removeToast} />
    </div>
  );
}
