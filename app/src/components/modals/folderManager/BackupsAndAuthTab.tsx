import React, { useState, useEffect, useCallback } from 'react';
import {
  RefreshCw,
  Database,
  Trash2,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import { formatDownloadBytes } from '../../../utils/downloadHelper.ts';
import { formatDateTime, useI18n } from '../../../i18n/index.ts';

interface BackupFileInfo {
  filename: string;
  backupPath: string;
  size: number;
  createdAt: string;
}

const PasswordAuthSettingsCard: React.FC = () => {
  const { t } = useI18n();
  const [authEnabled, setAuthEnabled] = useState<boolean>(true);
  const [newPassword, setNewPassword] = useState<string>('');
  const [hint, setHint] = useState<string>('');
  const [msg, setMsg] = useState<string>('');

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/auth/status');
        if (res.ok) {
          const data = await res.json();
          setAuthEnabled(Boolean(data.authEnabled));
          setHint(String(data.hint || ''));
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  const handleSaveAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(t('backup.authSaving'));
    try {
      const res = await fetch('/api/auth/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authEnabled,
          newPassword: newPassword.trim() || undefined,
          hint,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setNewPassword('');
        setMsg(t('backup.authSaved'));
      } else {
        setMsg(t('maint.errorPrefix', { error: data.error }));
      }
    } catch (err) {
      setMsg(t('maint.errorPrefix', { error: String(err) }));
    }
  };

  return (
    <form
      onSubmit={handleSaveAuth}
      className="p-3.5 rounded-xl bg-bg-sunken border border-border-default space-y-3"
    >
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-text-primary flex items-center gap-1.5">
          <span>{t('backup.authCardTitle')}</span>
        </div>
        <label className="flex items-center gap-1.5 text-xs text-text-secondary cursor-pointer">
          <input
            type="checkbox"
            checked={authEnabled}
            onChange={(e) => setAuthEnabled(e.target.checked)}
            className="rounded border-border-strong accent-blue-500"
          />
          <span>{t('backup.authEnable')}</span>
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder={t('backup.authNewPasswordPlaceholder')}
          className="px-3 py-1.5 text-xs rounded-lg bg-bg-surface border border-border-input text-text-primary placeholder:text-text-muted"
        />
        <input
          type="text"
          value={hint}
          onChange={(e) => setHint(e.target.value)}
          placeholder={t('backup.authHintPlaceholder')}
          className="px-3 py-1.5 text-xs rounded-lg bg-bg-surface border border-border-input text-text-primary placeholder:text-text-muted"
        />
      </div>

      <div className="flex items-center justify-between">
        <span className="text-[11px] text-emerald-400">{msg}</span>
        <button
          type="submit"
          className="px-4 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-semibold cursor-pointer"
        >
          {t('backup.authUpdateBtn')}
        </button>
      </div>
    </form>
  );
};

export const BackupsAndAuthTab: React.FC = () => {
  const { t, locale } = useI18n();
  const [backupDest, setBackupDest] = useState('');
  const [backupMessage, setBackupMessage] = useState('');
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [maxGenerations, setMaxGenerations] = useState<number>(10);
  const [isLoadingBackups, setIsLoadingBackups] = useState<boolean>(false);
  const [isCreatingBackup, setIsCreatingBackup] = useState<boolean>(false);

  const fetchBackups = useCallback(async () => {
    setIsLoadingBackups(true);
    try {
      const res = await fetch('/api/backups');
      const data = await res.json();
      if (res.ok && Array.isArray(data.backups)) {
        setBackups(data.backups);
        if (data.maxGenerations) setMaxGenerations(Number(data.maxGenerations));
      }
    } catch {
      // ignore
    } finally {
      setIsLoadingBackups(false);
    }
  }, []);

  useEffect(() => {
    void fetchBackups();
  }, [fetchBackups]);

  const handleBackup = async () => {
    setIsCreatingBackup(true);
    setBackupMessage(t('backup.creatingMsg'));
    try {
      const res = await fetch('/api/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customDestDir: backupDest.trim() || undefined }),
      });
      const data = await res.json();
      if (data.ok) {
        const rotatedNotice =
          Array.isArray(data.rotatedOut) && data.rotatedOut.length > 0
            ? t('backup.rotatedNotice', { count: data.rotatedOut.length })
            : '';
        setBackupMessage(
          t('backup.savedMsg', {
            filename: data.filename,
            bytes: formatDownloadBytes(data.size),
            rotated: rotatedNotice,
          })
        );
        if (Array.isArray(data.backups)) {
          setBackups(data.backups);
        } else {
          await fetchBackups();
        }
      } else {
        setBackupMessage(t('maint.errorPrefix', { error: data.error }));
      }
    } catch (err) {
      setBackupMessage(t('maint.errorPrefix', { error: String(err) }));
    } finally {
      setIsCreatingBackup(false);
    }
  };

  const handleDeleteBackup = async (filename: string) => {
    try {
      const res = await fetch(`/api/backups/${encodeURIComponent(filename)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.backups)) {
        setBackups(data.backups);
        setBackupMessage(t('backup.deletedMsg', { filename }));
      } else {
        setBackupMessage(t('backup.deleteErr', { error: data.error || t('backup.failFallback') }));
      }
    } catch (err) {
      setBackupMessage(t('backup.deleteErr', { error: String(err) }));
    }
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl bg-bg-sunken border border-border-default space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-text-primary flex items-center gap-2">
              <Database className="w-4 h-4 text-amber-400" />
              <span>{t('backup.heading', { max: maxGenerations })}</span>
            </div>
            <p className="text-[11px] text-text-muted mt-0.5">
              {t('backup.descPre')}
              <code className="text-amber-300">data/backups/library-YYYYMMDD-HHMMSS.sqlite</code>
              {t('backup.descPost', { max: maxGenerations })}
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-300 font-mono tabular-nums-ui shrink-0">
            {t('backup.retainedBadge', { count: backups.length, max: maxGenerations })}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={backupDest}
            onChange={(e) => setBackupDest(e.target.value)}
            placeholder={t('backup.customDestPlaceholder')}
            className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-bg-surface border border-border-input text-text-primary placeholder:text-text-muted font-mono"
          />
          <button
            type="button"
            disabled={isCreatingBackup}
            onClick={() => void handleBackup()}
            className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold shrink-0 flex items-center justify-center gap-1.5 shadow cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            <span>{isCreatingBackup ? t('backup.creatingBtn') : t('backup.createBtn')}</span>
          </button>
        </div>

        {backupMessage && (
          <div className="text-xs text-emerald-400 font-mono bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 rounded-lg">
            {backupMessage}
          </div>
        )}

        {/* Saved Backups List */}
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between text-xs font-semibold text-text-secondary">
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-text-muted" />
              {t('backup.listHeading')}
            </span>
            <button
              type="button"
              onClick={() => void fetchBackups()}
              className="text-[11px] text-text-muted hover:text-text-primary flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${isLoadingBackups ? 'animate-spin' : ''}`} />
              <span>{t('sys.refresh')}</span>
            </button>
          </div>

          {backups.length === 0 ? (
            <div className="p-3 rounded-lg bg-bg-surface border border-border-subtle text-xs text-text-muted text-center">
              {t('backup.emptyList')}
            </div>
          ) : (
            <div className="max-h-56 overflow-y-auto overscroll-y-contain space-y-1.5 pr-1 custom-scrollbar">
              {backups.map((b, idx) => (
                <div
                  key={b.filename}
                  className="flex items-center justify-between p-2.5 rounded-lg bg-bg-surface border border-border-default text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums-ui font-bold ${
                          idx === 0
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-bg-raised text-text-secondary'
                        }`}
                      >
                        {idx === 0 ? t('backup.latestBadge') : `#${idx + 1}`}
                      </span>
                      <span className="font-mono font-semibold text-text-primary truncate">
                        {b.filename}
                      </span>
                    </div>
                    <div className="text-[11px] text-text-muted font-mono tabular-nums-ui mt-0.5 flex items-center gap-3">
                      <span>{t('backup.dateLabel', { date: formatDateTime(b.createdAt, locale) })}</span>
                      <span>{t('backup.sizeLabel', { bytes: formatDownloadBytes(b.size) })}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteBackup(b.filename)}
                    aria-label={t('backup.deleteTitle')}
                    className="p-1.5 text-text-muted hover:text-rose-400 rounded-lg hover:bg-rose-500/10 transition-colors cursor-pointer"
                    title={t('backup.deleteTitle')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Safe DB Restore Guide */}
        <div className="p-2.5 rounded-lg bg-bg-canvas border border-border-default text-[11px] text-text-muted space-y-1">
          <div className="font-semibold text-text-primary">{t('backup.restoreTitle')}</div>
          <ol className="list-decimal list-inside space-y-0.5 text-[10px] leading-relaxed">
            <li>
              {t('backup.restoreStep1Prefix')}
              <code className="text-text-secondary">stop-server.bat</code>
              {t('backup.restoreStep1')}
            </li>
            <li>
              <code className="text-text-secondary">data/library.sqlite</code>
              {locale === 'ja' ? '・' : ', '}
              <code className="text-text-secondary">-wal</code>
              {locale === 'ja' ? '・' : ', '}
              <code className="text-text-secondary">-shm</code>
              {t('backup.restoreStep2')}
            </li>
            <li>
              <code className="text-text-secondary">data/backups/</code>
              {t('backup.restoreStep3Mid')}
              <code className="text-text-secondary">data/library.sqlite</code>
              {t('backup.restoreStep3End')}
            </li>
          </ol>
        </div>
      </div>

      {/* Simple Password Auth Settings Section */}
      <div className="space-y-1.5">
        <div className="text-xs font-bold text-text-secondary flex items-center gap-1.5 px-1">
          <ShieldCheck className="w-4 h-4 text-accent-text" />
          <span>{t('backup.lanAuthHeading')}</span>
        </div>
        <PasswordAuthSettingsCard />
      </div>
    </div>
  );
};
