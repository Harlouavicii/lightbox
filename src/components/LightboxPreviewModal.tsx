import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Crosshair,
  Flame,
  ImageOff,
  Loader2,
  PanelRight,
  PanelRightClose,
  SlidersHorizontal,
  X,
  ZoomIn,
} from 'lucide-react';
import type { AnalysisMode, FocusRegion, ManualFocusPin, PhotoItem } from '../types/lightbox';
import { getEffectiveDecision } from '../types/lightbox';
import { getEffectiveSharpness } from '../engine/imageAnalyzer';
import {
  detectLocalFocusRegions,
  getPhotoHistogram,
  type HistogramData,
} from '../engine/opticalAnalysis';
import {
  formatBytes,
  formatDateTime,
  formatExifLine,
  getDefectLabel,
  getDisplaySize,
  getExposureStatusText,
  getPhotoFormatBadge,
  getRawCompanion,
} from '../utils/formatters';
import type { PlatformInfo } from '../utils/platformUtils';
import { OpticalPhotoLayer } from './OpticalPhotoLayer';
import { FocusStripSidebar } from './FocusStripSidebar';
import { HistogramPanel } from './HistogramPanel';
import { AiCritiqueCard } from './AiCritiqueCard';
import type { AiPhotoCritiqueResult, AiPhotoEvaluation } from '../types/ai';

interface LightboxPreviewModalProps {
  photo: PhotoItem | null;
  analysisMode: AnalysisMode;
  platform: PlatformInfo;
  currentIndex?: number;
  totalCount?: number;
  onClose: () => void;
  onNavigate?: (dir: 'prev' | 'next') => void;
  onToggleDecision?: (photoId: string) => void;
  onAddManualPin?: (photoId: string, pin: ManualFocusPin) => void;
  onRemoveManualPin?: (photoId: string, pinId: string) => void;
  onDecodeRawPreview?: (photoId: string) => Promise<boolean> | void;
  aiGroupEval?: AiPhotoEvaluation;
  aiCritique?: AiPhotoCritiqueResult;
  aiCritiqueLoading?: boolean;
  aiCritiqueError?: string | null;
  onRequestAiCritique?: (photoId: string) => void;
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

export function LightboxPreviewModal({
  photo,
  analysisMode,
  platform,
  currentIndex,
  totalCount,
  onClose,
  onNavigate,
  onToggleDecision,
  onAddManualPin,
  onRemoveManualPin,
  onDecodeRawPreview,
  aiGroupEval,
  aiCritique,
  aiCritiqueLoading = false,
  aiCritiqueError = null,
  onRequestAiCritique,
}: LightboxPreviewModalProps) {
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  // FastRawViewer optical overlays
  const [showPeaking, setShowPeaking] = useState(false);
  const [showZebra, setShowZebra] = useState(false);
  const [showHistogram, setShowHistogram] = useState(true);
  const [showSidebar, setShowSidebar] = useState(() => !platform.isPhoneViewport);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [pinMode, setPinMode] = useState(false);
  const [viewSource, setViewSource] = useState<'jpg' | 'raw'>('jpg');

  // Lazy full-res ObjectURL for mobile memory-shield mode (allocated strictly while viewing)
  const [lazyPreviewUrl, setLazyPreviewUrl] = useState<string>('');

  // Cached per-photo analysis states
  const [histogramData, setHistogramData] = useState<HistogramData | null>(null);
  const [histogramLoading, setHistogramLoading] = useState(false);
  const [focusRegions, setFocusRegions] = useState<FocusRegion[]>([]);
  const [focusLoading, setFocusLoading] = useState(false);
  const [activeRegionId, setActiveRegionId] = useState<string | null>(null);
  const [activePoint, setActivePoint] = useState<{ cx: number; cy: number } | null>(null);
  const [baseImgSize, setBaseImgSize] = useState<{ width: number; height: number }>({
    width: 720,
    height: 480,
  });

  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const touchStateRef = useRef<{
    mode: 'idle' | 'pan' | 'swipe' | 'pinch';
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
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
    lastX: 0,
    lastY: 0,
    panX: 0,
    panY: 0,
    pinchStartDist: 1,
    pinchStartZoom: 1,
    moved: false,
    hadPinch: false,
  });
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });

  // Lazily create and revoke full-res ObjectURL on memory-constrained mobile devices
  useEffect(() => {
    if (
      !photo ||
      photo.previewUrl ||
      photo.isRawOnly ||
      photo.decodeUnsupportedReason ||
      !photo.file
    ) {
      setLazyPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(photo.file);
    setLazyPreviewUrl(url);
    return () => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
      setLazyPreviewUrl('');
    };
  }, [photo?.id, photo?.previewUrl, photo?.isRawOnly, photo?.decodeUnsupportedReason, photo?.file]);

  const isViewingRawPreview = Boolean(
    photo && !photo.isRawOnly && viewSource === 'raw' && photo.rawPreviewUrl
  );
  const src = photo
    ? isViewingRawPreview
      ? photo.rawPreviewUrl || ''
      : photo.decodeUnsupportedReason && !photo.rawPreviewUrl
      ? ''
      : photo.previewUrl || lazyPreviewUrl || photo.rawPreviewUrl || photo.thumbUrl
    : '';
  const activeLayerKey = photo ? `${photo.id}:${isViewingRawPreview ? 'raw' : 'jpg'}` : '';

  // Reset zoom/pan/source and blur background focus whenever Loupe switches photo
  useEffect(() => {
    if (photo && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setIsDragging(false);
    setActiveRegionId(null);
    setActivePoint(null);
    setPinMode(false);
    setViewSource('jpg');
  }, [photo?.id]);

  // Close mobile sheet if modal closes
  useEffect(() => {
    if (!photo) setMobileSheetOpen(false);
  }, [photo]);

  // Compute histogram lazily when H is enabled (or sheet opened on phone)
  const needsHistogram = Boolean(
    photo && src && (platform.isPhoneViewport ? mobileSheetOpen : showHistogram)
  );
  useEffect(() => {
    let active = true;
    if (!needsHistogram || !photo || !src) {
      setHistogramData(null);
      return;
    }
    setHistogramLoading(true);
    getPhotoHistogram(activeLayerKey, src).then((res) => {
      if (active) {
        setHistogramData(res);
        setHistogramLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [activeLayerKey, needsHistogram, photo, src]);

  // Compute local offline face/eye & salient focus regions
  const needsFocusRegions = Boolean(
    photo && src && (platform.isPhoneViewport ? mobileSheetOpen : showSidebar)
  );
  useEffect(() => {
    let active = true;
    if (!needsFocusRegions || !photo || !src) {
      if (!photo) setFocusRegions([]);
      return;
    }
    setFocusLoading(true);
    detectLocalFocusRegions(photo, src, photo.manualFocusPins ?? []).then((regions) => {
      if (active) {
        setFocusRegions(regions);
        setFocusLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [needsFocusRegions, photo, src, photo?.manualFocusPins]);

  const clampPanForZoom = useCallback(
    (nextX: number, nextY: number, z: number) => {
      if (z <= 1.01) return { x: 0, y: 0 };
      const limitX = Math.max(260, baseImgSize.width * 0.65) * (z - 1);
      const limitY = Math.max(200, baseImgSize.height * 0.65) * (z - 1);
      return {
        x: clamp(nextX, -limitX, limitX),
        y: clamp(nextY, -limitY, limitY),
      };
    },
    [baseImgSize.height, baseImgSize.width]
  );

  const cycleZoom = useCallback(() => {
    setZoom((prev) => {
      const nextStep = ZOOM_STEPS.find((z) => z > prev + 0.15) ?? 1;
      if (nextStep === 1) setPan({ x: 0, y: 0 });
      return nextStep;
    });
  }, []);

  const toggleQuickZoom = useCallback(() => {
    setZoom((prev) => {
      if (prev > 1.15) {
        setPan({ x: 0, y: 0 });
        return 1;
      }
      return 2.5;
    });
  }, []);

  const focusOnPoint = useCallback(
    (cx: number, cy: number, regionId: string | null) => {
      const targetZoom = zoom < 3.5 ? 4 : zoom;
      const nextPanX = (0.5 - cx) * baseImgSize.width * targetZoom;
      const nextPanY = (0.5 - cy) * baseImgSize.height * targetZoom;
      setZoom(targetZoom);
      setPan(clampPanForZoom(nextPanX, nextPanY, targetZoom));
      setActiveRegionId(regionId);
      setActivePoint({ cx, cy });
      if (platform.isPhoneViewport) {
        setMobileSheetOpen(false);
      }
    },
    [baseImgSize.height, baseImgSize.width, clampPanForZoom, platform.isPhoneViewport, zoom]
  );

  const handlePinClick = useCallback(
    (cx: number, cy: number) => {
      if (!photo || !onAddManualPin) return;
      const count = (photo.manualFocusPins?.length ?? 0) + 1;
      const pin: ManualFocusPin = {
        id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: `手动钉选 #${count}`,
        cx,
        cy,
      };
      onAddManualPin(photo.id, pin);
      setPinMode(false);
      if (platform.isPhoneViewport) {
        setMobileSheetOpen(true);
      } else {
        setShowSidebar(true);
      }
      setActiveRegionId(pin.id);
      setActivePoint({ cx, cy });
    },
    [onAddManualPin, photo, platform.isPhoneViewport]
  );

  // Capture-phase modal keyboard listener with range-slider safety
  useEffect(() => {
    if (!photo) return;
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

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const lower = e.key.toLowerCase();

      if (e.key === 'Escape' || e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        if (mobileSheetOpen) {
          setMobileSheetOpen(false);
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowLeft' && onNavigate) {
        e.preventDefault();
        e.stopPropagation();
        onNavigate('prev');
      } else if (e.key === 'ArrowRight' && onNavigate) {
        e.preventDefault();
        e.stopPropagation();
        onNavigate('next');
      } else if ((lower === 'k' || e.key === 'Enter') && onToggleDecision) {
        e.preventDefault();
        e.stopPropagation();
        onToggleDecision(photo.id);
      } else if (lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        cycleZoom();
      } else if (lower === 'f') {
        e.preventDefault();
        e.stopPropagation();
        setShowPeaking((v) => !v);
      } else if (lower === 'e') {
        e.preventDefault();
        e.stopPropagation();
        setShowZebra((v) => !v);
      } else if (lower === 'h') {
        e.preventDefault();
        e.stopPropagation();
        setShowHistogram((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [cycleZoom, mobileSheetOpen, onClose, onNavigate, onToggleDecision, photo]);

  if (!photo) return null;

  const sharpness = getEffectiveSharpness(photo.metrics, analysisMode);
  const exposure = getExposureStatusText(photo);
  const decision = getEffectiveDecision(photo);
  const isKeep = decision === 'keep';
  const fmtBadge = getPhotoFormatBadge(photo);
  const rawComp = getRawCompanion(photo);
  const zoomDisplay = Number.isInteger(zoom) ? `${zoom}x` : `${zoom.toFixed(1)}x`;

  const handleTriggerRawDecode = async () => {
    if (!onDecodeRawPreview || !photo) return;
    const ok = await onDecodeRawPreview(photo.id);
    if (ok && !photo.isRawOnly) {
      setViewSource('raw');
    }
  };

  // Mouse-only pointer drag (touch uses dedicated pinch/pan/swipe/double-tap handlers)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    if (pinMode || e.shiftKey || zoom <= 1.01) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragOriginRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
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

  // Full Touch Gestures: 2-finger pinch (1x-6x), 1-finger pan when zoomed, 1-finger swipe prev/next at 1x, double-tap 1x<->2.5x
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!src || pinMode) return;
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
      ts.mode = zoom > 1.02 ? 'pan' : 'swipe';
      ts.startX = t.clientX;
      ts.startY = t.clientY;
      ts.lastX = t.clientX;
      ts.lastY = t.clientY;
      ts.panX = pan.x;
      ts.panY = pan.y;
      ts.moved = false;
      ts.hadPinch = false;
      if (zoom > 1.02) setIsDragging(true);
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!src || pinMode) return;
    const ts = touchStateRef.current;

    if (ts.mode === 'pinch' && e.touches.length === 2) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const ratio = dist / ts.pinchStartDist;
      const nextZoom = clamp(ts.pinchStartZoom * ratio, MIN_ZOOM, MAX_ZOOM);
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
      ts.lastX = t.clientX;
      ts.lastY = t.clientY;
      if (Math.hypot(dx, dy) > 8) {
        ts.moved = true;
      }

      if (ts.mode === 'pan' && zoom > 1.02) {
        setPan(clampPanForZoom(ts.panX + dx, ts.panY + dy, zoom));
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!src || pinMode) return;
    const ts = touchStateRef.current;

    // If transitioning from 2 fingers to 1 finger, reset cleanly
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

    if (ts.mode === 'swipe' && !ts.hadPinch) {
      const dx = ts.lastX - ts.startX;
      const dy = ts.lastY - ts.startY;
      if (onNavigate && totalCount && totalCount > 1 && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        onNavigate(dx < 0 ? 'next' : 'prev');
        ts.mode = 'idle';
        return;
      }
    }

    // Double-tap quick zoom (1x <-> 2.5x)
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

  const renderRawDecodeControl = (compact = false) => {
    if (!photo.isRawOnly && rawComp) {
      if (photo.rawPreviewUrl) {
        return (
          <div className="inline-flex items-center rounded-md border border-[#3f3f46] bg-[#141417] p-0.5">
            <button
              type="button"
              onClick={() => setViewSource('jpg')}
              className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                !isViewingRawPreview
                  ? 'bg-[#26262e] text-[#f4f4f5]'
                  : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
              }`}
            >
              JPG 视图
            </button>
            <button
              type="button"
              onClick={() => setViewSource('raw')}
              className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                isViewingRawPreview
                  ? 'bg-[#f59e0b]/20 text-[#fcd34d]'
                  : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
              }`}
            >
              RAW 内嵌预览
            </button>
          </div>
        );
      }
      if (photo.rawPreviewStatus === 'decoding') {
        return (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#f59e0b]/45 bg-[#1f1f24] px-2.5 py-1.5 text-xs font-medium text-[#fcd34d] whitespace-nowrap">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>解析 RAW 中...</span>
          </span>
        );
      }
      if (photo.rawPreviewStatus === 'unavailable') {
        return (
          <span className="rounded-md border border-[#3f3f46] bg-[#1a1a20] px-2.5 py-1.5 text-[11px] text-[#a1a1aa] whitespace-nowrap">
            RAW 无内嵌预览
          </span>
        );
      }
      if (onDecodeRawPreview && rawComp.file) {
        return (
          <button
            type="button"
            onClick={handleTriggerRawDecode}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md border border-[#f59e0b]/55 bg-[#1f1f24] px-2.5 py-1.5 text-xs font-medium text-[#fcd34d] transition-colors hover:bg-[#2a2417] whitespace-nowrap ${
              compact ? 'w-full' : ''
            }`}
            title={`纯前端按需提取 ${rawComp.name} 内嵌 JPEG 预览`}
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>解析 RAW 预览</span>
          </button>
        );
      }
    }

    if (photo.isRawOnly && !src && onDecodeRawPreview && photo.file) {
      return (
        <button
          type="button"
          disabled={photo.rawPreviewStatus === 'decoding'}
          onClick={handleTriggerRawDecode}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md border border-[#22d3ee]/60 bg-[#1f1f24] px-2.5 py-1.5 text-xs font-medium text-[#67e8f9] transition-colors hover:bg-[#13252d] disabled:opacity-60 whitespace-nowrap ${
            compact ? 'w-full' : ''
          }`}
        >
          {photo.rawPreviewStatus === 'decoding' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Cpu className="h-3.5 w-3.5" />
          )}
          <span>{photo.rawPreviewStatus === 'decoding' ? '解析 RAW 中...' : '解析 RAW 预览'}</span>
        </button>
      );
    }

    return null;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#060608]/97 backdrop-blur-sm select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`放大审片 ${photo.name}`}
      onClick={onClose}
    >
      {/* Top Loupe Header */}
      <div
        className="safe-pt border-b border-[#26262b] bg-[#0b0b0d] px-3 py-2 sm:px-5 sm:py-2.5 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        {platform.isPhoneViewport ? (
          /* Compact Single-Row Mobile Header */
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                  isKeep
                    ? 'bg-[#10b981] text-[#0b0b0d]'
                    : 'border border-[#3f3f46] bg-[#1f1f24] text-[#d4d4d8]'
                }`}
              >
                {isKeep ? '保留' : '跳过'}
              </span>
              <span className="tabular-mono text-xs font-medium text-[#f4f4f5] truncate">
                {photo.name}
              </span>
              {typeof currentIndex === 'number' && typeof totalCount === 'number' && totalCount > 0 && (
                <span className="tabular-mono text-[11px] text-[#71717a] shrink-0">
                  {currentIndex + 1}/{totalCount}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {zoom > 1.05 && (
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="tabular-mono rounded-md border border-[#f59e0b]/60 bg-[#f59e0b]/15 px-2 py-1 text-[11px] font-semibold text-[#fcd34d]"
                >
                  {zoomDisplay} · 复位
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]"
                aria-label="关闭放大预览"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : (
          /* Desktop / Tablet Full Optical Toolbar */
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-semibold shrink-0 ${
                  isKeep
                    ? 'bg-[#10b981] text-[#0b0b0d]'
                    : 'border border-[#3f3f46] bg-[#1f1f24] text-[#d4d4d8]'
                }`}
              >
                {isKeep ? '保留' : '跳过'}
              </span>

              <span className="tabular-mono text-sm font-medium text-[#f4f4f5] truncate">
                {photo.name}
              </span>

              {typeof currentIndex === 'number' && typeof totalCount === 'number' && totalCount > 0 && (
                <span className="tabular-mono text-xs text-[#71717a] shrink-0">
                  {currentIndex + 1} / {totalCount}
                </span>
              )}

              <span
                className={`tabular-mono rounded px-1.5 py-0.5 text-[11px] font-medium shrink-0 ${
                  fmtBadge.category === 'bundled'
                    ? 'border border-[#f59e0b]/40 bg-[#f59e0b]/15 text-[#fcd34d]'
                    : fmtBadge.category === 'raw_only'
                    ? 'border border-[#22d3ee]/40 bg-[#083344]/80 text-[#67e8f9]'
                    : 'border border-[#3f3f46] bg-[#1f1f24] text-[#d4d4d8]'
                }`}
              >
                {fmtBadge.label}
              </span>

              {photo.clientPicked && (
                <span className="rounded bg-[#0891b2]/25 border border-[#22d3ee]/45 px-1.5 py-0.5 text-[10px] font-medium text-[#67e8f9] shrink-0">
                  客户选片
                </span>
              )}

              {photo.defects.length > 0 && (
                <span className="text-xs font-medium text-[#f43f5e] shrink-0">
                  {photo.defects.map(getDefectLabel).join(' / ')}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {renderRawDecodeControl(false)}

              <button
                type="button"
                onClick={() => setShowPeaking((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  showPeaking
                    ? 'border-[#f43f5e]/75 bg-[#f43f5e]/20 text-[#fda4af]'
                    : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]'
                }`}
                title="合焦峰值叠层 Focus Peaking (F)"
              >
                <Crosshair className="h-3.5 w-3.5" />
                <span>合焦峰值</span>
                <kbd className="kbd-cap">F</kbd>
              </button>

              <button
                type="button"
                onClick={() => setShowZebra((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  showZebra
                    ? 'border-[#f59e0b]/75 bg-[#f59e0b]/20 text-[#fcd34d]'
                    : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]'
                }`}
                title="过曝(红) / 死黑(蓝) 斑马纹警告 (E)"
              >
                <Flame className="h-3.5 w-3.5" />
                <span>过曝/死黑</span>
                <kbd className="kbd-cap">E</kbd>
              </button>

              <button
                type="button"
                onClick={() => setShowHistogram((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  showHistogram
                    ? 'border-[#10b981]/65 bg-[#10b981]/15 text-[#6ee7b7]'
                    : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]'
                }`}
                title="切换 RGB/亮度实时直方图 (H)"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">直方图</span>
                <kbd className="kbd-cap">H</kbd>
              </button>

              <button
                type="button"
                onClick={cycleZoom}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  zoom > 1.05
                    ? 'border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fcd34d]'
                    : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]'
                }`}
                title="切换缩放 1x → 2x → 4x → 6x (Z)"
              >
                <ZoomIn className="h-3.5 w-3.5" />
                <span className="tabular-mono">{zoomDisplay}</span>
                <kbd className="kbd-cap">Z</kbd>
              </button>

              <button
                type="button"
                onClick={() => setShowSidebar((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  showSidebar
                    ? 'border-[#3f3f46] bg-[#26262e] text-[#f4f4f5]'
                    : 'border-[#3f3f46] bg-[#1f1f24] text-[#a1a1aa] hover:text-[#f4f4f5]'
                }`}
                title="显隐右侧人脸/焦点特写条"
              >
                {showSidebar ? (
                  <PanelRightClose className="h-3.5 w-3.5" />
                ) : (
                  <PanelRight className="h-3.5 w-3.5" />
                )}
              </button>

              {onToggleDecision && (
                <button
                  type="button"
                  onClick={() => onToggleDecision(photo.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    isKeep
                      ? 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#f43f5e]/60 hover:text-[#fda4af]'
                      : 'bg-[#10b981] text-[#0b0b0d] hover:bg-[#34d399]'
                  }`}
                  title="切换保留/跳过 (K 或 Enter)"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{isKeep ? '改为跳过' : '标为保留'}</span>
                  <kbd className="kbd-cap">K</kbd>
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]"
                aria-label="关闭放大预览 (Space / Esc)"
                title="关闭 (Space / Esc)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Main Content Split: Photo Viewport + Desktop Right Sidebar */}
      <div className="flex flex-1 min-h-0 overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onDoubleClick={(e) => {
            if (!pinMode && !e.shiftKey && src) {
              if (platform.isTouchDevice) toggleQuickZoom();
              else cycleZoom();
            }
          }}
          className={`relative flex flex-1 items-center justify-center overflow-hidden touch-none ${
            platform.isPhoneViewport ? 'p-2' : 'p-4 sm:p-7'
          } ${
            pinMode
              ? 'cursor-crosshair'
              : !src
              ? 'cursor-default'
              : zoom > 1.02
              ? isDragging
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : 'cursor-zoom-in'
          }`}
        >
          {/* Floating Optical Legend Badges when Peaking, Zebra, PinMode, or RAW preview is active */}
          {(showPeaking || showZebra || pinMode || isViewingRawPreview) && (
            <div className="pointer-events-none absolute top-2.5 left-3 right-3 z-10 flex flex-wrap items-center gap-1.5 text-[11px]">
              {isViewingRawPreview && rawComp && (
                <span className="rounded border border-[#f59e0b]/55 bg-[#1b1509]/90 px-2 py-0.5 text-[#fcd34d]">
                  RAW 内嵌预览 ({rawComp.name})
                </span>
              )}
              {showPeaking && (
                <span className="rounded border border-[#f43f5e]/50 bg-black/80 px-2 py-0.5 text-[#fda4af]">
                  合焦峰值 · 霓虹红为锐利边缘
                </span>
              )}
              {showZebra && (
                <span className="rounded border border-[#3f3f46] bg-black/80 px-2 py-0.5 text-[#e4e4e7]">
                  <span className="text-[#fb7185]">红=高光≥250</span> ·{' '}
                  <span className="text-[#60a5fa]">蓝=死黑≤6</span>
                </span>
              )}
              {pinMode && (
                <span className="rounded border border-[#f59e0b]/70 bg-[#1a150a]/90 px-2 py-0.5 text-[#fcd34d]">
                  钉选模式：点按主图任意位置添加焦点特写
                </span>
              )}
            </div>
          )}

          {/* Floating Histogram fallback on desktop when Sidebar is hidden */}
          {!platform.isPhoneViewport && !showSidebar && showHistogram && src && (
            <div className="absolute bottom-4 left-4 z-10 w-60 shadow-2xl">
              <HistogramPanel data={histogramData} loading={histogramLoading} compact />
            </div>
          )}

          {/* Side Prev/Next buttons on Tablet & Desktop (phone uses swipe + thumb bar) */}
          {!platform.isPhoneViewport && onNavigate && totalCount && totalCount > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigate('prev');
                }}
                className="absolute left-4 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg border border-[#3f3f46] bg-[#141417]/85 text-[#f4f4f5] transition-colors hover:bg-[#26262e]"
                aria-label="上一张 (←)"
                title="上一张 (←)"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigate('next');
                }}
                className="absolute right-4 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg border border-[#3f3f46] bg-[#141417]/85 text-[#f4f4f5] transition-colors hover:bg-[#26262e]"
                aria-label="下一张 (→)"
                title="下一张 (→)"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          {src ? (
            <OpticalPhotoLayer
              photoId={activeLayerKey}
              src={src}
              alt={photo.name}
              zoom={zoom}
              pan={pan}
              isDragging={isDragging}
              showPeaking={showPeaking}
              showZebra={showZebra}
              activeFocusPoint={activePoint}
              regions={focusRegions}
              pinMode={pinMode}
              onPinClick={handlePinClick}
              onBaseSizeMeasured={setBaseImgSize}
            />
          ) : photo.decodeUnsupportedReason ? (
            <div className="flex max-w-md flex-col items-center rounded-xl border border-[#26262b] bg-[#141417] px-6 py-8 text-center space-y-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#f59e0b]/40 bg-[#f59e0b]/15 text-[#fcd34d]">
                <ImageOff className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <div className="tabular-mono text-sm font-semibold text-[#f4f4f5]">
                  {photo.name}
                </div>
                <div className="tabular-mono text-xs text-[#a1a1aa]">
                  {fmtBadge.label} · {formatBytes(getDisplaySize(photo))}
                </div>
              </div>
              <p className="text-xs leading-relaxed text-[#a1a1aa]">
                {photo.decodeUnsupportedReason}
              </p>
            </div>
          ) : (
            <div className="flex max-w-md flex-col items-center rounded-xl border border-[#26262b] bg-[#141417] px-6 py-8 text-center space-y-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#22d3ee]/35 bg-[#083344]/60 text-[#67e8f9]">
                <ImageOff className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <div className="tabular-mono text-sm font-semibold text-[#f4f4f5]">
                  {photo.name}
                </div>
                <div className="tabular-mono text-xs text-[#a1a1aa]">
                  {fmtBadge.label} · {formatBytes(getDisplaySize(photo))}
                </div>
              </div>
              {photo.rawPreviewStatus === 'decoding' ? (
                <div className="inline-flex items-center gap-2 text-xs text-[#fcd34d]">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在纯前端解析 RAW 内嵌 JPEG 预览...</span>
                </div>
              ) : photo.rawPreviewStatus === 'unavailable' ? (
                <p className="text-xs leading-relaxed text-[#a1a1aa]">
                  该 RAW 文件头部未包含可读取的内嵌 JPEG 预览，仍支持正常保留/跳过、XMP 星标与本地无损归档。
                </p>
              ) : onDecodeRawPreview && photo.file ? (
                <>
                  <p className="text-xs leading-relaxed text-[#a1a1aa]">
                    扫描期已跳过 RAW 字节读取以保障极速建库。点击下方按钮可在浏览器本地按需提取内嵌预览并计算锐度评分。
                  </p>
                  <button
                    type="button"
                    onClick={handleTriggerRawDecode}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#f59e0b] px-4 py-2 text-xs font-semibold text-[#0b0b0d] transition-colors hover:bg-[#fbbf24]"
                  >
                    <Cpu className="h-4 w-4" />
                    <span>按需解析 RAW 内嵌预览</span>
                  </button>
                </>
              ) : (
                <p className="text-xs text-[#a1a1aa]">
                  已恢复会话不含原始 RAW 文件句柄，仍支持保留/跳过与脚本归档。
                </p>
              )}
            </div>
          )}
        </div>

        {/* Desktop & Tablet Right Side Focus Strip Sidebar + Histogram + AI Critique */}
        {!platform.isPhoneViewport && showSidebar && (
          <FocusStripSidebar
            regions={focusRegions}
            loading={focusLoading}
            activeRegionId={activeRegionId}
            pinMode={pinMode}
            showHistogram={showHistogram}
            histogramData={histogramData}
            histogramLoading={histogramLoading}
            onSelectRegion={(r) => focusOnPoint(r.cx, r.cy, r.id)}
            onTogglePinMode={onAddManualPin && src ? () => setPinMode((v) => !v) : undefined}
            onRemoveManualPin={
              onRemoveManualPin
                ? (pinId) => onRemoveManualPin(photo.id, pinId)
                : undefined
            }
            footerSlot={
              onRequestAiCritique && src ? (
                <AiCritiqueCard
                  groupEval={aiGroupEval}
                  critique={aiCritique}
                  loading={aiCritiqueLoading}
                  error={aiCritiqueError}
                  onRequestCritique={() => onRequestAiCritique(photo.id)}
                />
              ) : undefined
            }
          />
        )}
      </div>

      {/* Phone Bottom Thumb Action Bar OR Desktop/Tablet Bottom EXIF Strip */}
      {platform.isPhoneViewport ? (
        <div
          className="safe-pb border-t border-[#26262b] bg-[#0b0b0d] px-2 pt-2 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] text-[#71717a] tabular-mono">
            <span className="truncate">{formatExifLine(photo)}</span>
            <span className="shrink-0 ml-2">
              {photo.metrics ? `综合 ${photo.qualityScore} · 锐 ${sharpness}` : fmtBadge.label}
            </span>
          </div>
          <div className="grid grid-cols-6 gap-1.5">
            <button
              type="button"
              disabled={!onNavigate || !totalCount || totalCount <= 1}
              onClick={() => onNavigate?.('prev')}
              className="flex h-11 flex-col items-center justify-center rounded-lg border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] disabled:opacity-35"
              aria-label="上一张"
            >
              <ChevronLeft className="h-4 w-4" />
              <span className="text-[10px] leading-none mt-0.5">上一张</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleDecision?.(photo.id)}
              className={`flex h-11 flex-col items-center justify-center rounded-lg font-semibold ${
                isKeep
                  ? 'bg-[#10b981] text-[#0b0b0d]'
                  : 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]'
              }`}
            >
              <Check className="h-4 w-4" />
              <span className="text-[10px] leading-none mt-0.5">{isKeep ? '已保留' : '标保留'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPeaking((v) => !v)}
              className={`flex h-11 flex-col items-center justify-center rounded-lg border ${
                showPeaking
                  ? 'border-[#f43f5e]/75 bg-[#f43f5e]/20 text-[#fda4af]'
                  : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]'
              }`}
            >
              <Crosshair className="h-4 w-4" />
              <span className="text-[10px] leading-none mt-0.5">峰值</span>
            </button>

            <button
              type="button"
              onClick={() => setShowZebra((v) => !v)}
              className={`flex h-11 flex-col items-center justify-center rounded-lg border ${
                showZebra
                  ? 'border-[#f59e0b]/75 bg-[#f59e0b]/20 text-[#fcd34d]'
                  : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]'
              }`}
            >
              <Flame className="h-4 w-4" />
              <span className="text-[10px] leading-none mt-0.5">斑马</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileSheetOpen(true)}
              className={`flex h-11 flex-col items-center justify-center rounded-lg border ${
                mobileSheetOpen
                  ? 'border-[#a855f7]/75 bg-[#a855f7]/20 text-[#e9d5ff]'
                  : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4 text-[#fcd34d]" />
              <span className="text-[10px] leading-none mt-0.5">细节/AI</span>
            </button>

            <button
              type="button"
              disabled={!onNavigate || !totalCount || totalCount <= 1}
              onClick={() => onNavigate?.('next')}
              className="flex h-11 flex-col items-center justify-center rounded-lg border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] disabled:opacity-35"
              aria-label="下一张"
            >
              <ChevronRight className="h-4 w-4" />
              <span className="text-[10px] leading-none mt-0.5">下一张</span>
            </button>
          </div>
        </div>
      ) : (
        <div
          className="safe-pb border-t border-[#26262b] bg-[#0b0b0d] px-4 py-2 sm:px-5 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mx-auto flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 text-xs text-[#a1a1aa]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {photo.exif.camera && (
                <span className="text-[#f4f4f5] font-medium">{photo.exif.camera}</span>
              )}
              <span className="tabular-mono">{formatExifLine(photo)}</span>
              <span aria-hidden="true" className="text-[#3f3f46]">·</span>
              <span className="tabular-mono">{formatDateTime(photo.timestamp)}</span>
              <span aria-hidden="true" className="text-[#3f3f46]">·</span>
              <span className="tabular-mono">
                {formatBytes(getDisplaySize(photo))}
                {rawComp && ` + ${rawComp.ext.toUpperCase()} ${formatBytes(getDisplaySize(rawComp))}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-4 tabular-mono">
              {photo.metrics && (
                <>
                  <span>
                    综合分 <strong className="text-[#f59e0b]">{photo.qualityScore}</strong>
                  </span>
                  <span>
                    锐度 <strong className="text-[#f4f4f5]">{sharpness}</strong>
                  </span>
                  <span className={exposure.tone === 'warn' ? 'text-[#f43f5e]' : 'text-[#a1a1aa]'}>
                    {exposure.label}
                  </span>
                </>
              )}
              <span className="hidden xl:inline text-[#71717a] font-sans">
                [←/→] 切图 · [K] 保留/跳过 · [Z] 缩放 · [F] 峰值 · [E] 斑马纹 · [H] 直方图 · [Space/Esc] 关闭
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Sheet Drawer: EXIF + RAW Decode + Histogram + Focus Strip + AI Critique */}
      {platform.isPhoneViewport && mobileSheetOpen && (
        <div
          className="fixed inset-0 z-60 flex flex-col justify-end bg-black/60"
          onClick={(e) => {
            e.stopPropagation();
            setMobileSheetOpen(false);
          }}
        >
          <div
            className="safe-pb flex max-h-[78dvh] flex-col overflow-hidden rounded-t-2xl border-t border-[#3f3f46] bg-[#101013] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drag Handle & Sheet Header */}
            <div className="flex flex-col items-center border-b border-[#26262b] px-4 pt-2.5 pb-2.5 shrink-0">
              <div className="h-1 w-10 rounded-full bg-[#3f3f46] mb-2" />
              <div className="flex w-full items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#f4f4f5]">
                    光学参数 · 焦点特写 · ✨ AI 评此图
                  </div>
                  <div className="tabular-mono text-[10px] text-[#71717a] truncate">
                    {photo.name} · {fmtBadge.label}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileSheetOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]"
                  aria-label="收起详情抽屉"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
              {/* EXIF + Metrics Card */}
              <div className="rounded-lg border border-[#26262b] bg-[#141417] p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[#f4f4f5]">
                    {photo.exif.camera || '拍摄参数'}
                  </span>
                  <span className="tabular-mono text-[11px] text-[#a1a1aa]">
                    {formatDateTime(photo.timestamp)}
                  </span>
                </div>
                <div className="tabular-mono text-[11px] text-[#a1a1aa]">
                  {formatExifLine(photo)} · {formatBytes(getDisplaySize(photo))}
                  {rawComp && ` + ${rawComp.ext.toUpperCase()} ${formatBytes(getDisplaySize(rawComp))}`}
                </div>
                {photo.metrics && (
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] tabular-mono">
                    <span>
                      综合 <strong className="text-[#f59e0b]">{photo.qualityScore}</strong>
                    </span>
                    <span>
                      锐度 <strong className="text-[#f4f4f5]">{sharpness}</strong>
                    </span>
                    <span className={exposure.tone === 'warn' ? 'text-[#f43f5e]' : 'text-[#10b981]'}>
                      {exposure.label}
                    </span>
                  </div>
                )}
              </div>

              {/* On-demand RAW decode / switch if applicable */}
              {renderRawDecodeControl(true)}

              {/* Focus Strip + Histogram + AI Critique in Sheet Variant */}
              <FocusStripSidebar
                variant="sheet"
                regions={focusRegions}
                loading={focusLoading}
                activeRegionId={activeRegionId}
                pinMode={pinMode}
                showHistogram={Boolean(src)}
                histogramData={histogramData}
                histogramLoading={histogramLoading}
                onSelectRegion={(r) => focusOnPoint(r.cx, r.cy, r.id)}
                onTogglePinMode={
                  onAddManualPin && src
                    ? () => {
                        setPinMode((v) => !v);
                        setMobileSheetOpen(false);
                      }
                    : undefined
                }
                onRemoveManualPin={
                  onRemoveManualPin
                    ? (pinId) => onRemoveManualPin(photo.id, pinId)
                    : undefined
                }
                footerSlot={
                  onRequestAiCritique && src ? (
                    <AiCritiqueCard
                      groupEval={aiGroupEval}
                      critique={aiCritique}
                      loading={aiCritiqueLoading}
                      error={aiCritiqueError}
                      onRequestCritique={() => onRequestAiCritique(photo.id)}
                    />
                  ) : undefined
                }
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
