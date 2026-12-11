<p align="center">
  <img src="assets/logo/logo.svg" width="80" alt="PaperSearch のアイコン">
</p>

<h1 align="center">PaperSearch</h1>

<p align="center"><b>軽量・全自動の AI 文献オールインワンツール</b><br>
文献探しやジャーナルの確認から、全文のダウンロード、Zotero への保存まで。AI にひと言伝えるだけで、バックグラウンドで自動で済ませます。</p>

<p align="center"><a href="README.md">简体中文</a> | <a href="README.en.md">English</a> | <a href="README.zh-Hant.md">繁體中文</a> | 日本語 | <a href="README.ko.md">한국어</a> | <a href="README.fr.md">Français</a></p>

<p align="center">
  <a href="https://www.npmjs.com/package/papersearch"><img src="https://badgen.net/npm/v/papersearch?style=flat" alt="npm"></a>
  <a href="https://nodejs.org/"><img src="https://badgen.net/npm/node/papersearch?style=flat" alt="必要な Node.js のバージョン"></a>
  <a href="#1-デスクトップ拡張機能"><img src="https://img.shields.io/badge/school%20login-eduGAIN%20%2B%20OpenAthens-7284CE?style=flat-square" alt="学校購読ダウンロード：eduGAIN の学術認証フェデレーションと OpenAthens"></a>
  <a href="docs/guide.ja.md#agent-skill"><img src="https://img.shields.io/badge/Agent%20Skill-bundled-D97757?style=flat-square" alt="同梱の Agent Skill"></a>
  <a href="#クイックスタート"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-555555?style=flat-square" alt="macOS と Windows に対応"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-2F9E44?style=flat-square" alt="AGPL-3.0 ライセンス"></a>
</p>

<p align="center">
  <a href="#デモ動画">デモ動画</a> · <a href="#クイックスタート">クイックスタート</a> · <a href="#1-デスクトップ拡張機能">デスクトップ拡張機能</a> · <a href="#2-api-キー">API キー</a> · <a href="#3-zotero">Zotero</a> · <a href="docs/guide.ja.md">使い方</a> · <a href="docs/ARCHITECTURE.md">アーキテクチャ</a> · <a href="docs/ROADMAP.md">ロードマップ</a> · <a href="https://github.com/dr-dumpling/PaperSearch/issues/new/choose">問題を報告</a>
</p>

PaperSearch は `paper-search` コマンドと同梱の Skill を提供します。インストールすると、Claude Code、Codex、DeepSeek、GLM、Kimi Code、Qwen Code、CodeBuddy など、ローカルのコマンドを実行できる AI ツールが次のことを代わりに行います：

- **論文を検索**：PubMed、OpenAlex、Crossref、arXiv、SSRN、ERIC など、キー不要のデータソース 30 近くを検索できます。分野（医学、工学、経済、社会科学、教育、人文など。[分野ごとの検索ソース](docs/guide.ja.md#検索ソース)を参照）に合わせてソースを選び、関連度の高い順・新しい順・被引用数の多い順で取れます。重複を DOI でまとめ、DOI を確認します。中国語の文献を探すときは CNKI も検索します（複数の条件の組み合わせ、出版年の指定、博士論文または修士論文だけの検索ができます）。
  <br><img src="assets/images/06-search-flow.en.png" width="800" alt="分野ごとの検索：質問 → AI が分野グループを選ぶ → そのグループのソースを同時に検索（どのグループにも OpenAlex と Crossref が入ります）→ DOI で重複をまとめる → 総数とソースごとのヒット数。漏れなく探すときは分野横断グループを加えます">
  <details><summary>11 の分野グループのソースを表示</summary><img src="assets/images/06-search-groups.en.png" width="460" alt="11 の分野グループとそのソース：医学、コンピュータ科学、工学、物理、数学、化学、経済、社会科学、教育、人文、分野横断。どのグループにも OpenAlex と Crossref が入り、* はキーが必要なソース"></details>
- **本文スニペットを検索**：質問に答える論文本文の原文段落（方法、パラメータ、結果）を出典付きで探します。Sciverse または Semantic Scholar から全分野を検索し、どちらかのキーがあれば使えます（Sciverse を推奨）。
- **雑誌の IF と四分位を調べる**：EasyScholar で JCR インパクトファクターと JCR 四分位を調べます。
- **被引用と参考文献を調べる**：1 本の論文から、それを引用している研究と、それが引用している文献をたどります。
- **全文 PDF と補足資料をダウンロード**：
  - OA 論文：そのままダウンロードします。
  - 非 OA 論文：「[学校購読ダウンロード](#1-デスクトップ拡張機能)」（推奨）か [API キー](#2-api-キー) を設定して使います。
  - CNKI の文献：学校の購読契約で PDF をダウンロードします（[デスクトップ拡張機能](#1-デスクトップ拡張機能)が必要）。使う前に[利用に関する声明](#利用に関する声明)をお読みください。
- **Zotero に保存**：ダウンロードした論文を補足資料ごと、パソコンの Zotero に保存します。保存前にライブラリを確認するので二重には保存しません。PDF のないアイテムを探して補う、タグやコレクションを整理する、参考文献を書き出すこともできます。プラグインもアカウントも不要で、すべてパソコンの中で完結します。

<p align="center"><img src="assets/images/01-overview.en.png" width="840" alt="PaperSearch でできること：論文検索、本文スニペット検索、雑誌の IF と四分位、被引用と参考文献、全文と補足資料のダウンロード、Zotero への保存"></p>

## デモ動画





https://github.com/user-attachments/assets/57fcb287-843c-4730-b0c4-8091c3bedf7a





## クイックスタート

### 1. インストール

お使いの AI ツール（Claude Code、Codex、DeepSeek、GLM、Kimi Code、Qwen Code、CodeBuddy など、どれでも構いません）に次の一文を送ります：

```text
PaperSearch の Skill をインストールしてください：npx skills add dr-dumpling/PaperSearch -g -y
Node.js 22 以上（Windows では Git も）がなければ、先にインストールしてください。
インストールが終わったら、「/paper-search 設定を開始してください」と送って設定を始めるよう教えてください。
```

インストールできたら Skill を呼び出して、次の一文を送ります：

```text
/paper-search 設定を開始してください
```

AI はインストールするかを一度だけ尋ね、同意するとコマンドラインプログラムとデスクトップ拡張機能をまとめてインストールし、設定ウィンドウを開いてから学校を尋ねます。

<p align="center"><img src="assets/animations/01-install.en.webp" width="840" alt="インストールのデモ：AI に一文を送ると Skill をインストール。Skill を呼び出して「設定を開始してください」と言うと、AI は一度だけ確認し、同意するとコマンドラインプログラムとデスクトップ拡張機能を 1 つのコマンドでインストールして、設定ウィンドウが開く"></p>

### 2. 設定時にデスクトップ拡張機能を追加

その一度の確認に[デスクトップ拡張機能](#1-デスクトップ拡張機能)も含まれます。学校購読ダウンロード（学校のアカウントで非 OA 論文の全文と補足資料をダウンロード）、進捗カプセル、設定ウィンドウはこれで使えます。約 100 MB、Chrome か Edge が必要です（どちらもなければ Chrome を一緒にインストールします）。同意するとコマンドラインプログラムと一緒にインストールし、設定ウィンドウを開いてから、学校を尋ねて設定します。グラフィカル画面のないコンピューター（サーバーなど）では、この拡張機能はインストールせず、尋ねもしません。

<p align="center"><img src="assets/animations/02-config.en.webp" width="840" alt="設定のデモ：AI が学校を尋ね、答えると設定する。設定ウィンドウで Crossref の連絡用メールアドレスを入力して「テスト」を押して保存し、Zotero ページでインパクトファクターと被引用数の書き込みをオンにして、分区の種類と書き込むフィールドを選ぶ"></p>

### 3. 必要に応じて API キーを入力

インストール後は次の二通りです：

- **デスクトップ拡張機能を入れた場合**：開いた設定ウィンドウの最初のページに 4 つのページが並びます。API key 以外は変えなくても使えます：
  - **API key**：AI は推奨の 6 項目（「推奨設定」の 5 項目と「本文スニペット検索」の Sciverse）すべての入力を勧めます。YesCaptcha（サイトの認証で使用）、EasyScholar（インパクトファクターと四分位）、OpenAlex（論文検索、被引用文献と参考文献）、Sciverse（本文スニペット検索）、Unpaywall のメールアドレス（無料の全文を探す）、Crossref のメールアドレス（DOI の確認）。キーごとに「テスト」で確認できます。
  - **ダウンロード**：ダウンロード先の場所、並列か順次か。
  - **待機と通知**：学校のログインを待つ時間、システム通知。
  - **Zotero**：論文を Zotero に保存する場合は、ここで設定します。

  あとで変えるときは、AI に設定を開いてもらうか、カプセルの歯車を押します。
- **入れていない場合**（グラフィカル画面のないコンピューター、または拡張機能を断った場合）：AI が EasyScholar、Sciverse と 2 つの連絡用メールアドレスを勧めます（[API キー](#2-api-キー)も参照）。ターミナルで `paper-search setup` を実行して入力します（入力内容は表示されません）。入力後、AI がキーごとに使えるかテストし、既定のダウンロード先を尋ねます。

### 4. 使い始める

設定が済んだら、PaperSearch の Skill を呼び出して、調べたい内容を伝えます。たとえば：

| やりたいこと | 伝え方の例 |
|---|---|
| 論文を検索 | `/paper-search` 2020 年以降の、SGLT2 阻害薬による心不全治療のランダム化比較試験を探して、DOI を確認してください |
| 本文スニペットを検索 | `/paper-search` これらの試験の主要評価項目は、原文でどう定義されていますか？原文を何か所か抜き出してください |
| 雑誌の IF と四分位を調べる | `/paper-search` 掲載誌はどこですか？それぞれのインパクトファクターと四分位は？ |
| 被引用と参考文献を調べる | `/paper-search` DAPA-HF 試験の発表後、どんな研究がこれを引用していますか |
| 全文と補足資料をダウンロード | `/paper-search` これらの論文の全文と補足資料を、指定したフォルダにダウンロードしてください |
| Zotero に保存 | `/paper-search` ダウンロードした論文を補足資料ごと Zotero の「SGLT2 心不全」コレクションに保存して |
| Zotero で足りない PDF を補う | `/paper-search` Zotero の「SGLT2 心不全」コレクションで PDF がないものをダウンロードして補って |

**結果：**

<p align="center"><img src="assets/images/02-chat-results.en.webp" width="840" alt="結果：論文検索、本文スニペット検索、雑誌の IF と四分位、被引用と参考文献の結果は会話の中にそのまま表示される"></p>

<p align="center"><img src="assets/images/03-results.en.webp" width="840" alt="結果：会話にダウンロードした 6 件と、それぞれの補足資料の数が表示される。補足資料があるとダウンロード先に論文ごとのフォルダができ、補足資料は supplements/ に入る"></p>

<p align="center"><img src="assets/images/04-results-zotero.en.webp" width="840" alt="Zotero に保存：AI が 3 件の論文を Zotero のコレクション「SGLT2 heart failure」に保存。Zotero では各論文に PDF と補足資料が付き、インパクトファクター、四分位、被引用数が Library Catalog、Call Number、Loc. in Archive に入る"></p>

- 検索結果、本文スニペット、雑誌の指標、被引用は、会話の中にそのまま表示します。
- ダウンロードのたびに、ダウンロード先に `年月日-時分秒_PaperSearchDownload` フォルダを作ります。PDF はその中に直接置き、補足資料を取得できた論文は個別のフォルダに分けて、PDF、補足資料（supplements/）をまとめて入れます。各論文の PDF と補足資料は、その論文のダウンロード時にまとめて完了します。取得できなかった論文は理由をお知らせします。

## オプション設定

機能の比較：

| | インストールだけで使える |  API キー | デスクトップ拡張機能 |
|---|:---:|:---:|:---:|
| **検索** | | | |
| &emsp;論文検索、被引用と参考文献 | ✅ | — | — |
| &emsp;検索ソースの追加、上限の引き上げ | — | ✅ | — |
| **雑誌と本文** | | | |
| &emsp;インパクトファクターと四分位 | — | ✅ | — |
| &emsp;本文スニペット検索 | — | ✅ | — |
| **ダウンロード** | | | |
| &emsp;OA 論文のダウンロード | ✅ | — | — |
| &emsp;非 OA 論文のダウンロード | — | ✅（Elsevier、Springer） | ✅（主要出版社 30 社以上） |
| &emsp;補足資料のダウンロード | — | — | ✅ |
| **Zotero** | | | |
| &emsp;Zotero への保存、ライブラリの読み取りと整理 | ✅（Zotero 10 以降） | — | — |

### 1. デスクトップ拡張機能

デスクトップ拡張機能は PaperSearch にブラウザーとウィンドウを加えます。学校購読ダウンロード、補足資料、確認ページの自動通過、進捗カプセル、設定ウィンドウはこれで使えます。グラフィカル画面と Google Chrome（Chrome がなければ Microsoft Edge）が必要です。

**学校購読ダウンロード**：オープンな入手先で取得できない論文は、学校の購読を利用してダウンロードできます。プログラムが学校の加盟する学術認証フェデレーション経由で出版社にログインし、学校のアカウントでダウンロードします。設定時に学校名を伝えるだけで、ログインして非 OA 論文をダウンロードできます。

1. [eduGAIN](https://edugain.org/) で相互接続されたフェデレーション経由（中国の CARSI、香港の HKAF、シンガポールの SGAF など）。
2. 自国のフェデレーションに加盟していない学校でも、[OpenAthens](https://www.openathens.net/) の利用権があれば、それを経由してログインできます。

**対応している学術認証フェデレーション**

<p align="center"><img src="assets/images/05-federation-map.en.png" width="840" alt="学校購読ダウンロードを使える国と地域：自国の学術認証フェデレーション（eduGAIN）経由で、アジア、ヨーロッパ、アメリカ大陸、オセアニア、アフリカの 76 の国と地域。台湾、タイ、フィリピンなどは OpenAthens 経由"></p>

<details>
<summary>国ごとのフェデレーションを表示（大陸・地域別）</summary>

| 大陸 | 地域 | 対応済み（地域：フェデレーション） |
|---|---|---|
| アジア | 東アジア | 中国本土・マカオ：CARSI、中国本土の研究機関：CSTCloud（中国科技雲連盟）、香港：HKAF、日本：GakuNin（学認）、韓国：KAFE、台湾：OpenAthens 経由 |
| アジア | 東南アジア | シンガポール：SGAF、マレーシア：SIFULAN、タイ・フィリピンなど：OpenAthens 経由 |
| アジア | 南アジア | インド：INFED、スリランカ：LIAF、バングラデシュ：TIGERfed、パキスタン：PKIFED |
| アジア | 西アジア | トルコ：YETKİM、サウジアラビア：Maeen、キプロス：CyNet、イスラエル：IUCC、イラン：IRFED、アゼルバイジャン：AzScienceNet、オマーン：OMREN |
| ヨーロッパ | 西ヨーロッパ | イギリス：UK federation、アイルランド：Edugate、フランス：RENATER、オランダ：SURFconext、ベルギー：Belnet、ルクセンブルク：eduID Luxembourg |
| ヨーロッパ | 北ヨーロッパ | デンマーク（アイスランド・グリーンランドを含む）：WAYF、スウェーデン：SWAMID、フィンランド：Haka、ノルウェー：Feide |
| ヨーロッパ | 中央ヨーロッパ | ドイツ：DFN-AAI、スイス：Switch edu-ID、オーストリア：ACOnet、ポーランド：PIONIER.Id、チェコ：eduID.cz、スロバキア：safeID、ハンガリー：eduId.hu |
| ヨーロッパ | 南ヨーロッパ | スペイン：SIR、ポルトガル：RCTSaai、イタリア：IDEM、ギリシャ：GRNET、マルタ：RiċerkaNET、スロベニア：ArnesAAI、クロアチア：AAI@EduHr、セルビア：iAMRES、モンテネグロ：IDeduME、北マケドニア：AAIEduMk、アルバニア：RASH、ブルガリア：BIF、ルーマニア：RoEduNetID |
| ヨーロッパ | 東ヨーロッパ | エストニア：TAAT、ラトビア：LAIFE、リトアニア：LITNET FEDI、ベラルーシ：FEBAS、ウクライナ：PEANO、モルドバ：LEAF |
| アメリカ大陸 | 北アメリカ | アメリカ：InCommon、カナダ：CAF |
| アメリカ大陸 | 中央アメリカ | メキシコ：FENIX |
| アメリカ大陸 | 南アメリカ | ブラジル：CAFe、チリ：COFRe、コロンビア：COLFIRE、エクアドル：MINGA |
| オセアニア | オーストラリアとニュージーランド | オーストラリア：AAF、ニュージーランド：Tuakiri |
| アフリカ | 東アフリカ | ウガンダ：RIF、ケニア：RAFIKI、タンザニア：TERNET IF、マラウイ：MAREN、ザンビア：FIDERN |
| アフリカ | 西アフリカ | ナイジェリア：NgRENID、ガーナ：GARNET、ブルキナファソ：eduID.bf、トーゴ：eduID.tg |
| アフリカ | 北アフリカ・南部アフリカ | モロッコ：eduIDM、南アフリカ：SAFIRE |

</details>

- 各フェデレーションの正式名称、学校数、実際にテストした学校は、[学術フェデレーション対応表](skills/paper-search/references/federation-support.md)を参照してください。
- 学校にログインできない場合や、自分の学校への対応を希望する場合は、「School sign-in problem or school request」テンプレートで [Issue を作成](https://github.com/dr-dumpling/PaperSearch/issues/new?template=school-login.yml)し、学校名、公式サイトのドメイン、問題が起きた出版社と論文の DOI を書いてください。

- **学校のアカウントだけで使える**：キーを別途取得する必要はありません。出版社の API キーが対応するのは Elsevier と Springer の 2 社だけです。
- **出版社ごとの細かな対応**：ダウンロードの共通の流れを徹底的に最適化したうえで、30 社以上の出版社ごとに専用のルールを用意しています。機関ログインの入口の場所や、PDF と補足資料の取得方法は各出版社の実際の仕様に合わせているため、より正確に、取りこぼし少なくダウンロードできます。主な対象出版社：
  - 総合：Elsevier（Cell、Lancet を含む）、Springer Nature（Nature、BMC を含む）、Wiley、Oxford Academic、Taylor & Francis、Sage、PNAS、Science
  - 医学：NEJM、JAMA、AHA、ASH、Wolters Kluwer、Karger、Thieme
  - 理工学：ACS、IEEE、ACM
  - 全リストは [出版社対応表](skills/paper-search/references/publisher-support.md)を参照
  - ほかの出版社への対応が必要な場合は、アクセス権のある論文の DOI を添えて [Issue を作成](https://github.com/dr-dumpling/PaperSearch/issues/new/choose)してください。対応ルールは継続して保守・更新しています。
- **確認ボックスを自動でクリック**：ボット確認が出ると、プログラムが自動で位置を特定してクリックし、サイトに通されるとダウンロードを続けます。通過できないときだけお知らせします。
- **バックグラウンドで邪魔をしない**：ブラウザはバックグラウンドで動作します。画面の隅の進捗カプセルに進捗が表示され、学校へのログインや手動の確認が必要になると琥珀色に変わります。クリックするとブラウザに切り替わり、対応が終わるとプログラムがダウンロードを再開します。

インストール：

```bash
paper-search school install                # インストール時に学校を選択
paper-search school status --format text   # インストールできたか確認
```

**進捗カプセル**

<p align="center"><img src="assets/animations/03-school-capsule.en.webp" width="840" alt="進捗カプセル：ダウンロード中は小さなカプセルになり、ポインタを重ねると論文ごとの進捗を表示。Dock に最小化してもダウンロードは続き、クリックで元に戻る"></p>

**自動で確認を通過**

<p align="center"><img src="assets/animations/04-school-verify.en.webp" width="840" alt="自動で確認を通過：ボット確認のページで止められても自動で通過し、操作は不要"></p>

**学校への自動ログイン**

<p align="center"><img src="assets/animations/05-school-signin.en.webp" width="840" alt="学校への自動ログイン：機関ログインを自動でクリックし、学校を入力して学校のログインページへ進む"></p>

**必要なときにお知らせ**

<p align="center"><img src="assets/animations/06-school-attention.en.webp" width="840" alt="必要なときにお知らせ：学校へのログインが必要になるとカプセルが黄色に変わる。クリックでブラウザに切り替え。この論文をスキップすることもできる"></p>

**終了時の一覧**

<p align="center"><img src="assets/animations/07-school-finish.en.webp" width="840" alt="終了時の一覧：待ちたくない論文はスキップ。終わると結果を一覧にし、取得できなかった論文には理由を明記。タイトルをクリックすると自分のブラウザで開く"></p>

**Zotero に保存**

<p align="center"><img src="assets/animations/08-zotero.en.webp" width="840" alt="Zotero に保存：同じ論文を Zotero の新しいコレクションに PDF ごと保存し、インパクトファクター、四分位・分区、被引用数をアイテムのフィールドに書き込む"></p>

### 2. API キー

用途別に 5 つのグループに分かれています。必要なグループのキーを取得し（メールアドレスはそのまま入力するだけで、取得は不要です）、[クイックスタートの手順 3](#3-必要に応じて-api-キーを入力) のどちらかの方法で入力します。

#### 推奨設定

| 機能 | 入力するキー | 取得先 |
|---|---|---|
| 学校購読ダウンロード時のサイトの認証 | `YESCAPTCHA_KEY` | [YesCaptcha](https://yescaptcha.com/i/E9n1T5/)（[取得ガイド](https://docs.qq.com/aio/DTUhYbkVjektKeHdV)） |
| インパクトファクターと四分位 | `EASYSCHOLAR_KEY` | [EasyScholar](https://www.easyscholar.cc/)（[取得ガイド](https://docs.qq.com/aio/DTUxwZ3hUckVtZVJN)） |
| 論文検索、被引用文献と参考文献 | `OPENALEX_API_KEY` | [OpenAlex](https://openalex.org/settings/api-key)（[取得ガイド](https://docs.qq.com/aio/DTWF3bnV6S1BVSU1m)） |
| ダウンロード時に無料の全文を探す | `PAPER_SEARCH_UNPAYWALL_EMAIL` | 取得不要（[Unpaywall の説明](https://unpaywall.org/products/api)） |
| 論文検索と DOI の実在確認 | `CROSSREF_MAILTO` | 取得不要（[Crossref の説明](https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/)） |


#### 本文スニペット検索（推奨）

| 機能 | 入力するキー | 取得先 |
|---|---|---|
| より正確な本文スニペット検索、全分野対応 | `SCIVERSE_API_TOKEN` | [Sciverse](https://sciverse.space/tokens)（[取得ガイド](https://docs.qq.com/aio/DTVZXbkFKbmVIR0JS)） |
| 本文スニペットを追加（申請に手間、任意） | `SEMANTIC_SCHOLAR_API_KEY` | [Semantic Scholar](https://www.semanticscholar.org/product/api)（[取得ガイド](https://docs.qq.com/aio/DTW9RdFVHc2hJUmpx)） |

#### 検索の高速化・安定化（任意）

| ソース | 入力するキー | 取得先 |
|---|---|---|
| PubMed | `PUBMED_API_KEY` | [NCBI](https://ncbiinsights.ncbi.nlm.nih.gov/2017/11/02/new-api-keys-for-the-e-utilities/) |
| CORE | `CORE_API_KEY` | [CORE](https://core.ac.uk/services/api) |

#### 購読全文のダウンロード（任意）

| 出版社 | 入力するキー | 取得先 |
|---|---|---|
| Elsevier | `ELSEVIER_API_KEY`。学外から購読論文をダウンロードするには `ELSEVIER_INSTTOKEN` も必要 | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY` | [Springer Nature](https://dev.springernature.com/) |

#### 検索ソースを追加（任意）

| ソース | 入力するキー | 取得先 |
|---|---|---|
| Web of Science | `WOS_API_KEY` | [Clarivate](https://developer.clarivate.com/apis) |
| IEEE Xplore | `IEEE_API_KEY` | [IEEE](https://developer.ieee.org/docs/read/Searching_the_IEEE_Xplore_Metadata_API) |
| ScienceDirect、Scopus | `ELSEVIER_API_KEY`（上と同じキー） | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY`（上と同じキー） | [Springer Nature](https://dev.springernature.com/) |

設定は `~/.config/paper-search-cli/config.json` に保存され、本人だけが読めます。ダウンロード先、プロキシ、自動更新などのその他の設定は [使い方 · その他の設定](docs/guide.ja.md#その他の設定) を参照してください。

### 3. Zotero

Zotero 10 で、ほかのソフトウェアが Zotero と通信して操作できる機能が追加されました。PaperSearch はこの機能に対応し、Zotero を直接操作して読み書きできます。

| やりたいこと | 伝え方の例 |
|---|---|
| Zotero に保存 | `/paper-search` 今回ダウンロードした論文を補足資料ごと Zotero の「SGLT2 心不全」コレクションに保存して |
| ダウンロード前にライブラリを確認 | `/paper-search` この 20 本のうち Zotero にすでにあるのはどれ？ないものだけダウンロードして |
| 足りない PDF を補う | `/paper-search` Zotero の「SGLT2 心不全」コレクションで PDF がないものをダウンロードして補って |
| 整理 | `/paper-search` この数本に「あとで読む」タグを付けて、「総説の資料」コレクションに入れて |
| 書き出し | `/paper-search` 「SGLT2 心不全」コレクションを BibTeX で書き出して。この 3 本は APA 形式で参考文献にして |
| 重複を探す | `/paper-search` Zotero で重複しているアイテムを見せて |

実際の様子は、[デスクトップ拡張機能](#1-デスクトップ拡張機能)の最後のデモ「Zotero に保存」をご覧ください。

- **二重に保存しない**：保存前に DOI、PMID、タイトルでライブラリを確認します。すでにあるアイテムは新しく作らず、指定のコレクションに入れるだけです（1 つのアイテムが複数のコレクションに入り、コピーは作りません）。PDF のあるアイテムに 2 つ目は付けず、ない場合は補います。
- **保存する内容**：アイテムの情報（Crossref、PubMed から取得）、PDF、補足資料。補足資料のタイトルとファイル名には Supplementary が付きます。補足資料を保存しない場合は、設定ウィンドウの Zotero ページでオフにします。
- **書き込む前に確認**：AI は新しく作るアイテムや補うアイテムを先に一覧にし、同意を得てから書き込みます。削除は Zotero のゴミ箱に移すだけです。
- **重複**：一覧にするだけです。統合は Zotero で行ってください。
- **インパクトファクターと被引用数（任意）**：設定ウィンドウの Zotero ページでオンにすると、保存時に雑誌のインパクトファクター、JCR 四分位、被引用数を選んだフィールドに書き込みます。既定の位置は Zotero One プラグインと同じです。空のフィールドだけに書き、更新したいときは AI に頼みます。インパクトファクターと四分位には EasyScholar キーが必要です。

Zotero で一度ずつ、2 つの操作が必要です：

1. Zotero の「設定 → 詳細」で「このコンピュータ上の他のアプリケーションが Zotero と通信できるようにする」にチェックを入れる（ライブラリの読み取り）。
2. 初めて書き込むときに Zotero が許可を求めるダイアログを出すので、「常に許可」を選ぶ（ライブラリへの書き込み）。

## その他のドキュメント

[使い方](docs/guide.ja.md)：[コマンド例](docs/guide.ja.md#コマンド例)、[仕組み](docs/guide.ja.md#仕組み)、[検索ソース](docs/guide.ja.md#検索ソース)、[Agent Skill](docs/guide.ja.md#agent-skill)、[コマンド一覧](docs/guide.ja.md#コマンド一覧)、[トラブルシューティング](docs/guide.ja.md#トラブルシューティング)。ターミナルで `paper-search tools --pretty` を実行して、すべてのツールと引数を確認することもできます。個々のコマンドの書き方と引数は `paper-search <コマンド> --help` で確認できます。

[更新履歴](CHANGELOG.md)（中国語）：各バージョンの変更を、インストールと設定、検索と確認、オープンダウンロード、学校購読ダウンロード、進捗ウィンドウ、ダウンロード結果、ドキュメントの 7 項目に分けて記載しています。

## ロードマップ

次に取り組む予定のこと：

1. **進捗カプセルの改善**：通知のタイミングをより正確にし、学校のログインページを自動で通過できるときは先に知らせないようにします。Windows でブラウザの起動時やページ切り替え時に一瞬前面に出ることを減らし、表示も改善します。

計画の全体は [ロードマップ](docs/ROADMAP.md)（英語）、仕組みとコード構成は [アーキテクチャ](docs/ARCHITECTURE.md)（英語）を参照してください。ほしい機能があれば [Issue](https://github.com/dr-dumpling/PaperSearch/issues/new/choose) や PR をお寄せください。ダウンロードの失敗や出版社への対応の要望は対応する Issue テンプレートを使ってください。出版社のルールを自分で追加する方法は [school/CONTRIBUTING.md](school/CONTRIBUTING.md) にあります。

## 利用に関する声明

PaperSearch は、出版社のウェブサイトや CNKI などのデータベースであなたが行う検索とダウンロードを自動化するだけです。あなたのパソコンのブラウザで、あなた本人または所属機関の正規の購読契約を使ってこれらのサイトにアクセスします。ペイウォールを回避することはなく、購読権限を提供することもありません。

学校へのログインにはあなた自身のアカウントを使います。プログラムは既定で出版社ごとに 1 時間あたりのダウンロード件数を制限しており（CNKI にはさらに厳しい制限があります）、本プロジェクトは一括での収集を推奨しません。各出版社・データベース（CNKI を含む）の利用規約と所属機関の規定を守り、ダウンロードした文献は個人の学習と研究にのみ使用してください。規定に反する利用の結果は利用者自身が負うものとします。

## 謝辞

- [LINUX DO コミュニティ](https://linux.do/) に感謝します：コマンド + Skill という方針とワークフローの改善は、コミュニティでの交流とオープンな共有から生まれました。

## ライセンス

[AGPL-3.0](LICENSE)。商用ライセンスも提供しています。
