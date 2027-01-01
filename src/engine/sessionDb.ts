import type {
  CullSettings,
  PersistedPhotoRecord,
  PersistedSession,
  PhotoGroup,
  PhotoItem,
  Stage,
} from '../types/lightbox';
import { DEFAULT_SETTINGS, getEffectiveDecision } from '../types/lightbox';

const DB_NAME = 'lightbox_local_culler_db';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';
const ACTIVE_SESSION_KEY = 'latest';
const CURRENT_SCHEMA_VERSION = 2;

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function serializePhoto(p: PhotoItem): PersistedPhotoRecord {
  return {
    id: p.id,
    name: p.name,
    baseName: p.baseName,
    relativePath: p.relativePath,
    ext: p.ext,
    size: p.size,
    displaySize: p.displaySize,
    lastModified: p.lastModified,
    isRawOnly: p.isRawOnly,
    rawPreviewExtracted: p.rawPreviewExtracted,
    rawPreviewStatus: p.rawPreviewStatus,
    companions: p.companions.map((c) => ({
      name: c.name,
      relativePath: c.relativePath,
      ext: c.ext,
      size: c.size,
      displaySize: c.displaySize,
      kind: c.kind,
    })),
    thumbUrl: p.thumbUrl,
    exif: p.exif,
    timestamp: p.timestamp,
    metrics: p.metrics,
    defects: p.defects,
    qualityScore: p.qualityScore,
    isGroupBest: p.isGroupBest,
    engineDecision: p.engineDecision,
    manualOverride: p.manualOverride,
    clientPicked: p.clientPicked,
    manualFocusPins: p.manualFocusPins,
    triageRejected: p.triageRejected,
    finalStatus: p.finalStatus,
    groupId: p.groupId,
    isSample: p.isSample,
    sampleSceneHint: p.sampleSceneHint,
    sampleFaceHints: p.sampleFaceHints,
  };
}

export function hydratePersistedPhotos(records: PersistedPhotoRecord[]): PhotoItem[] {
  return records.map((r) => {
    const engineDecision = r.engineDecision ?? (r.finalStatus === 'winner' ? 'keep' : 'skip');
    const effective = getEffectiveDecision({ engineDecision, manualOverride: r.manualOverride });
    return {
      ...r,
      qualityScore: r.qualityScore ?? r.metrics?.sharpness ?? 0,
      isGroupBest: Boolean(r.isGroupBest),
      engineDecision,
      companions: r.companions.map((c) => ({ ...c })),
      previewUrl: r.thumbUrl || '',
      finalStatus: effective === 'keep' ? 'winner' : 'loser',
    };
  });
}

export async function saveSessionToDb(params: {
  stage: Stage;
  sourceLabel: string;
  settings: CullSettings;
  targetKeepCount: number;
  photos: PhotoItem[];
  groups: PhotoGroup[];
}): Promise<void> {
  try {
    if (params.photos.length === 0 || params.stage < 2) return;
    const db = await openDb();
    if (!db) return;

    const payload: PersistedSession = {
      id: ACTIVE_SESSION_KEY,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      updatedAt: Date.now(),
      stage: params.stage,
      sourceLabel: params.sourceLabel,
      settings: params.settings,
      targetKeepCount: params.targetKeepCount,
      photos: params.photos.map(serializePhoto),
      groups: params.groups,
    };

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(payload);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  } catch {
    // Gracefully ignore storage quota or private-mode errors
  }
}

export async function loadSessionFromDb(): Promise<PersistedSession | null> {
  try {
    const db = await openDb();
    if (!db) return null;

    const result = await new Promise<PersistedSession | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(ACTIVE_SESSION_KEY);
        req.onsuccess = () => {
          const raw = req.result as PersistedSession | undefined;
          if (!raw || raw.schemaVersion !== CURRENT_SCHEMA_VERSION || !Array.isArray(raw.photos)) {
            resolve(null);
            return;
          }
          resolve({
            ...raw,
            settings: {
              ...DEFAULT_SETTINGS,
              ...raw.settings,
            },
          });
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function clearSessionDb(): Promise<void> {
  try {
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(ACTIVE_SESSION_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  } catch {
    // Ignore errors
  }
}
