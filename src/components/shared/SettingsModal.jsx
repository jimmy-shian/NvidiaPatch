import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Clock, Timer, Zap, Hourglass } from 'lucide-react';
import { syncTimeoutSettings } from '../../utils/settingsAutoSync';

const DEFAULT_SETTINGS = {
  NVIDIA_API_URL: 'https://integrate.api.nvidia.com/v1',
  PORT: 4000,
  MAX_ROUNDS_PER_MODEL: 10,
  ROUND_DELAY_MS: 3,
  REQUEST_TIMEOUT_MS: 120,
  STREAM_READ_TIMEOUT_MS: 120,
  FIRST_TOKEN_TIMEOUT_MS: 20,
  TEST_TIMEOUT_MS: 60,
  MODEL_FAILURE_COOLDOWN_MS: 60,
  KEY_CONCURRENCY_DELAY_MS: 5,
  ENABLE_CONTENT_VALIDATION: true,
  PRICE_PER_MILLION_PROMPT_TOKENS: 0.30,
  PRICE_PER_MILLION_COMPLETION_TOKENS: 0.60,
  REF_PRICE_PER_MILLION_PROMPT_TOKENS: 5.00,
  REF_PRICE_PER_MILLION_COMPLETION_TOKENS: 15.00,
  CURRENCY_SYMBOL: 'USD'
};

export default function SettingsModal({
  isOpen,
  tempSettings,
  setTempSettings,
  settingsData,
  setIsSettingsModalOpen,
  saveSettings,
  showToast
}) {
  const { t } = useTranslation();
  const [autoStartEnabled, setAutoStartEnabled] = useState(false);

  useEffect(() => {
    if (isOpen && window.electronAPI?.getAutoStart) {
      window.electronAPI.getAutoStart().then((res) => {
        if (res && typeof res.enabled === 'boolean') {
          setAutoStartEnabled(res.enabled);
        }
      }).catch(console.error);
    }
  }, [isOpen]);

  if (!isOpen || !tempSettings) return null;

  const handleReset = () => {
    if (!window.confirm(t('settings.resetConfirm') || '確定要重設所有參數為預設值嗎？')) return;
    setTempSettings({ ...DEFAULT_SETTINGS });
  };

  // 時間軸視覺化用的連動數值（秒）：與 syncTimeoutSettings v2 公式一致
  const keyDelaySec = Math.max(0, Number(tempSettings.KEY_CONCURRENCY_DELAY_MS) || 0);
  const roundDelaySec = Math.max(0, Number(tempSettings.ROUND_DELAY_MS) || 0);
  const baseWaitSec = Math.max(keyDelaySec, roundDelaySec);          // 連動基準：網路恢復預期
  const firstTokenSec = Math.max(15, baseWaitSec * 6);               // 首 Token 上限
  const requestSec = Math.max(60, firstTokenSec * 3);                // 請求整體上限（含串流）
  const streamSec = requestSec;                                      // STREAM_READ_TIMEOUT_MS = REQUEST_TIMEOUT_MS
  const testSec = Math.max(requestSec, 60);                          // TEST_TIMEOUT_MS = max(REQUEST, 60)
  const cooldownSec = Math.min(300, Math.max(5, baseWaitSec * 5));   // 模型失敗冷卻


  return (
    <div
      style={{
        position: 'fixed',
        top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: 'var(--modal-overlay)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        backdropFilter: 'blur(2px)'
      }}
    >
      <div
        className="glass-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '500px',
          maxWidth: '95vw',
          boxSizing: 'border-box',
          padding: '24px',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          maxHeight: '90vh',
          overflowY: 'auto',
          overflowX: 'hidden'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
          <h3 style={{ fontSize: '18px', fontWeight: '800', fontFamily: 'Outfit' }}>⚙️ {t('settings.title')}</h3>
          <button className="btn btn-secondary" style={{ padding: '4px 8px' }} onClick={() => setIsSettingsModalOpen(false)}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '14px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.nvidiaUrl')}</label>
            <input
              className="input"
              type="text"
              value={tempSettings.NVIDIA_API_URL || ''}
              onChange={(e) => setTempSettings({ ...tempSettings, NVIDIA_API_URL: e.target.value })}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.gatewayPort')}</label>
              <input
                className="input"
                type="number"
                value={tempSettings.PORT || ''}
                onChange={(e) => setTempSettings({ ...tempSettings, PORT: Number(e.target.value) })}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.maxRounds')}</label>
              <input
                className="input"
                type="number"
                value={tempSettings.MAX_ROUNDS_PER_MODEL || ''}
                onChange={(e) => setTempSettings({ ...tempSettings, MAX_ROUNDS_PER_MODEL: Number(e.target.value) })}
              />
            </div>
          </div>

          {/* ⏱️ 請求生命週期與重試時間軸（Timeout / Retry Timeline） */}
          <div style={{
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '12px',
            background: 'var(--bg-secondary)'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <Clock size={16} color="var(--accent-color)" />
              <div style={{ fontWeight: '700', color: 'var(--text-primary)', fontSize: '14px' }}>
                {t('settings.timelineTitle')}
              </div>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '8px' }}>
              {t('settings.baseSettingLabel')}: {baseWaitSec}{t('settings.secondsUnit')}
            </div>

            {/* 成功路徑時間軸：金鑰排隊 → 首 Token → 請求整體（含串流） */}
            <div style={{ display: 'flex', width: '100%', height: '30px', borderRadius: '6px', overflow: 'hidden', border: '1px solid var(--border-color)' }}>
              {[
                { key: 'phaseKeyQueue', sec: keyDelaySec, color: 'var(--text-muted)' },
                { key: 'phaseFirstToken', sec: firstTokenSec, color: 'var(--accent-color)' },
                { key: 'phaseRequest', sec: requestSec, color: 'var(--status-active)' }
              ].map((phase) => (
                <div key={phase.key} style={{
                  flexGrow: Math.max(0.5, phase.sec),
                  flexBasis: 0,
                  minWidth: '26px',
                  background: phase.color,
                  opacity: 0.85,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '2px',
                  boxSizing: 'border-box'
                }}>
                  <span style={{ fontSize: '11px', color: '#fff', fontWeight: '600', lineHeight: 1.2, whiteSpace: 'nowrap' }}>
                    {phase.sec}{t('settings.secondsUnit')}
                  </span>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', width: '100%', marginTop: '4px' }}>
              {[
                { key: 'phaseKeyQueue', sec: keyDelaySec },
                { key: 'phaseFirstToken', sec: firstTokenSec },
                { key: 'phaseRequest', sec: requestSec }
              ].map((phase, idx, arr) => (
                <div key={phase.key} style={{
                  flexGrow: Math.max(0.5, phase.sec),
                  flexBasis: 0,
                  minWidth: '26px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRight: idx < arr.length - 1 ? '1px solid var(--border-color)' : 'none',
                  padding: '0 2px',
                  boxSizing: 'border-box'
                }}>
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)', lineHeight: 1.3, textAlign: 'center', whiteSpace: 'nowrap' }}>
                    {t(`settings.${phase.key}`)}
                  </span>
                </div>
              ))}
            </div>

            {/* 失敗路徑（虛線延伸）：→ 重試等待 → 模型冷卻 */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '10px' }}>
              <div style={{ flexGrow: 1, borderTop: '2px dashed var(--status-cooldown)', opacity: 0.6 }} />
              <Hourglass size={12} color="var(--status-cooldown)" />
              <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--status-cooldown)', whiteSpace: 'nowrap' }}>
                {t('settings.phaseRetryWait')} {roundDelaySec}{t('settings.secondsUnit')}
              </span>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>→</span>
              <Zap size={12} color="var(--status-cooldown)" />
              <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--status-cooldown)', whiteSpace: 'nowrap' }}>
                {t('settings.phaseCooldown')} {cooldownSec}{t('settings.secondsUnit')}
              </span>
            </div>

            {/* 輸入控制：兩個基準 slider + number 並列 */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '12px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Timer size={13} color="var(--status-cooldown)" />
                  {t('settings.roundDelay')}
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <input
                    type="range"
                    min="1"
                    max="60"
                    value={roundDelaySec}
                    style={{ flex: 1, minWidth: 0, accentColor: 'var(--status-cooldown)' }}
                    onChange={(e) => setTempSettings(syncTimeoutSettings(tempSettings, 'ROUND_DELAY_MS', e.target.value))}
                  />
                  <input
                    className="input"
                    type="number"
                    min="1"
                    max="60"
                    value={tempSettings.ROUND_DELAY_MS || ''}
                    style={{ width: '56px', flexShrink: 0, padding: '4px 6px', fontSize: '13px' }}
                    onChange={(e) => setTempSettings(syncTimeoutSettings(tempSettings, 'ROUND_DELAY_MS', e.target.value))}
                  />
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Hourglass size={13} color="var(--text-muted)" />
                  {t('settings.keyConcurrencyDelay')}
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <input
                    type="range"
                    min="0"
                    max="60"
                    value={keyDelaySec}
                    style={{ flex: 1, minWidth: 0, accentColor: 'var(--text-muted)' }}
                    onChange={(e) => setTempSettings(syncTimeoutSettings(tempSettings, 'KEY_CONCURRENCY_DELAY_MS', e.target.value))}
                  />
                  <input
                    className="input"
                    type="number"
                    min="0"
                    max="60"
                    value={tempSettings.KEY_CONCURRENCY_DELAY_MS ?? 0}
                    style={{ width: '56px', flexShrink: 0, padding: '4px 6px', fontSize: '13px' }}
                    onChange={(e) => setTempSettings(syncTimeoutSettings(tempSettings, 'KEY_CONCURRENCY_DELAY_MS', e.target.value))}
                  />
                </div>
              </div>
            </div>

            {/* 連動唯讀數值（串流 / 測試上限跟隨請求總上限） */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px', fontSize: '12px', color: 'var(--text-muted)' }}>
              <span style={{ padding: '2px 8px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                {t('settings.streamTimeout')}: {streamSec}{t('settings.secondsUnit')}
              </span>
              <span style={{ padding: '2px 8px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                {t('settings.testTimeout')}: {testSec}{t('settings.secondsUnit')}
              </span>
            </div>

            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '10px', lineHeight: 1.5 }}>
              {t('settings.timelineHint')}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 0' }}>
            <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.enableContentValidation')}</label>
            <button
              type="button"
              onClick={() => setTempSettings({ ...tempSettings, ENABLE_CONTENT_VALIDATION: !tempSettings.ENABLE_CONTENT_VALIDATION })}
              style={{
                padding: '6px 16px',
                borderRadius: '8px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '13px',
                fontWeight: '600',
                background: tempSettings.ENABLE_CONTENT_VALIDATION ? 'var(--status-active)' : 'var(--status-inactive)',
                color: '#fff',
                transition: 'background 150ms ease'
              }}
            >
              {tempSettings.ENABLE_CONTENT_VALIDATION ? 'ON' : 'OFF'}
            </button>
          </div>

          <div style={{ marginTop: '8px', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 0' }}>
              <div>
                <div style={{ fontWeight: '600', color: 'var(--text-primary)' }}>🚀 {t('settings.autoStart')}</div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  {t('settings.autoStartDescription')}
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const nextVal = !autoStartEnabled;
                  setAutoStartEnabled(nextVal);
                  if (window.electronAPI?.setAutoStart) {
                    await window.electronAPI.setAutoStart(nextVal);
                  }
                }}
                style={{
                  padding: '6px 16px',
                  borderRadius: '8px',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: '600',
                  background: autoStartEnabled ? 'var(--status-active)' : 'var(--status-inactive)',
                  color: '#fff',
                  transition: 'background 150ms ease',
                  flexShrink: 0,
                  marginLeft: '12px'
                }}
              >
                {autoStartEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>


          <div style={{ marginTop: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '12px', fontWeight: '700', color: 'var(--accent-color)', fontSize: '15px' }}>
            💰 {t('settings.pricing')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.promptPrice')}</label>
              <input className="input" type="number" step="0.01"
                value={tempSettings.PRICE_PER_MILLION_PROMPT_TOKENS || 0}
                onChange={(e) => setTempSettings({ ...tempSettings, PRICE_PER_MILLION_PROMPT_TOKENS: Number(e.target.value) })}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.completionPrice')}</label>
              <input className="input" type="number" step="0.01"
                value={tempSettings.PRICE_PER_MILLION_COMPLETION_TOKENS || 0}
                onChange={(e) => setTempSettings({ ...tempSettings, PRICE_PER_MILLION_COMPLETION_TOKENS: Number(e.target.value) })}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.currency')}</label>
              <input className="input" type="text"
                value={tempSettings.CURRENCY_SYMBOL || 'USD'}
                onChange={(e) => setTempSettings({ ...tempSettings, CURRENCY_SYMBOL: e.target.value })}
              />
            </div>
          </div>

          <div style={{ marginTop: '8px', fontWeight: '700', color: 'var(--text-secondary)', fontSize: '14px' }}>
            ⚖️ {t('settings.refPricing')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.refPromptPrice')}</label>
              <input className="input" type="number" step="0.01"
                value={tempSettings.REF_PRICE_PER_MILLION_PROMPT_TOKENS || 0}
                onChange={(e) => setTempSettings({ ...tempSettings, REF_PRICE_PER_MILLION_PROMPT_TOKENS: Number(e.target.value) })}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.refCompletionPrice')}</label>
              <input className="input" type="number" step="0.01"
                value={tempSettings.REF_PRICE_PER_MILLION_COMPLETION_TOKENS || 0}
                onChange={(e) => setTempSettings({ ...tempSettings, REF_PRICE_PER_MILLION_COMPLETION_TOKENS: Number(e.target.value) })}
              />
            </div>
          </div>

          {tempSettings.PORT !== settingsData.PORT && (
            <div style={{ fontSize: '12px', color: 'var(--status-cooldown)', marginTop: '4px', fontWeight: '500' }}>
              ⚠️ {t('settings.portNotice')}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '8px', borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
          <button className="btn btn-secondary" onClick={handleReset}>
            重設
          </button>
          <button className="btn btn-secondary" onClick={() => setIsSettingsModalOpen(false)}>
            {t('settings.cancel')}
          </button>
          <button className="btn btn-primary" onClick={async () => {
            try {
              await saveSettings(tempSettings);
              if (showToast) {
                showToast('success', t('settings.saved') || '系統設定已儲存！', 1500);
              }
              setIsSettingsModalOpen(false);
            } catch (err) {
              if (showToast) {
                showToast('error', '儲存設定失敗：' + err.message, 1500);
              }
            }
          }}>
            {t('settings.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
