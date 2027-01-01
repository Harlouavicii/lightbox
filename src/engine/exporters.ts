import type {
  AnalysisMode,
  ArchiveMode,
  ExportContentMode,
  ExportDirectoryLayout,
  PhotoItem,
} from '../types/lightbox';
import { getEffectiveDecision } from '../types/lightbox';
import { createZipBlob, type ZipFileEntry } from './zipBuilder';
import { getEffectiveSharpness } from './imageAnalyzer';
import {
  formatDateTime,
  formatExifLine,
  getDefectLabel,
  getPhotoFormatBadge,
} from '../utils/formatters';

export interface ExportOptions {
  content: ExportContentMode;
  layout: ExportDirectoryLayout;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  content: 'both',
  layout: 'flat',
};

export interface ExportFileEntry {
  name: string;
  relativePath: string;
  kind: 'jpg' | 'raw' | 'xmp';
  bucket: 'winners' | 'losers';
  subFolder: '' | 'JPG' | 'RAW';
  targetDir: string;
  targetPath: string;
  file?: File;
  handle?: FileSystemFileHandle;
  parentHandle?: FileSystemDirectoryHandle;
}

export interface ExportPlanSummary {
  winnerEntries: ExportFileEntry[];
  loserEntries: ExportFileEntry[];
  allEntries: ExportFileEntry[];
  winnerJpgCount: number;
  winnerRawCount: number;
  winnerXmpCount: number;
  loserJpgCount: number;
  loserRawCount: number;
  loserXmpCount: number;
  winnerFoldersPreview: string;
  loserFoldersPreview: string;
}

function isWinnerPhoto(p: PhotoItem): boolean {
  return getEffectiveDecision(p) === 'keep';
}

function resolvePhotoExportEntries(
  photo: PhotoItem,
  options: ExportOptions
): ExportFileEntry[] {
  const bucket: 'winners' | 'losers' = isWinnerPhoto(photo) ? 'winners' : 'losers';
  const includeJpg = options.content === 'both' || options.content === 'jpg_only';
  const includeRaw = options.content === 'both' || options.content === 'raw_only';
  const byFormat = options.layout === 'by_format';

  const entries: ExportFileEntry[] = [];
  let hasIncludedJpg = false;
  let hasIncludedRaw = false;

  const pushEntry = (
    name: string,
    relativePath: string,
    kind: 'jpg' | 'raw' | 'xmp',
    subFolder: '' | 'JPG' | 'RAW',
    file?: File,
    handle?: FileSystemFileHandle,
    parentHandle?: FileSystemDirectoryHandle
  ) => {
    const targetDir = subFolder ? `${bucket}/${subFolder}` : bucket;
    entries.push({
      name,
      relativePath: relativePath.replace(/\\/g, '/'),
      kind,
      bucket,
      subFolder,
      targetDir,
      targetPath: `${targetDir}/${name}`,
      file,
      handle,
      parentHandle,
    });
  };

  if (photo.isRawOnly) {
    if (includeRaw) {
      hasIncludedRaw = true;
      pushEntry(
        photo.name,
        photo.relativePath,
        'raw',
        byFormat ? 'RAW' : '',
        photo.file,
        photo.handle,
        photo.parentHandle
      );
    }
  } else {
    if (includeJpg) {
      hasIncludedJpg = true;
      pushEntry(
        photo.name,
        photo.relativePath,
        'jpg',
        byFormat ? 'JPG' : '',
        photo.file,
        photo.handle,
        photo.parentHandle
      );
      for (const comp of photo.companions) {
        if (comp.kind === 'hif') {
          pushEntry(
            comp.name,
            comp.relativePath,
            'jpg',
            byFormat ? 'JPG' : '',
            comp.file,
            comp.handle,
            comp.parentHandle
          );
        }
      }
    }
    if (includeRaw) {
      for (const comp of photo.companions) {
        if (comp.kind === 'raw') {
          hasIncludedRaw = true;
          pushEntry(
            comp.name,
            comp.relativePath,
            'raw',
            byFormat ? 'RAW' : '',
            comp.file,
            comp.handle,
            comp.parentHandle
          );
        }
      }
    }
  }

  // Always carry companion .xmp sidecars whenever at least one file from this card is exported
  if (hasIncludedJpg || hasIncludedRaw) {
    const xmpSub: '' | 'JPG' | 'RAW' = byFormat ? (hasIncludedRaw ? 'RAW' : 'JPG') : '';
    for (const comp of photo.companions) {
      if (comp.kind === 'xmp') {
        pushEntry(
          comp.name,
          comp.relativePath,
          'xmp',
          xmpSub,
          comp.file,
          comp.handle,
          comp.parentHandle
        );
      }
    }
  }

  return entries;
}

export function computeExportPlan(
  photos: PhotoItem[],
  options: ExportOptions = DEFAULT_EXPORT_OPTIONS
): ExportPlanSummary {
  const winnerEntries: ExportFileEntry[] = [];
  const loserEntries: ExportFileEntry[] = [];

  for (const p of photos) {
    const entries = resolvePhotoExportEntries(p, options);
    if (isWinnerPhoto(p)) winnerEntries.push(...entries);
    else loserEntries.push(...entries);
  }

  const countKind = (list: ExportFileEntry[], kind: 'jpg' | 'raw' | 'xmp') =>
    list.filter((e) => e.kind === kind).length;

  const winnerJpgCount = countKind(winnerEntries, 'jpg');
  const winnerRawCount = countKind(winnerEntries, 'raw');
  const winnerXmpCount = countKind(winnerEntries, 'xmp');
  const loserJpgCount = countKind(loserEntries, 'jpg');
  const loserRawCount = countKind(loserEntries, 'raw');
  const loserXmpCount = countKind(loserEntries, 'xmp');

  const formatFolders = (bucket: 'winners' | 'losers', jpg: number, raw: number) => {
    if (options.layout === 'flat') return `${bucket}/`;
    const dirs: string[] = [];
    if (jpg > 0 || options.content === 'jpg_only') dirs.push(`${bucket}/JPG/`);
    if (raw > 0 || options.content === 'raw_only') dirs.push(`${bucket}/RAW/`);
    if (dirs.length === 0) dirs.push(`${bucket}/JPG/ & ${bucket}/RAW/`);
    return dirs.join(' & ');
  };

  return {
    winnerEntries,
    loserEntries,
    allEntries: [...winnerEntries, ...loserEntries],
    winnerJpgCount,
    winnerRawCount,
    winnerXmpCount,
    loserJpgCount,
    loserRawCount,
    loserXmpCount,
    winnerFoldersPreview: formatFolders('winners', winnerJpgCount, winnerRawCount),
    loserFoldersPreview: formatFolders('losers', loserJpgCount, loserRawCount),
  };
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function escapePosixSingle(str: string): string {
  return `'${str.replace(/'/g, "'\\''")}'`;
}

function escapeBatchQuoted(str: string): string {
  return str.replace(/%/g, '%%').replace(/"/g, '""');
}

function toWinPath(rel: string): string {
  return rel.replace(/\//g, '\\');
}

function csvCell(val: string | number | undefined): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Option 1: Direct local filesystem archiving using File System Access API.
 * Respects ExportOptions (both / jpg_only / raw_only & flat / by_format).
 */
export async function archiveToLocalDirectory(
  rootHandle: FileSystemDirectoryHandle,
  photos: PhotoItem[],
  archiveMode: ArchiveMode,
  onProgress?: (done: number, total: number, currentFile: string) => void,
  options: ExportOptions = DEFAULT_EXPORT_OPTIONS
): Promise<{ succeeded: number; failed: number; movedCount: number }> {
  const plan = computeExportPlan(photos, options);
  const entries = plan.allEntries;
  const totalOps = entries.length;
  let done = 0;
  let succeeded = 0;
  let failed = 0;
  let movedCount = 0;

  const dirCache = new Map<string, FileSystemDirectoryHandle>();
  const getTargetDirHandle = async (targetDir: string): Promise<FileSystemDirectoryHandle> => {
    const cached = dirCache.get(targetDir);
    if (cached) return cached;
    const parts = targetDir.split('/').filter(Boolean);
    let curr = rootHandle;
    for (const part of parts) {
      curr = await curr.getDirectoryHandle(part, { create: true });
    }
    dirCache.set(targetDir, curr);
    return curr;
  };

  for (const entry of entries) {
    try {
      const targetDirHandle = await getTargetDirHandle(entry.targetDir);
      let fileObj = entry.file;
      if (!fileObj && entry.handle) {
        fileObj = await entry.handle.getFile();
      }
      if (!fileObj) {
        failed++;
      } else {
        const destHandle = await targetDirHandle.getFileHandle(entry.name, { create: true });
        const writable = await destHandle.createWritable();
        await writable.write(fileObj);
        await writable.close();

        if (archiveMode === 'move' && entry.parentHandle) {
          try {
            await entry.parentHandle.removeEntry(entry.name);
            movedCount++;
          } catch {
            // Keep safe copy if deletion is blocked by OS permission
          }
        }
        succeeded++;
      }
    } catch {
      failed++;
    } finally {
      done++;
      onProgress?.(done, totalOps, entry.name);
    }
  }

  return { succeeded, failed, movedCount };
}

/**
 * Option 2: Generate Lightroom / Capture One compatible XMP sidecars ZIP (5-star Green for winners).
 */
export function buildXmpContent(rating: number, label: string, pickFlag: number): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Lightbox">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about=""
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"
      xmlns:lr="http://ns.adobe.com/lightroom/1.0/"
      xmp:Rating="${rating}"
      xmp:Label="${label}">
      <lr:hierarchicalSubject>
        <rdf:Bag>
          <rdf:li>Lightbox|${pickFlag > 0 ? 'Winner' : 'Rejected'}</rdf:li>
        </rdf:Bag>
      </lr:hierarchicalSubject>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
`;
}

export function exportXmpSidecarsZip(photos: PhotoItem[]): number {
  const encoder = new TextEncoder();
  const entries: ZipFileEntry[] = [];
  const usedPaths = new Set<string>();

  for (const photo of photos) {
    const isWinner = isWinnerPhoto(photo);
    const xmpText = buildXmpContent(
      isWinner ? 5 : 1,
      isWinner ? 'Green' : 'Red',
      isWinner ? 1 : -1
    );
    const dir = photo.relativePath.includes('/')
      ? photo.relativePath.slice(0, photo.relativePath.lastIndexOf('/') + 1)
      : '';
    const path = `${dir}${photo.baseName}.xmp`;
    if (usedPaths.has(path)) continue;
    usedPaths.add(path);
    entries.push({
      path,
      data: encoder.encode(xmpText),
    });
  }

  const zipBlob = createZipBlob(entries);
  triggerDownload(zipBlob, `lightbox-xmp-sidecars-${Date.now()}.zip`);
  return entries.length;
}

/**
 * Option 3a: Build macOS / Linux shell archiving script text (also used for live preview).
 */
export function buildMacArchiveScriptText(
  photos: PhotoItem[],
  archiveMode: ArchiveMode,
  options: ExportOptions = DEFAULT_EXPORT_OPTIONS
): string {
  const plan = computeExportPlan(photos, options);
  const cmd = archiveMode === 'move' ? 'mv -n' : 'cp -p';
  const neededDirs = Array.from(new Set(plan.allEntries.map((e) => e.targetDir)));

  const contentDesc =
    options.content === 'both'
      ? 'JPG+RAW 同步归档'
      : options.content === 'jpg_only'
      ? '仅导 JPG'
      : '仅导 RAW';
  const layoutDesc =
    options.layout === 'by_format' ? '按格式分文件夹 (JPG/ & RAW/)' : '同目录混合';

  const lines: string[] = [
    '#!/usr/bin/env bash',
    '# Lightbox · AI本地快速选片 归档脚本 (macOS / Linux)',
    `# 模式: ${archiveMode === 'move' ? '安全移动 (mv -n)' : '无损复制 (cp -p)'} | 内容: ${contentDesc} | 结构: ${layoutDesc}`,
    '# 请将本脚本放置在原始照片根目录下后运行：bash archive_lightbox_mac.sh',
    'set -euo pipefail',
    '',
  ];

  if (neededDirs.length > 0) {
    lines.push(`mkdir -p ${neededDirs.map((d) => escapePosixSingle(d)).join(' ')}`);
    lines.push('');
  }

  const emitBlock = (title: string, list: ExportFileEntry[]) => {
    if (list.length === 0) return;
    lines.push(`# ${title} (${list.length} 个文件)`);
    for (const entry of list) {
      const src = escapePosixSingle(entry.relativePath);
      const dst = escapePosixSingle(entry.targetPath);
      lines.push(`[ -f ${src} ] && ${cmd} ${src} ${dst}`);
    }
    lines.push('');
  };

  emitBlock('精选保留 (winners)', plan.winnerEntries);
  emitBlock('其余跳过/淘汰 (losers)', plan.loserEntries);
  lines.push(
    `echo "Lightbox 归档完成：保留 ${plan.winnerEntries.length} 个文件，跳过 ${plan.loserEntries.length} 个文件。"`
  );

  return lines.join('\n') + '\n';
}

export function downloadMacArchiveScript(
  photos: PhotoItem[],
  archiveMode: ArchiveMode,
  options: ExportOptions = DEFAULT_EXPORT_OPTIONS
): void {
  const text = buildMacArchiveScriptText(photos, archiveMode, options);
  const blob = new Blob([text], { type: 'text/x-shellscript;charset=utf-8' });
  triggerDownload(blob, 'archive_lightbox_mac.sh');
}

/**
 * Option 3b: Build Windows .bat archiving script text (also used for live preview).
 */
export function buildWindowsArchiveScriptText(
  photos: PhotoItem[],
  archiveMode: ArchiveMode,
  options: ExportOptions = DEFAULT_EXPORT_OPTIONS
): string {
  const plan = computeExportPlan(photos, options);
  const isMove = archiveMode === 'move';
  const neededDirs = Array.from(new Set(plan.allEntries.map((e) => e.targetDir)));

  const lines: string[] = [
    '@echo off',
    'chcp 65001 >nul',
    'rem Lightbox · AI本地快速选片 归档脚本 (Windows)',
    'rem 请将本脚本放置在原始照片根目录后双击运行',
    '',
  ];

  for (const dir of neededDirs) {
    const winDir = escapeBatchQuoted(toWinPath(dir));
    lines.push(`if not exist "${winDir}" mkdir "${winDir}"`);
  }
  if (neededDirs.length > 0) lines.push('');

  const emitBlock = (title: string, list: ExportFileEntry[]) => {
    if (list.length === 0) return;
    lines.push(`rem ${title} (${list.length} files)`);
    for (const entry of list) {
      const src = escapeBatchQuoted(toWinPath(entry.relativePath));
      const dst = escapeBatchQuoted(toWinPath(entry.targetPath));
      if (isMove) {
        lines.push(`if exist "${src}" move /Y "${src}" "${dst}" >nul`);
      } else {
        lines.push(`if exist "${src}" copy /Y "${src}" "${dst}" >nul`);
      }
    }
    lines.push('');
  };

  emitBlock('Winners', plan.winnerEntries);
  emitBlock('Losers', plan.loserEntries);
  lines.push(
    `echo Lightbox 归档完成：保留 ${plan.winnerEntries.length} 个文件，跳过 ${plan.loserEntries.length} 个文件。`
  );
  lines.push('pause');

  return lines.join('\r\n') + '\r\n';
}

export function downloadWindowsArchiveScript(
  photos: PhotoItem[],
  archiveMode: ArchiveMode,
  options: ExportOptions = DEFAULT_EXPORT_OPTIONS
): void {
  const text = buildWindowsArchiveScriptText(photos, archiveMode, options);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerDownload(blob, 'archive_lightbox_win.bat');
}

/**
 * Option 3c: Winners filename list (.txt) respecting export content filter.
 */
export function downloadWinnersTxt(
  photos: PhotoItem[],
  options: ExportOptions = DEFAULT_EXPORT_OPTIONS
): void {
  const plan = computeExportPlan(photos, options);
  const lines = plan.winnerEntries.map((e) => e.relativePath);
  const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' });
  triggerDownload(blob, 'lightbox_winners.txt');
}

/**
 * Option 3d: Full detailed CSV report with format badges, RAW companions & target archive path.
 */
export function downloadReportCsv(
  photos: PhotoItem[],
  analysisMode: AnalysisMode,
  options: ExportOptions = DEFAULT_EXPORT_OPTIONS
): void {
  const header = [
    '文件名',
    '相对路径',
    '格式标签',
    '状态',
    '决策来源',
    '客户清单',
    '分组',
    '综合评分',
    '锐度评分',
    '缺陷标记',
    '拍摄时间',
    '相机型号',
    '拍摄参数',
    '关联伴随文件',
    '目标归档路径',
  ];

  const rows = photos.map((p) => {
    const isWinner = isWinnerPhoto(p);
    const status = isWinner ? '保留' : p.defects.length > 0 ? '疑似废片' : '跳过';
    const decisionSource = p.manualOverride ? '手动锁定' : '引擎建议';
    const sharp = getEffectiveSharpness(p.metrics, analysisMode);
    const defects = p.defects.map(getDefectLabel).join(' / ');
    const companions = p.companions.map((c) => c.relativePath).join('; ');
    const badge = getPhotoFormatBadge(p).label;
    const entries = resolvePhotoExportEntries(p, options);
    const targetPaths = entries.map((e) => e.targetPath).join('; ');

    return [
      p.name,
      p.relativePath,
      badge,
      status,
      decisionSource,
      p.clientPicked ? '是' : '否',
      p.groupId ?? '',
      p.qualityScore,
      sharp,
      defects,
      formatDateTime(p.timestamp),
      p.exif.camera ?? '',
      formatExifLine(p),
      companions,
      targetPaths,
    ]
      .map(csvCell)
      .join(',');
  });

  // Add UTF-8 BOM for seamless Excel display in Chinese Windows
  const csvContent = '\uFEFF' + [header.map(csvCell).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, 'lightbox_cull_report.csv');
}

/**
 * Option 4: Download winners package as a single ZIP (respects ExportOptions).
 */
export async function exportWinnersImagesZip(
  photos: PhotoItem[],
  options: ExportOptions = DEFAULT_EXPORT_OPTIONS
): Promise<number> {
  const plan = computeExportPlan(photos, options);
  const zipEntries: ZipFileEntry[] = [];

  for (const entry of plan.winnerEntries) {
    if (!entry.file) continue;
    const buf = await entry.file.arrayBuffer();
    zipEntries.push({
      path: entry.targetPath,
      data: new Uint8Array(buf),
    });
  }

  if (zipEntries.length === 0) return 0;
  const zipBlob = createZipBlob(zipEntries);
  triggerDownload(zipBlob, `lightbox-winners-${Date.now()}.zip`);
  return zipEntries.length;
}

export interface WebShareBatchInfo {
  batchIndex: number;
  totalBatches: number;
  files: File[];
}

/**
 * Splits shareable winner files into mobile-safe batches (default max 10 files per batch)
 * to prevent OS share sheet crashes on iOS / iPadOS / Android.
 */
export function getWebShareWinnerBatches(
  photos: PhotoItem[],
  options: ExportOptions = DEFAULT_EXPORT_OPTIONS,
  batchSize = 10
): WebShareBatchInfo[] {
  const plan = computeExportPlan(photos, options);
  const shareableFiles: File[] = [];

  for (const entry of plan.winnerEntries) {
    if (entry.file) {
      shareableFiles.push(entry.file);
    }
  }

  if (shareableFiles.length === 0) return [];

  const totalBatches = Math.ceil(shareableFiles.length / batchSize);
  const batches: WebShareBatchInfo[] = [];
  for (let i = 0; i < totalBatches; i++) {
    batches.push({
      batchIndex: i,
      totalBatches,
      files: shareableFiles.slice(i * batchSize, (i + 1) * batchSize),
    });
  }
  return batches;
}

/**
 * Option 5 (Mobile/Tablet Primary): Share a batch of winner files to system Photos / AirDrop / Files
 * using Web Share API Level 2 (navigator.share({ files })).
 */
export async function shareWinnersBatchViaWebShare(
  batch: WebShareBatchInfo
): Promise<{ status: 'shared' | 'cancelled' | 'unsupported' | 'error'; message?: string }> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return {
      status: 'unsupported',
      message: '当前浏览器不支持系统文件分享（Web Share API），请改用下方「打包下载精选文件 (ZIP)」。',
    };
  }

  if (batch.files.length === 0) {
    return { status: 'error', message: '当前批次没有可分享的原始照片文件。' };
  }

  try {
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: batch.files })) {
      return {
        status: 'unsupported',
        message: '当前系统分享面板暂不支持此批文件格式（如大体积 RAW），建议切换「仅导 JPG」或使用 ZIP 下载。',
      };
    }

    await navigator.share({
      title: `Lightbox 精选照片 (${batch.batchIndex + 1}/${batch.totalBatches})`,
      files: batch.files,
    });
    return { status: 'shared' };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    return {
      status: 'error',
      message: '调用系统分享面板失败，请尝试切换「仅导 JPG」或使用下方 ZIP 打包下载。',
    };
  }
}

