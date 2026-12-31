import React, { useState, useCallback, useEffect, useRef } from 'react';
import { getClientErrorMessage } from '../types.ts';
import { t, useI18n } from '../i18n/index.ts';

/**
 * 認証ステータス・ログイン・初期セットアップ・ログアウト管理フック
 */
export function useAuthSession() {
  const { locale } = useI18n();
  const [authChecked, setAuthChecked] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [authHint, setAuthHint] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState('');
  const lastFetchedLocaleRef = useRef(locale);

  const checkAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const data = await res.json();
        setAuthEnabled(Boolean(data.authEnabled));
        setNeedsInitialSetup(Boolean(data.needsInitialSetup));
        setAuthenticated(Boolean(data.authenticated));
        setAuthHint(String(data.hint || ''));
      }
    } catch (err) {
      console.error('Failed to check auth status:', err);
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  useEffect(() => {
    if (lastFetchedLocaleRef.current === locale) return;
    lastFetchedLocaleRef.current = locale;
    if (authChecked && !authenticated) {
      void checkAuthStatus();
    }
  }, [locale, authChecked, authenticated, checkAuthStatus]);

  const handleLoginSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setLoginError('');
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: passwordInput }),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;
        if (!res.ok || !data?.ok) {
          setLoginError(data?.error || t('hook.authInvalidPassword'));
          return;
        }
        setPasswordInput('');
        setAuthenticated(true);
      } catch (err: unknown) {
        setLoginError(getClientErrorMessage(err, t('hook.authLoginError')));
      }
    },
    [passwordInput]
  );

  const handleLogout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setAuthenticated(false);
  }, []);

  const handleSetupSubmit = useCallback(
    async (payload: { authEnabled: boolean; newPassword: string; hint: string }) => {
      setLoginError('');
      try {
        const res = await fetch('/api/auth/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          authEnabled?: boolean;
          hint?: string;
          error?: string;
        } | null;
        if (!res.ok || !data?.ok) {
          setLoginError(data?.error || t('hook.authSetupFailed'));
          return;
        }
        setNeedsInitialSetup(false);
        setAuthEnabled(Boolean(data.authEnabled));
        setAuthHint(String(data.hint || ''));
        setAuthenticated(true);
      } catch (err: unknown) {
        setLoginError(getClientErrorMessage(err, t('hook.authSetupError')));
      }
    },
    []
  );

  return {
    authChecked,
    authEnabled,
    needsInitialSetup,
    authenticated,
    setAuthenticated,
    authHint,
    passwordInput,
    setPasswordInput,
    loginError,
    checkAuthStatus,
    handleLoginSubmit,
    handleLogout,
    handleSetupSubmit,
  };
}
