import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Pencil,
  RotateCw,
  Trash2,
  Send,
  X
} from 'lucide-react';
import MarkdownContent from '../shared/MarkdownContent';

export default function PlaygroundMessageItem({
  msg,
  isLast,
  isChatting,
  selectedTestModel,
  isThinkExpanded,
  onToggleThink,
  onEditMessage,
  onResendMessage,
  onDeleteMessage,
  onCopySuccess
}) {
  const { t } = useTranslation();
  const isUser = msg.role === 'user';
  const isStreamingCurrent = isChatting && isLast && !isUser;

  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(msg.content || '');
  const [copiedMain, setCopiedMain] = useState(false);
  const [copiedThink, setCopiedThink] = useState(false);
  const editTextareaRef = useRef(null);

  useEffect(() => {
    if (isEditing && editTextareaRef.current) {
      const el = editTextareaRef.current;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [isEditing]);

  useEffect(() => {
    if (isChatting && isEditing) {
      setIsEditing(false);
    }
  }, [isChatting, isEditing]);

  const handleCopyText = async (text, target = 'main') => {
    const contentToCopy = text || '';
    if (!contentToCopy) return;
    try {
      await navigator.clipboard.writeText(contentToCopy);
      if (target === 'think') {
        setCopiedThink(true);
        setTimeout(() => setCopiedThink(false), 1500);
      } else {
        setCopiedMain(true);
        setTimeout(() => setCopiedMain(false), 1500);
      }
      if (onCopySuccess) onCopySuccess();
    } catch (_) {
      // ignore clipboard errors
    }
  };

  const handleStartEdit = () => {
    if (isChatting) return;
    setEditValue(msg.content || '');
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setEditValue(msg.content || '');
  };

  const handleSaveEdit = async (resend = false) => {
    const trimmed = editValue.trim();
    const hasImages = Array.isArray(msg.images) && msg.images.length > 0;
    if (!trimmed && !hasImages) return;
    setIsEditing(false);
    await onEditMessage(msg.id, trimmed, { resend });
  };

  const displayModel = (msg.model || selectedTestModel || '').split('/').pop();
  const mainCopySource = msg.content || msg.thinkingContent || '';

  return (
    <div
      className={`playground-msg-row ${isUser ? 'is-user' : 'is-assistant'}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: isUser ? 'flex-end' : 'flex-start',
        width: '100%'
      }}
    >
      <div
        className={`playground-msg-bubble ${isUser ? 'is-user' : 'is-assistant'} ${msg.isError ? 'is-error' : ''}`}
        style={{
          maxWidth: isEditing ? '88%' : '78%',
          width: isEditing ? '100%' : 'auto',
          background: isUser
            ? 'var(--chat-user-gradient)'
            : msg.isError
              ? 'var(--bg-inactive)'
              : 'var(--bg-tertiary)',
          border: isUser
            ? 'none'
            : msg.isError
              ? '1px solid var(--border-inactive)'
              : '1px solid var(--border-color)',
          color: isUser ? 'var(--text-on-accent)' : 'var(--text-primary)',
          padding: '12px 16px',
          borderRadius: isUser ? '12px 12px 2px 12px' : '12px 12px 12px 2px',
          fontSize: '15px',
          lineHeight: '1.5',
          wordBreak: 'break-word',
          boxShadow: 'var(--card-shadow)',
          userSelect: 'text'
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            marginBottom: '6px'
          }}
        >
          <span style={{ fontSize: '12px', fontWeight: '700', opacity: 0.78, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            {isUser
              ? `👤 ${t('playground.userLabel')}`
              : `🤖 ${t('playground.assistantLabel', { model: displayModel })}`}
            {msg.aborted && (
              <span className="playground-status-pill is-aborted">
                {t('playground.abortedBadge')}
              </span>
            )}
            {isStreamingCurrent && (
              <RefreshCw size={11} className="animate-spin" />
            )}
          </span>
        </div>

        {Array.isArray(msg.images) && msg.images.length > 0 && (
          <div className="playground-msg-images">
            {msg.images.map((img, idx) => (
              <a
                key={img.id || idx}
                href={img.url}
                target="_blank"
                rel="noopener noreferrer"
                className="playground-msg-image-link"
                title={img.name || img.url}
              >
                <img src={img.url} alt={img.name || `image-${idx + 1}`} className="playground-msg-image" />
              </a>
            ))}
          </div>
        )}

        {isEditing ? (
          <div className="playground-edit-box">
            <textarea
              ref={editTextareaRef}
              className="input playground-edit-textarea"
              rows={Math.min(10, Math.max(3, (editValue.match(/\n/g) || []).length + 2))}
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  handleCancelEdit();
                } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  handleSaveEdit(isUser);
                }
              }}
            />
            <div className="playground-edit-actions">
              {isUser && (
                <button
                  type="button"
                  className="btn btn-primary playground-mini-btn"
                  onClick={() => handleSaveEdit(true)}
                  disabled={!selectedTestModel || (!editValue.trim() && !(msg.images?.length > 0))}
                >
                  <Send size={13} />
                  <span>{t('playground.saveAndResend')}</span>
                </button>
              )}
              <button
                type="button"
                className={`btn ${isUser ? 'btn-secondary' : 'btn-primary'} playground-mini-btn`}
                onClick={() => handleSaveEdit(false)}
                disabled={!editValue.trim() && !(msg.images?.length > 0)}
              >
                <Check size={13} />
                <span>{isUser ? t('playground.saveOnly') : t('rules.save')}</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary playground-mini-btn"
                onClick={handleCancelEdit}
              >
                <X size={13} />
                <span>{t('rules.cancel')}</span>
              </button>
            </div>
          </div>
        ) : isUser ? (
          msg.content ? (
            <div style={{ whiteSpace: 'pre-wrap' }}>{msg.content}</div>
          ) : null
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {msg.thinkingContent ? (
              <div
                style={{
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  background: 'var(--bg-secondary)',
                  overflow: 'hidden'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <button
                    type="button"
                    onClick={() => onToggleThink(msg.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '6px 10px',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: '12px',
                      fontWeight: '700',
                      color: 'var(--text-muted)',
                      flex: 1,
                      textAlign: 'left'
                    }}
                  >
                    {isThinkExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <span>🧠 {t('playground.thinkLabel')}</span>
                    {isStreamingCurrent && (
                      <RefreshCw size={10} className="animate-spin" style={{ marginLeft: '6px' }} />
                    )}
                  </button>
                  <button
                    type="button"
                    className="playground-action-btn"
                    style={{ marginRight: '6px' }}
                    onClick={() => handleCopyText(msg.thinkingContent, 'think')}
                    title={t('playground.copyThink')}
                  >
                    {copiedThink ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
                {isThinkExpanded && (
                  <div
                    style={{
                      padding: '0 10px 10px 10px',
                      fontSize: '13px',
                      lineHeight: '1.6',
                      color: 'var(--text-secondary)',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word'
                    }}
                  >
                    <MarkdownContent>{msg.thinkingContent}</MarkdownContent>
                  </div>
                )}
              </div>
            ) : isStreamingCurrent && !msg.content ? (
              <div style={{ fontSize: '13px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                {t('playground.thinkingPlaceholder')}
              </div>
            ) : null}

            {msg.content ? (
              <div
                className="markdown-body"
                style={{
                  fontSize: '14px',
                  lineHeight: '1.6',
                  color: msg.isError ? 'var(--text-inactive)' : 'inherit'
                }}
              >
                <MarkdownContent>{msg.content}</MarkdownContent>
              </div>
            ) : msg.aborted && !msg.thinkingContent ? (
              <div style={{ fontSize: '13px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                {t('playground.abortedEmpty')}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {!isEditing && (
        <div className={`playground-msg-actions ${isUser ? 'is-user' : 'is-assistant'}`}>
          <button
            type="button"
            className="playground-action-btn"
            onClick={() => handleCopyText(mainCopySource, 'main')}
            disabled={!mainCopySource}
            title={copiedMain ? t('playground.copied') : t('playground.copyMessage')}
          >
            {copiedMain ? <Check size={13} /> : <Copy size={13} />}
            <span>{copiedMain ? t('playground.copied') : t('playground.copyMessage')}</span>
          </button>

          <button
            type="button"
            className="playground-action-btn"
            onClick={handleStartEdit}
            disabled={isChatting}
            title={t('playground.editMessage')}
          >
            <Pencil size={13} />
            <span>{t('playground.editMessage')}</span>
          </button>

          <button
            type="button"
            className="playground-action-btn"
            onClick={() => onResendMessage(msg.id)}
            disabled={isChatting || !selectedTestModel}
            title={isUser ? t('playground.resendMessage') : t('playground.regenerateMessage')}
          >
            <RotateCw size={13} />
            <span>{isUser ? t('playground.resendMessage') : t('playground.regenerateMessage')}</span>
          </button>

          <button
            type="button"
            className="playground-action-btn is-danger"
            onClick={() => onDeleteMessage(msg.id)}
            disabled={isChatting}
            title={t('playground.deleteMessage')}
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
