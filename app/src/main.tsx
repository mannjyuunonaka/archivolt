import './polyfills.ts';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App.tsx';
import { isChunkLoadError } from './utils/lazyWithRetry.ts';
import { I18nProvider, t } from './i18n/index.ts';
import './index.css';

// Global error handlers to eliminate blank/white screen
if (typeof window !== 'undefined') {
  const renderGlobalFallbackError = (message: string, detail: string) => {
    const root = document.getElementById('root');
    if (
      root &&
      (!root.innerHTML ||
        root.innerHTML.trim() === '' ||
        root.innerHTML.includes('読み込み中…') ||
        root.innerHTML.includes('Loading…'))
    ) {
      const escaped = `${message}\n${detail}`.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] || c));
      root.innerHTML = `
        <div style="min-height:100vh;background:#121214;color:#f87171;padding:24px;font-family:monospace;box-sizing:border-box;user-select:text;-webkit-user-select:text;">
          <h2 style="font-size:18px;margin-bottom:12px;color:#ef4444;">${t('error.runtimeTitle')}</h2>
          <pre id="global-err-pre" style="background:#1e1e24;color:#fca5a5;padding:16px;border-radius:8px;font-size:13px;white-space:pre-wrap;word-break:break-all;user-select:text;-webkit-user-select:text;">${escaped}</pre>
          <div style="margin-top:16px;display:flex;gap:12px;flex-wrap:wrap;">
            <button onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('global-err-pre').innerText)" style="background:#27272a;color:#e4e4e7;border:1px solid #3f3f46;padding:10px 18px;border-radius:6px;cursor:pointer;font-weight:bold;">
              ${t('error.copyDetails')}
            </button>
            <button onclick="localStorage.clear();window.location.href=window.location.pathname;" style="background:#2563eb;color:#fff;border:none;padding:10px 20px;border-radius:6px;cursor:pointer;font-weight:bold;">
              ${t('error.clearAndReload')}
            </button>
          </div>
        </div>
      `;
    }
  };

  window.addEventListener('error', (event) => {
    console.error('[GlobalError]', event.error || event.message);
    const detail = [
      event.filename ? `File: ${event.filename}:${event.lineno}:${event.colno}` : '',
      event.error?.stack ? `\nStack:\n${event.error.stack}` : '',
    ].join('');
    renderGlobalFallbackError(event.message || t('common.unknownError'), detail);
  });

  window.addEventListener('unhandledrejection', (event) => {
    console.error('[UnhandledRejection]', event.reason);
  });
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: React.ErrorInfo | null;
  copied: boolean;
}

class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  private copyTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null, copied: false };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[RootErrorBoundary] Caught uncaught error:', error, errorInfo);
    this.setState({ errorInfo });
  }

  componentWillUnmount() {
    if (this.copyTimeout) clearTimeout(this.copyTimeout);
  }

  handleCopy = () => {
    const errorText = [
      `[Archivolt Error Report]`,
      `Date: ${new Date().toISOString()}`,
      `URL: ${window.location.href}`,
      `User-Agent: ${navigator.userAgent}`,
      `Error: ${this.state.error?.toString() || 'Unknown Error'}`,
      `\n--- Stack ---`,
      this.state.error?.stack || '(No stack trace)',
      `\n--- Component Stack ---`,
      this.state.errorInfo?.componentStack || '(No component stack)'
    ].join('\n');

    const copyWithFallback = () => {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = errorText;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
        return true;
      } catch {
        return false;
      }
    };

    const triggerSuccess = () => {
      this.setState({ copied: true });
      if (this.copyTimeout) clearTimeout(this.copyTimeout);
      this.copyTimeout = setTimeout(() => this.setState({ copied: false }), 2500);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(errorText)
        .then(triggerSuccess)
        .catch(() => {
          if (copyWithFallback()) triggerSuccess();
        });
    } else {
      if (copyWithFallback()) triggerSuccess();
    }
  };

  render() {
    if (this.state.hasError) {
      const errorString = this.state.error?.toString() || t('common.unknownError');
      const isChunkError = isChunkLoadError(this.state.error);
      const stack = this.state.error?.stack || '';
      const componentStack = this.state.errorInfo?.componentStack || '';

      return (
        <div style={{
          minHeight: '100vh',
          backgroundColor: '#121214',
          color: '#f4f4f5',
          padding: '24px',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace',
          boxSizing: 'border-box',
          userSelect: 'text',
          WebkitUserSelect: 'text'
        }}>
          <div style={{ maxWidth: '840px', margin: '0 auto' }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '16px',
              flexWrap: 'wrap',
              gap: '12px'
            }}>
              <h2 style={{
                fontSize: '18px',
                fontWeight: 700,
                color: isChunkError ? '#f59e0b' : '#ef4444',
                margin: 0,
                display: 'flex',
                alignItems: 'center',
                gap: '8px'
              }}>
                <span>⚠️</span>
                {isChunkError
                  ? t('error.chunkUpdateTitle')
                  : t('error.boundaryTitle')}
              </h2>

              <button
                type="button"
                onClick={this.handleCopy}
                style={{
                  backgroundColor: this.state.copied ? '#059669' : '#27272a',
                  color: this.state.copied ? '#ecfdf5' : '#e4e4e7',
                  border: `1px solid ${this.state.copied ? '#10b981' : '#3f3f46'}`,
                  padding: '8px 16px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease'
                }}
              >
                <span>{this.state.copied ? '✓' : '📋'}</span>
                <span>{this.state.copied ? t('common.copied') : t('error.copyDetails')}</span>
              </button>
            </div>

            <div style={{
              backgroundColor: '#18181b',
              border: '1px solid #27272a',
              borderRadius: '8px',
              padding: '16px',
              marginBottom: '20px'
            }}>
              <div style={{
                color: '#f87171',
                fontWeight: 700,
                fontSize: '14px',
                marginBottom: '12px',
                wordBreak: 'break-word',
                userSelect: 'text',
                WebkitUserSelect: 'text'
              }}>
                {errorString}
              </div>

              <div style={{
                backgroundColor: '#121214',
                border: '1px solid #27272a',
                borderRadius: '6px',
                padding: '12px',
                color: '#d4d4d8',
                fontSize: '12px',
                fontFamily: 'Consolas, Monaco, "Courier New", monospace',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all',
                maxHeight: '45vh',
                overflowY: 'auto',
                userSelect: 'text',
                WebkitUserSelect: 'text'
              }}>
                {stack}
                {componentStack ? `\n\n[Component Stack]\n${componentStack}` : ''}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => window.location.reload()}
                style={{
                  backgroundColor: '#2563eb',
                  color: '#fff',
                  border: 'none',
                  padding: '10px 20px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: 600
                }}
              >
                {t('error.reloadPage')}
              </button>
              <button
                type="button"
                onClick={() => {
                  localStorage.clear();
                  window.location.href = window.location.pathname;
                }}
                style={{
                  backgroundColor: '#27272a',
                  color: '#a1a1aa',
                  border: '1px solid #3f3f46',
                  padding: '10px 20px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontSize: '13px'
                }}
              >
                {t('error.resetSettings')}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nProvider>
      <RootErrorBoundary>
        <App />
      </RootErrorBoundary>
    </I18nProvider>
  </React.StrictMode>
);
