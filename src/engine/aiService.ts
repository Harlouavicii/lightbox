import type { PhotoItem } from '../types/lightbox';
import type {
  AiGroupJudgeResult,
  AiPhotoCritiqueResult,
  AiSearchMatch,
  AiStylePresetId,
} from '../types/ai';

export class AiServiceError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 500, code = 'AI_ERROR') {
    super(message);
    this.name = 'AiServiceError';
    this.status = status;
    this.code = code;
  }
}

// Cache compressed base64 thumbnails in memory by `${photoId}::${maxWidth}`
const compressedThumbCache = new Map<string, string>();

export function clearAiThumbCache(): void {
  compressedThumbCache.clear();
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
    img.src = src;
  });
}

/**
 * Compress a photo on-demand in browser Canvas into a lightweight JPEG base64 string.
 * Originals and RAW files never leave the device.
 */
export async function compressPhotoForAi(
  photo: PhotoItem,
  maxWidth: number,
  quality: number
): Promise<string> {
  const safeMax = Math.min(512, Math.max(128, Math.round(maxWidth)));
  const cacheKey = `${photo.id}::${safeMax}::${quality.toFixed(2)}`;
  const cached = compressedThumbCache.get(cacheKey);
  if (cached) return cached;

  const src = photo.previewUrl || photo.thumbUrl;
  if (!src) {
    throw new AiServiceError(
      `照片 ${photo.name} 缺少可用预览图（例如未提取出预览的纯 RAW），无法发送缩略图。`,
      400,
      'NO_PREVIEW'
    );
  }

  let img: HTMLImageElement;
  try {
    img = await loadImageElement(src);
  } catch {
    throw new AiServiceError(`无法在本地读取 ${photo.name} 的缩略图。`, 400, 'IMAGE_LOAD_FAILED');
  }

  const naturalW = img.naturalWidth || img.width || safeMax;
  const naturalH = img.naturalHeight || img.height || safeMax;
  const scale = Math.min(1, safeMax / Math.max(naturalW, naturalH));
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new AiServiceError('浏览器 Canvas 初始化失败，无法压缩缩略图。', 500, 'CANVAS_ERROR');
  }

  ctx.fillStyle = '#0b0b0d';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

  // Keep memory bounded
  if (compressedThumbCache.size > 300) {
    const firstKey = compressedThumbCache.keys().next().value;
    if (firstKey) compressedThumbCache.delete(firstKey);
  }
  compressedThumbCache.set(cacheKey, base64);
  return base64;
}

function buildLocalMetricsPayload(photo: PhotoItem) {
  return {
    sharpness: photo.metrics?.sharpness,
    centerSharpness: photo.metrics?.centerSharpness,
    brightness: photo.metrics?.brightness,
    highlightClip: photo.metrics?.highlightClip,
    shadowClip: photo.metrics?.shadowClip,
    qualityScore: photo.qualityScore,
    defects: photo.defects,
  };
}

async function postAiJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new AiServiceError(
      '无法连接本地 AI 代理服务，请检查网络或刷新后重试（本地选片功能不受影响）。',
      0,
      'NETWORK_ERROR'
    );
  }

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const errObj = payload as { message?: string; code?: string } | null;
    if (res.status === 413) {
      throw new AiServiceError(
        errObj?.message || '请求缩略图体积超过限制，请稍后重试。',
        413,
        'PAYLOAD_TOO_LARGE'
      );
    }
    if (res.status === 429) {
      throw new AiServiceError(
        errObj?.message || 'AI 请求触发限流 (429)，请稍候片刻再试。',
        429,
        'RATE_LIMITED'
      );
    }
    throw new AiServiceError(
      errObj?.message || `AI 视觉分析请求失败 (HTTP ${res.status})，请稍后重试。`,
      res.status,
      errObj?.code || 'HTTP_ERROR'
    );
  }

  return payload as T;
}

export async function aiJudgeGroup(params: {
  groupId: string;
  groupLabel?: string;
  photos: PhotoItem[];
  preset: AiStylePresetId;
  preference: string;
  signal?: AbortSignal;
}): Promise<AiGroupJudgeResult> {
  const candidates = params.photos.filter((p) => Boolean(p.previewUrl || p.thumbUrl)).slice(0, 16);
  if (candidates.length === 0) {
    throw new AiServiceError('本组没有可分析的预览缩略图。', 400, 'NO_VALID_PHOTOS');
  }

  const encodedPhotos = await Promise.all(
    candidates.map(async (photo) => ({
      id: photo.id,
      filename: photo.name,
      imageBase64: await compressPhotoForAi(photo, 512, 0.72),
      localMetrics: buildLocalMetricsPayload(photo),
    }))
  );

  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const data = await postAiJson<{
    bestPhotoId: string;
    summary: string;
    evaluations: AiGroupJudgeResult['evaluations'];
  }>(
    '/api/ai/judge-group',
    {
      groupLabel: params.groupLabel,
      preset: params.preset,
      preference: params.preference,
      photos: encodedPhotos,
    },
    params.signal
  );

  return {
    groupId: params.groupId,
    bestPhotoId: data.bestPhotoId,
    summary: data.summary,
    evaluations: data.evaluations,
    preset: params.preset,
    preference: params.preference,
    evaluatedAt: Date.now(),
  };
}

export async function aiCritiquePhoto(params: {
  photo: PhotoItem;
  preset: AiStylePresetId;
  preference: string;
  signal?: AbortSignal;
}): Promise<AiPhotoCritiqueResult> {
  const imageBase64 = await compressPhotoForAi(params.photo, 512, 0.72);

  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const data = await postAiJson<Omit<AiPhotoCritiqueResult, 'photoId' | 'evaluatedAt'>>(
    '/api/ai/critique-photo',
    {
      photoId: params.photo.id,
      filename: params.photo.name,
      imageBase64,
      preset: params.preset,
      preference: params.preference,
      exif: {
        camera: params.photo.exif.camera,
        aperture: params.photo.exif.aperture,
        shutter: params.photo.exif.shutter,
        iso: params.photo.exif.iso,
        focalLength: params.photo.exif.focalLength,
      },
      localMetrics: buildLocalMetricsPayload(params.photo),
    },
    params.signal
  );

  return {
    photoId: params.photo.id,
    ...data,
    evaluatedAt: Date.now(),
  };
}

export async function aiSearchPhotos(params: {
  query: string;
  photos: PhotoItem[];
  signal?: AbortSignal;
  onBatchProgress?: (doneBatches: number, totalBatches: number) => void;
}): Promise<AiSearchMatch[]> {
  const trimmed = params.query.trim();
  if (!trimmed) {
    throw new AiServiceError('请输入要查找的画面描述。', 400, 'INVALID_QUERY');
  }

  const searchable = params.photos.filter((p) => Boolean(p.previewUrl || p.thumbUrl));
  if (searchable.length === 0) {
    throw new AiServiceError('当前图库没有可检索的缩略图。', 400, 'NO_VALID_PHOTOS');
  }

  const BATCH_SIZE = 24;
  const totalBatches = Math.ceil(searchable.length / BATCH_SIZE);
  const allMatches: AiSearchMatch[] = [];

  for (let b = 0; b < totalBatches; b++) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const slice = searchable.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
    const encoded = await Promise.all(
      slice.map(async (photo) => ({
        id: photo.id,
        filename: photo.name,
        imageBase64: await compressPhotoForAi(photo, 256, 0.7),
        localMetrics: buildLocalMetricsPayload(photo),
      }))
    );

    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const data = await postAiJson<{ matches: AiSearchMatch[] }>(
      '/api/ai/search-photos',
      {
        query: trimmed,
        photos: encoded,
      },
      params.signal
    );

    if (Array.isArray(data.matches)) {
      allMatches.push(...data.matches);
    }
    params.onBatchProgress?.(b + 1, totalBatches);
  }

  // Deduplicate & sort by relevance desc
  const bestById = new Map<string, AiSearchMatch>();
  for (const m of allMatches) {
    const existing = bestById.get(m.photoId);
    if (!existing || m.relevance > existing.relevance) {
      bestById.set(m.photoId, m);
    }
  }
  return Array.from(bestById.values()).sort((a, b) => b.relevance - a.relevance);
}
