import { AlertTriangle, Loader2, ShieldCheck, Sliders, Sparkles } from 'lucide-react';
import type { AiPhotoCritiqueResult, AiPhotoEvaluation } from '../types/ai';

interface AiCritiqueCardProps {
  groupEval?: AiPhotoEvaluation;
  critique?: AiPhotoCritiqueResult;
  loading: boolean;
  error?: string | null;
  onRequestCritique: () => void;
}

function ScoreCell({ label, value }: { label: string; value: number }) {
  const tone =
    value >= 82
      ? 'text-[#6ee7b7]'
      : value >= 65
      ? 'text-[#fcd34d]'
      : 'text-[#fda4af]';
  const barTone =
    value >= 82
      ? 'bg-[#10b981]'
      : value >= 65
      ? 'bg-[#f59e0b]'
      : 'bg-[#f43f5e]';

  return (
    <div className="rounded-md border border-[#26262b] bg-[#0e0e12] px-2 py-1.5">
      <div className="flex items-center justify-between text-[10px]">
        <span className="text-[#a1a1aa]">{label}</span>
        <span className={`tabular-mono font-semibold ${tone}`}>{value}</span>
      </div>
      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[#202026]">
        <div
          className={`h-full rounded-full ${barTone}`}
          style={{ width: `${Math.max(4, Math.min(100, value))}%` }}
        />
      </div>
    </div>
  );
}

export function AiCritiqueCard({
  groupEval,
  critique,
  loading,
  error,
  onRequestCritique,
}: AiCritiqueCardProps) {
  return (
    <div className="rounded-lg border border-[#a855f7]/35 bg-[#14131a] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="h-3.5 w-3.5 text-[#c084fc] shrink-0" />
          <h4 className="text-xs font-semibold text-[#f4f4f5] truncate">AI 视觉点评</h4>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={onRequestCritique}
          className="inline-flex items-center gap-1 rounded-md border border-[#a855f7]/60 bg-[#1f1f24] px-2 py-1 text-[11px] font-medium text-[#e9d5ff] transition-colors hover:bg-[#a855f7]/25 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {loading ? (
            <>
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>分析中...</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3 w-3 text-[#fcd34d]" />
              <span>{critique ? '重评此图' : 'AI 评此图'}</span>
            </>
          )}
        </button>
      </div>

      {/* Cached Group Evaluation Preview */}
      {groupEval && (
        <div className="rounded-md border border-[#26262b] bg-[#0e0e12] p-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                groupEval.verdict === 'recommend'
                  ? 'bg-[#a855f7]/25 text-[#e9d5ff] border border-[#a855f7]/50'
                  : groupEval.verdict === 'reject'
                  ? 'bg-[#f43f5e]/20 text-[#fda4af] border border-[#f43f5e]/45'
                  : 'bg-[#1f1f24] text-[#d4d4d8] border border-[#3f3f46]'
              }`}
            >
              {groupEval.verdict === 'recommend'
                ? '✨ 本组 AI 推荐'
                : groupEval.verdict === 'reject'
                ? 'AI 建议淘汰'
                : 'AI 备选保留'}
            </span>
            <span className="tabular-mono text-[11px] font-semibold text-[#fcd34d]">
              AI {groupEval.aestheticScore} 分
            </span>
          </div>

          {groupEval.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {groupEval.tags.map((t) => (
                <span
                  key={t}
                  className="rounded border border-[#3f3f46] bg-[#1a1a20] px-1.5 py-0.5 text-[10px] text-[#d4d4d8]"
                >
                  {t}
                </span>
              ))}
            </div>
          )}

          <p className="text-[11px] leading-relaxed text-[#d4d4d8]">{groupEval.reason}</p>
        </div>
      )}

      {/* Detailed Single-Photo 4-Dimension Critique */}
      {critique && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-1.5">
            <ScoreCell label="审美总分" value={critique.aestheticScore} />
            <ScoreCell label="构图" value={critique.compositionScore} />
            <ScoreCell label="光影" value={critique.lightingScore} />
            <ScoreCell label="情绪表情" value={critique.expressionScore} />
          </div>

          {critique.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {critique.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded border border-[#a855f7]/35 bg-[#1b1626] px-1.5 py-0.5 text-[10px] text-[#e9d5ff]"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}

          <p className="text-[11px] leading-relaxed text-[#e4e4e7]">{critique.summary}</p>

          <div className="rounded-md border border-[#f59e0b]/35 bg-[#19150d] p-2 space-y-1">
            <div className="flex items-center gap-1 text-[10px] font-semibold text-[#fcd34d]">
              <Sliders className="h-3 w-3" />
              <span>Lightroom 后期建议</span>
            </div>
            <p className="text-[11px] leading-relaxed text-[#fde68a]/90">
              {critique.retouchTip}
            </p>
          </div>
        </div>
      )}

      {!groupEval && !critique && !loading && !error && (
        <p className="text-[11px] leading-relaxed text-[#a1a1aa]">
          点击「AI 评此图」获取构图、光影、表情四维评分与 Lightroom 调色建议。
        </p>
      )}

      {error && (
        <div className="flex items-start gap-1.5 rounded-md border border-[#f43f5e]/45 bg-[#241217] p-2 text-[11px] leading-relaxed text-[#fda4af]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex items-center gap-1.5 pt-0.5 text-[10px] text-[#71717a]">
        <ShieldCheck className="h-3 w-3 shrink-0 text-[#a855f7]" />
        <span>按需发送 ≤512px 缩略图 · 原图/RAW 不离机</span>
      </div>
    </div>
  );
}
