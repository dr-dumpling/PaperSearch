# PaperSearch 使用说明

安装、API key 和机构下载的配置见 [README](../README.md)。下面的命令也可以在终端或脚本里直接运行，输出默认是 JSON。

## 命令示例

```bash
# 检索论文（不需要任何 key 的来源组合）
paper-search search "machine learning clinical prediction" --sources no-key --max-results 5 --pretty

# 指定一个来源，例如 PubMed
paper-search search "SGLT2 inhibitor heart failure" --platform pubmed --max-results 10 --pretty

# 核验一个 DOI
paper-search run get_paper_by_doi --arg doi="10.1038/nature12373" --pretty

# 施引文献；参考文献把 get_paper_citations 换成 get_paper_references
paper-search run get_paper_citations --arg doi="10.1038/nature12373" --pretty

# 期刊影响因子和分区（需要 EasyScholar key）
paper-search journal-metrics "Nature" "BMJ" --pretty

# 在正文里找 Methods 写法（要 Sciverse 或 Semantic Scholar 的 key，推荐 Sciverse）
paper-search run search_snippets --arg query="propensity score matching" --arg limit=3 --pretty

# 下载一篇
paper-search download "<DOI>" --platform crossref

# 批量下载 PDF 和补充材料（content 可写 pdf、supplements，或两样都写；不写只下 PDF）
paper-search run download_batch --json-args '{"items":[{"doi":"<DOI-1>"},{"doi":"<DOI-2>"}],"content":"pdf,supplements"}'

# 没下到的篇目和原因
paper-search failures --format text

# Zotero：现在能不能读写（Zotero 没开时，open 替你打开）
paper-search zotero --format text
paper-search zotero open

# Zotero 某个分类里缺 PDF 的条目，连同它们的 DOI
paper-search run zotero_items --json-args '{"collection":"SGLT2 心衰","missingPdf":true}'

# 把一个下载文件夹存进 Zotero：先 dryRun 只列出要做的，去掉 dryRun 才写入
paper-search run zotero_save --json-args '{"folder":"<下载文件夹>","collection":"SGLT2 心衰","dryRun":true}'
```

## 工作方式

```text
用户的文献请求
│
├─ 找论文、核验 DOI/PMID → paper-search search（Crossref、PubMed、OpenAlex 等）
│    └─ 确认条目、需要全文 → 转到下面的“下载”
├─ 查施引文献、参考文献 → paper-search run get_paper_citations / get_paper_references
├─ 查影响因子、分区 → paper-search journal-metrics（需要 EasyScholar key）
├─ 找 Methods 写法、参数 → paper-search run search_snippets（要 Sciverse 或 Semantic Scholar 的 key）
├─ 存进 Zotero、找缺 PDF 的条目 → paper-search zotero / run zotero_*（本机的 Zotero）
│
└─ 下载正文、补充材料 → paper-search download / run download_with_fallback / run download_batch
     同一个下载命令，按顺序尝试：
     ├─ ① 开放下载（默认就有）：来源自带的下载、PMC、Unpaywall、DOI 指向的记录页、出版社接口
     ├─ ② Sci-Hub 兜底（默认开启，可关闭；只查 2021 年及以前发表的论文）
     ├─ ③ 机构下载（桌面扩展）：浏览器经学校所属的学术身份联盟或 OpenAthens 登录你的学校，在出版社网站取 PDF 和补充材料
     ├─ ④ arXiv 预印本：前面都没拿到正式发表版时才用，并标明是预印本
     ├─ 每一步拿到文件都核对首页的 DOI 和题名；通过就保存，后面的步骤不再试
     └─ 都没拿到 → paper-search failures 说明原因
```

### 两种下载方式

|  | 开放下载（默认） | 机构下载（桌面扩展） |
|---|---|---|
| 能不能直接用 | 装好就能用 | 要另外安装：`paper-search school install` |
| 能拿到什么 | 开放获取的正文 | 你的学校订阅的正文；有规则的出版社还能取补充材料 |
| 怎么拿 | 程序直接下载，通常几秒，不用登录：来源自带的下载、元数据里的 PDF 地址、PubMed Central、Unpaywall、DOI 指向的记录页（Zenodo、各大学机构仓储等）、出版社接口（你自己的 Elsevier/Springer key）；最后是默认开启的 Sci-Hub 兜底（只查 2021 年及以前发表的论文） | 打开 Chrome，经学校所属的学术身份联盟或 OpenAthens 登录你的学校，在出版社网站上取 PDF |
| 你要做的事 | 无 | 在浏览器里登录学校；程序自动过验证，需要人工接管时再按提示操作 |

两种方式用同一个下载命令：先试开放下载，拿不到时，装了桌面扩展才继续用学校权限。

- 几十到几百篇用一次 `download_batch`：每篇先试开放渠道，没拿到正文的随即用机构下载，两者同时进行，学校登录在开始后几秒就会提示。结束后 `paper-search failures` 把没下到的篇目分成五类：没权限（附页面原话等依据）、要你处理（登录、验证、等待等）、外部原因（网站、学校或网络的问题）、待适配（PaperSearch 的规则还没覆盖，附截图位置）、原因不明。
- 机构下载默认一次一篇。在设置窗口“下载”页把“同时下载”改为“并行”，再设“不同出版社”家数和“同一出版社”篇数，就在同一个下载浏览器里每篇开一个窗口同时下载，学校只登录一次。
- 批量中途停了或被中断，对 AI 说“接着下”：按上一批的运行记录只补没下到的正文和补充材料，放回原来那批的文件夹。
- arXiv 论文先找正式发表版，都没拿到才下载预印本；结果里写 `version: "preprint"`，已知时附正式版 DOI。
- 不想用 Sci-Hub 时，在 `download_with_fallback` / `download_batch` 里设 `"useSciHub": false`。2022 年及以后发表的论文本来就不查 Sci-Hub（它此后没有再收录新论文）。
- 每个 PDF 都核对首页的 DOI 和题名；对不上的不算成功，单独留待核查。

### 下载结果

每次下载在下载目录里新建一个 `<年月日-时分秒>_PaperSearchDownload` 文件夹，这次的论文都在里面：PDF 直接放在这个文件夹里；取到了补充材料的论文单独一个文件夹，正文和该篇的 `supplements/`（保留原文件名）在其中，没取到补充材料的仍是平铺的 PDF。正文按“期刊缩写_年月_标题”命名（年月是文章首次发表的年月），同名的 PDF 自动加一段短编号，不会互相覆盖；两篇论文名字相同时，后一篇的文件夹名后加 `_2`。出过问题或需要核查的论文，诊断记录和截图不放在下载文件夹里，放在 PaperSearch 自己的运行记录里（`~/.local/share/paper-search-cli/runs/`，30 天后自动删除），查问题时用；里面可能带登录信息，不要发给别人。缺少期刊或年份时写“未知期刊”“未知年份”。单篇下载返回的 JSON 里写着每个文件的实际位置。

批量下载可以用 `folderName` 给这一批命名，文件夹直接用这个名字，不再加时间。批量文件夹里另有 `_run/`：这一批的下载请求（`batch-args.json`）、进度记录（`batch.log`）、每次运行（含“接着下”）的记录，以及每篇结果的清单 `article_index.csv`（PDF、来源、补充材料、失败原因、所在文件夹；下载中每 25 篇更新一次，可直接用 Excel 打开）。

## 检索来源

按学科检索时（`--sources <学科>`，用 AI 检索时它按问题自动选），各学科查这些来源：

| 学科 | `--sources` | 查哪些来源 |
|---|---|---|
| 医学、生命科学 | `medicine` | PubMed、Europe PMC、PubMed Central、OpenAlex、Crossref |
| 计算机、人工智能 | `cs` | OpenAlex、arXiv、OpenReview、ACM、Crossref、Semantic Scholar* |
| 工程 | `engineering` | OpenAlex、Crossref、OSTI、arXiv、engrXiv、TechRxiv、DOAJ、IEEE Xplore* |
| 物理 | `physics` | arXiv、OpenAlex、Crossref、OSTI |
| 数学 | `math` | arXiv、OpenAlex、Crossref |
| 化学、材料 | `chemistry` | OpenAlex、Crossref、ChemRxiv、OSTI、DOAJ |
| 经济、金融、管理 | `economics` | EconBiz、SSRN、NBER、OpenAlex、arXiv、Crossref |
| 社科、心理、法学 | `social` | OpenAlex、Crossref、OSF 预印本、SSRN、DOAJ |
| 教育 | `education` | ERIC、EdArXiv、OpenAlex、Crossref、DOAJ |
| 人文（历史、哲学、艺术、文学） | `humanities` | OpenAlex、Crossref、HAL、DOAJ、CORE |
| 跨学科或不确定 | `general` | Crossref、OpenAlex、CORE、OpenAIRE、DOAJ、Semantic Scholar* |

带 * 的要配 key，没配时不查。

| 类别 | 来源 | 需要的 API key |
|---|---|---|
| 综合学术元数据 | Crossref、OpenAlex、CORE、OpenAIRE、DOAJ、Semantic Scholar、Google Scholar | 不需要（OpenAlex 不配 key 每天约 100 次，免费 key 是 10 倍；Semantic Scholar 不配 key 基本查不了，正文片段检索也要 key） |
| 生物医学 | PubMed、PubMed Central、Europe PMC | 不需要（PubMed key 可提高限额） |
| 工程、物理、化学 | OSTI、arXiv、engrXiv、TechRxiv、ChemRxiv；IEEE Xplore | 不需要；IEEE 要 key |
| 计算机 | arXiv、OpenReview、ACM、DBLP、USENIX、IACR ePrint | 不需要 |
| 经济、金融、管理 | EconBiz、SSRN、NBER | 不需要 |
| 社科、心理、法学、教育 | ERIC、OSF 预印本（SocArXiv、PsyArXiv、EdArXiv、LawArXiv） | 不需要 |
| 人文与开放存档 | HAL、DOAJ、CORE | 不需要 |
| 其他预印本 | bioRxiv、medRxiv、Preprints.org、Research Square | 不需要 |
| 出版社和引文库 | ScienceDirect、Scopus、Springer Nature、IEEE Xplore、Web of Science | 需要各自的 key（ScienceDirect、Scopus 共用 Elsevier key） |
| 只按 DOI 查 | Unpaywall | 填邮箱 |
| 期刊指标 | EasyScholar | 需要 |

- 按学科检索：`--sources engineering` 查工程类的来源，其他学科是 `general`、`medicine`、`cs`、`physics`、`math`、`chemistry`、`economics`、`social`、`education`、`humanities`。用 AI 检索时，它按你的问题选学科。
- SSRN、NBER、engrXiv、TechRxiv、ChemRxiv、Preprints.org、Research Square 和 ACM 经 Crossref 按出版方查，有标题、作者、摘要，按相关度排序。
- 不需要 key 的来源已经收录了各大出版社的论文；配了 key，多的是出版社自己的检索入口。
- 单个来源用 `--platform`，多个用 `--sources a,b,c`；`--sources no-key` 是不需要任何 key 的组合（Crossref、PubMed、Europe PMC、arXiv、OpenReview）。
- 每次检索先说合并重复后共多少篇，再逐个来源说明命中多少、取的是哪些（默认按相关度取最靠前的，OSTI 只能取最新的）；没查成的来源列出原因（被限速、超时等）；还有更多结果时说明每个来源先取了多少篇。没配 key 的来源不在汇报里提。
- 要最新的或被引最多的，加 `--sort-by date` 或 `--sort-by citations`（用 AI 检索时直接说“要最新的”即可）；不支持这种排序的来源照常按相关度取，汇报里会写明。
- Google Scholar、DBLP 常出验证页（USENIX 经 DBLP 查），不在 `--sources all` 里；需要时用 `--platform googlescholar`、`--platform dblp`。
- 多个来源返回同一篇论文时按 DOI 合并；arXiv 预印本和正式发表版有明确 DOI 关联时，保留正式发表记录。
- Sci-Hub 不是检索来源，只在下载时按 DOI 兜底。

## Agent Skill

Skill 随 npm 包发布（`skills/paper-search/`），全英文，开头有整体逻辑图，按需读这些参考文件：功能路由与开放下载的各个渠道、命令约定、检索来源与学科组合、配置（“请开始配置”）、管理命令、机构下载的安装和使用、[出版社支持表](../skills/paper-search/references/publisher-support.md)、[学术联盟支持表](../skills/paper-search/references/federation-support.md)、Zotero、排障。它只告诉 AI 怎么调用 `paper-search`，不保存 key、Cookie 或账号。

单独安装 Skill（需要 Node.js 22 或以上），运行后选你用的 AI 工具：

```bash
npx skills add dr-dumpling/PaperSearch -g
```

第一次用时，AI 发现还没装 `paper-search` 命令，会先问你，同意后再装。

不经过 AI、自己在终端把命令和 Skill 一起装好，一行即可（以 Claude Code 为例）：

```bash
npm install -g papersearch && paper-search skills update --targets claude
```

```bash
paper-search skills status --pretty
paper-search skills update
```

不写 `--targets` 时只检查、更新已经装了 Skill 的位置，不会在别处多装一份。`--targets` 可选 `codex`、`claude`、`cursor`、`gemini`、`antigravity`、`agents`（共享目录 `~/.agents/skills/`）。其他读取 Skill 文件夹的 AI 工具，把随包 Skill 复制到它的 Skill 目录即可：`npm root -g` 可查看全局 npm 目录，随包 Skill 位于其下的 `papersearch/skills/paper-search/`；复制时保留完整文件夹及 `references/`，更新时从新版本复制。安装后新开 AI 会话即可使用。

- `--targets all` 会同步到所有内置位置。更新会覆盖包里管理的文件，旧版装进来、新版已不再用的文件移到 `skill-backups` 备份文件夹，保留你在 Skill 目录里自己加的文件。
- 升级 PaperSearch 后第一次运行时，装过的 Skill 会自动更新，被替换的旧文件备份在 `~/.local/share/paper-search-cli/skill-backups/`。不想自动更新：`paper-search config set PAPER_SEARCH_SKILL_AUTO_UPDATE false`。装的 Skill 比命令行程序新时（例如先从 GitHub 装了新版 Skill），不会被换回旧版，命令行每天提示一次运行 `npm install -g papersearch@latest`。
- 装了桌面扩展的，升级后第一次用到它时，扩展也会先自动更新（终端里有一行说明），再接着下载。不想自动更新：`paper-search config set PAPER_SEARCH_SCHOOL_AUTO_UPDATE false`，之后自己运行 `paper-search school update`。
- `paper-search doctor` 显示内置安装目标中的 Skill 位置和版本状态。

## 全部命令

| 命令 | 用途 |
|---|---|
| `paper-search search` | 检索论文元数据 |
| `paper-search journal-metrics` | 期刊指标（EasyScholar） |
| `paper-search download` | 下载已核验论文的 PDF |
| `paper-search cnki` | 在知网检索、下载中文文献（`cnki search`、`cnki download`；需装桌面扩展） |
| `paper-search run <工具>` | 精确调用某个工具，参数用 `--arg` 或 `--json-args` |
| `paper-search failures` | 汇总下载失败的原因 |
| `paper-search runs` | 最近的下载运行；`paper-search runs show latest --format text` 逐篇列出每一步的结果和用时，正在进行的批量显示已完成几篇 |
| `paper-search update check` | 检查是否有新版本 |
| `paper-search update install` | 更新到新版本（也可以在设置窗口“关于”页点“更新到”，一次更新全部组件） |
| `paper-search update notes` | 每个版本改了什么，一版一句（`--since 0.8.2` 列出某版之后的；`0.8.3 --full` 看那一版的完整说明）；设置窗口“关于”页检查更新后的“更新内容”也是这些 |
| `paper-search school` | 桌面扩展（学校订阅下载、补充材料、进度胶囊和设置窗口）的安装、状态、更新、卸载 |
| `paper-search zotero` | 本机 Zotero 能不能读写；`open` 替你打开 Zotero，`allow` 请求写入授权。读写文献库用 `paper-search run` 调 `zotero_items`、`zotero_item`、`zotero_duplicates`、`zotero_export`、`zotero_save`、`zotero_edit` |
| `paper-search setup` / `config` | 配置 key、Skill 和扩展 |
| `paper-search settings` | 打开设置窗口：下载文件夹、等待和提醒、API key、Zotero（需装桌面扩展） |
| `paper-search uninstall` | 卸载：先列出要删的内容（桌面扩展和学校登录状态、运行记录、配置和 API key、各 AI 工具里的 Skill），确认后一次删完；下载的论文不动；`--dry-run` 只列出不删 |
| `paper-search doctor` | 健康检查：配置、可用功能、Skill 和扩展的状态、联网方式（直连还是经代理） |
| `paper-search status` | 各检索来源能不能用；`--validate` 实际测试已填的 key |
| `paper-search diagnostics` | 各项功能需要哪些 key 和设置、哪些已经填好 |
| `paper-search skills` | Skill 的状态、差异和更新 |
| `paper-search smoke` | 离线或真实的自检 |
| `paper-search tools` | 列出所有工具名和参数 |

命令默认输出 JSON，`--pretty` 排版，`--format text` 输出给人看的报告。完整命令见 `paper-search tools --pretty` 或 [命令约定](../skills/paper-search/references/cli-contract.md)；某个命令的写法和全部参数：`paper-search <命令> --help`（或 `paper-search help <命令>`）。

## 其他设置

用 `paper-search config set <设置项> <值>` 修改，或运行 `paper-search setup <设置项>`。

| 设置项 | 作用 | 默认 |
|---|---|---|
| `DEFAULT_DOWNLOAD_PATH` | 下载的论文默认存放的文件夹 | 系统“下载”文件夹里的 `PaperSearch`（Mac 上是 `~/Downloads/PaperSearch`，Windows 上是 `C:\Users\<用户名>\Downloads\PaperSearch`）；也可以在设置窗口的“下载”页改 |
| `PAPER_SEARCH_UNPAYWALL_EMAIL`、`CROSSREF_MAILTO` | Unpaywall 按 DOI 找开放获取 PDF、Crossref 优先通道要用的联系邮箱 | `paper-search setup` 留空时自动生成；也可以在设置窗口填 |
| `HTTP_PROXY`、`HTTPS_PROXY` | 检索和开放下载走的代理；环境变量 `NO_PROXY` 里列出的网站直接连接。学校订阅下载的浏览器用系统代理 | 不设置 |
| `GOOGLE_SCHOLAR_PROXY_URL` | Google Scholar 的出口代理；直连反复被拦时，用有授权的代理 | 不设置 |
| `PAPER_SEARCH_SKILL_AUTO_UPDATE` | 设为 `false` 时，升级后不再自动更新已安装的 Skill | 开启 |
| `PAPER_SEARCH_SCHOOL_AUTO_UPDATE` | 设为 `false` 时，升级后不再自动更新桌面扩展，改为自己运行 `paper-search school update` | 开启 |
| `PAPER_SEARCH_UPDATE_NOTIFY` | 设为 `false` 时，不再提示有新版本 | 开启 |
| `PAPER_SEARCH_MIRROR` | 安装和更新从哪里下载：`auto` 先测速，用官方源和国内镜像里更快的；`official` 只用官方源；`china` 国内镜像优先。你给 npm、uv、pip 设过的源照用 | `auto` |
| `PAPER_SEARCH_SCHOOL_DECLINED` | 设为 `true` 时，AI 不再主动建议安装桌面扩展（你说过不装时它会自己设上）；你要装时直接说即可 | 未设置 |
| `PAPER_SEARCH_SCHOOL_ENABLED` | 学校订阅下载的开关 | `paper-search school install` 自动设置 |
| `PAPER_SEARCH_ZOTERO_SUPPLEMENTS` | 设为 `false` 时，存进 Zotero 不带补充材料 | 开启；也可以在设置窗口的 Zotero 页改 |
| `PAPER_SEARCH_ZOTERO_METRICS` | 设为 `true` 时，存进 Zotero 时写入期刊的影响因子、分区和被引次数（只填空着的字段）；分区用哪一种：`PAPER_SEARCH_ZOTERO_ZONE`（`jcr`、`cas_upgraded`、`cas_base`、`xr`，默认 `jcr`）；写到哪个字段：`PAPER_SEARCH_ZOTERO_IMPACT_FIELD`、`PAPER_SEARCH_ZOTERO_ZONE_FIELD`、`PAPER_SEARCH_ZOTERO_CITATIONS_FIELD`（`libraryCatalog`、`callNumber`、`archive`、`archiveLocation`、`rights`、`extra`，默认依次是 `libraryCatalog`、`callNumber`、`archiveLocation`） | 关闭；也可以在设置窗口的 Zotero 页改 |

## 排障

| 问题 | 怎么办 |
|---|---|
| 找不到 `paper-search` 命令 | `npm install -g papersearch` 重新安装 |
| 安装时报 `EEXIST`，或从旧包 `paper-search-cli` 换过来 | 先 `npm uninstall -g paper-search-cli`，再装 `papersearch`；配置、Skill、学校登录和下载记录都会保留 |
| 某个功能不能用 | `paper-search doctor --format text` 看缺什么，再 `paper-search setup` 配置 |
| Zotero 读不到或存不进去 | `paper-search zotero --format text` 会说缺哪一步：打开 Zotero、在 Zotero 的“设置 → 高级”里勾选项、升级到 Zotero 10，或在 Zotero 的弹窗里选“始终允许” |
| 学校订阅的文章下载不到 | `paper-search school status --format text` 看桌面扩展是否装好；`paper-search failures --format text` 看每篇的原因 |
| 来源限流 | 减小 `--max-results`、配置对应 key，或换来源 |
| Google Scholar 出验证页 | 等一会儿再试，或改用 `--sources no-key` |
| AI 读到的 Skill 是旧的 | `paper-search skills status --pretty`，再 `paper-search skills update`；新开一个 AI 会话 |
| 先登录学校、或试一下能不能登录 | `paper-search school login --doi <学校订阅的一篇文章的 DOI>`：弹出下载用的浏览器，在学校登录页登录即可 |
| 更新或卸载桌面扩展 | `paper-search school update`；`paper-search school uninstall` |
| 卸载 PaperSearch | `paper-search uninstall`，确认后再运行 `npm uninstall -g papersearch` |
| Windows 的 PowerShell 拦住 `npm` | 改用 `npm.cmd`，或在命令提示符里运行 |
| 安装或更新很慢、卡住 | `paper-search config set PAPER_SEARCH_MIRROR china` 后再装；AI 安装命令行程序时也会先比较 npm 官方源和国内镜像 npmmirror，用快的 |
| 想反馈下载失败 | 用 Issue 里的“下载失败”模板，写明版本、系统、网站和 DOI；`paper-search failures --export ./failure-report.zip` 可以导出失败记录，附上前先检查包里的 `summary.md` 和截图有没有个人信息 |
| 怎么升级 | `npm install -g papersearch@latest`；升级后第一次运行时，装过的 Skill 会自动更新 |
