<p align="center">
  <img src="assets/logo/logo.svg" width="80" alt="PaperSearch 圖示">
</p>

<h1 align="center">PaperSearch</h1>

<p align="center"><b>輕量、全自動的 AI 文獻全能工具</b><br>
從找文獻、查期刊到下載全文、存進 Zotero，一句話交給 AI，後台自動完成。</p>

<p align="center"><a href="README.md">简体中文</a> | <a href="README.en.md">English</a> | 繁體中文 | <a href="README.ja.md">日本語</a> | <a href="README.ko.md">한국어</a> | <a href="README.fr.md">Français</a></p>

<p align="center">
  <a href="https://www.npmjs.com/package/papersearch"><img src="https://badgen.net/npm/v/papersearch?style=flat" alt="npm"></a>
  <a href="https://nodejs.org/"><img src="https://badgen.net/npm/node/papersearch?style=flat" alt="Node.js 版本要求"></a>
  <a href="#1-桌面擴展"><img src="https://img.shields.io/badge/school%20login-eduGAIN%20%2B%20OpenAthens-7284CE?style=flat-square" alt="學校訂閱下載：eduGAIN 中的學術身份聯盟和 OpenAthens"></a>
  <a href="docs/guide.zh-Hant.md#agent-skill"><img src="https://img.shields.io/badge/Agent%20Skill-bundled-D97757?style=flat-square" alt="隨包 Agent Skill"></a>
  <a href="#快速開始"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-555555?style=flat-square" alt="支援 macOS 和 Windows"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-2F9E44?style=flat-square" alt="AGPL-3.0 許可證"></a>
</p>

<p align="center">
  <a href="#演示影片">演示影片</a> · <a href="#快速開始">快速開始</a> · <a href="#1-桌面擴展">桌面擴展</a> · <a href="#2-api-key">API key</a> · <a href="#3-zotero">Zotero</a> · <a href="docs/guide.zh-Hant.md">使用說明</a> · <a href="docs/ARCHITECTURE.md">架構說明</a> · <a href="docs/ROADMAP.md">路線圖</a> · <a href="https://github.com/dr-dumpling/PaperSearch/issues/new/choose">反饋問題</a>
</p>

PaperSearch 提供 `paper-search` 命令和一份隨包 Skill。裝好後，Claude Code、Codex、DeepSeek、GLM、Kimi Code、Qwen Code、CodeBuddy 等支援本機命令調用的 AI 工具，就能替你：

- **檢索論文**：可查 PubMed、OpenAlex、Crossref、arXiv、SSRN、ERIC 等近 30 個不用 key 的資料源，按學科（醫學、工程、經濟、社會科學、教育、人文等，見[各學科查哪些來源](docs/guide.zh-Hant.md#檢索來源)）選來源，可要最相關、最新或被引最多的，按 DOI 合併重複，核對 DOI。找中文文獻時也查知網（可組合多個條件、限定年份、只要博士或碩士論文）。
  <br><img src="assets/images/06-search-flow.en.png" width="800" alt="按學科檢索：你的問題 → AI 選學科組 → 同時檢索這一組的來源（每組都有 OpenAlex 和 Crossref）→ 按 DOI 合併重複 → 總數和每個來源的命中數；要查全時再加跨學科組">
  <details><summary>展開看 11 個學科組的來源</summary><img src="assets/images/06-search-groups.en.png" width="460" alt="11 個學科組及其來源：醫學、計算機、工程、物理、數學、化學、經濟、社會科學、教育、人文和跨學科；每組都有 OpenAlex 和 Crossref，* 為需要 key 的來源"></details>
- **搜正文片段**：按問題找論文正文裡的原文段落（方法、參數、結果），附出處。來自 Sciverse 或 Semantic Scholar，覆蓋全學科，填其中一個 key 即可（推薦 Sciverse）。
- **查期刊 IF 與分區**：利用 EasyScholar，查找 JCR 影響因子、JCR 分區、中科院分區和新銳分區。
- **查引文和參考文獻**：順著一篇論文，找出引用它的研究和它引用的文獻。
- **下載全文 PDF 和補充材料**：
  - OA 文章：直接下載。
  - 非 OA 文章：通過「[學校訂閱下載](#1-桌面擴展)」（推薦）或 [API key](#2-api-key) 配置。
  - 知網文獻：經學校訂閱下載 PDF（需要[桌面擴展](#1-桌面擴展)）。使用前請閱讀[使用聲明](#使用聲明)。
- **存進 Zotero**：把下好的論文連同補充材料存進你電腦上的 Zotero，存之前先查庫、不重複存；也能找出缺 PDF 的條目下載補上、整理標籤和分類、匯出參考文獻。不用裝外掛、不登入帳號，全在本機完成。

<p align="center"><img src="assets/images/01-overview.en.png" width="840" alt="PaperSearch 能做的事：檢索論文、搜正文片段、查期刊 IF 與分區、查引文和參考文獻、下載全文和補充材料、存進 Zotero"></p>

## 演示影片





https://github.com/user-attachments/assets/57fcb287-843c-4730-b0c4-8091c3bedf7a





## 快速開始

### 1. 安裝

把這句話發給你的 AI 工具（Claude Code、Codex、DeepSeek、GLM、Kimi Code、Qwen Code、CodeBuddy 等等都行）：

```text
請幫我安裝 PaperSearch 的 Skill：npx skills add dr-dumpling/PaperSearch -g -y
沒有 Node.js 22+（Windows 還要 Git）就先幫我裝上。
裝好後提醒我發“/paper-search 請開始配置”開始配置。
```

裝好後引用 Skill，發這句：

```text
/paper-search 請開始配置
```

AI 只問一次要不要安裝，你同意後它一次裝好命令行程式和桌面擴展，設定視窗隨即彈出，再問你的學校。

<p align="center"><img src="assets/animations/01-install.en.webp" width="840" alt="安裝演示：把一句話發給 AI，它裝好 Skill；引用 Skill 說「請開始配置」，AI 只問一次，同意後一條命令裝好命令行程式和桌面擴展，設定視窗隨即打開"></p>

### 2. 配置時裝上桌面擴展

AI 問的那一次就包括[桌面擴展](#1-桌面擴展)：學校訂閱下載（用學校帳號下載非 OA 文章的全文和補充材料）、進度膠囊和設定視窗都靠它，約 100 MB，需要 Chrome 或 Edge（都沒有的話一起裝 Chrome）。你同意後它和命令行程式一起裝好，彈出設定視窗，再問你的學校並設好。沒有圖形介面的電腦（如伺服器）不裝這個擴展，也不問。

<p align="center"><img src="assets/animations/02-config.en.webp" width="840" alt="配置演示：AI 問你的學校，回答後設好；在設定視窗填 Crossref 聯絡信箱、點「測試」、儲存，再在 Zotero 頁開啟寫入影響因子和被引次數，選好分區版本和各寫到哪個欄位"></p>

### 3. 按需填 API key

裝好後分兩種情況：

- **裝了桌面擴展**：彈出的設定視窗首頁有四頁，除了 API key，其他幾頁不改也能用：
  - **API key**：AI 建議把推薦的 6 項都填上（「推薦配置」裡的 5 項和「搜正文片段」裡的 Sciverse）：YesCaptcha（網站驗證時使用）、EasyScholar（查影響因子和分區）、OpenAlex（檢索論文、查施引和參考文獻）、Sciverse（搜正文片段）、Unpaywall 信箱（找免費全文）、Crossref 信箱（核對 DOI）。每個 key 都能點「測試」。
  - **下載**：下載資料夾位置、平行還是依序下載。
  - **等待和提醒**：等你登入學校的時間、系統通知。
  - **Zotero**：要把論文存進 Zotero 的，需要在這裡設定。

  之後想改，讓 AI 打開設定，或點膠囊上的齒輪。
- **沒裝**（沒有圖形介面的電腦，或你不要這個擴展）：AI 建議填 EasyScholar、Sciverse 和兩個聯絡信箱（也見 [API key](#2-api-key)），你在終端執行 `paper-search setup` 填入，輸入時不顯示；填完 AI 逐個測試能不能用，再問預設下載資料夾。

### 4. 開始使用

配置好後，引用 PaperSearch 的 Skill，說出你需要搜尋的內容，比如：

| 想做什麼 | 可以這樣說 |
|---|---|
| 檢索論文 | `/paper-search` 找 2020 年以來 SGLT2 抑制劑治療心力衰竭的隨機對照試驗，核對 DOI |
| 搜正文片段 | `/paper-search` 這些試驗的主要終點，原文是怎麼定義的？摘幾段原文 |
| 查期刊 IF 與分區 | `/paper-search` 它們發表在哪些期刊？影響因子和分區各是多少 |
| 查引文和參考文獻 | `/paper-search` DAPA-HF 試驗發表後，有哪些研究引用了它 |
| 下載全文和補充材料 | `/paper-search` 把這些論文的全文和補充材料下載到指定路徑 |
| 存進 Zotero | `/paper-search` 把剛下好的論文連同補充材料存進 Zotero 的「SGLT2 心衰」分類 |
| 補全 Zotero 裡缺的 PDF | `/paper-search` Zotero 裡「SGLT2 心衰」分類中沒有 PDF 的，下載補上 |

**拿到結果：**

<p align="center"><img src="assets/images/02-chat-results.en.webp" width="840" alt="拿到結果：檢索論文、搜正文片段、查期刊 IF 與分區、查引文和參考文獻，結果直接列在對話裡"></p>

<p align="center"><img src="assets/images/03-results.en.webp" width="840" alt="拿到結果：對話裡列出下好的 6 篇和各自的補充材料數量；帶補充材料時下載資料夾里每篇一個資料夾，補充材料在 supplements/ 里"></p>

<p align="center"><img src="assets/images/04-results-zotero.en.webp" width="840" alt="存進 Zotero：讓 AI 把 3 篇論文存進 Zotero 的“SGLT2 heart failure”分類；Zotero 裡每篇連同 PDF 和補充材料，影響因子、分區和被引次數寫進了文庫編目、索書號和檔案編號"></p>

- 檢索、正文片段、期刊指標和引文，直接在對話裡列給你。
- 每次下載在下載資料夾里新建一個 `年月日-時分秒_PaperSearchDownload` 資料夾：PDF 直接放在裡面；取到了補充材料的論文單獨一個資料夾，PDF、補充材料（supplements/）都在其中；每篇的 PDF 和補充材料在這一篇下載時一起完成；沒拿到的篇目告訴你原因。

## 可選配置

功能對比：

| | 裝好就能用 |  API key | 桌面擴展 |
|---|:---:|:---:|:---:|
| **檢索** | | | |
| &emsp;檢索論文、查引文和參考文獻 | ✅ | — | — |
| &emsp;更多檢索來源、限額 | — | ✅ | — |
| **期刊與正文** | | | |
| &emsp;查影響因子和分區 | — | ✅ | — |
| &emsp;搜正文片段 | — | ✅ | — |
| **下載** | | | |
| &emsp;下載 OA 文章 | ✅ | — | — |
| &emsp;下載非 OA 文章 | — | ✅（Elsevier、Springer） | ✅（30+主流出版社） |
| &emsp;下載補充材料 | — | — | ✅ |
| **Zotero** | | | |
| &emsp;存進 Zotero，讀取和整理文獻庫 | ✅（需要 Zotero 10） | — | — |

### 1. 桌面擴展

桌面擴展給 PaperSearch 加上瀏覽器和視窗：學校訂閱下載、補充材料、自動過人機驗證、進度膠囊和設定視窗都靠它。需要圖形介面和 Google Chrome（沒有 Chrome 時用 Microsoft Edge）。

**學校訂閱下載**：開放渠道下不到的論文，可以借你學校的訂閱來下：程式經你學校所屬的學術身份聯盟登入出版社，用學校帳號下載。配置時只要說出學校名稱，即可登入下載非OA文獻。

1. 通過 [eduGAIN](https://edugain.org/) 互聯，如中國CARSI、香港HKAF，新加坡SGAF等；
2. 沒有加入本國聯盟的學校，有 [OpenAthens](https://www.openathens.net/) 權限的，也能經它登入。

**支援的學術身份聯盟**

<p align="center"><img src="assets/images/05-federation-map.en.png" width="840" alt="學校訂閱下載能用的國家和地區：經本國學術身份聯盟（eduGAIN）的 76 個國家和地區，遍及亞洲、歐洲、美洲、大洋洲和非洲；台灣、泰國、菲律賓等經 OpenAthens"></p>

<details>
<summary>展開查看各國聯盟（按大洲和區域）</summary>

| 大洲 | 區域 | 已支援（地區：聯盟） |
|---|---|---|
| 亞洲 | 東亞 | 中國內地、澳門：CARSI；中國內地科研機構：CSTCloud（中國科技雲聯盟）；香港：HKAF；日本：GakuNin（學認）；韓國：KAFE；台灣：經 OpenAthens |
| 亞洲 | 東南亞 | 新加坡：SGAF；馬來西亞：SIFULAN；泰國、菲律賓等：經 OpenAthens |
| 亞洲 | 南亞 | 印度：INFED；斯里蘭卡：LIAF；孟加拉：TIGERfed；巴基斯坦：PKIFED |
| 亞洲 | 西亞 | 土耳其：YETKİM；沙烏地阿拉伯：Maeen；賽普勒斯：CyNet；以色列：IUCC；伊朗：IRFED；亞塞拜然：AzScienceNet；阿曼：OMREN |
| 歐洲 | 西歐 | 英國：UK federation；愛爾蘭：Edugate；法國：RENATER；荷蘭：SURFconext；比利時：Belnet；盧森堡：eduID Luxembourg |
| 歐洲 | 北歐 | 丹麥（含冰島、格陵蘭）：WAYF；瑞典：SWAMID；芬蘭：Haka；挪威：Feide |
| 歐洲 | 中歐 | 德國：DFN-AAI；瑞士：Switch edu-ID；奧地利：ACOnet；波蘭：PIONIER.Id；捷克：eduID.cz；斯洛伐克：safeID；匈牙利：eduId.hu |
| 歐洲 | 南歐 | 西班牙：SIR；葡萄牙：RCTSaai；義大利：IDEM；希臘：GRNET；馬爾他：RiċerkaNET；斯洛維尼亞：ArnesAAI；克羅埃西亞：AAI@EduHr；塞爾維亞：iAMRES；黑山：IDeduME；北馬其頓：AAIEduMk；阿爾巴尼亞：RASH；保加利亞：BIF；羅馬尼亞：RoEduNetID |
| 歐洲 | 東歐 | 愛沙尼亞：TAAT；拉脫維亞：LAIFE；立陶宛：LITNET FEDI；白俄羅斯：FEBAS；烏克蘭：PEANO；摩爾多瓦：LEAF |
| 美洲 | 北美洲 | 美國：InCommon；加拿大：CAF |
| 美洲 | 中美洲 | 墨西哥：FENIX |
| 美洲 | 南美洲 | 巴西：CAFe；智利：COFRe；哥倫比亞：COLFIRE；厄瓜多：MINGA |
| 大洋洲 | 澳大利亞與紐西蘭 | 澳大利亞：AAF；紐西蘭：Tuakiri |
| 非洲 | 東部非洲 | 烏干達：RIF；肯亞：RAFIKI；坦尚尼亞：TERNET IF；馬拉威：MAREN；尚比亞：FIDERN |
| 非洲 | 西部非洲 | 奈及利亞：NgRENID；加納：GARNET；布吉納法索：eduID.bf；多哥：eduID.tg |
| 非洲 | 北部、南部非洲 | 摩洛哥：eduIDM；南非：SAFIRE |

</details>

- 各聯盟的全稱、學校數和實測過的學校，見 [學術聯盟支援表](skills/paper-search/references/federation-support.md)。
- 學校登入不上，或想支援你的學校，請用「學校登入不上」模板[提 Issue](https://github.com/dr-dumpling/PaperSearch/issues/new?template=school-login.yml)，寫明學校名稱、官網域名，以及出問題的出版社和文章 DOI。

- **學校帳號就能用**：不用另外申請 key；出版社 API key 只覆蓋 Elsevier、Springer 兩家。
- **深度適配出版社**：深度優化了下載的通用流程，並且針對 30 多家出版社逐家寫了專門規則，機構登入入口在哪、PDF 和補充材料怎麼取，都按各自出版社的實際情況來，下載更准、更少漏篇。優化的出版社主要有：
  - 綜合：Elsevier（含 Cell、Lancet）、Springer Nature（含 Nature、BMC）、Wiley、Oxford Academic、Taylor & Francis、Sage、PNAS、Science
  - 醫學：NEJM、JAMA、AHA、ASH、Wolters Kluwer、Karger、Thieme
  - 理工：ACS、IEEE、ACM
  - 完整列表見 [出版社支援表](skills/paper-search/references/publisher-support.md)
  - 需要支援別的出版社，歡迎[提 Issue](https://github.com/dr-dumpling/PaperSearch/issues/new/choose)，附上一篇你有權限的文章 DOI；適配規則會持續維護和更新。
- **驗證框自動點擊**：遇到人機驗證，程式自動定位並點擊，網站放行後繼續下載；過不去才提醒你。
- **後台下載不打擾**：瀏覽器在後台工作。螢幕角落的進度膠囊顯示進度；需要你登入學校或手動驗證時變成琥珀色，點一下就切到瀏覽器，處理完程式接著下載。

安裝：

```bash
paper-search school install                # 安裝時選擇你的學校
paper-search school status --format text   # 查看是否裝好
```

**進度膠囊**

<p align="center"><img src="assets/animations/03-school-capsule.en.webp" width="840" alt="進度膠囊：下載時縮成小膠囊，懸停查看每篇進度，最小化到程式塢照常下載，點一下就回來"></p>

**自動過驗證**

<p align="center"><img src="assets/animations/04-school-verify.en.webp" width="840" alt="自動過驗證：被人機驗證頁攔住時，驗證自動通過，不用你動手"></p>

**自動登入學校**

<p align="center"><img src="assets/animations/05-school-signin.en.webp" width="840" alt="自動登入學校：自動點機構登入、填好學校，轉到學校登入頁"></p>

**需要你時提醒**

<p align="center"><img src="assets/animations/06-school-attention.en.webp" width="840" alt="需要你時提醒：要登入學校時膠囊變黃，點它切到瀏覽器，也能跳過這一篇"></p>

**結束清單**

<p align="center"><img src="assets/animations/07-school-finish.en.webp" width="840" alt="結束清單：跳過不想等的論文；下完列出結果，沒下到的寫明原因，點題名在自己的瀏覽器裡打開"></p>

**存進 Zotero**

<p align="center"><img src="assets/animations/08-zotero.en.webp" width="840" alt="存進 Zotero：同一批論文存進 Zotero 新建的分類，連同 PDF 入庫，影響因子、分區和被引次數寫進條目的欄位"></p>

### 2. API key

按用途分五類，需要哪類就申請對應的 key（電子郵件直接填，不用申請），再用[快速開始第 3 步](#3-按需填-api-key)里的任一方式填入。

#### 推薦配置

| 功能 | 要填的 key | 去哪裡申請 |
|---|---|---|
| 學校訂閱下載時的網站驗證 | `YESCAPTCHA_KEY` | [YesCaptcha](https://yescaptcha.com/i/E9n1T5/)（[申請教程](https://docs.qq.com/aio/DTUhYbkVjektKeHdV)） |
| 查影響因子和分區 | `EASYSCHOLAR_KEY` | [EasyScholar](https://www.easyscholar.cc/)（[申請教程](https://docs.qq.com/aio/DTUxwZ3hUckVtZVJN)） |
| 檢索論文、查施引和參考文獻 | `OPENALEX_API_KEY` | [OpenAlex](https://openalex.org/settings/api-key)（[申請教程](https://docs.qq.com/aio/DTWF3bnV6S1BVSU1m)） |
| 下載時找免費全文 | `PAPER_SEARCH_UNPAYWALL_EMAIL` | 不用申請（[Unpaywall 說明](https://unpaywall.org/products/api)） |
| 檢索論文、核對 DOI 是否真實 | `CROSSREF_MAILTO` | 不用申請（[Crossref 說明](https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/)） |


#### 搜正文片段（推薦配置）

| 功能 | 要填的 key | 去哪裡申請 |
|---|---|---|
| 搜正文片段，更準，覆蓋全學科 | `SCIVERSE_API_TOKEN` | [Sciverse](https://sciverse.space/tokens)（[申請教程](https://docs.qq.com/aio/DTVZXbkFKbmVIR0JS)） |
| 補充更多正文片段（申請較麻煩，可不填） | `SEMANTIC_SCHOLAR_API_KEY` | [Semantic Scholar](https://www.semanticscholar.org/product/api)（[申請教程](https://docs.qq.com/aio/DTW9RdFVHc2hJUmpx)） |

#### 檢索更快、更穩定（非必須）

| 來源 | 要填的 key | 去哪裡申請 |
|---|---|---|
| PubMed | `PUBMED_API_KEY` | [NCBI](https://ncbiinsights.ncbi.nlm.nih.gov/2017/11/02/new-api-keys-for-the-e-utilities/) |
| CORE | `CORE_API_KEY` | [CORE](https://core.ac.uk/services/api) |

#### 下載訂閱全文（非必須）

| 出版社 | 要填的 key | 去哪裡申請 |
|---|---|---|
| Elsevier | `ELSEVIER_API_KEY`；校外下訂閱文章還要 `ELSEVIER_INSTTOKEN` | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY` | [Springer Nature](https://dev.springernature.com/) |

#### 增加檢索來源（非必須）

| 來源 | 要填的 key | 去哪裡申請 |
|---|---|---|
| Web of Science | `WOS_API_KEY` | [Clarivate](https://developer.clarivate.com/apis) |
| IEEE Xplore | `IEEE_API_KEY` | [IEEE](https://developer.ieee.org/docs/read/Searching_the_IEEE_Xplore_Metadata_API) |
| ScienceDirect、Scopus | `ELSEVIER_API_KEY`（和上面同一個） | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY`（和上面同一個） | [Springer Nature](https://dev.springernature.com/) |

配置儲存在 `~/.config/paper-search-cli/config.json`，只有你自己能讀。下載資料夾、代理和自動更新等其他設定，見 [使用說明 · 其他設定](docs/guide.zh-Hant.md#其他設定)。

### 3. Zotero

Zotero 10 版本新增功能，允許其他軟體控制 Zotero 進行通訊，因此 PaperSearch 已加上此新功能，能直接控制 Zotero 進行讀寫。

| 想做什麼 | 可以這樣說 |
|---|---|
| 存進 Zotero | `/paper-search` 把這次下載的論文連同補充材料存進 Zotero 的「SGLT2 心衰」分類 |
| 下載前先查庫 | `/paper-search` 這 20 篇裡哪些 Zotero 裡已經有了？沒有的再下載 |
| 補全缺的 PDF | `/paper-search` Zotero 裡「SGLT2 心衰」分類中沒有 PDF 的，下載補上 |
| 整理 | `/paper-search` 給這幾篇加上「待讀」標籤，再放進「綜述素材」分類 |
| 匯出 | `/paper-search` 把「SGLT2 心衰」分類匯出成 BibTeX；這三篇按 APA 格式列出參考文獻 |
| 找重複 | `/paper-search` 看看 Zotero 裡有哪些重複的條目 |

存進去是什麼樣子，見桌面擴展一節最後的[「存進 Zotero」](#1-桌面擴展)動圖。

- **不重複**：存之前按 DOI、PMID、題名查庫。已有的條目不再新建，只放進你說的分類（同一個條目同時在幾個分類裡，不是複製一份）；已有 PDF 的不再掛第二份，缺 PDF 的補上。
- **存進去什麼**：條目資訊（取自 Crossref、PubMed）、PDF 和補充材料；補充材料的標題和檔名帶 Supplementary。不想存補充材料，在設定視窗的 Zotero 頁關掉即可。
- **先給你看再寫**：寫入前 AI 先列出要新建、要補的條目，你同意後才寫；刪除只移到 Zotero 的垃圾桶。
- **重複條目**：只列出來，合併請在 Zotero 裡做。
- **影響因子和被引次數（可選）**：在設定視窗的 Zotero 頁開啟後，存進去時把期刊的影響因子、分區（JCR、中科院或新銳分區，可選）和被引次數寫進你選的欄位，預設和 Zotero One 外掛的位置一樣；只填空著的欄位，要更新時讓 AI 更新指標。影響因子和分區需要 EasyScholar key。

第一次用要在 Zotero 裡做兩件事，各做一次：

1. 在 Zotero 的「Settings → 進階」裡勾選「允許此電腦上的其他應用程式與 Zotero 通訊」（讀取文獻庫）。
2. 第一次寫入時 Zotero 會彈出授權視窗，選「Always Allow」（寫入文獻庫）。

## 更多文檔

[使用說明](docs/guide.zh-Hant.md)：[命令示例](docs/guide.zh-Hant.md#命令示例)、[工作方式](docs/guide.zh-Hant.md#工作方式)、[檢索來源](docs/guide.zh-Hant.md#檢索來源)、[Agent Skill](docs/guide.zh-Hant.md#agent-skill)、[全部命令](docs/guide.zh-Hant.md#全部命令)、[排障](docs/guide.zh-Hant.md#排障)。也可以在終端執行 `paper-search tools --pretty` 查看全部工具和參數，`paper-search <命令> --help` 查看某個命令的寫法和參數。

[更新記錄](CHANGELOG.md)：每個版本按安裝與配置、檢索與核對、開放下載、學校訂閱下載、進度視窗、下載結果、文檔七個方面列出。

## 路線圖

接下來計劃做這件事：

1. **進度膠囊優化**：提醒時機更准，學校登入頁能自動放行時不提前打擾；減少 Windows 上瀏覽器啟動、換頁時短暫跳到前台的情況，優化顯示效果。

完整計劃見 [路線圖](docs/ROADMAP.md)（英文），原理和程式碼結構見 [架構說明](docs/ARCHITECTURE.md)（英文）。還想要什麼功能，歡迎提 [Issue](https://github.com/dr-dumpling/PaperSearch/issues/new/choose) 和 PR；下載失敗或想支援某家出版社，請用對應的 Issue 模板，想自己加出版社規則見 [school/CONTRIBUTING.md](school/CONTRIBUTING.md)。

## 使用聲明

PaperSearch 只是把你在出版社網站、知網等資料庫上的檢索和下載操作自動化：在你本機的瀏覽器裡，用你本人或所屬機構的合法訂閱存取這些網站，不繞過付費牆，也不提供任何訂閱權限。

學校登入用你自己的帳號，程式預設限制每家出版社每小時的下載篇數（知網另有更嚴的限制），本專案不贊成批次抓取。請遵守各出版社、資料庫（包括知網）的使用條款和所屬機構的規定，下載的文獻僅限個人學習和研究使用；違反規定使用的後果由使用者自行承擔。

## 致謝

- 感謝 [LINUX DO 社區](https://linux.do/)：命令 + Skill 的路線和工作流改進來自社區交流與開源分享。

## License

[AGPL-3.0](LICENSE)，另提供商業授權。
