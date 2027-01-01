import type { ReactNode } from 'react';
import { Crosshair, Pin, Trash2 } from 'lucide-react';
import type { FocusCropStatus, FocusRegion } from '../types/lightbox';
import type { HistogramData } from '../engine/opticalAnalysis';
import { HistogramPanel } from './HistogramPanel';

interface FocusStripSidebarProps {
  title?: string;
  subtitle?: string;
  regions: FocusRegion[];
  loading?: boolean;
  activeRegionId: string | null;
  pinMode?: boolean;
  showHistogram?: boolean;
  histogramData?: HistogramData | null;
  histogramLoading?: boolean;
  onSelectRegion: (region: FocusRegion) => void;
  onTogglePinMode?: () => void;
  onRemoveManualPin?: (pinId: string) => void;
  footerSlot?: ReactNode;
  variant?: 'sidebar' | 'sheet';
}

function getStatusBadge(region: FocusRegion): {
  emoji: string;
  text: string;
  cls: string;
} {
  const s: FocusCropStatus = region.status;
  if (region.kind === 'face' || region.kind === 'eye') {
    if (s === 'closed_eyes') {
      return {
        emoji: '🔴',
        text: '疑似闭眼',
        cls: 'border-[#f43f5e]/50 bg-[#f43f5e]/15 text-[#fda4af]',
      };
    }
    if (s === 'soft') {
      return {
        emoji: '🟡',
        text: '对焦偏软',
        cls: 'border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fcd34d]',
      };
    }
    return {
      emoji: '🟢',
      text: '眼部合焦·睁眼',
      cls: 'border-[#10b981]/50 bg-[#10b981]/15 text-[#6ee7b7]',
    };
  }

  if (region.kind === 'manual') {
    return s === 'soft'
      ? {
          emoji: '🟡',
          text: '钉选偏软',
          cls: 'border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fcd34d]',
        }
      : {
          emoji: '🟢',
          text: '钉选合焦',
          cls: 'border-[#10b981]/50 bg-[#10b981]/15 text-[#6ee7b7]',
        };
  }

  return s === 'soft'
    ? {
        emoji: '🟡',
        text: '对焦偏软',
        cls: 'border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fcd34d]',
      }
    : {
        emoji: '🟢',
        text: '合焦锐利',
        cls: 'border-[#10b981]/50 bg-[#10b981]/15 text-[#6ee7b7]',
      };
}

export function FocusStripSidebar({
  title = '人脸 / 焦点特写条',
  subtitle,
  regions,
  loading = false,
  activeRegionId,
  pinMode = false,
  showHistogram = false,
  histogramData = null,
  histogramLoading = false,
  onSelectRegion,
  onTogglePinMode,
  onRemoveManualPin,
  footerSlot,
  variant = 'sidebar',
}: FocusStripSidebarProps) {
  return (
    <aside
      onClick={(e) => e.stopPropagation()}
      className={
        variant === 'sheet'
          ? 'flex w-full flex-col bg-[#101013]'
          : 'flex w-64 shrink-0 flex-col border-l border-[#26262b] bg-[#101013] lg:w-72'
      }
    >
      {/* Header */}
      <div className="border-b border-[#26262b] px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-[#f4f4f5] truncate">{title}</h3>
            <p className="mt-0.5 text-[10px] text-[#a1a1aa] truncate">
              {subtitle || '点击特写自动平移验焦点'}
            </p>
          </div>
          {onTogglePinMode && (
            <button
              type="button"
              onClick={onTogglePinMode}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                pinMode
                  ? 'border-[#f59e0b] bg-[#f59e0b]/20 text-[#fcd34d]'
                  : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]'
              }`}
              title="开启后点击主图任意位置钉选焦点，或直接按住 Shift 点击主图"
            >
              <Pin className="h-3 w-3" />
              <span>{pinMode ? '点击主图钉选' : '钉选焦点'}</span>
            </button>
          )}
        </div>
        {onTogglePinMode && (
          <div className="mt-1.5 text-[10px] text-[#71717a]">
            提示：按住 <span className="tabular-mono text-[#a1a1aa]">Shift</span> 点击主图可随时钉选区域
          </div>
        )}
      </div>

      {/* Scrollable Body: Optional Histogram + Focus Crop Cards */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {showHistogram && (
          <HistogramPanel data={histogramData} loading={histogramLoading} compact />
        )}

        {loading && regions.length === 0 ? (
          <div className="rounded-lg border border-[#26262b] bg-[#141417] px-3 py-8 text-center text-xs text-[#a1a1aa]">
            正在本地检测面部与高锐度焦点...
          </div>
        ) : regions.length === 0 ? (
          <div className="rounded-lg border border-[#26262b] bg-[#141417] px-3 py-6 text-center text-xs text-[#a1a1aa]">
            未检测到显著焦点区域，可按住 Shift 点击主图手动钉选。
          </div>
        ) : (
          <div className="space-y-2.5">
            {regions.map((region) => {
              const badge = getStatusBadge(region);
              const isActive = activeRegionId === region.id;
              return (
                <div
                  key={region.id}
                  className={`group relative overflow-hidden rounded-lg border transition-colors ${
                    isActive
                      ? 'border-[#f59e0b] bg-[#181510]'
                      : 'border-[#26262b] bg-[#141417] hover:border-[#3f3f46]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectRegion(region)}
                    className="flex w-full items-center gap-2.5 p-2 text-left"
                  >
                    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md border border-[#26262b] bg-[#08080a]">
                      {region.cropDataUrl ? (
                        <img
                          src={region.cropDataUrl}
                          alt={region.label}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[#52525b]">
                          <Crosshair className="h-4 w-4" />
                        </div>
                      )}
                      {region.kind === 'manual' && (
                        <span className="absolute right-0.5 bottom-0.5 rounded bg-black/80 px-1 text-[9px] text-[#fcd34d]">
                          钉选
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-medium text-[#f4f4f5]">
                          {region.label}
                        </span>
                      </div>

                      <div className="mt-1">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium leading-tight ${badge.cls}`}
                        >
                          <span aria-hidden="true">{badge.emoji}</span>
                          <span>{badge.text}</span>
                        </span>
                      </div>

                      <div className="mt-1.5 flex items-center gap-2 text-[10px] tabular-mono text-[#a1a1aa]">
                        <span>局部锐度 {region.sharpness}</span>
                        <span className="text-[#3f3f46]">·</span>
                        <span>
                          {Math.round(region.cx * 100)}%,{Math.round(region.cy * 100)}%
                        </span>
                      </div>
                    </div>
                  </button>

                  {region.kind === 'manual' && onRemoveManualPin && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveManualPin(region.id);
                      }}
                      className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded border border-[#3f3f46] bg-[#1f1f24] text-[#a1a1aa] opacity-0 transition-opacity group-hover:opacity-100 hover:border-[#f43f5e]/60 hover:text-[#fda4af]"
                      title="移除此手动钉选点"
                      aria-label={`移除 ${region.label}`}
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {footerSlot}
      </div>
    </aside>
  );
}
