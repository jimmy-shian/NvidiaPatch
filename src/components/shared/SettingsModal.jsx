import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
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

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.roundDelay')}</label>
              <input
                className="input"
                type="number"
                value={tempSettings.ROUND_DELAY_MS || ''}
                onChange={(e) => setTempSettings(syncTimeoutSettings(tempSettings, 'ROUND_DELAY_MS', e.target.value))}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.requestTimeout')}</label>
              <input
                className="input"
                type="number"
                value={tempSettings.REQUEST_TIMEOUT_MS || ''}
                onChange={(e) => setTempSettings({ ...tempSettings, REQUEST_TIMEOUT_MS: Number(e.target.value) })}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.streamTimeout')}</label>
              <input
                className="input"
                type="number"
                value={tempSettings.STREAM_READ_TIMEOUT_MS || ''}
                onChange={(e) => setTempSettings({ ...tempSettings, STREAM_READ_TIMEOUT_MS: Number(e.target.value) })}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.testTimeout')}</label>
              <input
                className="input"
                type="number"
                value={tempSettings.TEST_TIMEOUT_MS || ''}
                onChange={(e) => setTempSettings({ ...tempSettings, TEST_TIMEOUT_MS: Number(e.target.value) })}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.firstTokenTimeout')}</label>
              <input
                className="input"
                type="number"
                value={tempSettings.FIRST_TOKEN_TIMEOUT_MS || ''}
                onChange={(e) => setTempSettings({ ...tempSettings, FIRST_TOKEN_TIMEOUT_MS: Number(e.target.value) })}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.modelCooldown')}</label>
              <input
                className="input"
                type="number"
                value={tempSettings.MODEL_FAILURE_COOLDOWN_MS || ''}
                onChange={(e) => setTempSettings({ ...tempSettings, MODEL_FAILURE_COOLDOWN_MS: Number(e.target.value) })}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>{t('settings.keyConcurrencyDelay')}</label>
              <input
                className="input"
                type="number"
                value={tempSettings.KEY_CONCURRENCY_DELAY_MS || ''}
                onChange={(e) => setTempSettings(syncTimeoutSettings(tempSettings, 'KEY_CONCURRENCY_DELAY_MS', e.target.value))}
              />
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
