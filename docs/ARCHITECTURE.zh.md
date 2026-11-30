# PaperSearch 架构说明

这份文档写给想了解 PaperSearch 怎么运转、为什么可信，或者想参与改进的人。怎么安装和使用见 [README](../README.zh.md)，接下来做什么见 [路线图](./ROADMAP.zh.md)。

## 设计原则

1. **开放来源优先**：同一个下载命令先试开放获取渠道，拿不到才用机构下载。机构下载是可以单独安装和卸载的扩展，不装也不影响其他功能。
2. **拿到的文件都要核对**：每个 PDF 都核对前几页的 DOI 和题名，对不上的不算成功，单独留给你核查。“浏览器里显示了 PDF”不等于拿到了这篇文章。
3. **账号只在你自己的浏览器里输入**：学校账号密码由你在下载浏览器里输入，程序不读取、不保存密码；API key 存在只有你能读的本机配置文件里，输出和日志里都脱敏。
4. **每次运行都可追溯**：每篇论文试了哪些渠道、各自结果如何、为什么失败，都写进本机的运行记录；`paper-search failures` 按原因汇总。
5. **给 AI 用，也给人用**：所有命令默认输出一份 JSON，进度提示走 stderr，脚本和 AI 都能稳定读取；随包 Skill 教 AI 怎么调用。

## 两个程序

```text
你 / AI 工具（Claude Code、Codex、DeepSeek……）
   │  读随包 Skill，调用 paper-search 命令
   ▼
paper-search（TypeScript，npm 包 papersearch）
   检索、引文、期刊指标、正文片段、下载编排、PDF 核对、运行记录、安装和诊断
   │  需要学校订阅时，作为子进程启动（MCP，标准输入输出）
   ▼
paper-search-school（Python，可选，代码在 school/，用 paper-search school install 安装）
   专用浏览器、经学校所属的学术身份联盟或 OpenAthens 登录学校、出版社网站规则、取 PDF 和补充材料、进度窗口
```

两边只通过一个固定的工具接口通信。机构下载这一侧怎么改，都不会影响检索和开放下载；接口不兼容时，`paper-search doctor` 会直接报告。

## 五项文献能力

| 能力 | 入口 | 说明 |
|---|---|---|
| 检索与核验 | `paper-search search`、`run search_*`、`run get_paper_by_doi` | 20 多个来源并发检索，单个来源失败不影响整体；按 DOI、题名和作者去重。核对 DOI 先查 Crossref，查不到才问其他来源，一次最多核对 100 个 |
| 引文扩展 | `run get_paper_citations`、`run get_paper_references` | 施引文献经 OpenAlex，没有记录时用 Semantic Scholar；参考文献按 Crossref 里出版社登记的清单，保留原序号并标出缺号，没有时再用 OpenAlex、Semantic Scholar |
| 期刊指标 | `paper-search journal-metrics` | 经 EasyScholar 查影响因子、JCR 和中科院分区等 |
| 正文片段 | `run search_semantic_snippets` | 在 Semantic Scholar 的开放获取正文索引里找方法学写法和参数 |
| 下载 | `paper-search download`、`run download_with_fallback`、`run download_batch` | 下面详细说明 |

另有一组管理命令：`setup`、`settings`、`config`、`status`、`doctor`、`diagnostics`、`skills`、`school`、`update`、`uninstall`、`failures`、`smoke`、`tools`。它们负责安装、配置、更新、卸载和诊断，不参与文献任务本身。随包 Skill 写明对应的 PaperSearch 版本，较旧的命令不会覆盖已装的较新 Skill。

## 一次下载怎么走

```text
paper-search download <DOI>
  │
  ├─ 1 来源自带的下载        检索来源本身提供的开放 PDF
  ├─ 2 元数据里的 PDF 地址
  ├─ 3 PubMed Central       经官方渠道按 DOI 找 PMC 全文，再试 Europe PMC
  ├─ 4 Unpaywall            试遍所有开放获取位置
  ├─ 5 出版社接口           用你自己的 Elsevier / Springer key
  ├─ 6 Sci-Hub              默认开启，可按请求关闭
  ├─ 7 机构下载             装了扩展才有：启动 paper-search-school
  │     ├─ 按 DOI 实际跳转到的网站选出版社规则；没有专门规则的网站用通用规则
  │     ├─ 专用浏览器打开文章页 → 出版社的机构登录 → 选你学校所属的联盟和学校
  │     │    （自动选校，学校登录页由你输入账号）
  │     ├─ 遇到 Cloudflare/Turnstile 验证框 → 自动定位并点击 → 网站放行后继续
  │     │    （reCAPTCHA、hCaptcha、滑块等其他验证交给你完成）
  │     ├─ 取正文 PDF；需要时在文章页找补充材料，只收这篇文章的文件
  │     └─ 结果和失败原因原路返回
  └─ 8 arXiv 预印本         前面都没拿到正式发表版时才用，并标明是预印本
  │
  每一层拿到文件都先核对 DOI 和题名：通过就保存并结束，不通过就留待核查、继续下一层
  │
  ▼
stdout 输出一份 JSON：成功与否、文件位置、每一层的尝试记录
```

批量下载（`download_batch`）默认两路同时进行：开放渠道同时查 3 篇，没拿到正文的篇目立即交给机构下载；机构下载默认一次一篇，设置窗口“下载”页的“同时下载”选“并行”时，在同一个下载浏览器里每篇各开一个窗口，按“不同出版社”家数和“同一出版社”篇数同时下载，学校只登录一次；开放渠道拿到正文的篇目要补充材料时，最后再去文章页取。进度窗口里可以跳过一篇或终止整个任务，已经保存的文件都会保留。

## 机构下载这一侧

- **出版社规则从通用到具体分四层**，新差异放在能覆盖它的最通用的一层：
  1. 通用流程（`engine/`）：几乎所有出版社都遵循的步骤，不写任何出版社、平台或学校；
  2. 网站平台（`adapters/platforms/`）：Atypon、Silverchair 等同一套网站系统共有的规则，用这套系统的出版社直接继承；
  3. 出版社（`adapters/<出版社>/`，以及 `publishers/builtin/` 里的配置：域名、DOI 前缀、文章和 PDF 地址模板、登录入口的识别方式）；
  4. 单本期刊：只有它一家特殊时才单独写。
- **联盟层**（`federations/`）与出版社四层并列：每个学术身份联盟一份数据（在出版社选联盟页上的写法、联盟自己的选校页、成员名单），出版社规则不写联盟名称，只问“这个选项是不是本联盟”。查学校、保存学校和几所学校的切换在旁边的 `schools/`（联盟和学校分开，2026-11-17 用户定）。目前支持中国内地和澳门（CARSI）、香港（HKAF）、新加坡（SGAF）、日本（GakuNin）、韩国（KAFE）、马来西亚（SIFULAN）、印度（INFED）、土耳其（YETKİM）、斯里兰卡（LIAF）、孟加拉（TIGERfed）、巴基斯坦（PKIFED）、阿曼（OMREN）、中国内地科研机构（CSTCloud）、沙特阿拉伯（Maeen）、塞浦路斯（CyNet）、以色列（IUCC）、伊朗（IRFED）、阿塞拜疆（AzScienceNet）、英国（UK federation）、爱尔兰（Edugate）、法国（RENATER）、荷兰（SURFconext）、比利时（Belnet）、卢森堡（eduID Luxembourg）、北欧、中欧、南欧和东欧各国，以及美洲、大洋洲和非洲各国（各联盟见 [学术联盟支持表](../skills/paper-search/references/federation-support.md)）的学术身份联盟，以及只经 OpenAthens 登录的学校。配置时用户只说学校名，程序在联盟的学校名单里查出这所学校和它所属的联盟，查不准时请你确认一次。
- **浏览器**：默认用你电脑上的 Google Chrome（下载用单独的浏览器资料，不动日常用的 Chrome），macOS 上可改用 ego lite。登录状态保存在本机，下次下载直接复用。
- **验证框自动交互**：在文章页和 PDF 获取过程中自动定位、点击 Cloudflare/Turnstile 验证框，网站放行后继续下载。每次验证等待最多尝试 3 次，两次至少间隔 3 秒；自动阶段结束后仍未放行时提示人工接管，沿用原等待时限。reCAPTCHA、hCaptcha、DataDome、GeeTest、阿里云等其他验证程序只识别、不操作，直接请你完成；认不出的页面停住一段时间、页面上又有可点的控件时，也会提醒你去看一眼。
- **等待和限速**：停在学校登录页最多等 3 分钟；你在登录页上输入或点击时暂停计时，最后一次操作后超过这个时长没有新操作就结束，误触不会让下载一直卡住；停在其他页面默认 1 分钟就结束这一篇，浏览器某一步卡死会被中断；每家出版社每小时最多下载的篇数可以设置，这一小时从这家出版社打开的第一篇算起，满了等到这一小时结束、计数清零再继续；达到上限而暂停时，进度窗口写明在等哪家出版社、几点继续，暂停期间每 10 分钟在下载浏览器里重新打开上一篇的文章页，出版社的机构登录不因闲置失效；上限旁的小开关“马上生效”（默认关）打开后，暂停期间调高上限或改为不限，10 秒内就接着下。这些都能在进度窗口的齿轮里调整。出版社的院校列表里没有你的学校时立即结束；同一批里这家出版社后面的文章仍会打开、能直接取得的 PDF 照常取得，只是不再等登录。
- **学校登录中途失效**：批量下载中，一家出版社前面的篇目经学校登录下到了、之后有一篇停在学校自己的登录页、没有完成登录时（跳转卡住、网络慢、人机验证等没到学校登录页的不算），这家出版社剩下的篇目先暂停，其他出版社照常下载；进度窗口在进度旁显示“已暂停 N 篇”，随时可以点“登录并继续”重新登录学校，其他篇目都完成后整批一直等你点“登录并继续”或“终止”。终止或中途退出后，对 AI 说“接着下”：按上一批的运行记录只补没下到的正文和补充材料，放回原来那批的文件夹。
- **机构搜索**：出版社按一个校名搜不到时，程序会尝试学校的其他名称；只有结果稳定且确认没有本校时，才报告列表中没有本校。出版社只列出以专名命名的本校校区时，留给用户选择。
- **失败分类**：没权限、要你处理、外部原因、待适配、原因不明五类，每种原因一个固定说法；没权限附依据（例如页面上的原话），不把“没登录”说成“没权限”。没权限的批量最后换下一所学校再试，原因不明的最后再试一次。

各出版社的支持情况见 [出版社支持表](../skills/paper-search/references/publisher-support.md)。

## 数据放在哪里

| 内容 | 位置 |
|---|---|
| 下载的论文 | 你指定的目录里每次下载新建的 `<年月日-时分秒>_PaperSearchDownload` 文件夹：PDF 直接放在里面；取到了补充材料的论文单独一个文件夹，正文和 `supplements/` 在其中 |
| 配置和 API key | `~/.config/paper-search-cli/config.json`（权限 `0600`） |
| 运行记录 | `~/.local/share/paper-search-cli/runs/`：每次运行一个目录，含出过问题篇目的诊断记录和截图；保留 30 天 |
| 机构下载的学校设置和登录状态 | `~/.local/share/paper-search-cli/school/` |

都只在你的电脑上，不上传到任何地方。

## 代码地图

```text
src/
├── cli.ts              命令入口：解析参数、分发命令、输出 JSON
├── core/               工具清单、参数校验、工具路由
├── capabilities/       五项文献能力，下载（PDF、补充材料）在 download/
├── platforms/          每个检索来源一个 Searcher
├── registry/           检索来源的登记表和创建方式
├── infrastructure/     HTTP、缓存、限流、PDF 下载与核对、运行记录、学校订阅下载后端的客户端（school/）
├── management/         setup、doctor、skills、carsi 安装等管理功能
└── config/、models/    配置和统一的论文数据模型
school/paper_search_school/
├── server.py           对 paper-search 提供的工具接口
├── engine/             一篇论文的完整下载流程、等待、补充材料
├── browser/            浏览器启动、登录状态保存、验证识别与点击、卡死保护
├── publishers/         出版社配置（builtin/*.json）和通用网站规则
├── adapters/           出版社适配器
├── federations/        学术身份联盟：各联盟数据按大洲分（data/<大洲>/*.json）、CARSI 成员名单
├── schools/            学校：按校名查找、存进配置、存几所学校和切换
├── progress_capsule.py 进度胶囊（页面在 assets/capsule.html）
└── capsule_window.py   胶囊在 Mac/Windows 上的窗口：位置、屏幕、拖动
skills/paper-search/    随包 Skill 和参考文件
tests/、school/tests/    两侧的自动化测试
```

## 怎么扩展

- **加一个检索来源**：在 `src/platforms/` 新增一个 Searcher（继承 `PaperSource`），在 `src/registry/` 的登记表里登记名称、别名、所需配置和能力，再补测试。
- **加一家出版社**：按 [school/CONTRIBUTING.md](../school/CONTRIBUTING.md) 新增出版社配置，必要时写适配器；验证框识别与自动点击复用通用浏览器模块，学校从配置读取。
- **加一条下载渠道**：实现一个下载层（`DownloadTier`），插到下载顺序里的合适位置；它拿到的文件同样要过身份核对。

## 稳定接口

写脚本或接入其他工具时可以依赖这些，改动会在发布说明里写明：

- `paper-search tools --pretty` 列出的工具名和参数；
- 命令输出的 JSON 结构，包括下载结果里每一层的尝试记录；
- stdout 只有一份最终 JSON，进度提示只在 stderr。
