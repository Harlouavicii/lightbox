import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const AI_REQUEST_TIMEOUT_MS = 55_000;

interface LocalMetricsInput {
  sharpness?: number;
  centerSharpness?: number;
  brightness?: number;
  highlightClip?: number;
  shadowClip?: number;
  qualityScore?: number;
  defects?: string[];
}

interface JudgePhotoPayload {
  id: string;
  filename: string;
  imageBase64: string;
  localMetrics?: LocalMetricsInput;
}

interface JudgeGroupRequest {
  groupLabel?: string;
  preset?: string;
  preference?: string;
  photos: JudgePhotoPayload[];
}

interface CritiquePhotoRequest {
  photoId: string;
  filename: string;
  imageBase64: string;
  preset?: string;
  preference?: string;
  exif?: {
    camera?: string;
    aperture?: string;
    shutter?: string;
    iso?: number;
    focalLength?: string;
  };
  localMetrics?: LocalMetricsInput;
}

interface SearchPhotoPayload {
  id: string;
  filename: string;
  imageBase64: string;
  localMetrics?: LocalMetricsInput;
}

interface SearchPhotosRequest {
  query: string;
  photos: SearchPhotoPayload[];
}

const PRESET_GUIDE: Record<string, string> = {
  general: '通用综合：均衡考量构图平衡、主体合焦清晰度、光线层次、自然表情与整体视觉张力。',
  portrait:
    '人像写真·重表情眼神：优先看眼神光与眼部合焦清晰度、表情自然松弛度、面部光影质感；严格淘汰闭眼、半睁眼、怪异抓拍或眼部虚焦。',
  wedding:
    '婚礼活动·重抓拍氛围：优先看真实情绪感染力、互动瞬间与现场故事氛围，在主体关键表情清晰前提下可略宽容轻微环境动态。',
  street:
    '街拍风光·重构图光影：优先看几何线条与构图秩序、光影明暗对比、色彩氛围与画面纵深感，淘汰杂乱无主体的画面。',
  commercial:
    '商业静物·重质感锐度：优先看焦平面精准度、材质细节锐利度、布光洁净度与高光暗部控制，严格淘汰偏软或曝光溢出。',
};

let cachedClient: GoogleGenAI | null = null;
let cachedKeyFingerprint = '';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedClient || cachedKeyFingerprint !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedKeyFingerprint = apiKey;
  }
  return cachedClient;
}

function cleanBase64(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const stripped = trimmed.startsWith('data:')
    ? trimmed.slice(trimmed.indexOf(',') + 1)
    : trimmed;
  if (stripped.length < 32 || stripped.length > 2_500_000) return null;
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(stripped)) return null;
  return stripped.replace(/[\r\n]/g, '');
}

function clampScore(val: unknown, fallback = 60): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function formatMetricsSummary(m?: LocalMetricsInput): string {
  if (!m) return '无本地指标';
  const parts: string[] = [];
  if (typeof m.sharpness === 'number' && Number.isFinite(m.sharpness)) {
    parts.push(`全局锐度=${Math.round(m.sharpness)}`);
  }
  if (typeof m.centerSharpness === 'number' && Number.isFinite(m.centerSharpness)) {
    parts.push(`中心锐度=${Math.round(m.centerSharpness)}`);
  }
  if (typeof m.brightness === 'number' && Number.isFinite(m.brightness)) {
    parts.push(`平均亮度=${Math.round(m.brightness)}/255`);
  }
  if (typeof m.highlightClip === 'number' && Number.isFinite(m.highlightClip)) {
    parts.push(`高光溢出=${(m.highlightClip * 100).toFixed(1)}%`);
  }
  if (typeof m.shadowClip === 'number' && Number.isFinite(m.shadowClip)) {
    parts.push(`暗部死黑=${(m.shadowClip * 100).toFixed(1)}%`);
  }
  if (Array.isArray(m.defects) && m.defects.length > 0) {
    parts.push(`本地初筛缺陷=${m.defects.slice(0, 4).join(',')}`);
  }
  return parts.length > 0 ? parts.join('，') : '无本地指标';
}

function parseJsonResponse<T>(rawText: string | undefined): T {
  if (!rawText || !rawText.trim()) {
    throw new Error('EMPTY_MODEL_OUTPUT');
  }
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return JSON.parse(cleaned) as T;
}

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('AI_TIMEOUT'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function classifyAiError(err: unknown): { status: number; code: string; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const lower = rawMessage.toLowerCase();
  const statusProp =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  if (rawMessage === 'AI_TIMEOUT' || lower.includes('timeout') || lower.includes('deadline')) {
    return {
      status: 504,
      code: 'TIMEOUT',
      message: 'AI 视觉分析响应超时，请稍后重试或减少单次图片数量。本地选片不受影响。',
    };
  }
  if (statusProp === 429 || lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message: 'AI 请求触发速率或配额限制 (429)，请稍候 10–30 秒再试，或在 Settings > Secrets 中检查配额。',
    };
  }
  if (
    statusProp === 401 ||
    statusProp === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthorized')
  ) {
    return {
      status: 503,
      code: 'AUTH_ERROR',
      message: '服务端 Gemini API 凭证无效或权限不足，请在 Settings > Secrets 面板检查配置。',
    };
  }
  if (rawMessage === 'EMPTY_MODEL_OUTPUT' || err instanceof SyntaxError) {
    return {
      status: 502,
      code: 'PARSE_ERROR',
      message: 'AI 返回结果格式异常，请重新尝试本次评片。',
    };
  }
  if (lower.includes('fetch failed') || lower.includes('econnreset') || lower.includes('enotfound')) {
    return {
      status: 502,
      code: 'NETWORK_ERROR',
      message: '服务端连接 Gemini 视觉服务失败，请检查网络后重试。',
    };
  }

  return {
    status: 502,
    code: 'AI_UPSTREAM_ERROR',
    message: 'AI 视觉服务暂时不可用，请稍后重试（本地选片与导出功能可继续正常使用）。',
  };
}

async function callGeminiStructuredJson<T>(params: {
  ai: GoogleGenAI;
  systemInstruction: string;
  input: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: 'image/jpeg'; data: string }
  >;
  schema: Record<string, unknown>;
}): Promise<T> {
  const interaction = await runWithTimeout(
    params.ai.interactions.create({
      model: GEMINI_MODEL,
      system_instruction: params.systemInstruction,
      input: params.input,
      generation_config: {
        thinking_level: 'minimal',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: params.schema,
      },
      store: false,
    }),
    AI_REQUEST_TIMEOUT_MS
  );

  return parseJsonResponse<T>(interaction.output_text);
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '15mb' }));

// Health check (does not leak secrets)
app.get('/api/ai/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    configured: Boolean(getGeminiClient()),
    model: GEMINI_MODEL,
  });
});

// 1. POST /api/ai/judge-group
app.post('/api/ai/judge-group', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      code: 'KEY_NOT_CONFIGURED',
      message: '服务端尚未配置 GEMINI_API_KEY，请在 Settings > Secrets 中配置后再使用 AI 辅助选片。',
    });
    return;
  }

  const body = (req.body ?? {}) as Partial<JudgeGroupRequest>;
  if (!Array.isArray(body.photos) || body.photos.length === 0 || body.photos.length > 16) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: '每组评片需提供 1–16 张有效压缩缩略图。',
    });
    return;
  }

  const presetKey = typeof body.preset === 'string' && body.preset in PRESET_GUIDE ? body.preset : 'general';
  const presetText = PRESET_GUIDE[presetKey];
  const groupLabel = sanitizeText(body.groupLabel, 80) || '连拍瞬间组';
  const preference = sanitizeText(body.preference, 240);

  const validPhotos: Array<{
    id: string;
    filename: string;
    data: string;
    metricsText: string;
  }> = [];

  for (const item of body.photos) {
    const id = sanitizeText(item?.id, 120);
    const filename = sanitizeText(item?.filename, 160) || id;
    const data = cleanBase64(item?.imageBase64);
    if (!id || !data) {
      res.status(400).json({
        code: 'INVALID_IMAGE',
        message: '存在缺失或损坏的缩略图数据，无法发起评片。',
      });
      return;
    }
    validPhotos.push({
      id,
      filename,
      data,
      metricsText: formatMetricsSummary(item?.localMetrics),
    });
  }

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: 'image/jpeg'; data: string }
  > = [
    {
      type: 'text',
      text: [
        `请对比评估这一组共 ${validPhotos.length} 张照片（场景分组：${groupLabel}）。`,
        `评审风格标准：${presetText}`,
        preference ? `摄影师额外偏好：${preference}` : '',
        '以下是本组所有候选照片（每张图之前标注了唯一的 photoId、文件名与本地算法初测指标）：',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];

  for (let i = 0; i < validPhotos.length; i++) {
    const p = validPhotos[i];
    inputBlocks.push({
      type: 'text',
      text: `【候选 #${i + 1}】photoId="${p.id}" | 文件名=${p.filename} | 本地参考(${p.metricsText})`,
    });
    inputBlocks.push({
      type: 'image',
      mime_type: 'image/jpeg',
      data: p.data,
    });
  }

  inputBlocks.push({
    type: 'text',
    text: '请仔细观察每张真实画面内容（主体对焦、表情眼神、闭眼与否、构图稳定性、光影氛围、曝光与干扰物），给出严格 JSON 评审结果：必须覆盖全部 photoId，选出最值得保留的 bestPhotoId，并给每张图写出接地气、像资深摄影暗房编辑说人话般的 1 句点评或退片理由。',
  });

  const schema = {
    type: 'object',
    properties: {
      bestPhotoId: {
        type: 'string',
        description: '本组最值得保留的 1 张照片的 photoId，必须严格等于输入列表中的某个 photoId。',
      },
      summary: {
        type: 'string',
        description: '1 句精炼中文总结本组对比结论（不超过 42 字）。',
      },
      evaluations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            photoId: { type: 'string' },
            aestheticScore: {
              type: 'integer',
              description: '0-100 的综合视觉审美与可用度评分',
            },
            verdict: {
              type: 'string',
              enum: ['recommend', 'keep', 'reject'],
              description: 'recommend=本组首选推荐, keep=可备选保留, reject=建议淘汰跳过',
            },
            tags: {
              type: 'array',
              items: { type: 'string' },
              description: '2-3 个简短中文标签（每词 3-6 字，如 眼部清晰、表情自然、疑似闭眼、构图更稳、光线氛围佳、主体偏软、高光过曝）',
            },
            reason: {
              type: 'string',
              description: '1 句接地气的中文人话点评或退片理由（12-34 字）',
            },
          },
          required: ['photoId', 'aestheticScore', 'verdict', 'tags', 'reason'],
        },
      },
    },
    required: ['bestPhotoId', 'summary', 'evaluations'],
  };

  try {
    const raw = await callGeminiStructuredJson<{
      bestPhotoId: string;
      summary: string;
      evaluations: Array<{
        photoId: string;
        aestheticScore: number;
        verdict: 'recommend' | 'keep' | 'reject';
        tags: string[];
        reason: string;
      }>;
    }>({
      ai,
      systemInstruction:
        '你是专业商业摄影选片总监，正在暗房协助摄影师从连拍瞬间中挑选最佳成片。你必须完全基于真实看到的图像内容作判断，语言克制、专业、说人话，绝不编造画面里不存在的元素。只输出符合 JSON Schema 的简体中文结果。',
      input: inputBlocks,
      schema,
    });

    const validIdSet = new Set(validPhotos.map((p) => p.id));
    const evalMap = new Map<
      string,
      {
        photoId: string;
        aestheticScore: number;
        verdict: 'recommend' | 'keep' | 'reject';
        tags: string[];
        reason: string;
      }
    >();

    for (const ev of Array.isArray(raw.evaluations) ? raw.evaluations : []) {
      if (!ev || typeof ev.photoId !== 'string' || !validIdSet.has(ev.photoId)) continue;
      const verdict =
        ev.verdict === 'recommend' || ev.verdict === 'keep' || ev.verdict === 'reject'
          ? ev.verdict
          : 'keep';
      const tags = Array.isArray(ev.tags)
        ? ev.tags
            .map((t) => sanitizeText(t, 12))
            .filter(Boolean)
            .slice(0, 4)
        : [];
      evalMap.set(ev.photoId, {
        photoId: ev.photoId,
        aestheticScore: clampScore(ev.aestheticScore, 65),
        verdict,
        tags,
        reason: sanitizeText(ev.reason, 120) || '画面整体表现平稳。',
      });
    }

    // Ensure every input photo has an entry
    const normalizedEvaluations = validPhotos.map((p) => {
      const found = evalMap.get(p.id);
      if (found) return found;
      return {
        photoId: p.id,
        aestheticScore: 55,
        verdict: 'keep' as const,
        tags: ['候选画面'],
        reason: '整体可用，可结合同组其他张对比取舍。',
      };
    });

    let bestPhotoId = validIdSet.has(raw.bestPhotoId) ? raw.bestPhotoId : '';
    if (!bestPhotoId) {
      const sorted = normalizedEvaluations
        .slice()
        .sort((a, b) => b.aestheticScore - a.aestheticScore);
      bestPhotoId = sorted[0]?.photoId ?? validPhotos[0].id;
    }

    // Guarantee bestPhotoId has verdict 'recommend'
    const finalEvaluations = normalizedEvaluations.map((ev) =>
      ev.photoId === bestPhotoId ? { ...ev, verdict: 'recommend' as const } : ev
    );

    res.json({
      bestPhotoId,
      summary: sanitizeText(raw.summary, 140) || '已完成本组画面综合对比，已标出首选成片。',
      evaluations: finalEvaluations,
    });
  } catch (err) {
    console.error('[AI judge-group error]', err);
    const classified = classifyAiError(err);
    res.status(classified.status).json({
      code: classified.code,
      message: classified.message,
    });
  }
});

// 2. POST /api/ai/critique-photo
app.post('/api/ai/critique-photo', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      code: 'KEY_NOT_CONFIGURED',
      message: '服务端尚未配置 GEMINI_API_KEY，请在 Settings > Secrets 中配置后再使用 AI 评图。',
    });
    return;
  }

  const body = (req.body ?? {}) as Partial<CritiquePhotoRequest>;
  const photoId = sanitizeText(body.photoId, 120);
  const filename = sanitizeText(body.filename, 160) || photoId;
  const imageData = cleanBase64(body.imageBase64);

  if (!photoId || !imageData) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: '缺少有效的单图缩略图数据。',
    });
    return;
  }

  const presetKey = typeof body.preset === 'string' && body.preset in PRESET_GUIDE ? body.preset : 'general';
  const preference = sanitizeText(body.preference, 240);
  const exifParts: string[] = [];
  if (body.exif?.camera) exifParts.push(sanitizeText(body.exif.camera, 60));
  if (body.exif?.focalLength) exifParts.push(sanitizeText(body.exif.focalLength, 20));
  if (body.exif?.aperture) exifParts.push(sanitizeText(body.exif.aperture, 20));
  if (body.exif?.shutter) exifParts.push(sanitizeText(body.exif.shutter, 20));
  if (typeof body.exif?.iso === 'number' && Number.isFinite(body.exif.iso)) {
    exifParts.push(`ISO ${Math.round(body.exif.iso)}`);
  }

  const schema = {
    type: 'object',
    properties: {
      aestheticScore: { type: 'integer', description: '0-100 审美总分' },
      compositionScore: { type: 'integer', description: '0-100 构图分' },
      lightingScore: { type: 'integer', description: '0-100 光影色彩分' },
      expressionScore: {
        type: 'integer',
        description: '0-100 情绪表情/主体张力分（非人像按画面氛围与主体张力打分）',
      },
      tags: {
        type: 'array',
        items: { type: 'string' },
        description: '3-4 个简短中文关键词标签',
      },
      summary: {
        type: 'string',
        description: '1-2 句犀利且接地气的中文专业视觉点评（30-75 字）',
      },
      retouchTip: {
        type: 'string',
        description: '1 句可直接照做的 Lightroom 后期修图参数方向建议（如高光/阴影/色温/裁剪/降噪建议，25-60 字）',
      },
    },
    required: [
      'aestheticScore',
      'compositionScore',
      'lightingScore',
      'expressionScore',
      'tags',
      'summary',
      'retouchTip',
    ],
  };

  try {
    const raw = await callGeminiStructuredJson<{
      aestheticScore: number;
      compositionScore: number;
      lightingScore: number;
      expressionScore: number;
      tags: string[];
      summary: string;
      retouchTip: string;
    }>({
      ai,
      systemInstruction:
        '你是资深暗房图片编辑与 Lightroom 后期调色师。基于真实图像内容给出精准的四维评分、直击要点的中文视觉点评，以及 1 句具体可落地的 Lightroom 修图建议。严格遵守 JSON Schema 输出。',
      input: [
        {
          type: 'text',
          text: [
            `请点评单张照片：${filename}`,
            `拍摄参考 EXIF：${exifParts.length > 0 ? exifParts.join(' · ') : '未知'}`,
            `本地参考指标：${formatMetricsSummary(body.localMetrics)}`,
            `评审侧重：${PRESET_GUIDE[presetKey]}`,
            preference ? `摄影师偏好：${preference}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        },
        {
          type: 'image',
          mime_type: 'image/jpeg',
          data: imageData,
        },
      ],
      schema,
    });

    res.json({
      aestheticScore: clampScore(raw.aestheticScore, 70),
      compositionScore: clampScore(raw.compositionScore, 70),
      lightingScore: clampScore(raw.lightingScore, 70),
      expressionScore: clampScore(raw.expressionScore, 70),
      tags: Array.isArray(raw.tags)
        ? raw.tags
            .map((t) => sanitizeText(t, 14))
            .filter(Boolean)
            .slice(0, 5)
        : [],
      summary: sanitizeText(raw.summary, 200) || '画面层次完整，具备不错的后期调色空间。',
      retouchTip:
        sanitizeText(raw.retouchTip, 180) ||
        '建议轻压高光并微提阴影细节，配合适度自然饱和度与局部锐化突出主体。',
    });
  } catch (err) {
    console.error('[AI critique-photo error]', err);
    const classified = classifyAiError(err);
    res.status(classified.status).json({
      code: classified.code,
      message: classified.message,
    });
  }
});

// 3. POST /api/ai/search-photos
app.post('/api/ai/search-photos', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      code: 'KEY_NOT_CONFIGURED',
      message: '服务端尚未配置 GEMINI_API_KEY，请在 Settings > Secrets 中配置后再使用 AI 语义找片。',
    });
    return;
  }

  const body = (req.body ?? {}) as Partial<SearchPhotosRequest>;
  const query = sanitizeText(body.query, 200);
  if (!query) {
    res.status(400).json({
      code: 'INVALID_QUERY',
      message: '请输入需要查找的画面描述或筛选条件。',
    });
    return;
  }

  if (!Array.isArray(body.photos) || body.photos.length === 0 || body.photos.length > 24) {
    res.status(400).json({
      code: 'INVALID_BATCH',
      message: '单批语义搜片需提供 1–24 张压缩缩略图。',
    });
    return;
  }

  const validPhotos: Array<{
    id: string;
    filename: string;
    data: string;
    metricsText: string;
  }> = [];

  for (const item of body.photos) {
    const id = sanitizeText(item?.id, 120);
    const filename = sanitizeText(item?.filename, 160) || id;
    const data = cleanBase64(item?.imageBase64);
    if (!id || !data) continue;
    validPhotos.push({
      id,
      filename,
      data,
      metricsText: formatMetricsSummary(item?.localMetrics),
    });
  }

  if (validPhotos.length === 0) {
    res.status(400).json({
      code: 'NO_VALID_IMAGES',
      message: '没有可用于视觉搜索的有效缩略图。',
    });
    return;
  }

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: 'image/jpeg'; data: string }
  > = [
    {
      type: 'text',
      text: `摄影师的自然语言找片条件：「${query}」\n请审阅以下 ${validPhotos.length} 张缩略图，仅挑出真正符合条件的照片并按匹配度从高到低排序。如果没有照片符合条件，请返回空数组 matches: []，切勿强行凑数。`,
    },
  ];

  for (let i = 0; i < validPhotos.length; i++) {
    const p = validPhotos[i];
    inputBlocks.push({
      type: 'text',
      text: `【图 #${i + 1}】photoId="${p.id}" | 文件名=${p.filename} | 参考(${p.metricsText})`,
    });
    inputBlocks.push({
      type: 'image',
      mime_type: 'image/jpeg',
      data: p.data,
    });
  }

  const schema = {
    type: 'object',
    properties: {
      matches: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            photoId: { type: 'string' },
            relevance: {
              type: 'integer',
              description: '匹配相关度 0-100（仅返回 >=55 的真实匹配项）',
            },
            reason: {
              type: 'string',
              description: '1 句简明中文匹配理由（10-32 字）',
            },
          },
          required: ['photoId', 'relevance', 'reason'],
        },
      },
    },
    required: ['matches'],
  };

  try {
    const raw = await callGeminiStructuredJson<{
      matches: Array<{
        photoId: string;
        relevance: number;
        reason: string;
      }>;
    }>({
      ai,
      systemInstruction:
        '你是精准的摄影图库视觉检索引擎。根据摄影师的中文自然语言条件，只挑选真实图像内容高度符合的照片，绝不把不相关的图强行塞进结果。每条匹配理由用 1 句地道简体中文说明画面为何命中条件。',
      input: inputBlocks,
      schema,
    });

    const validIdSet = new Set(validPhotos.map((p) => p.id));
    const seen = new Set<string>();
    const matches = (Array.isArray(raw.matches) ? raw.matches : [])
      .filter((m) => m && typeof m.photoId === 'string' && validIdSet.has(m.photoId) && !seen.has(m.photoId))
      .map((m) => {
        seen.add(m.photoId);
        return {
          photoId: m.photoId,
          relevance: clampScore(m.relevance, 75),
          reason: sanitizeText(m.reason, 100) || '画面内容符合你的查找条件。',
        };
      })
      .filter((m) => m.relevance >= 50)
      .sort((a, b) => b.relevance - a.relevance);

    res.json({ matches });
  } catch (err) {
    console.error('[AI search-photos error]', err);
    const classified = classifyAiError(err);
    res.status(classified.status).json({
      code: classified.code,
      message: classified.message,
    });
  }
});

// Handle payload-too-large errors cleanly as JSON
app.use((err: unknown, _req: Request, res: Response, next: (err?: unknown) => void) => {
  if (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type?: string }).type === 'entity.too.large'
  ) {
    res.status(413).json({
      code: 'PAYLOAD_TOO_LARGE',
      message: '单次发送的缩略图体积超出限制 (15MB)，请缩小批次或稍后重试。',
    });
    return;
  }
  next(err);
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Lightbox Pro Server] Listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Lightbox Pro Server] Failed to start:', err);
  process.exit(1);
});
