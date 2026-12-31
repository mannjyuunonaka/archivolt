export {
  safeUnlinkWithRetry,
  runFfmpegToTempFile,
  isAnimatedImage,
  getMediaType,
  isJellyfinArtworkOrMetadata,
  calculateFileHash,
  getOrComputeContentHash,
  computeFastFingerprint,
} from './scanner/mediaProbe.ts';

export {
  ingestSingleFile,
  scanState,
  scanAllWatchedFolders,
  uploadIgnoredPaths,
  markPathAsUploadIngesting,
  startFolderWatchers,
  stopFolderWatchers,
  getActiveWatcherCount,
  type IngestSingleFileOptions,
  type ScanProgress,
} from './scanner/ingester.ts';

export {
  generateDemoMediaIfEmpty,
  convertFolderHierarchyToTags,
  type FolderTagConversionOptions,
  type FolderTagConversionResult,
} from './scanner/folderImport.ts';

export {
  runStorageHealthCheck,
  inspectOrphanThumbnails,
  relinkMissingFiles,
  cleanupMissingFileRecords,
  cleanupGhostRecords,
  purgeOrphanThumbnails,
  type MissingFileItem,
  type StorageHealthReport,
  type OrphanThumbnailItem,
  type OrphanThumbnailsDiagnosticResult,
  type RelinkResult,
} from './scanner/healthCheck.ts';
