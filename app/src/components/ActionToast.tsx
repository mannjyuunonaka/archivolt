import React, { useEffect, useRef } from 'react';
import { X, RotateCcw } from 'lucide-react';
import { useI18n } from '../i18n/index.ts';

interface ActionToastProps {
  message: string;
  undo?: () => Promise<void>;
  onClose: () => void;
  duration?: number;
}

export const ActionToast: React.FC<ActionToastProps> = React.memo(({
  message,
  undo,
  onClose,
  duration = 3000,
}) => {
  const { t } = useI18n();
  const timerRef = useRef<number | null>(null);

  const startTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      onClose();
    }, duration);
  };

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    startTimer();
    return () => {
      clearTimer();
    };
  }, [message, duration]);

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={clearTimer}
      onMouseLeave={startTimer}
      onTouchStart={clearTimer}
      onTouchEnd={startTimer}
      className="fixed top-16 right-4 z-[1100] flex items-center gap-3 px-4 py-2.5 rounded-xl bg-bg-raised/95 border border-accent-border text-xs text-text-primary shadow-2xl backdrop-blur-md transition-[opacity,transform] duration-200 animate-in fade-in slide-in-from-top-2"
    >
      <span className="font-medium">{message}</span>
      {undo && (
        <button
          type="button"
          onClick={async () => {
            clearTimer();
            await undo();
            onClose();
          }}
          className="px-2.5 py-1 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white font-bold flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" />
          {t('common.undo')}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          clearTimer();
          onClose();
        }}
        aria-label={t('toast.closeNotification')}
        className="p-1 rounded-md hover:bg-white/10 text-text-muted hover:text-text-primary transition-colors cursor-pointer"
        title={t('common.close')}
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
});
