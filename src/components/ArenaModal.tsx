import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Columns2,
  Crosshair,
  Crown,
  Eye,
  EyeOff,
  Flame,
  Grid2x2,
  Loader2,
  PanelRight,
  PanelRightClose,
  Rows2,
  Sparkles,
  Swords,
  Trash2,
  Undo2,
  Wand2,
  X,
  ZoomIn,
} from 'lucide-react';
import type {
  AnalysisMode,
  FocusRegion,
  ManualFocusPin,
  PhotoDecision,
  PhotoItem,
} from '../types/lightbox';
import { getEffectiveDecision } from '../types/lightbox';
import type { AiGroupJudgeResult, AiPhotoEvaluation } from '../types/ai';
import { computeTechnicalScore, getEffectiveSharpness } from '../engine/imageAnalyzer';
import { detectLocalFocusRegions } from '../engine/opticalAnalysis';
import {
  formatExifLine,
  getExposureStatusText,
  hasRawCompanion,
} from '../utils/formatters';
import type { PlatformInfo } from '../utils/platformUtils';
import { OpticalPhotoLayer } from './OpticalPhotoLayer';
import { FocusStripSidebar } from './FocusStripSidebar';

export interface CompareSession {
  id: string;
  title: string;
  photoIds: string[];
  isDefectGroup?: boolean;
  initialMode: 'arena' | 'grid';
}

interface ArenaModalProps {
  session: CompareSession | null;
  photosById: Record<string, PhotoItem>;
  analysisMode: AnalysisMode;
  platform: PlatformInfo;
  onComplete: (label: string, decisions: Record<string, PhotoDecision>) => void;
  onCloseWithoutChanges: () => void;
  onAddManualPin?: (photoId: string, pin: ManualFocusPin) => void;
  onRemoveManualPin?: (photoId: string, pinId: string) => void;
  aiGroupResult?: AiGroupJudgeResult;
  aiEvalByPhotoId?: Record<string, AiPhotoEvaluation>;
  aiJudging?: boolean;
  aiError?: string | null;
  onTriggerAiJudge?: (session: CompareSession) => void;
  onAdoptAiWinner?: (session: CompareSession, bestPhotoId: string) => void;
}

interface LocalArenaState {
  leftId: string | null;
  rightId: string | null;
  queueIds: string[];
  eliminatedIds: string[];
  winnerIds: string[];
  round: number;
  totalRounds: number;
}

const ZOOM_STEPS = [1, 2, 4, 6] as const;
const MIN_ZOOM = 1;
const MAX_ZOOM = 6;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function getTouchDistance(t1: React.Touch, t2: React.Touch): number {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

function initLocalArena(photoIds: string[]): LocalArenaState {
  return {
    leftId: photoIds[0] ?? null,
    rightId: photoIds[1] ?? null,
    queueIds: photoIds.slice(2),
    eliminatedIds: [],
    winnerIds: [],
    round: 1,
    totalRounds: Math.max(1, photoIds.length - 1),
  };
}

function initGridDecisions(
  photoIds: string[],
  photosById: Record<string, PhotoItem>
): Record<string, PhotoDecision> {
  const map: Record<string, PhotoDecision> = {};
  for (const id of photoIds) {
    const p = photosById[id];
    map[id] = p ? getEffectiveDecision(p) : 'keep';
  }
  return map;
}

export function ArenaModal({
  session,
  photosById,
  analysisMode,
  platform,
  onComplete,
  onCloseWithoutChanges,
  onAddManualPin,
  onRemoveManualPin,
  aiGroupResult,
  aiEvalByPhotoId,
  aiJudging = false,
  aiError = null,
  onTriggerAiJudge,
  onAdoptAiWinner,
}: ArenaModalProps) {
  const [mode, setMode] = useState<'arena' | 'grid'>('arena');
  const [mobileArenaLayout, setMobileArenaLayout] = useState<'stack' | 'side'>('stack');
  const [state, setState] = useState<LocalArenaState>(() =>
    initLocalArena(session?.photoIds ?? [])
  );
  const [history, setHistory] = useState<LocalArenaState[]>([]);

  // Multi-photo Grid compare state (2-4 slots)
  const [gridSlotIds, setGridSlotIds] = useState<string[]>([]);
  const [gridDecisions, setGridDecisions] = useState<Record<string, PhotoDecision>>({});
  const [gridDirty, setGridDirty] = useState(false);

  // Shared lockstep continuous zoom, pan & FastRawViewer optical overlays
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [showHud, setShowHud] = useState(true);
  const [showPeaking, setShowPeaking] = useState(false);
  const [showZebra, setShowZebra] = useState(false);
  const [showSidebar, setShowSidebar] = useState(() => !platform.isPhoneViewport);
  const [pinMode, setPinMode] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Lazy full-res ObjectURL map for visible panes on mobile memory-shield devices
  const [lazyUrls, setLazyUrls] = useState<Record<string, string>>({});

  // Focus Strip state across visible compared panes
  const [combinedRegions, setCombinedRegions] = useState<FocusRegion[]>([]);
  const [focusLoading, setFocusLoading] = useState(false);
  const [activeRegionId, setActiveRegionId] = useState<string | null>(null);
  const [activePoint, setActivePoint] = useState<{ cx: number; cy: number } | null>(null);
  const [paneBaseSize, setPaneBaseSize] = useState<{ width: number; height: number }>({
    width: 480,
    height: 320,
  });

  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const touchStateRef = useRef<{
    mode: 'idle' | 'pan' | 'pinch';
    startX: number;
    startY: number;
    panX: number;
    panY: number;
    pinchStartDist: number;
    pinchStartZoom: number;
    moved: boolean;
    hadPinch: boolean;
  }>({
    mode: 'idle',
    startX: 0,
    startY: 0,
    panX: 0,
    panY: 0,
    pinchStartDist: 1,
    pinchStartZoom: 1,
    moved: false,
    hadPinch: false,
  });
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });

  // Re-initialize and blur background focus whenever a compare session opens
  useEffect(() => {
    if (!session) return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setMode(session.initialMode);
    setMobileArenaLayout('stack');
    setState(initLocalArena(session.photoIds));
    setHistory([]);
    setGridSlotIds(session.photoIds.slice(0, 4));
    setGridDecisions(initGridDecisions(session.photoIds, photosById));
    setGridDirty(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setIsDragging(false);
    setShowSidebar(!platform.isPhoneViewport);
    setActiveRegionId(null);
    setActivePoint(null);
    setPinMode(false);
    setToast(null);
  }, [session?.id, session?.initialMode, session?.photoIds]);

  // Reset pan when Arena pair swaps
  useEffect(() => {
    if (mode === 'arena') {
      setPan({ x: 0, y: 0 });
      setActivePoint(null);
    }
  }, [mode, state.leftId, state.rightId]);

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 1350);
  }, []);

  const clampPanForZoom = useCallback(
    (nextX: number, nextY: number, z: number) => {
      if (z <= 1.01) return { x: 0, y: 0 };
      const limitX = Math.max(240, paneBaseSize.width * 0.65) * (z - 1);
      const limitY = Math.max(180, paneBaseSize.height * 0.65) * (z - 1);
      return {
        x: clamp(nextX, -limitX, limitX),
        y: clamp(nextY, -limitY, limitY),
      };
    },
    [paneBaseSize.height, paneBaseSize.width]
  );

  const cycleZoom = useCallback(() => {
    setZoom((prev) => {
      const nextStep = ZOOM_STEPS.find((z) => z > prev + 0.15) ?? 1;
      if (nextStep === 1) setPan({ x: 0, y: 0 });
      flashToast(`锁步同步缩放 ${nextStep}x`);
      return nextStep;
    });
  }, [flashToast]);

  const toggleQuickZoom = useCallback(() => {
    setZoom((prev) => {
      if (prev > 1.15) {
        setPan({ x: 0, y: 0 });
        flashToast('已复位至 1x');
        return 1;
      }
      flashToast('同步放大 2.5x');
      return 2.5;
    });
  }, [flashToast]);

  const leftPhoto = state.leftId ? photosById[state.leftId] : undefined;
  const rightPhoto = state.rightId ? photosById[state.rightId] : undefined;
  const isSingleMode = Boolean(
    (state.leftId && !state.rightId) || (!state.leftId && state.rightId)
  );
  const singlePhoto = leftPhoto ?? rightPhoto;
  const isStackedPhoneArena = platform.isPhoneViewport && mobileArenaLayout === 'stack';

  // Visible panes for lazy full-res URL allocation and Face/Focus sidebar analysis
  const visibleComparedEntries = useMemo(() => {
    if (!session) return [];
    if (mode === 'grid') {
      return gridSlotIds
        .map((id, idx) => ({
          slotTag: `格位 ${idx + 1}`,
          photo: photosById[id],
        }))
        .filter((x): x is { slotTag: string; photo: PhotoItem } => Boolean(x.photo));
    }
    const list: Array<{ slotTag: string; photo: PhotoItem }> = [];
    if (leftPhoto) {
      list.push({
        slotTag: isSingleMode ? '当前' : isStackedPhoneArena ? '上 A' : '左 A',
        photo: leftPhoto,
      });
    }
    if (rightPhoto) {
      list.push({
        slotTag: isStackedPhoneArena ? '下 B' : '右 B',
        photo: rightPhoto,
      });
    }
    return list;
  }, [gridSlotIds, isSingleMode, isStackedPhoneArena, leftPhoto, mode, photosById, rightPhoto, session]);

  const visibleIdsSignature = visibleComparedEntries.map((e) => e.photo.id).join('|');
  const visibleSignature = visibleComparedEntries
    .map((e) => `${e.photo.id}:${e.photo.manualFocusPins?.length ?? 0}`)
    .join('|');

  // Lazy full-res ObjectURL lifecycle strictly for currently visible compared photos
  useEffect(() => {
    if (!session || visibleComparedEntries.length === 0) {
      setLazyUrls({});
      return;
    }
    const created: Record<string, string> = {};
    for (const { photo } of visibleComparedEntries) {
      if (
        !photo.previewUrl &&
        !photo.isRawOnly &&
        !photo.decodeUnsupportedReason &&
        photo.file
      ) {
        created[photo.id] = URL.createObjectURL(photo.file);
      }
    }
    setLazyUrls(created);
    return () => {
      for (const url of Object.values(created)) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }
    };
  }, [session?.id, visibleIdsSignature]);

  const resolveSrc = (photo: PhotoItem): string =>
    photo.previewUrl || lazyUrls[photo.id] || photo.rawPreviewUrl || photo.thumbUrl;

  // Compute local offline face/eye & salient focus regions when sidebar is open
  useEffect(() => {
    let active = true;
    if (!session || !showSidebar || visibleComparedEntries.length === 0) {
      if (!session) setCombinedRegions([]);
      return;
    }

    setFocusLoading(true);
    Promise.all(
      visibleComparedEntries.map(async ({ slotTag, photo }) => {
        const src = photo.previewUrl || lazyUrls[photo.id] || photo.rawPreviewUrl || photo.thumbUrl;
        if (!src) return [];
        const regs = await detectLocalFocusRegions(photo, src, photo.manualFocusPins ?? []);
        const picked = regs
          .filter((r) => r.kind === 'manual' || r.kind === 'face' || r.kind === 'eye')
          .slice(0, mode === 'grid' ? 1 : 2);
        const finalList = picked.length > 0 ? picked : regs.slice(0, 1);
        return finalList.map((r) => ({
          ...r,
          id: `${photo.id}::${r.id}`,
          label: `${slotTag} · ${r.label}`,
        }));
      })
    ).then((nested) => {
      if (active) {
        setCombinedRegions(nested.flat());
        setFocusLoading(false);
      }
    });

    return () => {
      active = false;
    };
  }, [lazyUrls, mode, session?.id, showSidebar, visibleSignature]);

  const focusAllPanesOnPoint = useCallback(
    (cx: number, cy: number, regionId: string | null) => {
      const targetZoom = zoom < 3.5 ? 4 : zoom;
      const nextPanX = (0.5 - cx) * paneBaseSize.width * targetZoom;
      const nextPanY = (0.5 - cy) * paneBaseSize.height * targetZoom;
      setZoom(targetZoom);
      setPan(clampPanForZoom(nextPanX, nextPanY, targetZoom));
      setActiveRegionId(regionId);
      setActivePoint({ cx, cy });
      if (platform.isPhoneViewport) setShowSidebar(false);
      flashToast(`同步居中验焦点 (${Number.isInteger(targetZoom) ? targetZoom : targetZoom.toFixed(1)}x)`);
    },
    [clampPanForZoom, flashToast, paneBaseSize.height, paneBaseSize.width, platform.isPhoneViewport, zoom]
  );

  // Arena commit
  const commitArenaToParent = useCallback(
    (s: LocalArenaState) => {
      if (!session) return;
      const decisions: Record<string, PhotoDecision> = {};
      for (const id of session.photoIds) {
        if (s.eliminatedIds.includes(id)) {
          decisions[id] = 'skip';
        } else if (s.winnerIds.includes(id)) {
          decisions[id] = 'keep';
        } else if (id === s.leftId || id === s.rightId || s.queueIds.includes(id)) {
          decisions[id] = 'keep';
        } else {
          decisions[id] = 'skip';
        }
      }
      onComplete(`A/B 擂台决出结果 (${session.title})`, decisions);
    },
    [onComplete, session]
  );

  // Grid mode toggle 1-4
  const toggleGridSlotDecision = useCallback(
    (slotIndex: number) => {
      const photoId = gridSlotIds[slotIndex];
      if (!photoId) return;
      setGridDecisions((prev) => {
        const nextDec: PhotoDecision = prev[photoId] === 'keep' ? 'skip' : 'keep';
        flashToast(`格位 ${slotIndex + 1} 已设为「${nextDec === 'keep' ? '保留' : '跳过'}」`);
        return { ...prev, [photoId]: nextDec };
      });
      setGridDirty(true);
    },
    [flashToast, gridSlotIds]
  );

  // Grid mode "仅留此张" one-click winner
  const handleGridKeepOnlyThis = useCallback(
    (winnerId: string) => {
      if (!session) return;
      const decisions: Record<string, PhotoDecision> = {};
      for (const id of session.photoIds) {
        decisions[id] = id === winnerId ? 'keep' : 'skip';
      }
      const winnerName = photosById[winnerId]?.name ?? winnerId;
      onComplete(`同屏对比仅留 ${winnerName}`, decisions);
    },
    [onComplete, photosById, session]
  );

  const handleEscFinish = useCallback(() => {
    if (!session) return;
    if (mode === 'grid') {
      if (gridDirty) {
        onComplete(`多图同屏对比写回 (${session.title})`, gridDecisions);
      } else {
        onCloseWithoutChanges();
      }
      return;
    }

    if (history.length === 0) {
      onCloseWithoutChanges();
    } else {
      commitArenaToParent(state);
    }
  }, [
    commitArenaToParent,
    gridDecisions,
    gridDirty,
    history.length,
    mode,
    onCloseWithoutChanges,
    onComplete,
    session,
    state,
  ]);

  const applyAction = useCallback(
    (
      action:
        | 'keep_left'
        | 'keep_right'
        | 'eliminate_left'
        | 'eliminate_right'
        | 'keep_all'
        | 'reject_all'
        | 'single_keep'
        | 'single_reject',
      msg: string
    ) => {
      if (!session) return;
      const prevSnap: LocalArenaState = {
        ...state,
        queueIds: [...state.queueIds],
        eliminatedIds: [...state.eliminatedIds],
        winnerIds: [...state.winnerIds],
      };

      const next: LocalArenaState = {
        ...prevSnap,
        queueIds: [...prevSnap.queueIds],
        eliminatedIds: [...prevSnap.eliminatedIds],
        winnerIds: [...prevSnap.winnerIds],
      };

      let finished = false;

      if (action === 'keep_left' && next.leftId && next.rightId) {
        next.eliminatedIds.push(next.rightId);
        if (next.queueIds.length > 0) {
          next.rightId = next.queueIds.shift() ?? null;
          next.round += 1;
        } else {
          next.winnerIds.push(next.leftId);
          next.rightId = null;
          finished = true;
        }
      } else if (action === 'keep_right' && next.leftId && next.rightId) {
        next.eliminatedIds.push(next.leftId);
        if (next.queueIds.length > 0) {
          next.leftId = next.queueIds.shift() ?? null;
          next.round += 1;
        } else {
          next.winnerIds.push(next.rightId);
          next.leftId = null;
          finished = true;
        }
      } else if (action === 'eliminate_left' && next.leftId) {
        next.eliminatedIds.push(next.leftId);
        if (next.queueIds.length > 0) {
          next.leftId = next.queueIds.shift() ?? null;
          next.round += 1;
        } else {
          next.leftId = null;
          if (!next.rightId) finished = true;
        }
      } else if (action === 'eliminate_right' && next.rightId) {
        next.eliminatedIds.push(next.rightId);
        if (next.queueIds.length > 0) {
          next.rightId = next.queueIds.shift() ?? null;
          next.round += 1;
        } else {
          next.rightId = null;
          if (!next.leftId) finished = true;
        }
      } else if (action === 'single_keep') {
        const activeId = next.leftId ?? next.rightId;
        if (activeId) next.winnerIds.push(activeId);
        next.leftId = null;
        next.rightId = null;
        finished = true;
      } else if (action === 'single_reject') {
        const activeId = next.leftId ?? next.rightId;
        if (activeId) next.eliminatedIds.push(activeId);
        next.leftId = null;
        next.rightId = null;
        finished = true;
      } else if (action === 'keep_all') {
        next.winnerIds = [...session.photoIds];
        next.eliminatedIds = [];
        next.queueIds = [];
        next.leftId = null;
        next.rightId = null;
        finished = true;
      } else if (action === 'reject_all') {
        next.eliminatedIds = [...session.photoIds];
        next.winnerIds = [];
        next.queueIds = [];
        next.leftId = null;
        next.rightId = null;
        finished = true;
      }

      if (finished) {
        const decisions: Record<string, PhotoDecision> = {};
        for (const id of session.photoIds) {
          decisions[id] = next.winnerIds.includes(id) ? 'keep' : 'skip';
        }
        onComplete(`A/B 擂台决出结果 (${session.title})`, decisions);
        return;
      }

      setHistory((h) => [...h, prevSnap]);
      setState(next);
      flashToast(msg);
    },
    [flashToast, onComplete, session, state]
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setState(last);
      flashToast('已撤回上一步对决');
      return prev.slice(0, -1);
    });
  }, [flashToast]);

  // Capture-phase Keyboard Controls for both A/B Arena & 2-4 Multi-Grid Compare
  useEffect(() => {
    if (!session) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextEditing = Boolean(
        target &&
          ((target.tagName === 'INPUT' &&
            (target as HTMLInputElement).type !== 'range' &&
            (target as HTMLInputElement).type !== 'button' &&
            (target as HTMLInputElement).type !== 'checkbox') ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      if (isTextEditing) {
        return;
      }

      if (target instanceof HTMLInputElement && target.type === 'range') {
        target.blur();
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleEscFinish();
        return;
      }

      if (
        mode === 'arena' &&
        e.key.toLowerCase() === 'z' &&
        (e.shiftKey || e.ctrlKey || e.metaKey)
      ) {
        e.preventDefault();
        e.stopPropagation();
        handleUndo();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key;
      const lower = key.toLowerCase();

      if (lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        cycleZoom();
        return;
      }
      if (lower === 'f') {
        e.preventDefault();
        e.stopPropagation();
        setShowPeaking((v) => {
          flashToast(!v ? '已开启合焦峰值 (F)' : '已关闭合焦峰值');
          return !v;
        });
        return;
      }
      if (lower === 'e') {
        e.preventDefault();
        e.stopPropagation();
        setShowZebra((v) => {
          flashToast(!v ? '已开启过曝/死黑斑马纹 (E)' : '已关闭斑马纹警告');
          return !v;
        });
        return;
      }
      if (lower === 'i') {
        e.preventDefault();
        e.stopPropagation();
        setShowHud((v) => !v);
        return;
      }

      if (mode === 'grid') {
        if (key === '1' || key === '2' || key === '3' || key === '4') {
          const idx = Number(key) - 1;
          if (idx < gridSlotIds.length) {
            e.preventDefault();
            e.stopPropagation();
            toggleGridSlotDecision(idx);
          }
        }
        return;
      }

      if (key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        if (isSingleMode) applyAction('single_keep', '保留为精选');
        else applyAction('keep_left', '保留左侧 · 淘汰右侧');
      } else if (key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        if (isSingleMode) applyAction('single_reject', '淘汰此张');
        else applyAction('keep_right', '保留右侧 · 淘汰左侧');
      } else if (key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (isSingleMode) applyAction('single_keep', '保留为精选');
        else applyAction('keep_all', '本组全要');
      } else if (key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (isSingleMode) applyAction('single_reject', '淘汰此张');
        else applyAction('reject_all', '本组全不要');
      } else if (key === '[') {
        e.preventDefault();
        e.stopPropagation();
        if (!isSingleMode) applyAction('eliminate_left', '仅淘汰左侧');
      } else if (key === ']') {
        e.preventDefault();
        e.stopPropagation();
        if (!isSingleMode) applyAction('eliminate_right', '仅淘汰右侧');
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    applyAction,
    cycleZoom,
    flashToast,
    gridSlotIds.length,
    handleEscFinish,
    handleUndo,
    isSingleMode,
    mode,
    session,
    toggleGridSlotDecision,
  ]);

  const recommendedSide = useMemo<'left' | 'right' | null>(() => {
    if (!leftPhoto || !rightPhoto) return null;
    const sL = computeTechnicalScore(leftPhoto, analysisMode);
    const sR = computeTechnicalScore(rightPhoto, analysisMode);
    if (Math.abs(sL - sR) < 4) return null;
    return sL > sR ? 'left' : 'right';
  }, [analysisMode, leftPhoto, rightPhoto]);

  const gridBestId = useMemo(() => {
    let bestId: string | null = null;
    let bestScore = -1;
    for (const id of gridSlotIds) {
      const p = photosById[id];
      if (!p) continue;
      const sc = computeTechnicalScore(p, analysisMode);
      if (sc > bestScore) {
        bestScore = sc;
        bestId = id;
      }
    }
    return bestId;
  }, [analysisMode, gridSlotIds, photosById]);

  if (!session) return null;

  const zoomDisplay = Number.isInteger(zoom) ? `${zoom}x` : `${zoom.toFixed(1)}x`;

  // Mouse pointer drag (touch uses dedicated pinch/pan/double-tap handlers)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    if (pinMode || e.shiftKey || zoom <= 1.01) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragOriginRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    if (!isDragging || !dragOriginRef.current || zoom <= 1.01) return;
    const dx = e.clientX - dragOriginRef.current.x;
    const dy = e.clientY - dragOriginRef.current.y;
    setPan(clampPanForZoom(dragOriginRef.current.panX + dx, dragOriginRef.current.panY + dy, zoom));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    setIsDragging(false);
    dragOriginRef.current = null;
  };

  // Synchronized multi-pane touch gestures: 2-finger pinch (1x-6x), 1-finger pan when zoomed, double-tap (1x<->2.5x)
  const handlePaneTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pinMode) return;
    const ts = touchStateRef.current;

    if (e.touches.length === 2) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      ts.mode = 'pinch';
      ts.pinchStartDist = Math.max(10, dist);
      ts.pinchStartZoom = zoom;
      ts.panX = pan.x;
      ts.panY = pan.y;
      ts.moved = true;
      ts.hadPinch = true;
      setIsDragging(true);
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      ts.mode = zoom > 1.02 ? 'pan' : 'idle';
      ts.startX = t.clientX;
      ts.startY = t.clientY;
      ts.panX = pan.x;
      ts.panY = pan.y;
      ts.moved = false;
      ts.hadPinch = false;
      if (zoom > 1.02) setIsDragging(true);
    }
  };

  const handlePaneTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pinMode) return;
    const ts = touchStateRef.current;

    if (ts.mode === 'pinch' && e.touches.length === 2) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const nextZoom = clamp(ts.pinchStartZoom * (dist / ts.pinchStartDist), MIN_ZOOM, MAX_ZOOM);
      setZoom(nextZoom);
      if (nextZoom <= 1.02) {
        setPan({ x: 0, y: 0 });
      } else {
        setPan((prev) => clampPanForZoom(prev.x, prev.y, nextZoom));
      }
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      const dx = t.clientX - ts.startX;
      const dy = t.clientY - ts.startY;
      if (Math.hypot(dx, dy) > 8) ts.moved = true;
      if (ts.mode === 'pan' && zoom > 1.02) {
        setPan(clampPanForZoom(ts.panX + dx, ts.panY + dy, zoom));
      }
    }
  };

  const handlePaneTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pinMode) return;
    const ts = touchStateRef.current;

    if (e.touches.length > 0) {
      if (e.touches.length === 1 && ts.mode === 'pinch') {
        const t = e.touches[0];
        ts.mode = zoom > 1.02 ? 'pan' : 'idle';
        ts.startX = t.clientX;
        ts.startY = t.clientY;
        ts.panX = pan.x;
        ts.panY = pan.y;
      }
      return;
    }

    setIsDragging(false);

    if (!ts.moved && !ts.hadPinch) {
      const now = Date.now();
      const prevTap = lastTapRef.current;
      const dt = now - prevTap.time;
      const dist = Math.hypot(ts.startX - prevTap.x, ts.startY - prevTap.y);
      if (dt > 0 && dt < 300 && dist < 28) {
        lastTapRef.current = { time: 0, x: 0, y: 0 };
        toggleQuickZoom();
      } else {
        lastTapRef.current = { time: now, x: ts.startX, y: ts.startY };
      }
    }

    ts.mode = 'idle';
  };

  const handlePanePin = (photoId: string, cx: number, cy: number) => {
    if (!onAddManualPin) return;
    const p = photosById[photoId];
    const count = (p?.manualFocusPins?.length ?? 0) + 1;
    const pin: ManualFocusPin = {
      id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: `钉选 #${count}`,
      cx,
      cy,
    };
    onAddManualPin(photoId, pin);
    setPinMode(false);
    if (!platform.isPhoneViewport) setShowSidebar(true);
    focusAllPanesOnPoint(cx, cy, `${photoId}::${pin.id}`);
  };

  const renderArenaPane = (photo: PhotoItem | undefined, side: 'left' | 'right' | 'single') => {
    if (!photo) return null;
    const src = resolveSrc(photo);
    const sharp = getEffectiveSharpness(photo.metrics, analysisMode);
    const exposure = getExposureStatusText(photo);
    const rawPaired = hasRawCompanion(photo);
    const isRecommended =
      (side === 'left' && recommendedSide === 'left') ||
      (side === 'right' && recommendedSide === 'right');
    const aiEval =
      aiGroupResult?.evaluations.find((ev) => ev.photoId === photo.id) ??
      aiEvalByPhotoId?.[photo.id];
    const isAiBest = Boolean(
      aiGroupResult?.bestPhotoId === photo.id || aiEval?.verdict === 'recommend'
    );
    const sideBadge =
      side === 'single'
        ? '单图确认'
        : isStackedPhoneArena
        ? side === 'left'
          ? 'A · 上图'
          : 'B · 下图'
        : side === 'left'
        ? 'A · 左侧'
        : 'B · 右侧';

    return (
      <div
        className={`relative flex flex-1 min-h-0 flex-col overflow-hidden rounded-xl border bg-[#0e0e11] select-none ${
          isAiBest
            ? 'border-[#a855f7]/80 shadow-[0_0_0_1px_rgba(168,85,247,0.3)]'
            : isRecommended
            ? 'border-[#f59e0b]/45'
            : 'border-[#26262b]'
        }`}
      >
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onTouchStart={handlePaneTouchStart}
          onTouchMove={handlePaneTouchMove}
          onTouchEnd={handlePaneTouchEnd}
          onTouchCancel={handlePaneTouchEnd}
          onDoubleClick={(e) => {
            if (!pinMode && !e.shiftKey) {
              if (platform.isTouchDevice) toggleQuickZoom();
              else cycleZoom();
            }
          }}
          className={`relative flex flex-1 items-center justify-center overflow-hidden bg-[#070709] touch-none ${
            pinMode
              ? 'cursor-crosshair'
              : zoom > 1.02
              ? isDragging
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : 'cursor-zoom-in'
          }`}
        >
          <OpticalPhotoLayer
            photoId={photo.id}
            src={src}
            alt={photo.name}
            zoom={zoom}
            pan={pan}
            isDragging={isDragging}
            showPeaking={showPeaking}
            showZebra={showZebra}
            activeFocusPoint={activePoint}
            pinMode={pinMode}
            onPinClick={(cx, cy) => handlePanePin(photo.id, cx, cy)}
            onBaseSizeMeasured={side !== 'right' ? setPaneBaseSize : undefined}
          />

          {/* Top Side & Recommendation Overlay */}
          <div className="pointer-events-none absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 rounded-md bg-black/75 px-2 py-0.5 text-[11px] backdrop-blur-xs">
              <span className="tabular-mono font-semibold text-[#f4f4f5]">{sideBadge}</span>
              {rawPaired && (
                <>
                  <span className="text-[#52525b]">·</span>
                  <span className="tabular-mono text-[10px] text-[#f59e0b]">RAW+JPG</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1">
              {isAiBest && (
                <div className="inline-flex items-center gap-1 rounded-md border border-[#a855f7]/70 bg-[#1e122b]/92 px-2 py-0.5 text-[10px] font-semibold text-[#e9d5ff] backdrop-blur-xs">
                  <Sparkles className="h-2.5 w-2.5 text-[#fcd34d]" />
                  <span>AI 推荐</span>
                </div>
              )}

              {aiEval && (
                <div className="tabular-mono rounded-md border border-[#a855f7]/45 bg-black/80 px-1.5 py-0.5 text-[10px] font-semibold text-[#fcd34d]">
                  AI {aiEval.aestheticScore}
                </div>
              )}

              {!isAiBest && isRecommended && showHud && (
                <div className="inline-flex items-center gap-1 rounded-md border border-[#f59e0b]/40 bg-[#18140d]/90 px-2 py-0.5 text-[10px] font-medium text-[#fcd34d] backdrop-blur-xs">
                  <Sparkles className="h-2.5 w-2.5 text-[#f59e0b]" />
                  <span>算法推荐</span>
                </div>
              )}
            </div>
          </div>

          {/* Bottom EXIF, Quality & AI Critique HUD */}
          {showHud && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/92 via-black/72 to-transparent px-3 pt-7 pb-2 sm:px-4 sm:pt-9 sm:pb-3 space-y-1">
              {aiEval && (
                <div className="space-y-0.5">
                  {!platform.isPhoneViewport && aiEval.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {aiEval.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="rounded border border-[#a855f7]/45 bg-[#1b1426]/90 px-1.5 py-0.5 text-[10px] text-[#e9d5ff]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="text-[10px] sm:text-[11px] leading-snug text-[#f4f4f5] line-clamp-1 sm:line-clamp-2">
                    <span className="text-[#c084fc] font-medium">AI：</span>
                    {aiEval.reason}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-end justify-between gap-2">
                <div className="min-w-0">
                  <div className="tabular-mono truncate text-[11px] sm:text-xs font-medium text-[#f4f4f5]">
                    {photo.name}
                  </div>
                  <div className="tabular-mono truncate text-[10px] sm:text-[11px] text-[#a1a1aa]">
                    {!platform.isPhoneViewport && photo.exif.camera ? `${photo.exif.camera} · ` : ''}
                    {formatExifLine(photo)}
                  </div>
                </div>

                {photo.metrics && (
                  <div className="flex items-center gap-2 text-[10px] sm:text-[11px] tabular-mono shrink-0">
                    <span className="text-[#d4d4d8]">
                      锐度 <strong className="text-[#f4f4f5]">{sharp}</strong>
                    </span>
                    <span className="text-[#52525b]">/</span>
                    <span
                      className={
                        exposure.tone === 'warn' ? 'text-[#f43f5e]' : 'text-[#a1a1aa]'
                      }
                    >
                      {exposure.label}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderGridPane = (photoId: string, slotIdx: number) => {
    const photo = photosById[photoId];
    if (!photo) return null;
    const src = resolveSrc(photo);
    const sharp = getEffectiveSharpness(photo.metrics, analysisMode);
    const exposure = getExposureStatusText(photo);
    const dec = gridDecisions[photoId] ?? getEffectiveDecision(photo);
    const isKeep = dec === 'keep';
    const isBest = gridBestId === photoId;
    const aiEval =
      aiGroupResult?.evaluations.find((ev) => ev.photoId === photoId) ??
      aiEvalByPhotoId?.[photoId];
    const isAiBest = Boolean(
      aiGroupResult?.bestPhotoId === photoId || aiEval?.verdict === 'recommend'
    );

    return (
      <div
        key={`${photoId}-${slotIdx}`}
        className={`relative flex min-h-0 flex-col overflow-hidden rounded-xl border bg-[#0e0e11] select-none transition-colors ${
          isAiBest
            ? 'border-[#a855f7]/85 shadow-[0_0_0_1px_rgba(168,85,247,0.3)]'
            : isKeep
            ? 'border-[#10b981]/80'
            : 'border-[#26262b]'
        }`}
      >
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onTouchStart={handlePaneTouchStart}
          onTouchMove={handlePaneTouchMove}
          onTouchEnd={handlePaneTouchEnd}
          onTouchCancel={handlePaneTouchEnd}
          onDoubleClick={(e) => {
            if (!pinMode && !e.shiftKey) {
              if (platform.isTouchDevice) toggleQuickZoom();
              else cycleZoom();
            }
          }}
          className={`relative flex flex-1 items-center justify-center overflow-hidden bg-[#070709] touch-none ${
            pinMode
              ? 'cursor-crosshair'
              : zoom > 1.02
              ? isDragging
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : 'cursor-zoom-in'
          }`}
        >
          <OpticalPhotoLayer
            photoId={photo.id}
            src={src}
            alt={photo.name}
            zoom={zoom}
            pan={pan}
            isDragging={isDragging}
            showPeaking={showPeaking}
            showZebra={showZebra}
            activeFocusPoint={activePoint}
            pinMode={pinMode}
            onPinClick={(cx, cy) => handlePanePin(photo.id, cx, cy)}
            onBaseSizeMeasured={slotIdx === 0 ? setPaneBaseSize : undefined}
          />

          {/* Top Left Slot Key Toggle (1-4) + Top Right AI / "仅留此张" Winner Button */}
          <div className="absolute inset-x-2 top-2 z-10 flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleGridSlotDecision(slotIdx);
              }}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold backdrop-blur-xs transition-colors whitespace-nowrap ${
                isKeep
                  ? 'border-[#10b981] bg-[#10b981] text-[#0b0b0d]'
                  : 'border-[#3f3f46] bg-[#141417]/90 text-[#e4e4e7] hover:bg-[#26262e]'
              }`}
              title={`切换格位 ${slotIdx + 1} 保留/跳过 (按 ${slotIdx + 1})`}
            >
              {!platform.isPhoneViewport && <kbd className="kbd-cap">{slotIdx + 1}</kbd>}
              <span>{isKeep ? '保留' : '跳过'}</span>
            </button>

            <div className="flex items-center gap-1">
              {isAiBest && (
                <span className="pointer-events-none hidden sm:inline-flex items-center gap-1 rounded-md border border-[#a855f7]/70 bg-[#1e122b]/92 px-2 py-1 text-[10px] font-semibold text-[#e9d5ff]">
                  <Sparkles className="h-2.5 w-2.5 text-[#fcd34d]" />
                  AI 推荐
                </span>
              )}

              {aiEval && (
                <span className="pointer-events-none tabular-mono rounded-md border border-[#a855f7]/45 bg-black/80 px-1.5 py-1 text-[10px] font-semibold text-[#fcd34d]">
                  AI {aiEval.aestheticScore}
                </span>
              )}

              {!isAiBest && isBest && showHud && (
                <span className="pointer-events-none hidden sm:inline-flex items-center gap-1 rounded-md border border-[#f59e0b]/45 bg-[#18140d]/90 px-2 py-1 text-[10px] font-medium text-[#fcd34d]">
                  <Sparkles className="h-2.5 w-2.5 text-[#f59e0b]" />
                  最佳
                </span>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleGridKeepOnlyThis(photoId);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[#f59e0b]/60 bg-[#1f1f24]/95 px-2 py-1 text-[10px] sm:text-[11px] font-medium text-[#fcd34d] hover:bg-[#f59e0b] hover:text-[#0b0b0d] transition-colors whitespace-nowrap"
                title="一键仅留此张，淘汰本组其他对比图"
              >
                <Crown className="h-3 w-3" />
                <span>仅留</span>
              </button>
            </div>
          </div>

          {/* Bottom Compact HUD + AI Critique */}
          {showHud && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/92 via-black/68 to-transparent px-2.5 pt-7 pb-1.5 sm:px-3 sm:pt-8 sm:pb-2 space-y-1">
              {aiEval && !platform.isPhoneViewport && (
                <div className="space-y-0.5">
                  {aiEval.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {aiEval.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="rounded border border-[#a855f7]/45 bg-[#1b1426]/90 px-1 py-0.5 text-[9px] text-[#e9d5ff]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="text-[10px] leading-snug text-[#f4f4f5] line-clamp-2">
                    {aiEval.reason}
                  </p>
                </div>
              )}

              <div className="flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <div className="tabular-mono truncate text-[10px] sm:text-[11px] font-medium text-[#f4f4f5]">
                    {photo.name}
                    {hasRawCompanion(photo) && (
                      <span className="ml-1 text-[9px] text-[#f59e0b]">RAW</span>
                    )}
                  </div>
                  {!platform.isPhoneViewport && (
                    <div className="tabular-mono truncate text-[10px] text-[#a1a1aa]">
                      {formatExifLine(photo)}
                    </div>
                  )}
                </div>
                {photo.metrics && (
                  <div className="flex items-center gap-1.5 text-[10px] tabular-mono shrink-0">
                    <span className="text-[#e4e4e7]">锐 {sharp}</span>
                    {!platform.isPhoneViewport && (
                      <span
                        className={
                          exposure.tone === 'warn' ? 'text-[#f43f5e]' : 'text-[#a1a1aa]'
                        }
                      >
                        {exposure.label}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const gridColsClass =
    gridSlotIds.length === 2
      ? 'grid-cols-1 grid-rows-2 md:grid-cols-2 md:grid-rows-1'
      : gridSlotIds.length === 3
      ? 'grid-cols-1 grid-rows-3 md:grid-cols-3 md:grid-rows-1'
      : 'grid-cols-2 grid-rows-2';

  const gridKeepCount = Object.values(gridDecisions).filter((d) => d === 'keep').length;
  const hasPendingCommit = (mode === 'grid' && gridDirty) || (mode === 'arena' && history.length > 0);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0b0b0d]"
      role="dialog"
      aria-modal="true"
      aria-label={`暗房对比台 · ${session.title}`}
    >
      {/* Top Unified Compare Modal Header */}
      <div className="safe-pt flex flex-wrap items-center justify-between gap-2 border-b border-[#26262b] bg-[#101013] px-3 py-2 sm:px-5 shrink-0">
        {/* Mode Switcher + Title */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="inline-flex items-center rounded-lg border border-[#3f3f46] bg-[#141417] p-0.5">
            <button
              type="button"
              onClick={() => {
                setMode('arena');
                flashToast('切换至 A/B 擂台 PK 模式');
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'arena'
                  ? 'bg-[#f59e0b] text-[#0b0b0d] font-semibold'
                  : 'text-[#d4d4d8] hover:text-[#f4f4f5]'
              }`}
            >
              <Swords className="h-3.5 w-3.5" />
              <span>{platform.isPhoneViewport ? 'A/B 擂台' : 'A/B 擂台 PK (2 图)'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('grid');
                flashToast(`切换至多图同屏对比 (${gridSlotIds.length} 格)`);
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'grid'
                  ? 'bg-[#f59e0b] text-[#0b0b0d] font-semibold'
                  : 'text-[#d4d4d8] hover:text-[#f4f4f5]'
              }`}
            >
              <Grid2x2 className="h-3.5 w-3.5" />
              <span>{platform.isPhoneViewport ? `同屏 ${gridSlotIds.length} 格` : `多图同屏对比 (${gridSlotIds.length} 格)`}</span>
            </button>
          </div>

          {/* Phone Arena Stack <-> Side-by-Side Toggle */}
          {platform.isPhoneViewport && mode === 'arena' && !isSingleMode && (
            <button
              type="button"
              onClick={() =>
                setMobileArenaLayout((prev) => (prev === 'stack' ? 'side' : 'stack'))
              }
              className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 py-1 text-[11px] font-medium text-[#f4f4f5] whitespace-nowrap"
              title="切换上下对照 / 左右并排"
            >
              {mobileArenaLayout === 'stack' ? (
                <>
                  <Columns2 className="h-3.5 w-3.5 text-[#fcd34d]" />
                  <span>左右</span>
                </>
              ) : (
                <>
                  <Rows2 className="h-3.5 w-3.5 text-[#fcd34d]" />
                  <span>上下</span>
                </>
              )}
            </button>
          )}

          <span className="hidden lg:inline truncate text-xs font-medium text-[#d4d4d8] max-w-[200px]">
            {session.title}
          </span>

          {!platform.isPhoneViewport && (
            mode === 'arena' ? (
              <span className="tabular-mono text-xs text-[#a1a1aa] whitespace-nowrap">
                第 {Math.min(state.round, state.totalRounds)} / {state.totalRounds} 轮
              </span>
            ) : (
              <span className="tabular-mono text-xs text-[#10b981] whitespace-nowrap">
                已留 {gridKeepCount} / {session.photoIds.length} 张
              </span>
            )
          )}
        </div>

        {/* Center Feedback Toast */}
        <div className="hidden xl:flex items-center justify-center min-h-[20px]">
          {toast && (
            <span className="rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-0.5 text-[11px] font-medium text-[#fcd34d]">
              {toast}
            </span>
          )}
        </div>

        {/* Right Optical Tools + Zoom + Sidebar + Finish */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {!platform.isPhoneViewport && onTriggerAiJudge && (
            <button
              type="button"
              disabled={aiJudging}
              onClick={() => onTriggerAiJudge(session)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
                aiGroupResult
                  ? 'border-[#a855f7]/70 bg-[#a855f7]/20 text-[#e9d5ff] hover:bg-[#a855f7]/30'
                  : 'border-[#a855f7]/55 bg-[#1f1f24] text-[#e9d5ff] hover:border-[#a855f7] hover:bg-[#291d38]'
              }`}
              title="按需发送 ≤512px 缩略图，由 Gemini 视觉模型裁判本组最佳成片"
            >
              {aiJudging ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#c084fc]" />
              ) : (
                <Wand2 className="h-3.5 w-3.5 text-[#fcd34d]" />
              )}
              <span>{aiJudging ? 'AI 裁判中...' : aiGroupResult ? '✨ 重请 AI 裁判' : '✨ AI 裁判'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowPeaking((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              showPeaking
                ? 'border-[#f43f5e]/75 bg-[#f43f5e]/20 text-[#fda4af]'
                : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]'
            }`}
            title="全部格位同步合焦峰值 (F)"
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">峰值</span>
            {!platform.isPhoneViewport && <kbd className="kbd-cap">F</kbd>}
          </button>

          <button
            type="button"
            onClick={() => setShowZebra((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              showZebra
                ? 'border-[#f59e0b]/75 bg-[#f59e0b]/20 text-[#fcd34d]'
                : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]'
            }`}
            title="全部格位同步过曝/死黑斑马纹 (E)"
          >
            <Flame className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">斑马纹</span>
            {!platform.isPhoneViewport && <kbd className="kbd-cap">E</kbd>}
          </button>

          <button
            type="button"
            onClick={cycleZoom}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              zoom > 1.05
                ? 'border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fcd34d]'
                : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]'
            }`}
            title="锁步同步缩放 1x → 2x → 4x → 6x (Z)"
          >
            <ZoomIn className="h-3.5 w-3.5" />
            <span className="tabular-mono">{zoomDisplay}</span>
            {!platform.isPhoneViewport && <kbd className="kbd-cap">Z</kbd>}
          </button>

          {!platform.isPhoneViewport && (
            <button
              type="button"
              onClick={() => setShowHud((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 py-1 text-xs font-medium text-[#f4f4f5] hover:bg-[#2a2a32] whitespace-nowrap"
              title="切换 EXIF/HUD (I)"
            >
              {showHud ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowSidebar((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              showSidebar
                ? 'border-[#3f3f46] bg-[#26262e] text-[#f4f4f5]'
                : 'border-[#3f3f46] bg-[#1f1f24] text-[#a1a1aa] hover:text-[#f4f4f5]'
            }`}
            title="显隐人脸/焦点特写条"
          >
            {showSidebar ? (
              <PanelRightClose className="h-3.5 w-3.5" />
            ) : (
              <PanelRight className="h-3.5 w-3.5" />
            )}
          </button>

          {!platform.isPhoneViewport && mode === 'arena' && (
            <button
              type="button"
              disabled={history.length === 0}
              onClick={handleUndo}
              className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 py-1 text-xs font-medium text-[#f4f4f5] hover:bg-[#2a2a32] disabled:opacity-40 whitespace-nowrap"
              title="撤回上一步 (Shift+Z)"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={handleEscFinish}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
              hasPendingCommit
                ? 'bg-[#10b981] text-[#0b0b0d] hover:bg-[#34d399]'
                : 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32]'
            }`}
            title="完成并写回主工作台 (Esc)"
          >
            <X className="h-3.5 w-3.5" />
            <span>{platform.isPhoneViewport ? (hasPendingCommit ? '写回' : '退出') : hasPendingCommit ? '完成并写回' : '退出对比'}</span>
            {!platform.isPhoneViewport && <kbd className="kbd-cap">Esc</kbd>}
          </button>
        </div>
      </div>

      {/* AI Referee Verdict / Error Strip */}
      {(aiGroupResult || aiError) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#26262b] bg-[#15121f] px-3 py-2 sm:px-5 shrink-0">
          {aiError ? (
            <div className="flex items-center gap-2 text-xs text-[#fda4af]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{aiError}</span>
            </div>
          ) : (
            aiGroupResult && (
              <>
                <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
                  <span className="inline-flex items-center gap-1 rounded border border-[#a855f7]/55 bg-[#a855f7]/20 px-2 py-0.5 text-[11px] font-semibold text-[#e9d5ff] shrink-0">
                    <Sparkles className="h-3 w-3 text-[#fcd34d]" />
                    AI 裁判结论
                  </span>
                  <span className="text-[#f4f4f5] truncate max-w-[260px] sm:max-w-none">
                    {aiGroupResult.summary}
                  </span>
                  {photosById[aiGroupResult.bestPhotoId] && (
                    <span className="tabular-mono text-[11px] text-[#fcd34d] shrink-0">
                      首选：{photosById[aiGroupResult.bestPhotoId].name}
                    </span>
                  )}
                </div>

                {onAdoptAiWinner && (
                  <button
                    type="button"
                    onClick={() => onAdoptAiWinner(session, aiGroupResult.bestPhotoId)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#f59e0b]/60 bg-[#1f1f24] px-3 py-1 text-xs font-semibold text-[#fcd34d] transition-colors hover:bg-[#f59e0b] hover:text-[#0b0b0d] whitespace-nowrap shrink-0"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>一键采纳 AI 推荐</span>
                  </button>
                )}
              </>
            )
          )}
        </div>
      )}

      {/* Main Split: Darkroom Comparison Canvas + Desktop Right Focus/Face Sidebar */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex flex-1 min-h-0 gap-2 p-2 sm:gap-3.5 sm:p-3.5">
          {mode === 'grid' ? (
            <div className={`grid flex-1 gap-2 sm:gap-3 min-h-0 ${gridColsClass}`}>
              {gridSlotIds.map((id, idx) => renderGridPane(id, idx))}
            </div>
          ) : isSingleMode ? (
            <div className="mx-auto flex w-full max-w-4xl flex-1 min-h-0">
              {renderArenaPane(singlePhoto, 'single')}
            </div>
          ) : (
            <div
              className={`grid flex-1 gap-2 sm:gap-3.5 min-h-0 ${
                platform.isPhoneViewport
                  ? mobileArenaLayout === 'stack'
                    ? 'grid-cols-1 grid-rows-2'
                    : 'grid-cols-2 grid-rows-1'
                  : 'grid-cols-1 md:grid-cols-2'
              }`}
            >
              {renderArenaPane(leftPhoto, 'left')}
              {renderArenaPane(rightPhoto, 'right')}
            </div>
          )}
        </div>

        {/* Desktop & Tablet Right Sidebar */}
        {!platform.isPhoneViewport && showSidebar && (
          <FocusStripSidebar
            title="同屏人脸 / 焦点特写"
            subtitle="点击任一特写，全部格位同步居中验焦点"
            regions={combinedRegions}
            loading={focusLoading}
            activeRegionId={activeRegionId}
            pinMode={pinMode}
            onSelectRegion={(r) => focusAllPanesOnPoint(r.cx, r.cy, r.id)}
            onTogglePinMode={onAddManualPin ? () => setPinMode((v) => !v) : undefined}
            onRemoveManualPin={
              onRemoveManualPin
                ? (compositeId) => {
                    const [pid, pinId] = compositeId.split('::');
                    if (pid && pinId) onRemoveManualPin(pid, pinId);
                  }
                : undefined
            }
          />
        )}
      </div>

      {/* Phone Focus Strip Bottom Sheet (when user taps Sidebar button on phone) */}
      {platform.isPhoneViewport && showSidebar && (
        <div
          className="fixed inset-0 z-60 flex flex-col justify-end bg-black/60"
          onClick={() => setShowSidebar(false)}
        >
          <div
            className="safe-pb flex max-h-[70dvh] flex-col overflow-hidden rounded-t-2xl border-t border-[#3f3f46] bg-[#101013] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#26262b] px-4 py-3 shrink-0">
              <div className="text-xs font-semibold text-[#f4f4f5]">同屏人脸 / 焦点特写</div>
              <button
                type="button"
                onClick={() => setShowSidebar(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3">
              <FocusStripSidebar
                variant="sheet"
                title="点击任一特写，全部格位同步居中验焦点"
                regions={combinedRegions}
                loading={focusLoading}
                activeRegionId={activeRegionId}
                pinMode={pinMode}
                onSelectRegion={(r) => focusAllPanesOnPoint(r.cx, r.cy, r.id)}
                onTogglePinMode={
                  onAddManualPin
                    ? () => {
                        setPinMode((v) => !v);
                        setShowSidebar(false);
                      }
                    : undefined
                }
                onRemoveManualPin={
                  onRemoveManualPin
                    ? (compositeId) => {
                        const [pid, pinId] = compositeId.split('::');
                        if (pid && pinId) onRemoveManualPin(pid, pinId);
                      }
                    : undefined
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* Bottom Filmstrip & Mode-Specific Action Bar */}
      <div className="safe-pb border-t border-[#26262b] bg-[#101013] px-3 py-2 sm:px-5 shrink-0">
        {mode === 'arena' ? (
          platform.isPhoneViewport ? (
            /* Mobile Thumb Action Bar for Arena */
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#a1a1aa]">
                <span className="tabular-mono">
                  第 {Math.min(state.round, state.totalRounds)} / {state.totalRounds} 轮
                </span>
                <div className="flex items-center gap-2">
                  {history.length > 0 && (
                    <button
                      type="button"
                      onClick={handleUndo}
                      className="inline-flex items-center gap-1 rounded border border-[#3f3f46] bg-[#1f1f24] px-2 py-0.5 text-[11px] text-[#f4f4f5]"
                    >
                      <Undo2 className="h-3 w-3" />
                      <span>撤回</span>
                    </button>
                  )}
                  {onTriggerAiJudge && (
                    <button
                      type="button"
                      disabled={aiJudging}
                      onClick={() => onTriggerAiJudge(session)}
                      className="inline-flex items-center gap-1 rounded border border-[#a855f7]/60 bg-[#1f1f24] px-2.5 py-0.5 text-[11px] font-medium text-[#e9d5ff] disabled:opacity-60"
                    >
                      {aiJudging ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Wand2 className="h-3 w-3 text-[#fcd34d]" />
                      )}
                      <span>{aiJudging ? 'AI 裁判中' : '✨ AI 裁判'}</span>
                    </button>
                  )}
                </div>
              </div>

              {isSingleMode ? (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => applyAction('single_keep', '保留为精选')}
                    className="flex h-11 items-center justify-center gap-1.5 rounded-lg bg-[#10b981] text-xs font-semibold text-[#0b0b0d]"
                  >
                    <Check className="h-4 w-4" />
                    <span>保留为精选</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyAction('single_reject', '淘汰此张')}
                    className="flex h-11 items-center justify-center gap-1.5 rounded-lg border border-[#f43f5e]/50 bg-[#1f1f24] text-xs font-medium text-[#fda4af]"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>淘汰此张</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      applyAction(
                        'keep_left',
                        isStackedPhoneArena ? '保留上图 A' : '保留左侧 A'
                      )
                    }
                    className="flex h-11 items-center justify-center rounded-lg bg-[#10b981] px-2 text-xs font-semibold text-[#0b0b0d] whitespace-nowrap"
                  >
                    {isStackedPhoneArena ? '留上图 A' : '留左 A'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applyAction(
                        'keep_right',
                        isStackedPhoneArena ? '保留下图 B' : '保留右侧 B'
                      )
                    }
                    className="flex h-11 items-center justify-center rounded-lg bg-[#10b981] px-2 text-xs font-semibold text-[#0b0b0d] whitespace-nowrap"
                  >
                    {isStackedPhoneArena ? '留下图 B' : '留右 B'}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyAction('keep_all', '本组全要')}
                    className="flex h-11 items-center justify-center rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2 text-xs font-medium text-[#6ee7b7] whitespace-nowrap"
                  >
                    全要
                  </button>
                  <button
                    type="button"
                    onClick={() => applyAction('reject_all', '本组全不要')}
                    className="flex h-11 items-center justify-center rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2 text-xs font-medium text-[#fda4af] whitespace-nowrap"
                  >
                    全不要
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* Desktop & Tablet Arena Filmstrip + Full Action Bar */
            <>
              <div className="flex items-center gap-2 overflow-x-auto pb-2 no-scrollbar">
                {session.photoIds.map((id) => {
                  const p = photosById[id];
                  if (!p) return null;
                  const src = p.thumbUrl || p.previewUrl;
                  const isLeft = state.leftId === id;
                  const isRight = state.rightId === id;
                  const isElim = state.eliminatedIds.includes(id);
                  const isWin = state.winnerIds.includes(id);

                  let badge = '待上场';
                  let borderCls = 'border-[#26262b] opacity-70';
                  let badgeCls = 'bg-black/75 text-[#a1a1aa]';

                  if (isLeft) {
                    badge = isSingleMode ? '确认中' : '对决 A';
                    borderCls = 'border-[#f59e0b] opacity-100';
                    badgeCls = 'bg-[#f59e0b] text-[#0b0b0d] font-semibold';
                  } else if (isRight) {
                    badge = '对决 B';
                    borderCls = 'border-[#f59e0b] opacity-100';
                    badgeCls = 'bg-[#f59e0b] text-[#0b0b0d] font-semibold';
                  } else if (isWin) {
                    badge = '已晋级';
                    borderCls = 'border-[#10b981] opacity-100';
                    badgeCls = 'bg-[#10b981] text-[#0b0b0d] font-semibold';
                  } else if (isElim) {
                    badge = '已淘汰';
                    borderCls = 'border-[#f43f5e]/50 opacity-35 grayscale';
                    badgeCls = 'bg-[#f43f5e]/85 text-white';
                  }

                  return (
                    <div
                      key={id}
                      className={`relative h-11 w-[66px] shrink-0 overflow-hidden rounded-md border bg-[#0b0b0d] ${borderCls}`}
                    >
                      {src && (
                        <img
                          src={src}
                          alt={p.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      )}
                      <span
                        className={`absolute inset-x-0 bottom-0 px-1 py-0.5 text-center text-[9px] leading-none ${badgeCls}`}
                      >
                        {badge}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#202026] pt-2">
                {isSingleMode ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => applyAction('single_keep', '保留为精选')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-3.5 py-1.5 text-xs font-semibold text-[#0b0b0d] hover:bg-[#34d399] whitespace-nowrap"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>保留为精选</span>
                      <kbd className="kbd-cap">←</kbd>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyAction('single_reject', '淘汰此张')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#f43f5e]/45 bg-[#f43f5e]/15 px-3.5 py-1.5 text-xs font-medium text-[#fda4af] hover:bg-[#f43f5e]/25 whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>淘汰</span>
                      <kbd className="kbd-cap">↓</kbd>
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onClick={() => applyAction('keep_left', '保留左侧 · 淘汰右侧')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#0b0b0d] hover:bg-[#34d399] whitespace-nowrap"
                    >
                      <kbd className="kbd-cap">←</kbd>
                      <span>保留左侧 A</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyAction('keep_right', '保留右侧 · 淘汰左侧')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#0b0b0d] hover:bg-[#34d399] whitespace-nowrap"
                    >
                      <span>保留右侧 B</span>
                      <kbd className="kbd-cap">→</kbd>
                    </button>

                    <span className="hidden sm:inline mx-1 h-4 w-px bg-[#26262b]" aria-hidden="true" />

                    <button
                      type="button"
                      onClick={() => applyAction('eliminate_left', '仅淘汰左侧')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1.5 text-xs text-[#f4f4f5] hover:border-[#f43f5e]/60 hover:text-[#fda4af] whitespace-nowrap"
                    >
                      <kbd className="kbd-cap">[</kbd>
                      <span>仅删左</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyAction('eliminate_right', '仅淘汰右侧')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1.5 text-xs text-[#f4f4f5] hover:border-[#f43f5e]/60 hover:text-[#fda4af] whitespace-nowrap"
                    >
                      <kbd className="kbd-cap">]</kbd>
                      <span>仅删右</span>
                    </button>
                  </div>
                )}

                {!isSingleMode && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => applyAction('keep_all', '本组全要')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1.5 text-xs text-[#6ee7b7] hover:border-[#10b981]/60 whitespace-nowrap"
                    >
                      <CheckCheck className="h-3.5 w-3.5" />
                      <span>本组全要</span>
                      <kbd className="kbd-cap">↑</kbd>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyAction('reject_all', '本组全不要')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1.5 text-xs text-[#fda4af] hover:border-[#f43f5e]/60 whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>全不要</span>
                      <kbd className="kbd-cap">↓</kbd>
                    </button>
                  </div>
                )}
              </div>
            </>
          )
        ) : (
          /* Grid Mode Bottom Bar */
          <div className="flex flex-wrap items-center justify-between gap-2">
            {session.photoIds.length > 4 ? (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="text-[11px] text-[#a1a1aa] whitespace-nowrap mr-1">
                  点击替换格位:
                </span>
                {session.photoIds.map((id) => {
                  const p = photosById[id];
                  if (!p) return null;
                  const slotIdx = gridSlotIds.indexOf(id);
                  const inGrid = slotIdx >= 0;
                  const isKeep = (gridDecisions[id] ?? getEffectiveDecision(p)) === 'keep';
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        if (inGrid) return;
                        setGridSlotIds((prev) => [...prev.slice(0, 3), id]);
                        flashToast(`已将 ${p.name} 载入格位 4`);
                      }}
                      className={`relative h-9 w-12 shrink-0 overflow-hidden rounded border transition-all ${
                        inGrid
                          ? 'border-[#f59e0b]'
                          : isKeep
                          ? 'border-[#10b981]/60 opacity-75 hover:opacity-100'
                          : 'border-[#26262b] opacity-50 hover:opacity-90'
                      }`}
                      title={p.name}
                    >
                      <img
                        src={p.thumbUrl || p.previewUrl}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                      {inGrid && (
                        <span className="absolute top-0.5 left-0.5 rounded bg-[#f59e0b] px-1 text-[9px] font-bold text-[#0b0b0d]">
                          {slotIdx + 1}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="hidden md:flex flex-wrap items-center gap-3 text-[11px] text-[#a1a1aa]">
                <span className="inline-flex items-center gap-1">
                  <kbd className="kbd-cap">1–{gridSlotIds.length}</kbd> 切换格位保留/跳过
                </span>
                <span className="text-[#3f3f46]">·</span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="kbd-cap">Z</kbd> 同步缩放 (1–6x)
                </span>
                <span className="text-[#3f3f46]">·</span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="kbd-cap">F</kbd> 合焦峰值
                </span>
                <span className="text-[#3f3f46]">·</span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="kbd-cap">E</kbd> 过曝/死黑
                </span>
              </div>
            )}

            <div className="flex items-center gap-2 shrink-0 ml-auto">
              {platform.isPhoneViewport && onTriggerAiJudge && (
                <button
                  type="button"
                  disabled={aiJudging}
                  onClick={() => onTriggerAiJudge(session)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#a855f7]/60 bg-[#1f1f24] px-2.5 py-1.5 text-xs font-medium text-[#e9d5ff] disabled:opacity-60 whitespace-nowrap"
                >
                  {aiJudging ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5 text-[#fcd34d]" />
                  )}
                  <span>AI</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const next: Record<string, PhotoDecision> = {};
                  for (const id of session.photoIds) next[id] = 'keep';
                  setGridDecisions(next);
                  setGridDirty(true);
                  flashToast('全部设为保留');
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1.5 text-xs font-medium text-[#6ee7b7] hover:border-[#10b981]/60 whitespace-nowrap"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>全部保留</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onComplete(`多图同屏对比写回 (${session.title})`, gridDecisions)
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#0b0b0d] hover:bg-[#34d399] whitespace-nowrap"
              >
                <Check className="h-3.5 w-3.5" />
                <span>写回 ({gridKeepCount} 张)</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
