import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCheck,
  Cpu,
  Eye,
  Grid2x2,
  ImageOff,
  ListChecks,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  CullSettings,
  FormatFilterTab,
  FormatMode,
  PhotoGroup,
  PhotoItem,
} from '../types/lightbox';
import { getEffectiveDecision } from '../types/lightbox';
import type {
  AiGroupJudgeResult,
  AiPhotoEvaluation,
  AiSearchFilterState,
} from '../types/ai';
import { getEffectiveSharpness } from '../engine/imageAnalyzer';
import {
  formatBytes,
  formatTimeShort,
  getDisplaySize,
  getPhotoFormatBadge,
  getPhotoFormatCategory,
  getRawCompanion,
} from '../utils/formatters';
import type { PlatformInfo } from '../utils/platformUtils';

export type ReviewFilterTab = 'all' | 'keep' | 'skip';
export type RowQuickAction = 'reject_row' | 'keep_row' | 'only_best';
export type TargetKeepPreset = 'bestPerGroup' | 'loose50' | 'strict' | 'custom';

export interface ManualRefreshResult {
  rowCount: number;
  keepCount: number;
  totalCount: number;
  ratio: number;
  manualLockedCount: number;
}

interface Stage2ReviewProps {
  platform: PlatformInfo;
  photos: PhotoItem[];
  photosById: Record<string, PhotoItem>;
  groups: PhotoGroup[];
  settings: CullSettings;
  targetKeepCount: number;
  pendingTargetKeepCount: number;
  pendingTargetPreset: TargetKeepPreset;
  hasPendingTargetRefresh: boolean;
  manualOverrideCount: number;
  undoCount: number;
  modalActive: boolean;
  canHotSwitchFormatMode: boolean;
  rawPoolStats?: { totalVisual: number; totalRaw: number };
  batchDecodingRaw?: boolean;
  onChangeFormatMode: (mode: FormatMode) => void;
  onDecodeRawPreview: (photoId: string) => void;
  onDecodePureRawsBatch: (photoIds: string[]) => void;
  onStageTargetKeepCount: (count: number) => void;
  onStageTargetPreset: (preset: 'bestPerGroup' | 'loose50' | 'strict') => void;
  onRefreshTargetKeepCount: () => ManualRefreshResult;
  onResetManualOverrides: () => void;
  onTogglePhoto: (photoId: string) => void;
  onRowAction: (groupId: string, action: RowQuickAction) => void;
  onRecallAllDefects: () => void;
  onUpdateGrouping: (partial: Partial<CullSettings>) => void;
  onRegroupNow: () => void;
  onOpenLoupe: (photoId: string, visibleOrder: string[]) => void;
  onOpenArena: (groupId: string) => void;
  onOpenCustomCompare: (photoIds: string[]) => void;
  onOpenClientMatcher: () => void;
  onUndo: () => void;
  onProceedExport: () => void;
  aiGroupResults: Record<string, AiGroupJudgeResult>;
  aiEvalByPhotoId: Record<string, AiPhotoEvaluation>;
  aiJudgingGroupIds: Record<string, boolean>;
  aiGroupErrors: Record<string, string>;
  aiSearchFilter: AiSearchFilterState | null;
  aiBatchActive: boolean;
  onOpenAiDrawer: () => void;
  onJudgeGroup: (groupId: string) => void;
  onDismissGroupAiError: (groupId: string) => void;
  onAdoptGroupAiWinner: (groupId: string, bestPhotoId: string) => void;
  onKeepAllAiSearchMatches: () => void;
  onClearAiSearch: () => void;
}

function shortDefectLabel(d: 'blur' | 'overexposed' | 'underexposed'): string {
  if (d === 'blur') return '模糊';
  if (d === 'overexposed') return '过曝';
  return '欠曝';
}

export function Stage2Review({
  platform,
  photos,
  photosById,
  groups,
  settings,
  targetKeepCount: _appliedTargetKeepCount,
  pendingTargetKeepCount,
  pendingTargetPreset,
  hasPendingTargetRefresh,
  manualOverrideCount,
  undoCount,
  modalActive,
  canHotSwitchFormatMode,
  rawPoolStats,
  batchDecodingRaw = false,
  onChangeFormatMode,
  onDecodeRawPreview,
  onDecodePureRawsBatch,
  onStageTargetKeepCount,
  onStageTargetPreset,
  onRefreshTargetKeepCount,
  onResetManualOverrides,
  onTogglePhoto,
  onRowAction,
  onRecallAllDefects,
  onUpdateGrouping,
  onRegroupNow,
  onOpenLoupe,
  onOpenArena,
  onOpenCustomCompare,
  onOpenClientMatcher,
  onUndo,
  onProceedExport,
  aiGroupResults,
  aiEvalByPhotoId,
  aiJudgingGroupIds,
  aiGroupErrors,
  aiSearchFilter,
  aiBatchActive,
  onOpenAiDrawer,
  onJudgeGroup,
  onDismissGroupAiError,
  onAdoptGroupAiWinner,
  onKeepAllAiSearchMatches,
  onClearAiSearch,
}: Stage2ReviewProps) {
  const [filterTab, setFilterTab] = useState<ReviewFilterTab>('all');
  const [formatFilter, setFormatFilter] = useState<FormatFilterTab>('all');
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [localSim, setLocalSim] = useState(settings.similarityThreshold);
  const [localWindow, setLocalWindow] = useState(settings.burstWindowSec);
  const [hoveredPhotoId, setHoveredPhotoId] = useState<string | null>(null);
  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [collapsedAiGroups, setCollapsedAiGroups] = useState<Record<string, boolean>>({});
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);

  const alwaysShowTouchActions = platform.isTouchDevice || platform.isCompactViewport;

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const hoveredPhotoRef = useRef<string | null>(null);
  const hoveredGroupRef = useRef<string | null>(null);

  hoveredPhotoRef.current = hoveredPhotoId;
  hoveredGroupRef.current = hoveredGroupId;

  useEffect(() => {
    setLocalSim(settings.similarityThreshold);
    setLocalWindow(settings.burstWindowSec);
  }, [settings.similarityThreshold, settings.burstWindowSec]);

  // Close grouping popover on outside click
  useEffect(() => {
    if (!popoverOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [popoverOpen]);

  const flashToast = (msg: string) => {
    setActionToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setActionToast(null), 1600);
  };

  // Prune any compare selection IDs no longer in photos
  useEffect(() => {
    setCompareIds((prev) => prev.filter((id) => Boolean(photosById[id])));
  }, [photosById]);

  const toggleComparePick = (photoId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(photoId)) {
        return prev.filter((id) => id !== photoId);
      }
      if (prev.length >= 4) {
        flashToast('同屏对比最多勾选 4 张照片');
        return prev;
      }
      return [...prev, photoId];
    });
  };

  const summary = useMemo(() => {
    let keep = 0;
    let skip = 0;
    let unRecalledDefects = 0;
    let bundledCount = 0;
    let jpgOnlyCount = 0;
    let rawOnlyCount = 0;
    for (const p of photos) {
      const dec = getEffectiveDecision(p);
      if (dec === 'keep') keep++;
      else {
        skip++;
        if (p.defects.length > 0) unRecalledDefects++;
      }
      const cat = getPhotoFormatCategory(p);
      if (cat === 'bundled') bundledCount++;
      else if (cat === 'raw_only') rawOnlyCount++;
      else jpgOnlyCount++;
    }
    const ratio = photos.length > 0 ? Math.round((keep / photos.length) * 100) : 0;
    const normalGroupCount = groups.filter((g) => !g.isDefectGroup).length;
    const cleanCount = photos.filter((p) => p.defects.length === 0).length;
    return {
      total: photos.length,
      keep,
      skip,
      ratio,
      unRecalledDefects,
      normalGroupCount,
      cleanCount,
      bundledCount,
      jpgOnlyCount,
      rawOnlyCount,
    };
  }, [groups, photos]);

  // Reset format filter to 'all' if hot-switching format mode empties the current format tab
  useEffect(() => {
    if (
      (formatFilter === 'bundled' && summary.bundledCount === 0) ||
      (formatFilter === 'jpg_only' && summary.jpgOnlyCount === 0) ||
      (formatFilter === 'raw_only' && summary.rawOnlyCount === 0)
    ) {
      setFormatFilter('all');
    }
  }, [formatFilter, summary.bundledCount, summary.jpgOnlyCount, summary.rawOnlyCount]);

  // Build filtered Moment Rows & flattened visible photo order (for Loupe ←/→ stepping)
  const { visibleRows, visiblePhotoOrder, undecodedVisiblePureRawIds } = useMemo(() => {
    const orderedGroups =
      filterTab === 'skip'
        ? [
            ...groups.filter((g) => g.isDefectGroup),
            ...groups.filter((g) => !g.isDefectGroup),
          ]
        : groups;

    const rows: Array<{
      group: PhotoGroup;
      visibleIds: string[];
      keptInGroup: number;
    }> = [];
    const flatOrder: string[] = [];
    const undecodedRaws: string[] = [];

    for (const g of orderedGroups) {
      let keptInGroup = 0;
      const visibleIds: string[] = [];

      for (const id of g.photoIds) {
        const p = photosById[id];
        if (!p) continue;
        const dec = getEffectiveDecision(p);
        if (dec === 'keep') keptInGroup++;

        if (aiSearchFilter && !aiSearchFilter.matchesById[id]) {
          continue;
        }

        if (formatFilter !== 'all' && getPhotoFormatCategory(p) !== formatFilter) {
          continue;
        }

        if (filterTab === 'all') {
          visibleIds.push(id);
        } else if (filterTab === 'keep' && dec === 'keep') {
          visibleIds.push(id);
        } else if (filterTab === 'skip' && (dec === 'skip' || p.defects.length > 0)) {
          visibleIds.push(id);
        }
      }

      if (visibleIds.length > 0) {
        if (aiSearchFilter) {
          visibleIds.sort(
            (a, b) =>
              (aiSearchFilter.matchesById[b]?.relevance ?? 0) -
              (aiSearchFilter.matchesById[a]?.relevance ?? 0)
          );
        }
        rows.push({ group: g, visibleIds, keptInGroup });
        flatOrder.push(...visibleIds);
        for (const vid of visibleIds) {
          const vp = photosById[vid];
          if (
            vp &&
            vp.isRawOnly &&
            !vp.thumbUrl &&
            !vp.previewUrl &&
            !vp.rawPreviewUrl &&
            vp.rawPreviewStatus !== 'unavailable' &&
            Boolean(vp.file)
          ) {
            undecodedRaws.push(vid);
          }
        }
      }
    }

    return {
      visibleRows: rows,
      visiblePhotoOrder: flatOrder,
      undecodedVisiblePureRawIds: undecodedRaws,
    };
  }, [aiSearchFilter, filterTab, formatFilter, groups, photosById]);

  const evaluatedGroupCount = useMemo(
    () => groups.filter((g) => Boolean(aiGroupResults[g.id])).length,
    [aiGroupResults, groups]
  );

  const visibleOrderRef = useRef<string[]>(visiblePhotoOrder);
  visibleOrderRef.current = visiblePhotoOrder;

  const groupsById = useMemo(() => {
    const m: Record<string, PhotoGroup> = {};
    for (const g of groups) m[g.id] = g;
    return m;
  }, [groups]);

  // Global Stage 2 Keyboard Controls (Space loupe, X/A/P row actions, Ctrl/Cmd+Z undo)
  useEffect(() => {
    if (modalActive) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextInput = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      if (isTextInput) return;

      // Global multi-level Undo (Ctrl/Cmd + Z)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (undoCount > 0) {
          onUndo();
          flashToast('已撤销上一步操作');
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // Space: Instant Hover Loupe (prioritize hovered photo even if a button has focus; prevent page scroll)
      if (e.code === 'Space' || e.key === ' ') {
        const hoverId = hoveredPhotoRef.current;
        if (hoverId) {
          e.preventDefault();
          if (target && target.tagName === 'BUTTON') {
            target.blur();
          }
          onOpenLoupe(hoverId, visibleOrderRef.current);
          return;
        }
        // Prevent accidental scroll on normal canvas area
        if (!target || target.tagName !== 'BUTTON') {
          e.preventDefault();
        }
        return;
      }

      const lower = e.key.toLowerCase();
      const hoverGid = hoveredGroupRef.current;

      if (lower === 'x' && hoverGid) {
        e.preventDefault();
        onRowAction(hoverGid, 'reject_row');
        flashToast('已将当前瞬间行全部移出');
      } else if (lower === 'a' && hoverGid) {
        e.preventDefault();
        onRowAction(hoverGid, 'keep_row');
        flashToast('已将当前瞬间行全部选入');
      } else if (lower === 'p' && hoverGid) {
        const g = groupsById[hoverGid];
        if (g && g.photoIds.length >= 2) {
          e.preventDefault();
          onOpenArena(hoverGid);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [groupsById, modalActive, onOpenArena, onOpenLoupe, onRowAction, onUndo, undoCount]);

  const hoveredPhoto = hoveredPhotoId ? photosById[hoveredPhotoId] : undefined;
  const hoveredGroup = hoveredGroupId ? groupsById[hoveredGroupId] : undefined;

  const handleManualRefreshClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    const res = onRefreshTargetKeepCount();
    const lockedSuffix =
      res.manualLockedCount > 0 ? ` · 已保留 ${res.manualLockedCount} 张手动锁定` : '';
    flashToast(
      `已手动刷新下方 ${res.rowCount} 行 · 当前保留 ${res.keepCount} / ${res.totalCount} 张 (${res.ratio}%)${lockedSuffix}`
    );
  };

  const presetButtonClass = (preset: 'bestPerGroup' | 'loose50' | 'strict') => {
    const isSelected = pendingTargetPreset === preset;
    if (isSelected) {
      return hasPendingTargetRefresh
        ? 'border-[#f59e0b]/70 bg-[#f59e0b]/15 text-[#fcd34d]'
        : 'border-[#10b981]/60 bg-[#10b981]/15 text-[#6ee7b7]';
    }
    return 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32]';
  };

  const refreshButtonClass = hasPendingTargetRefresh
    ? 'border-[#f59e0b] bg-[#f59e0b] text-[#09090b] font-semibold hover:bg-[#fbbf24] shadow-[0_0_0_2px_rgba(245,158,11,0.22)]'
    : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] font-medium hover:border-[#52525b] hover:bg-[#2a2a32]';

  return (
    <div className="flex flex-1 flex-col pb-16 md:pb-14">
      {/* Sticky Top Control Bar — Compressed on Phone, Full on Tablet & Desktop */}
      <div className="sticky top-12 sm:top-14 z-20 border-b border-[#26262b] bg-[#0b0b0d]/95 backdrop-blur-sm">
        <div className="mx-auto max-w-[1440px] px-3 py-2 sm:px-6 sm:py-3 space-y-2 sm:space-y-3">
          {/* Top Row: Target Keep Count Slider + Presets + Manual Refresh + Primary Actions */}
          <div className="flex flex-col gap-2 sm:gap-3 xl:flex-row xl:items-center xl:justify-between">
            {/* Mobile Compact Bar: Breathable Slider Row + Action Row; Single Flex Row on md+ */}
            <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-x-4 md:gap-y-2.5">
              <div className="flex items-center justify-between gap-2.5 sm:gap-3 md:justify-start min-w-0">
                <div className="flex items-center gap-2 sm:gap-3 flex-1 md:flex-none min-w-0">
                  <span className="text-[11px] sm:text-xs font-medium text-[#a1a1aa] whitespace-nowrap shrink-0">
                    目标保留
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={summary.total}
                    step={1}
                    value={Math.min(pendingTargetKeepCount, summary.total)}
                    onPointerUp={(e) => e.currentTarget.blur()}
                    onMouseUp={(e) => e.currentTarget.blur()}
                    onTouchEnd={(e) => e.currentTarget.blur()}
                    onChange={(e) => onStageTargetKeepCount(Number(e.target.value))}
                    aria-label="目标保留张数"
                    className={`flex-1 md:flex-none md:w-40 lg:w-44 ${
                      hasPendingTargetRefresh ? 'accent-[#f59e0b]' : 'accent-[#10b981]'
                    }`}
                  />
                </div>

                {hasPendingTargetRefresh ? (
                  <span className="tabular-mono text-[11px] sm:text-xs text-[#f4f4f5] whitespace-nowrap shrink-0 pl-0.5">
                    <span className="text-[#fcd34d] font-semibold">
                      目标 {pendingTargetKeepCount}
                      <span className="hidden sm:inline"> 张</span>
                    </span>
                    <span className="mx-1 text-[#52525b]">·</span>
                    <span className="hidden sm:inline text-[#a1a1aa]">当前已保留 </span>
                    <span className="sm:hidden text-[#a1a1aa]">已留 </span>
                    <strong className="text-[#10b981]">{summary.keep}</strong>
                    <span className="text-[#a1a1aa]">/{summary.total}</span>
                    <span className="ml-1 text-[#71717a]">({summary.ratio}%)</span>
                  </span>
                ) : (
                  <span className="tabular-mono text-xs text-[#f4f4f5] whitespace-nowrap shrink-0 pl-1">
                    <span className="hidden sm:inline">已保留 </span>
                    <strong className="text-[#10b981]">{summary.keep}</strong>/{summary.total}
                    <span className="hidden sm:inline"> 张</span>
                    <span className="ml-1 text-[#a1a1aa]">({summary.ratio}%)</span>
                  </span>
                )}
              </div>

              {/* Mobile Quick Actions (Undo + AI + Tools | Refresh + Export) with comfortable breathing room */}
              <div className="flex md:hidden items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    disabled={undoCount === 0}
                    onClick={() => {
                      onUndo();
                      flashToast('已撤销上一步');
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 text-[11px] font-medium text-[#f4f4f5] disabled:opacity-40 whitespace-nowrap"
                    aria-label="撤销"
                    title="撤销"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    <span>撤销</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAiDrawer}
                    className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-medium whitespace-nowrap ${
                      aiBatchActive || aiSearchFilter
                        ? 'border-[#a855f7]/75 bg-[#a855f7]/20 text-[#e9d5ff]'
                        : 'border-[#a855f7]/55 bg-[#1f1f24] text-[#e9d5ff]'
                    }`}
                  >
                    {aiBatchActive ? (
                      <Loader2 className="h-3 w-3 animate-spin text-[#c084fc]" />
                    ) : (
                      <Sparkles className="h-3 w-3 text-[#c084fc]" />
                    )}
                    <span>AI</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileToolsOpen((v) => !v)}
                    className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-medium whitespace-nowrap ${
                      mobileToolsOpen
                        ? 'border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fcd34d]'
                        : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]'
                    }`}
                    aria-label="展开更多工具"
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    <span>预设</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleManualRefreshClick}
                    className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-[11px] transition-colors whitespace-nowrap ${refreshButtonClass}`}
                    title="按当前目标张数手动刷新下方横向瞬间行"
                  >
                    {hasPendingTargetRefresh && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[#09090b] animate-pulse shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <RefreshCw className="h-3 w-3 shrink-0" />
                    <span>刷新</span>
                  </button>

                  <button
                    type="button"
                    onClick={onProceedExport}
                    className="inline-flex h-8 items-center gap-1 rounded-md bg-[#f59e0b] px-2.5 text-[11px] font-semibold text-[#0b0b0d] whitespace-nowrap shrink-0"
                  >
                    <span>导出</span>
                    <span className="tabular-mono">({summary.keep})</span>
                  </button>
                </div>
              </div>

              {/* Quick Presets + Adjacent Manual Refresh Button (Tablet & Desktop always visible) */}
              <div className="hidden md:flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onStageTargetPreset('bestPerGroup');
                  }}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${presetButtonClass(
                    'bestPerGroup'
                  )}`}
                >
                  每组最佳
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onStageTargetPreset('loose50');
                  }}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${presetButtonClass(
                    'loose50'
                  )}`}
                >
                  宽松 50%
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onStageTargetPreset('strict');
                  }}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${presetButtonClass(
                    'strict'
                  )}`}
                >
                  严格精选
                </button>
                <button
                  type="button"
                  onClick={handleManualRefreshClick}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition-colors whitespace-nowrap ${refreshButtonClass}`}
                  title="点击手动按当前目标张数重算并刷新下方横向瞬间行"
                >
                  {hasPendingTargetRefresh && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-[#09090b] animate-pulse shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <RefreshCw className="h-3 w-3 shrink-0" />
                  <span>刷新</span>
                </button>
              </div>
            </div>

            {/* Mobile Expandable Secondary Tools Drawer (Presets + Adjacent Refresh + Client List + Reset + Regroup) */}
            {mobileToolsOpen && (
              <div className="md:hidden rounded-lg border border-[#26262b] bg-[#141417] p-2.5 space-y-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onStageTargetPreset('bestPerGroup');
                    }}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${presetButtonClass(
                      'bestPerGroup'
                    )}`}
                  >
                    每组最佳
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onStageTargetPreset('loose50');
                    }}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${presetButtonClass(
                      'loose50'
                    )}`}
                  >
                    宽松 50%
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onStageTargetPreset('strict');
                    }}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${presetButtonClass(
                      'strict'
                    )}`}
                  >
                    严格精选
                  </button>
                  <button
                    type="button"
                    onClick={handleManualRefreshClick}
                    className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] whitespace-nowrap ${refreshButtonClass}`}
                  >
                    {hasPendingTargetRefresh && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[#09090b] animate-pulse shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <RefreshCw className="h-3 w-3 shrink-0" />
                    <span>刷新</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileToolsOpen(false);
                      onOpenClientMatcher();
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1 text-[11px] font-medium text-[#67e8f9] whitespace-nowrap"
                  >
                    <ListChecks className="h-3 w-3" />
                    <span>客户清单</span>
                  </button>
                  {manualOverrideCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onResetManualOverrides();
                        flashToast('已重置手动锁定并恢复当前目标建议');
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1 text-[11px] font-medium text-[#fcd34d] whitespace-nowrap"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>重置手动 ({manualOverrideCount})</span>
                    </button>
                  )}
                </div>

                {/* Inline Grouping Tuning for Mobile */}
                <div className="grid grid-cols-2 gap-3 border-t border-[#26262b] pt-2">
                  <div>
                    <div className="flex justify-between text-[10px] text-[#a1a1aa]">
                      <span>相似度</span>
                      <span className="tabular-mono text-[#f4f4f5]">≤{localSim}</span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={26}
                      step={1}
                      value={localSim}
                      onChange={(e) => setLocalSim(Number(e.target.value))}
                      onTouchEnd={(e) => {
                        e.currentTarget.blur();
                        onUpdateGrouping({
                          similarityThreshold: localSim,
                          burstWindowSec: localWindow,
                        });
                      }}
                      onMouseUp={(e) => {
                        e.currentTarget.blur();
                        onUpdateGrouping({
                          similarityThreshold: localSim,
                          burstWindowSec: localWindow,
                        });
                      }}
                      className="mt-1 w-full accent-[#f59e0b]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[10px] text-[#a1a1aa]">
                      <span>连拍窗</span>
                      <span className="tabular-mono text-[#f4f4f5]">{localWindow}s</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={120}
                      step={1}
                      value={localWindow}
                      onChange={(e) => setLocalWindow(Number(e.target.value))}
                      onTouchEnd={(e) => {
                        e.currentTarget.blur();
                        onUpdateGrouping({
                          similarityThreshold: localSim,
                          burstWindowSec: localWindow,
                        });
                      }}
                      onMouseUp={(e) => {
                        e.currentTarget.blur();
                        onUpdateGrouping({
                          similarityThreshold: localSim,
                          burstWindowSec: localWindow,
                        });
                      }}
                      className="mt-1 w-full accent-[#f59e0b]"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Right Controls (Tablet & Desktop): Reset Manual, Undo, AI, Client, Grouping Popover, Primary CTA */}
            <div className="hidden md:flex flex-wrap items-center gap-2 shrink-0">
              {manualOverrideCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onResetManualOverrides();
                    flashToast('已重置所有手动锁定，恢复引擎建议');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#f59e0b]/60 hover:text-[#fcd34d] whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>重置手动调整</span>
                  <span className="tabular-mono text-[#f59e0b]">({manualOverrideCount})</span>
                </button>
              )}

              <button
                type="button"
                disabled={undoCount === 0}
                onClick={() => {
                  onUndo();
                  flashToast('已撤销上一步');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#52525b] hover:bg-[#2a2a32] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                title={`全局撤销 (${platform.undoShortcutLabel})`}
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>撤销</span>
                {undoCount > 0 && (
                  <span className="tabular-mono text-[11px] text-[#a1a1aa]">{undoCount}</span>
                )}
              </button>

              <button
                type="button"
                onClick={onOpenAiDrawer}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  aiBatchActive || aiSearchFilter
                    ? 'border-[#a855f7]/75 bg-[#a855f7]/20 text-[#e9d5ff] hover:bg-[#a855f7]/30'
                    : 'border-[#a855f7]/55 bg-[#1f1f24] text-[#f4f4f5] hover:border-[#a855f7] hover:bg-[#271e36] hover:text-[#e9d5ff]'
                }`}
                title="打开 Gemini AI 整场批量评片与自然语言找片抽屉"
              >
                {aiBatchActive ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#c084fc]" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-[#c084fc]" />
                )}
                <span>✨ AI 辅助选片</span>
                {evaluatedGroupCount > 0 && (
                  <span className="tabular-mono rounded bg-[#a855f7]/25 px-1 text-[10px] text-[#e9d5ff]">
                    {evaluatedGroupCount}/{groups.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={onOpenClientMatcher}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#22d3ee]/60 hover:text-[#67e8f9] whitespace-nowrap"
                title="粘贴客户微信/表格编号清单智能匹配"
              >
                <ListChecks className="h-3.5 w-3.5 text-[#22d3ee]" />
                <span>客户清单匹配</span>
              </button>

              {/* Grouping Tuning Popover */}
              <div ref={popoverRef} className="relative">
                <button
                  type="button"
                  onClick={() => setPopoverOpen((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    popoverOpen
                      ? 'border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fcd34d]'
                      : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32]'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>分组调参</span>
                </button>

                {popoverOpen && (
                  <div className="absolute right-0 top-full z-30 mt-2 w-80 rounded-xl border border-[#3f3f46] bg-[#141417] p-4 shadow-2xl">
                    <div className="flex items-center justify-between pb-2.5 border-b border-[#26262b]">
                      <span className="text-xs font-semibold text-[#f4f4f5]">
                        相似连拍聚类调参
                      </span>
                      <button
                        type="button"
                        onClick={() => setPopoverOpen(false)}
                        className="text-[#a1a1aa] hover:text-[#f4f4f5]"
                        aria-label="关闭调参浮层"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-3.5 space-y-4">
                      <div>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#a1a1aa]">视觉相似度阈值 (dHash)</span>
                          <span className="tabular-mono text-[#f4f4f5]">≤ {localSim} bit</span>
                        </div>
                        <input
                          type="range"
                          min={4}
                          max={26}
                          step={1}
                          value={localSim}
                          onChange={(e) => setLocalSim(Number(e.target.value))}
                          onPointerUp={(e) => e.currentTarget.blur()}
                          onMouseUp={(e) => {
                            e.currentTarget.blur();
                            onUpdateGrouping({
                              similarityThreshold: localSim,
                              burstWindowSec: localWindow,
                            });
                          }}
                          onTouchEnd={(e) => {
                            e.currentTarget.blur();
                            onUpdateGrouping({
                              similarityThreshold: localSim,
                              burstWindowSec: localWindow,
                            });
                          }}
                          className="mt-2 w-full accent-[#f59e0b]"
                        />
                        <div className="mt-1 flex justify-between text-[10px] text-[#71717a]">
                          <span>更严格 (4)</span>
                          <span>更宽松 (26)</span>
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#a1a1aa]">连拍时间窗口</span>
                          <span className="tabular-mono text-[#f4f4f5]">{localWindow} 秒</span>
                        </div>
                        <input
                          type="range"
                          min={2}
                          max={120}
                          step={1}
                          value={localWindow}
                          onChange={(e) => setLocalWindow(Number(e.target.value))}
                          onPointerUp={(e) => e.currentTarget.blur()}
                          onMouseUp={(e) => {
                            e.currentTarget.blur();
                            onUpdateGrouping({
                              similarityThreshold: localSim,
                              burstWindowSec: localWindow,
                            });
                          }}
                          onTouchEnd={(e) => {
                            e.currentTarget.blur();
                            onUpdateGrouping({
                              similarityThreshold: localSim,
                              burstWindowSec: localWindow,
                            });
                          }}
                          className="mt-2 w-full accent-[#f59e0b]"
                        />
                        <div className="mt-1 flex justify-between text-[10px] text-[#71717a]">
                          <span>2 秒</span>
                          <span>120 秒</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          onUpdateGrouping({
                            similarityThreshold: localSim,
                            burstWindowSec: localWindow,
                          });
                          onRegroupNow();
                          setPopoverOpen(false);
                          flashToast('已按新参数重新完成连拍分组');
                        }}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3 py-2 text-xs font-medium text-[#f4f4f5] hover:border-[#f59e0b]/60 hover:bg-[#2a2a32]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>立即重新分组</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Primary CTA to Stage 3 Export */}
              <button
                type="button"
                onClick={onProceedExport}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#f59e0b] px-4 py-1.5 text-xs font-semibold text-[#0b0b0d] transition-colors hover:bg-[#fbbf24] whitespace-nowrap"
              >
                <span>确认精选，去导出 ({summary.keep} 张)</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Second Row: Scrollable on Phone (<768px), Cleanly Wrapped on Tablet (md+) & Desktop so all 4 Format Mode buttons are 100% visible */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar border-t border-[#1e1e24] pt-2 md:flex-wrap md:justify-between md:overflow-visible">
            <div className="flex items-center gap-2 shrink-0 md:flex-wrap">
              <div className="inline-flex items-center gap-1 rounded-lg border border-[#26262b] bg-[#141417] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setFilterTab('all')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                    filterTab === 'all'
                      ? 'bg-[#26262e] text-[#f4f4f5]'
                      : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                  }`}
                >
                  <span>全部</span>
                  <span className="tabular-mono text-[10px] sm:text-[11px] text-[#71717a]">
                    {summary.total}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setFilterTab('keep')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                    filterTab === 'keep'
                      ? 'bg-[#10b981]/20 text-[#6ee7b7]'
                      : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                  }`}
                >
                  <span>仅保留</span>
                  <span className="tabular-mono text-[10px] sm:text-[11px]">{summary.keep}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFilterTab('skip')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                    filterTab === 'skip'
                      ? 'bg-[#f43f5e]/20 text-[#fda4af]'
                      : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                  }`}
                >
                  <span>跳过/废片</span>
                  <span className="tabular-mono text-[10px] sm:text-[11px]">{summary.skip}</span>
                </button>
              </div>

              {/* Format Filter Capsules */}
              <div className="inline-flex items-center gap-1 rounded-lg border border-[#26262b] bg-[#141417] p-0.5 shrink-0">
                {(
                  [
                    { id: 'all', label: '全部格式', count: summary.total },
                    { id: 'bundled', label: 'RAW+JPG', count: summary.bundledCount },
                    { id: 'jpg_only', label: '纯 JPG', count: summary.jpgOnlyCount },
                    { id: 'raw_only', label: '纯 RAW', count: summary.rawOnlyCount },
                  ] as const
                ).map((item) => {
                  const active = formatFilter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFormatFilter(item.id)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? item.id === 'bundled'
                            ? 'bg-[#f59e0b]/20 text-[#fcd34d]'
                            : item.id === 'raw_only'
                            ? 'bg-[#0891b2]/25 text-[#67e8f9]'
                            : 'bg-[#26262e] text-[#f4f4f5]'
                          : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                      }`}
                    >
                      <span>{item.label}</span>
                      <span className="tabular-mono text-[10px] opacity-80">{item.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 md:flex-wrap">
              {actionToast && (
                <span className="hidden md:inline-block rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1 text-[11px] font-medium text-[#fcd34d] whitespace-nowrap">
                  {actionToast}
                </span>
              )}

              {/* Hot-Switchable 4-way Format Mode Selector */}
              <div
                className="inline-flex items-center gap-1 rounded-lg border border-[#26262b] bg-[#141417] p-0.5 shrink-0 md:flex-wrap"
                title={
                  canHotSwitchFormatMode
                    ? `即时热切换格式模式（素材池含 ${rawPoolStats?.totalVisual ?? 0} JPG / ${rawPoolStats?.totalRaw ?? 0} RAW，保留已手动标记）`
                    : '从本地缓存恢复的会话不含原始素材池，重新导入后可热切换格式模式'
                }
              >
                <span className="hidden xl:inline px-1.5 text-[10px] text-[#71717a] whitespace-nowrap">
                  格式模式
                </span>
                {(
                  [
                    { id: 'bundle', label: 'JPG+RAW 捆绑' },
                    { id: 'separate', label: '拆开独立选' },
                    { id: 'jpg_only', label: '仅 JPG' },
                    { id: 'raw_only', label: '仅 RAW' },
                  ] as const
                ).map((opt) => {
                  const active = settings.formatMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!canHotSwitchFormatMode}
                      onClick={() => {
                        if (opt.id === settings.formatMode) return;
                        onChangeFormatMode(opt.id);
                        flashToast(`已热切换为「${opt.label}」模式`);
                      }}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed ${
                        active
                          ? 'border border-[#f59e0b]/55 bg-[#1f1f24] text-[#fcd34d]'
                          : 'border border-transparent text-[#a1a1aa] hover:bg-[#1a1a20] hover:text-[#f4f4f5]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* Batch on-demand decode for visible pure RAW cards */}
              {undecodedVisiblePureRawIds.length > 0 && (
                <button
                  type="button"
                  disabled={batchDecodingRaw}
                  onClick={() => {
                    onDecodePureRawsBatch(undecodedVisiblePureRawIds);
                    flashToast(`开始按需解析 ${undecodedVisiblePureRawIds.length} 张纯 RAW 内嵌预览...`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#22d3ee]/55 bg-[#1f1f24] px-2.5 py-1 text-[11px] sm:text-xs font-medium text-[#67e8f9] transition-colors hover:bg-[#12252e] disabled:opacity-55 whitespace-nowrap shrink-0"
                >
                  {batchDecodingRaw ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Cpu className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {batchDecodingRaw
                      ? '解析中...'
                      : `按需解析纯 RAW (${undecodedVisiblePureRawIds.length})`}
                  </span>
                </button>
              )}

              {summary.unRecalledDefects > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onRecallAllDefects();
                    flashToast(`已一键召回全部 ${summary.unRecalledDefects} 张废片`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#10b981]/60 hover:text-[#6ee7b7] whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>召回废片 ({summary.unRecalledDefects})</span>
                </button>
              )}
            </div>
          </div>

          {/* Pending Manual Refresh Amber Hint Banner (Zero auto-refresh timer; clean across 390px / 820px / 1400px) */}
          {hasPendingTargetRefresh && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-lg border border-[#f59e0b]/45 bg-[#1b1509] px-3 py-1.5 text-[11px] sm:text-xs text-[#fcd34d]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2 w-2 rounded-full bg-[#f59e0b] animate-pulse shrink-0"
                  aria-hidden="true"
                />
                <span className="hidden sm:inline truncate">
                  目标已改为 <strong className="tabular-mono">{pendingTargetKeepCount}</strong> 张，请点击「刷新」手动更新下方横向行
                </span>
                <span className="sm:hidden truncate">
                  目标已调至 <strong className="tabular-mono">{pendingTargetKeepCount}</strong> 张 · 请点「刷新」
                </span>
              </div>
              <button
                type="button"
                onClick={handleManualRefreshClick}
                className="inline-flex items-center gap-1 rounded-md bg-[#f59e0b] px-2.5 py-1 text-[11px] font-semibold text-[#09090b] transition-colors hover:bg-[#fbbf24] whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3 w-3" />
                <span>立即刷新</span>
              </button>
            </div>
          )}

          {/* Mobile Compact Toast Banner (when manual refresh or undo occurs on phone) */}
          {actionToast && !hasPendingTargetRefresh && (
            <div className="md:hidden rounded-md border border-[#3f3f46] bg-[#1a1814] px-2.5 py-1 text-[11px] font-medium text-[#fcd34d] truncate">
              {actionToast}
            </div>
          )}

          {/* Active AI Natural-Language Search Filter Strip */}
          {aiSearchFilter && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-[#a855f7]/50 bg-[#191326] px-3.5 py-2">
              <div className="flex items-center gap-2 min-w-0 text-xs">
                <Search className="h-3.5 w-3.5 text-[#c084fc] shrink-0" />
                <span className="font-medium text-[#e9d5ff] truncate">
                  AI 筛选：{aiSearchFilter.query}
                </span>
                <span className="tabular-mono rounded border border-[#a855f7]/45 bg-[#241838] px-1.5 py-0.5 text-[11px] font-semibold text-[#fcd34d] shrink-0">
                  命中 {aiSearchFilter.orderedPhotoIds.length} 张
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {aiSearchFilter.orderedPhotoIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onKeepAllAiSearchMatches();
                      flashToast(
                        `已将 AI 命中的 ${aiSearchFilter.orderedPhotoIds.length} 张照片标为保留`
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-[#10b981] px-2.5 py-1 text-[11px] font-semibold text-[#0b0b0d] hover:bg-[#34d399] whitespace-nowrap"
                  >
                    <Check className="h-3 w-3" />
                    <span>全部标为保留</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClearAiSearch}
                  className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1 text-[11px] font-medium text-[#f4f4f5] hover:bg-[#2a2a32] whitespace-nowrap"
                >
                  <X className="h-3 w-3" />
                  <span>清除 AI 筛选</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Single-Page Moment Rows Stream */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 py-4 sm:px-6 sm:py-5 space-y-3.5 sm:space-y-4">
        {visibleRows.length === 0 ? (
          <div className="rounded-xl border border-[#26262b] bg-[#141417] py-16 text-center text-xs text-[#a1a1aa] space-y-3">
            <div>
              {aiSearchFilter
                ? `AI 筛选「${aiSearchFilter.query}」在当前标签页下暂无命中照片。`
                : '当前筛选条件下暂无照片，可切换上方标签页查看全部瞬间。'}
            </div>
            {aiSearchFilter && (
              <button
                type="button"
                onClick={onClearAiSearch}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3 py-1.5 text-xs font-medium text-[#f4f4f5] hover:bg-[#2a2a32]"
              >
                <X className="h-3.5 w-3.5" />
                <span>清除 AI 筛选，查看全部照片</span>
              </button>
            )}
          </div>
        ) : (
          visibleRows.map(({ group, visibleIds, keptInGroup }) => {
            const firstPhoto = photosById[group.photoIds[0]];
            const lastPhoto = photosById[group.photoIds[group.photoIds.length - 1]];
            const isRowHovered = hoveredGroupId === group.id;
            const groupAiResult = aiGroupResults[group.id];
            const isAiJudging = Boolean(aiJudgingGroupIds[group.id]);
            const groupAiError = aiGroupErrors[group.id];
            const isAiExpanded = Boolean(groupAiResult && !collapsedAiGroups[group.id]);
            const timeLabel =
              firstPhoto && lastPhoto
                ? firstPhoto.id === lastPhoto.id
                  ? formatTimeShort(firstPhoto.timestamp)
                  : `${formatTimeShort(firstPhoto.timestamp)} – ${formatTimeShort(lastPhoto.timestamp)}`
                : '';

            return (
              <section
                key={group.id}
                onMouseEnter={() => setHoveredGroupId(group.id)}
                onMouseLeave={() => {
                  setHoveredGroupId((curr) => (curr === group.id ? null : curr));
                }}
                className={`group/row rounded-xl border p-3 sm:p-4 transition-colors ${
                  group.isDefectGroup
                    ? isRowHovered
                      ? 'border-[#f43f5e]/45 bg-[#151215]'
                      : 'border-[#f43f5e]/25 bg-[#141417]'
                    : isRowHovered
                    ? 'border-[#3f3f46] bg-[#16161a]'
                    : 'border-[#26262b] bg-[#141417]'
                }`}
              >
                {/* Moment Row Header — Always visible on Touch/Phone/Tablet; Hover-reveal on Desktop */}
                <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between min-h-[30px]">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <span
                      className={`tabular-mono text-xs font-semibold ${
                        group.isDefectGroup ? 'text-[#f43f5e]' : 'text-[#f59e0b]'
                      }`}
                    >
                      {group.isDefectGroup ? '疑似废片' : `瞬间 #${group.index}`}
                    </span>
                    <span className="text-xs sm:text-sm font-medium text-[#f4f4f5] truncate">
                      {group.label || `连拍瞬间 ${group.index}`}
                    </span>
                    <span aria-hidden="true" className="text-[#3f3f46]">·</span>
                    <span className="tabular-mono text-[11px] sm:text-xs text-[#a1a1aa]">
                      {group.photoIds.length} 张
                    </span>
                    {timeLabel && (
                      <>
                        <span aria-hidden="true" className="hidden sm:inline text-[#3f3f46]">·</span>
                        <span className="hidden sm:inline tabular-mono text-xs text-[#71717a]">
                          {timeLabel}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true" className="text-[#3f3f46]">·</span>
                    <span
                      className={`tabular-mono text-[11px] sm:text-xs font-medium ${
                        keptInGroup > 0 ? 'text-[#10b981]' : 'text-[#71717a]'
                      }`}
                    >
                      保留 {keptInGroup}/{group.photoIds.length}
                    </span>
                  </div>

                  {/* Row Actions: Always visible on touch / <1024px; hover-reveal on desktop mouse */}
                  <div
                    className={`flex flex-wrap items-center gap-1.5 shrink-0 transition-opacity duration-150 ${
                      alwaysShowTouchActions || isRowHovered || isAiJudging
                        ? 'opacity-100 pointer-events-auto'
                        : 'opacity-0 pointer-events-none group-focus-within/row:opacity-100 group-focus-within/row:pointer-events-auto'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isAiJudging}
                      onClick={() => {
                        if (groupAiResult) {
                          setCollapsedAiGroups((prev) => ({
                            ...prev,
                            [group.id]: !prev[group.id],
                          }));
                        } else {
                          onJudgeGroup(group.id);
                        }
                      }}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 sm:px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
                        groupAiResult
                          ? 'border-[#a855f7]/65 bg-[#a855f7]/20 text-[#e9d5ff] hover:bg-[#a855f7]/30'
                          : 'border-[#a855f7]/50 bg-[#1f1f24] text-[#e9d5ff] hover:border-[#a855f7] hover:bg-[#281e36]'
                      }`}
                      title={
                        groupAiResult
                          ? '展开或收起本组 AI 评片总结与一键采纳'
                          : '按需发送 ≤512px 缩略图，让 Gemini AI 评估本组最佳成片'
                      }
                    >
                      {isAiJudging ? (
                        <Loader2 className="h-3 w-3 animate-spin text-[#c084fc]" />
                      ) : (
                        <Wand2 className="h-3 w-3 text-[#fcd34d]" />
                      )}
                      <span>
                        {isAiJudging
                          ? 'AI 中...'
                          : groupAiResult
                          ? '✨ AI 已评'
                          : '✨ AI'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onRowAction(group.id, 'reject_row');
                        flashToast('整行已移出');
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 sm:px-2.5 py-1 text-[11px] font-medium text-[#f4f4f5] hover:border-[#f43f5e]/60 hover:text-[#fda4af] whitespace-nowrap"
                      title="整行移出 (X)"
                    >
                      <span className="sm:hidden">移出</span>
                      <span className="hidden sm:inline">整行移出</span>
                      <kbd className="kbd-cap hidden lg:inline-flex">X</kbd>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onRowAction(group.id, 'keep_row');
                        flashToast('整行已选入');
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 sm:px-2.5 py-1 text-[11px] font-medium text-[#f4f4f5] hover:border-[#10b981]/60 hover:text-[#6ee7b7] whitespace-nowrap"
                      title="整行选入 (A)"
                    >
                      <CheckCheck className="h-3 w-3" />
                      <span className="sm:hidden">选入</span>
                      <span className="hidden sm:inline">整行选入</span>
                      <kbd className="kbd-cap hidden lg:inline-flex">A</kbd>
                    </button>

                    {!group.isDefectGroup && group.photoIds.length >= 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          onRowAction(group.id, 'only_best');
                          flashToast('已设为仅留本组最佳 1 张');
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 sm:px-2.5 py-1 text-[11px] font-medium text-[#f4f4f5] hover:border-[#f59e0b]/60 hover:text-[#fcd34d] whitespace-nowrap"
                      >
                        <Sparkles className="h-3 w-3 text-[#f59e0b]" />
                        <span>只留最佳</span>
                      </button>
                    )}

                    {group.photoIds.length >= 2 && (
                      <button
                        type="button"
                        onClick={() => onOpenArena(group.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#f59e0b]/50 bg-[#f59e0b]/15 px-2 sm:px-2.5 py-1 text-[11px] font-medium text-[#fcd34d] hover:bg-[#f59e0b]/25 whitespace-nowrap"
                        title="打开 A/B 擂台对比 (P)"
                      >
                        <Swords className="h-3 w-3" />
                        <span className="sm:hidden">对比</span>
                        <span className="hidden sm:inline">A/B 擂台</span>
                        <kbd className="kbd-cap hidden lg:inline-flex">P</kbd>
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline AI Group Verdict Bar or Error */}
                {groupAiError && (
                  <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-[#f43f5e]/45 bg-[#241217] px-3 py-2 text-xs text-[#fda4af]">
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{groupAiError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDismissGroupAiError(group.id)}
                      className="rounded border border-[#f43f5e]/40 bg-[#1f1f24] px-2 py-0.5 text-[11px] text-[#f4f4f5] hover:bg-[#2a2a32] shrink-0"
                    >
                      关闭
                    </button>
                  </div>
                )}

                {isAiExpanded && groupAiResult && (
                  <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-[#a855f7]/40 bg-[#171321] px-3.5 py-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
                      <span className="inline-flex items-center gap-1 rounded border border-[#a855f7]/55 bg-[#a855f7]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#e9d5ff] shrink-0">
                        <Sparkles className="h-2.5 w-2.5 text-[#fcd34d]" />
                        AI 评片
                      </span>
                      <span className="text-[#f4f4f5]">{groupAiResult.summary}</span>
                      {photosById[groupAiResult.bestPhotoId] && (
                        <span className="tabular-mono text-[11px] text-[#fcd34d] shrink-0">
                          首选 {photosById[groupAiResult.bestPhotoId].name}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onAdoptGroupAiWinner(group.id, groupAiResult.bestPhotoId);
                          flashToast('已采纳本组 AI 推荐（Ctrl/⌘+Z 可撤销）');
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[#f59e0b]/60 bg-[#1f1f24] px-2.5 py-1 text-[11px] font-semibold text-[#fcd34d] transition-colors hover:bg-[#f59e0b] hover:text-[#0b0b0d] whitespace-nowrap"
                      >
                        <Check className="h-3 w-3" />
                        <span>一键采纳 AI 推荐</span>
                      </button>

                      <button
                        type="button"
                        disabled={isAiJudging}
                        onClick={() => onJudgeGroup(group.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 py-1 text-[11px] font-medium text-[#f4f4f5] hover:bg-[#2a2a32] disabled:opacity-50 whitespace-nowrap"
                        title="按当前偏好重新 AI 评估本组"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>重评</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Responsive 3-Tier Photo Grid: Phone 2-col / Tablet (768-1023px) 3-col / Desktop 5-6 col */}
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
                  {visibleIds.map((pid) => {
                    const photo = photosById[pid];
                    if (!photo) return null;
                    const src = photo.thumbUrl || photo.previewUrl || photo.rawPreviewUrl;
                    const decision = getEffectiveDecision(photo);
                    const isKeep = decision === 'keep';
                    const sharp = getEffectiveSharpness(photo.metrics, settings.analysisMode);
                    const fmtBadge = getPhotoFormatBadge(photo);
                    const rawComp = getRawCompanion(photo);
                    const isHovered = hoveredPhotoId === pid;
                    const isCompareSelected = compareIds.includes(pid);
                    const compareSlotNum = compareIds.indexOf(pid) + 1;
                    const aiEval =
                      groupAiResult?.evaluations.find((ev) => ev.photoId === pid) ??
                      aiEvalByPhotoId[pid];
                    const isAiBest = Boolean(
                      groupAiResult?.bestPhotoId === pid || aiEval?.verdict === 'recommend'
                    );
                    const aiSearchMatch = aiSearchFilter?.matchesById[pid];

                    return (
                      <article
                        key={pid}
                        onMouseEnter={() => {
                          setHoveredPhotoId(pid);
                          setHoveredGroupId(group.id);
                        }}
                        onMouseLeave={() => {
                          setHoveredPhotoId((curr) => (curr === pid ? null : curr));
                        }}
                        onClick={() => onTogglePhoto(pid)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            onTogglePhoto(pid);
                          }
                        }}
                        className={`group/card relative flex cursor-pointer flex-col overflow-hidden rounded-lg border bg-[#0f0f12] transition-all select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b] ${
                          isCompareSelected
                            ? 'border-[#22d3ee] shadow-[0_0_0_1px_rgba(34,211,238,0.35)]'
                            : aiSearchMatch
                            ? 'border-[#a855f7] shadow-[0_0_0_1px_rgba(168,85,247,0.35)]'
                            : isAiBest
                            ? 'border-[#a855f7]/80 shadow-[0_0_0_1px_rgba(168,85,247,0.28)]'
                            : isKeep
                            ? 'border-[#10b981] shadow-[0_0_0_1px_rgba(16,185,129,0.22)]'
                            : 'border-[#26262b]'
                        } ${isHovered ? 'ring-1 ring-[#f4f4f5]/55' : ''}`}
                      >
                        {/* Thumbnail Canvas */}
                        <div className="relative aspect-[3/2] w-full overflow-hidden bg-[#08080a]">
                          {src ? (
                            <img
                              src={src}
                              alt={photo.name}
                              referrerPolicy="no-referrer"
                              className={`h-full w-full object-cover transition-all duration-150 ${
                                isKeep || aiSearchMatch
                                  ? 'opacity-100'
                                  : 'opacity-45 group-hover/card:opacity-65'
                              }`}
                            />
                          ) : photo.decodeUnsupportedReason ? (
                            <div
                              className={`flex h-full w-full flex-col items-center justify-center gap-1 px-2.5 pt-5 pb-6 text-center transition-opacity ${
                                isKeep ? 'opacity-100' : 'opacity-75'
                              }`}
                            >
                              <div className="flex items-center gap-1 tabular-mono text-[10px] text-[#fcd34d]">
                                <ImageOff className="h-3.5 w-3.5 shrink-0" />
                                <span>{photo.ext.toUpperCase()}</span>
                              </div>
                              <div className="text-[9px] leading-tight text-[#a1a1aa] line-clamp-2">
                                需 Safari 原生解码 · 可正常归档
                              </div>
                            </div>
                          ) : (
                            <div
                              className={`flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 pt-5 pb-6 text-center transition-opacity ${
                                isKeep ? 'opacity-100' : 'opacity-75 group-hover/card:opacity-95'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 tabular-mono text-[10px] text-[#a1a1aa]">
                                <ImageOff className="h-3.5 w-3.5 text-[#22d3ee]" />
                                <span>{formatBytes(getDisplaySize(photo))}</span>
                              </div>
                              {photo.rawPreviewStatus === 'decoding' ? (
                                <span className="inline-flex items-center gap-1 rounded border border-[#f59e0b]/40 bg-[#1f1f24] px-2 py-0.5 text-[10px] text-[#fcd34d] whitespace-nowrap">
                                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                  <span>解析中...</span>
                                </span>
                              ) : photo.rawPreviewStatus === 'unavailable' ? (
                                <span className="text-[10px] text-[#a1a1aa]">
                                  无内嵌预览 · 可正常归档
                                </span>
                              ) : photo.file ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDecodeRawPreview(pid);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-[#22d3ee]/55 bg-[#1f1f24] px-2 py-1 text-[10px] font-medium text-[#67e8f9] transition-colors hover:border-[#22d3ee] hover:bg-[#112630] whitespace-nowrap"
                                >
                                  <Cpu className="h-3 w-3" />
                                  <span>解析 RAW 预览</span>
                                </button>
                              ) : (
                                <span className="text-[10px] text-[#71717a]">
                                  已恢复占位 · 可正常归档
                                </span>
                              )}
                            </div>
                          )}

                          {/* Top Bar: Unified flex row prevents left/right badge collision or clipping */}
                          <div className="pointer-events-none absolute inset-x-1.5 sm:inset-x-2 top-1.5 sm:top-2 z-10 flex items-start justify-between gap-1">
                            {/* Top Left: Compare Checkbox + Decision & Recommendation Badges */}
                            <div className="flex min-w-0 flex-wrap items-center gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleComparePick(pid);
                                }}
                                aria-label={`勾选对比 ${photo.name}`}
                                title={
                                  isCompareSelected
                                    ? '取消同屏对比勾选'
                                    : '勾选加入 2–4 图同屏对比（支持跨行）'
                                }
                                className={`pointer-events-auto flex h-6 w-6 sm:h-5 sm:w-5 shrink-0 items-center justify-center rounded border text-[10px] font-bold transition-all ${
                                  isCompareSelected
                                    ? 'border-[#22d3ee] bg-[#22d3ee] text-[#0b0b0d] opacity-100'
                                    : alwaysShowTouchActions
                                    ? 'border-[#52525b] bg-[#141417]/85 text-[#f4f4f5] opacity-90'
                                    : 'border-[#52525b] bg-[#141417]/90 text-[#f4f4f5] opacity-0 group-hover/card:opacity-100 hover:border-[#22d3ee]'
                                }`}
                              >
                                {isCompareSelected ? (
                                  <span className="tabular-mono">{compareSlotNum}</span>
                                ) : (
                                  <span className="h-2.5 w-2.5 rounded-[2px] border border-[#a1a1aa]" />
                                )}
                              </button>

                              {isKeep ? (
                                <span className="inline-flex items-center gap-0.5 rounded bg-[#10b981] px-1.5 py-0.5 text-[10px] font-semibold text-[#0b0b0d] whitespace-nowrap">
                                  <Check className="h-2.5 w-2.5 stroke-[3]" />
                                  <span>保留</span>
                                </span>
                              ) : (
                                <span className="rounded border border-[#3f3f46] bg-[#141417]/90 px-1.5 py-0.5 text-[10px] font-medium text-[#d4d4d8] whitespace-nowrap">
                                  跳过
                                </span>
                              )}

                              {isAiBest && (
                                <span className="inline-flex items-center gap-0.5 rounded border border-[#a855f7]/70 bg-[#251338]/95 px-1.5 py-0.5 text-[10px] font-semibold text-[#e9d5ff] whitespace-nowrap">
                                  <span>✨ AI 推荐</span>
                                </span>
                              )}

                              {photo.clientPicked && (
                                <span className="rounded border border-[#22d3ee]/50 bg-[#083344]/95 px-1.5 py-0.5 text-[10px] font-semibold text-[#67e8f9] whitespace-nowrap">
                                  客户选片
                                </span>
                              )}

                              {!isAiBest && photo.isGroupBest && !group.isDefectGroup && (
                                <span className="rounded bg-[#f59e0b] px-1.5 py-0.5 text-[10px] font-semibold text-[#0b0b0d] whitespace-nowrap">
                                  最佳推荐
                                </span>
                              )}

                              {photo.defects.map((d) => (
                                <span
                                  key={d}
                                  className="rounded bg-[#f43f5e]/90 px-1.5 py-0.5 text-[10px] font-medium text-white whitespace-nowrap"
                                >
                                  {shortDefectLabel(d)}
                                </span>
                              ))}
                            </div>

                            {/* Top Right: Compact AI Score / Match & Manual Override Markers */}
                            {(aiEval || aiSearchMatch || photo.manualOverride) && (
                              <div className="flex shrink-0 flex-col items-end gap-1">
                                {aiEval && (
                                  <span className="tabular-mono rounded border border-[#a855f7]/55 bg-[#1b1228]/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#fcd34d] whitespace-nowrap">
                                    AI {aiEval.aestheticScore}
                                  </span>
                                )}
                                {aiSearchMatch && (
                                  <span className="tabular-mono rounded border border-[#a855f7]/70 bg-[#2a1642]/92 px-1.5 py-0.5 text-[10px] font-semibold text-[#e9d5ff] whitespace-nowrap">
                                    匹配 {aiSearchMatch.relevance}%
                                  </span>
                                )}
                                {photo.manualOverride && (
                                  <span className="rounded bg-black/80 px-1.5 py-0.5 text-[9px] font-medium text-[#e4e4e7] whitespace-nowrap">
                                    手动
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Bottom Left: Dedicated Format Badge (Zero collision with top badges or bottom-right Loupe) */}
                          <div className="pointer-events-none absolute bottom-1.5 sm:bottom-2 left-1.5 sm:left-2 z-10">
                            <span
                              className={`tabular-mono inline-block rounded px-1.5 py-0.5 text-[9px] font-medium whitespace-nowrap ${
                                fmtBadge.category === 'bundled'
                                  ? 'border border-[#f59e0b]/35 bg-black/85 text-[#f59e0b]'
                                  : fmtBadge.category === 'raw_only'
                                  ? 'border border-[#22d3ee]/45 bg-[#083344]/92 text-[#67e8f9]'
                                  : 'border border-[#3f3f46]/70 bg-black/80 text-[#d4d4d8]'
                              }`}
                            >
                              {fmtBadge.label}
                            </span>
                          </div>

                          {/* Loupe Trigger: Always visible & touch-friendly on Phone/Tablet/Touch; Hover-reveal on Desktop */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenLoupe(pid, visiblePhotoOrder);
                            }}
                            className={`absolute right-1.5 bottom-1.5 sm:right-2 sm:bottom-2 z-10 flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-md border border-[#3f3f46] bg-[#141417]/92 text-[#f4f4f5] transition-opacity hover:bg-[#26262e] ${
                              alwaysShowTouchActions
                                ? 'opacity-95'
                                : 'opacity-0 group-hover/card:opacity-100'
                            }`}
                            title="放大审片 (Space)"
                            aria-label={`放大审片 ${photo.name}`}
                          >
                            <Eye className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                          </button>
                        </div>

                        {/* Compact Card Footer */}
                        <div className="flex items-center justify-between gap-2 px-2.5 py-2 text-[11px]">
                          <div className="min-w-0">
                            <div
                              className={`tabular-mono truncate ${
                                isKeep ? 'text-[#f4f4f5] font-medium' : 'text-[#a1a1aa]'
                              }`}
                              title={
                                rawComp
                                  ? `${photo.relativePath} + ${rawComp.name} (${formatBytes(getDisplaySize(rawComp))})`
                                  : `${photo.relativePath} (${formatBytes(getDisplaySize(photo))})`
                              }
                            >
                              {photo.name}
                            </div>
                            {rawComp && (
                              <div className="tabular-mono truncate text-[9px] text-[#71717a]">
                                +{rawComp.ext.toUpperCase()} {formatBytes(getDisplaySize(rawComp))}
                              </div>
                            )}
                          </div>
                          <span
                            className={`tabular-mono shrink-0 ${
                              photo.defects.length > 0
                                ? 'text-[#f43f5e]'
                                : !photo.metrics
                                ? 'text-[#71717a]'
                                : isKeep
                                ? 'text-[#10b981]'
                                : 'text-[#71717a]'
                            }`}
                          >
                            {photo.metrics ? `锐度 ${sharp}` : '未解码'}
                          </span>
                        </div>

                        {/* AI Evaluation / Search Reason Strip */}
                        {(aiEval || aiSearchMatch) && (
                          <div className="border-t border-[#202026] bg-[#13121a] px-2.5 py-2 space-y-1.5">
                            {aiSearchMatch && (
                              <p
                                className="text-[10px] leading-snug text-[#e9d5ff] line-clamp-2"
                                title={aiSearchMatch.reason}
                              >
                                <span className="font-semibold text-[#c084fc]">命中：</span>
                                {aiSearchMatch.reason}
                              </p>
                            )}

                            {aiEval && (
                              <>
                                {aiEval.tags.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {aiEval.tags.slice(0, 3).map((tag) => (
                                      <span
                                        key={tag}
                                        className={`rounded border px-1 py-0.5 text-[9px] leading-none ${
                                          aiEval.verdict === 'reject'
                                            ? 'border-[#f43f5e]/40 bg-[#261419] text-[#fda4af]'
                                            : isAiBest
                                            ? 'border-[#a855f7]/45 bg-[#201630] text-[#e9d5ff]'
                                            : 'border-[#3f3f46] bg-[#1a1a20] text-[#d4d4d8]'
                                        }`}
                                      >
                                        {tag}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                <p
                                  className="text-[10px] leading-snug text-[#d4d4d8] line-clamp-2"
                                  title={aiEval.reason}
                                >
                                  {aiEval.reason}
                                </p>
                              </>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </main>

      {/* Floating Cross-Row Multi-Compare Action Bar (appears when ≥1 photo checked) */}
      {compareIds.length > 0 && (
        <div className="fixed bottom-4 md:bottom-12 left-1/2 z-30 w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 safe-pb">
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#3f3f46] bg-[#141417]/96 px-3.5 py-2.5 shadow-2xl backdrop-blur-md">
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex -space-x-1.5 shrink-0">
                {compareIds.map((id) => {
                  const p = photosById[id];
                  if (!p) return null;
                  return (
                    <img
                      key={id}
                      src={p.thumbUrl || p.previewUrl || p.rawPreviewUrl}
                      alt={p.name}
                      referrerPolicy="no-referrer"
                      className="h-7 w-9 rounded border border-[#22d3ee] object-cover bg-[#0b0b0d]"
                    />
                  );
                })}
              </div>
              <span className="text-xs text-[#f4f4f5] truncate">
                {compareIds.length >= 2 ? (
                  <>
                    已选 <strong className="tabular-mono text-[#22d3ee]">{compareIds.length}</strong> 张
                  </>
                ) : (
                  <span className="text-[#a1a1aa]">
                    已选 <strong className="tabular-mono text-[#22d3ee]">1</strong> 张，再选 1–3 张对比
                  </span>
                )}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {compareIds.length >= 2 && (
                <button
                  type="button"
                  onClick={() => onOpenCustomCompare(compareIds)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#f59e0b] px-3 py-1.5 text-xs font-semibold text-[#0b0b0d] transition-colors hover:bg-[#fbbf24] whitespace-nowrap"
                >
                  <Grid2x2 className="h-3.5 w-3.5" />
                  <span>同屏对比 ({compareIds.length})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setCompareIds([])}
                className="inline-flex items-center gap-1 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#52525b] hover:bg-[#2a2a32] whitespace-nowrap"
              >
                <X className="h-3 w-3" />
                <span>清空</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fixed Bottom Minimal Keyboard Status Bar — Hidden on Mobile (< 768px) */}
      <div className="hidden md:flex fixed inset-x-0 bottom-0 z-20 border-t border-[#26262b] bg-[#0b0b0d]/95 backdrop-blur-sm safe-pb">
        <div className="mx-auto flex h-10 w-full max-w-[1440px] items-center justify-between gap-4 px-4 text-xs sm:px-6">
          <div className="flex items-center gap-2 min-w-0 text-[#a1a1aa]">
            {hoveredPhoto ? (
              <>
                <span className="tabular-mono text-[#f4f4f5] font-medium truncate">
                  {hoveredPhoto.name}
                </span>
                {hoveredGroup && (
                  <>
                    <span className="text-[#3f3f46]">·</span>
                    <span className="hidden sm:inline truncate text-[#a1a1aa]">
                      {hoveredGroup.isDefectGroup
                        ? '疑似废片'
                        : `瞬间 #${hoveredGroup.index} ${hoveredGroup.label ?? ''}`}
                    </span>
                  </>
                )}
                {hoveredPhoto.metrics && (
                  <>
                    <span className="text-[#3f3f46]">·</span>
                    <span className="tabular-mono text-[#d4d4d8] shrink-0">
                      综合 {hoveredPhoto.qualityScore} / 锐度{' '}
                      {getEffectiveSharpness(hoveredPhoto.metrics, settings.analysisMode)}
                    </span>
                  </>
                )}
              </>
            ) : (
              <span className="truncate text-[#71717a]">
                点击任意照片切换保留/跳过 · 悬停照片按 Space 瞬时放大审片
              </span>
            )}
          </div>

          <div className="hidden lg:flex items-center gap-3 text-[11px] text-[#a1a1aa] shrink-0 whitespace-nowrap">
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">Space</kbd> 放大
            </span>
            <span className="text-[#3f3f46]">·</span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">X</kbd> 整行移出
            </span>
            <span className="text-[#3f3f46]">·</span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">A</kbd> 整行选入
            </span>
            <span className="text-[#3f3f46]">·</span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">P</kbd> A/B 擂台
            </span>
            <span className="text-[#3f3f46]">·</span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">{platform.undoShortcutLabel}</kbd> 撤销
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
