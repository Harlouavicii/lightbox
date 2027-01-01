import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ListChecks,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { PhotoItem } from '../types/lightbox';
import {
  buildLightroomSearchString,
  buildSampleClientMessage,
  matchClientListToPhotos,
} from '../engine/clientListMatcher';
import { hasRawCompanion } from '../utils/formatters';

interface ClientListModalProps {
  open: boolean;
  photos: PhotoItem[];
  onClose: () => void;
  onApplyClientPicks: (photoIds: string[], mode: 'replace' | 'append') => void;
}

export function ClientListModal({
  open,
  photos,
  onClose,
  onApplyClientPicks,
}: ClientListModalProps) {
  const [rawText, setRawText] = useState('');
  const [disambiguatedIds, setDisambiguatedIds] = useState<Record<string, boolean>>({});
  const [includeExtInLr, setIncludeExtInLr] = useState(false);
  const [copiedLr, setCopiedLr] = useState(false);

  // Release any background slider focus on open & handle Esc cleanly
  useEffect(() => {
    if (!open) return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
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

  const parsed = useMemo(
    () => matchClientListToPhotos(rawText, photos),
    [photos, rawText]
  );

  // Collect all unique resolved photos (exact matches + user-checked ambiguous candidates)
  const resolvedPhotos = useMemo(() => {
    const map = new Map<string, PhotoItem>();
    for (const item of parsed.exact) {
      map.set(item.photo.id, item.photo);
    }
    for (const amb of parsed.ambiguous) {
      for (const cand of amb.candidates) {
        if (disambiguatedIds[`${amb.token}::${cand.id}`]) {
          map.set(cand.id, cand);
        }
      }
    }
    return Array.from(map.values());
  }, [disambiguatedIds, parsed]);

  const rawCompanionCount = useMemo(
    () =>
      resolvedPhotos.reduce(
        (sum, p) => sum + p.companions.filter((c) => c.kind === 'raw').length + (p.isRawOnly ? 1 : 0),
        0
      ),
    [resolvedPhotos]
  );

  if (!open) return null;

  const toggleAmbiguousPick = (token: string, photoId: string) => {
    const key = `${token}::${photoId}`;
    setDisambiguatedIds((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleFillSample = () => {
    const sampleMsg = buildSampleClientMessage(photos);
    setRawText(sampleMsg);
    setDisambiguatedIds({});
    setCopiedLr(false);
  };

  const handleCopyLightroom = async () => {
    if (resolvedPhotos.length === 0) return;
    const str = buildLightroomSearchString(resolvedPhotos, includeExtInLr);
    try {
      await navigator.clipboard.writeText(str);
      setCopiedLr(true);
      window.setTimeout(() => setCopiedLr(false), 2000);
    } catch {
      // Fallback copy via temporary textarea
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedLr(true);
      window.setTimeout(() => setCopiedLr(false), 2000);
    }
  };

  const handleApply = (mode: 'replace' | 'append') => {
    if (resolvedPhotos.length === 0) return;
    onApplyClientPicks(
      resolvedPhotos.map((p) => p.id),
      mode
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="客户选片清单智能匹配器"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#3f3f46] bg-[#141417] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[#26262b] px-5 py-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#22d3ee]/35 bg-[#0891b2]/15 text-[#67e8f9]">
              <ListChecks className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#f4f4f5]">
                客户选片清单智能匹配器
              </h2>
              <p className="mt-0.5 text-xs text-[#a1a1aa]">
                直接粘贴杂乱的微信 / 表格照片编号，自动匹配本地图库与伴随 RAW，并支持一键复制 Lightroom 搜索串
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]"
            aria-label="关闭客户清单匹配器"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Input Section */}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="client-pick-textarea"
                className="text-xs font-medium text-[#d4d4d8]"
              >
                粘贴客户消息或编号清单（支持中英文逗号、顿号、空格、换行、# 号混排）
              </label>
              <div className="flex items-center gap-2">
                {rawText.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setRawText('');
                      setDisambiguatedIds({});
                    }}
                    className="rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-1 text-[11px] font-medium text-[#d4d4d8] hover:bg-[#2a2a32] whitespace-nowrap"
                  >
                    清空
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleFillSample}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#f59e0b]/50 bg-[#1f1f24] px-2.5 py-1 text-[11px] font-medium text-[#fcd34d] hover:bg-[#2a2a32] whitespace-nowrap"
                >
                  <Sparkles className="h-3 w-3 text-[#f59e0b]" />
                  <span>填入示例客户清单</span>
                </button>
              </div>
            </div>

            <textarea
              id="client-pick-textarea"
              rows={4}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="例如：DSCF1022, 1024、4503 #09012 X2D_0302.JPG&#10;也可直接整段粘贴微信聊天记录，系统会自动提取照片编号..."
              className="w-full rounded-lg border border-[#3f3f46] bg-[#0b0b0d] px-3.5 py-2.5 font-mono text-xs leading-relaxed text-[#f4f4f5] placeholder-[#71717a] focus:border-[#22d3ee] focus:outline-none"
            />
          </div>

          {/* Live Parsed Results */}
          {parsed.rawTokenCount === 0 ? (
            <div className="rounded-lg border border-[#26262b] bg-[#0f0f12] px-4 py-8 text-center text-xs text-[#a1a1aa]">
              粘贴编号或点击右上角「填入示例客户清单」，实时预览精确匹配、模糊消歧与缺失核对。
            </div>
          ) : (
            <div className="space-y-3">
              {/* Summary Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#26262b] bg-[#0f0f12] px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-mono">
                  <span className="text-[#6ee7b7]">
                    已确认匹配 <strong>{resolvedPhotos.length}</strong> 张
                  </span>
                  <span className="text-[#3f3f46]">·</span>
                  <span className="text-[#f59e0b]">
                    含伴随 RAW <strong>{rawCompanionCount}</strong> 个
                  </span>
                  {parsed.ambiguous.length > 0 && (
                    <>
                      <span className="text-[#3f3f46]">·</span>
                      <span className="text-[#fcd34d]">
                        待消歧 <strong>{parsed.ambiguous.length}</strong> 项
                      </span>
                    </>
                  )}
                  {parsed.notFound.length > 0 && (
                    <>
                      <span className="text-[#3f3f46]">·</span>
                      <span className="text-[#fda4af]">
                        未找到 <strong>{parsed.notFound.length}</strong> 项
                      </span>
                    </>
                  )}
                </div>

                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#a1a1aa] select-none">
                  <input
                    type="checkbox"
                    checked={includeExtInLr}
                    onChange={(e) => setIncludeExtInLr(e.target.checked)}
                    className="accent-[#22d3ee]"
                  />
                  <span>LR 搜索串含扩展名</span>
                </label>
              </div>

              {/* 1. Exact / Number Matched */}
              <div className="rounded-lg border border-[#10b981]/30 bg-[#0e1412] p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-[#6ee7b7]">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#10b981]" />
                    <span>精确 / 编号匹配 ({parsed.exact.length})</span>
                  </span>
                  <span className="tabular-mono text-[11px] font-normal text-[#a1a1aa]">
                    支持完整名与纯尾号自动对齐
                  </span>
                </div>

                {parsed.exact.length === 0 ? (
                  <p className="text-xs text-[#71717a]">暂无唯一精确匹配项</p>
                ) : (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {parsed.exact.map((entry) => (
                      <div
                        key={`${entry.token}-${entry.photo.id}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-[#26262b] bg-[#141417] px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {entry.photo.thumbUrl && (
                            <img
                              src={entry.photo.thumbUrl}
                              alt={entry.photo.name}
                              referrerPolicy="no-referrer"
                              className="h-7 w-10 shrink-0 rounded object-cover"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="tabular-mono truncate font-medium text-[#f4f4f5]">
                              {entry.photo.name}
                            </div>
                            <div className="tabular-mono text-[10px] text-[#71717a]">
                              识别自 “{entry.token}”
                            </div>
                          </div>
                        </div>

                        {hasRawCompanion(entry.photo) && (
                          <span className="tabular-mono shrink-0 text-[10px] font-medium text-[#f59e0b]">
                            +RAW
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. Ambiguous Multi-Matches (Click to Disambiguate) */}
              {parsed.ambiguous.length > 0 && (
                <div className="rounded-lg border border-[#f59e0b]/35 bg-[#16130d] p-3.5">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#fcd34d]">
                    <AlertTriangle className="h-3.5 w-3.5 text-[#f59e0b]" />
                    <span>模糊多匹配 ({parsed.ambiguous.length}) · 请勾选目标照片消歧</span>
                  </div>
                  <div className="space-y-2.5">
                    {parsed.ambiguous.map((amb) => (
                      <div
                        key={amb.token}
                        className="rounded-md border border-[#26262b] bg-[#141417] p-2.5"
                      >
                        <div className="mb-2 text-[11px] text-[#d4d4d8]">
                          编号 <span className="tabular-mono font-semibold text-[#fcd34d]">“{amb.token}”</span>{' '}
                          匹配到 {amb.candidates.length} 张照片：
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {amb.candidates.map((cand) => {
                            const checked = Boolean(disambiguatedIds[`${amb.token}::${cand.id}`]);
                            return (
                              <button
                                key={cand.id}
                                type="button"
                                onClick={() => toggleAmbiguousPick(amb.token, cand.id)}
                                className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                                  checked
                                    ? 'border-[#10b981] bg-[#10b981]/15 text-[#6ee7b7]'
                                    : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]'
                                }`}
                              >
                                <span
                                  className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs border ${
                                    checked
                                      ? 'border-[#10b981] bg-[#10b981] text-[#0b0b0d]'
                                      : 'border-[#52525b]'
                                  }`}
                                >
                                  {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                                </span>
                                {cand.thumbUrl && (
                                  <img
                                    src={cand.thumbUrl}
                                    alt={cand.name}
                                    referrerPolicy="no-referrer"
                                    className="h-6 w-8 rounded object-cover"
                                  />
                                )}
                                <span className="tabular-mono">{cand.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 3. Not Found */}
              {parsed.notFound.length > 0 && (
                <div className="rounded-lg border border-[#f43f5e]/35 bg-[#170f12] p-3.5">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[#fda4af]">
                    <XCircle className="h-3.5 w-3.5 text-[#f43f5e]" />
                    <span>未找到编号 ({parsed.notFound.length}) · 请核对客户输入是否有误</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {parsed.notFound.map((tok) => (
                      <span
                        key={tok}
                        className="tabular-mono rounded border border-[#f43f5e]/35 bg-[#1f1216] px-2 py-0.5 text-[11px] text-[#fda4af]"
                      >
                        {tok}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#26262b] bg-[#101013] px-5 py-3.5 shrink-0">
          <button
            type="button"
            disabled={resolvedPhotos.length === 0}
            onClick={handleCopyLightroom}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3.5 py-2 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#22d3ee]/60 hover:bg-[#2a2a32] disabled:opacity-40 whitespace-nowrap"
          >
            {copiedLr ? (
              <>
                <ClipboardCheck className="h-3.5 w-3.5 text-[#10b981]" />
                <span className="text-[#6ee7b7]">已复制 Lightroom 搜索串</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-[#22d3ee]" />
                <span>复制 Lightroom 搜索串</span>
              </>
            )}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={resolvedPhotos.length === 0}
              onClick={() => handleApply('append')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3.5 py-2 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#10b981]/60 hover:text-[#6ee7b7] disabled:opacity-40 whitespace-nowrap"
            >
              <span>追加到当前精选 ({resolvedPhotos.length})</span>
            </button>

            <button
              type="button"
              disabled={resolvedPhotos.length === 0}
              onClick={() => handleApply('replace')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#f59e0b] px-4 py-2 text-xs font-semibold text-[#0b0b0d] transition-colors hover:bg-[#fbbf24] disabled:opacity-40 whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" />
              <span>仅保留客户清单 ({resolvedPhotos.length} 张)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
