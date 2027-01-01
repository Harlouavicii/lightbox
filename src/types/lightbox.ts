export type Stage = 1 | 2 | 3;

export type AnalysisMode = 'fast' | 'enhanced';

export type ArchiveMode = 'copy' | 'move';

export type FormatMode = 'bundle' | 'separate' | 'jpg_only' | 'raw_only';

export type FormatFilterTab = 'all' | 'bundled' | 'jpg_only' | 'raw_only';

export type ExportContentMode = 'both' | 'jpg_only' | 'raw_only';

export type ExportDirectoryLayout = 'flat' | 'by_format';

export type RawPreviewStatus = 'idle' | 'decoding' | 'decoded' | 'unavailable';

export type DefectType = 'blur' | 'overexposed' | 'underexposed';

export type PhotoDecision = 'keep' | 'skip';

export type FocusCropStatus = 'sharp_open' | 'soft' | 'closed_eyes' | 'subject';

export interface SampleFaceHint {
  label: string;
  /** Normalized face box [0..1] */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Normalized eye centers [0..1] */
  leftEye: { x: number; y: number };
  rightEye: { x: number; y: number };
  expectedStatus: 'sharp_open' | 'soft' | 'closed_eyes';
}

export interface ManualFocusPin {
  id: string;
  label: string;
  /** Normalized center [0..1] */
  cx: number;
  cy: number;
}

export interface FocusRegion {
  id: string;
  label: string;
  kind: 'face' | 'eye' | 'subject' | 'manual';
  /** Normalized crop box [0..1] */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Normalized focus point center [0..1] */
  cx: number;
  cy: number;
  status: FocusCropStatus;
  sharpness: number; // 0-100 local sharpness
  eyeOpenness?: number; // 0-1
  cropDataUrl: string;
}

export interface ExifData {
  dateTimeOriginal?: number;
  camera?: string;
  aperture?: string;
  shutter?: string;
  iso?: number;
  focalLength?: string;
  width?: number;
  height?: number;
}

export interface CompanionFile {
  name: string;
  relativePath: string;
  ext: string;
  size: number;
  displaySize?: number;
  kind: 'raw' | 'xmp' | 'hif';
  file?: File;
  handle?: FileSystemFileHandle;
  parentHandle?: FileSystemDirectoryHandle;
}

export interface PhotoMetrics {
  sharpness: number; // Global Laplacian variance normalized 0-100
  centerSharpness: number; // Center 50%x50% Laplacian variance normalized 0-100
  brightness: number; // Mean luma 0-255
  highlightClip: number; // Fraction of pixels > 248 (0-1)
  shadowClip: number; // Fraction of pixels < 8 (0-1)
  dHash: string; // 16-char hex string representing 64-bit dHash
  rgbHist: number[]; // 48 normalized floats (16 bins * 3 channels)
}

export interface PhotoItem {
  id: string;
  name: string;
  baseName: string;
  relativePath: string;
  ext: string;
  size: number;
  displaySize?: number;
  lastModified: number;
  isRawOnly: boolean;
  rawPreviewExtracted?: boolean;
  rawPreviewUrl?: string;
  rawPreviewStatus?: RawPreviewStatus;
  decodeUnsupportedReason?: string;
  file?: File;
  handle?: FileSystemFileHandle;
  parentHandle?: FileSystemDirectoryHandle;
  companions: CompanionFile[];
  previewUrl: string;
  thumbUrl: string;
  exif: ExifData;
  timestamp: number;
  metrics?: PhotoMetrics;
  defects: DefectType[];
  qualityScore: number;
  isGroupBest: boolean;
  engineDecision: PhotoDecision;
  manualOverride?: PhotoDecision;
  /** Marked via Client Pick List Matcher */
  clientPicked?: boolean;
  /** Custom user-pinned focus points for Loupe / Arena */
  manualFocusPins?: ManualFocusPin[];
  /** Kept in sync with effective decision so exporters stay 100% compatible */
  triageRejected: boolean;
  finalStatus: 'pending' | 'winner' | 'loser';
  groupId?: string;
  isSample?: boolean;
  sampleSceneHint?: string;
  sampleFaceHints?: SampleFaceHint[];
}

export interface PhotoGroup {
  id: string;
  index: number;
  photoIds: string[];
  isSingleton: boolean;
  isDefectGroup?: boolean;
  timeSpanSec: number;
  label?: string;
}

export interface CullSettings {
  analysisMode: AnalysisMode;
  archiveMode: ArchiveMode;
  formatMode: FormatMode;
  crossSubdirPairing: boolean;
  blurThreshold: number; // 12 - 55 (default 28)
  exposureTolerance: number; // 0.15 - 0.60 (default 0.32)
  burstWindowSec: number; // 2 - 120 (default 18)
  similarityThreshold: number; // dHash hamming max distance 4 - 26 (default 15)
}

export const DEFAULT_SETTINGS: CullSettings = {
  analysisMode: 'fast',
  archiveMode: 'copy',
  formatMode: 'bundle',
  crossSubdirPairing: false,
  blurThreshold: 28,
  exposureTolerance: 0.32,
  burstWindowSec: 18,
  similarityThreshold: 15,
};

export interface ReviewUndoSnapshot {
  targetKeepCount: number;
  overrides: Record<string, PhotoDecision | undefined>;
  clientPickedMap: Record<string, boolean | undefined>;
  label: string;
}

export interface ScanStats {
  total: number;
  processed: number;
  currentFile: string;
  speedPerSec: number;
  etaSec: number;
  defectsFound: number;
  rawPairedCount: number;
  recentThumbIds: string[];
}

export interface PersistedPhotoRecord {
  id: string;
  name: string;
  baseName: string;
  relativePath: string;
  ext: string;
  size: number;
  displaySize?: number;
  lastModified: number;
  isRawOnly: boolean;
  rawPreviewExtracted?: boolean;
  rawPreviewStatus?: RawPreviewStatus;
  companions: Array<{
    name: string;
    relativePath: string;
    ext: string;
    size: number;
    displaySize?: number;
    kind: 'raw' | 'xmp' | 'hif';
  }>;
  thumbUrl: string;
  exif: ExifData;
  timestamp: number;
  metrics?: PhotoMetrics;
  defects: DefectType[];
  qualityScore: number;
  isGroupBest: boolean;
  engineDecision: PhotoDecision;
  manualOverride?: PhotoDecision;
  clientPicked?: boolean;
  manualFocusPins?: ManualFocusPin[];
  triageRejected: boolean;
  finalStatus: 'pending' | 'winner' | 'loser';
  groupId?: string;
  isSample?: boolean;
  sampleSceneHint?: string;
  sampleFaceHints?: SampleFaceHint[];
}

export interface PersistedSession {
  id: string;
  schemaVersion: number;
  updatedAt: number;
  stage: Stage;
  sourceLabel: string;
  settings: CullSettings;
  targetKeepCount: number;
  photos: PersistedPhotoRecord[];
  groups: PhotoGroup[];
}

export function getEffectiveDecision(
  photo: Pick<PhotoItem, 'engineDecision' | 'manualOverride'>
): PhotoDecision {
  return photo.manualOverride ?? photo.engineDecision;
}
