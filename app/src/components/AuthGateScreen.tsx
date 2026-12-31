import React, { useState } from 'react';
import { Layers, Lock, ShieldCheck, Globe } from 'lucide-react';
import { useI18n } from '../i18n/index.ts';

interface AuthGateScreenProps {
  authChecked: boolean;
  needsInitialSetup?: boolean;
  passwordInput: string;
  authHint: string;
  loginError: string;
  onPasswordChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onSetupSubmit?: (payload: { authEnabled: boolean; newPassword: string; hint: string }) => Promise<void>;
}

export const AuthGateScreen: React.FC<AuthGateScreenProps> = React.memo(
  ({
    authChecked,
    needsInitialSetup = false,
    passwordInput,
    authHint,
    loginError,
    onPasswordChange,
    onSubmit,
    onSetupSubmit,
  }) => {
    const { locale, setLocale, t } = useI18n();
    const [setupPassword, setSetupPassword] = useState('');
    const [setupConfirm, setSetupConfirm] = useState('');
    const [setupHint, setSetupHint] = useState('');
    const [setupLocalError, setSetupLocalError] = useState('');
    const [isSubmittingSetup, setIsSubmittingSetup] = useState(false);

    const languageSwitcher = (
      <div
        className="flex items-center gap-0.5 p-0.5 rounded-lg bg-bg-sunken border border-border-default"
        role="group"
        aria-label={t('common.switchLanguage')}
      >
        <Globe className="w-3 h-3 text-text-muted ml-1.5 mr-0.5 shrink-0" aria-hidden="true" />
        <button
          type="button"
          aria-pressed={locale === 'en'}
          onClick={() => setLocale('en')}
          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
            locale === 'en'
              ? 'bg-accent-solid text-white'
              : 'text-text-muted hover:text-text-primary'
          }`}
        >
          {t('common.languageShortEn')}
        </button>
        <button
          type="button"
          aria-pressed={locale === 'ja'}
          onClick={() => setLocale('ja')}
          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
            locale === 'ja'
              ? 'bg-accent-solid text-white'
              : 'text-text-muted hover:text-text-primary'
          }`}
        >
          {t('common.languageShortJa')}
        </button>
      </div>
    );

    if (!authChecked) {
      return (
        <div className="min-h-dvh h-full w-full max-w-full flex items-center justify-center bg-bg-canvas text-text-secondary text-xs">
          {t('common.loading')}
        </div>
      );
    }

    if (needsInitialSetup && onSetupSubmit) {
      const handleInitialSetup = async (e: React.FormEvent) => {
        e.preventDefault();
        setSetupLocalError('');
        if (setupPassword.trim().length < 4) {
          setSetupLocalError(t('auth.setupPasswordTooShort'));
          return;
        }
        if (setupPassword !== setupConfirm) {
          setSetupLocalError(t('auth.setupPasswordMismatch'));
          return;
        }
        setIsSubmittingSetup(true);
        try {
          await onSetupSubmit({
            authEnabled: true,
            newPassword: setupPassword.trim(),
            hint: setupHint.trim(),
          });
        } finally {
          setIsSubmittingSetup(false);
        }
      };

      const handleSkipAuth = async () => {
        setSetupLocalError('');
        setIsSubmittingSetup(true);
        try {
          await onSetupSubmit({
            authEnabled: false,
            newPassword: '',
            hint: '',
          });
        } finally {
          setIsSubmittingSetup(false);
        }
      };

      return (
        <div className="min-h-dvh h-full w-full max-w-full flex items-center justify-center bg-bg-canvas p-4 relative">
          <div className="absolute top-4 right-4">{languageSwitcher}</div>
          <form
            onSubmit={handleInitialSetup}
            className="w-full max-w-sm rounded-2xl bg-bg-raised border border-border-default p-6 space-y-4 shadow-2xl"
          >
            <div className="flex flex-col items-center text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center shadow-lg">
                <ShieldCheck className="w-6 h-6 text-white" />
              </div>
              <h1 className="text-lg font-bold text-text-primary tracking-tight">
                {t('auth.setupTitle')}
              </h1>
              <p className="text-xs text-text-secondary">
                {t('auth.setupDescription')}
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="archivolt-setup-password"
                  className="text-xs font-medium text-text-secondary"
                >
                  {t('auth.setupPasswordLabel')}
                </label>
                <input
                  id="archivolt-setup-password"
                  type="password"
                  value={setupPassword}
                  onChange={(e) => setSetupPassword(e.target.value)}
                  placeholder={t('auth.setupPasswordPlaceholder')}
                  autoFocus
                  className="w-full px-3.5 py-2 rounded-xl bg-bg-sunken border border-border-input text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid transition-colors"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="archivolt-setup-confirm"
                  className="text-xs font-medium text-text-secondary"
                >
                  {t('auth.setupConfirmLabel')}
                </label>
                <input
                  id="archivolt-setup-confirm"
                  type="password"
                  value={setupConfirm}
                  onChange={(e) => setSetupConfirm(e.target.value)}
                  placeholder={t('auth.setupConfirmPlaceholder')}
                  className="w-full px-3.5 py-2 rounded-xl bg-bg-sunken border border-border-input text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid transition-colors"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="archivolt-setup-hint"
                  className="text-xs font-medium text-text-secondary"
                >
                  {t('auth.setupHintLabel')}
                </label>
                <input
                  id="archivolt-setup-hint"
                  type="text"
                  value={setupHint}
                  onChange={(e) => setSetupHint(e.target.value)}
                  placeholder={t('auth.setupHintPlaceholder')}
                  className="w-full px-3.5 py-2 rounded-xl bg-bg-sunken border border-border-input text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid transition-colors"
                />
              </div>

              {(setupLocalError || loginError) && (
                <div className="text-xs text-rose-400 font-medium" role="alert">
                  {setupLocalError || loginError}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmittingSetup}
              className="w-full py-2.5 rounded-xl bg-accent-solid hover:bg-accent-solid-hover disabled:opacity-50 text-white text-sm font-bold shadow-lg transition-colors cursor-pointer"
            >
              {isSubmittingSetup ? t('common.saving') : t('auth.setupSubmit')}
            </button>

            <button
              type="button"
              disabled={isSubmittingSetup}
              onClick={() => void handleSkipAuth()}
              className="w-full py-2 rounded-xl bg-bg-sunken hover:bg-bg-surface-hover border border-border-default text-xs text-text-muted hover:text-text-primary transition-colors cursor-pointer"
            >
              {t('auth.setupSkip')}
            </button>
          </form>
        </div>
      );
    }

    return (
      <div className="min-h-dvh h-full w-full max-w-full flex items-center justify-center bg-bg-canvas p-4 relative">
        <div className="absolute top-4 right-4">{languageSwitcher}</div>
        <form
          onSubmit={onSubmit}
          className="w-full max-w-sm rounded-2xl bg-bg-raised border border-border-default p-6 space-y-5 shadow-2xl"
        >
          <div className="flex flex-col items-center text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center shadow-lg">
              <Layers className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-lg font-bold text-text-primary tracking-tight">Archivolt</h1>
            <p className="text-xs text-text-secondary">
              {t('auth.tagline')}
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="archivolt-auth-password"
              className="text-xs font-medium text-text-secondary flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5 text-accent-text" />
              {t('auth.passwordLabel')}
            </label>
            <input
              id="archivolt-auth-password"
              type="password"
              value={passwordInput}
              onChange={(e) => onPasswordChange(e.target.value)}
              placeholder={t('auth.passwordPlaceholder')}
              autoFocus
              className="w-full px-3.5 py-2.5 rounded-xl bg-bg-sunken border border-border-input text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid transition-colors"
            />
            {authHint && <div className="text-[11px] text-text-muted">{authHint}</div>}
            {loginError && (
              <div className="text-xs text-rose-400 font-medium" role="alert">
                {loginError}
              </div>
            )}
          </div>

          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-accent-solid hover:bg-accent-solid-hover text-white text-sm font-bold shadow-lg transition-colors cursor-pointer"
          >
            {t('auth.unlock')}
          </button>
        </form>
      </div>
    );
  }
);

AuthGateScreen.displayName = 'AuthGateScreen';
