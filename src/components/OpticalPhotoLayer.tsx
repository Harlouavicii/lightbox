import { useEffect, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import {
  getFocusPeakingOverlay,
  getZebraWarningOverlay,
} from '../engine/opticalAnalysis';
import type { FocusRegion } from '../types/lightbox';

interface OpticalPhotoLayerProps {
  photoId: string;
  src: string;
  alt: string;
  zoom: number;
  pan: { x: number; y: number };
  isDragging: boolean;
  showPeaking: boolean;
  showZebra: boolean;
  activeFocusPoint?: { cx: number; cy: number } | null;
  regions?: FocusRegion[];
  pinMode?: boolean;
  onPinClick?: (cx: number, cy: number) => void;
  onBaseSizeMeasured?: (size: { width: number; height: number }) => void;
}

export function OpticalPhotoLayer({
  photoId,
  src,
  alt,
  zoom,
  pan,
  isDragging,
  showPeaking,
  showZebra,
  activeFocusPoint,
  regions,
  pinMode = false,
  onPinClick,
  onBaseSizeMeasured,
}: OpticalPhotoLayerProps) {
  const [peakingUrl, setPeakingUrl] = useState<string | null>(null);
  const [zebraUrl, setZebraUrl] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Lazy-compute & cache Focus Peaking overlay only when enabled
  useEffect(() => {
    let active = true;
    if (!showPeaking || !src) {
      setPeakingUrl(null);
      return;
    }
    getFocusPeakingOverlay(photoId, src).then((url) => {
      if (active) setPeakingUrl(url);
    });
    return () => {
      active = false;
    };
  }, [photoId, showPeaking, src]);

  // Lazy-compute & cache Zebra clipping overlay only when enabled
  useEffect(() => {
    let active = true;
    if (!showZebra || !src) {
      setZebraUrl(null);
      return;
    }
    getZebraWarningOverlay(photoId, src).then((url) => {
      if (active) setZebraUrl(url);
    });
    return () => {
      active = false;
    };
  }, [photoId, showZebra, src]);

  const reportBaseSize = () => {
    const el = imgRef.current;
    if (!el || !onBaseSizeMeasured) return;
    const rect = el.getBoundingClientRect();
    const safeZoom = Math.max(0.1, zoom);
    const width = rect.width / safeZoom;
    const height = rect.height / safeZoom;
    if (width > 10 && height > 10) {
      onBaseSizeMeasured({ width, height });
    }
  };

  useEffect(() => {
    reportBaseSize();
    const onResize = () => reportBaseSize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [src, zoom]);

  const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onPinClick) return;
    if (!pinMode && !e.shiftKey) return;
    const el = imgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const cx = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
    const cy = Math.max(0.02, Math.min(0.98, (e.clientY - rect.top) / rect.height));
    e.stopPropagation();
    onPinClick(cx, cy);
  };

  if (!src) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-[#26262b] bg-[#141417] px-8 py-12 text-center">
        <ImageOff className="h-7 w-7 text-[#71717a]" />
        <div className="text-xs font-medium text-[#f4f4f5]">未提取到 RAW 内嵌预览</div>
      </div>
    );
  }

  return (
    <div
      onClick={handleImageClick}
      style={{
        transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
      }}
      className={`relative inline-flex max-h-full max-w-full items-center justify-center will-change-transform ${
        isDragging ? '' : 'transition-transform duration-150 ease-out'
      } ${pinMode ? 'cursor-crosshair' : ''}`}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        draggable={false}
        referrerPolicy="no-referrer"
        onLoad={reportBaseSize}
        className="block max-h-full max-w-full object-contain rounded-sm shadow-2xl"
      />

      {/* FastRawViewer Focus Peaking Neon Red Overlay */}
      {showPeaking && peakingUrl && (
        <img
          src={peakingUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain opacity-95"
        />
      )}

      {/* FastRawViewer Zebra Highlight/Shadow Warning Overlay */}
      {showZebra && zebraUrl && (
        <img
          src={zebraUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain opacity-90"
        />
      )}

      {/* Subtle Face / Manual Pin boxes when Loupe shows regions */}
      {regions &&
        regions
          .filter((r) => r.kind === 'face' || r.kind === 'manual')
          .map((r) => {
            const borderColor =
              r.status === 'closed_eyes'
                ? 'border-[#f43f5e]/80'
                : r.status === 'soft'
                ? 'border-[#f59e0b]/75'
                : r.kind === 'manual'
                ? 'border-[#fcd34d]/80'
                : 'border-[#10b981]/70';
            return (
              <div
                key={r.id}
                aria-hidden="true"
                style={{
                  left: `${r.x * 100}%`,
                  top: `${r.y * 100}%`,
                  width: `${r.w * 100}%`,
                  height: `${r.h * 100}%`,
                }}
                className={`pointer-events-none absolute rounded-xs border ${borderColor}`}
              />
            );
          })}

      {/* Active selected focus target crosshair */}
      {activeFocusPoint && (
        <div
          aria-hidden="true"
          style={{
            left: `${activeFocusPoint.cx * 100}%`,
            top: `${activeFocusPoint.cy * 100}%`,
          }}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
        >
          <div className="h-7 w-7 rounded-full border border-[#f59e0b] shadow-[0_0_0_1px_rgba(0,0,0,0.75)]" />
        </div>
      )}
    </div>
  );
}
