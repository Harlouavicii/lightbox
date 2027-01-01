import type { PhotoItem } from '../types/lightbox';

export interface ExactMatchEntry {
  token: string;
  photo: PhotoItem;
  matchType: 'exact_name' | 'exact_base' | 'suffix_number';
}

export interface AmbiguousMatchEntry {
  token: string;
  candidates: PhotoItem[];
}

export interface ClientListParseResult {
  rawTokenCount: number;
  exact: ExactMatchEntry[];
  ambiguous: AmbiguousMatchEntry[];
  notFound: string[];
}

/**
 * Splits messy client pick lists (WeChat / Excel / CSV / text) into clean normalized tokens.
 * Supports Chinese/English commas, enumeration comma `、`, spaces, newlines, semicolons, and `#` prefixes.
 */
export function tokenizeClientList(rawText: string): string[] {
  if (!rawText.trim()) return [];
  const pieces = rawText
    .split(/[\s,，、;；:|/\\\n\r\t：]+/)
    .map((s) =>
      s
        .trim()
        .replace(/^[#＃'"“”‘’()（）[\]【】《》]+/, '')
        .replace(/['"“”‘’()（）[\]【】《》.。:：!！?？~～]+$/, '')
        .replace(/^(no\.?|编号|图号|照片|选片|精修|p)[:：#.\-\s]*/i, '')
        .trim()
    )
    // Ignore pure Chinese chat prose; photo codes always contain ASCII letters or digits
    .filter((s) => s.length >= 2 && /[a-z0-9]/i.test(s) && !/[\u4e00-\u9fff]/.test(s));

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const token of pieces) {
    const key = token.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(token);
    }
  }
  return unique;
}

/**
 * Matches parsed client tokens against all loaded photos with exact, baseName, and trailing-number fuzzy matching.
 */
export function matchClientListToPhotos(
  rawText: string,
  photos: PhotoItem[]
): ClientListParseResult {
  const tokens = tokenizeClientList(rawText);
  const exact: ExactMatchEntry[] = [];
  const ambiguous: AmbiguousMatchEntry[] = [];
  const notFound: string[] = [];

  const matchedPhotoIds = new Set<string>();

  for (const token of tokens) {
    const lower = token.toLowerCase();
    const baseToken = lower.replace(/\.[a-z0-9]{2,5}$/i, '');
    const digitsOnly = /^\d+$/.test(baseToken);

    // 1. Exact full filename match (case-insensitive)
    const exactNameHits = photos.filter((p) => p.name.toLowerCase() === lower);
    if (exactNameHits.length === 1) {
      if (!matchedPhotoIds.has(exactNameHits[0].id)) {
        matchedPhotoIds.add(exactNameHits[0].id);
        exact.push({ token, photo: exactNameHits[0], matchType: 'exact_name' });
      }
      continue;
    }

    // 2. Exact baseName match (ignoring extension)
    const exactBaseHits = photos.filter((p) => p.baseName.toLowerCase() === baseToken);
    if (exactBaseHits.length === 1) {
      if (!matchedPhotoIds.has(exactBaseHits[0].id)) {
        matchedPhotoIds.add(exactBaseHits[0].id);
        exact.push({ token, photo: exactBaseHits[0], matchType: 'exact_base' });
      }
      continue;
    } else if (exactBaseHits.length > 1) {
      ambiguous.push({ token, candidates: exactBaseHits });
      continue;
    }

    // 3. Trailing numeric suffix or substring match (e.g., "1024" -> "DSCF1024", "09012" -> "DSC09012")
    let fuzzyHits: PhotoItem[] = [];
    if (digitsOnly) {
      const strippedZeros = baseToken.replace(/^0+/, '') || '0';
      fuzzyHits = photos.filter((p) => {
        const b = p.baseName.toLowerCase();
        // Match trailing digits of baseName or main numeric group before underscore
        const tailMatch = b.match(/(\d+)(?:_[a-z]+)?$/);
        if (tailMatch) {
          const numStr = tailMatch[1];
          if (numStr === baseToken || numStr.endsWith(baseToken)) return true;
          const numStripped = numStr.replace(/^0+/, '') || '0';
          if (baseToken.length >= 3 && numStripped === strippedZeros) return true;
        }
        return b.endsWith(baseToken);
      });
    } else {
      fuzzyHits = photos.filter((p) => {
        const b = p.baseName.toLowerCase();
        return b.endsWith(baseToken) || (baseToken.length >= 4 && b.includes(baseToken));
      });
    }

    if (fuzzyHits.length === 1) {
      if (!matchedPhotoIds.has(fuzzyHits[0].id)) {
        matchedPhotoIds.add(fuzzyHits[0].id);
        exact.push({ token, photo: fuzzyHits[0], matchType: 'suffix_number' });
      }
    } else if (fuzzyHits.length > 1) {
      ambiguous.push({ token, candidates: fuzzyHits });
    } else {
      notFound.push(token);
    }
  }

  return {
    rawTokenCount: tokens.length,
    exact,
    ambiguous,
    notFound,
  };
}

/**
 * Generates a realistic 1-click sample client pick message based on the currently loaded gallery.
 * Includes exact name, bare tail digits, `#`-prefixed code, an ambiguous short suffix (if available), and 1 missing code.
 */
export function buildSampleClientMessage(photos: PhotoItem[]): string {
  if (photos.length === 0) {
    return 'DSCF1022, 1024、4503 #09012 X2D_0302.JPG 9999';
  }

  const clean = photos.filter((p) => p.defects.length === 0);
  const pool = clean.length >= 4 ? clean : photos;

  const p0 = pool[Math.min(1, pool.length - 1)];
  const p1 = pool[Math.min(3, pool.length - 1)];
  const p2 = pool[Math.min(6, pool.length - 1)];
  const p3 = pool[Math.min(pool.length - 2, Math.max(0, pool.length - 3))];
  const p4 = pool[pool.length - 1];

  const extractDigits = (base: string, len = 4): string => {
    const m = base.match(/(\d+)$/);
    if (!m) return base;
    return m[1].length > len ? m[1].slice(-len) : m[1];
  };

  // Look for a 2-digit suffix shared by 2+ photos so the user immediately sees disambiguation UI
  let ambiguousToken = '';
  const suffixMap = new Map<string, number>();
  for (const p of pool) {
    const m = p.baseName.match(/(\d{2})$/);
    if (m) {
      const s = m[1];
      suffixMap.set(s, (suffixMap.get(s) ?? 0) + 1);
    }
  }
  for (const [suf, cnt] of suffixMap.entries()) {
    if (cnt >= 2) {
      ambiguousToken = suf;
      break;
    }
  }

  const parts = [
    p0?.baseName,
    p1 ? extractDigits(p1.baseName, 4) : '',
    p2 ? `#${extractDigits(p2.baseName, 4)}` : '',
    p3?.name,
    p4 ? extractDigits(p4.baseName, 4) : '',
    ambiguousToken ? `#${ambiguousToken}` : '',
    '9999',
  ].filter(Boolean);

  return `老师这几张帮我精修一下：${parts[0]}, ${parts[1]}、${parts[2]}\n还有 ${parts
    .slice(3)
    .join(' ')}`;
}

/**
 * Formats matched photos into a Lightroom Library Filter "Text -> Filename -> Contains" search string.
 */
export function buildLightroomSearchString(
  photos: PhotoItem[],
  includeExtension = false
): string {
  const unique = new Map<string, PhotoItem>();
  for (const p of photos) unique.set(p.id, p);
  return Array.from(unique.values())
    .map((p) => (includeExtension ? p.name : p.baseName))
    .join(', ');
}
