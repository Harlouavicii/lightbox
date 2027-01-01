import { X } from 'lucide-react';
import type { PlatformInfo } from '../utils/platformUtils';

interface ShortcutModalProps {
  open: boolean;
  platform: PlatformInfo;
  onClose: () => void;
}

const TOUCH_GESTURES: Array<{ keys: string[]; label: string; desc: string }> = [
  { keys: ['双指捏合'], label: '无级缩放 1x–6x', desc: '在放大审片与多图对比中双指捏合平滑缩放，同步核对焦点细节' },
  { keys: ['双击画面'], label: '快速放大 / 还原 (1x ↔ 2.5x)', desc: '快速放大检查主体锐度，再次双击还原整图' },
  { keys: ['左右滑动'], label: '1x 状态下切换上 / 下一张', desc: '在放大审片 1x 视图中左右轻扫流畅切图' },
  { keys: ['放大后单指拖'], label: '平移检视局部', desc: '放大状态下拖动浏览画面细节与合焦峰值' },
];

export function ShortcutModal({ open, platform, onClose }: ShortcutModalProps) {
  if (!open) return null;

  const modKey = platform.modKeyLabel;

  const REVIEW_SHORTCUTS: Array<{ keys: string[]; label: string; desc: string }> = [
    { keys: ['Space'], label: '瞬时放大悬停照片', desc: '鼠标悬停任意缩略图时按下，立即全屏高清审片（再按关闭）' },
    { keys: ['X'], label: '整行移出', desc: '将当前鼠标所在瞬间行的所有照片标为跳过' },
    { keys: ['A'], label: '整行选入', desc: '将当前鼠标所在瞬间行的所有照片标为保留' },
    { keys: ['P'], label: '打开对比暗房 (A/B / 多图)', desc: '为当前鼠标所在的连拍行（≥2 张）弹出擂台 PK 与 2–4 格同屏对比' },
    { keys: [modKey, 'Z'], label: '全局多级撤销', desc: '撤回单图切换、整行操作、目标滑块调整、客户清单匹配或对比写回' },
    { keys: ['?'], label: '快捷键指南', desc: '随时打开或关闭本快捷键与手势指南面板' },
  ];

  const LOUPE_AND_ARENA_SHORTCUTS: Array<{ keys: string[]; label: string; desc: string }> = [
    { keys: ['F'], label: '合焦峰值 (Focus Peaking)', desc: '在大图审片与多图对比中叠加霓虹红高频边缘层，一眼验合焦' },
    { keys: ['E'], label: '过曝 / 死黑斑马纹警告', desc: '高光溢出 (≥250) 标亮红，暗部死黑 (≤6) 标亮蓝' },
    { keys: ['H'], label: 'RGB / 亮度实时直方图', desc: '在大图审片中切换三通道真实像素直方图与高光/死黑百分比' },
    { keys: ['Z'], label: '锁步同步缩放 1x–6x', desc: '1x → 2x → 4x → 6x 循环缩放，多图模式同步拖拽平移核对细节' },
    { keys: ['1', '2', '3', '4'], label: '多图同屏切换保留 / 跳过', desc: '在多图同屏对比 (2–4 格) 模式下，快速切换对应格位取舍状态' },
    { keys: ['Shift + 点击'], label: '手动钉选焦点特写', desc: '按住 Shift 点击主图任意位置，立即生成自定义焦点特写卡' },
    { keys: ['←', '→'], label: '切图 / 留左留右', desc: '大图审片中切换上/下一张；A/B 擂台中保留左侧或右侧' },
    { keys: ['K / Enter'], label: '快速切换保留 / 跳过', desc: '在大图放大审片浮层中即时切换当前照片取舍状态' },
    { keys: ['↑', '↓'], label: '擂台全要 / 全不要', desc: '在 A/B 擂台弹窗中一键全选或全淘汰当前瞬间组' },
    { keys: ['[', ']'], label: '仅淘汰左侧 / 右侧', desc: '在 A/B 擂台弹窗中单独淘汰一侧并补位下一张' },
    { keys: ['I'], label: 'EXIF / 锐度 HUD', desc: '在对比弹窗中切换参数与「算法推荐」叠加信息' },
    { keys: ['Shift', 'Z'], label: '擂台内撤回', desc: '在 A/B 擂台弹窗内多级撤回上一步对决' },
    { keys: ['Esc'], label: '退出浮层', desc: '关闭放大审片、客户清单弹窗，或结束对比并将结果写回主工作台' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="快捷键与触控手势指南"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl border border-[#26262b] bg-[#141417] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[#26262b] px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-[#f4f4f5]">
              Lightbox · 快捷键与手势
            </h2>
            <p className="mt-0.5 text-[11px] sm:text-xs text-[#a1a1aa] truncate">
              当前设备：{platform.badgeLabel} · 撤销快捷键 {platform.undoShortcutLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#3f3f46] bg-[#1f1f24] text-[#f4f4f5] transition-colors hover:border-[#52525b] hover:bg-[#2a2a32]"
            aria-label="关闭快捷键说明"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto px-4 py-3 sm:px-5 space-y-5">
          {platform.isTouchDevice && (
            <div>
              <div className="mb-2 text-xs font-semibold text-[#22d3ee]">
                触控手势（iPhone / iPadOS / Android）
              </div>
              <div className="divide-y divide-[#202026] rounded-lg border border-[#26262b] bg-[#0f0f12] px-3.5">
                {TOUCH_GESTURES.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#f4f4f5]">{item.label}</div>
                      <div className="mt-0.5 text-[11px] text-[#a1a1aa]">{item.desc}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <kbd key={k} className="kbd-cap">
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="mb-2 text-xs font-semibold text-[#f59e0b]">
              一、复核选片台（单页全局）
            </div>
            <div className="divide-y divide-[#202026] rounded-lg border border-[#26262b] bg-[#0f0f12] px-3.5">
              {REVIEW_SHORTCUTS.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#f4f4f5]">{item.label}</div>
                    <div className="mt-0.5 text-[11px] text-[#a1a1aa]">{item.desc}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {item.keys.map((k, idx) => (
                      <span key={`${k}-${idx}`} className="inline-flex items-center gap-1">
                        {idx > 0 && <span className="text-[10px] text-[#71717a]">+</span>}
                        <kbd className="kbd-cap">{k}</kbd>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-[#10b981]">
              二、大图审片浮层 & A/B 擂台 / 多图同屏对比
            </div>
            <div className="divide-y divide-[#202026] rounded-lg border border-[#26262b] bg-[#0f0f12] px-3.5">
              {LOUPE_AND_ARENA_SHORTCUTS.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#f4f4f5]">{item.label}</div>
                    <div className="mt-0.5 text-[11px] text-[#a1a1aa]">{item.desc}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {item.keys.map((k, idx) => (
                      <span key={`${k}-${idx}`} className="inline-flex items-center gap-1">
                        {idx > 0 && <span className="text-[10px] text-[#71717a]">/</span>}
                        <kbd className="kbd-cap">{k}</kbd>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[#26262b] px-4 py-3 sm:px-5 text-xs text-[#a1a1aa] safe-pb">
          <span className="truncate">在输入框或抽屉聚焦时，全局快捷键自动暂停</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#3f3f46] bg-[#1f1f24] px-3.5 py-1.5 text-xs font-medium text-[#f4f4f5] hover:border-[#52525b] hover:bg-[#2a2a32] whitespace-nowrap shrink-0"
          >
            知道了 (ESC)
          </button>
        </div>
      </div>
    </div>
  );
}
