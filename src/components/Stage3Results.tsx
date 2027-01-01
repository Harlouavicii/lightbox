import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderOutput,
  FolderTree,
  ImageOff,
  ListChecks,
  RotateCcw,
  Share,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  AnalysisMode,
  ArchiveMode,
  ExportContentMode,
  ExportDirectoryLayout,
  PhotoItem,
} from '../types/lightbox';
import { getEffectiveDecision } from '../types/lightbox';
import {
  archiveToLocalDirectory,
  buildMacArchiveScriptText,
  buildWindowsArchiveScriptText,
  computeExportPlan,
  DEFAULT_EXPORT_OPTIONS,
  downloadMacArchiveScript,
  downloadReportCsv,
  downloadWindowsArchiveScript,
  downloadWinnersTxt,
  exportWinnersImagesZip,
  exportXmpSidecarsZip,
  getWebShareWinnerBatches,
  shareWinnersBatchViaWebShare,
  type ExportOptions,
} from '../engine/exporters';
import { getEffectiveSharpness } from '../engine/imageAnalyzer';
import {
  formatBytes,
  formatExifLine,
  getDisplaySize,
  getPhotoFormatBadge,
} from '../utils/formatters';
import type { PlatformInfo } from '../utils/platformUtils';

interface Stage3ResultsProps {
  photos: PhotoItem[];
  analysisMode: AnalysisMode;
  archiveMode: ArchiveMode;
  directoryHandle: FileSystemDirectoryHandle | null;
  sourceLabel: string;
  platform: PlatformInfo;
  onBackToReview: () => void;
  onTogglePhotoStatus: (photoId: string) => void;
  onPreviewPhoto: (photoId: string, listOrder: string[]) => void;
  onOpenClientMatcher: () => void;
  onStartNewRound: () => void;
  onClearLocalCache: () => void;
}

export function Stage3Results({
  photos,
  analysisMode,
  archiveMode,
  directoryHandle,
  sourceLabel,
  platform,
  onBackToReview,
  onTogglePhotoStatus,
  onPreviewPhoto,
  onOpenClientMatcher,
  onStartNewRound,
  onClearLocalCache,
}: Stage3ResultsProps) {
  const [tab, setTab] = useState<'winners' | 'losers'>('winners');
  const [exportOptions, setExportOptions] = useState<ExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const [showScriptPreview, setShowScriptPreview] = useState(false);
  const [scriptPlatform, setScriptPlatform] = useState<'mac' | 'win'>(() =>
    platform.os === 'windows' ? 'win' : 'mac'
  );
  const [showUnsupportedDirCard, setShowUnsupportedDirCard] = useState(false);
  const [shareBatchCursor, setShareBatchCursor] = useState(0);
  const [sharedBatchIndices, setSharedBatchIndices] = useState<number[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [archiveProgress, setArchiveProgress] = useState<{
    done: number;
    total: number;
    label: string;
  } | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);

  const isMobileOrTabletOS =
    platform.os === 'ios' || platform.os === 'ipados' || platform.os === 'android';
  const prioritizeWebShare = isMobileOrTabletOS || platform.canWebShareFiles || platform.isPhoneViewport;
  const demoteDirectDirectory = !platform.canPickDirectory && !directoryHandle;

  const stats = useMemo(() => {
    const winners = photos.filter((p) => getEffectiveDecision(p) === 'keep');
    const losers = photos.filter((p) => getEffectiveDecision(p) !== 'keep');
    const rawTotal = photos.reduce(
      (sum, p) =>
        sum + p.companions.filter((c) => c.kind === 'raw').length + (p.isRawOnly ? 1 : 0),
      0
    );
    const keepRate = photos.length > 0 ? Math.round((winners.length / photos.length) * 100) : 0;
    return {
      total: photos.length,
      winners,
      losers,
      rawTotal,
      keepRate,
    };
  }, [photos]);

  const exportPlan = useMemo(
    () => computeExportPlan(photos, exportOptions),
    [exportOptions, photos]
  );

  const webShareBatches = useMemo(
    () => getWebShareWinnerBatches(photos, exportOptions, 10),
    [exportOptions, photos]
  );

  // Reset batch cursor if export options or winner count changes
  useEffect(() => {
    setShareBatchCursor(0);
    setSharedBatchIndices([]);
  }, [exportOptions.content, stats.winners.length]);

  const scriptPreviewLines = useMemo(() => {
    if (!showScriptPreview) return '';
    const full =
      scriptPlatform === 'mac'
        ? buildMacArchiveScriptText(photos, archiveMode, exportOptions)
        : buildWindowsArchiveScriptText(photos, archiveMode, exportOptions);
    const lines = full.split(/\r?\n/);
    const maxPreview = 18;
    if (lines.length <= maxPreview) return full.trimEnd();
    return `${lines.slice(0, maxPreview).join('\n')}\n# ... 共 ${lines.length} 行（点击上方按钮下载完整脚本）`;
  }, [archiveMode, exportOptions, photos, scriptPlatform, showScriptPreview]);

  const visibleList = tab === 'winners' ? stats.winners : stats.losers;
  const visibleIds = useMemo(() => visibleList.map((p) => p.id), [visibleList]);

  const setExportContent = (content: ExportContentMode) => {
    setExportOptions((prev) => ({ ...prev, content }));
  };

  const setExportLayout = (layout: ExportDirectoryLayout) => {
    setExportOptions((prev) => ({ ...prev, layout }));
  };

  const handleWebShareCurrentBatch = async () => {
    if (webShareBatches.length === 0) {
      setFeedback({
        type: 'info',
        text: '当前筛选下没有可分享的原始文件（若为已恢复会话或纯示例模式，请尝试 ZIP 打包下载）。',
      });
      return;
    }

    const safeIdx = Math.min(shareBatchCursor, webShareBatches.length - 1);
    const batch = webShareBatches[safeIdx];
    setBusyAction('share');
    setFeedback(null);

    try {
      const res = await shareWinnersBatchViaWebShare(batch);
      if (res.status === 'shared') {
        setSharedBatchIndices((prev) => (prev.includes(safeIdx) ? prev : [...prev, safeIdx]));
        const nextIdx = safeIdx + 1;
        if (nextIdx < webShareBatches.length) {
          setShareBatchCursor(nextIdx);
          setFeedback({
            type: 'success',
            text: `第 ${safeIdx + 1}/${webShareBatches.length} 批（${batch.files.length} 个文件）已调起系统保存/分享！请继续点击发送第 ${nextIdx + 1} 批。`,
          });
        } else {
          setFeedback({
            type: 'success',
            text: `全部 ${webShareBatches.length} 批精选文件已成功移交系统相册 / 分享面板。`,
          });
        }
      } else if (res.status === 'cancelled') {
        setFeedback({ type: 'info', text: '已取消系统分享，可随时再次点击保存。' });
      } else {
        setFeedback({
          type: res.status === 'unsupported' ? 'info' : 'error',
          text:
            res.message ??
            '当前环境不支持系统文件分享，请改用「打包下载精选文件 (ZIP)」。',
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDirectArchive = async () => {
    if (!directoryHandle) {
      setFeedback({
        type: 'info',
        text: '当前未持有本地文件夹直写权限（如移动浏览器、兼容导入、拖拽或示例图库模式），请使用系统分享、ZIP 打包、XMP 星标包或归档脚本。',
      });
      return;
    }

    setBusyAction('archive');
    setFeedback(null);
    setArchiveProgress({
      done: 0,
      total: exportPlan.allEntries.length,
      label: '准备归档...',
    });
    try {
      const res = await archiveToLocalDirectory(
        directoryHandle,
        photos,
        archiveMode,
        (done, total, currentName) => {
          setArchiveProgress({ done, total, label: currentName });
        },
        exportOptions
      );
      setFeedback({
        type: 'success',
        text: `本地归档完成：成功处理 ${res.succeeded} 个文件至 ${exportPlan.winnerFoldersPreview} 与 ${exportPlan.loserFoldersPreview}${
          res.failed > 0 ? `，跳过 ${res.failed} 个不可写项` : ''
        }。`,
      });
    } catch {
      setFeedback({
        type: 'error',
        text: '写入本地目录时被浏览器拦截，请改用 XMP 侧车包或本地 .sh / .bat 一键脚本。',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportXmp = async () => {
    setBusyAction('xmp');
    setFeedback(null);
    try {
      const count = exportXmpSidecarsZip(photos);
      setFeedback({
        type: 'success',
        text: `已导出 ${count} 个 Adobe XMP 侧车文件包（精选已标记 5 星、绿标与 Winner 标签）。`,
      });
    } catch {
      setFeedback({ type: 'error', text: '生成 XMP 压缩包失败，请重试。' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportWinnersZip = async () => {
    if (exportPlan.winnerEntries.length === 0) {
      setFeedback({
        type: 'info',
        text: '当前导出内容筛选下没有可打包的精选文件，请检查上方「导出内容」开关。',
      });
      return;
    }
    setBusyAction('zip');
    setFeedback(null);
    try {
      const packed = await exportWinnersImagesZip(photos, exportOptions);
      if (packed === 0) {
        setFeedback({
          type: 'info',
          text: '已恢复会话不保留原始文件句柄，无法直接打包原图，请使用 XMP 侧车包或一键归档脚本。',
        });
      } else {
        setFeedback({
          type: 'success',
          text: `已打包下载 ${packed} 个精选文件至 ZIP（目录结构：${exportPlan.winnerFoldersPreview}）。`,
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        text: '打包精选文件失败，若原图/RAW 体积较大建议分批存回相册或使用桌面脚本。',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const activeShareBatch = webShareBatches[Math.min(shareBatchCursor, Math.max(0, webShareBatches.length - 1))];

  const webShareCard = (
    <div
      key="webshare"
      className={`flex flex-col justify-between rounded-xl border p-4 sm:p-5 ${
        prioritizeWebShare
          ? 'border-[#10b981]/50 bg-[#111816]'
          : 'border-[#26262b] bg-[#141417]'
      }`}
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#f4f4f5]">
            <Share className="h-4 w-4 text-[#10b981]" />
            <span>一键存回相册 / 系统分享</span>
          </div>
          <span
            className={`tabular-mono rounded px-1.5 py-0.5 text-[10px] font-medium ${
              platform.canWebShareFiles
                ? 'border border-[#10b981]/40 bg-[#10b981]/15 text-[#6ee7b7]'
                : 'border border-[#3f3f46] bg-[#1f1f24] text-[#a1a1aa]'
            }`}
          >
            {platform.canWebShareFiles ? '系统原生支持' : '需移动端/Safari'}
          </span>
        </div>

        <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
          调用系统原生分享面板（Web Share API），可直接「存储图像」回手机/iPad 相册、隔空投送 AirDrop 或存入「文件」App。为防止移动端内存卡顿，超过 10 张时自动按每批最多 10 张分批发送。
        </p>

        {webShareBatches.length > 1 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {webShareBatches.map((b) => {
              const isCurrent = b.batchIndex === shareBatchCursor;
              const isDone = sharedBatchIndices.includes(b.batchIndex);
              return (
                <button
                  key={b.batchIndex}
                  type="button"
                  onClick={() => setShareBatchCursor(b.batchIndex)}
                  className={`tabular-mono rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                    isCurrent
                      ? 'border-[#10b981] bg-[#10b981]/20 text-[#6ee7b7]'
                      : isDone
                      ? 'border-[#3f3f46] bg-[#19201c] text-[#a1a1aa]'
                      : 'border-[#3f3f46] bg-[#1f1f24] text-[#d4d4d8]'
                  }`}
                >
                  第 {b.batchIndex + 1} 批 ({b.files.length}张){isDone ? ' ✓' : ''}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <button
        type="button"
        disabled={busyAction !== null || webShareBatches.length === 0}
        onClick={handleWebShareCurrentBatch}
        className={`mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold transition-colors disabled:opacity-45 ${
          platform.canWebShareFiles
            ? 'bg-[#10b981] text-[#0b0b0d] hover:bg-[#34d399]'
            : 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:bg-[#2a2a32]'
        }`}
      >
        <Share className="h-3.5 w-3.5" />
        <span>
          {busyAction === 'share'
            ? '正在调起系统分享面板...'
            : !platform.canWebShareFiles
            ? '当前浏览器不支持系统分享（请用 ZIP 下载）'
            : webShareBatches.length > 1 && activeShareBatch
            ? `分享第 ${activeShareBatch.batchIndex + 1}/${webShareBatches.length} 批 (${activeShareBatch.files.length} 个文件)`
            : `一键存回相册 / 系统分享 (${activeShareBatch?.files.length ?? 0} 个文件)`}
        </span>
      </button>
    </div>
  );

  const zipCard = (
    <div
      key="zip"
      className="flex flex-col justify-between rounded-xl border border-[#26262b] bg-[#141417] p-4 sm:p-5"
    >
      <div>
        <div className="flex items-center gap-2 text-sm font-semibold text-[#f4f4f5]">
          <Archive className="h-4 w-4 text-[#f59e0b]" />
          <span>打包下载精选文件 (ZIP)</span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
          按当前双开关将{' '}
          <span className="tabular-mono text-[#f4f4f5]">
            {exportPlan.winnerEntries.length}
          </span>{' '}
          个精选文件（{exportPlan.winnerFoldersPreview}）打包为单个 ZIP 下载，全平台通用。提示：超大体积 RAW 图库建议优先使用桌面归档或脚本。
        </p>
      </div>

      <button
        type="button"
        disabled={busyAction !== null || exportPlan.winnerEntries.length === 0}
        onClick={handleExportWinnersZip}
        className={`mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold transition-colors disabled:opacity-45 ${
          isMobileOrTabletOS && !platform.canWebShareFiles
            ? 'bg-[#f59e0b] text-[#0b0b0d] hover:bg-[#fbbf24]'
            : 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32]'
        }`}
      >
        <Download className="h-3.5 w-3.5" />
        <span>
          {busyAction === 'zip'
            ? '正在打包精选 ZIP...'
            : `打包下载 ${exportPlan.winnerEntries.length} 个精选文件 (ZIP)`}
        </span>
      </button>
    </div>
  );

  const xmpCard = (
    <div
      key="xmp"
      className="flex flex-col justify-between rounded-xl border border-[#26262b] bg-[#141417] p-4 sm:p-5"
    >
      <div>
        <div className="flex items-center gap-2 text-sm font-semibold text-[#f4f4f5]">
          <FileCode2 className="h-4 w-4 text-[#f59e0b]" />
          <span>导出 Lightroom / Capture One .xmp 星标包</span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
          生成标准 Adobe XMP 侧车压缩包：精选照片自动写入{' '}
          <span className="tabular-mono text-[#d4d4d8]">xmp:Rating=&quot;5&quot;</span>、绿标与 Winner 标签，解压到原图目录即可同步至后期软件。
        </p>
      </div>

      <button
        type="button"
        disabled={busyAction !== null}
        onClick={handleExportXmp}
        className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#f59e0b] px-4 py-2.5 text-xs font-semibold text-[#0b0b0d] transition-colors hover:bg-[#fbbf24] disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" />
        <span>{busyAction === 'xmp' ? '正在打包 XMP...' : '下载 .xmp 星标侧车包 (ZIP)'}</span>
      </button>
    </div>
  );

  const isMacPrimary = platform.os === 'macos' || platform.os === 'ipados' || platform.os === 'ios';
  const isWinPrimary = platform.os === 'windows';

  const scriptsCard = (
    <div
      key="scripts"
      className="flex flex-col justify-between rounded-xl border border-[#26262b] bg-[#141417] p-4 sm:p-5"
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#f4f4f5]">
            <Terminal className="h-4 w-4 text-[#f59e0b]" />
            <span>本地一键归档脚本与文件名清单</span>
          </div>
          <button
            type="button"
            onClick={() => setShowScriptPreview((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-[#3f3f46] bg-[#1f1f24] px-2 py-0.5 text-[11px] font-medium text-[#d4d4d8] hover:border-[#52525b] hover:text-[#f4f4f5] whitespace-nowrap"
          >
            <span>预览脚本前几行</span>
            {showScriptPreview ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
          完整保留子目录相对路径与安全引号转义，按上方「导出内容」与「目录结构」生成：放入原图根目录运行，1 秒批量{archiveMode === 'move' ? '移动' : '复制'}。
        </p>

        {showScriptPreview && (
          <div className="mt-3 rounded-lg border border-[#26262b] bg-[#0b0b0d] p-2.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 rounded border border-[#26262b] bg-[#141417] p-0.5">
                <button
                  type="button"
                  onClick={() => setScriptPlatform('mac')}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                    scriptPlatform === 'mac'
                      ? 'bg-[#26262e] text-[#fcd34d]'
                      : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                  }`}
                >
                  macOS / Linux (.sh)
                </button>
                <button
                  type="button"
                  onClick={() => setScriptPlatform('win')}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                    scriptPlatform === 'win'
                      ? 'bg-[#26262e] text-[#fcd34d]'
                      : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                  }`}
                >
                  Windows (.bat)
                </button>
              </div>
              <span className="tabular-mono text-[10px] text-[#71717a]">
                共 {exportPlan.allEntries.length} 条文件操作
              </span>
            </div>
            <pre className="max-h-44 overflow-auto text-[11px] leading-relaxed text-[#d4d4d8] tabular-mono">
              {scriptPreviewLines}
            </pre>
          </div>
        )}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            downloadMacArchiveScript(photos, archiveMode, exportOptions);
            setFeedback({
              type: 'success',
              text: '已下载 macOS / Linux 脚本 archive_lightbox_mac.sh，放入原图根目录执行 bash archive_lightbox_mac.sh 即可。',
            });
          }}
          className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
            isMacPrimary
              ? 'border-[#f59e0b]/70 bg-[#251f12] text-[#fcd34d] hover:bg-[#332917]'
              : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#f59e0b]/60 hover:bg-[#2a2a32]'
          }`}
        >
          <Terminal className="h-3.5 w-3.5 text-[#f59e0b]" />
          <span className="tabular-mono">macOS .sh</span>
        </button>
        <button
          type="button"
          onClick={() => {
            downloadWindowsArchiveScript(photos, archiveMode, exportOptions);
            setFeedback({
              type: 'success',
              text: '已下载 Windows 脚本 archive_lightbox_win.bat，放入原图根目录双击运行即可。',
            });
          }}
          className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
            isWinPrimary
              ? 'border-[#f59e0b]/70 bg-[#251f12] text-[#fcd34d] hover:bg-[#332917]'
              : 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#f59e0b]/60 hover:bg-[#2a2a32]'
          }`}
        >
          <Terminal className="h-3.5 w-3.5 text-[#f59e0b]" />
          <span className="tabular-mono">Win .bat</span>
        </button>
        <button
          type="button"
          onClick={() => {
            downloadWinnersTxt(photos, exportOptions);
            setFeedback({
              type: 'success',
              text: '已下载精选文件名清单 lightbox_winners.txt。',
            });
          }}
          className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-2 text-xs font-medium text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32] whitespace-nowrap"
        >
          <FileText className="h-3.5 w-3.5 text-[#a1a1aa]" />
          <span className="tabular-mono">.txt 清单</span>
        </button>
        <button
          type="button"
          onClick={() => {
            downloadReportCsv(photos, analysisMode, exportOptions);
            setFeedback({
              type: 'success',
              text: '已下载完整选片与 EXIF 报告 lightbox_cull_report.csv。',
            });
          }}
          className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-2.5 py-2 text-xs font-medium text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32] whitespace-nowrap"
        >
          <FileSpreadsheet className="h-3.5 w-3.5 text-[#a1a1aa]" />
          <span className="tabular-mono">.csv 报告</span>
        </button>
      </div>
    </div>
  );

  const directDirectoryCard = (
    <div
      key="direct-dir"
      className="flex flex-col justify-between rounded-xl border border-[#26262b] bg-[#141417] p-4 sm:p-5"
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#f4f4f5]">
            <FolderOutput className="h-4 w-4 text-[#f59e0b]" />
            <span>直接归档到本地文件夹</span>
          </div>
          <span
            className={`tabular-mono text-[11px] ${
              directoryHandle ? 'text-[#10b981]' : 'text-[#71717a]'
            }`}
          >
            {directoryHandle
              ? archiveMode === 'move'
                ? '已授权 · 移动模式'
                : '已授权 · 复制模式'
              : '未获目录写权限'}
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
          在原照片目录下自动创建{' '}
          <span className="tabular-mono text-[#d4d4d8]">
            {exportPlan.winnerFoldersPreview}
          </span>{' '}
          与{' '}
          <span className="tabular-mono text-[#d4d4d8]">
            {exportPlan.loserFoldersPreview}
          </span>
          ，按上方双开关精准{archiveMode === 'move' ? '移动' : '复制'}共{' '}
          <span className="tabular-mono text-[#f4f4f5]">{exportPlan.allEntries.length}</span>{' '}
          个文件。
        </p>

        {archiveProgress && (
          <div className="mt-3">
            <div className="flex justify-between text-[11px] tabular-mono text-[#a1a1aa]">
              <span className="truncate">{archiveProgress.label}</span>
              <span>
                {archiveProgress.done} / {archiveProgress.total}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#222228]">
              <div
                className="h-full bg-[#10b981] transition-all"
                style={{
                  width: `${
                    archiveProgress.total > 0
                      ? Math.round((archiveProgress.done / archiveProgress.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      <button
        type="button"
        disabled={busyAction !== null || exportPlan.allEntries.length === 0}
        onClick={handleDirectArchive}
        className={`mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold transition-colors disabled:opacity-45 ${
          directoryHandle
            ? 'bg-[#10b981] text-[#0b0b0d] hover:bg-[#34d399]'
            : 'border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32]'
        }`}
      >
        <FolderOutput className="h-3.5 w-3.5" />
        <span>
          {busyAction === 'archive'
            ? '正在写入本地文件夹...'
            : directoryHandle
            ? `执行本地${archiveMode === 'move' ? '移动' : '复制'}归档 (${exportPlan.allEntries.length} 个文件)`
            : '未获得直写权限（点击查看说明）'}
        </span>
      </button>
    </div>
  );

  // Order export cards dynamically for the user's device OS & capabilities
  const orderedPrimaryCards = prioritizeWebShare
    ? [webShareCard, zipCard, xmpCard, scriptsCard]
    : [directDirectoryCard, xmpCard, scriptsCard, zipCard];

  return (
    <main className="safe-pb mx-auto w-full max-w-[1360px] px-3 py-5 sm:px-6 sm:py-8 overflow-x-clip">
      {/* Header & Top Right Darkroom Actions */}
      <div className="flex flex-col gap-4 border-b border-[#26262b] pb-5 sm:pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold text-[#f4f4f5] sm:text-2xl">
              选片完成 · 精选结果与本地导出
            </h1>
            <span className="rounded-md border border-[#3f3f46] bg-[#1f1f24] px-2 py-0.5 text-[11px] font-medium text-[#d4d4d8]">
              {platform.badgeLabel}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-[#a1a1aa]">
            图库来源：{sourceLabel} · 点击任意照片可全屏放大审片，下方卡片支持随时反悔互转。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenClientMatcher}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3 py-2 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#22d3ee]/60 hover:text-[#67e8f9] whitespace-nowrap"
          >
            <ListChecks className="h-3.5 w-3.5 text-[#22d3ee]" />
            <span>客户清单匹配</span>
          </button>
          <button
            type="button"
            onClick={onBackToReview}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3 py-2 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#52525b] hover:bg-[#2a2a32] whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>返回复核台</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClearLocalCache();
              setFeedback({ type: 'info', text: '已清空浏览器本地 IndexedDB 选片缓存。' });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3 py-2 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#f43f5e]/60 hover:text-[#fda4af] whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>清空缓存</span>
          </button>
          <button
            type="button"
            onClick={onStartNewRound}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3.5 py-2 text-xs font-semibold text-[#f4f4f5] transition-colors hover:border-[#f59e0b]/60 hover:bg-[#2a2a32] whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>开始新一轮选片</span>
          </button>
        </div>
      </div>

      {/* 5-Metric Summary Strip */}
      <section
        aria-label="选片汇总统计"
        className="mt-5 grid grid-cols-2 gap-2.5 sm:mt-6 sm:gap-3 sm:grid-cols-3 lg:grid-cols-5"
      >
        <div className="rounded-xl border border-[#26262b] bg-[#141417] p-3.5 sm:p-4">
          <div className="text-xs text-[#a1a1aa]">总卡片数</div>
          <div className="mt-1 tabular-mono text-xl sm:text-2xl font-semibold text-[#f4f4f5]">
            {stats.total}
          </div>
        </div>
        <div className="rounded-xl border border-[#26262b] bg-[#141417] p-3.5 sm:p-4">
          <div className="text-xs text-[#a1a1aa]">跳过 / 废片</div>
          <div className="mt-1 tabular-mono text-xl sm:text-2xl font-semibold text-[#f43f5e]">
            {stats.losers.length}
          </div>
        </div>
        <div className="rounded-xl border border-[#26262b] bg-[#141417] p-3.5 sm:p-4">
          <div className="text-xs text-[#a1a1aa]">精选保留</div>
          <div className="mt-1 tabular-mono text-xl sm:text-2xl font-semibold text-[#10b981]">
            {stats.winners.length}
          </div>
        </div>
        <div className="rounded-xl border border-[#26262b] bg-[#141417] p-3.5 sm:p-4">
          <div className="text-xs text-[#a1a1aa]">保留率</div>
          <div className="mt-1 tabular-mono text-xl sm:text-2xl font-semibold text-[#f59e0b]">
            {stats.keepRate}%
          </div>
        </div>
        <div className="col-span-2 rounded-xl border border-[#26262b] bg-[#141417] p-3.5 sm:p-4 sm:col-span-1">
          <div className="text-xs text-[#a1a1aa]">关联 RAW 文件数</div>
          <div className="mt-1 tabular-mono text-xl sm:text-2xl font-semibold text-[#e4e4e7]">
            {stats.rawTotal}
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`mt-5 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs leading-relaxed ${
            feedback.type === 'success'
              ? 'border-[#10b981]/35 bg-[#10b981]/10 text-[#6ee7b7]'
              : feedback.type === 'error'
              ? 'border-[#f43f5e]/35 bg-[#f43f5e]/10 text-[#fda4af]'
              : 'border-[#f59e0b]/35 bg-[#1a1712] text-[#fcd34d]'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#10b981]" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#f59e0b]" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Dual Export Switches: Content + Directory Structure */}
      <section aria-label="本地导出方式" className="mt-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#f4f4f5]">
            {prioritizeWebShare ? '推荐导出方案（移动端 / 平板优先）' : '本地无损导出方案'}
          </h2>
          <span className="text-xs text-[#71717a]">全程离线在本地生成，绝不上传原图</span>
        </div>

        <div className="rounded-xl border border-[#26262b] bg-[#141417] p-3.5 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Switch 1: Export Content */}
            <div>
              <div className="text-xs font-medium text-[#a1a1aa]">导出内容（含关联 .XMP）</div>
              <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg border border-[#26262b] bg-[#0b0b0d] p-1">
                {(
                  [
                    { id: 'both', label: 'JPG+RAW', fullLabel: 'JPG+RAW 同步归档' },
                    { id: 'jpg_only', label: '仅导 JPG', fullLabel: '仅导 JPG' },
                    { id: 'raw_only', label: '仅导 RAW', fullLabel: '仅导 RAW' },
                  ] as const
                ).map((opt) => {
                  const active = exportOptions.content === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setExportContent(opt.id)}
                      className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border border-[#f59e0b]/60 bg-[#1f1f24] text-[#fcd34d]'
                          : 'border border-transparent text-[#a1a1aa] hover:bg-[#16161b] hover:text-[#f4f4f5]'
                      }`}
                    >
                      <span className="sm:hidden">{opt.label}</span>
                      <span className="hidden sm:inline">{opt.fullLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Switch 2: Directory Structure */}
            <div>
              <div className="text-xs font-medium text-[#a1a1aa]">目录结构</div>
              <div className="mt-2 grid grid-cols-2 gap-1 rounded-lg border border-[#26262b] bg-[#0b0b0d] p-1">
                <button
                  type="button"
                  onClick={() => setExportLayout('flat')}
                  className={`rounded-md px-2 sm:px-3 py-1.5 text-xs font-medium transition-colors ${
                    exportOptions.layout === 'flat'
                      ? 'border border-[#10b981]/60 bg-[#1f1f24] text-[#6ee7b7]'
                      : 'border border-transparent text-[#a1a1aa] hover:bg-[#16161b] hover:text-[#f4f4f5]'
                  }`}
                >
                  <span className="sm:hidden">同目录混合</span>
                  <span className="hidden sm:inline">同目录混合 (winners/ · losers/)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExportLayout('by_format')}
                  className={`rounded-md px-2 sm:px-3 py-1.5 text-xs font-medium transition-colors ${
                    exportOptions.layout === 'by_format'
                      ? 'border border-[#10b981]/60 bg-[#1f1f24] text-[#6ee7b7]'
                      : 'border border-transparent text-[#a1a1aa] hover:bg-[#16161b] hover:text-[#f4f4f5]'
                  }`}
                >
                  <span className="sm:hidden">按格式分目录</span>
                  <span className="hidden sm:inline">按格式分文件夹 (JPG/ · RAW/)</span>
                </button>
              </div>
            </div>
          </div>

          {/* Live Export Plan Summary Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#26262b] bg-[#0e0e12] px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#d4d4d8]">
              <FolderTree className="h-3.5 w-3.5 text-[#f59e0b] shrink-0" />
              <span>
                精选将归档{' '}
                <strong className="tabular-mono text-[#10b981]">
                  {exportPlan.winnerJpgCount}
                </strong>{' '}
                个 JPG +{' '}
                <strong className="tabular-mono text-[#fcd34d]">
                  {exportPlan.winnerRawCount}
                </strong>{' '}
                个 RAW
                {exportPlan.winnerXmpCount > 0 && (
                  <>
                    {' '}
                    +{' '}
                    <strong className="tabular-mono text-[#a1a1aa]">
                      {exportPlan.winnerXmpCount}
                    </strong>{' '}
                    个 XMP
                  </>
                )}
              </span>
              <span className="text-[#52525b]">→</span>
              <span className="tabular-mono text-[#f4f4f5] font-medium">
                {exportPlan.winnerFoldersPreview}
              </span>
            </div>

            <div className="tabular-mono text-[11px] text-[#71717a]">
              跳过/淘汰：{exportPlan.loserJpgCount} JPG + {exportPlan.loserRawCount} RAW →{' '}
              {exportPlan.loserFoldersPreview}
            </div>
          </div>
        </div>

        {/* Primary Export Grid (Platform-Prioritized) */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {orderedPrimaryCards}
        </div>

        {/* Secondary Card: either Web Share on desktop (when not already in top 4) OR Collapsed Direct Dir Info on mobile */}
        {!prioritizeWebShare ? (
          <div className="rounded-xl border border-[#26262b] bg-[#141417] p-4 sm:flex sm:items-center sm:justify-between sm:gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#f4f4f5]">
                <Share className="h-3.5 w-3.5 text-[#10b981]" />
                <span>一键存回相册 / 系统分享（iOS / iPadOS / Android / Safari）</span>
              </div>
              <p className="mt-1 text-[11px] text-[#a1a1aa]">
                在手机或平板浏览器中打开时，可通过系统分享面板按每批最多 10 张直接存回相册或隔空投送 AirDrop。
              </p>
            </div>
            <button
              type="button"
              disabled={busyAction !== null || webShareBatches.length === 0}
              onClick={handleWebShareCurrentBatch}
              className="mt-3 sm:mt-0 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#3f3f46] bg-[#1f1f24] px-3.5 py-2 text-xs font-medium text-[#f4f4f5] hover:bg-[#2a2a32] disabled:opacity-45 shrink-0 whitespace-nowrap"
            >
              <Share className="h-3.5 w-3.5" />
              <span>尝试系统分享</span>
            </button>
          </div>
        ) : demoteDirectDirectory ? (
          <div className="rounded-xl border border-[#26262b] bg-[#141417]/80">
            <button
              type="button"
              onClick={() => setShowUnsupportedDirCard((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs text-[#a1a1aa] hover:text-[#f4f4f5]"
            >
              <span className="inline-flex items-center gap-2">
                <FolderOutput className="h-3.5 w-3.5 text-[#71717a]" />
                <span>关于「直接归档到本地文件夹」（仅桌面 Chromium 浏览器支持）</span>
              </span>
              {showUnsupportedDirCard ? (
                <ChevronUp className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              )}
            </button>
            {showUnsupportedDirCard && (
              <div className="border-t border-[#26262b] px-4 py-3 text-xs leading-relaxed text-[#a1a1aa]">
                当前移动或 Safari 浏览器未开放 File System Access 本地目录直写权限。推荐优先使用上方「一键存回相册 / 系统分享」或「打包下载精选文件 (ZIP)」，如需与桌面 Lightroom 同步可下载 `.xmp` 星标侧车包。
              </div>
            )}
          </div>
        ) : (
          directDirectoryCard
        )}
      </section>

      {/* Winners / Losers Interactive Gallery */}
      <section className="mt-8 border-t border-[#26262b] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 rounded-lg border border-[#26262b] bg-[#141417] p-1">
            <button
              type="button"
              onClick={() => setTab('winners')}
              className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'winners'
                  ? 'bg-[#10b981]/20 text-[#6ee7b7]'
                  : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
              }`}
            >
              <span>胜出精选</span>
              <span className="tabular-mono text-[11px]">{stats.winners.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('losers')}
              className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'losers'
                  ? 'bg-[#f43f5e]/20 text-[#fda4af]'
                  : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
              }`}
            >
              <span>已跳过 / 废片</span>
              <span className="tabular-mono text-[11px]">{stats.losers.length}</span>
            </button>
          </div>

          <span className="text-xs text-[#71717a]">
            点击图片可全屏审片，下方按钮支持随时反悔互转
          </span>
        </div>

        {visibleList.length === 0 ? (
          <div className="mt-6 rounded-xl border border-[#26262b] bg-[#141417] py-14 text-center text-xs text-[#a1a1aa]">
            {tab === 'winners'
              ? '暂无精选照片，可在「已跳过 / 废片」中一键转为精选'
              : '没有被跳过的照片'}
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
            {visibleList.map((photo) => {
              const src = photo.thumbUrl || photo.previewUrl || photo.rawPreviewUrl;
              const sharp = getEffectiveSharpness(photo.metrics, analysisMode);
              const isWinner = getEffectiveDecision(photo) === 'keep';
              const fmtBadge = getPhotoFormatBadge(photo);

              return (
                <article
                  key={photo.id}
                  className="group flex flex-col overflow-hidden rounded-xl border border-[#26262b] bg-[#141417] transition-colors hover:border-[#3f3f46]"
                >
                  <div className="relative aspect-[3/2] w-full overflow-hidden bg-[#0b0b0d]">
                    {src ? (
                      <img
                        src={src}
                        alt={photo.name}
                        referrerPolicy="no-referrer"
                        onClick={() => onPreviewPhoto(photo.id, visibleIds)}
                        className={`h-full w-full cursor-zoom-in object-cover transition-transform duration-150 group-hover:scale-[1.02] ${
                          isWinner ? '' : 'opacity-75'
                        }`}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => onPreviewPhoto(photo.id, visibleIds)}
                        className="flex h-full w-full flex-col items-center justify-center gap-1 px-2 text-center text-xs text-[#a1a1aa] hover:bg-[#131318]"
                      >
                        <ImageOff className="h-5 w-5 text-[#71717a]" />
                        <span className="tabular-mono font-medium text-[#67e8f9]">
                          {fmtBadge.label}
                        </span>
                        <span className="tabular-mono text-[10px] text-[#71717a]">
                          {formatBytes(getDisplaySize(photo))}
                        </span>
                      </button>
                    )}

                    <div className="pointer-events-none absolute inset-x-2 top-2 flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            isWinner
                              ? 'bg-[#10b981] text-[#0b0b0d]'
                              : photo.defects.length > 0
                              ? 'bg-[#f43f5e]/90 text-white'
                              : 'border border-[#3f3f46] bg-[#1f1f24]/90 text-[#f4f4f5]'
                          }`}
                        >
                          {isWinner ? '精选' : photo.defects.length > 0 ? '废片' : '跳过'}
                        </span>
                        {photo.clientPicked && (
                          <span className="hidden sm:inline rounded border border-[#22d3ee]/50 bg-[#083344]/95 px-1.5 py-0.5 text-[10px] font-semibold text-[#67e8f9]">
                            客户选片
                          </span>
                        )}
                      </div>

                      <span
                        className={`tabular-mono rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          fmtBadge.category === 'bundled'
                            ? 'bg-black/80 text-[#f59e0b]'
                            : fmtBadge.category === 'raw_only'
                            ? 'bg-[#083344]/90 text-[#67e8f9]'
                            : 'bg-black/75 text-[#d4d4d8]'
                        }`}
                      >
                        {fmtBadge.label}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => onPreviewPhoto(photo.id, visibleIds)}
                      className={`absolute right-2 bottom-2 flex h-7 w-7 items-center justify-center rounded-md border border-[#3f3f46] bg-[#141417]/90 text-[#f4f4f5] transition-opacity hover:bg-[#26262e] ${
                        platform.isTouchDevice || platform.isCompactViewport
                          ? 'opacity-100'
                          : 'opacity-0 group-hover:opacity-100'
                      }`}
                      aria-label={`放大预览 ${photo.name}`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-2.5 sm:p-3.5">
                    <div>
                      <div
                        className="tabular-mono truncate text-xs font-medium text-[#f4f4f5]"
                        title={photo.relativePath}
                      >
                        {photo.name}
                      </div>
                      <div className="tabular-mono mt-1 truncate text-[10px] sm:text-[11px] text-[#71717a]">
                        {formatExifLine(photo)}
                        {photo.metrics ? ` · 锐 ${sharp}` : ''}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onTogglePhotoStatus(photo.id)}
                      className={`mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                        isWinner
                          ? 'border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] hover:border-[#f43f5e]/60 hover:text-[#fda4af]'
                          : 'border-[#10b981]/40 bg-[#10b981]/15 text-[#6ee7b7] hover:bg-[#10b981]/25'
                      }`}
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
                      <span>{isWinner ? '移至跳过' : '转为精选'}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
