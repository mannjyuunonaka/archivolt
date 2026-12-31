import React, { useEffect, useState } from 'react';
import {
  X,
  HardDrive,
  Database,
  Activity,
  Server,
} from 'lucide-react';
import type {
  TagItem,
  WatchedFolderItem,
  UploadDefaultFolders,
  SystemStats,
} from '../../types.ts';
import { WatchedFoldersTab } from './folderManager/WatchedFoldersTab.tsx';
import { SystemStatusTab } from './folderManager/SystemStatusTab.tsx';
import { MaintenanceHealthTab } from './folderManager/MaintenanceHealthTab.tsx';
import { BackupsAndAuthTab } from './folderManager/BackupsAndAuthTab.tsx';
import { useI18n } from '../../i18n/index.ts';

export interface FolderManagerModalProps {
  isOpen: boolean;
  folders: WatchedFolderItem[];
  uploadDefaults?: UploadDefaultFolders | null;
  tags: TagItem[];
  stats: SystemStats | null;
  onClose: () => void;
  onAddFolder: (name: string, path: string) => Promise<void>;
  onRemoveFolder: (id: number) => Promise<void>;
  onSaveUploadDefaults?: (next: UploadDefaultFolders) => Promise<void>;
  onTriggerScan: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
}

export const FolderManagerModal: React.FC<FolderManagerModalProps> = ({
  isOpen,
  folders,
  uploadDefaults,
  tags,
  stats,
  onClose,
  onAddFolder,
  onRemoveFolder,
  onSaveUploadDefaults,
  onTriggerScan,
  onRefreshAll,
}) => {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'folders' | 'system' | 'maintenance' | 'backup'>(
    'folders'
  );

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="folder-manager-title"
        className="w-full max-w-3xl max-h-[92vh] overflow-y-auto overscroll-y-contain rounded-2xl bg-bg-surface border border-border-default p-5 space-y-4 shadow-2xl custom-scrollbar"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-subtle pb-3">
          <div className="flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-emerald-400" />
            <h3 id="folder-manager-title" className="text-base font-bold text-text-primary">
              {t('folderMgr.title')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="text-text-muted hover:text-text-primary hover:bg-bg-raised p-1.5 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation Bar */}
        <div
          role="tablist"
          aria-label={t('folderMgr.title')}
          className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 p-1 rounded-xl bg-bg-sunken border border-border-default"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'folders'}
            onClick={() => setActiveTab('folders')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              activeTab === 'folders'
                ? 'bg-accent-solid text-white shadow'
                : 'text-text-muted hover:text-text-primary hover:bg-bg-surface-hover'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>{t('folderMgr.tabFolders')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'system'}
            onClick={() => setActiveTab('system')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              activeTab === 'system'
                ? 'bg-purple-600 text-white shadow'
                : 'text-text-muted hover:text-text-primary hover:bg-bg-surface-hover'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            <span>{t('folderMgr.tabSystem')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'maintenance'}
            onClick={() => setActiveTab('maintenance')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              activeTab === 'maintenance'
                ? 'bg-emerald-600 text-white shadow'
                : 'text-text-muted hover:text-text-primary hover:bg-bg-surface-hover'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{t('folderMgr.tabMaintenance')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'backup'}
            onClick={() => setActiveTab('backup')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              activeTab === 'backup'
                ? 'bg-amber-600 text-white shadow'
                : 'text-text-muted hover:text-text-primary hover:bg-bg-surface-hover'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>{t('folderMgr.tabBackup')}</span>
          </button>
        </div>

        {activeTab === 'folders' && (
          <WatchedFoldersTab
            folders={folders}
            uploadDefaults={uploadDefaults}
            tags={tags}
            stats={stats}
            onAddFolder={onAddFolder}
            onRemoveFolder={onRemoveFolder}
            onSaveUploadDefaults={onSaveUploadDefaults}
            onTriggerScan={onTriggerScan}
            onRefreshAll={onRefreshAll}
          />
        )}
        {activeTab === 'system' && <SystemStatusTab />}
        {activeTab === 'maintenance' && <MaintenanceHealthTab onRefreshAll={onRefreshAll} />}
        {activeTab === 'backup' && <BackupsAndAuthTab />}
      </div>
    </div>
  );
};
