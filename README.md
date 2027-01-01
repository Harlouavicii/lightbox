# Lightbox — AI本地快速选片

> 100% 浏览器本地优先的专业摄影快速选片工作台，融合纯前端光学验片、JPG+RAW 智能捆绑、按需 Gemini 视觉辅助与五端自适应无损导出。  
> *A local-first, darkroom-grade photography culling workbench combining instant in-browser optical inspection, JPG+RAW smart bundling, on-demand Gemini vision assistance, and lossless 5-platform export.*

[![线上体验](https://img.shields.io/badge/线上体验-lightbox.ai.studio-f59e0b?style=for-the-badge)](https://lightbox.ai.studio/)
[![本地优先](https://img.shields.io/badge/本地优先-原图与RAW永不离机-10b981?style=for-the-badge)](#隐私与安全说明)
[![五端自适应](https://img.shields.io/badge/五端自适应-iOS%20%7C%20iPadOS%20%7C%20Android%20%7C%20macOS%20%7C%20Windows-3f3f46?style=for-the-badge)](#核心特性)
[![Gemini Vision](https://img.shields.io/badge/Gemini%20AI-gemini--3.5--flash--lite-6366f1?style=for-the-badge)](#技术栈与服务端接口)

🔗 **立即在线体验：** [https://lightbox.ai.studio/](https://lightbox.ai.studio/)（内置 24 张混合 JPG/RAW 示例图库，无需配置即可一键上手）

---

## 核心特性

### 1. 极简 3 步选片流 & 防误刷目标控量
- **三步直达出片**：`1 导入扫描` → `2 复核选片台` → `3 精选导出`，自动完成 EXIF 解析、拉普拉斯锐度评估、高光/暗部溢出检测、64-bit dHash + RGB 直方图相似聚类与 IndexedDB 进度自动恢复。
- **暂存目标滑块 + 手动 `↻ 刷新`**：拖动「目标保留张数」滑块或点击 `每组最佳` / `宽松 50%` / `严格精选` 预设时，**仅暂存目标值并高亮提示，绝不自动乱刷下方横向瞬间行**；只有主动点击紧邻的 `↻ 刷新` 按钮才会按新目标重新推荐，同时完整保留所有已手动锁定的照片并支持 `Ctrl/⌘+Z` 全局撤销。

### 2. JPG + RAW 四选一格式模式 & 按需解码
| 模式 | 行为说明 |
| :--- | :--- |
| **JPG+RAW 同名捆绑**（默认） | 同名普通图（`.jpg/.jpeg/.png/.webp/.avif/.hif/.heic`）与同名 RAW 及 `.xmp` 合并为 1 张原子卡片，保留/跳过/AI 评片/客户匹配同步生效。 |
| **拆开独立选** | JPG 与 RAW 分别作为独立卡片参与分组、评分与取舍。 |
| **仅 JPG** | 过滤所有纯 RAW，只保留常规图像文件快速筛图。 |
| **仅 RAW** | 仅处理相机原始格式，适合纯 RAW 拍摄工作流。 |

- 支持在导入页与复核选片台**随时热切换**，并支持 **`允许跨子目录配对`**（例如分别存放在 `JPG/` 与 `RAW/` 目录的同名文件自动配对）。
- **零读取 JPG 优先扫描**：有同名 JPG 时完全不触碰大体积 RAW；遇到纯 RAW 文件时，纯前端按需提取内嵌高清预览图（支持 Fujifilm `.RAF`、Canon `.CR3` 及 TIFF 结构的 `.ARW` / `.CR2` / `.NEF` / `.DNG` / `.ORF` / `.RW2` 等主流格式）。

### 3. 暗房级光学辅助叠层（放大审片 & 对比台通用）
- **`F` 合焦峰值（Focus Peaking）**：离屏懒计算高频边缘并按图缓存，叠加醒目霓虹红合焦边缘，直观确认焦点是否落在眼睛或主体。
- **`E` 过曝 / 死黑警告（Zebra）**：像素级高亮标注高光溢出（亮红）与暗部死黑（亮蓝）区域。
- **`H` 实时 RGB + 亮度直方图**：实时渲染 R / G / B 三通道与 Luma 亮度直方图，并显示精确的高光溢出与死黑占比。

### 4. 离线人脸与焦点特写条
- 优先调用浏览器原生 `FaceDetector` API，无原生支持时自动无缝降级到本地纯 JS 视觉焦点检测（含非人像防误报保护，风景/静物自动降级为主体焦点锐度判定）。
- 在放大审片浮层右侧自动展示局部特写条与合焦锐度状态，支持 **`Shift + 点击`** 画面任意位置手动钉选自定义焦点特写卡。

### 5. 2–4 图锁步同步对比台 + 跨行勾选对比
- 任意多图瞬间行支持一键进入对比台，在 **`A/B 擂台 PK`** 与 **`多图同屏对比（2–4 格）`** 之间自由切换。
- 支持 `1x` / `2x` / `4x` / `6x` **锁步同步缩放与同步拖拽平移**，并同步叠加 `F` 合焦峰值与 `E` 斑马纹。
- 复核台支持**跨行自由勾选任意 2–4 张照片**发起跨组同屏对比。

### 6. 客户选片清单智能匹配器
- 直接粘贴来自微信聊天、Excel / 表格或文本的乱序编号清单，自动提取并匹配图库中的照片。
- 自动识别重名冲突并提供可视消歧，一键为命中照片贴上 **`客户选片`** 徽章并同步标为保留，同时支持**一键复制 Lightroom 过滤搜索串**。

### 7. 按需 Gemini AI 辅助选片（默认关闭，主动触发）
- **`AI 评本组`**（复核台单行）：分析连拍组内构图、表情、合焦与光影，给出推荐保留项与简短理由。
- **`AI 裁判`**（对比台内）：对当前同屏或 PK 照片直接给出裁决意见与细节对比。
- **`AI 辅助选片` 批量抽屉**：可按人像 / 婚礼 / 街拍风光 / 商业静物 / 通用风格预设与自定义偏好，批量评审多图连拍组并支持一键采纳。
- **`AI 评此图`**（放大审片内）：结合 EXIF 与本地光学指标，输出单图多维点评。
- **`AI 自然语言找片`**：用自然语言描述画面（如“逆光微笑人像”“暖色调咖啡特写”），跨全库精准定位照片。

### 8. 五端自适应体验（iOS / iPadOS / Android / macOS / Windows）
- 精准识别设备与浏览器能力（含 iPadOS 桌面 UA 识别），移动端提供 **原生相册多选** 与 **文件 App / USB-C 读卡器（含 RAW & XMP）** 双入口。
- 放大审片与多图对比原生支持 **双指捏合无级缩放（1x–6x）、双击快速放大/还原、单指拖拽平移、1x 状态左右滑切图**。
- 内置**移动端内存护盾**，自动节流解码并发与缓存上限，避免低内存设备闪退；导出阶段优先提供**分批 Web Share（每批 ≤10 张）一键存回系统相册**。

### 9. 四种本地无损导出方案
1. **直写本地目录归档**（桌面支持 File System Access API 浏览器）：按所选策略直接复制到 `winners/` & `losers/`，或按格式拆分为 `winners/JPG/` & `winners/RAW/`（含双开关控制：导出内容 `JPG+RAW / 仅 JPG / 仅 RAW` × 目录结构 `同目录混合 / 按格式分文件夹`）。
2. **Lightroom / Capture One `.xmp` 星标侧车包（ZIP）**：自动生成标准 Adobe XMP 侧车文件（保留 5 星绿标，跳过 1 星红标），直接导入后期软件过滤。
3. **本地归档脚本与清单**：一键生成并预览 macOS / Linux `.sh` 与 Windows `.bat` 无损复制/安全移动脚本，以及精选文件名 `.txt` 与完整分析报表 `.csv`。
4. **精选图片打包下载（ZIP） / 移动端分批系统分享**：无需权限弹窗即可一键打包导出或分批保存至手机/平板相册。

---

## 快捷键与触控手势速查表

### 复核选片台（单页全局）
| 快捷键 | 功能说明 |
| :--- | :--- |
| `Space` | 瞬时全屏放大鼠标悬停的照片（再按关闭） |
| `X` | 整行移出（将鼠标所在瞬间行全部标为跳过） |
| `A` | 整行选入（将鼠标所在瞬间行全部标为保留） |
| `P` | 为鼠标所在的连拍行（≥2 张）打开对比台（A/B / 多图同屏） |
| `Ctrl + Z` / `⌘ + Z` | 全局多级撤销（单图切换、整行操作、刷新应用、客户匹配、对比写回） |
| `?` | 打开 / 关闭快捷键与手势指南面板 |

### 放大审片（Loupe）与对比台（A/B / 多图同屏）
| 快捷键 | 功能说明 |
| :--- | :--- |
| `F` | 开关 **合焦峰值（Focus Peaking）** 霓虹红边缘层 |
| `E` | 开关 **过曝（红）/ 死黑（蓝）斑马纹警告** |
| `H` | 开关 **实时 RGB + 亮度直方图**（放大审片） |
| `Z` | 循环锁步同步缩放（`1x → 2x → 4x → 6x`） |
| `1` `2` `3` `4` | 多图同屏对比（2–4 格）中快速切换对应格位保留 / 跳过 |
| `K` / `Enter` | 放大审片中快速切换当前照片的保留 / 跳过状态 |
| `I` | 切换 EXIF 参数与锐度 HUD 叠层 |
| `←` / `→` | 放大审片：切换上 / 下一张；A/B 擂台：保留左侧 / 保留右侧 |
| `↑` / `↓` | A/B 擂台：当前瞬间组全要 / 全不要 |
| `[` / `]` | A/B 擂台：仅淘汰左侧 / 仅淘汰右侧并自动补位 |
| `Shift + Z` | A/B 擂台内多级撤回上一步对决 |
| `Shift + 点击` | 放大审片中在画面任意位置手动钉选自定义焦点特写 |
| `Esc` | 关闭当前浮层，或结束对比并将结果写回主工作台 |

### 触控手势（iOS / iPadOS / Android）
- **双指捏合**：1x–6x 无级平滑缩放
- **双击画面**：快速放大 / 还原（1x ↔ 2.5x）
- **左右轻扫**：1x 状态下切换上 / 下一张
- **单指拖拽**：放大状态下平移检视细节与合焦峰值

---

## 隐私与安全说明

- **默认 100% 本地优先**：照片导入、EXIF 解析、清晰度/曝光检测、连拍聚类、光学叠层、离线人脸检测、手动选片与全部本地导出均在浏览器本地完成，**默认零联网请求**。
- **原图与 RAW 永不离机**：仅当用户主动点击任意 `✨ AI` 按钮时，前端才在本地将目标图压缩为轻量 JPEG 缩略图发送至同源后端代理：
  - 单组评片 / 单图点评：最大边长 **`≤ 512px`**（JPEG 质量 `0.72`）
  - 全库语义搜片：最大边长 **`≤ 256px`**，单批不超过 24 张
- **无状态与密钥隔离**：后端通过 `@google/genai` Interactions API 调用模型并强制设置 `store: false`（不留存对话状态）；`GEMINI_API_KEY` 仅保存在服务端环境变量，前端绝不暴露密钥，也无任何前端 Key 输入框。

---

## 技术栈与服务端接口

- **前端**：React 19 · TypeScript · Vite 8 · Tailwind CSS 4 · Lucide Icons · JSZip
- **后端**：Node.js · Express 4 · `@google/genai`（Interactions API）
- **AI 视觉模型**：`gemini-3.5-flash-lite`（结构化 JSON 输出，`thinking_level: "minimal"`）

| 接口路径 | 方法 | 用途 |
| :--- | :--- | :--- |
| `/api/ai/health` | `GET` | 检查服务端 AI 可用状态与当前模型名 |
| `/api/ai/judge-group` | `POST` | 连拍同组多图 AI 裁判与排序推荐 |
| `/api/ai/critique-photo` | `POST` | 单张照片结合 EXIF 与本地光学指标的视觉点评 |
| `/api/ai/search-photos` | `POST` | 全库自然语言语义找片（分批缩略图检索） |

---

## 本地开发运行

### 环境要求
- Node.js `>= 20`（推荐 LTS）与 `npm`

### 1. 安装依赖
```bash
npm install
```

### 2. 配置环境变量（可选）
复制 `.env.example` 为 `.env`：
```bash
cp .env.example .env
```

`.env` 中可配置以下变量（**若暂不配置 `GEMINI_API_KEY`，所有本地扫描、光学验片、RAW 解码、对比台与导出功能仍 100% 正常可用**）：
```env
# 可选：启用按需 Gemini AI 辅助选片（AI 评本组 / AI 裁判 / AI 评此图 / 自然语言搜片）
GEMINI_API_KEY="MY_GEMINI_API_KEY"

# 可选：应用部署访问地址
APP_URL="http://localhost:3000"
```

### 3. 启动开发服务器
```bash
npm run dev
```
开发模式下由 `tsx server.ts` 启动 Express 服务并挂载 Vite 中间件，默认监听 **`http://localhost:3000`**（可通过 `PORT` 环境变量覆盖）。

### 4. 构建、类型检查与生产运行
```bash
# TypeScript 类型检查
npm run lint

# 构建前端静态资源到 dist/
npm run build

# 启动生产服务（默认端口 3000）
npm start
```

---

## 项目目录概览

```text
.
├── index.html                        # HTML 入口与 PWA / 移动端安全区 Meta
├── server.ts                         # Express 同源服务、Vite 挂载与 /api/ai/* Gemini 视觉代理
├── package.json                      # 依赖与脚本配置
├── .env.example                      # 环境变量模板
├── vite.config.ts                    # Vite 构建配置
└── src/
    ├── App.tsx                       # 三步主状态机、热切换、全局撤销与 AI 编排
    ├── main.tsx                      # React 挂载入口
    ├── index.css                     # 暗房主题变量与 Tailwind 样式
    ├── components/
    │   ├── TopStepper.tsx            # 顶部 3 步导航栏与状态概览
    │   ├── Stage1Import.tsx          # 第 1 步：五端适配导入、四选一格式模式与扫描进度
    │   ├── Stage2Review.tsx          # 第 2 步：单页复核选片台、暂存目标滑块与手动刷新
    │   ├── Stage3Results.tsx         # 第 3 步：双开关导出配置、四种无损导出与分批分享
    │   ├── LightboxPreviewModal.tsx  # 放大审片浮层（Loupe）与手势缩放
    │   ├── ArenaModal.tsx            # A/B 擂台 PK 与 2–4 图锁步同步对比台
    │   ├── OpticalPhotoLayer.tsx     # 合焦峰值（F）与过曝/死黑斑马纹（E）叠层
    │   ├── HistogramPanel.tsx        # 实时 RGB + 亮度直方图面板（H）
    │   ├── FocusStripSidebar.tsx     # 离线人脸 / 焦点特写条与 Shift+点击钉选
    │   ├── ClientListModal.tsx       # 客户选片清单智能匹配与消歧弹窗
    │   ├── AiAssistantDrawer.tsx     # AI 辅助选片批量评片与自然语言搜片抽屉
    │   ├── AiCritiqueCard.tsx        # AI 评片结果与单图点评卡片
    │   └── ShortcutModal.tsx         # 快捷键与触控手势指南弹窗
    ├── engine/
    │   ├── fileImport.ts             # 目录/文件导入、JPG+RAW 同名/跨目录捆绑与格式模式切换
    │   ├── exifParser.ts             # 零依赖 EXIF 解析与纯 RAW 内嵌预览提取（RAF/CR3/TIFF）
    │   ├── imageAnalyzer.ts          # 拉普拉斯清晰度、曝光溢出、64-bit dHash 与直方图计算
    │   ├── grouping.ts               # Union-Find 连拍相似聚类
    │   ├── recommendation.ts         # 目标保留张数推荐与手动锁定保护算法
    │   ├── opticalAnalysis.ts        # 合焦峰值、斑马纹、直方图与离线人脸/焦点检测
    │   ├── clientListMatcher.ts      # 客户编号提取、模糊匹配与 Lightroom 搜索串生成
    │   ├── aiService.ts              # 按需前端缩略图压缩与 /api/ai/* 请求封装
    │   ├── exporters.ts              # 本地直写、XMP 侧车、.sh/.bat 脚本、CSV/TXT 与 Web Share
    │   ├── zipBuilder.ts             # 纯前端无压缩 ZIP 打包器
    │   ├── sessionDb.ts              # IndexedDB 会话持久化与自动恢复
    │   └── sampleGenerator.ts        # 24 张内置混合 JPG/RAW 示例图库生成器
    ├── types/
    │   ├── lightbox.ts               # 核心照片、瞬间组、格式模式与会话类型定义
    │   └── ai.ts                     # AI 评片、点评与语义搜片类型定义
    └── utils/
        ├── platformUtils.ts          # 五端系统与浏览器能力精准探测
        └── formatters.ts             # 文件大小、EXIF 与格式徽章格式化工具
```
