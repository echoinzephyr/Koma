# Koma 原生图像处理迁移计划

**目标是让 WebView 只处理界面与输入，Rust 持有作品状态并生成每一个成图像素。** 首先迁移创意工坊，再让独立 EXIF 相框、大图和对比复用同一套处理能力。保留 Tauri、React、Tailwind、SQLite、现有操作方式和文件格式。

**本地实现已覆盖 M0–M6。** GitHub 上的[迁移前基线 ec993bc](https://github.com/echoinzephyr/Koma/commit/ec993bcead0a0c8082ce45e3309c8d4cb90c5536)与本机包含草稿、匹配、隐私、构图和撤销修复的对照提交 `e01acfb` 分开保存。以下保留原计划和迁移前测量方法。文末列出实际验证范围、结果和限制。

## 1. 为什么先做单张原生出图

[工坊组件](../src/components/CreativeStudioModal.tsx) 迁移前请求已调色的全尺寸图像，[Rust 命令](../src-tauri/src/commands.rs) 先将其编码成 PNG。WebView 解码后调用 Canvas 绘制、再次编码并把整个作品传回 Rust 保存。预览也会先加载大图再缩小，机身匹配另取一份预览用于取色。

2026-12-12 在开发机上用 6000 × 4000 合成 JPG 测得下表。Rust 为优化过的本地测试构建。三轮使用同一张图，首轮缓存为空，后两轮复用缓存。各列分别计时。

| 环节 | 首轮 | 第 2 轮 | 第 3 轮 |
| --- | ---: | ---: | ---: |
| 读入及解码全图 | 241 ms | 188 ms | 160 ms |
| 现有预览路径，包含上一行及缩放、JPEG 编码 | 524 ms | 384 ms | 303 ms |
| 从预览缓存路径加载、缩放和 JPEG 编码 | 552 ms | 79 ms | 114 ms |
| 导出前单独编码中间 PNG | 约 1100 ms | 674 ms | 766 ms |

原 JPG 为 6,863,870 字节，中间 PNG 为 49,807,396 字节。缓存未命中时未观察到加速。缓存预览有二次有损编码的可能，正式实现优先复用解码后的工作图，不能将缩略图用于高清导出。

另用无界面 Chrome 关闭 Canvas 硬件加速，绘制 1500 × 1000 合成图片的「镜中景」，每档 5 次，含一次单像素读回。1200、3200、4096 像素长边的中位数依次为 48、231、519 ms。这组数据只衡量软件绘制，与 Rust 测试输入不同。不能把两组结果相加，也不能据此推断真实 WebView2 的 GPU 速度。当时还没有测量 IPC、真实 ARW 和峰值内存。

在项目根目录复测 Rust 基准时使用项目内的临时目录。

```powershell
$env:TEMP = (New-Item -ItemType Directory -Force -Path .cache/studio-tests).FullName
$env:TMP = $env:TEMP
cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --lib studio_source_benchmark -- --ignored --nocapture
```

## 2. UI 和 Rust 的分工

| 功能 | WebView 负责 | Rust 负责 |
| --- | --- | --- |
| 选择照片与模板 | 列表、搜索框、勾选、快捷键 | 校验资源 ID、选片顺序、模板定义与参数范围 |
| 构图与校准 | 获取指针、视口、缩放比例，显示手柄和参考线 | 坐标映射、裁切约束、吸附、翻转、四角校准、透视计算 |
| 作品编辑 | 展示控件值及错误，输入法编辑、焦点管理 | 权威文档、逐图覆盖、撤销重做、草稿迁移与持久化 |
| 预览 | 展示 Rust 返回的最终预览，管理可见区域 | 解码、缓存、调色、取色、排版、文本测量、光影、合成及失效管理 |
| 导出 | 输出选项、进度、取消、重试和打开目录 | 全尺寸合成、格式编码、ICC 与 EXIF 策略、写盘、剪贴板、批量作业 |
| 性能 | 上报输入至画面显示时间 | 队列、线程、内存与显存预算、I/O 优先级和阶段耗时 |

```text
React 控件和指针事件
        │ 资源 ID、编辑意图、版本号、视口尺寸
        ▼
Tauri 命令 → Rust 会话与版本化文档 → 统一排版与绘制指令
                                      ├─ 交互预览 → 限尺寸预览帧 + 元素位置 → UI
                                      └─ 高清任务 → 编码与原子写入 → 路径、进度或错误
```

原片、全尺寸工作图、临时图层和高清成图留在 Rust。允许 WebView 解码并显示最终预览图片。预览先通过本地二进制响应或受限的资源协议显示，避免 Base64。交互吞吐不足时评估原生预览表面，先验证高 DPI、遮挡、弹窗、窗口缩放与输入焦点。保持导出无需 WebView 即可执行。

## 3. 代码迁移清单

实现入口是 [camera_studio](../src-tauri/src/camera_studio.rs)，依赖与许可文本见 [Windows 第三方声明](../THIRD-PARTY-STUDIO.txt)。

| 模块 | 负责的逻辑 |
| --- | --- |
| [document](../src-tauri/src/camera_studio/document.rs)、[session](../src-tauri/src/camera_studio/session.rs) | 版本化文档、逐图恢复、撤销重做、模板目录和批量样式同步。一次拖动只占一次撤销。 |
| [layout](../src-tauri/src/camera_studio/layout.rs)、[labels](../src-tauri/src/camera_studio/labels.rs)、[text](../src-tauri/src/camera_studio/text.rs) | 统一生成六套模板的矩形、文字位置、色卡与裁切区域，用 cosmic-text 和 swash 处理系统字体与回退。 |
| [source](../src-tauri/src/camera_studio/source.rs)、[color_mgmt](../src-tauri/src/color_mgmt.rs) | 图像方向、moxcms ICC 转换、编辑配方、RAW 快预览和校样。图库缩放使用相同色彩转换，缓存键已更新。 |
| [render](../src-tauri/src/camera_studio/render.rs)、[hardware](../src-tauri/src/camera_studio/hardware.rs)、[screen](../src-tauri/src/camera_studio/screen.rs) | 纸张、颗粒、阴影、tiny-skia 机身插画、屏幕四角反向采样与反光。校准和导出使用同一屏幕绘制逻辑。 |
| [assets](../src-tauri/src/camera_studio/assets.rs) | 用户覆盖优先，其次是内置 α6700 照片与机身插画。保留[素材声明](../public/CAMERA-ASSET-CREDITS.txt)。 |
| [preview](../src-tauri/src/camera_studio/preview.rs)、[memory](../src-tauri/src/camera_studio/memory.rs) | 复用工作图、色卡、静态纸张、阴影、缩放后的机身及字形，按可用物理内存调节解码并发。 |
| [jobs](../src-tauri/src/camera_studio/jobs.rs)、[output](../src-tauri/src/camera_studio/output.rs) | 后台快照、按项结果、原片变更检测、JPG / PNG / 有损 WebP 编码、原子写入和同名保护。 |
| [frame](../src-tauri/src/camera_studio/frame.rs)、[inspect](../src-tauri/src/camera_studio/inspect.rs)、[burst](../src-tauri/src/burst.rs) | 四款独立相框，大图和对比的调色、直方图、峰值、曝光、裁切约束，以及连拍分组和封面。图库选中状态、快捷键、视口平移与同步缩放留在 UI。 |
| [原生命令](../src-tauri/src/camera_studio/commands.rs)、[UI 会话](../src/hooks/useNativeStudio.ts)、[查焦视图](../src/components/NativePhoto.tsx) | 传递编辑意图、合并手势、展示二进制最终预览、查询任务进度。 |

## 4. 命令与一致性

下列为设计约束。实际命令由[桌面验收脚本](../scripts/studio-acceptance.mjs)调用并检查返回值。

| 命令 | 请求与返回 |
| --- | --- |
| `studio_open_session` | 接收有序选片 ID、活动照片，返回会话 ID、文档版本、模板目录和控件状态。 |
| `studio_apply_edit` | 接收会话、基础版本、手势 ID 和编辑意图。返回已确认版本及更新字段。拖动使用相对手势起点的累计位移，以便合并中间事件。 |
| `studio_preview` | 接收会话、版本及目标像素尺寸，活动照片由会话决定，返回预览帧、命中区域和警告。前端只显示与当前会话、照片、版本及视口一致的结果。 |
| `studio_start_export` | 接收已确认版本、勾选 ID、格式、尺寸、目录及隐私选项，返回任务 ID。单张和批量使用相同实现。 |
| `studio_job_status`、`studio_cancel_job` | 支持查询、取消和重新连接。轮询返回任务 ID、照片 ID、结果、错误、已落盘路径及取消时的剩余项。重试按当前设置提交失败和未完成项。 |
| `studio_close_session` | 取消过期预览并释放会话缓存。已开始的导出独立运行，用户可以显式取消。 |

- **版本与快照**。会话绑定图库代次及资源指纹。照片切换不丢逐图构图。导出前提交最后一个拖动事件，冻结模板版本、编辑配方、机身覆盖、元数据策略和输出选项。原文件变化或移除时明确报错，避免同 ID 错片。
- **调度和内存**。一次只运行一个全尺寸导出，预览优先。按字节限制解码图、纹理和临时画布，按可用内存决定并发。超大画布按块处理，阴影需保留邻接边界。取消时停止派发新文件，检查解码、合成和写盘边界，已成功文件保持不动。
- **预览**。拖动期间只保留最后一个待处理请求，静止后补清晰帧。静态机身、纸张、字形和阴影复用缓存。缓存键包含源指纹、编辑配方、素材版本、排版参数、尺寸与色彩策略。若 RAW 预览来自相机内嵌 JPEG，标为快速预览，并提供与导出同源的精确校样。
- **颜色和隐私**。输入侧识别方向和色彩空间，转换一次，首版统一输出 sRGB。用测试色块验证 Adobe RGB 和 Display P3，未知 ICC 明确提示。当前基于描述的识别需独立验证。保留 EXIF 时也不能把旧的宽色域 ICC 标到 sRGB 像素上。JPG 默认不复制原始元数据，画面上的参数独立控制。
- **格式兼容**。逐一验证 JPG、PNG、WebP。工坊与独立相框对 WebP 使用 libwebp 有损编码，质量范围为 50–100，PNG 保持无损。

## 5. 分期交付与退出条件

| 阶段 | 交付 | 通过条件 |
| --- | --- | --- |
| M0 · 固定基线 | 分离已完成的工坊修复，建立匿名样片、旧草稿、模板参考图及测量脚本。 | 保存 6 套模板 × 横竖 × 1200/3200/4096 的 36 张对照图。记录 Windows、CPU、GPU、WebView2、构建模式和缓存状态。 |
| M1 · 首张原生作品 | 用「镜中景」和 α6700 实机素材走通原生排版、JPEG 预览和 JPG 导出。先实现竖幅、手动构图、机身屏幕、中文标题与 EXIF。 | Rust 测试可离线生成完整作品。Tauri 只提交参数并取预览或路径。导出不再需要源 PNG 往返。核对四角、裁切、文字、方向、原片保护与隐私。 |
| M2 · 六套模板及交互 | 补齐横幅、其余五套模板、插画机身、素材回退、校准器、草稿迁移、拖动和撤销。 | 36 张对照图通过几何及人工检查。38 款机型逐项检查开窗边界。相同字体下版面坐标误差不超过 1 个目标像素。无错片和失效控件。 |
| M3 · 性能与格式 | 接入预览缓存、输入合并、分层重绘，完善 ICC、JPG、PNG、WebP，按基准决定原生 GPU 加速。 | 同机比较冷启动、热切换、拖动和导出。CPU 回退可用。所有格式均读回尺寸、色彩、元数据和文件完整性。 |
| M4 · 批量创作 | 画廊有序多选、胶片栏、同步样式、逐张构图、取消、失败重试与汇总。 | 用 20 张混合照片及一组坏图测试。批量与逐张相同配置结果一致。切目录、拔卡、磁盘满、重名、取消后重试均可恢复。 |
| M5 · 工坊切换 | 原生引擎默认启用，保留一个验证周期的显式旧版回退。通过后移除工坊 Canvas 绘制、编码、全图上传路径及重复的 TS 排版算法。 | 新旧草稿均能读取，应用和便携包均通过测试，前端只剩 UI、预览显示与输入转发。旧版不读取未经转换的新文档。 |
| M6 · 其他页面 | 先迁独立 EXIF 相框，再迁大图与对比中的调色、直方图、峰值和曝光提示。最后复查画廊、批量选片和对齐等剩余计算。 | 按页面逐个开关。100% 查焦、同步缩放、连拍切换与色彩均不回退，再移除对应 WebGL 计算。 |

### 性能验收方法

同一台 Windows 设备上使用发布构建，固定样片、字体和窗口缩放。每组至少 30 次，分列中位数和 P95。测量前端输入、命令往返、Rust 排队、读盘、解码、调色、排版、合成、预览传输、实际显示、编码、写盘和峰值内存。记录磁盘类型、缓存命中率、应用与 WebView2 总内存、GPU 使用量。

首轮目标为 1200px 热预览从拖动到显示 P95 不超过 50 ms，停止拖动后 200 ms 内补清晰帧。单张导出跨边界的全分辨率图片字节数为零。20 张连续导出后缓存回到配置上限内。目标需要 M0 实机数据校准，未达标时按分段耗时优化。

### 发布与回退

旧草稿原文保留，另存时写入 v1 文档。兼容性验证使用隔离的旧提交 `e01acfb`，通过脚本重建旧版参考图。正式程序只包含 Rust 渲染器，没有应用内的旧引擎切换按钮。要复查旧版本，可用 `git archive e01acfb -o .cache/studio-baseline.zip` 导出到独立目录，在那里构建便携版，保持其 data 目录与新版隔离。后续模板、Color Walk、接触印样等见[产品路线图](creative-studio-roadmap.zh-CN.md)。

## 6. 本机验收记录

2026-12-12，Windows 11 家庭版 10.0.26300、Ryzen 7 8845HS、RTX 4060 Laptop（驱动 32.0.16.2124）、NVMe SSD、WebView2 158.0.4370.61。测试使用 Windows release、custom-protocol、独立便携目录及本地合成样片，未接触用户图库和系统剪贴板。

### 可复测的功能

- **M0–M2**。六套模板各取横竖两个方向和 1200、3200、4096 三档长边。对照旧版的 36 张图，逐张核对画布尺寸和主图矩形，每个坐标允许相差 1 px。比较完整 RGB 图时，各张平均绝对通道差须小于 3/255。对照表按原比例缩放，旧版在左。文字、阴影、反光随字体回退和采样器有细微差异，未对每个字形作逐像素等同承诺。38 款机身逐一检查四角凸性、边界及实际开窗。旧草稿、未知版本拒绝、一次拖动一次撤销、切图恢复、校准和版本过期均有测试。
- **M3**。Adobe RGB 和 Display P3 色块与参考矩阵比对。嵌入 Adobe RGB 和方向 6 的 JPG 经处理后分别保存并读回 JPG、PNG、WebP，检查方向、颜色、EXIF 开关、原片不变和旧 ICC 移除。未知 ICC 触发提示。旧色彩空间不随元数据复制。导出的像素按 sRGB 解释，不嵌入原片 ICC。分块缩放保留连续采样位置，合成阴影采用全局坐标。测试中缩小与整图一致，放大时最大通道差为 2/255。
- **M4**。便携版扫描 22 个逻辑资源，含 19 张可用 JPG（5 组配对、横竖和 EXIF 旋转），另有 10 位合成 AV1 容器、损坏 JPG 和一个只有内嵌 JPEG 的模拟 ARW。正常导出 20 张，坏图与无法高清解码的 RAW 分别报错。导出中关闭工坊后后台任务继续。取消后可按当前设置重提未完成项和失败项。Rust 测试覆盖单张与批处理结果一致、重名、原片变化、图库换代及注入式 I/O 失败。模拟设备移除和磁盘写满，未实际拔卡或填满硬盘。
- **M5–M6**。在独立的 WebView2 测试进程中多选、拖动、撤销重做、切换界面。独立相框的四种风格各自预览并写盘。大图与对比测量 2048 预览和 6000 × 4000 全尺寸成图、90° 旋转、直方图、峰值及曝光，检查联动缩放和 1:1。保持原有快速缩放倍率，1:1 单独按设备像素比显示。查焦成图由 Rust 编为高质量 JPEG，展示链路有损。连拍按机型、日期和 1.5 秒间隔归并，已有同步平移缩放保留，未新增自动配准算法。

### 性能与边界

同机每组 30 次，输入为 6,863,870 字节的 6000 × 4000 合成 JPG。前端基准发出命令、接收预览、解码图片，等到下一次 requestAnimationFrame。这个时间近似可显示时间，不包含显示器扫描输出。另用真实指针事件连续拖动 32 次，读到 28 个不同的预览版本。表中单位均为毫秒，P95 取排序后第 29 个样本。

| 操作 | P50 | P95 | 样本条件 |
| --- | ---: | ---: | --- |
| 新会话首帧 | 187.9 | 254.6 | 工作图 0/30 命中，进程和系统文件缓存可复用 |
| 来回切片 | 37.6 | 48.5 | 两张同内容 JPG，命中 29/30 |
| 1200 px 拖动 | 30.3 | 36.6 | 命中 30/30，含编辑确认 |
| 1200 px 清晰帧 | 36.3 | 42.5 | 命中 30/30，测单次补帧，不含手势排队 |
| 3200 px JPG 写盘 | 320.8 | 326.5 | 质量 94，含 20 ms 间隔的任务查询 |

- 首帧解码中位数 90.4 ms。拖动时，编辑确认、预览命令往返、前端解码的中位数分别为 2.0、23.4、3.7 ms。预览命令内部合成约 4.9 ms、JPEG 编码约 15.5 ms，预览包中位数 73,474 字节。高清导出没有全分辨率图像穿过 IPC。单次导出中位读盘、解码、合成、编码、写入分别为 3.3、88.6、59.3、125.6、11.9 ms。输入没有调色配方，调色阶段近零。各阶段分位数独立计算。
- 旧提交在相同 WebView2 中的单独 Canvas 对照使用已解码的两张 JPG，切图、拖动含单像素读回和下一帧，P50/P95 分别为 17.1/204.6 和 50.2/57.1 ms。旧版直接合成 3200 px 并编码 JPG 为 75.9/101.0 ms，未计原片读取、Rust 中间 PNG、IPC 上传或写盘。两组计时边界不同，不能据此计算整条链路加速比。旧版首轮中间 PNG 约 49.8 MB，现已移除。
- 原生性能组主程序工作集峰值约 264 MiB，含 WebView2 的采样工作集峰值约 665 MiB，GPU 提交量采样峰值约 603 MiB。含双图 1:1、相框和批处理的功能组分别约 420、1474、859 MiB。进程工作集相加可能重复计算共享页，GPU 提交量包含 WebView2，不表示独占显存。主程序由 28,493,312 增至 32,401,408 字节。
- 一次只合成一张高清作品。工坊工作图缓存限 12 项且最多 96 MiB，查焦工作图限 12 项且最多 256 MiB。按可用内存估算并发额度，交互请求优先。缩放照片按约 400 万像素分条，最终输出画布仍需驻留内存。原生 CPU 路径已达到热预览和补帧目标。下一步优先评估 JPEG 编码耗时。本轮没有实现或实测 wgpu，无法断言 GPU 的净收益。
- 模拟 ARW 仅用于验证内嵌预览与高清失败，合成 HIF 路径使用 FFmpeg 解码的 AV1 静态容器。实际 Sony 机身、完整传感器 RAW 和 HEVC HIF 的兼容性仍需真实样片确认。未进行实体相机卡热拔插或跨设备色度计验证。

### 复测步骤

在仓库根目录执行，需包含本地对照提交的 Git 历史、Node.js 22.4 或更新版本、Chrome、WebView2、FFmpeg 和 Rust MSVC 工具链。每次使用空闲的新端口，避免混入之前的测试数据。调试端口只供测试进程在本机使用，脚本结束后关闭实例。生成物保存在被 Git 忽略的 `.cache/studio-reference`、`.cache/studio-native` 和 `.cache/studio-tests` 目录下。

```powershell
$env:TEMP = (New-Item -ItemType Directory -Force -Path .cache/studio-tests).FullName
$env:TMP = $env:TEMP
$env:KOMA_BENCH_FIXTURES = (New-Item -ItemType Directory -Force -Path .cache/studio-tests/fixtures).FullName
npm.cmd test
npm.cmd run build
node scripts/studio-reference.mjs
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib camera_studio -- --include-ignored
node scripts/studio-fixtures.mjs
cargo build --release --locked --manifest-path src-tauri/Cargo.toml --bins --features custom-protocol
pwsh -NoProfile -File scripts/test-studio-webview.ps1 -Port 19741 -Mode accept
pwsh -NoProfile -File scripts/test-studio-webview.ps1 -Port 19742 -Mode 30
pwsh -NoProfile -File scripts/test-studio-webview.ps1 -Port 19743 -Mode legacy
```
