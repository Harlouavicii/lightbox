import type {
  AnalysisMode,
  CullSettings,
  DefectType,
  PhotoItem,
  PhotoMetrics,
} from '../types/lightbox';

export interface AnalyzedBitmapResult {
  metrics: PhotoMetrics;
  thumbUrl: string;
  width: number;
  height: number;
}

async function decodeImageSource(
  blobOrUrl: Blob | string
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof blobOrUrl !== 'string' && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blobOrUrl);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement
    }
  }

  const url = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
  const shouldRevoke = typeof blobOrUrl !== 'string';

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => {
          if (shouldRevoke) URL.revokeObjectURL(url);
        },
      });
    };
    img.onerror = () => {
      if (shouldRevoke) URL.revokeObjectURL(url);
      reject(new Error('无法解码图片像素'));
    };
    img.src = url;
  });
}

function normalizeLaplacianVariance(variance: number): number {
  if (!Number.isFinite(variance) || variance <= 0) return 0;
  // Smooth monotonic mapping tuned for 360px-edge photographic frames:
  // blurred frames (~1-20 var) -> 4-16; sharp frames (~350-3500 var) -> 50-92
  const score = 100 * (1 - Math.exp(-Math.sqrt(variance) / 28));
  return Math.max(0, Math.min(100, Math.round(score)));
}

function computeDHash(source: CanvasImageSource): string {
  const canvas = document.createElement('canvas');
  canvas.width = 9;
  canvas.height = 8;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '0000000000000000';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(source, 0, 0, 9, 8);
  const { data } = ctx.getImageData(0, 0, 9, 8);

  const luma = new Float32Array(72);
  for (let i = 0; i < 72; i++) {
    const o = i * 4;
    luma[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }

  let hex = '';
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) {
      const idx = y * 9 + x;
      if (luma[idx] > luma[idx + 1]) {
        byte |= 1 << (7 - x);
      }
    }
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Runs real local Canvas computer-vision analysis on a photo:
 * - Global & center-weighted Laplacian variance sharpness (0-100)
 * - Mean brightness + highlight (>248) & shadow (<8) clipping ratios
 * - 64-bit dHash perceptual fingerprint
 * - 16-bin RGB color histogram (48 normalized values)
 * - Compact thumbnail dataURL for fast UI & IndexedDB persistence
 */
export async function analyzePhotoImage(
  blobOrUrl: Blob | string,
  options?: { thumbMaxEdge?: number }
): Promise<AnalyzedBitmapResult> {
  const decoded = await decodeImageSource(blobOrUrl);
  try {
    const { source, width, height } = decoded;
    const maxEdge = 360;
    const scale = Math.min(1, maxEdge / Math.max(width, height, 1));
    const aw = Math.max(16, Math.round(width * scale));
    const ah = Math.max(16, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = aw;
    canvas.height = ah;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Canvas 2D 上下文不可用');
    }
    ctx.drawImage(source, 0, 0, aw, ah);

    const imgData = ctx.getImageData(0, 0, aw, ah);
    const pixels = imgData.data;
    const totalPixels = aw * ah;
    const luma = new Float32Array(totalPixels);

    let sumBrightness = 0;
    let highlightCount = 0;
    let shadowCount = 0;
    const hist = new Array<number>(48).fill(0);

    for (let i = 0; i < totalPixels; i++) {
      const o = i * 4;
      const r = pixels[o];
      const g = pixels[o + 1];
      const b = pixels[o + 2];
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      luma[i] = y;
      sumBrightness += y;
      if (y > 248) highlightCount++;
      if (y < 8) shadowCount++;

      hist[r >> 4]++;
      hist[16 + (g >> 4)]++;
      hist[32 + (b >> 4)]++;
    }

    for (let i = 0; i < 48; i++) {
      hist[i] = Number((hist[i] / totalPixels).toFixed(5));
    }

    // Global & center-weighted (central 50%x50%) discrete Laplacian variance
    const cx0 = Math.floor(aw * 0.25);
    const cx1 = Math.ceil(aw * 0.75);
    const cy0 = Math.floor(ah * 0.25);
    const cy1 = Math.ceil(ah * 0.75);

    let gSum = 0;
    let gSumSq = 0;
    let gCount = 0;

    let cSum = 0;
    let cSumSq = 0;
    let cCount = 0;

    for (let y = 1; y < ah - 1; y++) {
      const rowOffset = y * aw;
      const inCenterY = y >= cy0 && y <= cy1;
      for (let x = 1; x < aw - 1; x++) {
        const idx = rowOffset + x;
        const lap =
          4 * luma[idx] -
          luma[idx - 1] -
          luma[idx + 1] -
          luma[idx - aw] -
          luma[idx + aw];

        gSum += lap;
        gSumSq += lap * lap;
        gCount++;

        if (inCenterY && x >= cx0 && x <= cx1) {
          cSum += lap;
          cSumSq += lap * lap;
          cCount++;
        }
      }
    }

    const gMean = gCount > 0 ? gSum / gCount : 0;
    const gVar = gCount > 0 ? Math.max(0, gSumSq / gCount - gMean * gMean) : 0;

    const cMean = cCount > 0 ? cSum / cCount : 0;
    const cVar = cCount > 0 ? Math.max(0, cSumSq / cCount - cMean * cMean) : 0;

    const sharpness = normalizeLaplacianVariance(gVar);
    const centerSharpness = normalizeLaplacianVariance(cVar);
    const brightness = Math.round(sumBrightness / totalPixels);
    const highlightClip = Number((highlightCount / totalPixels).toFixed(4));
    const shadowClip = Number((shadowCount / totalPixels).toFixed(4));
    const dHash = computeDHash(source);

    let thumbUrl = '';
    try {
      const targetThumbEdge = options?.thumbMaxEdge ?? 480;
      if (targetThumbEdge > maxEdge && Math.max(width, height) > maxEdge) {
        const tScale = Math.min(1, targetThumbEdge / Math.max(width, height, 1));
        const tw = Math.max(16, Math.round(width * tScale));
        const th = Math.max(16, Math.round(height * tScale));
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = tw;
        thumbCanvas.height = th;
        const tCtx = thumbCanvas.getContext('2d');
        if (tCtx) {
          tCtx.drawImage(source, 0, 0, tw, th);
          thumbUrl = thumbCanvas.toDataURL('image/jpeg', 0.76);
        } else {
          thumbUrl = canvas.toDataURL('image/jpeg', 0.76);
        }
      } else {
        thumbUrl = canvas.toDataURL('image/jpeg', 0.76);
      }
    } catch {
      thumbUrl = '';
    }

    return {
      metrics: {
        sharpness,
        centerSharpness,
        brightness,
        highlightClip,
        shadowClip,
        dHash,
        rgbHist: hist,
      },
      thumbUrl,
      width,
      height,
    };
  } finally {
    decoded.cleanup();
  }
}

export function getEffectiveSharpness(
  metrics: PhotoMetrics | undefined,
  mode: AnalysisMode
): number {
  if (!metrics) return 0;
  if (mode === 'enhanced') {
    return Math.round(metrics.centerSharpness * 0.65 + metrics.sharpness * 0.35);
  }
  return metrics.sharpness;
}

export function evaluatePhotoDefects(
  metrics: PhotoMetrics | undefined,
  settings: CullSettings
): DefectType[] {
  if (!metrics) return [];
  const defects: DefectType[] = [];

  const overBrightCutoff = Math.round(212 + (settings.exposureTolerance - 0.32) * 35);
  const underDarkCutoff = Math.round(32 - (settings.exposureTolerance - 0.32) * 30);

  const isOver =
    metrics.highlightClip >= settings.exposureTolerance ||
    (metrics.brightness >= overBrightCutoff && metrics.highlightClip >= 0.12);
  const isUnder =
    metrics.shadowClip >= settings.exposureTolerance ||
    (metrics.brightness <= underDarkCutoff && metrics.shadowClip >= 0.2);

  if (isOver) defects.push('overexposed');
  if (isUnder) defects.push('underexposed');

  // Avoid double-tagging heavily clipped white/black frames as blur
  const severelyClipped =
    (isOver && (metrics.highlightClip >= 0.45 || metrics.brightness >= 225)) ||
    (isUnder && (metrics.shadowClip >= 0.5 || metrics.brightness <= 24));

  const effectiveSharpness = getEffectiveSharpness(metrics, settings.analysisMode);
  if (!severelyClipped && effectiveSharpness < settings.blurThreshold) {
    defects.push('blur');
  }

  return defects;
}

export function computeTechnicalScore(photo: PhotoItem, mode: AnalysisMode): number {
  if (!photo.metrics) return 0;
  const sharp = getEffectiveSharpness(photo.metrics, mode);
  const clipPenalty =
    Math.max(0, photo.metrics.highlightClip - 0.08) * 65 +
    Math.max(0, photo.metrics.shadowClip - 0.12) * 55;
  const exposureBalance = 100 - Math.min(100, Math.abs(photo.metrics.brightness - 118) * 0.7);
  return Math.max(0, Math.min(100, Math.round(sharp * 0.72 + exposureBalance * 0.28 - clipPenalty)));
}
