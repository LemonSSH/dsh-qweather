# dsh-qweather · 和风天气 DSH 插件

![version](https://img.shields.io/badge/version-0.0.23.261221-4c6ef5)
![license](https://img.shields.io/badge/license-MIT-2f9e44)
![platform](https://img.shields.io/badge/platform-DeepSeek%20Harness%20(Web)-6c757d)
![auth](https://img.shields.io/badge/auth-JWT%20Ed25519%20(EdDSA)-2f9e44)

> 作者：[LemonSSH](https://github.com/LemonSSH) ｜ 仓库：[LemonSSH/dsh-qweather](https://github.com/LemonSSH/dsh-qweather)

把[和风天气（QWeather）](https://dev.qweather.com/)的完整天气能力接入 DeepSeek Harness（DSH）：模型侧一个 `qweather` 工具，界面侧一枚常驻的天气胶囊与可拖拽的天气 / 设置浮窗。查询实时天气、预报、预警、空气质量、生活指数、分钟级降水、天文数据，全部走和风官方接口，身份认证使用官方 JWT (EdDSA/Ed25519) 方案。

本项目由 `dsh-qweather-old`（`@LemonSSH/dsh-qweather-beta`）重写而来：包名改为 `@LemonSSH/dsh-qweather`，补丁文件随包自带（安装即注册，无需再手动合并补丁），并以 MIT 协议开源。Loader 行 id 仍为 `dsh-qweather`，老 profile 中保存的凭据配置行可直接继续使用。

> 0.x 阶段接口与界面可能随反馈调整，升级时留意变更说明。

## 功能一览

- **双端架构**
  - **Host 半边**（`index.js`）：JWT 签名、调用和风接口、按接口缓存、暴露 `qweather` 工具与同源路由 `/qweather/*`；
  - **Web UI 半边**（`client-ui.js`）：输入框下方的天气胶囊、独立天气小窗、选项卡式设置窗与关于页。
- **模型工具**：一个 `qweather` 工具，`action` 选择数据种类（见下表）。
- **Bot 接口**：`GET/POST /qweather/bot` 返回结构化的天气汇总（`qweather.bot.summary.v1`），外部 bot 可直接读取字段后自行总结；`qweather` 工具的 `summary` action 返回同一份 JSON。
- **界面三表面**：
  - 收起态胶囊：天气图标、地区、今日温度范围、湿度、AQI（按等级着色），有预警时带最高等级配色的警示三角；
  - 天气小窗：实况 9 项、逐小时、多日预报、空气质量与全部污染物、紫外线分级、日出日落与月升月落、预警全文；标题栏可拖动、右下角可缩放，尺寸位置自动记忆；
    - 设置窗：「显示 / 位置 / 凭据 / 维护 / 关于」五个选项卡，保存写回 profile 配置，界面不回读私钥；「显示」页可在**线条 / 实心 / 双色 / 单色**四种天气图标画法间切换（下拉选择）；「维护」页可**加密导出 / 导入设置**；「关于」页可**检查更新**（只读查询仓库里的 `version.json`，不下载、不替换文件），插件也会在每日首次运行与每隔 12 小时自动检查一次。
- **首次使用**：还没有凭据时，天气小窗只显示「设置」与「导入设置」两个入口——可以像新装一样逐项填写，也可以直接导入之前导出的加密设置文件。
- **定位友好**：默认位置可留空——按**用户指定 > IPv6 公网 IP > 浏览器 GPS > IPv4 公网 IP** 依次解析；定位结果与手动位置相差超过 15 公里时给出对比卡片供一键切换。公网 IP 只用于向免费 GeoIP 服务查询地点，不写入缓存、不下发到界面、不进入日志。
- **国际化**：界面与 Host 提示语全部在 `locale/*.json`，改文案不用动代码；下拉里的四个选项写明为「跟随系统 / 简体中文 / 繁體中文 / English」。简体文案文件是 `locale/zh-cn.json`（语言码仍是 `zh`，与和风接口的 `lang` 取值一致，文件名只是与 `zh-tw.json` 对称）。中文按字形分流：宿主 locale 是 `zh-TW` / `zh-HK` / `zh-Hant*` 时用繁体，其余中文用简体；`lang` 同时决定和风接口返回的数据语言。
- **性能与配额友好**：按接口分级缓存（实况 5 分钟 / 预报 30–60 分钟 / 天文 6 小时 / 地理与历史 24 小时，受 `cacheMinutes` 上限约束），同键并发请求共享单次网络调用，避免重复计费。

## 目录结构

```
dsh-qweather/                 # 本目录即插件包（@LemonSSH/dsh-qweather）
├── index.js          # Host 半边精简入口（编排层：设置加载、迁移、工具与路由注册）
├── resources/
│   ├── index-part/   # Host 半边模块（Node ESM，index.js 直接 import）
│   │   ├── constants.js   # 接口路径 / action / 缓存时长 / 默认值 / 中文映射表
│   │   ├── errors.js      # QWeatherError
│   │   ├── settings.js    # 设置归一化与必填校验
│   │   ├── auth.js        # JWT (EdDSA/Ed25519) 签名
│   │   ├── request.js     # HTTP 调用、错误映射、按接口缓存
│   │   ├── format.js      # 数值 / 时间 / 文本格式化
│   │   ├── location.js    # 城市检索、坐标纠错、GeoIP 兜底、模糊匹配提示
│   │   ├── fetch.js       # 实况 / 逐时 / 每日 / 预警 / 空气质量取数
│   │   ├── reports.js     # 11 个 action 的文字报告与 runReport
│   │   ├── summary.js     # UI 摘要（天气卡片数据源）
│   │   ├── bot.js         # bot 结构化汇总（/qweather/bot 与 summary action）
│   │   ├── store.js       # 独立设置文件：读出 / 回写的唯一收口，正文受保护（方式内部维护）
│   │   ├── transfer.js    # 设置导入 / 导出：加密文件对、校验、写回与热更新
│   │   ├── texts.js       # Host 上屏提示语的文案表（读 locale/*.json 的 msg / codes 段）
│   │   ├── routes.js      # /qweather/* 同源路由与设置读写
│   │   ├── tool.js        # qweather 工具定义
│   │   ├── update.js      # 在线升级检查（读取 version.json，GitHub 地址转 raw、只读、缓存、可配源）
│   │   └── direct-fetch.js # GeoIP 直连（node http/https，不读 HTTP_PROXY/HTTPS_PROXY）
│   └── client-ui/    # Web UI 半边：运行时 chunk 拆分
│       ├── client-ui.js        # 精简入口（编排层，./client 导出）
│       ├── client.meta.js      # 版本 / URL / 兜底文案
│       ├── client.styles.js    # 全部 CSS
│       ├── client.runtime.js   # 共享状态、数据刷新、定位、语言文案
│       ├── client.format.js    # 数值 / 温度 / 距离格式化
│       ├── client.transfer.js  # 设置导入 / 导出的文件选择与下载
│       ├── client.icons.js     # SVG 天气图标与预警视觉
│       ├── client.chrome.js    # 浮窗骨架（Esc / 拖拽 / 缩放记忆）
│       ├── client.chip.js      # 天气胶囊
│       ├── client.weather.js   # 天气小窗
│       └── client.settings.js  # 设置窗（五个选项卡）
├── test/
│   ├── smoke.mjs             # Host 半边离线冒烟测试
│   └── client-harness.mjs    # 客户端装配冒烟测试（Node 模拟模块加载器）
├── package.json      # 插件清单与 dsh bundle/client 声明
├── dsh-qweather.patch.yml  # DSH bundle 补丁（注册 dsh-qweather 行与默认配置）
├── LICENSE           # MIT 许可证全文
├── locale/
│   ├── zh-cn.json    # 简体中文（源）：meta 插件描述 / ui 界面 / msg Host 提示语 / codes 接口错误码
│   ├── zh-tw.json    # 繁体中文，与 zh-cn 逐键同步；只做字形转换（設置 / 預報 / 緩存），术语与简体保持一致
│   └── en.json       # 英文，同样逐键同步；四段由 test/smoke.mjs 校验键、类型与 {占位符} 一致
├── release/
│   └── latest/
│       └── version.json  # 升级检查用的版本文件（发布时更新 version / releaseUrl / notes）
├── icon.svg
├── update.md         # 更新记录（从 README 迁出的完整历史）
└── README.md         # 本文件
```

### Host 端模块拆分

Host 半边运行在 DSH 的 Node 进程里，`index.js` 直接 `import` 同包内的 ESM 模块（相对路径），
没有客户端那种“单脚本投放”限制。入口只做编排：读取独立设置文件（受保护内容与早期无保护内容都认）、
注册工具与 `/qweather/*` 路由；具体能力按职责住在 `resources/index-part/`。改动流程：编辑对应模块 →
`node test/smoke.mjs` 验证 Host 全表面 → **重启 DSH 生效**（Host 模块已经被 require 进进程，
改文件不会热替换；能热更新的是设置内容，不是代码）。

### client 端模块拆分（DSH 包内 chunk 协议）

Web UI 不再是一个大文件：入口 `resources/client-ui/client-ui.js` 只做编排，功能住在同目录的
`client.<name>.js` 分片里，**由 DSH 客户端模块加载器按需投放**——浏览器在挂载时才发出
`/plugins/@LemonSSH/dsh-qweather/client.<name>.js?rev=…` 请求，逐片注册工厂、惰性物化。
这是加载器官方支持的形态（chunk 是"自包含"脚本：可同步 `require('react')` 等平台模块，
但分片之间不得互相同步 require；跨模块依赖统一由入口装配后注入）。**因此分片必须与入口同目录**
（chunk 路由按入口文件所在目录解析），入口也因此住进了 `resources/client-ui/`。

开发流程：改对应分片 → **bump 主版本**（`package.json` 与 `client.meta.js`；入口的 `CHUNKS_REV`
常量与主版本同步，测试会校验三处一致）——分片 URL 的 revision 跟随入口文件，版本一变页面
就会重新拉取全部分片 → `node test/client-harness.mjs`（模拟加载器验证装配、渲染与版本一致性）
→ 重装 bundle 生效。

## 安装

1. 准备一个[和风天气控制台](https://console.qweather.com/)项目并创建 **JWT 应用**（见下节）；
2. 通过 DSH 的插件管理（`install_bundle`）安装 `dsh-qweather/` 目录，或把该目录放入 DSH 的插件（bundle）目录——包内自带的 `dsh-qweather.patch.yml` 会自动注册 `dsh-qweather` 行，无需手动合并补丁；
3. 重启 DSH（或在支持热激活的环境里等插件自动挂载），输入框下方出现天气胶囊即安装成功；
4. 点击胶囊 →「设置」→「凭据」，填入 API Host / 项目 ID / 凭据 ID / 开发者 ID，并用「选择私钥文件」导入 Ed25519 私钥，保存即可；已有导出文件时也可以在首次使用界面点「导入设置」直接恢复。

也可以在 profile 的 `cordis.patch.yml` 中直接给 `dsh-qweather` 行写 `config`（含 `privateKeyPath` 指向本机 PEM 文件）；从 `dsh-qweather-old` 迁移时该行无需改动，行 id 与字段保持一致。

## 获取和风天气凭据

1. 登录[和风天气控制台](https://console.qweather.com/)，创建项目；
2. 项目内创建 **凭据（Credential）**，凭据类型选择 **JSON Web Token (JWT)**；
3. 本地生成 Ed25519 密钥对（PKCS#8 PEM），把**公钥**上传到凭据，**私钥**留在本机；
4. 记下控制台分配的专属 **API Host**、**项目 ID**、**凭据 ID（kid）** 与 **开发者 ID（以 Q 开头）**。

## 配置项

| 配置项 | 必填 | 默认 | 说明 |
| --- | :---: | --- | --- |
| `apiHost` | ✅ | — | 控制台分配的专属域名，如 `abcxyz.qweatherapi.com`（不带 `https://`） |
| `projectId` | ✅ | — | 项目 ID，作为 JWT 的 `sub` |
| `keyId` | ✅ | — | 凭据 ID，作为 JWT header 的 `kid` |
| `developerId` | ✅ | — | 以 `Q` 开头的开发者 ID，作为 JWT 的 `iss` |
| `privateKey` | ✅* | — | Ed25519 私钥 PEM 全文（可由界面「选择私钥文件」导入） |
| `privateKeyPath` | ✅* | — | 或指向本机 PEM 文件路径（与上一项二选一，仅 YAML 配置） |
| `location` | | 空 | 默认位置：城市名、LocationID 或 `经度,纬度`（如 `116.41,39.92`）；留空则自动定位 |
| `lang` | | `auto` | 界面与数据语言：`auto`（跟随系统）/ `zh`（简体中文，`locale/zh-cn.json`）/ `zh-tw`（繁體中文）/ `en`；宿主 locale 的 `zh-TW`、`zh-HK`、`zh-Hant*` 会归一到 `zh-tw`（bundle 补丁默认 `zh`） |
| `tempUnit` | | `c` | 胶囊与天气窗口的温度显示单位：`c` 摄氏度 / `f` 华氏度（数据始终以摄氏度获取，显示层换算） |
| `iconStyle` | | `line` | 天气图标画法：`line` 线性描边 / `filled` 实心填充 / `duotone` 双色 / `mono` 单色（胶囊与天气窗口共用；在「设置 → 显示」里切换） |
| `cacheMinutes` | | `10` | 缓存上限（分钟），各接口按建议值取更小者 |
| `refreshMinutes` | | `15` | 界面自动刷新间隔，仅接受 10/15/20/30/60，越界就近取 |
| `hourlyHours` | | `24` | 小窗逐小时条数：8 / 12 / 24 |
| `dailyDays` | | `3` | 小窗未来天数（从明天起）：3 / 7 |
| `autoLocate` | | `true` | 关闭后完全不请求 GPS、不查 GeoIP |
| `updateUrl` | | `https://github.com/LemonSSH/dsh-qweather/release/latest/version.json` | 「关于 → 检查更新」读取的 `version.json` 地址；GitHub 页面地址自动转成 raw 文件地址，可改成自建/镜像源 |
| `publicKey` | | — | 仅用于显示 SHA256 指纹与校验密钥对是否配对，可不填 |

缺任意必填项时插件只会显示「未配置」，**不会发出任何请求**。

更新检查只发一个只读请求：读不到文件、文件里没有版本号，或版本号与本地一致，都按「已是最新版本」处理；结果缓存 6 小时，自动检查由浏览器本地时间戳节流（每日首次运行 + 每 12 小时）。

### 设置存储（dsh-qweather-userprofile.yml）

界面保存的设置与凭据不再写进 profile 的 `cordis.patch.yml`，而是存放在与它同目录的独立文件，**正文受保护**：

```
<DSH_PROFILE_DIR>/dsh-qweather-userprofile.yml      # 受保护的设置文件
<DSH_PROFILE_DIR>/dsh-qweather-userprofile.key      # 它的配套文件，首次保存时生成
```

- **保护的目的写在前面**：防止设置被**随意改掉**——手工编辑一个字符、把文件从别的 profile 拷过来、拿旧副本回填，插件都会拒绝读取并给出提示。具体格式与校验方式属于插件内部实现，**不在文件、界面、文档或报错里描述**；
- **边界要诚实**：配套文件与设置文件同目录，同机可读者等于拿到两者，所以这层不针对"能自由读你磁盘的人"；需要口令级保护请自行删除 `.key` 后用「重置设置」重建；
- **修改流程**：界面保存与重置都在 `readStore` → 合并 patch → `writeStore` 这条唯一路径上完成，读出后改内存、回写时自动施加保护，随后原地热更新运行中的设置，无需重启插件；写入是「临时文件 + rename」的原子替换，避免半截文件把设置整体作废；
- **失败即保守**：读不出来时只返回错误文案（「维护」页与 `GET /qweather/settings` 的 `store.error`），**绝不改写、绝不清空**原文件；恢复手段是界面「重置设置」，或用「导入设置」写回一份完整备份；
- **无保护的旧文件**：照常可读，「维护」页会显示"当前仍是明文，保存一次即自动加密"；挂载与只读都不写文件、也不生成配套文件，只有保存才会；
- **唯一来源**：设置只从独立文件读取，代码默认值兜底；行 config（profile 的 `cordis.patch.yml`）不参与任何设置，插件既不读也不写。
- **不在保护范围内**：`privateKeyPath` 指向的外部 PEM 文件不受这层保护影响（建议直接在界面导入私钥文本）；用文件管理器复制出的副本同样是受保护内容，但**升级前留下的明文副本请删掉**——里面是完整的私钥；
- **没有独立目录时只报错**：拿不到 profile 目录时，保存 / 重置 / 导入都直接返回可读提示，**绝不退回写 `cordis.patch.yml` 的行 config**。「维护」页不打印设置文件与配套文件的路径，只有一个**「打开配置目录」**按钮（`POST /qweather/store/open`，Host 侧用系统文件管理器打开该目录：Windows `explorer.exe` / macOS `open` / Linux `xdg-open`），以及一行保护状态说明；没有独立目录时按钮整组隐藏，点击也会返回可读提示。

### 导入 / 导出设置（维护页）

「设置 → 维护」提供一对按钮，用来备份与恢复整套设置（含 Ed25519 私钥）：

- **导出设置**：下载 `dsh-qweather-userprofile.yml` 与 `dsh-qweather-userprofile.key` 两个文件。它们沿用独立设置文件的受保护格式，但用一次性密钥和固定的导出上下文重新保护，因此与来源机器、profile 目录无关；**两个文件要一起保存**，内容可恢复出私钥，请妥善保管。设置没变时再次导出会复用同一对文件（5 分钟内），所以浏览器只保存了其中一个时，再点一次即可拿到配套文件。
- **导入设置**：同时选择这两个文件，插件解密、校验后整体写回当前 profile 的设置文件并立即热更新，无需重启；未出现在导入文件里的字段回到默认值，避免把当前机器上的旧凭据混进恢复结果。
- **兼容现成文件**：导入端依次尝试导出文件的固定上下文、源文件路径上下文（桌面端会带上文件路径）与当前 profile 上下文，因此也能直接导入 profile 里现成的受保护设置文件（`.yml` 与 `.key` 要一起选）；早期无保护的明文设置文件只选 `.yml` 即可。
- **首次使用**：没有任何凭据时，天气小窗只显示「设置」与「导入设置」两个入口，点后者即可直接恢复。
- 导入失败只返回可读提示，不会改动现有设置文件；导入成功会清空签名与接口缓存。

## `qweather` 工具

| action | 返回 |
| --- | --- |
| `summary` | **结构化汇总 JSON**（`qweather.bot.summary.v1`）：地点、实况、今日、逐小时、多日、空气质量、预警与归因；`location` 可覆盖默认位置 |
| `current` | 实时天气（温度、体感、湿度、风、阵风、气压、能见度、降水、紫外线、云量）+ 生效预警摘要 |
| `hourly` | 逐小时预报，`hours` 1–48 |
| `daily` | 每日预报，`days` 1–10，含日出日落与月相 |
| `alerts` | 生效预警详情（类型、等级、颜色、有效期、描述、防御指南） |
| `air` | 空气质量：`scope=now` 实时（优先中国 `cn-mee` AQI）、`hourly` 未来 24 小时、`daily` 未来 3 天 |
| `indices` | 生活指数，`days=3` 取三天，`types` 指定类型 ID |
| `minutely` | 未来两小时分钟级降水（按降水类型合并时段） |
| `astro` | 指定日期日出日落、月升月落与月相 |
| `solar` | 太阳高度角与方位角，`time` 为当地 `HHmm` |
| `lookup` | 地理检索：`kind=city` 城市 / `top` 热门城市 / `poi` 景点或潮汐站 / `nearby` 周边检索（`radius` 1–50 公里） |
| `history` | 时光机：最近 10 天（不含今天）历史天气，仅接受 LocationID |

工具返回整理好的文字报告：**数据侧文案**（天气现象、预警标题与详情、指数名、地点名等）由 `lang` 决定，切到 `zh-tw` 时和风直接返回繁体内容、切到 `en` 时返回英文；**报告骨架与字段标签**（"实况"、"逐小时预报 · N 小时"这类）仍是简体中文，未纳入双语化范围。可直接引用其中数值。`summary` 是唯一的 JSON 输出 action：`text` 是 JSON 字符串，`data` 是同一份对象。

## Bot 调用

外部 bot（脚本、IM 机器人、定时任务等）可以直接调同源接口，不需要经过模型工具：

```bash
# GET：地点作为查询参数（$DSH_WEB_URL 用当前 DSH Web 地址，端口与 GUI 相同）
curl "$DSH_WEB_URL/qweather/bot?location=北京"

# POST：参数放在 JSON 请求体里
curl -X POST "$DSH_WEB_URL/qweather/bot" \
  -H 'content-type: application/json' \
  -d '{"location":"上海"}'
```

- 端口与 DSH Web GUI 相同；未传 `location` 时使用插件配置的默认位置/自动定位；
- 返回 `schema`、`action`、`ok`、`location`、`updatedAt`、`localTime`、`place`、`current`、`today`、`hourly`、`daily`、`air`、`alerts`、`alertSources` 等字段，语言由插件 `lang` 决定；
- 逐小时条数与未来天数跟随「设置 → 显示」里的 `hourlyHours` / `dailyDays`；
- 只接受 `action=summary`；未配置凭据或取数失败时返回 `ok:false` 与 `error` / `missing`，不会返回任何凭据内容；
- 接口与 Web UI 共用缓存（实况 5 分钟、预报 30–60 分钟等），bot 频繁轮询不会按次数放大和风配额。

## 测试

包内自带**离线冒烟测试**，不联网、密钥运行时随机生成：

```bash
node test/smoke.mjs
# smoke ok · 请求数 37
```

覆盖：JWT 结构与 Ed25519 签名验证、11 个文字报告 action 与 `summary` 结构化汇总、缓存命中、坐标纠错、模糊匹配提示、同源路由（摘要 / bot / 设置读写 / 定位 / 语言文件）、设置导出 / 导入回环（含损坏文件、缺失配套文件、现成 profile 文件与明文旧文件）、公钥指纹与密钥对校验、私钥不落盘回读。

## 安全与隐私

- 私钥只出现在 Host 进程内存与独立设置文件里，而设置文件正文**受保护**：手工改一个字符、跨 profile 拷贝都会在读取时被插件拒绝（保护方式属于内部实现，本文档不描述）；`GET /qweather/settings` **永不回读私钥内容**，界面只显示「已导入」与文件路径；
- 保存私钥前 Host 会实际解析一次，非 PKCS#8 Ed25519 PEM 直接拒绝；
- 提供公钥时可一键校验**私钥/公钥是否配对**（SPKI 比较）并显示与控制台一致的 **SHA256 指纹**；
- 「维护」页的一键「重置设置」会清空全部凭据（需连点两次确认）；
- 导出的设置文件同样是受保护的密文，但其中可以恢复出私钥：`.yml` 与 `.key` 要一起保存、一起保密；导入会覆盖当前设置（未在导入文件里的字段回到默认值）；
- 自动定位只问「你在哪」：优先取 IPv6 公网 IP，其次才问 GPS，最后退回 IPv4；GPS 坐标仅用于反查地名，结果不会自动改写你的配置；GeoIP 只用公开的免费服务，失败自动换下一个；**查询本机公网 IP 一律直连**：用 Node 核心 `http/https` 发起请求（`agent: false`），不读取 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY`，也不会被 `NODE_USE_ENV_PROXY` 装配成代理 fetch——否则拿到的是代理出口 IP，不是本机地址；**原始公网 IP 不保留**——从 GeoIP 响应里解析后立即剥离，只把城市与坐标放进缓存与返回载荷，界面只显示「IPv6 定位 / IPv4 定位」；
- `/qweather/bot` 只返回天气数据，不返回任何凭据；接口由 DSH Web 服务器提供，默认仅本机可访问；
- ⚠️ **不要把写入了真实凭据的配置文件提交进仓库**——本包自带的 `dsh-qweather.patch.yml` 只含语言与缓存两个无害字段；从 0.0.2 起凭据与个人设置存放在 profile 目录的 `dsh-qweather-userprofile.yml`（0.0.12 起不再自动迁移行 config，首次界面保存才创建；正文自 0.0.16 起受保护），同目录的 `dsh-qweather-userprofile.key` 是它的配套文件，两者都要保密；**升级前留下的明文副本请删掉**，里面的私钥仍是明文。

## 版本与发布约定

版本号四处同源：`package.json` 的 `version`（`0.0.23+261221` 显示为 `0.0.23.261221`）、`client.meta.js` 的 `PLUGIN_VERSION`、入口 `client-ui.js` 的 `CHUNKS_REV`、Host `resources/index-part/constants.js` 的 `PLUGIN_VERSION`，一致性由 `test/client-harness.mjs` 校验；顶部徽章 `badge/version-<显示版本>` 也随版本一起改。在线升级比较只看前三段语义版本，`+构建号` 与显示用的第四段不参与比较，因此 `0.0.23+261221` 与 `0.0.23.261221` 视为同一版。

- 版本号**只在发版时由维护者手动修改**；日常改动（界面调整、归因位置、文案与样式增删）不自动 bump，改完直接跑 `node test/smoke.mjs` 与 `node test/client-harness.mjs`；
- 只希望浏览器重新拉取 `client.*.js` 分片时，touch 入口 `client-ui.js` 的 mtime 即可——分块 URL 的 revision 跟随入口文件的 mtime/大小，无须为缓存问题动版本号；
- `client.styles.js` 头部「改完本文件后 bump 主版本」一句，指的是**发版时**一并带上样式改动，不是每次改样式都改版号。


## 更新记录

完整历史见 [update.md](update.md)。
