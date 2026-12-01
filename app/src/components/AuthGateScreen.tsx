import React, { useState } from 'react';
import { Layers, Lock, ShieldCheck } from 'lucide-react';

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
    const [setupPassword, setSetupPassword] = useState('');
    const [setupConfirm, setSetupConfirm] = useState('');
    const [setupHint, setSetupHint] = useState('');
    const [setupLocalError, setSetupLocalError] = useState('');
    const [isSubmittingSetup, setIsSubmittingSetup] = useState(false);

    if (!authChecked) {
      return (
        <div className="min-h-dvh h-full w-full max-w-full flex items-center justify-center bg-bg-canvas text-text-secondary text-xs">
          読み込み中…
        </div>
      );
    }

    if (needsInitialSetup && onSetupSubmit) {
      const handleInitialSetup = async (e: React.FormEvent) => {
        e.preventDefault();
        setSetupLocalError('');
        if (setupPassword.trim().length < 4) {
          setSetupLocalError('パスワードは4文字以上で入力してください');
          return;
        }
        if (setupPassword !== setupConfirm) {
          setSetupLocalError('確認用パスワードが一致しません');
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
        <div className="min-h-dvh h-full w-full max-w-full flex items-center justify-center bg-bg-canvas p-4">
          <form
            onSubmit={handleInitialSetup}
            className="w-full max-w-sm rounded-2xl bg-bg-raised border border-border-default p-6 space-y-4 shadow-2xl"
          >
            <div className="flex flex-col items-center text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center shadow-lg">
                <ShieldCheck className="w-6 h-6 text-white" />
              </div>
              <h1 className="text-lg font-bold text-text-primary tracking-tight">
                Archivolt 初回セットアップ
              </h1>
              <p className="text-xs text-text-secondary">
                LAN / iPad からのアクセス保護用に初期パスワードを設定してください（ローカルPC本体からのみ設定可能）。
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="archivolt-setup-password"
                  className="text-xs font-medium text-text-secondary"
                >
                  新しいパスワード（4文字以上）
                </label>
                <input
                  id="archivolt-setup-password"
                  type="password"
                  value={setupPassword}
                  onChange={(e) => setSetupPassword(e.target.value)}
                  placeholder="任意のパスワード"
                  autoFocus
                  className="w-full px-3.5 py-2 rounded-xl bg-bg-sunken border border-border-input text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid transition-colors"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="archivolt-setup-confirm"
                  className="text-xs font-medium text-text-secondary"
                >
                  パスワード確認
                </label>
                <input
                  id="archivolt-setup-confirm"
                  type="password"
                  value={setupConfirm}
                  onChange={(e) => setSetupConfirm(e.target.value)}
                  placeholder="もう一度入力"
                  className="w-full px-3.5 py-2 rounded-xl bg-bg-sunken border border-border-input text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid transition-colors"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="archivolt-setup-hint"
                  className="text-xs font-medium text-text-secondary"
                >
                  ヒント（任意・パスワード本体は書かないでください）
                </label>
                <input
                  id="archivolt-setup-hint"
                  type="text"
                  value={setupHint}
                  onChange={(e) => setSetupHint(e.target.value)}
                  placeholder="例: いつものPIN"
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
              {isSubmittingSetup ? '保存中…' : 'パスワードを設定して開始'}
            </button>

            <button
              type="button"
              disabled={isSubmittingSetup}
              onClick={() => void handleSkipAuth()}
              className="w-full py-2 rounded-xl bg-bg-sunken hover:bg-bg-surface-hover border border-border-default text-xs text-text-muted hover:text-text-primary transition-colors cursor-pointer"
            >
              認証なしで開始（自宅ローカル専用・あとで変更可）
            </button>
          </form>
        </div>
      );
    }

    return (
      <div className="min-h-dvh h-full w-full max-w-full flex items-center justify-center bg-bg-canvas p-4">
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
              ローカル完結型メディア・資料アーカイブ
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="archivolt-auth-password"
              className="text-xs font-medium text-text-secondary flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5 text-accent-text" />
              アクセスパスワード
            </label>
            <input
              id="archivolt-auth-password"
              type="password"
              value={passwordInput}
              onChange={(e) => onPasswordChange(e.target.value)}
              placeholder="パスワードを入力…"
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
            ロック解除して開く
          </button>
        </form>
      </div>
    );
  }
);

AuthGateScreen.displayName = 'AuthGateScreen';
