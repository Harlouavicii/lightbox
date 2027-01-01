export type AiStylePresetId =
  | 'general'
  | 'portrait'
  | 'wedding'
  | 'street'
  | 'commercial';

export interface AiStylePresetOption {
  id: AiStylePresetId;
  label: string;
  shortDesc: string;
}

export const AI_STYLE_PRESETS: AiStylePresetOption[] = [
  { id: 'general', label: '通用综合', shortDesc: '构图、锐度与氛围均衡评估' },
  { id: 'portrait', label: '人像写真·重表情眼神', shortDesc: '严筛闭眼虚焦，优先自然眼神光' },
  { id: 'wedding', label: '婚礼活动·重抓拍氛围', shortDesc: '看重情绪张力与互动瞬间' },
  { id: 'street', label: '街拍风光·重构图光影', shortDesc: '看重几何光影与画面纵深感' },
  { id: 'commercial', label: '商业静物·重质感锐度', shortDesc: '严控焦平面锐度与材质曝光' },
];

export const AI_PRIVACY_NOTICE =
  '按需触发 · 仅发送 ≤512px 压缩缩略图供 AI 视觉分析，原图与 RAW 永不离机';

export const AI_SEARCH_EXAMPLES = [
  '找出表情自然且适合封面的照片',
  '找出有闭眼或曝光问题的照片',
  '找光影氛围最强的镜头',
];

export interface AiPhotoEvaluation {
  photoId: string;
  aestheticScore: number; // 0-100
  verdict: 'recommend' | 'keep' | 'reject';
  tags: string[];
  reason: string;
}

export interface AiGroupJudgeResult {
  groupId: string;
  bestPhotoId: string;
  summary: string;
  evaluations: AiPhotoEvaluation[];
  preset: AiStylePresetId;
  preference: string;
  evaluatedAt: number;
}

export interface AiPhotoCritiqueResult {
  photoId: string;
  aestheticScore: number;
  compositionScore: number;
  lightingScore: number;
  expressionScore: number;
  tags: string[];
  summary: string;
  retouchTip: string;
  evaluatedAt: number;
}

export interface AiSearchMatch {
  photoId: string;
  relevance: number; // 0-100
  reason: string;
}

export interface AiSearchFilterState {
  query: string;
  matchesById: Record<string, AiSearchMatch>;
  orderedPhotoIds: string[];
}

export interface AiBatchProgress {
  active: boolean;
  current: number;
  total: number;
  currentGroupLabel: string;
  completedGroups: number;
  failedGroups: number;
  error?: string;
}
