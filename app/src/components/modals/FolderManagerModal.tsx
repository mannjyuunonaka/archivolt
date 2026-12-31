import React, { useState } from 'react';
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

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto overscroll-y-contain rounded-2xl bg-[#202024] border border-[#2e2e34] p-5 space-y-4 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2e2e34] pb-3">
          <div className="flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base font-bold text-white">
              {t('folderMgr.title')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-white p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation Bar */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#18181b] border border-[#2e2e34]">
          <button
            type="button"
            onClick={() => setActiveTab('folders')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
              activeTab === 'folders'
                ? 'bg-blue-600 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#242429]'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>{t('folderMgr.tabFolders')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('system')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
              activeTab === 'system'
                ? 'bg-purple-600 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#242429]'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            <span>{t('folderMgr.tabSystem')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('maintenance')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
              activeTab === 'maintenance'
                ? 'bg-emerald-600 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#242429]'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{t('folderMgr.tabMaintenance')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('backup')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
              activeTab === 'backup'
                ? 'bg-amber-600 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#242429]'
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
