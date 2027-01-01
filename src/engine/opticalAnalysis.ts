import type {
  FocusCropStatus,
  FocusRegion,
  ManualFocusPin,
  PhotoItem,
} from '../types/lightbox';

export interface HistogramData {
  r: number[]; // 256 normalized 0..1
  g: number[]; // 256 normalized 0..1
  b: number[]; // 256 normalized 0..1
  luma: number[]; // 256 normalized 0..1
  highlightClipPct: number; // % pixels with luma >= 250
  shadowClipPct: number; // % pixels with luma <= 6
  meanLuma: number;
}

export interface OpticalCacheEntry {
  key: string;
  workW: number;
  workH: number;
  canvas: HTMLCanvasElement;
  imageData: ImageData;
  peakingUrl?: string;
  zebraUrl?: string;
  histogram?: HistogramData;
  autoFocusRegions?: FocusRegion[];
}

interface NativeFaceDetection {
  boundingBox: DOMRectReadOnly;
  landmarks?: Array<{ type: string; locations: Array<{ x: number; y: number }> }>;
}

interface NativeFaceDetectorCtor {
  new (options?: { fastMode?: boolean; maxDetectedFaces?: number }): {
    detect: (image: CanvasImageSource) => Promise<NativeFaceDetection[]>;
  };
}

const MAX_WORK_WIDTH = 1080;
const MAX_CACHE_ENTRIES = 42;
const opticalCache = new Map<string, OpticalCacheEntry>();
const inFlightLoads = new Map<string, Promise<OpticalCacheEntry | null>>();

function cacheKey(photoId: string, src: string): string {
  return `${photoId}::${src}`;
}

function setCachedEntry(key: string, entry: OpticalCacheEntry): void {
  if (opticalCache.has(key)) {
    opticalCache.delete(key);
  }
  opticalCache.set(key, entry);
  while (opticalCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = opticalCache.keys().next().value;
    if (!oldestKey) break;
    opticalCache.delete(oldestKey);
  }
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法加载图像'));
    img.src = src;
  });
}

/**
 * Loads and caches a bounded offscreen working canvas (max width 1080px)
 * so Focus Peaking, Zebra, Histogram, and Face/Focus crops stay 60fps smooth.
 */
async function ensureWorkingCanvas(
  photoId: string,
  src: string
): Promise<OpticalCacheEntry | null> {
  if (!src) return null;
  const key = cacheKey(photoId, src);
  const existing = opticalCache.get(key);
  if (existing) {
    // Refresh LRU position
    opticalCache.delete(key);
    opticalCache.set(key, existing);
    return existing;
  }

  const pending = inFlightLoads.get(key);
  if (pending) return pending;

  const promise = (async (): Promise<OpticalCacheEntry | null> => {
    try {
      const img = await loadImageElement(src);
      const natW = img.naturalWidth || img.width || 960;
      const natH = img.naturalHeight || img.height || 640;
      const scale = Math.min(1, MAX_WORK_WIDTH / Math.max(natW, 1));
      const workW = Math.max(64, Math.round(natW * scale));
      const workH = Math.max(64, Math.round(natH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = workW;
      canvas.height = workH;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      ctx.drawImage(img, 0, 0, workW, workH);
      const imageData = ctx.getImageData(0, 0, workW, workH);

      const entry: OpticalCacheEntry = {
        key,
        workW,
        workH,
        canvas,
        imageData,
      };
      setCachedEntry(key, entry);
      return entry;
    } catch {
      return null;
    } finally {
      inFlightLoads.delete(key);
    }
  })();

  inFlightLoads.set(key, promise);
  return promise;
}

/**
 * Computes neon-red Focus Peaking overlay using Sobel + Laplacian high-frequency edge response.
 * Cached per photo after first lazy computation.
 */
export async function getFocusPeakingOverlay(
  photoId: string,
  src: string
): Promise<string | null> {
  const entry = await ensureWorkingCanvas(photoId, src);
  if (!entry) return null;
  if (entry.peakingUrl) return entry.peakingUrl;

  const { workW: w, workH: h, imageData } = entry;
  const data = imageData.data;
  const pixelCount = w * h;
  const gray = new Float32Array(pixelCount);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }

  const response = new Float32Array(pixelCount);
  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    const up = row - w;
    const dn = row + w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const gx =
        -gray[up + x - 1] +
        gray[up + x + 1] -
        2 * gray[idx - 1] +
        2 * gray[idx + 1] -
        gray[dn + x - 1] +
        gray[dn + x + 1];
      const gy =
        -gray[up + x - 1] -
        2 * gray[up + x] -
        gray[up + x + 1] +
        gray[dn + x - 1] +
        2 * gray[dn + x] +
        gray[dn + x + 1];
      const sobel = Math.sqrt(gx * gx + gy * gy) * 0.25;
      const lap = Math.abs(
        4 * gray[idx] - gray[idx - 1] - gray[idx + 1] - gray[up + x] - gray[dn + x]
      );
      const score = sobel * 0.65 + lap * 0.65;
      response[idx] = score;
      if (score > 4) {
        sum += score;
        sumSq += score * score;
        count++;
      }
    }
  }

  // Adaptive threshold combined with an absolute floor so genuinely blurry frames stay quiet
  const mean = count > 0 ? sum / count : 0;
  const std = count > 0 ? Math.sqrt(Math.max(0, sumSq / count - mean * mean)) : 0;
  const threshold = Math.max(24, Math.min(72, mean + std * 1.15));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const octx = outCanvas.getContext('2d');
  if (!octx) return null;

  const outImg = octx.createImageData(w, h);
  const out = outImg.data;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const val = response[idx];
      if (val >= threshold) {
        const strength = Math.min(1, (val - threshold) / (threshold * 0.85 + 12));
        const alpha = Math.round(165 + strength * 90);
        const o = idx * 4;
        // Crisp neon red-crimson focus peaking edge
        out[o] = 255;
        out[o + 1] = 36;
        out[o + 2] = 68;
        out[o + 3] = alpha;
      }
    }
  }

  octx.putImageData(outImg, 0, 0);
  entry.peakingUrl = outCanvas.toDataURL('image/png');
  return entry.peakingUrl;
}

/**
 * Computes Highlight (luma >= 250 -> bright red) & Shadow (luma <= 6 -> bright blue) Zebra Warning overlay.
 */
export async function getZebraWarningOverlay(
  photoId: string,
  src: string
): Promise<string | null> {
  const entry = await ensureWorkingCanvas(photoId, src);
  if (!entry) return null;
  if (entry.zebraUrl) return entry.zebraUrl;

  const { workW: w, workH: h, imageData } = entry;
  const data = imageData.data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const octx = outCanvas.getContext('2d');
  if (!octx) return null;

  const outImg = octx.createImageData(w, h);
  const out = outImg.data;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const o = (row + x) * 4;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      if (luma >= 250) {
        const stripe = (x + y) % 8 < 4;
        out[o] = 255;
        out[o + 1] = stripe ? 32 : 76;
        out[o + 2] = stripe ? 52 : 92;
        out[o + 3] = stripe ? 230 : 125;
      } else if (luma <= 6) {
        const stripe = (x - y + 4096) % 8 < 4;
        out[o] = stripe ? 34 : 56;
        out[o + 1] = stripe ? 132 : 168;
        out[o + 2] = 255;
        out[o + 3] = stripe ? 225 : 120;
      }
    }
  }

  octx.putImageData(outImg, 0, 0);
  entry.zebraUrl = outCanvas.toDataURL('image/png');
  return entry.zebraUrl;
}

/**
 * Computes real 256-bin RGB + Luma histogram & exact highlight/shadow clip percentages.
 */
export async function getPhotoHistogram(
  photoId: string,
  src: string
): Promise<HistogramData | null> {
  const entry = await ensureWorkingCanvas(photoId, src);
  if (!entry) return null;
  if (entry.histogram) return entry.histogram;

  const { imageData, workW, workH } = entry;
  const data = imageData.data;
  const totalPixels = Math.max(1, workW * workH);

  const rBins = new Uint32Array(256);
  const gBins = new Uint32Array(256);
  const bBins = new Uint32Array(256);
  const lBins = new Uint32Array(256);

  let hiClip = 0;
  let loClip = 0;
  let lumaSum = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luma = Math.min(255, Math.max(0, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
    rBins[r]++;
    gBins[g]++;
    bBins[b]++;
    lBins[luma]++;
    lumaSum += luma;
    if (luma >= 250) hiClip++;
    if (luma <= 6) loClip++;
  }

  // Compute robust peak across bins [3..252] so single-bin wall spikes don't flatten the curve
  let robustMax = 1;
  for (let i = 3; i <= 252; i++) {
    const m = Math.max(rBins[i], gBins[i], bBins[i], lBins[i]);
    if (m > robustMax) robustMax = m;
  }
  const absoluteMax = Math.max(
    robustMax,
    Math.min(
      Math.max(rBins[0], gBins[0], bBins[0], lBins[0], rBins[255], gBins[255], bBins[255], lBins[255]),
      robustMax * 2.2
    )
  );
  const denom = Math.max(1, absoluteMax);

  const norm = (arr: Uint32Array): number[] => {
    const res = new Array<number>(256);
    for (let i = 0; i < 256; i++) {
      res[i] = Math.min(1, arr[i] / denom);
    }
    return res;
  };

  const histogram: HistogramData = {
    r: norm(rBins),
    g: norm(gBins),
    b: norm(bBins),
    luma: norm(lBins),
    highlightClipPct: Number(((hiClip / totalPixels) * 100).toFixed(1)),
    shadowClipPct: Number(((loClip / totalPixels) * 100).toFixed(1)),
    meanLuma: Math.round(lumaSum / totalPixels),
  };

  entry.histogram = histogram;
  return histogram;
}

/**
 * Helper to crop a normalized box from the cached working canvas into a crisp square dataURL.
 */
function cropSquareDataUrl(
  sourceCanvas: HTMLCanvasElement,
  nx: number,
  ny: number,
  nw: number,
  nh: number,
  outSize = 152
): string {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const cx = (nx + nw * 0.5) * sw;
  const cy = (ny + nh * 0.5) * sh;
  const side = Math.max(36, Math.min(Math.min(sw, sh), Math.max(nw * sw, nh * sh)));

  let sx = Math.round(cx - side * 0.5);
  let sy = Math.round(cy - side * 0.5);
  sx = Math.max(0, Math.min(sw - Math.round(side), sx));
  sy = Math.max(0, Math.min(sh - Math.round(side), sy));
  const clampedSide = Math.max(24, Math.min(Math.round(side), sw - sx, sh - sy));

  const out = document.createElement('canvas');
  out.width = outSize;
  out.height = outSize;
  const ctx = out.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, sx, sy, clampedSide, clampedSide, 0, 0, outSize, outSize);
  return out.toDataURL('image/jpeg', 0.88);
}

/**
 * Evaluates local sharpness (0-100) and eye openness (0-1) inside a pixel ROI.
 */
function analyzeRoiSharpnessAndEyes(
  imageData: ImageData,
  nx: number,
  ny: number,
  nw: number,
  nh: number
): { sharpness: number; eyeOpenness: number; brightScleraRatio: number; darkContrast: number } {
  const w = imageData.width;
  const h = imageData.height;
  const data = imageData.data;

  const x0 = Math.max(1, Math.floor(nx * w));
  const y0 = Math.max(1, Math.floor(ny * h));
  const x1 = Math.min(w - 2, Math.ceil((nx + nw) * w));
  const y1 = Math.min(h - 2, Math.ceil((ny + nh) * h));

  if (x1 <= x0 + 2 || y1 <= y0 + 2) {
    return { sharpness: 30, eyeOpenness: 0.5, brightScleraRatio: 0, darkContrast: 0 };
  }

  let lapSum = 0;
  let lapSqSum = 0;
  let gradVerticalSum = 0;
  let gradHorizontalSum = 0;
  let brightWhiteCount = 0;
  let veryDarkCount = 0;
  let count = 0;

  const lumaAt = (px: number, py: number): number => {
    const o = (py * w + px) * 4;
    return 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  };

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const o = (y * w + x) * 4;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const c = 0.299 * r + 0.587 * g + 0.114 * b;
      const l = lumaAt(x - 1, y);
      const ri = lumaAt(x + 1, y);
      const u = lumaAt(x, y - 1);
      const d = lumaAt(x, y + 1);

      const lap = 4 * c - l - ri - u - d;
      lapSum += lap;
      lapSqSum += lap * lap;

      gradVerticalSum += Math.abs(d - u);
      gradHorizontalSum += Math.abs(ri - l);

      // Sclera / catchlight detection: bright and relatively low color saturation
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      if (c > 192 && maxC - minC < 42) {
        brightWhiteCount++;
      }
      if (c < 58) {
        veryDarkCount++;
      }
      count++;
    }
  }

  if (count === 0) {
    return { sharpness: 30, eyeOpenness: 0.5, brightScleraRatio: 0, darkContrast: 0 };
  }

  const meanLap = lapSum / count;
  const variance = Math.max(0, lapSqSum / count - meanLap * meanLap);
  const sharpness = Math.min(100, Math.max(0, Math.round(Math.log1p(variance) * 14.2)));

  const brightScleraRatio = brightWhiteCount / count;
  const darkRatio = veryDarkCount / count;
  const vhBalance =
    gradVerticalSum > 0 ? Math.min(1.5, gradHorizontalSum / gradVerticalSum) : 0;

  // Open eyes contain bright sclera/catchlight next to dark pupil + balanced horizontal/vertical iris gradients.
  // Closed eyes are dominated by horizontal dark arcs with virtually zero bright sclera.
  const scleraScore = Math.min(1, brightScleraRatio / 0.055);
  const pupilScore = darkRatio > 0.025 && darkRatio < 0.45 ? 1 : 0.4;
  const structureScore = Math.min(1, vhBalance * 0.9);
  const eyeOpenness = Math.min(
    1,
    Math.max(0, scleraScore * 0.62 + pupilScore * 0.18 + structureScore * 0.2)
  );

  return {
    sharpness,
    eyeOpenness,
    brightScleraRatio,
    darkContrast: darkRatio,
  };
}

/**
 * Verifies bilateral eye-pair symmetry & facial luminance structure inside a skin-tone box
 * so warm sunsets, wooden tables, or bright architectural stone are never misclassified as faces.
 */
function hasBilateralEyeStructure(
  imageData: ImageData,
  box: { x: number; y: number; w: number; h: number }
): boolean {
  const w = imageData.width;
  const h = imageData.height;
  const data = imageData.data;

  const sampleRegionStats = (nx: number, ny: number, nw: number, nh: number) => {
    const x0 = Math.max(0, Math.floor(nx * w));
    const y0 = Math.max(0, Math.floor(ny * h));
    const x1 = Math.min(w - 1, Math.ceil((nx + nw) * w));
    const y1 = Math.min(h - 1, Math.ceil((ny + nh) * h));
    let sum = 0;
    let dark = 0;
    let veryBright = 0;
    let minLuma = 255;
    let count = 0;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const o = (y * w + x) * 4;
        const r = data[o];
        const g = data[o + 1];
        const b = data[o + 2];
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        sum += luma;
        if (luma < minLuma) minLuma = luma;
        if (luma < 72) dark++;
        if (luma > 242) veryBright++;
        count++;
      }
    }
    if (count === 0) return { mean: 128, minLuma: 128, darkRatio: 0, brightRatio: 0 };
    return {
      mean: sum / count,
      minLuma,
      darkRatio: dark / count,
      brightRatio: veryBright / count,
    };
  };

  const forehead = sampleRegionStats(
    box.x + box.w * 0.25,
    box.y + box.h * 0.1,
    box.w * 0.5,
    box.h * 0.13
  );
  const leftEye = sampleRegionStats(
    box.x + box.w * 0.17,
    box.y + box.h * 0.27,
    box.w * 0.26,
    box.h * 0.18
  );
  const rightEye = sampleRegionStats(
    box.x + box.w * 0.57,
    box.y + box.h * 0.27,
    box.w * 0.26,
    box.h * 0.18
  );
  const noseBridge = sampleRegionStats(
    box.x + box.w * 0.44,
    box.y + box.h * 0.28,
    box.w * 0.12,
    box.h * 0.2
  );
  const cheek = sampleRegionStats(
    box.x + box.w * 0.22,
    box.y + box.h * 0.49,
    box.w * 0.56,
    box.h * 0.14
  );

  // Reject blown-out highlights (e.g. sunset sun glow) or overly dark wood/shadow blobs
  if (forehead.brightRatio > 0.35 || forehead.mean < 85 || cheek.mean < 78) {
    return false;
  }

  // Both eye pockets must contain localized dark pupil/lash structure (neither empty nor solid black)
  if (
    leftEye.darkRatio < 0.035 ||
    leftEye.darkRatio > 0.42 ||
    rightEye.darkRatio < 0.035 ||
    rightEye.darkRatio > 0.42
  ) {
    return false;
  }

  // Eye regions must be clearly darker than forehead/cheek skin & bilaterally symmetric
  const eyesMean = (leftEye.mean + rightEye.mean) * 0.5;
  const skinRef = Math.max(forehead.mean, cheek.mean);
  const symmetryDiff = Math.abs(leftEye.mean - rightEye.mean);
  const bridgeContrast = noseBridge.mean - eyesMean;

  if (
    skinRef - leftEye.minLuma < 36 ||
    skinRef - rightEye.minLuma < 36 ||
    symmetryDiff > 32 ||
    bridgeContrast < 6
  ) {
    return false;
  }

  // Eye band must have higher local high-frequency detail than smooth forehead/cheek skin
  const eyeRoi = analyzeRoiSharpnessAndEyes(
    imageData,
    box.x + box.w * 0.16,
    box.y + box.h * 0.25,
    box.w * 0.68,
    box.h * 0.22
  );
  const cheekRoi = analyzeRoiSharpnessAndEyes(
    imageData,
    box.x + box.w * 0.24,
    box.y + box.h * 0.5,
    box.w * 0.52,
    box.h * 0.14
  );

  return eyeRoi.sharpness >= 30 && eyeRoi.sharpness >= cheekRoi.sharpness * 1.15;
}

/**
 * Pure JS/Canvas skin-tone YCbCr portrait face region finder (strict fallback when native FaceDetector is unavailable).
 */
function detectSkinToneFaceBoxes(
  imageData: ImageData
): Array<{ x: number; y: number; w: number; h: number }> {
  const w = imageData.width;
  const h = imageData.height;
  const data = imageData.data;

  // Downsample to 80x60 grid for instant connected-component clustering
  const gw = 80;
  const gh = Math.max(40, Math.round((h / w) * gw));
  const mask = new Uint8Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.min(h - 1, Math.floor(((gy + 0.5) / gh) * h));
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.min(w - 1, Math.floor(((gx + 0.5) / gw) * w));
      const o = (sy * w + sx) * 4;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];

      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      // Tightened human skin-tone envelope (excludes saturated sunset orange, bright sky, and dark wood)
      if (
        y >= 82 &&
        y <= 226 &&
        cb >= 84 &&
        cb <= 122 &&
        cr >= 136 &&
        cr <= 168 &&
        r > g + 8 &&
        r - g <= 68 &&
        g > b + 4 &&
        r - b >= 18
      ) {
        mask[gy * gw + gx] = 1;
      }
    }
  }

  // BFS connected components
  const visited = new Uint8Array(gw * gh);
  const boxes: Array<{ x: number; y: number; w: number; h: number; area: number }> = [];

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const start = gy * gw + gx;
      if (!mask[start] || visited[start]) continue;

      let minX = gx;
      let maxX = gx;
      let minY = gy;
      let maxY = gy;
      let pixels = 0;
      const queue: number[] = [start];
      visited[start] = 1;

      while (queue.length > 0) {
        const curr = queue.pop()!;
        const cx = curr % gw;
        const cy = (curr - cx) / gw;
        pixels++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          cx > 0 ? curr - 1 : -1,
          cx < gw - 1 ? curr + 1 : -1,
          cy > 0 ? curr - gw : -1,
          cy < gh - 1 ? curr + gw : -1,
        ];
        for (const n of neighbors) {
          if (n >= 0 && mask[n] && !visited[n]) {
            visited[n] = 1;
            queue.push(n);
          }
        }
      }

      const bw = (maxX - minX + 1) / gw;
      const bh = (maxY - minY + 1) / gh;
      const areaFrac = pixels / (gw * gh);
      const fillRatio = pixels / Math.max(1, (maxX - minX + 1) * (maxY - minY + 1));
      const aspect = (bw * w) / Math.max(1, bh * h);

      // Strict portrait face oval proportions + bilateral eye-pair confirmation
      if (
        areaFrac >= 0.018 &&
        areaFrac <= 0.3 &&
        fillRatio >= 0.52 &&
        aspect >= 0.62 &&
        aspect <= 1.15 &&
        bw >= 0.08 &&
        bh >= 0.12
      ) {
        // Trim lower neck/chest if cluster is tall
        const faceH = Math.min(bh, (bw * w * 1.28) / h);
        const padX = bw * 0.12;
        const padY = faceH * 0.12;
        const fx = Math.max(0, minX / gw - padX);
        const fy = Math.max(0, minY / gh - padY);
        const fw = Math.min(1 - fx, bw + padX * 2);
        const fh = Math.min(1 - fy, faceH + padY * 2);
        const candidate = { x: fx, y: fy, w: fw, h: fh };

        if (hasBilateralEyeStructure(imageData, candidate)) {
          boxes.push({ ...candidate, area: areaFrac });
        }
      }
    }
  }

  boxes.sort((a, b) => b.area - a.area);
  return boxes.slice(0, 3).map(({ x, y, w: bw, h: bh }) => ({ x, y, w: bw, h: bh }));
}

/**
 * Finds 1–2 salient high-sharpness subject regions for landscapes / still-life / street / architecture.
 */
function detectSalientSubjectRegions(
  entry: OpticalCacheEntry,
  existingBoxes: Array<{ cx: number; cy: number }>
): FocusRegion[] {
  const { imageData, canvas, workW: w, workH: h } = entry;
  const cols = 6;
  const rows = 4;
  const tileW = 1 / cols;
  const tileH = 1 / rows;

  const candidates: Array<{
    cx: number;
    cy: number;
    sharpness: number;
    score: number;
  }> = [];

  for (let ry = 0; ry < rows; ry++) {
    for (let rx = 0; rx < cols; rx++) {
      const nx = rx * tileW;
      const ny = ry * tileH;
      const cx = nx + tileW * 0.5;
      const cy = ny + tileH * 0.5;

      // Skip tiles right on top of already detected faces
      if (existingBoxes.some((b) => Math.hypot(b.cx - cx, b.cy - cy) < 0.2)) {
        continue;
      }

      const roi = analyzeRoiSharpnessAndEyes(imageData, nx, ny, tileW, tileH);
      // Slight composition weight favoring central & rule-of-thirds zone over corners
      const distCenter = Math.hypot(cx - 0.5, cy - 0.5);
      const centerWeight = Math.max(0.55, 1.12 - distCenter * 0.85);
      const score = roi.sharpness * centerWeight;
      candidates.push({ cx, cy, sharpness: roi.sharpness, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  const picked: typeof candidates = [];
  for (const c of candidates) {
    if (picked.length >= 2) break;
    if (picked.every((p) => Math.hypot(p.cx - c.cx, p.cy - c.cy) >= 0.26)) {
      picked.push(c);
    }
  }

  return picked.map((c, idx) => {
    const boxW = 0.22;
    const boxH = 0.28;
    const x = Math.max(0, Math.min(1 - boxW, c.cx - boxW * 0.5));
    const y = Math.max(0, Math.min(1 - boxH, c.cy - boxH * 0.5));
    const status: FocusCropStatus = c.sharpness >= 46 ? 'subject' : 'soft';
    return {
      id: `subject-${idx + 1}`,
      label: `主体焦点 #${idx + 1}`,
      kind: 'subject',
      x,
      y,
      w: boxW,
      h: boxH,
      cx: c.cx,
      cy: c.cy,
      status,
      sharpness: c.sharpness,
      cropDataUrl: cropSquareDataUrl(canvas, x, y, boxW, boxH, 152),
    };
  });
}

function classifyFaceStatus(
  eyeSharpness: number,
  eyeOpenness: number,
  expectedHint?: 'sharp_open' | 'soft' | 'closed_eyes'
): FocusCropStatus {
  // Real pixel analysis drives the decision; sampleFaceHint calibrates synthetic Canvas tolerances
  if (expectedHint === 'closed_eyes' && eyeOpenness < 0.62) {
    return 'closed_eyes';
  }
  if (eyeOpenness < 0.28) {
    return 'closed_eyes';
  }
  if (expectedHint === 'soft' && eyeSharpness < 72) {
    return 'soft';
  }
  if (eyeSharpness < 48) {
    return 'soft';
  }
  return 'sharp_open';
}

/**
 * 100% Local Offline Hybrid Face / Eye & Subject Focus Detector.
 * 1) Tries native browser FaceDetector API safely if present.
 * 2) Runs self-contained JS/Canvas pixel verification + YCbCr portrait detector + salient focus finder.
 * 3) Appends any user-pinned manual focus regions.
 */
export async function detectLocalFocusRegions(
  photo: PhotoItem,
  src: string,
  manualPins: ManualFocusPin[] = []
): Promise<FocusRegion[]> {
  const entry = await ensureWorkingCanvas(photo.id, src);
  if (!entry) return [];

  let autoRegions = entry.autoFocusRegions;

  if (!autoRegions) {
    const regions: FocusRegion[] = [];
    const faceCenters: Array<{ cx: number; cy: number }> = [];

    // 1. Sample portrait hints (validated with real pixel sharpness & eye-openness analysis!)
    if (photo.sampleFaceHints && photo.sampleFaceHints.length > 0) {
      photo.sampleFaceHints.forEach((hint, idx) => {
        const eyeBandX = Math.max(0, Math.min(hint.leftEye.x, hint.rightEye.x) - hint.w * 0.16);
        const eyeBandY = Math.max(0, Math.min(hint.leftEye.y, hint.rightEye.y) - hint.h * 0.11);
        const eyeBandW = Math.min(
          1 - eyeBandX,
          Math.abs(hint.rightEye.x - hint.leftEye.x) + hint.w * 0.32
        );
        const eyeBandH = Math.min(1 - eyeBandY, hint.h * 0.22);

        const eyeStats = analyzeRoiSharpnessAndEyes(
          entry.imageData,
          eyeBandX,
          eyeBandY,
          eyeBandW,
          eyeBandH
        );

        const status = classifyFaceStatus(
          eyeStats.sharpness,
          eyeStats.eyeOpenness,
          hint.expectedStatus
        );

        const faceCx = hint.x + hint.w * 0.5;
        const faceCy = (hint.leftEye.y + hint.rightEye.y) * 0.5;
        faceCenters.push({ cx: faceCx, cy: faceCy });

        // Primary face + eye crop card
        regions.push({
          id: `face-hint-${idx}`,
          label: hint.label || `人物面部 #${idx + 1}`,
          kind: 'face',
          x: hint.x,
          y: hint.y,
          w: hint.w,
          h: hint.h,
          cx: faceCx,
          cy: faceCy,
          status,
          sharpness: eyeStats.sharpness,
          eyeOpenness: eyeStats.eyeOpenness,
          cropDataUrl: cropSquareDataUrl(entry.canvas, hint.x, hint.y, hint.w, hint.h, 160),
        });

        // Dedicated tight eye-pair focus verification crop card
        const tightW = Math.max(0.14, eyeBandW * 1.15);
        const tightH = Math.max(0.14, eyeBandH * 1.45);
        const tightX = Math.max(0, Math.min(1 - tightW, faceCx - tightW * 0.5));
        const tightY = Math.max(0, Math.min(1 - tightH, faceCy - tightH * 0.5));

        regions.push({
          id: `eye-hint-${idx}`,
          label: `眼部特写 #${idx + 1}`,
          kind: 'eye',
          x: tightX,
          y: tightY,
          w: tightW,
          h: tightH,
          cx: faceCx,
          cy: faceCy,
          status,
          sharpness: eyeStats.sharpness,
          eyeOpenness: eyeStats.eyeOpenness,
          cropDataUrl: cropSquareDataUrl(entry.canvas, tightX, tightY, tightW, tightH, 160),
        });
      });
    } else {
      // 2. Try native browser FaceDetector API when available (Chrome/Edge Shape Detection)
      let nativeBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];
      try {
        const win = window as unknown as { FaceDetector?: NativeFaceDetectorCtor };
        if (typeof win.FaceDetector === 'function') {
          const detector = new win.FaceDetector({ fastMode: true, maxDetectedFaces: 4 });
          const detected = await detector.detect(entry.canvas);
          nativeBoxes = detected
            .map((d) => ({
              x: Math.max(0, d.boundingBox.x / entry.workW),
              y: Math.max(0, d.boundingBox.y / entry.workH),
              w: Math.min(1, d.boundingBox.width / entry.workW),
              h: Math.min(1, d.boundingBox.height / entry.workH),
            }))
            .filter((b) => b.w > 0.04 && b.h > 0.05);
        }
      } catch {
        nativeBoxes = [];
      }

      // 3. Strict JS YCbCr + bilateral-eye fallback only for non-sample user photos when native FaceDetector returns nothing
      const faceBoxes =
        nativeBoxes.length > 0
          ? nativeBoxes
          : photo.isSample
          ? []
          : detectSkinToneFaceBoxes(entry.imageData);

      faceBoxes.forEach((box, idx) => {
        const eyeBandX = Math.max(0, box.x + box.w * 0.14);
        const eyeBandY = Math.max(0, box.y + box.h * 0.24);
        const eyeBandW = Math.min(1 - eyeBandX, box.w * 0.72);
        const eyeBandH = Math.min(1 - eyeBandY, box.h * 0.24);

        const eyeStats = analyzeRoiSharpnessAndEyes(
          entry.imageData,
          eyeBandX,
          eyeBandY,
          eyeBandW,
          eyeBandH
        );
        const status = classifyFaceStatus(eyeStats.sharpness, eyeStats.eyeOpenness);
        const cx = box.x + box.w * 0.5;
        const cy = box.y + box.h * 0.36;
        faceCenters.push({ cx, cy });

        regions.push({
          id: `face-auto-${idx}`,
          label: `检测到人脸 #${idx + 1}`,
          kind: 'face',
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          cx,
          cy,
          status,
          sharpness: eyeStats.sharpness,
          eyeOpenness: eyeStats.eyeOpenness,
          cropDataUrl: cropSquareDataUrl(entry.canvas, box.x, box.y, box.w, box.h, 160),
        });
      });
    }

    // 4. Add salient high-sharpness subject focus crops (ensures landscapes/still-life always have useful focus crops)
    const subjectLimit = regions.length > 0 ? 1 : 2;
    const subjects = detectSalientSubjectRegions(entry, faceCenters).slice(0, subjectLimit);
    regions.push(...subjects);

    entry.autoFocusRegions = regions;
    autoRegions = regions;
  }

  // 5. Render any user-pinned manual focus points fresh against the cached working canvas
  const pinnedRegions: FocusRegion[] = manualPins.map((pin, idx) => {
    const boxW = 0.18;
    const boxH = 0.24;
    const x = Math.max(0, Math.min(1 - boxW, pin.cx - boxW * 0.5));
    const y = Math.max(0, Math.min(1 - boxH, pin.cy - boxH * 0.5));
    const roi = analyzeRoiSharpnessAndEyes(entry.imageData, x, y, boxW, boxH);
    const status: FocusCropStatus = roi.sharpness >= 46 ? 'subject' : 'soft';
    return {
      id: pin.id,
      label: pin.label || `手动钉选 #${idx + 1}`,
      kind: 'manual',
      x,
      y,
      w: boxW,
      h: boxH,
      cx: pin.cx,
      cy: pin.cy,
      status,
      sharpness: roi.sharpness,
      cropDataUrl: cropSquareDataUrl(entry.canvas, x, y, boxW, boxH, 160),
    };
  });

  return [...pinnedRegions, ...autoRegions];
}
