import { useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Cpu,
  FolderOpen,
  HardDrive,
  History,
  Images,
  Layers,
  Monitor,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  CullSettings,
  PersistedSession,
  PhotoItem,
  ScanStats,
} from '../types/lightbox';
import {
  candidatesFromDataTransfer,
  candidatesFromFileList,
  pickLocalDirectorySafe,
  type RawFileCandidate,
} from '../engine/fileImport';
import { formatDateTime } from '../utils/formatters';
import type { PlatformInfo } from '../utils/platformUtils';

interface Stage1ImportProps {
  platform: PlatformInfo;
  settings: CullSettings;
  onChangeSettings: (next: CullSettings) => void;
  savedSession: PersistedSession | null;
  onRestoreSession: () => void;
  onClearSavedSession: () => void;
  onImportCandidates: (params: {
    candidates: RawFileCandidate[];
    sourceLabel: string;
    dirHandle?: FileSystemDirectoryHandle;
  }) => void;
  onStartSampleGallery: () => void;
  generatingSample: boolean;
  isScanning: boolean;
  scanStats: ScanStats;
  photosById: Record<string, PhotoItem>;
  onCancelScan: () => void;
}

export function Stage1Import({
  platform,
  settings,
  onChangeSettings,
  savedSession,
  onRestoreSession,
  onClearSavedSession,
  onImportCandidates,
  onStartSampleGallery,
  generatingSample,
  isScanning,
  scanStats,
  photosById,
  onCancelScan,
}: Stage1ImportProps) {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const albumInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyFolder, setBusyFolder] = useState(false);

  // Mobile / Tablet dual-card import mode (iOS, iPadOS, Android, or narrow phone viewport < 768px)
  const useMobileImportCards =
    platform.os === 'ios' ||
    platform.os === 'ipados' ||
    platform.os === 'android' ||
    platform.isPhoneViewport;

  const handlePickFolder = async () => {
    setNotice(null);
    setBusyFolder(true);
    try {
      const res = await pickLocalDirectorySafe();
      if (res.cancelled) return;

      if (res.fallbackRequired) {
        setNotice(res.fallbackReason ?? '已自动切换为标准文件夹导入模式。');
        folderInputRef.current?.click();
        return;
      }

      if (res.candidates.length === 0) {
        setNotice('所选文件夹中未找到可识别的照片文件（支持 JPG/HEIC/PNG/WEBP/AVIF 及 RAW 配对）。');
        return;
      }

      onImportCandidates({
        candidates: res.candidates,
        sourceLabel: res.directoryName || '本地照片目录',
        dirHandle: res.directoryHandle,
      });
    } finally {
      setBusyFolder(false);
    }
  };

  const handleFolderInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const candidates = candidatesFromFileList(files);
    const firstWithRel = files[0] as File & { webkitRelativePath?: string };
    const topFolder = firstWithRel.webkitRelativePath?.split('/')[0] || '本地照片目录';
    e.target.value = '';
    onImportCandidates({
      candidates,
      sourceLabel: topFolder,
    });
  };

  const handleAlbumInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const candidates = candidatesFromFileList(files);
    e.target.value = '';
    if (candidates.length === 0) {
      setNotice('未检测到可识别的照片，请在系统相册中选择图片后重试。');
      return;
    }
    onImportCandidates({
      candidates,
      sourceLabel: `相册选片 (${candidates.length} 张)`,
    });
  };

  const handleFilesInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const candidates = candidatesFromFileList(files);
    e.target.value = '';
    if (candidates.length === 0) {
      setNotice('未检测到有效照片或 RAW 文件，请确认所选文件格式。');
      return;
    }
    onImportCandidates({
      candidates,
      sourceLabel: useMobileImportCards
        ? `文件 / 读卡器 (${candidates.length} 项)`
        : `已选 ${files.length} 个本地文件`,
    });
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    setNotice(null);
    const candidates = await candidatesFromDataTransfer(e.dataTransfer);
    if (candidates.length === 0) {
      setNotice('未检测到有效照片文件，请拖入包含图片或 RAW 的文件夹。');
      return;
    }
    onImportCandidates({
      candidates,
      sourceLabel: `拖拽导入 (${candidates.length} 项)`,
    });
  };

  const scanPercent =
    scanStats.total > 0
      ? Math.min(100, Math.round((scanStats.processed / scanStats.total) * 100))
      : 0;

  const DeviceIcon =
    platform.formFactor === 'phone'
      ? Smartphone
      : platform.formFactor === 'tablet'
      ? Tablet
      : Monitor;

  // Inline / In-place Async Scanning View (auto-advances directly to Stage 2 upon completion)
  if (isScanning) {
    return (
      <main className="mx-auto flex w-full max-w-[960px] flex-1 flex-col justify-center px-3.5 py-8 sm:px-6 sm:py-12">
        <div className="rounded-xl border border-[#26262b] bg-[#141417] p-5 sm:p-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-lg sm:text-xl font-semibold text-[#f4f4f5]">
                本地图像扫描与画质评分中
              </h1>
              <p className="mt-1 text-xs text-[#a1a1aa]">
                {platform.isMobileMemoryConstrained
                  ? `移动端防爆内存护盾已启用（并发 ${platform.scanConcurrency} · ${platform.thumbMaxEdge}px 轻量缩略图 · 扫完即释放全尺寸内存）`
                  : settings.analysisMode === 'enhanced'
                  ? '精细本地模式：EXIF 解析 · 中心加权拉普拉斯锐度 · 曝光溢出检测 · dHash + RGB 指纹 · 自动聚类推荐'
                  : '极速本地模式：EXIF 解析 · 拉普拉斯锐度 · 曝光检测 · 64-bit dHash 指纹 · 完成后直达复核选片台'}
              </p>
            </div>
            <button
              type="button"
              onClick={onCancelScan}
              className="self-start rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3.5 py-2 text-xs font-medium text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32] sm:self-auto whitespace-nowrap"
            >
              中止并返回
            </button>
          </div>

          {/* Progress Bar */}
          <div className="mt-6 sm:mt-7">
            <div className="flex items-baseline justify-between gap-4">
              <span className="tabular-mono text-xs text-[#d4d4d8] truncate">
                正在分析：{scanStats.currentFile || '准备中...'}
              </span>
              <span className="tabular-mono text-lg font-semibold text-[#f59e0b] shrink-0">
                {scanPercent}%
              </span>
            </div>

            <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#222228]">
              <div
                className="h-full rounded-full bg-[#f59e0b] transition-all duration-150"
                style={{ width: `${scanPercent}%` }}
              />
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#a1a1aa] tabular-mono">
              <span>速率：{scanStats.speedPerSec.toFixed(1)} 张/秒</span>
              <span>
                预计剩余：{scanStats.etaSec > 0 ? `${scanStats.etaSec.toFixed(1)}s` : '即将进入复核台'}
              </span>
            </div>
          </div>

          {/* 3 Counters */}
          <div className="mt-6 grid grid-cols-3 gap-2.5 sm:mt-7 sm:gap-3">
            <div className="rounded-lg border border-[#26262b] bg-[#0f0f12] p-3 sm:p-4">
              <div className="flex items-center justify-between text-[11px] sm:text-xs text-[#a1a1aa]">
                <span>已扫描</span>
                <Cpu className="h-3.5 w-3.5 text-[#71717a]" />
              </div>
              <div className="mt-1.5 sm:mt-2 tabular-mono text-lg sm:text-2xl font-semibold text-[#f4f4f5]">
                {scanStats.processed}
                <span className="text-xs sm:text-sm font-normal text-[#71717a]">
                  /{scanStats.total}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-[#26262b] bg-[#0f0f12] p-3 sm:p-4">
              <div className="flex items-center justify-between text-[11px] sm:text-xs text-[#a1a1aa]">
                <span>疑似废片</span>
                <ShieldAlert className="h-3.5 w-3.5 text-[#f43f5e]" />
              </div>
              <div className="mt-1.5 sm:mt-2 tabular-mono text-lg sm:text-2xl font-semibold text-[#f43f5e]">
                {scanStats.defectsFound}
              </div>
            </div>

            <div className="rounded-lg border border-[#26262b] bg-[#0f0f12] p-3 sm:p-4">
              <div className="flex items-center justify-between text-[11px] sm:text-xs text-[#a1a1aa]">
                <span>RAW 配对</span>
                <Layers className="h-3.5 w-3.5 text-[#f59e0b]" />
              </div>
              <div className="mt-1.5 sm:mt-2 tabular-mono text-lg sm:text-2xl font-semibold text-[#f59e0b]">
                {scanStats.rawPairedCount}
              </div>
            </div>
          </div>

          {/* Recent thumbnails */}
          {scanStats.recentThumbIds.length > 0 && (
            <div className="mt-6 border-t border-[#26262b] pt-4">
              <div className="mb-2.5 text-xs text-[#71717a]">最近完成分析的底片</div>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                {scanStats.recentThumbIds.map((id) => {
                  const p = photosById[id];
                  if (!p) return null;
                  const src = p.thumbUrl || p.previewUrl;
                  const isDefect = p.defects.length > 0;
                  return (
                    <div
                      key={id}
                      className={`relative aspect-[3/2] overflow-hidden rounded-md border bg-[#0b0b0d] ${
                        isDefect ? 'border-[#f43f5e]/70' : 'border-[#26262b]'
                      }`}
                    >
                      {src && (
                        <img
                          src={src}
                          alt={p.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      )}
                      {p.metrics && (
                        <span className="tabular-mono absolute right-1 bottom-1 rounded bg-black/75 px-1 py-0.5 text-[10px] text-[#e4e4e7]">
                          {p.metrics.sharpness}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1200px] px-3.5 py-6 sm:px-6 sm:py-10 safe-pb">
      {/* Hidden File Inputs — STRICT SEPARATION so iOS Safari opens native Photo Library cleanly */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={handleFolderInputChange}
      />
      {/* Pure image/* ONLY for iOS/iPadOS/Android native Photo Library multi-selection */}
      <input
        ref={albumInputRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={handleAlbumInputChange}
      />
      {/* Dedicated Files App / USB-C Card Reader / Desktop multi-file input with RAW & XMP */}
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept="image/*,.arw,.cr2,.cr3,.nef,.raf,.dng,.orf,.rw2,.pef,.srw,.3fr,.xmp,.heic,.heif,.hif"
        className="hidden"
        onChange={handleFilesInputChange}
      />

      {/* Hero header, device badge & privacy badge */}
      <div className="mb-6 sm:mb-8 flex flex-col gap-3.5 border-b border-[#26262b] pb-5 sm:pb-7 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[#f4f4f5] sm:text-3xl">
              Lightbox · AI本地快速选片
            </h1>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#3f3f46] bg-[#1a1a20] px-2.5 py-1 text-[11px] font-medium text-[#e4e4e7] whitespace-nowrap">
              <DeviceIcon className="h-3.5 w-3.5 text-[#f59e0b] shrink-0" />
              <span>{platform.badgeLabel}</span>
            </span>
          </div>
          <p className="mt-2 max-w-2xl text-xs sm:text-sm leading-relaxed text-[#a1a1aa]">
            导入即自动聚类推荐，直达单页复核选片台；支持 JPG+RAW 同名极速捆绑与纯前端按需 RAW 解码、合焦峰值 / 斑马纹 / 直方图、离线人脸焦点特写、多图同步对比与五端专属导出。
          </p>
        </div>

        <div className="inline-flex items-center gap-2 rounded-lg border border-[#10b981]/30 bg-[#10b981]/10 px-3 py-2 text-[11px] sm:text-xs font-medium text-[#6ee7b7] shrink-0 self-start lg:self-auto">
          <ShieldCheck className="h-4 w-4 text-[#10b981] shrink-0" />
          <span>100% 浏览器本地处理 · 照片永不上传云端</span>
        </div>
      </div>

      {/* IndexedDB Session Recovery Banner */}
      {savedSession && (
        <div className="mb-5 sm:mb-6 flex flex-col gap-3 rounded-xl border border-[#f59e0b]/30 bg-[#141417] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <History className="mt-0.5 h-4 w-4 text-[#f59e0b] shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-medium text-[#f4f4f5]">
                检测到上次未完成的选片进度
              </div>
              <div className="mt-0.5 text-xs text-[#a1a1aa] break-words">
                来源：{savedSession.sourceLabel}
                <span className="mx-1.5 text-[#3f3f46]">·</span>
                <span className="tabular-mono">{savedSession.photos.length}</span> 张照片
                <span className="mx-1.5 text-[#3f3f46]">·</span>
                停留在「{savedSession.stage === 3 ? '精选导出' : '复核选片台'}」
                <span className="mx-1.5 text-[#3f3f46]">·</span>
                <span className="tabular-mono">{formatDateTime(savedSession.updatedAt)}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRestoreSession}
              className="flex-1 sm:flex-none rounded-lg bg-[#f59e0b] px-3.5 py-2 text-xs font-semibold text-[#0b0b0d] transition-colors hover:bg-[#fbbf24] whitespace-nowrap"
            >
              恢复上次选片
            </button>
            <button
              type="button"
              onClick={onClearSavedSession}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3 py-2 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#f43f5e]/60 hover:text-[#fda4af] whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>清空记录</span>
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="mb-5 sm:mb-6 flex items-start gap-2.5 rounded-lg border border-[#f59e0b]/35 bg-[#1a1712] px-4 py-3 text-xs leading-relaxed text-[#fcd34d]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#f59e0b]" />
          <span>{notice}</span>
        </div>
      )}

      {/* Platform-Customized Import Entry Cards */}
      {useMobileImportCards ? (
        <section
          aria-label="移动端与平板导入照片入口"
          className="grid grid-cols-1 gap-3.5 md:grid-cols-3"
        >
          {/* Mobile Primary Card A: Native Photo Library (STRICT accept="image/*") */}
          <div className="flex flex-col justify-between rounded-xl border border-[#10b981]/40 bg-[#141417] p-4 sm:p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#10b981]/35 bg-[#10b981]/15 text-[#10b981]">
                  <Images className="h-5 w-5" />
                </div>
                <span className="rounded border border-[#10b981]/35 bg-[#10b981]/10 px-2 py-0.5 text-[10px] font-medium text-[#6ee7b7]">
                  相册直选推荐
                </span>
              </div>
              <h2 className="mt-3.5 text-base font-semibold text-[#f4f4f5]">
                从手机 / 平板相册选片
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#a1a1aa]">
                直接唤起 {platform.os === 'android' ? 'Android 系统相册' : 'iOS / iPadOS 原生照片库'} 多选连拍图（支持 JPG / HEIC / Live 静帧），自动启用移动端防爆内存护盾。
              </p>
            </div>

            <button
              type="button"
              disabled={generatingSample}
              onClick={() => albumInputRef.current?.click()}
              className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] px-4 py-2.5 text-xs font-semibold text-[#0b0b0d] transition-colors hover:bg-[#34d399] disabled:opacity-55 whitespace-nowrap"
            >
              <Images className="h-4 w-4" />
              <span>打开系统相册多选照片</span>
            </button>
          </div>

          {/* Mobile Primary Card B: Files App / USB-C Card Reader / OTG RAW+JPG+XMP */}
          <div className="flex flex-col justify-between rounded-xl border border-[#26262b] bg-[#141417] p-4 sm:p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#26262b] bg-[#1b1b20] text-[#f59e0b]">
                  <HardDrive className="h-5 w-5" />
                </div>
                <span className="tabular-mono text-[10px] text-[#a1a1aa]">
                  USB-C / OTG / iCloud
                </span>
              </div>
              <h2 className="mt-3.5 text-base font-semibold text-[#f4f4f5]">
                从「文件」App / 读卡器导入 RAW 与原片
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#a1a1aa]">
                专为 iPadOS USB-C 读卡器、iOS「文件」/ iCloud 云盘与 Android OTG 文件管理器设计，支持{' '}
                <span className="tabular-mono text-[#d4d4d8]">
                  JPG + ARW / CR3 / NEF / RAF / ProRAW DNG + .XMP
                </span>{' '}
                同名捆绑与按需预览。
              </p>
            </div>

            <div className="mt-5 flex items-center gap-2">
              <button
                type="button"
                disabled={generatingSample}
                onClick={() => filesInputRef.current?.click()}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3.5 py-2.5 text-xs font-semibold text-[#f4f4f5] transition-colors hover:border-[#f59e0b]/60 hover:bg-[#2a2a32] whitespace-nowrap"
              >
                <FolderOpen className="h-4 w-4 text-[#f59e0b]" />
                <span>选择文件 / 读卡器照片</span>
              </button>
              {platform.canPickDirectory && (
                <button
                  type="button"
                  disabled={busyFolder || generatingSample}
                  onClick={handlePickFolder}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3 py-2.5 text-xs font-medium text-[#f4f4f5] hover:bg-[#2a2a32] whitespace-nowrap"
                >
                  选目录
                </button>
              )}
            </div>
          </div>

          {/* Mobile Card C: Instant 24-Photo Mixed Sample Gallery */}
          <div className="flex flex-col justify-between rounded-xl border border-[#f59e0b]/35 bg-[#141417] p-4 sm:p-5">
            <div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#f59e0b]/30 bg-[#f59e0b]/10 text-[#f59e0b]">
                <Sparkles className="h-5 w-5" />
              </div>
              <h2 className="mt-3.5 text-base font-semibold text-[#f4f4f5]">
                体验 24 张混合素材示例图库
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#a1a1aa]">
                零外部依赖本地生成 17 组 <span className="tabular-mono text-[#fcd34d]">JPG+RAW</span>、4 张纯 JPG、3 张纯 RAW（CR3 / RAF / NEF），立即体验触控选片与双指缩放。
              </p>
            </div>

            <button
              type="button"
              disabled={generatingSample}
              onClick={onStartSampleGallery}
              className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#f59e0b] px-4 py-2.5 text-xs font-semibold text-[#0b0b0d] transition-colors hover:bg-[#fbbf24] disabled:opacity-60 whitespace-nowrap"
            >
              <Sparkles className="h-4 w-4" />
              <span>{generatingSample ? '正在生成示例图库...' : '生成示例图库并进入复核台'}</span>
            </button>
          </div>
        </section>
      ) : (
        /* Desktop Import Cards (macOS / Windows >= 768px) */
        <section aria-label="导入照片入口" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Entry 1: Local Directory */}
          <div className="flex flex-col justify-between rounded-xl border border-[#26262b] bg-[#141417] p-5 transition-colors hover:border-[#3f3f46]">
            <div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#26262b] bg-[#1b1b20] text-[#f59e0b]">
                <FolderOpen className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-[#f4f4f5]">
                选择本地照片文件夹
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#a1a1aa]">
                {platform.canPickDirectory ? (
                  <>
                    优先调用 File System Access API，授权后可直接在第 3 步按需归档到{' '}
                    <span className="tabular-mono text-[#d4d4d8]">winners/</span>（支持按{' '}
                    <span className="tabular-mono text-[#d4d4d8]">JPG/</span> &amp;{' '}
                    <span className="tabular-mono text-[#d4d4d8]">RAW/</span> 分目录）；受限环境自动降级。
                  </>
                ) : (
                  <>
                    选择本地照片目录递归导入所有 JPG、HEIC 与 RAW 伴随文件，并在第 3 步生成一键归档脚本或 XMP 星标包。
                  </>
                )}
              </p>
            </div>

            <button
              type="button"
              disabled={busyFolder || generatingSample}
              onClick={handlePickFolder}
              className="mt-6 w-full rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-4 py-2.5 text-xs font-semibold text-[#f4f4f5] transition-colors hover:border-[#52525b] hover:bg-[#2a2a32] disabled:opacity-50 whitespace-nowrap"
            >
              {busyFolder ? '正在打开目录选择器...' : '选择照片文件夹'}
            </button>
          </div>

          {/* Entry 2: Drag & Drop / Multi-file */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`flex flex-col justify-between rounded-xl border p-5 transition-colors ${
              dragging
                ? 'border-[#f59e0b] bg-[#1c1a14]'
                : 'border-dashed border-[#34343c] bg-[#141417] hover:border-[#52525b]'
            }`}
          >
            <div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#26262b] bg-[#1b1b20] text-[#d4d4d8]">
                <Upload className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-[#f4f4f5]">
                拖拽文件夹 / 选择多张照片
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#a1a1aa]">
                支持{' '}
                <span className="tabular-mono text-[#d4d4d8]">
                  JPG · PNG · WEBP · AVIF · HIF · HEIC
                </span>{' '}
                与{' '}
                <span className="tabular-mono text-[#d4d4d8]">
                  ARW / CR2 / CR3 / NEF / RAF / DNG / ORF / RW2 / PEF / SRW / 3FR
                </span>{' '}
                + <span className="tabular-mono text-[#d4d4d8]">.XMP</span>。扫描期零读取配对 RAW，纯 RAW 与 Apple ProRAW DNG 支持按需提取内嵌预览。
              </p>
            </div>

            <div className="mt-6 flex items-center gap-2">
              <button
                type="button"
                disabled={generatingSample}
                onClick={() => filesInputRef.current?.click()}
                className="flex-1 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3 py-2.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#52525b] hover:bg-[#2a2a32] whitespace-nowrap"
              >
                选择多张照片
              </button>
              <button
                type="button"
                disabled={generatingSample}
                onClick={() => folderInputRef.current?.click()}
                className="rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3 py-2.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#52525b] hover:bg-[#2a2a32] whitespace-nowrap"
              >
                兼容选目录
              </button>
            </div>
          </div>

          {/* Entry 3: Instant 24-Photo Canvas Sample Gallery */}
          <div className="flex flex-col justify-between rounded-xl border border-[#f59e0b]/35 bg-[#141417] p-5 transition-colors hover:border-[#f59e0b]/60">
            <div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#f59e0b]/30 bg-[#f59e0b]/10 text-[#f59e0b]">
                <Sparkles className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-[#f4f4f5]">
                体验 24 张混合素材示例图库
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#a1a1aa]">
                本地 Canvas 生成完整混合素材池：17 组{' '}
                <span className="tabular-mono text-[#fcd34d]">JPG+RAW</span>（RAF / ARW / NEF / DNG + XMP）、4 张{' '}
                <span className="tabular-mono text-[#f4f4f5]">纯 JPG</span>、3 张含真实内嵌预览的{' '}
                <span className="tabular-mono text-[#67e8f9]">纯 RAW</span>（CR3 / RAF / NEF），支持复核台即时热切换 4 种格式模式。
              </p>
            </div>

            <button
              type="button"
              disabled={generatingSample}
              onClick={onStartSampleGallery}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#f59e0b] px-4 py-2.5 text-xs font-semibold text-[#0b0b0d] transition-colors hover:bg-[#fbbf24] disabled:opacity-60 whitespace-nowrap"
            >
              <Images className="h-4 w-4" />
              <span>
                {generatingSample ? '正在本地生成混合示例图库...' : '生成示例图库并自动进入复核台'}
              </span>
            </button>
          </div>
        </section>
      )}

      {/* Configuration Panel */}
      <section
        aria-label="扫描与归档配置"
        className="mt-5 sm:mt-6 rounded-xl border border-[#26262b] bg-[#141417] p-4 sm:p-6 space-y-5 sm:space-y-6"
      >
        {/* Format Mode 4-way Selector + Cross-Subdir Pairing Switch */}
        <div className="border-b border-[#26262b] pb-5 sm:pb-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[#f4f4f5]">
                  格式模式（JPG + RAW 处理策略）
                </span>
                <span className="rounded border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#fcd34d]">
                  复核台支持随时热切换
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-1.5 rounded-lg border border-[#26262b] bg-[#0b0b0d] p-1 sm:grid-cols-4">
                {(
                  [
                    { id: 'bundle', label: 'JPG+RAW 捆绑', fullLabel: 'JPG+RAW 同名捆绑', badge: '默认' },
                    { id: 'separate', label: '拆开独立选', fullLabel: '全部拆开独立选' },
                    { id: 'jpg_only', label: '仅选 JPG', fullLabel: '仅选 JPG' },
                    { id: 'raw_only', label: '仅选 RAW', fullLabel: '仅选 RAW' },
                  ] as const
                ).map((opt) => {
                  const active = settings.formatMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeSettings({ ...settings, formatMode: opt.id })}
                      className={`inline-flex min-h-[38px] items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'border border-[#f59e0b]/60 bg-[#1f1f24] text-[#fcd34d]'
                          : 'border border-transparent text-[#a1a1aa] hover:bg-[#16161b] hover:text-[#f4f4f5]'
                      }`}
                    >
                      <span className="sm:hidden">{opt.label}</span>
                      <span className="hidden sm:inline">{opt.fullLabel}</span>
                      {'badge' in opt && opt.badge && (
                        <span className="hidden sm:inline rounded bg-[#f59e0b]/20 px-1 text-[9px] text-[#fcd34d]">
                          {opt.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <p className="mt-2 text-xs leading-relaxed text-[#71717a]">
                {settings.formatMode === 'bundle'
                  ? '同名普通图与 RAW / .XMP 合并为 1 张原子卡片，保留/跳过/AI 评片/客户匹配同步归类；扫描阶段只读 JPG 零读取 RAW，速度极快。'
                  : settings.formatMode === 'separate'
                  ? '将 JPG 与 RAW 拆为独立卡片分开选片与归档；纯 RAW 卡片扫描期不阻塞，可在复核台按需解析内嵌预览。'
                  : settings.formatMode === 'jpg_only'
                  ? '仅载入 JPG / PNG / WEBP / AVIF / HIF / HEIC 等可见图格式，隐藏所有 RAW 文件。'
                  : '仅载入 ARW / CR2 / CR3 / NEF / RAF / DNG 等 RAW 格式，快速建卡并支持纯前端按需提取内嵌预览。'}
              </p>
            </div>

            {/* Cross-Subdirectory Dual-Card Pairing Toggle */}
            <div className="rounded-lg border border-[#26262b] bg-[#0f0f12] p-3.5 lg:w-80 shrink-0">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-[#f4f4f5]">
                  允许跨子目录配对
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.crossSubdirPairing}
                  onClick={() =>
                    onChangeSettings({
                      ...settings,
                      crossSubdirPairing: !settings.crossSubdirPairing,
                    })
                  }
                  className={`relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                    settings.crossSubdirPairing
                      ? 'border-[#10b981] bg-[#10b981]/30'
                      : 'border-[#3f3f46] bg-[#1f1f24]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                      settings.crossSubdirPairing
                        ? 'translate-x-5 bg-[#10b981]'
                        : 'translate-x-0.5 bg-[#a1a1aa]'
                    }`}
                  />
                </button>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#71717a]">
                {settings.crossSubdirPairing
                  ? '已开启：自动递归扫描子目录，将如 JPG/ 与 RAW/ 下同名文件按最接近拍摄时间戳智能配对（防双机重名串配）。'
                  : '默认关闭：严格仅在同目录内按同名配对；若相机双卡分目录存放（如 JPG/ + RAW/）请开启此项。'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-6">
          <div>
            <div className="text-xs font-medium text-[#a1a1aa]">本地分析引擎模式</div>
            <div className="mt-2.5 grid grid-cols-2 gap-1.5 rounded-lg bg-[#0b0b0d] p-1 border border-[#26262b]">
              <button
                type="button"
                onClick={() => onChangeSettings({ ...settings, analysisMode: 'fast' })}
                className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  settings.analysisMode === 'fast'
                    ? 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]'
                    : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                }`}
              >
                极速本地 (Fast)
              </button>
              <button
                type="button"
                onClick={() => onChangeSettings({ ...settings, analysisMode: 'enhanced' })}
                className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  settings.analysisMode === 'enhanced'
                    ? 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]'
                    : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                }`}
              >
                精细本地 (Enhanced)
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#71717a]">
              {settings.analysisMode === 'fast'
                ? 'EXIF 时间戳 + 64-bit dHash 感知哈希 + 全局拉普拉斯清晰度 + 亮度溢出检测。'
                : '追加画面中心 50% 区域加权对焦锐度，并融合 16-bin RGB 颜色直方图提升连拍聚类准确度。'}
            </p>
          </div>

          <div>
            <div className="text-xs font-medium text-[#a1a1aa]">导出归档方式</div>
            <div className="mt-2.5 grid grid-cols-2 gap-1.5 rounded-lg bg-[#0b0b0d] p-1 border border-[#26262b]">
              <button
                type="button"
                onClick={() => onChangeSettings({ ...settings, archiveMode: 'copy' })}
                className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  settings.archiveMode === 'copy'
                    ? 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]'
                    : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                }`}
              >
                复制（安全默认）
              </button>
              <button
                type="button"
                onClick={() => onChangeSettings({ ...settings, archiveMode: 'move' })}
                className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  settings.archiveMode === 'move'
                    ? 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5]'
                    : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                }`}
              >
                移动原文件
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#71717a]">
              {settings.archiveMode === 'copy'
                ? '保留原目录文件完整不动，将精选与淘汰复制到对应目录（亦适用于生成的 .sh / .bat 脚本）。'
                : '直接移动原图及伴随 RAW/XMP 文件。仅在获得浏览器目录写权限或运行本地归档脚本时生效。'}
            </p>
          </div>
        </div>

        {/* Collapsible Threshold Sliders */}
        <div className="mt-4 border-t border-[#26262b] pt-4">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full flex-wrap items-center justify-between gap-2 text-left text-xs font-medium text-[#d4d4d8] hover:text-[#f4f4f5]"
          >
            <span>可调废片检测与连拍阈值</span>
            <span className="inline-flex items-center gap-1.5 text-[#a1a1aa]">
              <span className="tabular-mono text-[11px]">
                锐度 &lt;{settings.blurThreshold} · 溢出 &gt;{Math.round(settings.exposureTolerance * 100)}% · 连拍 {settings.burstWindowSec}s
              </span>
              {showAdvanced ? (
                <ChevronUp className="h-4 w-4 shrink-0" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0" />
              )}
            </span>
          </button>

          {showAdvanced && (
            <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-3">
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#a1a1aa]">模糊虚焦敏感度</span>
                  <span className="tabular-mono text-[#f4f4f5]">{settings.blurThreshold} / 100</span>
                </div>
                <input
                  type="range"
                  min={12}
                  max={55}
                  step={1}
                  value={settings.blurThreshold}
                  onPointerUp={(e) => e.currentTarget.blur()}
                  onChange={(e) =>
                    onChangeSettings({ ...settings, blurThreshold: Number(e.target.value) })
                  }
                  className="mt-2 w-full accent-[#f59e0b]"
                />
                <div className="mt-1 flex justify-between text-[11px] text-[#71717a]">
                  <span>宽松 (12)</span>
                  <span>严格 (55)</span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#a1a1aa]">曝光溢出容忍度</span>
                  <span className="tabular-mono text-[#f4f4f5]">
                    {Math.round(settings.exposureTolerance * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={60}
                  step={1}
                  value={Math.round(settings.exposureTolerance * 100)}
                  onPointerUp={(e) => e.currentTarget.blur()}
                  onChange={(e) =>
                    onChangeSettings({
                      ...settings,
                      exposureTolerance: Number(e.target.value) / 100,
                    })
                  }
                  className="mt-2 w-full accent-[#f59e0b]"
                />
                <div className="mt-1 flex justify-between text-[11px] text-[#71717a]">
                  <span>敏感 (15%)</span>
                  <span>宽松 (60%)</span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#a1a1aa]">连拍时间窗口</span>
                  <span className="tabular-mono text-[#f4f4f5]">{settings.burstWindowSec} 秒</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={120}
                  step={1}
                  value={settings.burstWindowSec}
                  onPointerUp={(e) => e.currentTarget.blur()}
                  onChange={(e) =>
                    onChangeSettings({ ...settings, burstWindowSec: Number(e.target.value) })
                  }
                  className="mt-2 w-full accent-[#f59e0b]"
                />
                <div className="mt-1 flex justify-between text-[11px] text-[#71717a]">
                  <span>紧凑 (2s)</span>
                  <span>宽泛 (120s)</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
