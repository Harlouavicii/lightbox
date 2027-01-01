import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Loader2,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import {
  AI_PRIVACY_NOTICE,
  AI_SEARCH_EXAMPLES,
  AI_STYLE_PRESETS,
  type AiBatchProgress,
  type AiSearchFilterState,
  type AiStylePresetId,
} from '../types/ai';

interface AiAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  preset: AiStylePresetId;
  onChangePreset: (preset: AiStylePresetId) => void;
  preference: string;
  onChangePreference: (pref: string) => void;
  totalGroupsCount: number;
  evaluatedGroupsCount: number;
  totalPhotosCount: number;
  batchProgress: AiBatchProgress;
  onStartBatchJudge: () => void;
  onStopBatchJudge: () => void;
  onApplyAllAiRecommendations: (preserveManualOverrides: boolean) => void;
  searchFilter: AiSearchFilterState | null;
  isSearching: boolean;
  searchBatchInfo: string | null;
  searchError: string | null;
  onRunSearch: (query: string) => void;
  onCancelSearch: () => void;
  onClearSearch: () => void;
}

export function AiAssistantDrawer({
  open,
  onClose,
  preset,
  onChangePreset,
  preference,
  onChangePreference,
  totalGroupsCount,
  evaluatedGroupsCount,
  totalPhotosCount,
  batchProgress,
  onStartBatchJudge,
  onStopBatchJudge,
  onApplyAllAiRecommendations,
  searchFilter,
  isSearching,
  searchBatchInfo,
  searchError,
  onRunSearch,
  onCancelSearch,
  onClearSearch,
}: AiAssistantDrawerProps) {
  const [preserveManual, setPreserveManual] = useState(true);
  const [queryText, setQueryText] = useState(searchFilter?.query ?? '');

  useEffect(() => {
    if (searchFilter?.query) {
      setQueryText(searchFilter.query);
    }
  }, [searchFilter?.query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, open]);

  if (!open) return null;

  const progressPct =
    batchProgress.total > 0
      ? Math.round((batchProgress.current / batchProgress.total) * 100)
      : 0;

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!queryText.trim() || isSearching) return;
    onRunSearch(queryText.trim());
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="AI 辅助选片"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-[#3f3f46] bg-[#111115] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#26262b] bg-[#141419] px-5 py-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#a855f7]/45 bg-[#a855f7]/15 text-[#d8b4fe] shrink-0">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#f4f4f5] truncate">
                AI 辅助选片工作台
              </h2>
              <p className="text-[11px] text-[#a1a1aa] truncate">
                Gemini 多模态视觉评片与自然语言找片
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-md border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32]"
            aria-label="关闭 AI 辅助选片抽屉"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Prominent Privacy Badge */}
        <div className="border-b border-[#26262b] bg-[#15121e] px-5 py-2.5 shrink-0">
          <div className="flex items-start gap-2 text-[11px] leading-relaxed text-[#d8b4fe]">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#c084fc]" />
            <span>{AI_PRIVACY_NOTICE}</span>
          </div>
        </div>

        {/* Scrollable Drawer Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {/* Section 1: Batch Group Judging */}
          <section className="space-y-3.5 rounded-xl border border-[#26262b] bg-[#141417] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wand2 className="h-4 w-4 text-[#f59e0b]" />
                <h3 className="text-xs font-semibold text-[#f4f4f5]">整场批量评片</h3>
              </div>
              <span className="tabular-mono text-[11px] text-[#a1a1aa]">
                已评 <strong className="text-[#d8b4fe]">{evaluatedGroupsCount}</strong> /{' '}
                {totalGroupsCount} 组
              </span>
            </div>

            {/* Style Preset Capsules */}
            <div>
              <div className="mb-2 text-[11px] font-medium text-[#a1a1aa]">拍摄风格预设</div>
              <div className="flex flex-wrap gap-1.5">
                {AI_STYLE_PRESETS.map((opt) => {
                  const active = preset === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={batchProgress.active}
                      onClick={() => onChangePreset(opt.id)}
                      title={opt.shortDesc}
                      className={`rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                        active
                          ? 'border-[#a855f7]/75 bg-[#a855f7]/20 text-[#e9d5ff]'
                          : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional 1-line Preference Input */}
            <div>
              <label
                htmlFor="ai-preference-input"
                className="mb-1.5 block text-[11px] font-medium text-[#a1a1aa]"
              >
                自定义审美偏好（可选）
              </label>
              <input
                id="ai-preference-input"
                type="text"
                value={preference}
                disabled={batchProgress.active}
                onChange={(e) => onChangePreference(e.target.value)}
                maxLength={160}
                placeholder="例如：偏爱自然微笑，严格淘汰闭眼与虚焦"
                className="w-full rounded-lg border border-[#3f3f46] bg-[#0b0b0d] px-3 py-2 text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#a855f7] focus:outline-none disabled:opacity-60"
              />
            </div>

            {/* Batch Start / Progress / Stop */}
            {batchProgress.active ? (
              <div className="space-y-2.5 rounded-lg border border-[#a855f7]/40 bg-[#181322] p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 text-[#e9d5ff] truncate">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#c084fc] shrink-0" />
                    <span className="truncate">
                      正在评估第{' '}
                      <strong className="tabular-mono">
                        {Math.min(batchProgress.current + 1, batchProgress.total)}
                      </strong>{' '}
                      / <span className="tabular-mono">{batchProgress.total}</span> 组...
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={onStopBatchJudge}
                    className="inline-flex items-center gap-1 rounded-md border border-[#f43f5e]/60 bg-[#1f1f24] px-2.5 py-1 text-[11px] font-medium text-[#fda4af] hover:bg-[#f43f5e]/20 shrink-0"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>停止</span>
                  </button>
                </div>

                {batchProgress.currentGroupLabel && (
                  <div className="truncate text-[11px] text-[#a1a1aa]">
                    当前：{batchProgress.currentGroupLabel}
                  </div>
                )}

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#26262b]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#a855f7] to-[#f59e0b] transition-all duration-300"
                    style={{ width: `${Math.max(4, progressPct)}%` }}
                  />
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={totalGroupsCount === 0}
                onClick={onStartBatchJudge}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#a855f7]/65 bg-gradient-to-r from-[#7e22ce] to-[#9333ea] px-4 py-2.5 text-xs font-semibold text-[#f4f4f5] transition-all hover:from-[#9333ea] hover:to-[#a855f7] disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#fcd34d]" />
                <span>
                  {evaluatedGroupsCount > 0 && evaluatedGroupsCount < totalGroupsCount
                    ? `继续 AI 整场评片（剩余 ${totalGroupsCount - evaluatedGroupsCount} 组）`
                    : evaluatedGroupsCount >= totalGroupsCount && totalGroupsCount > 0
                    ? `重新 AI 整场评片（${totalGroupsCount} 组）`
                    : `开始 AI 整场评片（${totalGroupsCount} 组）`}
                </span>
              </button>
            )}

            {batchProgress.error && (
              <div className="flex items-start gap-2 rounded-lg border border-[#f43f5e]/45 bg-[#241217] px-3 py-2 text-[11px] leading-relaxed text-[#fda4af]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{batchProgress.error}</span>
              </div>
            )}

            {/* One-Click Apply All AI Recommendations */}
            {evaluatedGroupsCount > 0 && (
              <div className="space-y-2.5 border-t border-[#26262b] pt-3">
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#d4d4d8] select-none">
                  <input
                    type="checkbox"
                    checked={preserveManual}
                    onChange={(e) => setPreserveManual(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#52525b] bg-[#0b0b0d] accent-[#a855f7]"
                  />
                  <span>保留我已手动锁定的取舍（不覆盖已手点照片）</span>
                </label>

                <button
                  type="button"
                  disabled={batchProgress.active}
                  onClick={() => onApplyAllAiRecommendations(preserveManual)}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#f59e0b]/60 bg-[#1f1f24] px-3.5 py-2 text-xs font-semibold text-[#fcd34d] transition-colors hover:bg-[#f59e0b] hover:text-[#0b0b0d] disabled:opacity-40"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>一键应用全部 AI 推荐（已评 {evaluatedGroupsCount} 组 · 可撤销）</span>
                </button>
              </div>
            )}
          </section>

          {/* Section 2: Natural Language Visual Search */}
          <section className="space-y-3.5 rounded-xl border border-[#26262b] bg-[#141417] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Search className="h-4 w-4 text-[#c084fc]" />
                <h3 className="text-xs font-semibold text-[#f4f4f5]">AI 自然语言找片</h3>
              </div>
              <span className="tabular-mono text-[11px] text-[#71717a]">
                ≤256px · {totalPhotosCount} 张
              </span>
            </div>

            <form onSubmit={handleSubmitSearch} className="space-y-2.5">
              <input
                type="text"
                value={queryText}
                disabled={isSearching}
                onChange={(e) => setQueryText(e.target.value)}
                maxLength={140}
                placeholder="描述你想找的画面、情绪、光线或问题..."
                className="w-full rounded-lg border border-[#3f3f46] bg-[#0b0b0d] px-3 py-2 text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#a855f7] focus:outline-none disabled:opacity-60"
              />

              {/* 3 Clickable Example Query Chips */}
              <div className="flex flex-wrap gap-1.5">
                {AI_SEARCH_EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    disabled={isSearching}
                    onClick={() => {
                      setQueryText(example);
                      onRunSearch(example);
                    }}
                    className="rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 py-1 text-[11px] text-[#d4d4d8] transition-colors hover:border-[#a855f7]/65 hover:text-[#e9d5ff] disabled:opacity-45 text-left"
                  >
                    {example}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-0.5">
                {isSearching ? (
                  <>
                    <div className="flex flex-1 items-center gap-2 rounded-lg border border-[#a855f7]/45 bg-[#181322] px-3 py-2 text-xs text-[#e9d5ff]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#c084fc] shrink-0" />
                      <span className="truncate">
                        {searchBatchInfo || '正在压缩缩略图并语义检索...'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={onCancelSearch}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#f43f5e]/60 bg-[#1f1f24] px-3 py-2 text-xs font-medium text-[#fda4af] hover:bg-[#f43f5e]/20 shrink-0"
                    >
                      <Square className="h-3 w-3 fill-current" />
                      <span>停止</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="submit"
                    disabled={!queryText.trim() || totalPhotosCount === 0}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3.5 py-2 text-xs font-semibold text-[#f4f4f5] transition-colors hover:border-[#a855f7]/70 hover:bg-[#272033] hover:text-[#e9d5ff] disabled:opacity-40"
                  >
                    <Search className="h-3.5 w-3.5 text-[#c084fc]" />
                    <span>开始 AI 视觉找片</span>
                  </button>
                )}
              </div>
            </form>

            {searchError && (
              <div className="flex items-start gap-2 rounded-lg border border-[#f43f5e]/45 bg-[#241217] px-3 py-2 text-[11px] leading-relaxed text-[#fda4af]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{searchError}</span>
              </div>
            )}

            {searchFilter && (
              <div className="rounded-lg border border-[#a855f7]/45 bg-[#181322] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#e9d5ff] truncate">
                    已筛选：「{searchFilter.query}」
                  </span>
                  <span className="tabular-mono shrink-0 text-[#fcd34d]">
                    命中 {searchFilter.orderedPhotoIds.length} 张
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-1 rounded-md border border-[#a855f7]/50 bg-[#a855f7]/20 px-2.5 py-1.5 text-[11px] font-medium text-[#e9d5ff] hover:bg-[#a855f7]/30"
                  >
                    回到主台查看结果
                  </button>
                  <button
                    type="button"
                    onClick={onClearSearch}
                    className="rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1.5 text-[11px] font-medium text-[#f4f4f5] hover:bg-[#2a2a32]"
                  >
                    清除筛选
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#26262b] bg-[#141419] px-5 py-3 text-[11px] text-[#71717a] shrink-0">
          <span>所有 AI 结果自动缓存 · 随时可用 Ctrl/⌘+Z 撤销</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#3f3f46] bg-[#1f1f24] px-3 py-1 text-xs font-medium text-[#f4f4f5] hover:bg-[#2a2a32]"
          >
            收起
          </button>
        </div>
      </aside>
    </div>
  );
}
