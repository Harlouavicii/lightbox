import type {
  AnalysisMode,
  CullSettings,
  PhotoDecision,
  PhotoGroup,
  PhotoItem,
} from '../types/lightbox';
import { getEffectiveDecision } from '../types/lightbox';
import { computeTechnicalScore } from './imageAnalyzer';
import { buildSimilarityGroups } from './grouping';

/**
 * Computes overall photographic quality score (0-100):
 * - Combines global & center-weighted sharpness + exposure balance
 * - Penalizes detected blur / clipping defects so clean frames always rank first
 */
export function computePhotoQualityScore(
  photo: PhotoItem,
  mode: AnalysisMode
): number {
  const base = computeTechnicalScore(photo, mode);
  if (photo.defects.length === 0) return base;
  const penalty = photo.defects.length * 38;
  return Math.max(1, Math.min(24, base - penalty));
}

/**
 * Clusters non-defect photos into chronological Moment Rows via Union-Find,
 * and organizes detected defects into a clear dedicated row so they remain
 * reviewable and one-click recallable inside Stage 2.
 */
export function buildMomentGroups(
  photos: PhotoItem[],
  settings: CullSettings
): PhotoGroup[] {
  const cleanPhotos = photos
    .filter((p) => p.defects.length === 0)
    .map((p) => ({ ...p, triageRejected: false }));
  const defectPhotos = photos
    .filter((p) => p.defects.length > 0)
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp || a.name.localeCompare(b.name));

  const normalGroups = buildSimilarityGroups(cleanPhotos, settings).map((g, i) => ({
    ...g,
    id: `moment-${i + 1}`,
    index: i + 1,
    isDefectGroup: false,
  }));

  if (defectPhotos.length > 0) {
    const minTs = defectPhotos[0].timestamp;
    const maxTs = defectPhotos[defectPhotos.length - 1].timestamp;
    normalGroups.push({
      id: 'moment-defects',
      index: normalGroups.length + 1,
      photoIds: defectPhotos.map((p) => p.id),
      isSingleton: false,
      isDefectGroup: true,
      timeSpanSec: Math.max(0, Math.round((maxTs - minTs) / 1000)),
      label: '自动检测废片（模糊 / 过曝 / 欠曝）',
    });
  }

  return normalGroups;
}

/**
 * Computes the default target keep count: 1 best photo per normal Moment Row.
 */
export function computeDefaultTargetCount(groups: PhotoGroup[]): number {
  const normalCount = groups.filter((g) => !g.isDefectGroup).length;
  return normalCount;
}

/**
 * Applies global engine recommendations based on targetKeepCount while
 * strictly preserving any user manualOverride ('keep' | 'skip').
 */
export function applyEngineRecommendations(
  photos: PhotoItem[],
  groups: PhotoGroup[],
  targetKeepCount: number,
  mode: AnalysisMode
): PhotoItem[] {
  const byId = new Map<string, PhotoItem>();
  for (const p of photos) {
    byId.set(p.id, {
      ...p,
      qualityScore: computePhotoQualityScore(p, mode),
      isGroupBest: false,
    });
  }

  // Assign groupId & identify the #1 best photo in each normal Moment Row
  const intraRankById = new Map<string, number>();
  for (const g of groups) {
    const members = g.photoIds
      .map((id) => byId.get(id))
      .filter((item): item is PhotoItem => Boolean(item));

    // Rank members by qualityScore desc (tie-break chronologically)
    const ranked = members
      .slice()
      .sort((a, b) => b.qualityScore - a.qualityScore || a.timestamp - b.timestamp);

    ranked.forEach((item, rankIdx) => {
      item.groupId = g.id;
      intraRankById.set(item.id, rankIdx);
      if (!g.isDefectGroup && rankIdx === 0) {
        item.isGroupBest = true;
      }
    });
  }

  const allUpdated = Array.from(byId.values());

  // Count photos already locked as 'keep' by the user
  let manualKeepCount = 0;
  for (const p of allUpdated) {
    if (p.manualOverride === 'keep') manualKeepCount++;
  }

  const clampedTarget = Math.max(0, Math.min(allUpdated.length, Math.round(targetKeepCount)));
  const engineBudget = Math.max(0, clampedTarget - manualKeepCount);

  // Rank unlocked photos:
  // Tier 0: #1 best non-defect photo from each normal Moment Row (sorted by quality desc)
  // Tier 1: runner-up non-defect photos (by intra-group rank asc, then quality desc)
  // Tier 2: defect photos (only selected if slider exceeds all clean photos)
  const unlocked = allUpdated.filter((p) => !p.manualOverride);
  unlocked.sort((a, b) => {
    const tierA = a.defects.length > 0 ? 2 : a.isGroupBest ? 0 : 1;
    const tierB = b.defects.length > 0 ? 2 : b.isGroupBest ? 0 : 1;
    if (tierA !== tierB) return tierA - tierB;
    if (tierA === 1) {
      const rA = intraRankById.get(a.id) ?? 99;
      const rB = intraRankById.get(b.id) ?? 99;
      if (rA !== rB) return rA - rB;
    }
    return b.qualityScore - a.qualityScore || a.timestamp - b.timestamp;
  });

  const engineKeepIds = new Set<string>();
  for (let i = 0; i < Math.min(engineBudget, unlocked.length); i++) {
    engineKeepIds.add(unlocked[i].id);
  }

  // Return in original photo array order with updated engineDecision & synced finalStatus
  return photos.map((orig) => {
    const p = byId.get(orig.id)!;
    let engineDecision: PhotoDecision;
    if (p.manualOverride) {
      // Keep engineDecision stable for unlocked fallback if user resets manual overrides later
      engineDecision = p.isGroupBest && p.defects.length === 0 ? 'keep' : 'skip';
    } else {
      engineDecision = engineKeepIds.has(p.id) ? 'keep' : 'skip';
    }
    const effective = getEffectiveDecision({ engineDecision, manualOverride: p.manualOverride });
    return {
      ...p,
      engineDecision,
      triageRejected: p.defects.length > 0 && effective === 'skip',
      finalStatus: effective === 'keep' ? 'winner' : 'loser',
    };
  });
}
