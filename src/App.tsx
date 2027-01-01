import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  getEffectiveDecision,
  type CullSettings,
  type DefectType,
  type ExifData,
  type FormatMode,
  type ManualFocusPin,
  type PersistedSession,
  type PhotoDecision,
  type PhotoGroup,
  type PhotoItem,
  type PhotoMetrics,
  type RawPreviewStatus,
  type ReviewUndoSnapshot,
  type ScanStats,
  type Stage,
} from './types/lightbox';
import { extractEmbeddedJpegFromRawFile, parseExifFromBuffer } from './engine/exifParser';
import { analyzePhotoImage, evaluatePhotoDefects } from './engine/imageAnalyzer';
import {
  applyEngineRecommendations,
  buildMomentGroups,
  computeDefaultTargetCount,
  computePhotoQualityScore,
} from './engine/recommendation';
import {
  buildPhotoItemsFromCandidates,
  summarizeRawPoolStats,
  type RawFileCandidate,
} from './engine/fileImport';
import { generateSampleAssetPool } from './engine/sampleGenerator';
import { getRawCompanion } from './utils/formatters';
import { isHeicExtension, usePlatformInfo } from './utils/platformUtils';
import {
  clearSessionDb,
  hydratePersistedPhotos,
  loadSessionFromDb,
  saveSessionToDb,
} from './engine/sessionDb';
import { TopStepper } from './components/TopStepper';
import { ShortcutModal } from './components/ShortcutModal';
import { LightboxPreviewModal } from './components/LightboxPreviewModal';
import { Stage1Import } from './components/Stage1Import';
import {
  Stage2Review,
  type ManualRefreshResult,
  type RowQuickAction,
  type TargetKeepPreset,
} from './components/Stage2Review';
import { ArenaModal, type CompareSession } from './components/ArenaModal';
import { ClientListModal } from './components/ClientListModal';
import { Stage3Results } from './components/Stage3Results';
import { AiAssistantDrawer } from './components/AiAssistantDrawer';
import {
  aiCritiquePhoto,
  aiJudgeGroup,
  aiSearchPhotos,
  clearAiThumbCache,
} from './engine/aiService';
import type {
  AiBatchProgress,
  AiGroupJudgeResult,
  AiPhotoCritiqueResult,
  AiPhotoEvaluation,
  AiSearchFilterState,
  AiStylePresetId,
} from './types/ai';

function captureOverridesMap(photos: PhotoItem[]): Record<string, PhotoDecision | undefined> {
  const map: Record<string, PhotoDecision | undefined> = {};
  for (const p of photos) {
    if (p.manualOverride) map[p.id] = p.manualOverride;
  }
  return map;
}

function captureClientPickedMap(photos: PhotoItem[]): Record<string, boolean | undefined> {
  const map: Record<string, boolean | undefined> = {};
  for (const p of photos) {
    if (p.clientPicked) map[p.id] = true;
  }
  return map;
}

interface CachedAssetAnalysis {
  exif?: ExifData;
  timestamp?: number;
  metrics?: PhotoMetrics;
  defects?: DefectType[];
  thumbUrl?: string;
  previewUrl?: string;
  rawPreviewUrl?: string;
  rawPreviewExtracted?: boolean;
  rawPreviewStatus?: RawPreviewStatus;
  decodeUnsupportedReason?: string;
}

export default function App() {
  const platform = usePlatformInfo();
  const [stage, setStage] = useState<Stage>(1);
  const [maxReachedStage, setMaxReachedStage] = useState<Stage>(1);
  const [settings, setSettings] = useState<CullSettings>(DEFAULT_SETTINGS);
  const [rawAssetPool, setRawAssetPool] = useState<RawFileCandidate[]>([]);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [groups, setGroups] = useState<PhotoGroup[]>([]);
  const [targetKeepCount, setTargetKeepCount] = useState<number>(0);
  const [pendingTargetKeepCount, setPendingTargetKeepCount] = useState<number>(0);
  const [pendingTargetPreset, setPendingTargetPreset] = useState<TargetKeepPreset>('bestPerGroup');
  const [hasPendingTargetRefresh, setHasPendingTargetRefresh] = useState<boolean>(false);
  const [undoStack, setUndoStack] = useState<ReviewUndoSnapshot[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [directoryHandle, setDirectoryHandle] = useState<FileSystemDirectoryHandle | null>(null);

  const [savedSession, setSavedSession] = useState<PersistedSession | null>(null);
  const [generatingSample, setGeneratingSample] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [batchDecodingRaw, setBatchDecodingRaw] = useState(false);
  const [shortcutModalOpen, setShortcutModalOpen] = useState(false);

  // Instant Hover Loupe state
  const [loupePhotoId, setLoupePhotoId] = useState<string | null>(null);
  const [loupeOrder, setLoupeOrder] = useState<string[]>([]);

  // On-Demand Dual-Mode Compare Modal state (A/B Arena PK & 2-4 Multi-Grid Compare)
  const [compareSession, setCompareSession] = useState<CompareSession | null>(null);

  // Client Pick List Smart Matcher Modal state
  const [clientMatcherOpen, setClientMatcherOpen] = useState(false);

  // On-demand Gemini AI Assistant state (100% opt-in; never auto-runs)
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiPreset, setAiPreset] = useState<AiStylePresetId>('general');
  const [aiPreference, setAiPreference] = useState<string>('');
  const [aiGroupResults, setAiGroupResults] = useState<Record<string, AiGroupJudgeResult>>({});
  const [aiJudgingGroupIds, setAiJudgingGroupIds] = useState<Record<string, boolean>>({});
  const [aiGroupErrors, setAiGroupErrors] = useState<Record<string, string>>({});
  const [aiCritiquesByPhotoId, setAiCritiquesByPhotoId] = useState<
    Record<string, AiPhotoCritiqueResult>
  >({});
  const [aiCritiqueLoadingById, setAiCritiqueLoadingById] = useState<Record<string, boolean>>({});
  const [aiCritiqueErrorById, setAiCritiqueErrorById] = useState<Record<string, string>>({});
  const [aiBatchProgress, setAiBatchProgress] = useState<AiBatchProgress>({
    active: false,
    current: 0,
    total: 0,
    currentGroupLabel: '',
    completedGroups: 0,
    failedGroups: 0,
  });
  const [aiSearchFilter, setAiSearchFilter] = useState<AiSearchFilterState | null>(null);
  const [aiSearching, setAiSearching] = useState(false);
  const [aiSearchBatchInfo, setAiSearchBatchInfo] = useState<string | null>(null);
  const [aiSearchError, setAiSearchError] = useState<string | null>(null);

  const [scanStats, setScanStats] = useState<ScanStats>({
    total: 0,
    processed: 0,
    currentFile: '',
    speedPerSec: 0,
    etaSec: 0,
    defectsFound: 0,
    rawPairedCount: 0,
    recentThumbIds: [],
  });

  const scanAbortRef = useRef<{ aborted: boolean }>({ aborted: false });
  const aiBatchAbortRef = useRef<AbortController | null>(null);
  const aiSearchAbortRef = useRef<AbortController | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const analysisCacheRef = useRef<Map<string, CachedAssetAnalysis>>(new Map());

  const rawPoolStats = useMemo(() => summarizeRawPoolStats(rawAssetPool), [rawAssetPool]);

  const photosById = useMemo(() => {
    const map: Record<string, PhotoItem> = {};
    for (const p of photos) map[p.id] = p;
    return map;
  }, [photos]);

  const groupsById = useMemo(() => {
    const map: Record<string, PhotoGroup> = {};
    for (const g of groups) map[g.id] = g;
    return map;
  }, [groups]);

  // Unified per-photo AI evaluation lookup shared across Stage 2 cards, Arena & Loupe
  const aiEvalByPhotoId = useMemo(() => {
    const map: Record<string, AiPhotoEvaluation> = {};
    const orderedResults = Object.values(aiGroupResults).sort(
      (a, b) => a.evaluatedAt - b.evaluatedAt
    );
    for (const res of orderedResults) {
      for (const ev of res.evaluations) {
        map[ev.photoId] = ev;
      }
    }
    return map;
  }, [aiGroupResults]);

  const keptCount = useMemo(
    () => photos.filter((p) => getEffectiveDecision(p) === 'keep').length,
    [photos]
  );

  const manualOverrideCount = useMemo(
    () => photos.filter((p) => Boolean(p.manualOverride)).length,
    [photos]
  );

  const loupePhoto = loupePhotoId ? photosById[loupePhotoId] ?? null : null;
  const loupeIdx = loupePhotoId ? loupeOrder.indexOf(loupePhotoId) : -1;
  const modalActive = Boolean(
    shortcutModalOpen || loupePhoto || compareSession || clientMatcherOpen || aiDrawerOpen
  );

  const revokeTrackedUrls = useCallback(() => {
    for (const url of objectUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already revoked URLs
      }
    }
    objectUrlsRef.current = [];
    analysisCacheRef.current.clear();
  }, []);

  // Load saved IndexedDB session on mount
  useEffect(() => {
    let active = true;
    loadSessionFromDb().then((session) => {
      if (active && session && session.photos.length > 0) {
        setSavedSession(session);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Global '?' shortcut listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (clientMatcherOpen || loupePhoto || compareSession || aiDrawerOpen) return;

      if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
        e.preventDefault();
        setShortcutModalOpen((open) => !open);
      } else if (e.key === 'Escape' && shortcutModalOpen) {
        e.preventDefault();
        setShortcutModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [aiDrawerOpen, clientMatcherOpen, compareSession, loupePhoto, shortcutModalOpen]);

  // Debounced auto-save to IndexedDB during Stage 2 & 3
  useEffect(() => {
    if (stage < 2 || photos.length === 0 || isScanning) return;
    const timer = window.setTimeout(() => {
      saveSessionToDb({
        stage,
        sourceLabel,
        settings,
        targetKeepCount,
        photos,
        groups,
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [stage, sourceLabel, settings, targetKeepCount, photos, groups, isScanning]);

  const pushUndoSnapshot = useCallback(
    (label: string, currentPhotos = photos, currentTarget = targetKeepCount) => {
      const snap: ReviewUndoSnapshot = {
        targetKeepCount: currentTarget,
        overrides: captureOverridesMap(currentPhotos),
        clientPickedMap: captureClientPickedMap(currentPhotos),
        label,
      };
      setUndoStack((prev) => [...prev.slice(-79), snap]);
    },
    [photos, targetKeepCount]
  );

  const resetAiSessionState = useCallback(() => {
    aiBatchAbortRef.current?.abort();
    aiBatchAbortRef.current = null;
    aiSearchAbortRef.current?.abort();
    aiSearchAbortRef.current = null;
    clearAiThumbCache();
    setAiDrawerOpen(false);
    setAiGroupResults({});
    setAiJudgingGroupIds({});
    setAiGroupErrors({});
    setAiCritiquesByPhotoId({});
    setAiCritiqueLoadingById({});
    setAiCritiqueErrorById({});
    setAiBatchProgress({
      active: false,
      current: 0,
      total: 0,
      currentGroupLabel: '',
      completedGroups: 0,
      failedGroups: 0,
    });
    setAiSearchFilter(null);
    setAiSearching(false);
    setAiSearchBatchInfo(null);
    setAiSearchError(null);
  }, []);

  // Step 1 Inline Async Scanning Pipeline -> Auto-compute Recommendations -> Auto-enter Step 2!
  // ZERO-RAW-READ GUARANTEE: Never reads RAW file bytes during scan (neither paired RAWs nor pure RAWs).
  const runLocalScanPipeline = useCallback(
    async (
      initialPhotos: PhotoItem[],
      activeSettings: CullSettings,
      label: string,
      dirHandle: FileSystemDirectoryHandle | null
    ) => {
      scanAbortRef.current.aborted = true;
      const abortToken = { aborted: false };
      scanAbortRef.current = abortToken;

      resetAiSessionState();
      setDirectoryHandle(dirHandle);
      setSourceLabel(label);
      setPhotos(initialPhotos);
      setGroups([]);
      setUndoStack([]);
      setLoupePhotoId(null);
      setCompareSession(null);
      setClientMatcherOpen(false);
      setStage(1);
      setIsScanning(true);

      const rawPairedInitial = initialPhotos.filter((p) =>
        p.companions.some((c) => c.kind === 'raw')
      ).length;

      setScanStats({
        total: initialPhotos.length,
        processed: 0,
        currentFile: initialPhotos[0]?.name ?? '',
        speedPerSec: 0,
        etaSec: 0,
        defectsFound: 0,
        rawPairedCount: rawPairedInitial,
        recentThumbIds: [],
      });

      const working = initialPhotos.slice();
      const startedAt = performance.now();
      let defectsFound = 0;
      let processedCount = 0;
      const recentThumbIds: string[] = [];

      const concurrency = Math.max(1, platform.scanConcurrency);
      const thumbMaxEdge = platform.thumbMaxEdge;
      const memoryShield = platform.isMobileMemoryConstrained;
      let nextIndex = 0;

      const processOne = async (idx: number) => {
        if (abortToken.aborted) return;
        const item = { ...working[idx] };
        const cacheKey = item.relativePath.toLowerCase();

        // CRITICAL: Never read RAW file bytes during scanning! Pure RAW cards render instantly
        // and decode embedded JPEG previews strictly on-demand when clicked.
        if (!item.isRawOnly) {
          const analysisSource: Blob | string | null = item.file ?? item.previewUrl ?? null;

          if (!item.isSample && item.file && (item.ext === 'jpg' || item.ext === 'jpeg')) {
            try {
              const sliceBuf = await item.file.slice(0, 262144).arrayBuffer();
              const parsedExif = parseExifFromBuffer(sliceBuf);
              item.exif = { ...item.exif, ...parsedExif };
              if (parsedExif.dateTimeOriginal) {
                item.timestamp = parsedExif.dateTimeOriginal;
              }
            } catch {
              // Keep lastModified fallback
            }
          }

          if (analysisSource) {
            try {
              const cv = await analyzePhotoImage(analysisSource, { thumbMaxEdge });
              item.metrics = cv.metrics;
              item.thumbUrl = cv.thumbUrl;
              item.decodeUnsupportedReason = undefined;
              if (!item.exif.width) item.exif.width = cv.width;
              if (!item.exif.height) item.exif.height = cv.height;
              item.defects = evaluatePhotoDefects(cv.metrics, activeSettings);
            } catch {
              item.defects = [];
              if (isHeicExtension(item.ext)) {
                item.decodeUnsupportedReason =
                  '当前浏览器内核暂不支持直接解码 HEIC/HEIF 像素（Safari/iOS/macOS 原生支持）。本卡片仍可正常保留/跳过、导出 XMP 星标或无损归档。';
                if (item.previewUrl) {
                  try {
                    URL.revokeObjectURL(item.previewUrl);
                  } catch {
                    // ignore
                  }
                  item.previewUrl = '';
                }
              }
            }
          }

          // Mobile Memory Shield: keep lightweight card thumbnail only; full-res ObjectURL is created lazily in Loupe/Compare
          if (memoryShield && !item.isSample && item.file && item.previewUrl) {
            try {
              URL.revokeObjectURL(item.previewUrl);
            } catch {
              // ignore
            }
            item.previewUrl = '';
          }

          // Cache analyzed visual asset for instant Stage 2 format-mode hot-switching
          analysisCacheRef.current.set(cacheKey, {
            exif: { ...item.exif },
            timestamp: item.timestamp,
            metrics: item.metrics,
            defects: item.defects.slice(),
            thumbUrl: item.thumbUrl,
            previewUrl: item.previewUrl,
            decodeUnsupportedReason: item.decodeUnsupportedReason,
          });
        } else {
          // Pure RAW: instant zero-read placeholder card
          item.rawPreviewExtracted = false;
          item.rawPreviewStatus = 'idle';
          item.defects = [];
        }

        if (abortToken.aborted) return;

        if (item.defects.length > 0) defectsFound++;
        working[idx] = item;
        processedCount++;

        recentThumbIds.unshift(item.id);
        if (recentThumbIds.length > 8) recentThumbIds.pop();

        const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
        const speedPerSec = processedCount / elapsedSec;
        const etaSec = (working.length - processedCount) / Math.max(0.1, speedPerSec);

        setPhotos(working.slice());
        setScanStats({
          total: working.length,
          processed: processedCount,
          currentFile: item.name,
          speedPerSec,
          etaSec,
          defectsFound,
          rawPairedCount: rawPairedInitial,
          recentThumbIds: recentThumbIds.slice(),
        });

        await new Promise((resolve) => setTimeout(resolve, 0));
      };

      const workers = Array.from({ length: Math.min(concurrency, Math.max(1, working.length)) }, async () => {
        while (!abortToken.aborted) {
          const currentIdx = nextIndex++;
          if (currentIdx >= working.length) break;
          await processOne(currentIdx);
        }
      });

      await Promise.all(workers);

      if (abortToken.aborted) return;

      // Sort chronologically, build Moment Rows, compute quality scores & default best-per-group recommendations
      working.sort((a, b) => a.timestamp - b.timestamp || a.name.localeCompare(b.name));
      const momentGroups = buildMomentGroups(working, activeSettings);
      const defaultTarget = computeDefaultTargetCount(momentGroups);
      const recommendedPhotos = applyEngineRecommendations(
        working,
        momentGroups,
        defaultTarget,
        activeSettings.analysisMode
      );

      setPhotos(recommendedPhotos);
      setGroups(momentGroups);
      setTargetKeepCount(defaultTarget);
      setPendingTargetKeepCount(defaultTarget);
      setPendingTargetPreset('bestPerGroup');
      setHasPendingTargetRefresh(false);
      setIsScanning(false);
      setStage(2);
      setMaxReachedStage(2);
    },
    [
      platform.isMobileMemoryConstrained,
      platform.scanConcurrency,
      platform.thumbMaxEdge,
      resetAiSessionState,
    ]
  );

  // Stage 1 Handlers
  const handleImportCandidates = useCallback(
    ({
      candidates,
      sourceLabel: label,
      dirHandle,
    }: {
      candidates: RawFileCandidate[];
      sourceLabel: string;
      dirHandle?: FileSystemDirectoryHandle;
    }) => {
      revokeTrackedUrls();
      setRawAssetPool(candidates);
      const built = buildPhotoItemsFromCandidates(candidates, {
        formatMode: settings.formatMode,
        crossSubdirPairing: settings.crossSubdirPairing,
        deferPreviewUrl: platform.isMobileMemoryConstrained,
      });
      for (const p of built) {
        if (p.previewUrl) objectUrlsRef.current.push(p.previewUrl);
      }
      if (candidates.length === 0) return;
      runLocalScanPipeline(built, settings, label, dirHandle ?? null);
    },
    [platform.isMobileMemoryConstrained, revokeTrackedUrls, runLocalScanPipeline, settings]
  );

  const handleStartSampleGallery = useCallback(async () => {
    setGeneratingSample(true);
    try {
      revokeTrackedUrls();
      const pool = await generateSampleAssetPool();
      setRawAssetPool(pool);
      const samples = buildPhotoItemsFromCandidates(pool, {
        formatMode: settings.formatMode,
        crossSubdirPairing: settings.crossSubdirPairing,
        deferPreviewUrl: platform.isMobileMemoryConstrained,
      });
      for (const p of samples) {
        if (p.previewUrl) objectUrlsRef.current.push(p.previewUrl);
      }
      await runLocalScanPipeline(samples, settings, '混合示例图库 (JPG+RAW / 纯JPG / 纯RAW)', null);
    } finally {
      setGeneratingSample(false);
    }
  }, [platform.isMobileMemoryConstrained, revokeTrackedUrls, runLocalScanPipeline, settings]);

  const handleRestoreSession = useCallback(() => {
    if (!savedSession) return;
    revokeTrackedUrls();
    resetAiSessionState();
    setRawAssetPool([]);
    const hydrated = hydratePersistedPhotos(savedSession.photos);
    setPhotos(hydrated);
    setGroups(savedSession.groups);
    setTargetKeepCount(savedSession.targetKeepCount);
    setPendingTargetKeepCount(savedSession.targetKeepCount);
    setPendingTargetPreset('custom');
    setHasPendingTargetRefresh(false);
    setUndoStack([]);
    setSettings({ ...DEFAULT_SETTINGS, ...savedSession.settings });
    setSourceLabel(`${savedSession.sourceLabel} (已恢复)`);
    setDirectoryHandle(null);
    const targetStage: Stage = savedSession.stage === 3 ? 3 : 2;
    setStage(targetStage);
    setMaxReachedStage(targetStage);
  }, [resetAiSessionState, revokeTrackedUrls, savedSession]);

  const handleClearSavedSession = useCallback(async () => {
    await clearSessionDb();
    setSavedSession(null);
  }, []);

  const handleCancelScan = useCallback(() => {
    scanAbortRef.current.aborted = true;
    setIsScanning(false);
    setStage(1);
  }, []);

  // Stage 2: Instant 4-way FormatMode Hot-Switch using in-memory Raw Asset Pool
  const handleChangeFormatModeInReview = useCallback(
    async (nextMode: FormatMode) => {
      if (rawAssetPool.length === 0) {
        setSettings((prev) => ({ ...prev, formatMode: nextMode }));
        return;
      }

      const nextSettings: CullSettings = { ...settings, formatMode: nextMode };
      setSettings(nextSettings);

      // Preserve existing user manual decisions & client picks by exact path and baseName
      const overrideByRel = new Map<string, PhotoDecision>();
      const overrideByBase = new Map<string, PhotoDecision>();
      const clientByRel = new Map<string, boolean>();
      const clientByBase = new Map<string, boolean>();

      for (const p of photos) {
        const relKey = p.relativePath.toLowerCase();
        const baseKey = p.baseName.toLowerCase();
        if (p.manualOverride) {
          overrideByRel.set(relKey, p.manualOverride);
          if (!overrideByBase.has(baseKey)) overrideByBase.set(baseKey, p.manualOverride);
          for (const c of p.companions) {
            if (c.kind === 'raw') {
              overrideByRel.set(c.relativePath.toLowerCase(), p.manualOverride);
            }
          }
        }
        if (p.clientPicked) {
          clientByRel.set(relKey, true);
          clientByBase.set(baseKey, true);
          for (const c of p.companions) {
            if (c.kind === 'raw') {
              clientByRel.set(c.relativePath.toLowerCase(), true);
            }
          }
        }
      }

      const rebuilt = buildPhotoItemsFromCandidates(rawAssetPool, {
        formatMode: nextMode,
        crossSubdirPairing: nextSettings.crossSubdirPairing,
        deferPreviewUrl: platform.isMobileMemoryConstrained,
      });

      const uncachedVisualIndices: number[] = [];

      const hydrated = rebuilt.map((item, idx) => {
        const relKey = item.relativePath.toLowerCase();
        const baseKey = item.baseName.toLowerCase();
        const cached = analysisCacheRef.current.get(relKey);

        let nextItem: PhotoItem = { ...item };

        if (cached) {
          // Reuse cached URL & CV metrics to avoid redundant disk reads
          if (cached.previewUrl && nextItem.previewUrl && nextItem.previewUrl !== cached.previewUrl) {
            try {
              URL.revokeObjectURL(nextItem.previewUrl);
            } catch {
              // ignore
            }
          }
          nextItem = {
            ...nextItem,
            exif: cached.exif ? { ...nextItem.exif, ...cached.exif } : nextItem.exif,
            timestamp: cached.timestamp ?? nextItem.timestamp,
            metrics: cached.metrics,
            defects: cached.defects ? cached.defects.slice() : [],
            thumbUrl: cached.thumbUrl ?? nextItem.thumbUrl,
            previewUrl: cached.previewUrl ?? nextItem.previewUrl,
            rawPreviewUrl: cached.rawPreviewUrl ?? nextItem.rawPreviewUrl,
            rawPreviewExtracted: cached.rawPreviewExtracted ?? nextItem.rawPreviewExtracted,
            rawPreviewStatus: cached.rawPreviewStatus ?? nextItem.rawPreviewStatus,
            decodeUnsupportedReason: cached.decodeUnsupportedReason,
          };
        } else {
          if (nextItem.previewUrl) objectUrlsRef.current.push(nextItem.previewUrl);
          if (!nextItem.isRawOnly) {
            uncachedVisualIndices.push(idx);
          }
        }

        // Also check if companion RAW was decoded on-demand earlier
        if (!nextItem.isRawOnly) {
          const rawComp = getRawCompanion(nextItem);
          if (rawComp) {
            const rawCached = analysisCacheRef.current.get(rawComp.relativePath.toLowerCase());
            if (rawCached?.rawPreviewUrl) {
              nextItem.rawPreviewUrl = rawCached.rawPreviewUrl;
              nextItem.rawPreviewStatus = 'decoded';
            } else if (rawCached?.rawPreviewStatus === 'unavailable') {
              nextItem.rawPreviewStatus = 'unavailable';
            }
          }
        }

        const preservedOverride = overrideByRel.get(relKey) ?? overrideByBase.get(baseKey);
        const preservedClient = clientByRel.get(relKey) ?? clientByBase.get(baseKey);
        if (preservedOverride) nextItem.manualOverride = preservedOverride;
        if (preservedClient) nextItem.clientPicked = true;

        return nextItem;
      });

      // Analyze any newly exposed visual JPGs (e.g. if user initially imported in 'raw_only' mode)
      for (const idx of uncachedVisualIndices) {
        const item = hydrated[idx];
        const source: Blob | string | null = item.file ?? item.previewUrl ?? null;
        if (!item.isSample && item.file && (item.ext === 'jpg' || item.ext === 'jpeg')) {
          try {
            const sliceBuf = await item.file.slice(0, 262144).arrayBuffer();
            const parsedExif = parseExifFromBuffer(sliceBuf);
            item.exif = { ...item.exif, ...parsedExif };
            if (parsedExif.dateTimeOriginal) item.timestamp = parsedExif.dateTimeOriginal;
          } catch {
            // ignore
          }
        }
        if (source) {
          try {
            const cv = await analyzePhotoImage(source, { thumbMaxEdge: platform.thumbMaxEdge });
            item.metrics = cv.metrics;
            item.thumbUrl = cv.thumbUrl;
            item.decodeUnsupportedReason = undefined;
            if (!item.exif.width) item.exif.width = cv.width;
            if (!item.exif.height) item.exif.height = cv.height;
            item.defects = evaluatePhotoDefects(cv.metrics, nextSettings);
          } catch {
            item.defects = [];
            if (isHeicExtension(item.ext)) {
              item.decodeUnsupportedReason =
                '当前浏览器内核暂不支持直接解码 HEIC/HEIF 像素（Safari/iOS/macOS 原生支持）。本卡片仍可正常保留/跳过、导出 XMP 星标或无损归档。';
            }
          }
        }
        analysisCacheRef.current.set(item.relativePath.toLowerCase(), {
          exif: { ...item.exif },
          timestamp: item.timestamp,
          metrics: item.metrics,
          defects: item.defects.slice(),
          thumbUrl: item.thumbUrl,
          previewUrl: item.previewUrl,
          decodeUnsupportedReason: item.decodeUnsupportedReason,
        });
      }

      hydrated.sort((a, b) => a.timestamp - b.timestamp || a.name.localeCompare(b.name));
      const nextGroups = buildMomentGroups(hydrated, nextSettings);
      const nextTarget = computeDefaultTargetCount(nextGroups);
      const recommended = applyEngineRecommendations(
        hydrated,
        nextGroups,
        nextTarget,
        nextSettings.analysisMode
      );

      setPhotos(recommended);
      setGroups(nextGroups);
      setTargetKeepCount(nextTarget);
      setPendingTargetKeepCount(nextTarget);
      setPendingTargetPreset('bestPerGroup');
      setHasPendingTargetRefresh(false);
      setLoupePhotoId(null);
      setCompareSession(null);
      setUndoStack([]);
    },
    [photos, platform.isMobileMemoryConstrained, platform.thumbMaxEdge, rawAssetPool, settings]
  );

  // On-Demand Pure-JS RAW Embedded JPEG Decoder (for Pure RAW cards AND Bundled RAW+JPG in Loupe)
  const handleDecodeRawPreview = useCallback(
    async (photoId: string): Promise<boolean> => {
      const target = photosById[photoId];
      if (!target) return false;

      const rawFile = target.isRawOnly ? target.file : getRawCompanion(target)?.file;
      const rawExt = target.isRawOnly ? target.ext : getRawCompanion(target)?.ext;
      const rawRelKey = (
        target.isRawOnly
          ? target.relativePath
          : getRawCompanion(target)?.relativePath ?? target.relativePath
      ).toLowerCase();

      if (!rawFile) return false;
      if (target.rawPreviewStatus === 'decoding') return false;

      // Return immediately if already decoded
      if (!target.isRawOnly && target.rawPreviewUrl) return true;
      if (target.isRawOnly && (target.previewUrl || target.rawPreviewUrl)) return true;

      setPhotos((prev) =>
        prev.map((p) => (p.id === photoId ? { ...p, rawPreviewStatus: 'decoding' } : p))
      );

      try {
        const embeddedBlob = await extractEmbeddedJpegFromRawFile(rawFile, rawExt);
        if (!embeddedBlob) {
          analysisCacheRef.current.set(rawRelKey, {
            ...(analysisCacheRef.current.get(rawRelKey) ?? {}),
            rawPreviewStatus: 'unavailable',
            rawPreviewExtracted: false,
          });
          setPhotos((prev) =>
            prev.map((p) =>
              p.id === photoId
                ? { ...p, rawPreviewStatus: 'unavailable', rawPreviewExtracted: false }
                : p
            )
          );
          return false;
        }

        const url = URL.createObjectURL(embeddedBlob);
        objectUrlsRef.current.push(url);

        if (target.isRawOnly) {
          // Pure RAW card: parse EXIF & compute CV sharpness/exposure metrics on-demand
          let mergedExif: ExifData = { ...target.exif };
          let nextTimestamp = target.timestamp;
          if (!target.isSample) {
            try {
              const exifBuf = await embeddedBlob.slice(0, 262144).arrayBuffer();
              const parsed = parseExifFromBuffer(exifBuf);
              mergedExif = { ...mergedExif, ...parsed };
              if (parsed.dateTimeOriginal) nextTimestamp = parsed.dateTimeOriginal;
            } catch {
              // ignore
            }
          }

          let nextMetrics = target.metrics;
          let nextThumbUrl = url;
          let nextDefects = target.defects;
          try {
            const cv = await analyzePhotoImage(embeddedBlob);
            nextMetrics = cv.metrics;
            nextThumbUrl = cv.thumbUrl;
            if (!mergedExif.width) mergedExif.width = cv.width;
            if (!mergedExif.height) mergedExif.height = cv.height;
            nextDefects = evaluatePhotoDefects(cv.metrics, settings);
          } catch {
            // Keep previewUrl even if CV fails
          }

          analysisCacheRef.current.set(rawRelKey, {
            exif: mergedExif,
            timestamp: nextTimestamp,
            metrics: nextMetrics,
            defects: nextDefects,
            thumbUrl: nextThumbUrl,
            previewUrl: url,
            rawPreviewUrl: url,
            rawPreviewExtracted: true,
            rawPreviewStatus: 'decoded',
          });

          setPhotos((prev) =>
            prev.map((p) => {
              if (p.id !== photoId) return p;
              const updated: PhotoItem = {
                ...p,
                previewUrl: url,
                rawPreviewUrl: url,
                thumbUrl: nextThumbUrl,
                rawPreviewExtracted: true,
                rawPreviewStatus: 'decoded',
                exif: mergedExif,
                timestamp: nextTimestamp,
                metrics: nextMetrics,
                defects: nextDefects,
              };
              updated.qualityScore = computePhotoQualityScore(updated, settings.analysisMode);
              return updated;
            })
          );
          return true;
        } else {
          // Bundled RAW+JPG card: attach decoded RAW preview alongside JPG for Loupe switching
          analysisCacheRef.current.set(rawRelKey, {
            ...(analysisCacheRef.current.get(rawRelKey) ?? {}),
            rawPreviewUrl: url,
            rawPreviewExtracted: true,
            rawPreviewStatus: 'decoded',
          });

          setPhotos((prev) =>
            prev.map((p) =>
              p.id === photoId
                ? {
                    ...p,
                    rawPreviewUrl: url,
                    rawPreviewExtracted: true,
                    rawPreviewStatus: 'decoded',
                  }
                : p
            )
          );
          return true;
        }
      } catch {
        setPhotos((prev) =>
          prev.map((p) => (p.id === photoId ? { ...p, rawPreviewStatus: 'unavailable' } : p))
        );
        return false;
      }
    },
    [photosById, settings]
  );

  const handleDecodePureRawsBatch = useCallback(
    async (photoIds: string[]) => {
      if (photoIds.length === 0 || batchDecodingRaw) return;
      setBatchDecodingRaw(true);
      try {
        for (const id of photoIds) {
          await handleDecodeRawPreview(id);
          await new Promise((r) => setTimeout(r, 0));
        }
      } finally {
        setBatchDecodingRaw(false);
      }
    },
    [batchDecodingRaw, handleDecodeRawPreview]
  );

  // Stage 2: Staged Target Slider & Presets (NEVER auto-refreshes rows; waits for explicit manual Refresh)
  const handleStageTargetKeepCount = useCallback((nextTarget: number) => {
    setPendingTargetKeepCount(nextTarget);
    setPendingTargetPreset('custom');
    setHasPendingTargetRefresh(true);
  }, []);

  const handleStageTargetPreset = useCallback(
    (preset: 'bestPerGroup' | 'loose50' | 'strict') => {
      const normalCount = groups.filter((g) => !g.isDefectGroup).length;
      const cleanCount = photos.filter((p) => p.defects.length === 0).length;
      let nextTarget = normalCount;
      if (preset === 'loose50') {
        nextTarget = Math.max(1, Math.round(cleanCount * 0.5));
      } else if (preset === 'strict') {
        nextTarget = Math.max(1, Math.round(normalCount * 0.5));
      }
      setPendingTargetKeepCount(nextTarget);
      setPendingTargetPreset(preset);
      setHasPendingTargetRefresh(true);
    },
    [groups, photos]
  );

  // Explicit Manual Refresh button: pushes global Undo, recalculates recommendations (preserving manualOverride), refreshes all rows
  const handleRefreshTargetKeepCount = useCallback((): ManualRefreshResult => {
    const presetLabel =
      pendingTargetPreset === 'bestPerGroup'
        ? '每组最佳'
        : pendingTargetPreset === 'loose50'
        ? '宽松 50%'
        : pendingTargetPreset === 'strict'
        ? '严格精选'
        : `目标 ${pendingTargetKeepCount} 张`;

    pushUndoSnapshot(`手动刷新目标保留 (${presetLabel})`);
    const recommended = applyEngineRecommendations(
      photos,
      groups,
      pendingTargetKeepCount,
      settings.analysisMode
    );
    setTargetKeepCount(pendingTargetKeepCount);
    setPhotos(recommended);
    setHasPendingTargetRefresh(false);

    const keepCount = recommended.filter((p) => getEffectiveDecision(p) === 'keep').length;
    const totalCount = recommended.length;
    const ratio = totalCount > 0 ? Math.round((keepCount / totalCount) * 100) : 0;
    const manualLockedCount = recommended.filter((p) => Boolean(p.manualOverride)).length;

    return {
      rowCount: groups.length,
      keepCount,
      totalCount,
      ratio,
      manualLockedCount,
    };
  }, [
    groups,
    pendingTargetKeepCount,
    pendingTargetPreset,
    photos,
    pushUndoSnapshot,
    settings.analysisMode,
  ]);

  const handleResetManualOverrides = useCallback(() => {
    pushUndoSnapshot('重置手动调整');
    setPhotos((prev) => {
      const cleared = prev.map((p) => ({ ...p, manualOverride: undefined }));
      return applyEngineRecommendations(cleared, groups, targetKeepCount, settings.analysisMode);
    });
    setPendingTargetKeepCount(targetKeepCount);
    setHasPendingTargetRefresh(false);
  }, [groups, pushUndoSnapshot, settings.analysisMode, targetKeepCount]);

  // Single photo click / Loupe K toggle -> writes manualOverride
  const handleTogglePhotoDecision = useCallback(
    (photoId: string) => {
      pushUndoSnapshot('切换单图保留/跳过');
      setPhotos((prev) =>
        prev.map((p) => {
          if (p.id !== photoId) return p;
          const nextDecision: PhotoDecision =
            getEffectiveDecision(p) === 'keep' ? 'skip' : 'keep';
          return {
            ...p,
            manualOverride: nextDecision,
            triageRejected: p.defects.length > 0 && nextDecision === 'skip',
            finalStatus: nextDecision === 'keep' ? 'winner' : 'loser',
          };
        })
      );
    },
    [pushUndoSnapshot]
  );

  // Moment Row Quick Actions (整行移出 X / 整行选入 A / 只留最佳)
  const handleRowAction = useCallback(
    (groupId: string, action: RowQuickAction) => {
      const g = groupsById[groupId];
      if (!g) return;
      const idSet = new Set(g.photoIds);
      pushUndoSnapshot(
        action === 'reject_row'
          ? '整行移出'
          : action === 'keep_row'
          ? '整行选入'
          : '只留本行最佳'
      );

      setPhotos((prev) =>
        prev.map((p) => {
          if (!idSet.has(p.id)) return p;
          let nextDec: PhotoDecision = 'skip';
          if (action === 'keep_row') nextDec = 'keep';
          else if (action === 'reject_row') nextDec = 'skip';
          else if (action === 'only_best') nextDec = p.isGroupBest ? 'keep' : 'skip';

          return {
            ...p,
            manualOverride: nextDec,
            triageRejected: p.defects.length > 0 && nextDec === 'skip',
            finalStatus: nextDec === 'keep' ? 'winner' : 'loser',
          };
        })
      );
    },
    [groupsById, pushUndoSnapshot]
  );

  // Recall all defect photos at once
  const handleRecallAllDefects = useCallback(() => {
    pushUndoSnapshot('全部召回废片');
    setPhotos((prev) =>
      prev.map((p) => {
        if (p.defects.length === 0) return p;
        return {
          ...p,
          manualOverride: 'keep',
          triageRejected: false,
          finalStatus: 'winner',
        };
      })
    );
  }, [pushUndoSnapshot]);

  // Grouping Popover live parameter recalculation
  const recomputeMomentGroups = useCallback(
    (nextSettings: CullSettings) => {
      const nextGroups = buildMomentGroups(photos, nextSettings);
      const nextPhotos = applyEngineRecommendations(
        photos,
        nextGroups,
        targetKeepCount,
        nextSettings.analysisMode
      );
      setGroups(nextGroups);
      setPhotos(nextPhotos);
    },
    [photos, targetKeepCount]
  );

  const handleUpdateGrouping = useCallback(
    (partial: Partial<CullSettings>) => {
      const nextSettings = { ...settings, ...partial };
      setSettings(nextSettings);
      recomputeMomentGroups(nextSettings);
    },
    [recomputeMomentGroups, settings]
  );

  // Dual-Mode Arena / Multi-Photo Compare Modal completion -> write back decisions as manualOverride
  const handleCompareComplete = useCallback(
    (label: string, decisions: Record<string, PhotoDecision>) => {
      pushUndoSnapshot(label);
      setPhotos((prev) =>
        prev.map((p) => {
          const dec = decisions[p.id];
          if (!dec) return p;
          return {
            ...p,
            manualOverride: dec,
            triageRejected: p.defects.length > 0 && dec === 'skip',
            finalStatus: dec === 'keep' ? 'winner' : 'loser',
          };
        })
      );
      setCompareSession(null);
    },
    [pushUndoSnapshot]
  );

  // Client Pick List Smart Matcher Apply (replace or append, 100% Undoable!)
  const handleApplyClientPicks = useCallback(
    (matchedIds: string[], mode: 'replace' | 'append') => {
      if (matchedIds.length === 0) return;
      const pickSet = new Set(matchedIds);
      pushUndoSnapshot(
        mode === 'replace'
          ? `仅保留客户清单 (${matchedIds.length} 张)`
          : `追加客户选片 (${matchedIds.length} 张)`
      );
      setPhotos((prev) =>
        prev.map((p) => {
          if (pickSet.has(p.id)) {
            return {
              ...p,
              manualOverride: 'keep',
              clientPicked: true,
              triageRejected: false,
              finalStatus: 'winner',
            };
          }
          if (mode === 'replace') {
            return {
              ...p,
              manualOverride: 'skip',
              clientPicked: false,
              triageRejected: p.defects.length > 0,
              finalStatus: 'loser',
            };
          }
          return p;
        })
      );
    },
    [pushUndoSnapshot]
  );

  // Manual Focus Pinning in Loupe & Compare Modal
  const handleAddManualPin = useCallback((photoId: string, pin: ManualFocusPin) => {
    setPhotos((prev) =>
      prev.map((p) => {
        if (p.id !== photoId) return p;
        return {
          ...p,
          manualFocusPins: [...(p.manualFocusPins ?? []), pin],
        };
      })
    );
  }, []);

  const handleRemoveManualPin = useCallback((photoId: string, pinId: string) => {
    setPhotos((prev) =>
      prev.map((p) => {
        if (p.id !== photoId) return p;
        return {
          ...p,
          manualFocusPins: (p.manualFocusPins ?? []).filter((pin) => pin.id !== pinId),
        };
      })
    );
  }, []);

  // --- On-Demand Gemini AI Visual Selection Handlers ---

  const runJudgeForIdList = useCallback(
    async (
      targetId: string,
      groupLabel: string,
      photoIds: string[],
      signal?: AbortSignal
    ): Promise<AiGroupJudgeResult | null> => {
      const targetPhotos = photoIds
        .map((id) => photosById[id])
        .filter((p): p is PhotoItem => Boolean(p));
      if (targetPhotos.length === 0) return null;

      setAiJudgingGroupIds((prev) => ({ ...prev, [targetId]: true }));
      setAiGroupErrors((prev) => {
        if (!(targetId in prev)) return prev;
        const next = { ...prev };
        delete next[targetId];
        return next;
      });

      try {
        const result = await aiJudgeGroup({
          groupId: targetId,
          groupLabel,
          photos: targetPhotos,
          preset: aiPreset,
          preference: aiPreference,
          signal,
        });
        setAiGroupResults((prev) => ({ ...prev, [targetId]: result }));
        return result;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return null;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'AI 视觉评片失败，请稍后重试（本地选片不受影响）。';
        setAiGroupErrors((prev) => ({ ...prev, [targetId]: msg }));
        throw err;
      } finally {
        setAiJudgingGroupIds((prev) => {
          const next = { ...prev };
          delete next[targetId];
          return next;
        });
      }
    },
    [aiPreference, aiPreset, photosById]
  );

  const handleJudgeGroup = useCallback(
    async (groupId: string) => {
      const g = groupsById[groupId];
      if (!g) return;
      try {
        await runJudgeForIdList(
          g.id,
          g.isDefectGroup ? '疑似废片组' : g.label || `瞬间 #${g.index}`,
          g.photoIds
        );
      } catch {
        // Error already stored in aiGroupErrors[groupId]
      }
    },
    [groupsById, runJudgeForIdList]
  );

  const handleJudgeCompareSession = useCallback(
    async (session: CompareSession) => {
      try {
        await runJudgeForIdList(session.id, session.title, session.photoIds);
      } catch {
        // Error stored in aiGroupErrors[session.id]
      }
    },
    [runJudgeForIdList]
  );

  const handleDismissGroupAiError = useCallback((groupId: string) => {
    setAiGroupErrors((prev) => {
      const next = { ...prev };
      delete next[groupId];
      return next;
    });
  }, []);

  const handleAdoptGroupAiWinner = useCallback(
    (groupId: string, bestPhotoId: string) => {
      const g = groupsById[groupId];
      if (!g) return;
      const idSet = new Set(g.photoIds);
      pushUndoSnapshot(`采纳 AI 推荐 (${g.label || `瞬间 #${g.index}`})`);
      setPhotos((prev) =>
        prev.map((p) => {
          if (!idSet.has(p.id)) return p;
          const nextDec: PhotoDecision = p.id === bestPhotoId ? 'keep' : 'skip';
          return {
            ...p,
            manualOverride: nextDec,
            triageRejected: p.defects.length > 0 && nextDec === 'skip',
            finalStatus: nextDec === 'keep' ? 'winner' : 'loser',
          };
        })
      );
    },
    [groupsById, pushUndoSnapshot]
  );

  const handleAdoptCompareAiWinner = useCallback(
    (session: CompareSession, bestPhotoId: string) => {
      const decisions: Record<string, PhotoDecision> = {};
      for (const id of session.photoIds) {
        decisions[id] = id === bestPhotoId ? 'keep' : 'skip';
      }
      handleCompareComplete(`采纳 AI 裁判推荐 (${session.title})`, decisions);
    },
    [handleCompareComplete]
  );

  const handleStartBatchAiJudge = useCallback(async () => {
    if (groups.length === 0) return;

    // Prefer judging remaining un-evaluated groups first; if all evaluated, re-judge all
    const pendingGroups = groups.filter((g) => !aiGroupResults[g.id]);
    const queue = pendingGroups.length > 0 ? pendingGroups : groups;

    aiBatchAbortRef.current?.abort();
    const controller = new AbortController();
    aiBatchAbortRef.current = controller;

    setAiBatchProgress({
      active: true,
      current: 0,
      total: queue.length,
      currentGroupLabel: queue[0]?.label || `瞬间 #${queue[0]?.index ?? 1}`,
      completedGroups: 0,
      failedGroups: 0,
      error: undefined,
    });

    let completed = 0;
    let failed = 0;
    let lastError: string | undefined;

    for (let i = 0; i < queue.length; i++) {
      if (controller.signal.aborted) break;
      const g = queue[i];
      const label = g.isDefectGroup ? '疑似废片' : g.label || `瞬间 #${g.index}`;

      setAiBatchProgress({
        active: true,
        current: i,
        total: queue.length,
        currentGroupLabel: label,
        completedGroups: completed,
        failedGroups: failed,
        error: lastError,
      });

      try {
        const res = await runJudgeForIdList(g.id, label, g.photoIds, controller.signal);
        if (res) completed++;
      } catch (err) {
        failed++;
        const msg = err instanceof Error ? err.message : '批量评片过程中出现异常';
        lastError = msg;
        // Stop immediately on missing key or rate limit so we don't spam failing calls
        if (
          err &&
          typeof err === 'object' &&
          'code' in err &&
          ((err as { code?: string }).code === 'KEY_NOT_CONFIGURED' ||
            (err as { code?: string }).code === 'RATE_LIMITED' ||
            (err as { code?: string }).code === 'AUTH_ERROR')
        ) {
          break;
        }
      }
    }

    setAiBatchProgress({
      active: false,
      current: completed + failed,
      total: queue.length,
      currentGroupLabel: '',
      completedGroups: completed,
      failedGroups: failed,
      error: lastError,
    });
  }, [aiGroupResults, groups, runJudgeForIdList]);

  const handleStopBatchAiJudge = useCallback(() => {
    aiBatchAbortRef.current?.abort();
    setAiBatchProgress((prev) => ({
      ...prev,
      active: false,
      currentGroupLabel: '',
    }));
  }, []);

  const handleApplyAllAiRecommendations = useCallback(
    (preserveManualOverrides: boolean) => {
      const evaluatedGroups = groups.filter((g) => Boolean(aiGroupResults[g.id]));
      if (evaluatedGroups.length === 0) return;

      const decisionByPhotoId = new Map<string, PhotoDecision>();
      for (const g of evaluatedGroups) {
        const res = aiGroupResults[g.id];
        if (!res) continue;
        for (const pid of g.photoIds) {
          decisionByPhotoId.set(pid, pid === res.bestPhotoId ? 'keep' : 'skip');
        }
      }

      pushUndoSnapshot(`一键应用全部 AI 推荐 (${evaluatedGroups.length} 组)`);
      setPhotos((prev) =>
        prev.map((p) => {
          const aiDec = decisionByPhotoId.get(p.id);
          if (!aiDec) return p;
          if (preserveManualOverrides && p.manualOverride) return p;
          return {
            ...p,
            manualOverride: aiDec,
            triageRejected: p.defects.length > 0 && aiDec === 'skip',
            finalStatus: aiDec === 'keep' ? 'winner' : 'loser',
          };
        })
      );
      setAiDrawerOpen(false);
    },
    [aiGroupResults, groups, pushUndoSnapshot]
  );

  const handleRequestAiCritique = useCallback(
    async (photoId: string) => {
      const photo = photosById[photoId];
      if (!photo) return;
      setAiCritiqueLoadingById((prev) => ({ ...prev, [photoId]: true }));
      setAiCritiqueErrorById((prev) => {
        if (!(photoId in prev)) return prev;
        const next = { ...prev };
        delete next[photoId];
        return next;
      });
      try {
        const res = await aiCritiquePhoto({
          photo,
          preset: aiPreset,
          preference: aiPreference,
        });
        setAiCritiquesByPhotoId((prev) => ({ ...prev, [photoId]: res }));
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : '单图 AI 视觉点评失败，请稍后重试。';
        setAiCritiqueErrorById((prev) => ({ ...prev, [photoId]: msg }));
      } finally {
        setAiCritiqueLoadingById((prev) => {
          const next = { ...prev };
          delete next[photoId];
          return next;
        });
      }
    },
    [aiPreference, aiPreset, photosById]
  );

  const handleRunAiSearch = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      if (!trimmed || photos.length === 0) return;

      aiSearchAbortRef.current?.abort();
      const controller = new AbortController();
      aiSearchAbortRef.current = controller;

      setAiSearching(true);
      setAiSearchError(null);
      setAiSearchBatchInfo(
        photos.length > 24
          ? `正在分批检索（共 ${Math.ceil(photos.length / 24)} 批）...`
          : '正在发送 ≤256px 缩略图进行视觉找片...'
      );

      try {
        const matches = await aiSearchPhotos({
          query: trimmed,
          photos,
          signal: controller.signal,
          onBatchProgress: (done, total) => {
            if (total > 1) {
              setAiSearchBatchInfo(`已完成第 ${done} / ${total} 批语义检索...`);
            }
          },
        });
        if (controller.signal.aborted) return;

        const matchesById: Record<string, (typeof matches)[number]> = {};
        for (const m of matches) matchesById[m.photoId] = m;

        setAiSearchFilter({
          query: trimmed,
          matchesById,
          orderedPhotoIds: matches.map((m) => m.photoId),
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        const msg =
          err instanceof Error ? err.message : 'AI 语义找片失败，请稍后重试。';
        setAiSearchError(msg);
      } finally {
        setAiSearching(false);
        setAiSearchBatchInfo(null);
      }
    },
    [photos]
  );

  const handleCancelAiSearch = useCallback(() => {
    aiSearchAbortRef.current?.abort();
    setAiSearching(false);
    setAiSearchBatchInfo(null);
  }, []);

  const handleClearAiSearch = useCallback(() => {
    setAiSearchFilter(null);
    setAiSearchError(null);
  }, []);

  const handleKeepAllAiSearchMatches = useCallback(() => {
    if (!aiSearchFilter || aiSearchFilter.orderedPhotoIds.length === 0) return;
    const hitSet = new Set(aiSearchFilter.orderedPhotoIds);
    pushUndoSnapshot(`AI 筛选命中全部标为保留 (${hitSet.size} 张)`);
    setPhotos((prev) =>
      prev.map((p) => {
        if (!hitSet.has(p.id)) return p;
        return {
          ...p,
          manualOverride: 'keep',
          triageRejected: false,
          finalStatus: 'winner',
        };
      })
    );
  }, [aiSearchFilter, pushUndoSnapshot]);

  // Global Multi-level Undo (Ctrl/Cmd + Z)
  const handleGlobalUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setTargetKeepCount(last.targetKeepCount);
      setPendingTargetKeepCount(last.targetKeepCount);
      setPendingTargetPreset('custom');
      setHasPendingTargetRefresh(false);
      setPhotos((currPhotos) => {
        const restored = currPhotos.map((p) => ({
          ...p,
          manualOverride: last.overrides[p.id],
          clientPicked: Boolean(last.clientPickedMap?.[p.id]),
        }));
        return applyEngineRecommendations(
          restored,
          groups,
          last.targetKeepCount,
          settings.analysisMode
        );
      });
      return prev.slice(0, -1);
    });
  }, [groups, settings.analysisMode]);

  // Loupe Open & Prev/Next Stepping
  const handleOpenLoupe = useCallback((photoId: string, order: string[]) => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setLoupeOrder(order.length > 0 ? order : [photoId]);
    setLoupePhotoId(photoId);
  }, []);

  const handleLoupeNavigate = useCallback(
    (dir: 'prev' | 'next') => {
      if (!loupePhotoId || loupeOrder.length <= 1) return;
      const idx = loupeOrder.indexOf(loupePhotoId);
      if (idx < 0) return;
      const nextIdx =
        dir === 'next'
          ? (idx + 1) % loupeOrder.length
          : (idx - 1 + loupeOrder.length) % loupeOrder.length;
      setLoupePhotoId(loupeOrder[nextIdx]);
    },
    [loupeOrder, loupePhotoId]
  );

  // Stage Navigation
  const handleProceedExport = useCallback(() => {
    setStage(3);
    setMaxReachedStage(3);
  }, []);

  const handleStartNewRound = useCallback(async () => {
    scanAbortRef.current.aborted = true;
    revokeTrackedUrls();
    resetAiSessionState();
    setRawAssetPool([]);
    setPhotos([]);
    setGroups([]);
    setTargetKeepCount(0);
    setPendingTargetKeepCount(0);
    setPendingTargetPreset('bestPerGroup');
    setHasPendingTargetRefresh(false);
    setUndoStack([]);
    setDirectoryHandle(null);
    setSourceLabel('');
    setLoupePhotoId(null);
    setCompareSession(null);
    setClientMatcherOpen(false);
    setIsScanning(false);
    setStage(1);
    setMaxReachedStage(1);
    const latest = await loadSessionFromDb();
    setSavedSession(latest);
  }, [resetAiSessionState, revokeTrackedUrls]);

  const handleNavigateStage = useCallback(
    (target: Stage) => {
      if (isScanning) return;
      if (target === 1) {
        setStage(1);
        loadSessionFromDb().then((s) => setSavedSession(s));
        return;
      }
      if (target <= maxReachedStage) {
        setStage(target);
      }
    },
    [isScanning, maxReachedStage]
  );

  return (
    <div className="flex min-h-dvh flex-col bg-[#0b0b0d] text-[#f4f4f5]">
      <TopStepper
        stage={stage}
        maxReachedStage={maxReachedStage}
        isScanning={isScanning}
        totalPhotos={photos.length}
        keptCount={keptCount}
        sourceLabel={sourceLabel}
        onNavigateStage={handleNavigateStage}
        onOpenShortcuts={() => setShortcutModalOpen(true)}
      />

      {stage === 1 && (
        <Stage1Import
          settings={settings}
          platform={platform}
          onChangeSettings={setSettings}
          savedSession={savedSession}
          onRestoreSession={handleRestoreSession}
          onClearSavedSession={handleClearSavedSession}
          onImportCandidates={handleImportCandidates}
          onStartSampleGallery={handleStartSampleGallery}
          generatingSample={generatingSample}
          isScanning={isScanning}
          scanStats={scanStats}
          photosById={photosById}
          onCancelScan={handleCancelScan}
        />
      )}

      {stage === 2 && (
        <Stage2Review
          photos={photos}
          photosById={photosById}
          groups={groups}
          settings={settings}
          platform={platform}
          targetKeepCount={targetKeepCount}
          pendingTargetKeepCount={pendingTargetKeepCount}
          pendingTargetPreset={pendingTargetPreset}
          hasPendingTargetRefresh={hasPendingTargetRefresh}
          manualOverrideCount={manualOverrideCount}
          undoCount={undoStack.length}
          modalActive={modalActive}
          canHotSwitchFormatMode={rawAssetPool.length > 0}
          rawPoolStats={rawPoolStats}
          batchDecodingRaw={batchDecodingRaw}
          onChangeFormatMode={handleChangeFormatModeInReview}
          onDecodeRawPreview={handleDecodeRawPreview}
          onDecodePureRawsBatch={handleDecodePureRawsBatch}
          onStageTargetKeepCount={handleStageTargetKeepCount}
          onStageTargetPreset={handleStageTargetPreset}
          onRefreshTargetKeepCount={handleRefreshTargetKeepCount}
          onResetManualOverrides={handleResetManualOverrides}
          onTogglePhoto={handleTogglePhotoDecision}
          onRowAction={handleRowAction}
          onRecallAllDefects={handleRecallAllDefects}
          onUpdateGrouping={handleUpdateGrouping}
          onRegroupNow={() => recomputeMomentGroups(settings)}
          onOpenLoupe={handleOpenLoupe}
          onOpenArena={(gid) => {
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
            const g = groupsById[gid];
            if (!g || g.photoIds.length < 2) return;
            setCompareSession({
              id: g.id,
              title: g.isDefectGroup
                ? '疑似废片对比'
                : `瞬间 #${g.index} ${g.label ?? ''}`,
              photoIds: g.photoIds,
              isDefectGroup: g.isDefectGroup,
              initialMode: 'arena',
            });
          }}
          onOpenCustomCompare={(ids) => {
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
            if (ids.length < 2) return;
            setCompareSession({
              id: `custom-${ids.join('-')}`,
              title: `跨行自由对比 (${ids.length} 张)`,
              photoIds: ids.slice(0, 4),
              initialMode: 'grid',
            });
          }}
          onOpenClientMatcher={() => {
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
            setClientMatcherOpen(true);
          }}
          onUndo={handleGlobalUndo}
          onProceedExport={handleProceedExport}
          aiGroupResults={aiGroupResults}
          aiEvalByPhotoId={aiEvalByPhotoId}
          aiJudgingGroupIds={aiJudgingGroupIds}
          aiGroupErrors={aiGroupErrors}
          aiSearchFilter={aiSearchFilter}
          aiBatchActive={aiBatchProgress.active}
          onOpenAiDrawer={() => {
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
            setAiDrawerOpen(true);
          }}
          onJudgeGroup={handleJudgeGroup}
          onDismissGroupAiError={handleDismissGroupAiError}
          onAdoptGroupAiWinner={handleAdoptGroupAiWinner}
          onKeepAllAiSearchMatches={handleKeepAllAiSearchMatches}
          onClearAiSearch={handleClearAiSearch}
        />
      )}

      {stage === 3 && (
        <Stage3Results
          photos={photos}
          analysisMode={settings.analysisMode}
          archiveMode={settings.archiveMode}
          directoryHandle={directoryHandle}
          sourceLabel={sourceLabel}
          platform={platform}
          onBackToReview={() => setStage(2)}
          onTogglePhotoStatus={handleTogglePhotoDecision}
          onPreviewPhoto={handleOpenLoupe}
          onOpenClientMatcher={() => {
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
            setClientMatcherOpen(true);
          }}
          onStartNewRound={handleStartNewRound}
          onClearLocalCache={handleClearSavedSession}
        />
      )}

      {/* Shortcut Guide Modal */}
      <ShortcutModal
        open={shortcutModalOpen}
        platform={platform}
        onClose={() => setShortcutModalOpen(false)}
      />

      {/* Instant Space-Key Hover Loupe Modal with Optical Overlays, Histogram, Focus Strip & AI Critique */}
      <LightboxPreviewModal
        photo={loupePhoto}
        analysisMode={settings.analysisMode}
        platform={platform}
        currentIndex={loupeIdx >= 0 ? loupeIdx : undefined}
        totalCount={loupeOrder.length}
        onClose={() => setLoupePhotoId(null)}
        onNavigate={handleLoupeNavigate}
        onToggleDecision={handleTogglePhotoDecision}
        onAddManualPin={handleAddManualPin}
        onRemoveManualPin={handleRemoveManualPin}
        onDecodeRawPreview={handleDecodeRawPreview}
        aiGroupEval={loupePhoto ? aiEvalByPhotoId[loupePhoto.id] : undefined}
        aiCritique={loupePhoto ? aiCritiquesByPhotoId[loupePhoto.id] : undefined}
        aiCritiqueLoading={loupePhoto ? Boolean(aiCritiqueLoadingById[loupePhoto.id]) : false}
        aiCritiqueError={loupePhoto ? aiCritiqueErrorById[loupePhoto.id] ?? null : null}
        onRequestAiCritique={handleRequestAiCritique}
      />

      {/* On-Demand Fullscreen Dual-Mode Compare Modal (A/B Arena PK <-> 2-4 Multi-Grid) + AI Referee */}
      <ArenaModal
        session={compareSession}
        photosById={photosById}
        analysisMode={settings.analysisMode}
        platform={platform}
        onComplete={handleCompareComplete}
        onCloseWithoutChanges={() => setCompareSession(null)}
        onAddManualPin={handleAddManualPin}
        onRemoveManualPin={handleRemoveManualPin}
        aiGroupResult={compareSession ? aiGroupResults[compareSession.id] : undefined}
        aiEvalByPhotoId={aiEvalByPhotoId}
        aiJudging={compareSession ? Boolean(aiJudgingGroupIds[compareSession.id]) : false}
        aiError={compareSession ? aiGroupErrors[compareSession.id] ?? null : null}
        onTriggerAiJudge={handleJudgeCompareSession}
        onAdoptAiWinner={handleAdoptCompareAiWinner}
      />

      {/* Topip-Style Client Pick List Smart Matcher Modal */}
      <ClientListModal
        open={clientMatcherOpen}
        photos={photos}
        onClose={() => setClientMatcherOpen(false)}
        onApplyClientPicks={handleApplyClientPicks}
      />

      {/* On-Demand Gemini AI Visual Assistant Drawer */}
      <AiAssistantDrawer
        open={aiDrawerOpen}
        onClose={() => setAiDrawerOpen(false)}
        preset={aiPreset}
        onChangePreset={setAiPreset}
        preference={aiPreference}
        onChangePreference={setAiPreference}
        totalGroupsCount={groups.length}
        evaluatedGroupsCount={groups.filter((g) => Boolean(aiGroupResults[g.id])).length}
        totalPhotosCount={photos.length}
        batchProgress={aiBatchProgress}
        onStartBatchJudge={handleStartBatchAiJudge}
        onStopBatchJudge={handleStopBatchAiJudge}
        onApplyAllAiRecommendations={handleApplyAllAiRecommendations}
        searchFilter={aiSearchFilter}
        isSearching={aiSearching}
        searchBatchInfo={aiSearchBatchInfo}
        searchError={aiSearchError}
        onRunSearch={handleRunAiSearch}
        onCancelSearch={handleCancelAiSearch}
        onClearSearch={handleClearAiSearch}
      />
    </div>
  );
}
