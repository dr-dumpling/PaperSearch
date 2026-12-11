# download：下载论文

一篇或一批论文的三样内容都在这里下载：**PDF**、**补充材料**、**Markdown**。分三层：

- **入口**（这一层的几个文件）：下载命令、参数、结果的格式，以及下到的文件叫什么、放在哪。
- **`content/`：三样内容各自怎么拿**，对应下载参数 `content` 的三个值 `pdf`、`supplements`、`markdown`。
- **`batch/`：多篇一起下的调度**，它按每篇要的内容去调用 `content/` 里的三样。

学校订阅下载后端的客户端不在这里，在 `src/infrastructure/school/`：下载、设置窗口、学校登录、自动更新、导出失败报告都经它和后端打交道（其他代码只经它的 `index.ts` 用）。

```
download/
├── handler.ts、tools.ts、schemas.ts、types.ts、index.ts   下载命令的入口、参数和结果的格式
├── outputLayout.ts                文件叫什么、放在哪（三样共用）
├── content/                       三样内容各自怎么拿
│   ├── pdf/                       PDF
│   │   ├── OpenAccessFallbackService.ts   一篇的 PDF 按顺序试各个来源（漏斗）
│   │   ├── DownloadTier.ts                每个来源的接口
│   │   ├── open/                          开放来源：tiers/（Unpaywall、预印本、仓储、出版社 API、直链、Sci-Hub），
│   │   │                                  publisherApi/（Elsevier、Springer 的 API），oaHosts.ts；PMC 的官方渠道在 platforms/pmcCloud.ts
│   │   ├── school.ts                      经学校订阅下载拿 PDF（交给后端）
│   │   ├── identity.ts                    核对下到的 PDF 是不是这一篇
│   │   └── arxiv.ts                       arXiv 编号先换成正式发表的 DOI
│   ├── supplements/               补充材料
│   │   ├── fetch.ts                       向后端要补充材料、放进论文的文件夹、批量中补补充材料、断网后重补
│   │   └── shortfall.ts                   缺了哪些、为什么
│   └── markdown/                  Markdown：这里只管放在哪、什么时候取，转换由 PaperSearch Pro 完成（不在开源仓库）
│       ├── step.ts                        在下载流程里取 Markdown：交给 Pro，安排文件夹和运行记录
│       ├── pro.ts                         加载 Pro（PaperSearch 数据目录下的 pro/，或 PAPER_SEARCH_PRO_PATH）和与它的接口；
│       │                                  没装 Pro 或 Pro 暂不可用时，Markdown 写明原因，PDF 和补充材料照常
│       ├── types.ts                       和 Pro 之间传递的请求、结果和全文包的文件夹名
│       ├── pageVisit.ts                   只为 Markdown 打开文章页（PDF 已从开放来源拿到时）
│       └── shortfall.ts                   没生成的原因
└── batch/                         多篇一起下的调度
    ├── batch.ts                       入口：按内容和模式选一种批量，结束时的汇总行
    ├── batchTypes.ts                  批量的请求、每篇的结果和全批的汇总
    ├── batchItems.ts、itemOutcome.ts   每篇的请求、运行记录和结果；结果说明什么（没权限、被拦截、要再试……）
    ├── hourlyWait.ts、otherSchools.ts  出版社每小时上限的等待；没权限时换下一所学校、失败后自动重试
    ├── serialBatch.ts、perItemBatch.ts 只要补充材料或 Markdown 的批量；每篇走完全程再下一篇的批量
    ├── twoPhase/                      两阶段批量（默认）：开放来源和学校订阅下载两条线同时走
    │   ├── run.ts                         编排：建好这一批的状态，两条线，收尾
    │   ├── state.ts                       一批共享的状态（BatchState）和对结果的就地修改
    │   ├── decide.ts、numbering.ts         每一步之后去哪（纯函数，用到设置时才问）；日志和进度窗口里的序号
    │   ├── openLane.ts、schoolLane.ts、windows.ts   开放来源这条线；学校订阅下载一篇接一篇；并行下载的窗口
    │   ├── holds.ts、settings.ts、progress.ts      按出版社暂停和放弃；只问一次的设置；进度窗口的汇报
    │   └── endOfBatch.ts                  收尾：等暂停的出版社、原因不明再试、换学校、补图、终止的标记
    ├── windowPlan.ts                  并行下载时学校订阅下载这一路同时开几个窗口、各下哪家（只有规则）
    ├── resume.ts                      接着下：上一批缺什么
    ├── resumeWindow.ts                接着下分几批下载时，进度窗口里仍是一批：同一个批次编号，计数和论文清单跨批累计，最后一张结束卡片
    ├── batchFolder.ts                 批量文件夹里的 _run/ 和清单
    ├── batchSummary.ts、batchPapers.ts   结束卡片和进度窗口上的论文清单
    └── networkLoss.ts                 断网时等网络
```

## 学校订阅下载后端那一半

在出版社网页上登录、找 PDF、找补充材料、存下网页，都由 Python 写的后端在浏览器里完成，代码在仓库的 `school/paper_search_school/`：

- 每家出版社的网页规则（PDF、补充材料在页面哪里、怎么登录）：`adapters/<出版社>/`，几家共用的网页系统在 `adapters/platforms/`。
- 补充材料的通用流程：`engine/supplements.py`、`engine/page_supplements.py`、`engine/supplement_transfer.py`。
- 给 Markdown 存网页：`engine/fulltext_page.py`（存下的网页交给 PaperSearch Pro 转换）。
