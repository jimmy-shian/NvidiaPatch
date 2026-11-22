import React, { useRef, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Cpu,
  RefreshCw,
  Square,
  Send,
  ImagePlus,
  Link2,
  SlidersHorizontal,
  X,
  RotateCcw,
  Eye,
  EyeOff,
  ScanSearch
} from 'lucide-react';
import ErrorBoundary from '../shared/ErrorBoundary';
import PlaygroundMessageItem from './PlaygroundMessageItem';
import { DIVINATION_SKILLS } from './divinationSkills';
import { getModelCategory } from '../../utils/modelMeta';

function previewMappedModelId(modelId) {
  if (!modelId || typeof modelId !== 'string' || !modelId.includes('_')) return null;
  const slashIdx = modelId.indexOf('/');
  if (slashIdx !== -1) {
    return `${modelId.slice(0, slashIdx)}/${modelId.slice(slashIdx + 1).replace(/_/g, '.')}`;
  }
  return modelId.replace(/_/g, '.');
}

export default function PlaygroundPanel({
  availableModels,
  selectedTestModel,
  setSelectedTestModel,
  chatHistory,
  chatInput,
  setChatInput,
  isChatting,
  selectedSkillIds,
  setSelectedSkillIds,
  attachedImages = [],
  addImageAttachment,
  removeImageAttachment,
  reasoningEffort = '',
  setReasoningEffort,
  maxTokens = '',
  setMaxTokens,
  temperature = '',
  setTemperature,
  modelCapabilities = {},
  verifiedModelAliases = {},
  isProbingVision = false,
  handleProbeVision,
  handleSendTestMessage,
  handleStopGeneration,
  handleClearChat,
  handleEditMessage,
  handleResendMessage,
  handleDeleteMessage,
  showToast
}) {
  const { t } = useTranslation();
  const chatEndRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);

  const [expandedThinkIds, setExpandedThinkIds] = useState(new Set());
  const [showParamsBar, setShowParamsBar] = useState(false);
  const [showImageUrlInput, setShowImageUrlInput] = useState(false);
  const [imageUrlDraft, setImageUrlDraft] = useState('');

  const toggleThink = (msgId) => {
    setExpandedThinkIds(prev => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  };

  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatHistory, isChatting]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    const computed = getComputedStyle(textarea);
    let lineHeight = parseFloat(computed.lineHeight);
    if (Number.isNaN(lineHeight)) {
      lineHeight = parseFloat(computed.fontSize) * 1.2;
    }
    const paddingTop = parseFloat(computed.paddingTop);
    const paddingBottom = parseFloat(computed.paddingBottom);
    const maxHeight = lineHeight * 5 + paddingTop + paddingBottom;
    textarea.style.height = Math.min(textarea.scrollHeight, maxHeight) + 'px';
  }, [chatInput]);

  const handleImageFilesSelected = (files) => {
    if (!files || !addImageAttachment) return;
    Array.from(files).forEach((file) => {
      if (!file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          addImageAttachment(reader.result, file.name);
        }
      };
      reader.readAsDataURL(file);
    });
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items || !addImageAttachment) return;
    const imageFiles = [];
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      handleImageFilesSelected(imageFiles);
    }
  };

  const handleAddImageUrl = () => {
    const trimmed = imageUrlDraft.trim();
    if (!trimmed || !addImageAttachment) return;
    addImageAttachment(trimmed);
    setImageUrlDraft('');
    setShowImageUrlInput(false);
  };

  const hasCustomParams = Boolean(reasoningEffort || maxTokens !== '' || temperature !== '');
  const verifiedAlias = selectedTestModel ? verifiedModelAliases[selectedTestModel] : null;
  const mappedPreview = (verifiedAlias && verifiedAlias !== selectedTestModel)
    ? verifiedAlias
    : previewMappedModelId(selectedTestModel);
  const visionLookupKey = verifiedAlias || mappedPreview || selectedTestModel;
  const visionRecord = selectedTestModel
    ? (modelCapabilities[visionLookupKey] || modelCapabilities[selectedTestModel] || null)
    : null;
  const canSend = Boolean(selectedTestModel) && (Boolean(chatInput.trim()) || attachedImages.length > 0);

  return (
    <ErrorBoundary name="Playground">
      <div className="glass-panel animate-fade-in" style={{ flex: 1, padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', overflow: 'hidden' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ fontSize: '20px', fontWeight: '800', fontFamily: 'Outfit' }}>{t('playground.title')}</h2>
            <p style={{ fontSize: '15px', color: 'var(--text-secondary)', marginTop: '4px' }}>{t('playground.description')}</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              className={`btn ${showParamsBar || hasCustomParams ? 'btn-primary' : 'btn-secondary'}`}
              style={{ fontSize: '13px', padding: '8px 12px' }}
              onClick={() => setShowParamsBar(prev => !prev)}
              title={t('playground.advancedParams')}
            >
              <SlidersHorizontal size={14} />
              <span>{t('playground.advancedParams')}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ fontSize: '14px', padding: '8px 16px' }}
              onClick={handleClearChat}
              disabled={chatHistory.length === 0 && !isChatting}
            >
              {t('playground.clearChat')}
            </button>
          </div>
        </div>

        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '12px', overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-secondary)' }}>{t('playground.selectModel')}</span>
            <select
              className="input"
              style={{ width: 'auto', minWidth: '320px', maxWidth: '100%', fontSize: '15px', padding: '8px 12px', background: 'var(--bg-tertiary)', color: 'var(--text-primary)', cursor: 'pointer' }}
              value={selectedTestModel}
              onChange={(e) => setSelectedTestModel(e.target.value)}
              disabled={isChatting}
            >
              {availableModels.length === 0 ? (
                <option value="">{t('playground.noModels')}</option>
              ) : (
                (() => {
                  const grouped = availableModels.reduce((acc, m) => {
                    const cat = getModelCategory(m.id);
                    if (!acc[cat]) acc[cat] = [];
                    acc[cat].push(m);
                    return acc;
                  }, {});
                  return Object.entries(grouped).sort(([a], [b]) => {
                    if (a === 'Other') return 1;
                    if (b === 'Other') return -1;
                    return a.localeCompare(b);
                  }).map(([cat, items]) => (
                    <optgroup key={cat} label={cat}>
                      {items
                        .sort((a, b) => a.name.localeCompare(b.name))
                        .map(m => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.id.split('/').shift()})
                          </option>
                        ))}
                    </optgroup>
                  ));
                })()
              )}
            </select>

            {mappedPreview && (
              <span
                className="playground-mapping-hint"
                title={t('playground.autoMappedHint', { target: mappedPreview })}
              >
                → {mappedPreview}
              </span>
            )}

            {selectedTestModel && handleProbeVision && (
              <button
                type="button"
                className={`playground-vision-badge ${
                  visionRecord
                    ? (visionRecord.supportsVision ? 'is-supported' : 'is-unsupported')
                    : 'is-unknown'
                }`}
                onClick={async () => {
                  const res = await handleProbeVision(selectedTestModel, { force: Boolean(visionRecord) });
                  if (showToast && res) {
                    if (res.supportsVision === true) {
                      showToast('success', t('playground.visionSupportedToast'), 1800);
                    } else if (res.supportsVision === false) {
                      showToast('warning', t('playground.visionUnsupportedToast'), 2000);
                    } else {
                      showToast('info', `${t('playground.visionUnknownToast')}${res.detail ? ` (${res.detail.slice(0, 80)})` : ''}`, 2500);
                    }
                  }
                }}
                disabled={isChatting || isProbingVision}
                title={visionRecord ? t('playground.visionReprobeHint') : t('playground.visionProbeHint')}
              >
                {isProbingVision ? (
                  <>
                    <RefreshCw size={13} className="animate-spin" />
                    <span>{t('playground.visionProbing')}</span>
                  </>
                ) : visionRecord?.supportsVision === true ? (
                  <>
                    <Eye size={13} />
                    <span>{t('playground.visionSupported')}</span>
                  </>
                ) : visionRecord?.supportsVision === false ? (
                  <>
                    <EyeOff size={13} />
                    <span>{t('playground.visionUnsupported')}</span>
                  </>
                ) : (
                  <>
                    <ScanSearch size={13} />
                    <span>{t('playground.visionProbeAction')}</span>
                  </>
                )}
              </button>
            )}

            {isChatting && (
              <span style={{ fontSize: '13px', color: 'var(--accent-color)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <RefreshCw size={14} className="animate-spin" />
                {t('playground.streaming')}
              </span>
            )}
          </div>

          {showParamsBar && (
            <div className="playground-params-bar">
              <label className="playground-param-field">
                <span>{t('playground.reasoningEffort')}</span>
                <select
                  className="input playground-param-input"
                  value={reasoningEffort}
                  onChange={(e) => setReasoningEffort && setReasoningEffort(e.target.value)}
                  disabled={isChatting}
                >
                  <option value="">{t('playground.paramDefault')}</option>
                  <option value="low">low</option>
                  <option value="medium">medium</option>
                  <option value="high">high</option>
                </select>
              </label>

              <label className="playground-param-field">
                <span>{t('playground.maxTokens')}</span>
                <input
                  type="number"
                  min="1"
                  max="131072"
                  step="256"
                  className="input playground-param-input"
                  placeholder={t('playground.maxTokensPlaceholder')}
                  value={maxTokens}
                  onChange={(e) => setMaxTokens && setMaxTokens(e.target.value)}
                  disabled={isChatting}
                />
              </label>

              <label className="playground-param-field">
                <span>{t('playground.temperature')}</span>
                <input
                  type="number"
                  min="0"
                  max="2"
                  step="0.1"
                  className="input playground-param-input"
                  placeholder="1.0"
                  value={temperature}
                  onChange={(e) => setTemperature && setTemperature(e.target.value)}
                  disabled={isChatting}
                />
              </label>

              {hasCustomParams && (
                <button
                  type="button"
                  className="btn btn-secondary playground-mini-btn"
                  style={{ alignSelf: 'flex-end', height: '34px' }}
                  onClick={() => {
                    if (setReasoningEffort) setReasoningEffort('');
                    if (setMaxTokens) setMaxTokens('');
                    if (setTemperature) setTemperature('');
                  }}
                  disabled={isChatting}
                >
                  <RotateCcw size={13} />
                  <span>{t('playground.resetParams')}</span>
                </button>
              )}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--text-secondary)', flexShrink: 0 }}>
              {t('playground.skillSelectorTitle')}
            </span>
            {DIVINATION_SKILLS.map((skill) => {
              const isSelected = selectedSkillIds.includes(skill.id);
              const toggleSkill = () => {
                if (isChatting) return;
                setSelectedSkillIds((prev) =>
                  isSelected ? prev.filter((id) => id !== skill.id) : [...prev, skill.id]
                );
              };
              return (
                <button
                  key={skill.id}
                  type="button"
                  className={`btn ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                  style={{
                    padding: '6px 14px',
                    fontSize: '14px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    borderWidth: '2px',
                    borderStyle: 'solid',
                    borderColor: isSelected ? 'var(--accent-color)' : 'var(--border-color)',
                    cursor: isChatting ? 'not-allowed' : 'pointer',
                    opacity: isChatting ? 0.6 : 1,
                    transition: 'all 180ms ease'
                  }}
                  onClick={toggleSkill}
                  disabled={isChatting}
                  title={skill.shortDesc}
                >
                  <span style={{ fontSize: '16px' }}>{skill.icon}</span>
                  <span>{skill.label}</span>
                  {isSelected && (
                    <span style={{ fontSize: '11px', fontWeight: 'bold', marginLeft: '6px', opacity: 0.8 }}>✕</span>
                  )}
                </button>
              );
            })}
            {selectedSkillIds.length > 0 && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '4px 10px', fontSize: '12px', opacity: 0.7 }}
                onClick={() => setSelectedSkillIds([])}
                disabled={isChatting}
                title={t('playground.clearSkills')}
              >
                ✕ {t('playground.clearSkills')}
              </button>
            )}
          </div>

          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              background: 'var(--terminal-bg)',
              borderRadius: '10px',
              border: '1px solid var(--border-color)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
          >
            {chatHistory.length === 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '100%', color: 'var(--text-muted)', gap: '12px' }}>
                <Cpu size={48} style={{ color: 'var(--border-color)' }} />
                <span style={{ fontSize: '15px' }}>{t('playground.enterMessage')}</span>
              </div>
            ) : (
              chatHistory.map((msg, index) => {
                const msgKey = msg.id || `msg-${index}`;
                return (
                  <PlaygroundMessageItem
                    key={msgKey}
                    msg={msg}
                    isLast={index === chatHistory.length - 1}
                    isChatting={isChatting}
                    selectedTestModel={selectedTestModel}
                    isThinkExpanded={expandedThinkIds.has(msgKey)}
                    onToggleThink={toggleThink}
                    onEditMessage={handleEditMessage}
                    onResendMessage={handleResendMessage}
                    onDeleteMessage={handleDeleteMessage}
                    onCopySuccess={() => {
                      if (showToast) {
                        showToast('success', t('playground.copiedToast'), 1500);
                      }
                    }}
                  />
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>

          {selectedSkillIds.includes('meihua') && (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', padding: '4px 0' }}>
              <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>🌸 梅花起卦輔助：</span>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: '12px', padding: '4px 10px' }}
                onClick={() => {
                  const num1 = Math.floor(Math.random() * 999) + 1;
                  const num2 = Math.floor(Math.random() * 999) + 1;
                  const num3 = Math.floor(Math.random() * 999) + 1;
                  const prefix = chatInput.trim() ? `${chatInput.trim()} ` : '';
                  setChatInput(`${prefix}（靈動數：${num1}, ${num2}, ${num3}）`);
                }}
                disabled={isChatting}
              >
                🎲 注入隨機靈動數
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: '12px', padding: '4px 10px' }}
                onClick={() => {
                  const now = new Date();
                  const timeStr = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
                  const prefix = chatInput.trim() ? `${chatInput.trim()} ` : '';
                  setChatInput(`${prefix}（當前時間起卦：${timeStr}）`);
                }}
                disabled={isChatting}
              >
                ⏰ 注入當前時間
              </button>
            </div>
          )}

          {visionRecord?.supportsVision === false && (
            <div className="playground-vision-notice">
              <EyeOff size={14} style={{ flexShrink: 0 }} />
              <span>{t('playground.visionUnsupportedNotice')}</span>
            </div>
          )}

          {attachedImages.length > 0 && (
            <div className="playground-attachments-strip">
              {attachedImages.map((img) => (
                <div key={img.id} className="playground-attachment-chip">
                  <img src={img.url} alt={img.name} className="playground-attachment-thumb" />
                  <span className="playground-attachment-name" title={img.name}>{img.name}</span>
                  <button
                    type="button"
                    className="playground-attachment-remove"
                    onClick={() => removeImageAttachment && removeImageAttachment(img.id)}
                    disabled={isChatting}
                    title={t('playground.removeImage')}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {showImageUrlInput && (
            <div className="playground-image-url-bar">
              <input
                type="url"
                className="input"
                style={{ flex: 1, fontSize: '13px', padding: '8px 12px' }}
                placeholder={t('playground.imageUrlPlaceholder')}
                value={imageUrlDraft}
                onChange={(e) => setImageUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddImageUrl();
                  } else if (e.key === 'Escape') {
                    setShowImageUrlInput(false);
                  }
                }}
                disabled={isChatting}
                autoFocus
              />
              <button
                type="button"
                className="btn btn-primary playground-mini-btn"
                onClick={handleAddImageUrl}
                disabled={!imageUrlDraft.trim() || isChatting}
              >
                {t('models.add')}
              </button>
              <button
                type="button"
                className="btn btn-secondary playground-mini-btn"
                onClick={() => setShowImageUrlInput(false)}
              >
                <X size={14} />
              </button>
            </div>
          )}

          <form onSubmit={handleSendTestMessage} style={{ display: 'flex', gap: '8px', alignItems: 'flex-end' }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                handleImageFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              className="btn btn-secondary playground-icon-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={!selectedTestModel || isChatting}
              title={t('playground.uploadImage')}
            >
              <ImagePlus size={18} />
            </button>

            <button
              type="button"
              className={`btn ${showImageUrlInput ? 'btn-primary' : 'btn-secondary'} playground-icon-btn`}
              onClick={() => setShowImageUrlInput(prev => !prev)}
              disabled={!selectedTestModel || isChatting}
              title={t('playground.addImageUrl')}
            >
              <Link2 size={18} />
            </button>

            <textarea
              ref={textareaRef}
              placeholder={selectedTestModel ? t('playground.inputPlaceholder') : t('playground.syncModelsFirst')}
              className="input"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) {
                  e.preventDefault();
                  if (!isChatting && canSend) {
                    handleSendTestMessage(e);
                  }
                }
              }}
              disabled={!selectedTestModel || isChatting}
              style={{ flex: 1, fontSize: '15px', padding: '10px 14px', resize: 'none', minHeight: '44px' }}
            />

            {isChatting ? (
              <button
                type="button"
                className="btn btn-danger"
                style={{ padding: '0 20px', height: '44px', fontSize: '14px', flexShrink: 0 }}
                onClick={handleStopGeneration}
              >
                <Square size={15} fill="currentColor" />
                <span>{t('playground.stopGeneration')}</span>
              </button>
            ) : (
              <button
                type="submit"
                className="btn btn-primary"
                style={{ padding: '0 22px', height: '44px', fontSize: '15px', flexShrink: 0 }}
                disabled={!canSend}
              >
                <Send size={15} />
                <span>{t('playground.send')}</span>
              </button>
            )}
          </form>
        </div>
      </div>
    </ErrorBoundary>
  );
}
