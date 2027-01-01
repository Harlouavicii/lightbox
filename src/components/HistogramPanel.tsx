import { useEffect, useRef } from 'react';
import type { HistogramData } from '../engine/opticalAnalysis';

interface HistogramPanelProps {
  data: HistogramData | null;
  loading?: boolean;
  compact?: boolean;
}

export function HistogramPanel({ data, loading, compact = false }: HistogramPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;

    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, w, h);

    // Subtle darkroom quartile gridlines
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const gx = Math.round((w / 4) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }

    const drawChannel = (bins: number[], fill: string, stroke: string) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * w;
        const y = h - Math.min(1, bins[i]) * (h - 4);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * w;
        const y = h - Math.min(1, bins[i]) * (h - 4);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    drawChannel(data.r, 'rgba(244, 63, 94, 0.34)', 'rgba(251, 113, 133, 0.8)');
    drawChannel(data.g, 'rgba(16, 185, 129, 0.32)', 'rgba(52, 211, 153, 0.8)');
    drawChannel(data.b, 'rgba(59, 130, 246, 0.36)', 'rgba(96, 165, 250, 0.85)');
    ctx.restore();

    // Luma silhouette on top for crisp tonal reading
    drawChannel(data.luma, 'rgba(244, 244, 245, 0.14)', 'rgba(244, 244, 245, 0.72)');
  }, [data]);

  return (
    <div className="rounded-lg border border-[#26262b] bg-[#0e0e11] p-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-[#d4d4d8]">RGB / 亮度直方图</span>
        {data && (
          <span className="tabular-mono text-[10px] text-[#71717a]">
            均亮 {data.meanLuma}
          </span>
        )}
      </div>

      <div
        className={`relative w-full overflow-hidden rounded border border-[#1f1f24] bg-[#070709] ${
          compact ? 'h-20' : 'h-24'
        }`}
      >
        {loading && !data ? (
          <div className="flex h-full items-center justify-center text-[11px] text-[#71717a]">
            计算像素分布...
          </div>
        ) : data ? (
          <canvas
            ref={canvasRef}
            width={256}
            height={96}
            className="h-full w-full block"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-[11px] text-[#71717a]">
            无直方图数据
          </div>
        )}
      </div>

      {data && (
        <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] tabular-mono">
          <div className="flex items-center justify-between rounded border border-[#26262b] bg-[#141417] px-2 py-1">
            <span className="font-sans text-[10px] text-[#a1a1aa]">暗部死黑</span>
            <span
              className={
                data.shadowClipPct >= 3
                  ? 'font-semibold text-[#60a5fa]'
                  : 'text-[#d4d4d8]'
              }
            >
              {data.shadowClipPct.toFixed(1)}%
            </span>
          </div>
          <div className="flex items-center justify-between rounded border border-[#26262b] bg-[#141417] px-2 py-1">
            <span className="font-sans text-[10px] text-[#a1a1aa]">高光溢出</span>
            <span
              className={
                data.highlightClipPct >= 2
                  ? 'font-semibold text-[#fb7185]'
                  : 'text-[#d4d4d8]'
              }
            >
              {data.highlightClipPct.toFixed(1)}%
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
