import type { AnalysisMode, CullSettings, PhotoGroup, PhotoItem } from '../types/lightbox';

const POPCOUNT_4 = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

/**
 * Computes Hamming distance between two 16-character hex strings (64-bit dHash).
 */
export function hammingDistanceHex(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  let dist = 0;
  for (let i = 0; i < a.length; i++) {
    const na = parseInt(a[i], 16);
    const nb = parseInt(b[i], 16);
    if (Number.isNaN(na) || Number.isNaN(nb)) return 64;
    dist += POPCOUNT_4[(na ^ nb) & 0xf];
  }
  return dist;
}

/**
 * Computes Bhattacharyya similarity across the 16-bin R, G, B histograms (0..1).
 */
export function rgbHistogramSimilarity(h1: number[], h2: number[]): number {
  if (!h1 || !h2 || h1.length !== 48 || h2.length !== 48) return 0;
  let total = 0;
  for (let ch = 0; ch < 3; ch++) {
    let chSim = 0;
    const base = ch * 16;
    for (let i = 0; i < 16; i++) {
      chSim += Math.sqrt(Math.max(0, h1[base + i]) * Math.max(0, h2[base + i]));
    }
    total += Math.min(1, chSim);
  }
  return total / 3;
}

class UnionFind {
  private parent: Int32Array;
  private rank: Uint8Array;

  constructor(n: number) {
    this.parent = new Int32Array(n);
    this.rank = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }

  find(x: number): number {
    let root = x;
    while (this.parent[root] !== root) {
      root = this.parent[root];
    }
    let curr = x;
    while (curr !== root) {
      const next = this.parent[curr];
      this.parent[curr] = root;
      curr = next;
    }
    return root;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (this.rank[ra] < this.rank[rb]) {
      this.parent[ra] = rb;
    } else if (this.rank[ra] > this.rank[rb]) {
      this.parent[rb] = ra;
    } else {
      this.parent[rb] = ra;
      this.rank[ra]++;
    }
  }
}

function arePhotosSimilar(
  a: PhotoItem,
  b: PhotoItem,
  threshold: number,
  mode: AnalysisMode
): boolean {
  // Same-stem JPG + RAW in "separate" mode always belong to the same moment row
  if (a.baseName.toLowerCase() === b.baseName.toLowerCase()) {
    return true;
  }

  // Undecoded pure RAWs share a burst row if they carry the same scene hint or tight timestamp (≤ 4s)
  if (!a.metrics || !b.metrics) {
    if (a.sampleSceneHint && b.sampleSceneHint && a.sampleSceneHint === b.sampleSceneHint) {
      return true;
    }
    if (a.isRawOnly && b.isRawOnly && Math.abs(a.timestamp - b.timestamp) <= 4000) {
      return true;
    }
    return false;
  }

  const dist = hammingDistanceHex(a.metrics.dHash, b.metrics.dHash);
  if (mode === 'fast') {
    return dist <= threshold;
  }

  // Enhanced local mode: fuse dHash Hamming distance with 16-bin RGB histogram similarity
  const histSim = rgbHistogramSimilarity(a.metrics.rgbHist, b.metrics.rgbHist);
  if (dist <= Math.max(4, threshold - 3) && histSim >= 0.62) {
    return true;
  }
  if (dist <= threshold && histSim >= 0.78) {
    return true;
  }
  if (dist <= threshold + 4 && histSim >= 0.9) {
    return true;
  }
  return false;
}

/**
 * Union-Find clustering combining capture timestamp window, 64-bit dHash distance,
 * and (in Enhanced Local mode) 16-bin RGB color histogram similarity.
 */
export function buildSimilarityGroups(
  photos: PhotoItem[],
  settings: CullSettings
): PhotoGroup[] {
  const active = photos
    .filter((p) => !p.triageRejected)
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp || a.name.localeCompare(b.name));

  if (active.length === 0) return [];

  const uf = new UnionFind(active.length);
  const windowMs = settings.burstWindowSec * 1000;

  for (let i = 0; i < active.length; i++) {
    const pi = active[i];
    for (let j = i + 1; j < active.length; j++) {
      const pj = active[j];
      const deltaMs = Math.abs(pj.timestamp - pi.timestamp);
      if (deltaMs > windowMs) {
        // Since sorted by timestamp, further photos exceed the burst window
        break;
      }
      if (arePhotosSimilar(pi, pj, settings.similarityThreshold, settings.analysisMode)) {
        uf.union(i, j);
      }
    }
  }

  const buckets = new Map<number, PhotoItem[]>();
  for (let i = 0; i < active.length; i++) {
    const root = uf.find(i);
    const list = buckets.get(root);
    if (list) list.push(active[i]);
    else buckets.set(root, [active[i]]);
  }

  const rawGroups = Array.from(buckets.values()).map((items) => {
    items.sort((a, b) => a.timestamp - b.timestamp || a.name.localeCompare(b.name));
    const minTs = items[0].timestamp;
    const maxTs = items[items.length - 1].timestamp;
    const hint = items.find((it) => it.sampleSceneHint)?.sampleSceneHint;
    return {
      items,
      minTs,
      timeSpanSec: Math.max(0, Math.round((maxTs - minTs) / 1000)),
      label: hint,
    };
  });

  // Sort multi-photo groups chronologically, keeping natural timeline order
  rawGroups.sort((a, b) => a.minTs - b.minTs);

  return rawGroups.map((g, idx) => ({
    id: `grp-${idx + 1}`,
    index: idx + 1,
    photoIds: g.items.map((it) => it.id),
    isSingleton: g.items.length === 1,
    timeSpanSec: g.timeSpanSec,
    label: g.label,
  }));
}
