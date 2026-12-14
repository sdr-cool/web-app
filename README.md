# Waveband SDR

Svelte 5 与 TypeScript 编写的深色收音机。浏览器通过 WebUSB 获取采样，在本机 Web Worker 中运行 Rust/WASM。应用不需要 SDR 服务器。

## 打开

当前工作区已生成两个版本。

- **本地网站**。在项目目录运行 `npm start`，用 Chrome 打开终端显示的 localhost 地址。适合连接设备和长期使用，收藏绑定到当前网站地址。
- **单文件版**。用 Chrome 打开 `dist/Waveband.html` 即可预览，播放器和 WASM 均已内嵌。浏览器对本地文件的 USB 权限和持久存储处理可能不同，遇到限制时请用本地网站。

点击右上角「演示模式」→「连接设备」，在系统弹窗选择 Realtek RTL2838。先关闭占用接收棒的其他软件。首次连接即开始接收。暂停会停止处理，断开请再点设备名称。一次只接收一个模式，进入历史不会改变当前模式。

未连接时播放的是合成音。频谱、搜台和地图展示示例，演示不会写入信号历史。首次出现的六个收藏为可编辑的示例预设，不代表所在地实际电台。

未手动选过语言时，浏览器首选语言为简体中文（如 `zh-CN`、`zh-Hans`、`zh-SG`）才默认显示简中，其余语言默认显示英文。顶部语言按钮和设置中的选择会保存到 localStorage 的 `waveband.en`，下次打开优先使用已保存的语言。

## 收音

- 点频率数字直接输入 MHz。左右滑动刻度，点按或长按加减号，滚轮、方向键和点击频谱也可调频。上下台优先选择扫描结果，其次为当前文件夹的同模式收藏。
- FM 和 AM 微调以本次采样的中心频率为基准。累计偏移在 ±500 kHz 内（含边界）时，仅由 WASM 移频，硬件保持调谐，频谱指针移动。超过范围时以新频率重新居中。AM 保留固定的 62.5 kHz 硬件偏置以避开直流干扰。切换模式、FM 扫频或 AM 扫描范围超出当前采样带宽时会重新调谐。
- FM 为单声道宽带广播。搜台覆盖 87.5–108 MHz，按 100 kHz 网格比较局部峰值。扫描会暂时停播，完成后可点选或收藏频道。
- AM 默认为航空语音。点「搜台」，输入中心频率，选择 ±100、250、500 或 750 kHz，按 8.333、12.5 或 25 kHz 间隔持续检测。关闭弹窗仍会监测，点选结果即可收听。列表保留短时载波及最近出现时间，重新扫描会清空本次列表。
- AM「音频控制」的 **±5 kHz** 默认开启。以 121.500 MHz 为例，会寻找 121.495–121.505 MHz 的载波，最多同时解调三路，分别滤波和静噪，再混合播放。为避免将调制边带重复播放，相距不到约 4.5 kHz 的峰可能被合并。听到无关邻台时可点此按钮恢复窄带接收。此设置与搜台范围相互独立。
- 静噪是相对噪声底的门限。静噪设为 0 可关闭门限。AM 默认 10 dB，漏掉弱台时逐步调低，空闲时仍有杂音就调高。降噪滑杆调整低通强度，人声增强限制语音频带。AM 使用快速开门、回差及约 170 ms 的保持时间，弱信号期间会衰减噪声。频偏较大可在设置里调整 RTL-SDR ppm 后重连。
- 点星号保存，点收藏行右侧菜单可改名、移动或移除。文件夹按钮可新建或删除空文件夹。收藏、文件夹、设置及最近 500 条接收记录存入 localStorage。历史可按模式和内容筛选、查看原始解码数据，并导出当前结果为 JSON。历史记录存储接收事件和报文，不包含录音。

## 硬件和地图

| 输入 | 当前实现 |
| --- | --- |
| RTL-SDR | 0bda:2832 / 0bda:2838，R820T 系列调谐器，2 MS/s，自动或手动增益。AM 输入下限为 24 MHz，不支持直接采样中波或 R828D 专用路径。 |
| HackRF One | 1d50:6089，2 MS/s 有符号 IQ，实验性接收支持。 |
| Airspy R2 | 1d50:60a1，使用固件采样率索引 1，按 2.5 MS/s IQ 对应的实采样处理。实验性支持，不适用于 HF+，未适配其他采样率表。 |

在支持 WebUSB 的浏览器中使用 localhost 或 HTTPS。手机直接连接需要对应 USB 主机能力、浏览器支持和足够的供电。将网站部署到手机不会让手机自动访问电脑上的接收棒。浏览器切到后台时可能暂停采集。

- AIS 同时监听 161.975 和 162.025 MHz。支持 NRZI、HDLC 去填充、FCS，解析 1/2/3/18/19 型定位和部分 5/24 型静态数据。地图优先使用艏向，缺失时使用航迹角。
- ADS-B 接收 1090 MHz DF17/18 长帧，检查 CRC，解析常见呼号、空中位置、速度和地面航迹角。空中定位需要 10 秒以内的奇偶 CPR 报文配对。没有有效位置的目标只显示在列表。未实现地面定位、纠错和全部扩展字段。
- 目标和轨迹从有限历史中汇总，可能包含旧位置。点目标查看时间、坐标和原始报文。仅作接收实验，请勿据此导航。
- 网站生产版首次载入会缓存收音机、播放器和 WASM。地图模块首次打开时才下载。网站版使用 Leaflet 加载 [OpenStreetMap 标准底图](https://operations.osmfoundation.org/policies/tiles/)，免密钥，按视野加载，遵循浏览器 HTTP 缓存策略，不预下载地图。
- 直接双击 HTML 时，浏览器无法提供 OpenStreetMap 要求的网页来源信息，单文件版会改用 [NASA GIBS](https://nasa-gibs.github.io/gibs-api-docs/gis-usage/) 的低分辨率地球影像。查看街道请运行 `npm start` 打开网站版。两种底图都需要联网，服务方会看到请求的地图区域。离线时已载入的地图模块仍可显示经纬网与目标。应用不会上传采样、收藏和解码报文。

## 开发与检查

使用 Node.js 22.12+ 或 24、Rust stable、wasm-bindgen CLI 0.2.126。

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.126 --locked
npm ci
npm run dev
```

- `npm run wasm` 重新编译 Rust，生成 pkg 中的 WASM、绑定和类型。
- `npm run build` 生成 dist 静态网站和单文件版。静态服务器需以 application/wasm 提供 .wasm 文件。
- `npm run check` 检查 Svelte 和 TypeScript。
- `npm test` 构建并验证合成 IQ 音频、静噪、扫描、带校验报文、跨块解码、CPR、双通道 AIS 和单文件 Worker。
- `npm run test:browser` 需要本机 Chrome 和本地端口 4183。检查三种视口、离线重载、调频、收藏和语言切换。

`src/lib.rs` 包含采样转换、FFT、检测、解调、滤波、自动增益、静噪和 PCM 输出。`src/packets.rs` 负责 AIS、Mode S 和位置解码。`src/dsp.worker.ts` 连接 WASM，`src/session.svelte.ts` 协调 USB、状态和 Web Audio 播放。

## 通过 GitHub Actions 部署到 Cloudflare

[部署工作流](.github/workflows/cloudflare.yml) 使用 Cloudflare Workers Static Assets，发布 `dist/`。默认 Worker 名称是 `sdr-cool-web-app`，由 [wrangler.jsonc](wrangler.jsonc) 设置。首次部署前确认目标账户中没有其他同名项目。部署使用账户的 `workers.dev` 子域名，工作流不会修改 `sdr.cool` 的 DNS 或绑定自定义域名。

1. 在 Cloudflare 的 Workers & Pages 中确认已设置 `workers.dev` 子域名。按 [Cloudflare 的 GitHub Actions 指南](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) 创建 API 令牌，使用 **Edit Cloudflare Workers** 模板，将权限范围限制到目标账户。
2. 在 GitHub 仓库 **Settings → Secrets and variables → Actions → New repository secret** 中添加 `CLOUDFLARE_ACCOUNT_ID`（账户 ID）和 `CLOUDFLARE_API_TOKEN`（API 令牌）。不要把令牌写入仓库或前端环境变量。
3. 推送到 `main`，或在 **Actions → Deploy sdr.cool to Cloudflare → Run workflow** 选择 `main`。提交到 `main` 的拉取请求只构建和测试。首次运行会编译并缓存 wasm-bindgen CLI。

GitHub runner 从 `Cargo.lock` 读取 wasm-bindgen 的精确版本，安装 `wasm32-unknown-unknown` 编译目标，再通过 `npm test` 生成 `pkg/`，构建和测试网站。无需提交生成目录。信号解码在用户浏览器的 Web Worker 中运行。

Vite 为 WASM 和 DSP Worker 生成带内容哈希的文件名。[静态响应头](public/_headers) 为 WASM 指定 `application/wasm`，并要求首页和 Service Worker 重新验证缓存。部署前检查产物和离线缓存清单，部署后检查公开 URL 的 WASM 类型、二进制内容以及两个 Worker 的引用。如果部署后检查失败，该版本可能已发布，工作流不会自动回滚。

本地可在 `npm test` 后运行 `node tests/cloudflare.mjs` 检查产物，或运行 `node tests/cloudflare.mjs https://你的站点地址` 将已发布资源与本次构建比对。使用 `npx wrangler@4.163.0 deploy --dry-run --config wrangler.jsonc` 可预检 Cloudflare 配置，无需上传。

## 资料与许可

RTL 驱动从 @sdr.cool/rtlsdrjs 0.1.0 的 Apache-2.0 源码改为 ES 模块，并修正了 USB 读取错误的传递。许可见 public/RTL-LICENSE.txt。图标及地图组件许可见 public/LUCIDE-LICENSE.txt 和 public/LEAFLET-LICENSE.txt。

USB 命令参考 [libhackrf](https://github.com/greatscottgadgets/hackrf/blob/master/host/libhackrf/src/hackrf.c) 和 [libairspy](https://github.com/airspy/airspyone_host/blob/master/libairspy/src/airspy.c)。协议字段和测试向量参考 [AIS 消息格式](https://gpsd.gitlab.io/gpsd/AIVDM.html) 与 [The 1090 Megahertz Riddle](https://mode-s.org/1090mhz/content/ads-b/3-airborne-position.html)。
