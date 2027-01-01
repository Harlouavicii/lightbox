import type {
  CompanionFile,
  ExifData,
  FormatMode,
  PhotoItem,
  SampleFaceHint,
} from '../types/lightbox';

export const IMAGE_EXTS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'avif',
  'hif',
  'heic',
  'heif',
]);

export const RAW_EXTS = new Set([
  'arw',
  'cr2',
  'cr3',
  'nef',
  'raf',
  'dng',
  'orf',
  'rw2',
  'pef',
  'srw',
  '3fr',
]);

export const SIDECAR_EXTS = new Set(['xmp']);

const EXCLUDED_DIR_NAMES = new Set(['winners', 'losers', '_lightbox']);

export interface SampleCandidateMeta {
  exif?: ExifData;
  timestamp?: number;
  sceneLabel?: string;
  faceHints?: SampleFaceHint[];
  displaySize?: number;
  isSample?: boolean;
}

export interface RawFileCandidate {
  file: File;
  relativePath: string;
  handle?: FileSystemFileHandle;
  parentHandle?: FileSystemDirectoryHandle;
  sampleMeta?: SampleCandidateMeta;
}

export interface BuildPhotoOptions {
  formatMode?: FormatMode;
  crossSubdirPairing?: boolean;
  /** When true (mobile/tablet memory shield), skip eager full-res ObjectURL creation at import time */
  deferPreviewUrl?: boolean;
}

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx < 0) return '';
  return filename.slice(idx + 1).toLowerCase();
}

export function getBaseName(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx < 0) return filename;
  return filename.slice(0, idx);
}

export function getDirName(relativePath: string): string {
  const norm = relativePath.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  if (idx < 0) return '';
  return norm.slice(0, idx);
}

export function isExcludedRelativePath(relativePath: string): boolean {
  const segments = relativePath
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const lower = seg.toLowerCase();
    if (seg.startsWith('.')) return true;
    // Skip excluded archive directories anywhere in the path
    if (i < segments.length - 1 && EXCLUDED_DIR_NAMES.has(lower)) {
      return true;
    }
  }
  return false;
}

function getVisualPriority(ext: string): number {
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 0;
    case 'webp':
      return 1;
    case 'png':
      return 2;
    case 'avif':
      return 3;
    case 'hif':
      return 4;
    case 'heic':
      return 5;
    default:
      return 9;
  }
}

function makeStablePhotoId(relativePath: string, role: 'visual' | 'raw'): string {
  const normalized = relativePath.replace(/\\/g, '/').toLowerCase();
  return `${role}::${normalized}`;
}

function candidateTimestamp(c: RawFileCandidate): number {
  return c.sampleMeta?.timestamp ?? c.file.lastModified ?? 0;
}

/**
 * Summarizes raw file counts inside a RawFileCandidate pool.
 */
export function summarizeRawPoolStats(candidates: RawFileCandidate[]): {
  totalVisual: number;
  totalRaw: number;
  totalXmp: number;
} {
  let totalVisual = 0;
  let totalRaw = 0;
  let totalXmp = 0;
  for (const c of candidates) {
    if (isExcludedRelativePath(c.relativePath)) continue;
    const ext = getExtension(c.file.name);
    if (IMAGE_EXTS.has(ext)) totalVisual++;
    else if (RAW_EXTS.has(ext)) totalRaw++;
    else if (SIDECAR_EXTS.has(ext)) totalXmp++;
  }
  return { totalVisual, totalRaw, totalXmp };
}

/**
 * Recursively enumerates files from a File System Access API directory handle.
 * Skips hidden dot-folders, winners/, losers/, and _lightbox/.
 */
export async function collectDirectoryHandleFiles(
  dirHandle: FileSystemDirectoryHandle,
  prefix = '',
  maxDepth = 5
): Promise<RawFileCandidate[]> {
  const results: RawFileCandidate[] = [];
  if (maxDepth < 0) return results;

  const iterator = (
    dirHandle as unknown as {
      entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
    }
  ).entries();

  for await (const [name, handle] of iterator) {
    if (name.startsWith('.')) continue;
    if (handle.kind === 'directory') {
      const lower = name.toLowerCase();
      if (EXCLUDED_DIR_NAMES.has(lower)) continue;
      const subPrefix = prefix ? `${prefix}/${name}` : name;
      const nested = await collectDirectoryHandleFiles(
        handle as FileSystemDirectoryHandle,
        subPrefix,
        maxDepth - 1
      );
      results.push(...nested);
    } else if (handle.kind === 'file') {
      const ext = getExtension(name);
      if (IMAGE_EXTS.has(ext) || RAW_EXTS.has(ext) || SIDECAR_EXTS.has(ext)) {
        try {
          const fileHandle = handle as FileSystemFileHandle;
          const file = await fileHandle.getFile();
          const relativePath = prefix ? `${prefix}/${name}` : name;
          results.push({
            file,
            relativePath,
            handle: fileHandle,
            parentHandle: dirHandle,
          });
        } catch {
          // Skip unreadable files gracefully
        }
      }
    }
  }
  return results;
}

/**
 * Converts a standard FileList (from <input type="file"> or webkitdirectory) to candidates.
 */
export function collectInputFileList(fileList: FileList | File[]): RawFileCandidate[] {
  const files = Array.from(fileList);
  const results: RawFileCandidate[] = [];

  for (const file of files) {
    const ext = getExtension(file.name);
    if (!IMAGE_EXTS.has(ext) && !RAW_EXTS.has(ext) && !SIDECAR_EXTS.has(ext)) continue;

    const rawRel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    // Strip leading root folder name from webkitRelativePath so relativePath matches directory root
    const parts = rawRel.replace(/\\/g, '/').split('/').filter(Boolean);
    const relativePath = parts.length > 1 ? parts.slice(1).join('/') : file.name;

    if (isExcludedRelativePath(relativePath)) continue;

    results.push({
      file,
      relativePath,
    });
  }
  return results;
}

/**
 * Collects files from Drag & Drop DataTransfer (supports nested directories via webkitGetAsEntry).
 */
export async function collectDroppedFiles(
  dataTransfer: DataTransfer
): Promise<RawFileCandidate[]> {
  const items = Array.from(dataTransfer.items || []);
  const entries: FileSystemEntry[] = [];

  for (const item of items) {
    const entry = (
      item as DataTransferItem & {
        webkitGetAsEntry?: () => FileSystemEntry | null;
      }
    ).webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }

  if (entries.length === 0) {
    return collectInputFileList(dataTransfer.files);
  }

  const results: RawFileCandidate[] = [];

  const readEntryRecursive = async (entry: FileSystemEntry, prefix = ''): Promise<void> => {
    if (entry.name.startsWith('.')) return;
    if (entry.isFile) {
      const ext = getExtension(entry.name);
      if (!IMAGE_EXTS.has(ext) && !RAW_EXTS.has(ext) && !SIDECAR_EXTS.has(ext)) return;
      const file = await new Promise<File | null>((resolve) => {
        (entry as FileSystemFileEntry).file(
          (f) => resolve(f),
          () => resolve(null)
        );
      });
      if (file) {
        const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (!isExcludedRelativePath(relativePath)) {
          results.push({ file, relativePath });
        }
      }
    } else if (entry.isDirectory) {
      const lower = entry.name.toLowerCase();
      if (EXCLUDED_DIR_NAMES.has(lower)) return;
      const dirReader = (entry as FileSystemDirectoryEntry).createReader();
      const readBatch = (): Promise<FileSystemEntry[]> =>
        new Promise((resolve) => {
          dirReader.readEntries(
            (batch) => resolve(batch),
            () => resolve([])
          );
        });

      let batch = await readBatch();
      const subPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      while (batch.length > 0) {
        for (const child of batch) {
          await readEntryRecursive(child, subPrefix);
        }
        batch = await readBatch();
      }
    }
  };

  for (const entry of entries) {
    // If a single root directory is dropped, don't duplicate its name as a nested subfolder
    if (entries.length === 1 && entry.isDirectory) {
      const dirReader = (entry as FileSystemDirectoryEntry).createReader();
      const readBatch = (): Promise<FileSystemEntry[]> =>
        new Promise((resolve) => {
          dirReader.readEntries(
            (batch) => resolve(batch),
            () => resolve([])
          );
        });
      let batch = await readBatch();
      while (batch.length > 0) {
        for (const child of batch) {
          await readEntryRecursive(child, '');
        }
        batch = await readBatch();
      }
    } else {
      await readEntryRecursive(entry, '');
    }
  }

  return results;
}

export interface PickDirectoryResult {
  cancelled: boolean;
  fallbackRequired: boolean;
  fallbackReason?: string;
  directoryName?: string;
  directoryHandle?: FileSystemDirectoryHandle;
  candidates: RawFileCandidate[];
}

/**
 * Safely invokes the File System Access API (`window.showDirectoryPicker`) with graceful
 * fallback on iframe SecurityError or unsupported browsers (Safari/Firefox).
 */
export async function pickLocalDirectorySafe(): Promise<PickDirectoryResult> {
  const picker = (
    window as Window & {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;

  if (typeof picker !== 'function') {
    return {
      cancelled: false,
      fallbackRequired: true,
      fallbackReason: '当前浏览器不支持原生目录读写授权，已自动切换为标准文件夹导入模式。',
      candidates: [],
    };
  }

  try {
    let dirHandle: FileSystemDirectoryHandle;
    try {
      dirHandle = await picker({ mode: 'readwrite' });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { cancelled: true, fallbackRequired: false, candidates: [] };
      }
      if (err instanceof DOMException && err.name === 'SecurityError') {
        return {
          cancelled: false,
          fallbackRequired: true,
          fallbackReason:
            '当前预览环境（iframe/受限上下文）禁止原生文件夹授权，已自动降级为标准文件夹选择。',
          candidates: [],
        };
      }
      // Fallback to read-only picker if readwrite was rejected
      dirHandle = await picker({ mode: 'read' });
    }

    const candidates = await collectDirectoryHandleFiles(dirHandle);
    return {
      cancelled: false,
      fallbackRequired: false,
      directoryName: dirHandle.name,
      directoryHandle: dirHandle,
      candidates,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { cancelled: true, fallbackRequired: false, candidates: [] };
    }
    return {
      cancelled: false,
      fallbackRequired: true,
      fallbackReason: '无法打开原生文件夹读写授权，已自动切换为标准文件夹导入模式。',
      candidates: [],
    };
  }
}

export const candidatesFromFileList = collectInputFileList;
export const candidatesFromDataTransfer = collectDroppedFiles;

function toCompanion(
  c: RawFileCandidate,
  kind: 'raw' | 'xmp' | 'hif'
): CompanionFile {
  return {
    name: c.file.name,
    relativePath: c.relativePath,
    ext: getExtension(c.file.name),
    size: c.file.size,
    displaySize: c.sampleMeta?.displaySize,
    kind,
    file: c.file,
    handle: c.handle,
    parentHandle: c.parentHandle,
  };
}

function makeVisualPhotoItem(
  primary: RawFileCandidate,
  companions: CompanionFile[],
  deferPreviewUrl = false
): PhotoItem {
  const ext = getExtension(primary.file.name);
  const ts = candidateTimestamp(primary);
  const previewUrl = deferPreviewUrl ? '' : URL.createObjectURL(primary.file);
  return {
    id: makeStablePhotoId(primary.relativePath, 'visual'),
    name: primary.file.name,
    baseName: getBaseName(primary.file.name),
    relativePath: primary.relativePath,
    ext,
    size: primary.file.size,
    displaySize: primary.sampleMeta?.displaySize,
    lastModified: primary.file.lastModified,
    isRawOnly: false,
    rawPreviewStatus: companions.some((c) => c.kind === 'raw') ? 'idle' : undefined,
    file: primary.file,
    handle: primary.handle,
    parentHandle: primary.parentHandle,
    companions,
    previewUrl,
    thumbUrl: '',
    exif: primary.sampleMeta?.exif ? { ...primary.sampleMeta.exif } : {},
    timestamp: ts,
    defects: [],
    qualityScore: 0,
    isGroupBest: false,
    engineDecision: 'skip',
    triageRejected: false,
    finalStatus: 'pending',
    isSample: primary.sampleMeta?.isSample,
    sampleSceneHint: primary.sampleMeta?.sceneLabel,
    sampleFaceHints: primary.sampleMeta?.faceHints,
  };
}

function makeRawOnlyPhotoItem(
  rawPrimary: RawFileCandidate,
  companions: CompanionFile[]
): PhotoItem {
  const ext = getExtension(rawPrimary.file.name);
  const ts = candidateTimestamp(rawPrimary);
  // Zero eager RAW reads! Leave previewUrl & thumbUrl empty until user decodes on-demand.
  return {
    id: makeStablePhotoId(rawPrimary.relativePath, 'raw'),
    name: rawPrimary.file.name,
    baseName: getBaseName(rawPrimary.file.name),
    relativePath: rawPrimary.relativePath,
    ext,
    size: rawPrimary.file.size,
    displaySize: rawPrimary.sampleMeta?.displaySize,
    lastModified: rawPrimary.file.lastModified,
    isRawOnly: true,
    rawPreviewExtracted: false,
    rawPreviewStatus: 'idle',
    file: rawPrimary.file,
    handle: rawPrimary.handle,
    parentHandle: rawPrimary.parentHandle,
    companions,
    previewUrl: '',
    thumbUrl: '',
    exif: rawPrimary.sampleMeta?.exif ? { ...rawPrimary.sampleMeta.exif } : {},
    timestamp: ts,
    defects: [],
    qualityScore: 0,
    isGroupBest: false,
    engineDecision: 'skip',
    triageRejected: false,
    finalStatus: 'pending',
    isSample: rawPrimary.sampleMeta?.isSample,
    sampleSceneHint: rawPrimary.sampleMeta?.sceneLabel,
    sampleFaceHints: rawPrimary.sampleMeta?.faceHints,
  };
}

/**
 * Picks the closest-timestamp candidate from an unmatched list, preferring same directory on ties.
 */
function pickClosestMatchIndex(
  anchor: RawFileCandidate,
  pool: RawFileCandidate[],
  usedIndices: Set<number>
): number {
  const anchorDir = getDirName(anchor.relativePath).toLowerCase();
  const anchorTs = candidateTimestamp(anchor);
  let bestIdx = -1;
  let bestSameDir = false;
  let bestDelta = Number.POSITIVE_INFINITY;

  for (let i = 0; i < pool.length; i++) {
    if (usedIndices.has(i)) continue;
    const cand = pool[i];
    const sameDir = getDirName(cand.relativePath).toLowerCase() === anchorDir;
    const delta = Math.abs(candidateTimestamp(cand) - anchorTs);

    if (
      bestIdx < 0 ||
      delta < bestDelta ||
      (delta === bestDelta && sameDir && !bestSameDir)
    ) {
      bestIdx = i;
      bestDelta = delta;
      bestSameDir = sameDir;
    }
  }
  return bestIdx;
}

/**
 * Builds PhotoItem[] from an in-memory RawFileCandidate[] pool according to the
 * active FormatMode ('bundle' | 'separate' | 'jpg_only' | 'raw_only') and
 * pairing scope (same directory vs cross-subdirectory dual-card pairing).
 *
 * CRITICAL PERFORMANCE GUARANTEE:
 * Never reads RAW file bytes here — RAW files are attached strictly as lightweight
 * references/handles for instant zero-RAW-read scanning.
 */
export function buildPhotoItemsFromCandidates(
  candidates: RawFileCandidate[],
  options: BuildPhotoOptions = {}
): PhotoItem[] {
  const formatMode: FormatMode = options.formatMode ?? 'bundle';
  const crossSubdirPairing = Boolean(options.crossSubdirPairing);
  const deferPreviewUrl = Boolean(options.deferPreviewUrl);

  const buckets = new Map<
    string,
    { visuals: RawFileCandidate[]; raws: RawFileCandidate[]; xmps: RawFileCandidate[] }
  >();

  for (const c of candidates) {
    if (isExcludedRelativePath(c.relativePath)) continue;
    const ext = getExtension(c.file.name);
    const isVisual = IMAGE_EXTS.has(ext);
    const isRaw = RAW_EXTS.has(ext);
    const isXmp = SIDECAR_EXTS.has(ext);
    if (!isVisual && !isRaw && !isXmp) continue;

    const dir = getDirName(c.relativePath).toLowerCase();
    const base = getBaseName(c.file.name).toLowerCase();
    const key = crossSubdirPairing ? base : `${dir}::${base}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { visuals: [], raws: [], xmps: [] };
      buckets.set(key, bucket);
    }
    if (isVisual) bucket.visuals.push(c);
    else if (isRaw) bucket.raws.push(c);
    else if (isXmp) bucket.xmps.push(c);
  }

  const photos: PhotoItem[] = [];

  for (const bucket of buckets.values()) {
    // Sort visuals so JPG/JPEG always takes primary precedence over HIF/HEIC/PNG
    const visuals = bucket.visuals.slice().sort((a, b) => {
      const pDiff =
        getVisualPriority(getExtension(a.file.name)) -
        getVisualPriority(getExtension(b.file.name));
      if (pDiff !== 0) return pDiff;
      return candidateTimestamp(a) - candidateTimestamp(b);
    });
    const raws = bucket.raws
      .slice()
      .sort((a, b) => candidateTimestamp(a) - candidateTimestamp(b));
    const xmps = bucket.xmps
      .slice()
      .sort((a, b) => candidateTimestamp(a) - candidateTimestamp(b));

    if (formatMode === 'jpg_only') {
      const usedXmp = new Set<number>();
      for (const v of visuals) {
        const comps: CompanionFile[] = [];
        const xi = pickClosestMatchIndex(v, xmps, usedXmp);
        if (xi >= 0) {
          usedXmp.add(xi);
          comps.push(toCompanion(xmps[xi], 'xmp'));
        }
        photos.push(makeVisualPhotoItem(v, comps, deferPreviewUrl));
      }
      continue;
    }

    if (formatMode === 'raw_only') {
      const usedXmp = new Set<number>();
      for (const r of raws) {
        const comps: CompanionFile[] = [];
        const xi = pickClosestMatchIndex(r, xmps, usedXmp);
        if (xi >= 0) {
          usedXmp.add(xi);
          comps.push(toCompanion(xmps[xi], 'xmp'));
        }
        photos.push(makeRawOnlyPhotoItem(r, comps));
      }
      continue;
    }

    if (formatMode === 'separate') {
      // Every JPG and every RAW becomes its own independent card.
      // Attach XMP to RAW if present (standard Lightroom workflow), otherwise to visual.
      const usedXmp = new Set<number>();
      for (const r of raws) {
        const comps: CompanionFile[] = [];
        const xi = pickClosestMatchIndex(r, xmps, usedXmp);
        if (xi >= 0) {
          usedXmp.add(xi);
          comps.push(toCompanion(xmps[xi], 'xmp'));
        }
        photos.push(makeRawOnlyPhotoItem(r, comps));
      }
      for (const v of visuals) {
        const comps: CompanionFile[] = [];
        const xi = pickClosestMatchIndex(v, xmps, usedXmp);
        if (xi >= 0) {
          usedXmp.add(xi);
          comps.push(toCompanion(xmps[xi], 'xmp'));
        }
        photos.push(makeVisualPhotoItem(v, comps, deferPreviewUrl));
      }
      continue;
    }

    // Default mode: 'bundle' (JPG + RAW same-stem atomic bundling)
    // Group same-directory JPG + companion HIF together so JPG is primary & HIF is companion
    const primaryVisuals: Array<{ primary: RawFileCandidate; hifCompanions: RawFileCandidate[] }> =
      [];
    const usedVisual = new Set<number>();

    for (let i = 0; i < visuals.length; i++) {
      if (usedVisual.has(i)) continue;
      const v = visuals[i];
      usedVisual.add(i);
      const hifs: RawFileCandidate[] = [];
      const vDir = getDirName(v.relativePath).toLowerCase();
      const vExt = getExtension(v.file.name);
      if (vExt === 'jpg' || vExt === 'jpeg') {
        for (let j = i + 1; j < visuals.length; j++) {
          if (usedVisual.has(j)) continue;
          const other = visuals[j];
          const oExt = getExtension(other.file.name);
          const oDir = getDirName(other.relativePath).toLowerCase();
          if ((oExt === 'hif' || oExt === 'heic' || oExt === 'heif') && oDir === vDir) {
            usedVisual.add(j);
            hifs.push(other);
          }
        }
      }
      primaryVisuals.push({ primary: v, hifCompanions: hifs });
    }

    const usedRaw = new Set<number>();
    const usedXmp = new Set<number>();

    if (primaryVisuals.length === 1 && !crossSubdirPairing) {
      // Fast same-dir exact bucket: attach all same-dir RAWs, HIFs, and XMPs to the single primary visual
      const { primary, hifCompanions } = primaryVisuals[0];
      const comps: CompanionFile[] = [
        ...hifCompanions.map((h) => toCompanion(h, 'hif')),
        ...raws.map((r) => toCompanion(r, 'raw')),
        ...xmps.map((x) => toCompanion(x, 'xmp')),
      ];
      photos.push(makeVisualPhotoItem(primary, comps, deferPreviewUrl));
      continue;
    }

    // Multi-file or cross-subdirectory pairing: match each primary visual with closest-timestamp RAW & XMP
    for (const { primary, hifCompanions } of primaryVisuals) {
      const comps: CompanionFile[] = hifCompanions.map((h) => toCompanion(h, 'hif'));

      const ri = pickClosestMatchIndex(primary, raws, usedRaw);
      if (ri >= 0) {
        usedRaw.add(ri);
        comps.push(toCompanion(raws[ri], 'raw'));
      }

      const xi = pickClosestMatchIndex(primary, xmps, usedXmp);
      if (xi >= 0) {
        usedXmp.add(xi);
        comps.push(toCompanion(xmps[xi], 'xmp'));
      }

      photos.push(makeVisualPhotoItem(primary, comps, deferPreviewUrl));
    }

    // Any remaining unmatched RAWs become fast pure-RAW cards (zero eager decoding!)
    for (let i = 0; i < raws.length; i++) {
      if (usedRaw.has(i)) continue;
      const r = raws[i];
      const comps: CompanionFile[] = [];
      const xi = pickClosestMatchIndex(r, xmps, usedXmp);
      if (xi >= 0) {
        usedXmp.add(xi);
        comps.push(toCompanion(xmps[xi], 'xmp'));
      }
      photos.push(makeRawOnlyPhotoItem(r, comps));
    }
  }

  photos.sort((a, b) => a.timestamp - b.timestamp || a.name.localeCompare(b.name));
  return photos;
}
