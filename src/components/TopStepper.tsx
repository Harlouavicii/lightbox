import { Aperture, HelpCircle } from 'lucide-react';
import type { Stage } from '../types/lightbox';

interface TopStepperProps {
  stage: Stage;
  maxReachedStage: Stage;
  isScanning: boolean;
  totalPhotos: number;
  keptCount: number;
  sourceLabel: string;
  onNavigateStage: (target: Stage) => void;
  onOpenShortcuts: () => void;
}

const STEPS: Array<{ id: Stage; label: string; shortLabel: string }> = [
  { id: 1, label: '导入扫描', shortLabel: '导入' },
  { id: 2, label: '复核选片台', shortLabel: '复核' },
  { id: 3, label: '精选导出', shortLabel: '导出' },
];

export function TopStepper({
  stage,
  maxReachedStage,
  isScanning,
  totalPhotos,
  keptCount,
  sourceLabel,
  onNavigateStage,
  onOpenShortcuts,
}: TopStepperProps) {
  return (
    <header className="sticky top-0 z-30 w-full border-b border-[#26262b] bg-[#0b0b0d]/95 backdrop-blur-sm safe-pt">
      <div className="mx-auto flex h-12 sm:h-14 max-w-[1440px] items-center justify-between gap-2 sm:gap-6 px-3 sm:px-6">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => !isScanning && onNavigateStage(1)}
          className="flex items-center gap-1.5 sm:gap-2.5 text-left whitespace-nowrap shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]"
          title="Lightbox · AI本地快速选片 — 返回导入与扫描"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[#26262b] bg-[#141417] text-[#f59e0b]">
            <Aperture className="h-4 w-4" />
          </span>
          <span className="text-sm sm:text-[15px] font-semibold tracking-tight text-[#f4f4f5]">
            Lightbox
          </span>
        </button>

        {/* Zone 2: Streamlined 3-Step Bar (compact on mobile, full on sm+) */}
        <nav aria-label="选片流程" className="flex items-center gap-0.5 sm:gap-1.5 lg:gap-2 shrink-0">
          {STEPS.map((step, idx) => {
            const isActive = step.id === stage;
            const isCompleted = step.id < stage;
            const canClick =
              !isScanning &&
              step.id <= maxReachedStage &&
              step.id !== stage;

            return (
              <div key={step.id} className="flex items-center shrink-0">
                <button
                  type="button"
                  disabled={!canClick}
                  onClick={() => canClick && onNavigateStage(step.id)}
                  className={`flex items-center gap-1 sm:gap-1.5 rounded-md px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]'
                      : isCompleted || canClick
                      ? 'text-[#a1a1aa] hover:text-[#f4f4f5] cursor-pointer'
                      : 'text-[#52525b] cursor-default'
                  }`}
                >
                  <span
                    className={`tabular-mono text-[11px] ${
                      isActive
                        ? 'text-[#f59e0b] font-semibold'
                        : isCompleted
                        ? 'text-[#10b981] font-semibold'
                        : 'text-[#52525b]'
                    }`}
                  >
                    {step.id}
                  </span>
                  <span className="sm:hidden">{step.shortLabel}</span>
                  <span className="hidden sm:inline">{step.label}</span>
                </button>
                {idx < STEPS.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="mx-0.5 sm:mx-1 text-[10px] sm:text-[11px] text-[#3f3f46] select-none"
                  >
                    <span className="sm:hidden">·</span>
                    <span className="hidden sm:inline">→</span>
                  </span>
                )}
              </div>
            );
          })}
        </nav>

        {/* Zone 3: Right status & shortcut modal trigger */}
        <div className="flex items-center gap-2 sm:gap-2.5 lg:gap-3 shrink-0">
          {totalPhotos > 0 && (
            <div className="hidden md:flex items-center gap-1.5 lg:gap-2 text-xs text-[#a1a1aa] whitespace-nowrap">
              <span className="hidden lg:inline max-w-[150px] truncate text-[#71717a]" title={sourceLabel}>
                {sourceLabel}
              </span>
              <span aria-hidden="true" className="hidden lg:inline text-[#3f3f46]">·</span>
              <span className="tabular-mono text-[#10b981] font-medium">
                {keptCount}
              </span>
              <span className="tabular-mono text-[#71717a]">/ {totalPhotos} 张</span>
            </div>
          )}

          <button
            type="button"
            onClick={onOpenShortcuts}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 sm:px-2.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#52525b] hover:bg-[#2a2a32] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]"
            title="快捷键与手势指南 (?)"
            aria-label="快捷键与手势指南"
          >
            <HelpCircle className="h-3.5 w-3.5 text-[#a1a1aa]" />
            <span className="hidden sm:inline">快捷键</span>
            <kbd className="kbd-cap hidden sm:inline-flex">?</kbd>
          </button>
        </div>
      </div>
    </header>
  );
}
