<p align="center">
  <img src="assets/logo/logo.svg" width="80" alt="PaperSearch 图标">
</p>

<h1 align="center">PaperSearch</h1>

<p align="center"><b>轻量、全自动的 AI 文献全能工具</b><br>
从找文献、查期刊到下载全文、存进 Zotero，一句话交给 AI，后台自动完成。</p>

<p align="center">简体中文 | <a href="README.en.md">English</a> | <a href="README.zh-Hant.md">繁體中文</a> | <a href="README.ja.md">日本語</a> | <a href="README.ko.md">한국어</a> | <a href="README.fr.md">Français</a></p>

<p align="center">
  <a href="https://www.npmjs.com/package/papersearch"><img src="https://badgen.net/npm/v/papersearch?style=flat" alt="npm"></a>
  <a href="https://nodejs.org/"><img src="https://badgen.net/npm/node/papersearch?style=flat" alt="Node.js 版本要求"></a>
  <a href="#1-桌面扩展"><img src="https://img.shields.io/badge/school%20login-eduGAIN%20%2B%20OpenAthens-7284CE?style=flat-square" alt="学校订阅下载：eduGAIN 中的学术身份联盟和 OpenAthens"></a>
  <a href="docs/guide.zh.md#agent-skill"><img src="https://img.shields.io/badge/Agent%20Skill-bundled-D97757?style=flat-square" alt="随包 Agent Skill"></a>
  <a href="#快速开始"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-555555?style=flat-square" alt="支持 macOS 和 Windows"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-2F9E44?style=flat-square" alt="AGPL-3.0 许可证"></a>
</p>

<p align="center">
  <a href="#演示视频">演示视频</a> · <a href="#快速开始">快速开始</a> · <a href="#1-桌面扩展">桌面扩展</a> · <a href="#2-api-key">API key</a> · <a href="#3-zotero">Zotero</a> · <a href="docs/guide.zh.md">使用说明</a> · <a href="docs/ARCHITECTURE.md">架构说明</a> · <a href="docs/ROADMAP.md">路线图</a> · <a href="https://github.com/dr-dumpling/PaperSearch/issues/new/choose">反馈问题</a>
</p>

PaperSearch 提供 `paper-search` 命令和一份随包 Skill。装好后，Claude Code、Codex、DeepSeek、GLM、Kimi Code、Qwen Code、CodeBuddy 等支持本机命令调用的 AI 工具，就能替你：

- **检索论文**：可查 PubMed、OpenAlex、Crossref、arXiv、SSRN、ERIC 等近 30 个不用 key 的数据源，按学科（医学、工程、经济、社科、教育、人文等，见[各学科查哪些来源](docs/guide.zh.md#检索来源)）选来源，可要最相关、最新或被引最多的，按 DOI 合并重复，核对 DOI。找中文文献时也查知网（可组合多个条件、限定年份、只要博士或硕士论文）。
  <br><img src="assets/images/06-search-flow.png" width="800" alt="按学科检索：你的问题 → AI 选学科组 → 同时检索这一组的来源（每组都有 OpenAlex 和 Crossref）→ 按 DOI 合并重复 → 总数和每个来源的命中数；要查全时再加跨学科组">
  <details><summary>展开看 11 个学科组的来源</summary><img src="assets/images/06-search-groups.png" width="460" alt="11 个学科组及其来源：医学、计算机、工程、物理、数学、化学、经济、社会科学、教育、人文和跨学科；每组都有 OpenAlex 和 Crossref，* 为需要 key 的来源"></details>
- **搜正文片段**：按问题找论文正文里的原文段落（方法、参数、结果），附出处。来自 Sciverse 或 Semantic Scholar，覆盖全学科，填其中一个 key 即可（推荐 Sciverse）。
- **查期刊 IF 与分区**：利用 EasyScholar，查找 JCR 影响因子、JCR 分区、中科院分区和新锐分区。
- **查引文和参考文献**：顺着一篇论文，找出引用它的研究和它引用的文献。
- **下载全文 PDF 和补充材料**：
  - OA 文章：直接下载。
  - 非 OA 文章：通过“[学校订阅下载](#1-桌面扩展)”（推荐）或 [API key](#2-api-key) 配置。
  - 知网文献：经学校订阅下载 PDF（需要[桌面扩展](#1-桌面扩展)）。使用前请阅读[使用声明](#使用声明)。
- **存进 Zotero**：把下好的论文连同补充材料存进你电脑上的 Zotero，存之前先查库、不重复存；也能找出缺 PDF 的条目下载补上、整理标签和分类、导出参考文献。不用装插件、不登录账号，全在本机完成。

<p align="center"><img src="assets/images/01-overview.png" width="840" alt="PaperSearch 能做的事：检索论文、搜正文片段、查期刊 IF 与分区、查引文和参考文献、下载全文和补充材料、存进 Zotero"></p>

## 演示视频



https://github.com/user-attachments/assets/a46ac20f-7138-48ba-b28e-6d6c06110bba


## 快速开始

### 1. 安装

把这句话发给你的 AI 工具（Claude Code、Codex、DeepSeek、GLM、Kimi Code、Qwen Code、CodeBuddy 等等都行）：

```text
请帮我安装 PaperSearch 的 Skill：npx skills add dr-dumpling/PaperSearch -g -y
没有 Node.js 22+（Windows 还要 Git）就先帮我装上，下载慢用 npmmirror 镜像。
装好后提醒我发“/paper-search 请开始配置”开始配置。
```

装好后引用 Skill，发这句：

```text
/paper-search 请开始配置
```

AI 只问一次要不要安装，你同意后它一次装好命令行程序和桌面扩展，设置窗口随即弹出，再问你的学校。

<p align="center"><img src="assets/animations/01-install.webp" width="840" alt="安装演示：把一句话发给 AI，它装好 Skill；引用 Skill 说“请开始配置”，AI 只问一次，同意后一条命令装好命令行程序和桌面扩展，设置窗口随即打开"></p>

### 2. 配置时装上桌面扩展

AI 问的那一次就包括[桌面扩展](#1-桌面扩展)：学校订阅下载（用学校账号下载非 OA 文章的全文和补充材料）、进度胶囊和设置窗口都靠它，约 100 MB，需要 Chrome 或 Edge（都没有的话一起装 Chrome）。你同意后它和命令行程序一起装好，弹出设置窗口，再问你的学校并设好。没有图形界面的电脑（如服务器）不装这个扩展，也不问。

<p align="center"><img src="assets/animations/02-config.webp" width="840" alt="配置演示：AI 问你的学校，回答后设好；在设置窗口填 Crossref 联系邮箱、点“测试”、保存，再在 Zotero 页打开写入影响因子和被引次数，选好分区版本和各写到哪个字段"></p>

### 3. 按需填 API key

装好后分两种情况：

- **装了桌面扩展**：弹出的设置窗口首页有四页，除了 API key，其他几页不改也能用：
  - **API key**：AI 建议把推荐的 6 项都填上（“推荐配置”里的 5 项和“搜正文片段”里的 Sciverse）：YesCaptcha（网站验证时使用）、EasyScholar（查影响因子和分区）、OpenAlex（检索论文、查施引和参考文献）、Sciverse（搜正文片段）、Unpaywall 邮箱（找免费全文）、Crossref 邮箱（核对 DOI）。每个 key 都能点“测试”。
  - **下载**：下载文件夹位置、并行还是串行下载。
  - **等待和提醒**：等你登录学校的时间、系统通知。
  - **Zotero**：要把论文存进 Zotero 的，需要在这里配置。

  之后想改，让 AI 打开设置，或点胶囊上的齿轮。
- **没装**（没有图形界面的电脑，或你不要这个扩展）：AI 建议填 EasyScholar、Sciverse 和两个联系邮箱（也见 [API key](#2-api-key)），你在终端运行 `paper-search setup` 填入，输入时不显示；填完 AI 逐个测试能不能用，再问默认下载文件夹。

### 4. 开始使用

配置好后，引用 PaperSearch 的 Skill，说出你需要搜索的内容，比如：

| 想做什么               | 可以这样说                                                                        |
| ---------------------- | --------------------------------------------------------------------------------- |
| 检索论文               | `/paper-search` 找 2020 年以来 SGLT2 抑制剂治疗心力衰竭的随机对照试验，核对 DOI |
| 搜正文片段             | `/paper-search` 这些试验的主要终点，原文是怎么定义的？摘几段原文                |
| 查期刊 IF 与分区       | `/paper-search` 它们发表在哪些期刊？影响因子和分区各是多少                      |
| 查引文和参考文献       | `/paper-search` DAPA-HF 试验发表后，有哪些研究引用了它                          |
| 下载全文和补充材料     | `/paper-search` 把这些论文的全文和补充材料下载到指定路径                        |
| 存进 Zotero            | `/paper-search` 把刚下好的论文连同补充材料存进 Zotero 的“SGLT2 心衰”分类      |
| 补全 Zotero 里缺的 PDF | `/paper-search` Zotero 里“SGLT2 心衰”分类中没有 PDF 的，下载补上              |

**拿到结果：**

<p align="center"><img src="assets/images/02-chat-results.webp" width="840" alt="拿到结果：检索论文、搜正文片段、查期刊 IF 与分区、查引文和参考文献，结果直接列在对话里"></p>

<p align="center"><img src="assets/images/03-results.webp" width="840" alt="拿到结果：对话里列出下好的 6 篇和各自的补充材料数量；带补充材料时下载文件夹里每篇一个文件夹，补充材料在 supplements/ 里"></p>

<p align="center"><img src="assets/images/04-results-zotero.webp" width="840" alt="存进 Zotero：让 AI 把 3 篇论文存进 Zotero 的“SGLT2 心衰”分类；Zotero 里每篇连同 PDF 和补充材料，影响因子、分区和被引次数写进了文库编目、索书号和档案编号"></p>

- 检索、正文片段、期刊指标和引文，直接在对话里列给你。
- 每次下载在下载文件夹里新建一个 `年月日-时分秒_PaperSearchDownload` 文件夹：PDF 直接放在里面；取到了补充材料的论文单独一个文件夹，PDF、补充材料（supplements/）都在其中；每篇的 PDF 和补充材料在这一篇下载时一起完成；没拿到的篇目告诉你原因。

## 可选配置

功能对比：

|                                     |            装好就能用            |         API key         |      桌面扩展      |
| ----------------------------------- | :------------------------------: | :----------------------: | :-----------------: |
| **检索**                      |                                  |                          |                    |
| &emsp;检索论文、查引文和参考文献    |                ✅                |            —            |         —         |
| &emsp;更多检索来源、限额            |                —                |            ✅            |         —         |
| **期刊与正文**                |                                  |                          |                    |
| &emsp;查影响因子和分区              |                —                |            ✅            |         —         |
| &emsp;搜正文片段                    |                —                |            ✅            |         —         |
| **下载**                      |                                  |                          |                    |
| &emsp;下载 OA 文章                  |                ✅                |            —            |         —         |
| &emsp;下载非 OA 文章                |                —                | ✅（Elsevier、Springer） | ✅（30+主流出版社） |
| &emsp;下载补充材料                  |                —                |            —            |         ✅         |
| **Zotero**                    |                                  |                          |                    |
| &emsp;存进 Zotero，读取和整理文献库 |    ✅（需要 Zotero 10）     |            —            |         —         |

### 1. 桌面扩展

桌面扩展给 PaperSearch 加上浏览器和窗口：学校订阅下载、补充材料、自动过人机验证、进度胶囊和设置窗口都靠它。需要图形界面和 Google Chrome（没有 Chrome 时用 Microsoft Edge）。

**学校订阅下载**：开放渠道下不到的论文，可以借你学校的订阅来下：程序经你学校所属的学术身份联盟登录出版社，用学校账号下载。配置时只要说出学校名称，即可登录下载非OA文献。

1. 通过 [eduGAIN](https://edugain.org/) 互联，如中国CARSI、香港HKAF，新加坡SGAF等；
2. 没有加入本国联盟的学校，有 [OpenAthens](https://www.openathens.net/) 权限的，也能经它登录。

**支持的学术身份联盟**

<p align="center"><img src="assets/images/05-federation-map.png" width="840" alt="学校订阅下载能用的国家和地区：经本国学术身份联盟（eduGAIN）的 76 个国家和地区，遍及亚洲、欧洲、美洲、大洋洲和非洲；台湾、泰国、菲律宾等经 OpenAthens"></p>

<details>
<summary>展开查看各国联盟（按大洲和区域）</summary>

| 大洲   | 区域             | 已支持（地区：联盟）                                                                                                                                                                                                                |
| ------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 亚洲   | 东亚             | 中国内地、澳门：CARSI；中国内地科研机构：CSTCloud（中国科技云联盟）；香港：HKAF；日本：GakuNin（学認）；韩国：KAFE；台湾：经 OpenAthens                                                                                             |
| 亚洲   | 东南亚           | 新加坡：SGAF；马来西亚：SIFULAN；泰国、菲律宾等：经 OpenAthens                                                                                                                                                                      |
| 亚洲   | 南亚             | 印度：INFED；斯里兰卡：LIAF；孟加拉：TIGERfed；巴基斯坦：PKIFED                                                                                                                                                                     |
| 亚洲   | 西亚             | 土耳其：YETKİM；沙特阿拉伯：Maeen；塞浦路斯：CyNet；以色列：IUCC；伊朗：IRFED；阿塞拜疆：AzScienceNet；阿曼：OMREN                                                                                                                 |
| 欧洲   | 西欧             | 英国：UK federation；爱尔兰：Edugate；法国：RENATER；荷兰：SURFconext；比利时：Belnet；卢森堡：eduID Luxembourg                                                                                                                     |
| 欧洲   | 北欧             | 丹麦（含冰岛、格陵兰）：WAYF；瑞典：SWAMID；芬兰：Haka；挪威：Feide                                                                                                                                                                 |
| 欧洲   | 中欧             | 德国：DFN-AAI；瑞士：Switch edu-ID；奥地利：ACOnet；波兰：PIONIER.Id；捷克：eduID.cz；斯洛伐克：safeID；匈牙利：eduId.hu                                                                                                            |
| 欧洲   | 南欧             | 西班牙：SIR；葡萄牙：RCTSaai；意大利：IDEM；希腊：GRNET；马耳他：RiċerkaNET；斯洛文尼亚：ArnesAAI；克罗地亚：AAI@EduHr；塞尔维亚：iAMRES；黑山：IDeduME；北马其顿：AAIEduMk；阿尔巴尼亚：RASH；保加利亚：BIF；罗马尼亚：RoEduNetID |
| 欧洲   | 东欧             | 爱沙尼亚：TAAT；拉脱维亚：LAIFE；立陶宛：LITNET FEDI；白俄罗斯：FEBAS；乌克兰：PEANO；摩尔多瓦：LEAF                                                                                                                                |
| 美洲   | 北美洲           | 美国：InCommon；加拿大：CAF                                                                                                                                                                                                         |
| 美洲   | 中美洲           | 墨西哥：FENIX                                                                                                                                                                                                                       |
| 美洲   | 南美洲           | 巴西：CAFe；智利：COFRe；哥伦比亚：COLFIRE；厄瓜多尔：MINGA                                                                                                                                                                         |
| 大洋洲 | 澳大利亚与新西兰 | 澳大利亚：AAF；新西兰：Tuakiri                                                                                                                                                                                                      |
| 非洲   | 东部非洲         | 乌干达：RIF；肯尼亚：RAFIKI；坦桑尼亚：TERNET IF；马拉维：MAREN；赞比亚：FIDERN                                                                                                                                                     |
| 非洲   | 西部非洲         | 尼日利亚：NgRENID；加纳：GARNET；布基纳法索：eduID.bf；多哥：eduID.tg                                                                                                                                                               |
| 非洲   | 北部、南部非洲   | 摩洛哥：eduIDM；南非：SAFIRE                                                                                                                                                                                                        |

</details>

- 各联盟的全称、学校数和实测过的学校，见 [学术联盟支持表](skills/paper-search/references/federation-support.md)。
- 学校登录不上，或想支持你的学校，请用“学校登录不上”模板[提 Issue](https://github.com/dr-dumpling/PaperSearch/issues/new?template=school-login.yml)，写明学校名称、官网域名，以及出问题的出版社和文章 DOI。
- **学校账号就能用**：不用另外申请 key；出版社 API key 只覆盖 Elsevier、Springer 两家。
- **深度适配出版社**：深度优化了下载的通用流程，并且针对 30 多家出版社逐家写了专门规则，机构登录入口在哪、PDF 和补充材料怎么取，都按各自出版社的实际情况来，下载更准、更少漏篇。优化的出版社主要有：

  - 综合：Elsevier（含 Cell、Lancet）、Springer Nature（含 Nature、BMC）、Wiley、Oxford Academic、Taylor & Francis、Sage、PNAS、Science
  - 医学：NEJM、JAMA、AHA、ASH、Wolters Kluwer、Karger、Thieme
  - 理工：ACS、IEEE、ACM
  - 完整列表见 [出版社支持表](skills/paper-search/references/publisher-support.md)
  - 需要支持别的出版社，欢迎[提 Issue](https://github.com/dr-dumpling/PaperSearch/issues/new/choose)，附上一篇你有权限的文章 DOI；适配规则会持续维护和更新。
- **验证框自动点击**：遇到人机验证，程序自动定位并点击，网站放行后继续下载；过不去才提醒你。
- **后台下载不打扰**：浏览器在后台工作。屏幕角落的进度胶囊显示进度；需要你登录学校或手动验证时变成琥珀色，点一下就切到浏览器，处理完程序接着下载。

安装：

```bash
paper-search school install                # 安装时选择你的学校
paper-search school status --format text   # 查看是否装好
```

**进度胶囊**

<p align="center"><img src="assets/animations/03-school-capsule.webp" width="840" alt="进度胶囊：下载时缩成小胶囊，悬停查看每篇进度，最小化到程序坞照常下载，点一下就回来"></p>

**自动过验证**

<p align="center"><img src="assets/animations/04-school-verify.webp" width="840" alt="自动过验证：被人机验证页拦住时，验证自动通过，不用你动手"></p>

**自动登录学校**

<p align="center"><img src="assets/animations/05-school-signin.webp" width="840" alt="自动登录学校：自动点机构登录、填好学校，转到学校登录页"></p>

**需要你时提醒**

<p align="center"><img src="assets/animations/06-school-attention.webp" width="840" alt="需要你时提醒：要登录学校时胶囊变黄，点它切到浏览器，也能跳过这一篇"></p>

**结束清单**

<p align="center"><img src="assets/animations/07-school-finish.webp" width="840" alt="结束清单：跳过不想等的论文；下完列出结果，没下到的写明原因，点题名在自己的浏览器里打开"></p>

**存进 Zotero**

<p align="center"><img src="assets/animations/08-zotero.webp" width="840" alt="存进 Zotero：同一批论文存进 Zotero，自动新建“本周下载”分类，连同 PDF 入库，影响因子、分区和被引次数写进文库编目、索书号和档案编号"></p>

### 2. API key

按用途分五类，需要哪类就申请对应的 key（邮箱直接填，不用申请），再用[快速开始第 3 步](#3-按需填-api-key)里的任一方式填入。

#### 推荐配置

| 功能                             | 要填的 key                       | 去哪里申请                                                                                                                          |
| -------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 学校订阅下载时的网站验证         | `YESCAPTCHA_KEY`               | [YesCaptcha](https://yescaptcha.com/i/E9n1T5/)（[申请教程](https://docs.qq.com/aio/DTUhYbkVjektKeHdV)）                               |
| 查影响因子和分区                 | `EASYSCHOLAR_KEY`              | [EasyScholar](https://www.easyscholar.cc/)（[申请教程](https://docs.qq.com/aio/DTUxwZ3hUckVtZVJN)）                                   |
| 检索论文、查施引和参考文献 | `OPENALEX_API_KEY` | [OpenAlex](https://openalex.org/settings/api-key)（[申请教程](https://docs.qq.com/aio/DTWF3bnV6S1BVSU1m)） |
| 下载时找免费全文                 | `PAPER_SEARCH_UNPAYWALL_EMAIL` | 不用申请（[Unpaywall 说明](https://unpaywall.org/products/api)）                                                                     |
| 检索论文、核对 DOI 是否真实      | `CROSSREF_MAILTO`              | 不用申请（[Crossref 说明](https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/)） |


#### 搜正文片段（推荐配置）

| 功能                             | 要填的 key                       | 去哪里申请                                                                                                                          |
| -------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 搜正文片段，更准，覆盖全学科     | `SCIVERSE_API_TOKEN`           | [Sciverse](https://sciverse.space/tokens)（[申请教程](https://docs.qq.com/aio/DTVZXbkFKbmVIR0JS)） |
| 补充更多正文片段（申请较麻烦，可不填）   | `SEMANTIC_SCHOLAR_API_KEY`     | [Semantic Scholar](https://www.semanticscholar.org/product/api)（[申请教程](https://docs.qq.com/aio/DTW9RdFVHc2hJUmpx)） |

#### 检索更快、更稳定（非必须）

| 来源                              | 要填的 key           | 去哪里申请                                                                                |
| --------------------------------- | -------------------- | ----------------------------------------------------------------------------------------- |
| PubMed                            | `PUBMED_API_KEY`   | [NCBI](https://ncbiinsights.ncbi.nlm.nih.gov/2017/11/02/new-api-keys-for-the-e-utilities/) |
| CORE                              | `CORE_API_KEY`     | [CORE](https://core.ac.uk/services/api)                                                    |

#### 下载订阅全文（非必须）

| 出版社   | 要填的 key                                                      | 去哪里申请                                        |
| -------- | --------------------------------------------------------------- | ------------------------------------------------- |
| Elsevier | `ELSEVIER_API_KEY`；校外下订阅文章还要 `ELSEVIER_INSTTOKEN` | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY`                                            | [Springer Nature](https://dev.springernature.com/) |

#### 增加检索来源（非必须）

| 来源                  | 要填的 key                           | 去哪里申请                                                                         |
| --------------------- | ------------------------------------ | ---------------------------------------------------------------------------------- |
| Web of Science        | `WOS_API_KEY`                      | [Clarivate](https://developer.clarivate.com/apis)                                   |
| IEEE Xplore           | `IEEE_API_KEY`                     | [IEEE](https://developer.ieee.org/docs/read/Searching_the_IEEE_Xplore_Metadata_API) |
| ScienceDirect、Scopus | `ELSEVIER_API_KEY`（和上面同一个） | [Elsevier](https://dev.elsevier.com/apikey/manage)                                  |
| Springer              | `SPRINGER_API_KEY`（和上面同一个） | [Springer Nature](https://dev.springernature.com/)                                  |

配置保存在 `~/.config/paper-search-cli/config.json`，只有你自己能读。下载文件夹、代理和自动更新等其他设置，见 [使用说明 · 其他设置](docs/guide.zh.md#其他设置)。

### 3. Zotero

Zotero 10版本添加新功能，允许其他软件控制zotero进行通讯，因此PaperSearch已添加上此新功能，能直接控制 Zotero 进行读写。

| 想做什么     | 可以这样说                                                                         |
| ------------ | ---------------------------------------------------------------------------------- |
| 存进 Zotero  | `/paper-search` 把这次下载的论文连同补充材料存进 Zotero 的“SGLT2 心衰”分类     |
| 下载前先查库 | `/paper-search` 这 20 篇里哪些 Zotero 里已经有了？没有的再下载                   |
| 补全缺的 PDF | `/paper-search` Zotero 里“SGLT2 心衰”分类中没有 PDF 的，下载补上               |
| 整理         | `/paper-search` 给这几篇加上“待读”标签，再放进“综述素材”分类                 |
| 导出         | `/paper-search` 把“SGLT2 心衰”分类导出成 BibTeX；这三篇按 APA 格式列出参考文献 |
| 找重复       | `/paper-search` 看看 Zotero 里有哪些重复的条目                                   |

存进去是什么样子，见桌面扩展一节最后的[“存进 Zotero”](#1-桌面扩展)动图。

- **不重复**：存之前按 DOI、PMID、题名查库。已有的条目不再新建，只放进你说的分类（同一个条目同时在几个分类里，不是复制一份）；已有 PDF 的不再挂第二份，缺 PDF 的补上。
- **存进去什么**：条目信息（取自 Crossref、PubMed）、PDF 和补充材料；补充材料的标题和文件名带 Supplementary。不想存补充材料，在设置窗口的 Zotero 页关掉即可。
- **先给你看再写**：写入前 AI 先列出要新建、要补的条目，你同意后才写；删除只移到 Zotero 的回收站。
- **重复条目**：只列出来，合并请在 Zotero 里做。
- **影响因子和被引次数（可选）**：在设置窗口的 Zotero 页打开后，存进去时把期刊的影响因子、分区（JCR、中科院或新锐分区，可选）和被引次数写进你选的字段，默认和 Zotero One 插件的位置一样；只填空着的字段，要更新时让 AI 更新指标。影响因子和分区需要 EasyScholar key。

第一次用要在 Zotero 里做两件事，各做一次：

1. 在 Zotero 的“设置 → 高级”里勾选“允许此计算机上的其他应用程序与 Zotero 通讯”（读取文献库）。
2. 第一次写入时 Zotero 会弹出授权窗口，选“始终允许”（写入文献库）。


## 更多文档

[使用说明](docs/guide.zh.md)：[命令示例](docs/guide.zh.md#命令示例)、[工作方式](docs/guide.zh.md#工作方式)、[检索来源](docs/guide.zh.md#检索来源)、[Agent Skill](docs/guide.zh.md#agent-skill)、[全部命令](docs/guide.zh.md#全部命令)、[排障](docs/guide.zh.md#排障)。也可以在终端运行 `paper-search tools --pretty` 查看全部工具和参数，`paper-search <命令> --help` 查看某个命令的写法和参数。

[更新记录](CHANGELOG.md)：每个版本按安装与配置、检索与核对、开放下载、学校订阅下载、进度窗口、下载结果、文档七个方面列出。

## 路线图

接下来计划做这件事：

1. **进度胶囊优化**：提醒时机更准，学校登录页能自动放行时不提前打扰；减少 Windows 上浏览器启动、换页时短暂跳到前台的情况，优化显示效果。

完整计划见 [路线图](docs/ROADMAP.md)（英文），原理和代码结构见 [架构说明](docs/ARCHITECTURE.md)（英文）。还想要什么功能，欢迎提 [Issue](https://github.com/dr-dumpling/PaperSearch/issues/new/choose) 和 PR；下载失败或想支持某家出版社，请用对应的 Issue 模板，想自己加出版社规则见 [school/CONTRIBUTING.md](school/CONTRIBUTING.md)。

## 使用声明

PaperSearch 只是把你在出版社网站、知网等数据库上的检索和下载操作自动化：在你本机的浏览器里，用你本人或所在机构的合法订阅访问这些网站，不绕过付费墙，也不提供任何订阅权限。

学校登录用你自己的账号，程序默认限制每家出版社每小时的下载篇数（知网另有更严的限制），本项目不赞成批量抓取。请遵守各出版社、数据库（包括知网）的使用条款和所在机构的规定，下载的文献仅限个人学习和研究使用；违反规定使用的后果由使用者自行承担。

## 致谢

- 感谢 [LINUX DO 社区](https://linux.do/)：命令 + Skill 的路线和工作流改进来自社区交流与开源分享。

## License

[AGPL-3.0](LICENSE)，另提供商业授权。
