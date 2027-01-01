import type { CompanionFile, DefectType, PhotoItem } from '../types/lightbox';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getDisplaySize(item: { size: number; displaySize?: number }): number {
  return item.displaySize && item.displaySize > 0 ? item.displaySize : item.size;
}

export function formatTimeShort(ts: number): string {
  if (!ts) return '--:--:--';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatDateTime(ts: number): string {
  if (!ts) return '--';
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day} ${formatTimeShort(ts)}`;
}

export function formatExifLine(photo: PhotoItem): string {
  const parts: string[] = [];
  if (photo.exif.focalLength) parts.push(photo.exif.focalLength);
  if (photo.exif.aperture) parts.push(photo.exif.aperture);
  if (photo.exif.shutter) parts.push(photo.exif.shutter);
  if (photo.exif.iso) parts.push(`ISO ${photo.exif.iso}`);
  return parts.join(' · ') || '无 EXIF 拍摄参数';
}

export function getRawCompanion(photo: PhotoItem): CompanionFile | undefined {
  return photo.companions.find((c) => c.kind === 'raw');
}

export function hasRawCompanion(photo: PhotoItem): boolean {
  return Boolean(getRawCompanion(photo));
}

export function getPhotoFormatCategory(
  photo: PhotoItem
): 'bundled' | 'jpg_only' | 'raw_only' {
  if (photo.isRawOnly) return 'raw_only';
  if (hasRawCompanion(photo)) return 'bundled';
  return 'jpg_only';
}

export function getPhotoFormatBadge(photo: PhotoItem): {
  label: string;
  sizeLabel?: string;
  category: 'bundled' | 'jpg_only' | 'raw_only';
} {
  if (photo.isRawOnly) {
    return {
      label: `纯 RAW · ${photo.ext.toUpperCase()}`,
      sizeLabel: formatBytes(getDisplaySize(photo)),
      category: 'raw_only',
    };
  }
  const rawComp = getRawCompanion(photo);
  if (rawComp) {
    return {
      label: `RAW+JPG · ${rawComp.ext.toUpperCase()}`,
      sizeLabel: formatBytes(getDisplaySize(rawComp)),
      category: 'bundled',
    };
  }
  return {
    label: '纯 JPG',
    sizeLabel: formatBytes(getDisplaySize(photo)),
    category: 'jpg_only',
  };
}

export function getDefectLabel(defect: DefectType): string {
  switch (defect) {
    case 'blur':
      return '模糊虚焦';
    case 'overexposed':
      return '严重过曝';
    case 'underexposed':
      return '严重欠曝';
  }
}

export function getExposureStatusText(photo: PhotoItem): {
  label: string;
  tone: 'normal' | 'warn';
} {
  if (!photo.metrics) return { label: '未检测', tone: 'normal' };
  if (photo.defects.includes('overexposed')) return { label: '高光溢出', tone: 'warn' };
  if (photo.defects.includes('underexposed')) return { label: '暗部死黑', tone: 'warn' };
  if (photo.metrics.highlightClip > 0.14) return { label: '偏亮', tone: 'normal' };
  if (photo.metrics.shadowClip > 0.18) return { label: '偏暗', tone: 'normal' };
  return { label: '曝光均衡', tone: 'normal' };
}
