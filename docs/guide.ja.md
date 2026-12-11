# PaperSearch 使い方

インストール、API キー、機関ダウンロードの設定は [README](../README.ja.md) を参照してください。以下のコマンドはターミナルやスクリプトから直接実行することもでき、出力は既定で JSON です。

## コマンド例

```bash
# 論文を検索（キーが不要なソースの組み合わせ）
paper-search search "machine learning clinical prediction" --sources no-key --max-results 5 --pretty

# ソースを 1 つ指定（例：PubMed）
paper-search search "SGLT2 inhibitor heart failure" --platform pubmed --max-results 10 --pretty

# DOI を 1 件確認
paper-search run get_paper_by_doi --arg doi="10.1038/nature12373" --pretty

# 被引用論文。参考文献は get_paper_citations を get_paper_references に替える
paper-search run get_paper_citations --arg doi="10.1038/nature12373" --pretty

# 雑誌のインパクトファクターと四分位（EasyScholar のキーが必要）
paper-search journal-metrics "Nature" "BMJ" --pretty

# 本文から Methods の書き方を探す（Sciverse か Semantic Scholar のキーが必要、Sciverse を推奨）
paper-search run search_snippets --arg query="propensity score matching" --arg limit=3 --pretty

# 1 件ダウンロード
paper-search download "<DOI>" --platform crossref

# PDF と補足資料を一括ダウンロード（content には pdf、supplements、またはその両方を指定。省略すると PDF のみ）
paper-search run download_batch --json-args '{"items":[{"doi":"<DOI-1>"},{"doi":"<DOI-2>"}],"content":"pdf,supplements"}'

# ダウンロードできなかった論文とその理由
paper-search failures --format text

# Zotero：いま読み書きできるか（起動していなければ open で起動）
paper-search zotero --format text
paper-search zotero open

# Zotero のコレクションで PDF がないアイテムとその DOI
paper-search run zotero_items --json-args '{"collection":"SGLT2 心不全","missingPdf":true}'

# ダウンロードフォルダを Zotero に保存：dryRun は内容を一覧にするだけ。外すと書き込む
paper-search run zotero_save --json-args '{"folder":"<ダウンロードフォルダ>","collection":"SGLT2 心不全","dryRun":true}'
```

## 仕組み

```text
ユーザーの文献リクエスト
│
├─ 論文を探す、DOI/PMID を確認 → paper-search search（Crossref、PubMed、OpenAlex など）
│    └─ 項目を確認し、全文が必要 → 下の「ダウンロード」へ
├─ 被引用論文、参考文献 → paper-search run get_paper_citations / get_paper_references
├─ インパクトファクター、四分位 → paper-search journal-metrics（EasyScholar のキーが必要）
├─ Methods の書き方、パラメータを探す → paper-search run search_snippets（Sciverse か Semantic Scholar のキーが必要）
├─ Zotero に保存、PDF のないアイテムを探す → paper-search zotero / run zotero_*（パソコンの Zotero）
│
└─ 本文、補足資料のダウンロード → paper-search download / run download_with_fallback / run download_batch
     同じダウンロードコマンドで、順に試す：
     ├─ ① オープンダウンロード（標準で利用可）：ソース自身のダウンロード、PMC、Unpaywall、DOI の指すレコードページ、出版社 API
     ├─ ② Sci-Hub フォールバック（既定でオン、オフにできる；2021 年以前に発表された論文のみ）
     ├─ ③ 機関ダウンロード（デスクトップ拡張機能）：ブラウザが学校の加盟する学術認証フェデレーションか OpenAthens 経由で学校にログインし、出版社サイトから PDF と補足資料を取得
     ├─ ④ arXiv プレプリント：それまでに正式な出版版が得られなかった場合だけ使い、プレプリントと明記
     ├─ 各段階で得たファイルは 1 ページ目の DOI とタイトルを確認。一致すれば保存し、以降の段階は試さない
     └─ どれでも得られない → paper-search failures で理由を説明
```

### 2 つのダウンロード方法

|  | オープンダウンロード（既定） | 機関ダウンロード（デスクトップ拡張機能） |
|---|---|---|
| すぐ使えるか | インストールすればすぐ使える | 別途インストールが必要：`paper-search school install` |
| 得られるもの | オープンアクセスの本文 | 学校が購読している本文。ルールのある出版社では補足資料も取得 |
| 取得方法 | プログラムが直接ダウンロード、通常数秒、ログイン不要：ソース自身のダウンロード、メタデータ内の PDF アドレス、PubMed Central、Unpaywall、DOI の指すレコードページ（Zenodo や大学の機関リポジトリなど）、出版社 API（自分の Elsevier/Springer キー）。最後に既定でオンの Sci-Hub フォールバック（2021 年以前に発表された論文のみ） | Chrome を開き、学校の加盟する学術認証フェデレーションか OpenAthens 経由で学校にログインし、出版社サイトで PDF を取得 |
| ユーザーの作業 | なし | ブラウザで学校にログイン。確認はプログラムが自動で通過し、手動の操作が必要なときは案内に従う |

どちらの方法も同じダウンロードコマンドを使います。まずオープンダウンロードを試し、得られない場合、デスクトップ拡張機能がインストールされていれば学校の権限で続けます。

- 数十〜数百件は `download_batch` を 1 回使います：各論文はまずオープンな入手先を試し、本文が得られなかったものはすぐ機関ダウンロードに回し、両方が同時に進みます。学校ログインは開始から数秒で表示されます。終了後、`paper-search failures` がダウンロードできなかった論文を 5 つに分類します：アクセス権なし（ページの文言などの根拠付き）、要対応（ログイン、確認、待機など）、外部要因（サイト、学校、ネットワークの問題）、未対応（PaperSearch 側で規則を追加予定、スクリーンショットの場所付き）、原因不明。
- 機関ダウンロードは既定で 1 件ずつ進めます。設定ウィンドウの「ダウンロード」ページで「同時ダウンロード」を「並列」にし、「異なる出版社」の社数と「同じ出版社」の件数を設定すると、同じダウンロード用ブラウザで論文ごとにウィンドウを開いて同時にダウンロードし、学校へのログインは 1 回で済みます。
- 一括ダウンロードが途中で止まったり中断されたりしたときは、AI に「続きをダウンロードして」と伝えます。前回の一括ダウンロードの実行記録をもとに、取得できなかった本文と補足資料だけを補い、元の一括ダウンロードのフォルダに保存します。
- arXiv の論文はまず正式な出版版を探し、どれも得られなかった場合だけプレプリントをダウンロードします。結果には `version: "preprint"` と書かれ、わかっている場合は正式版の DOI を添えます。
- Sci-Hub を使わない場合は、`download_with_fallback` / `download_batch` で `"useSciHub": false` を指定します。2022 年以降に発表された論文は、もともと Sci-Hub では探しません（Sci-Hub はそれ以降、新しい論文を収録していません）。
- PDF はすべて 1 ページ目の DOI とタイトルを確認します。一致しないものは成功とせず、別に保管して確認待ちにします。

### ダウンロード結果

ダウンロードのたびに、ダウンロード先に `<年月日-時分秒>_PaperSearchDownload` フォルダを作り、今回の論文はすべてその中に入ります。PDF はこのフォルダに直接置きます。補足資料を取得できた論文は個別のフォルダに分け、本文とその論文の `supplements/`（元のファイル名のまま）を入れます。補足資料を取得できなかった論文は PDF のまま並べて置きます。本文のファイル名は「雑誌略称_年月_タイトル」です（年月は論文が最初に発表された年月）。同じ名前の PDF には短い番号を自動で付け、上書きしません。2 本の論文の名前が同じときは、後の論文のフォルダ名に `_2` を付けます。問題が起きた論文や確認が必要な論文の診断記録とスクリーンショットは、ダウンロード先ではなく PaperSearch 自身の実行記録（`~/.local/share/paper-search-cli/runs/`、30 日後に自動削除）に置き、問題を調べるときに使います。ログイン情報を含むことがあるので、他人に渡さないでください。雑誌名や年がわからないときは「未知期刊」「未知年份」と書きます。論文 1 本のダウンロードで返される JSON に各ファイルの実際の場所が書かれています。

一括ダウンロードでは `folderName` でその回に名前を付けられます。フォルダ名はその名前のままになり、時刻は付きません。一括ダウンロードのフォルダには `_run/` もあり、その回のダウンロード要求（`batch-args.json`）、進捗記録（`batch.log`）、実行ごとの記録（続きのダウンロードも含む）、論文ごとの結果一覧 `article_index.csv`（PDF、ソース、補足資料、失敗理由、保存先フォルダ。ダウンロード中は 25 件ごとに更新され、Excel でそのまま開けます）が入ります。

## 検索ソース

分野別に検索するとき（`--sources <分野>`。AI ツールは質問から自動で選びます）、各分野は次のソースを検索します。

| 分野 | `--sources` | 検索するソース |
|---|---|---|
| 医学、生命科学 | `medicine` | PubMed、Europe PMC、PubMed Central、OpenAlex、Crossref |
| コンピュータ科学、AI | `cs` | OpenAlex、arXiv、OpenReview、ACM、Crossref、Semantic Scholar* |
| 工学 | `engineering` | OpenAlex、Crossref、OSTI、arXiv、engrXiv、TechRxiv、DOAJ、IEEE Xplore* |
| 物理学 | `physics` | arXiv、OpenAlex、Crossref、OSTI |
| 数学 | `math` | arXiv、OpenAlex、Crossref |
| 化学、材料 | `chemistry` | OpenAlex、Crossref、ChemRxiv、OSTI、DOAJ |
| 経済、金融、経営 | `economics` | EconBiz、SSRN、NBER、OpenAlex、arXiv、Crossref |
| 社会科学、心理学、法学 | `social` | OpenAlex、Crossref、OSF プレプリント、SSRN、DOAJ |
| 教育 | `education` | ERIC、EdArXiv、OpenAlex、Crossref、DOAJ |
| 人文学（歴史、哲学、芸術、文学） | `humanities` | OpenAlex、Crossref、HAL、DOAJ、CORE |
| 複数分野または不明 | `general` | Crossref、OpenAlex、CORE、OpenAIRE、DOAJ、Semantic Scholar* |

* はキーが必要で、未設定なら検索しません。

| 分類 | ソース | 必要な API キー |
|---|---|---|
| 総合的な学術メタデータ | Crossref、OpenAlex、CORE、OpenAIRE、DOAJ、Semantic Scholar、Google Scholar | 不要（OpenAlex はキーなしで 1 日約 100 回、無料キーでその 10 倍。Semantic Scholar はキーなしではほぼ検索できず、本文スニペット検索にもキーが必要） |
| 生物医学 | PubMed、PubMed Central、Europe PMC | 不要（PubMed のキーで上限が上がる） |
| 工学・物理・化学 | OSTI、arXiv、engrXiv、TechRxiv、ChemRxiv、IEEE Xplore | 不要。IEEE はキーが必要 |
| コンピュータ科学 | arXiv、OpenReview、ACM、DBLP、USENIX、IACR ePrint | 不要 |
| 経済・金融・経営 | EconBiz、SSRN、NBER | 不要 |
| 社会科学・心理学・法学・教育 | ERIC、OSF プレプリント（SocArXiv、PsyArXiv、EdArXiv、LawArXiv） | 不要 |
| 人文学とオープンアーカイブ | HAL、DOAJ、CORE | 不要 |
| その他のプレプリント | bioRxiv、medRxiv、Preprints.org、Research Square | 不要 |
| 出版社と引用データベース | ScienceDirect、Scopus、Springer Nature、IEEE Xplore、Web of Science | それぞれのキーが必要（ScienceDirect と Scopus は Elsevier のキーを共用） |
| DOI での照会のみ | Unpaywall | メールアドレスを入力 |
| 雑誌の指標 | EasyScholar | 必要 |

- 分野別の検索：`--sources engineering` で工学系のソースを検索します。ほかの分野は `general`、`medicine`、`cs`、`physics`、`math`、`chemistry`、`economics`、`social`、`education`、`humanities` です。AI ツールで検索するときは、質問の内容から分野を選びます。
- SSRN、NBER、engrXiv、TechRxiv、ChemRxiv、Preprints.org、Research Square と ACM は、Crossref を通じて出版元ごとに検索します。タイトル、著者、抄録があり、関連度順です。
- キーが不要なソースだけで、主要出版社の論文はすでに収録されています。キーを設定すると、出版社自身の検索窓口が加わります。
- ソース 1 つなら `--platform`、複数なら `--sources a,b,c` を使います。`--sources no-key` はキーがまったく不要な組み合わせです（Crossref、PubMed、Europe PMC、arXiv、OpenReview）。
- 検索のたびに、まず重複をまとめた後の合計件数を示し、続いてソースごとにヒット数とどの論文を取ったか（既定は関連度の高い順、OSTI は新しい順のみ）を示します。検索できなかったソースは理由（レート制限、タイムアウトなど）とともに示し、まだ結果があるときは各ソースから最初に何件取ったかを示します。キー未設定のソースは報告に含めません。
- 新しい順や被引用数の多い順にしたいときは `--sort-by date` または `--sort-by citations` を付けます（AI ツールで検索するときは「最新のものを」と頼むだけで構いません）。その並べ方に対応しないソースは通常どおり関連度順で取り、報告にその旨を示します。
- Google Scholar と DBLP は確認ページが出やすく（USENIX は DBLP 経由で検索）、`--sources all` には含まれません。必要なときは `--platform googlescholar`、`--platform dblp` を使います。
- 複数のソースが同じ論文を返したときは DOI でまとめます。arXiv のプレプリントと正式な出版版が DOI で明確に関連付けられている場合は、正式版の記録を残します。
- Sci-Hub は検索ソースではなく、ダウンロード時に DOI で補完するためだけに使います。

## Agent Skill

Skill は npm パッケージに同梱して配布しています（`skills/paper-search/`）。すべて英語で書かれ、冒頭に全体の流れ図があり、必要に応じて次の参照ファイルを読みます：機能の振り分けとオープンダウンロードの各経路、コマンド仕様、検索ソースと分野グループ、設定（「設定を開始してください」）、管理コマンド、機関ダウンロードのインストールと使い方、[出版社対応表](../skills/paper-search/references/publisher-support.md)、[学術認証フェデレーション対応表](../skills/paper-search/references/federation-support.md)、Zotero、トラブルシューティング。Skill は AI に `paper-search` の呼び出し方を伝えるだけで、キー、Cookie、アカウントは保存しません。

Skill だけをインストールするには（Node.js 22 以上が必要）、次を実行して、使っている AI ツールを選びます：

```bash
npx skills add dr-dumpling/PaperSearch -g
```

初めて使うとき、AI は `paper-search` コマンドがまだインストールされていないことに気づくと、まず確認し、同意を得てからインストールします。

AI を介さずに、自分でターミナルからコマンドと Skill をまとめてインストールする場合は 1 行で済みます（Claude Code の例）：

```bash
npm install -g papersearch && paper-search skills update --targets claude
```

```bash
paper-search skills status --pretty
paper-search skills update
```

`--targets` を指定しないと、すでに Skill がインストールされている場所だけを確認・更新し、ほかの場所に追加でインストールすることはありません。`--targets` には `codex`、`claude`、`cursor`、`gemini`、`antigravity`、`agents`（共有ディレクトリ `~/.agents/skills/`）を指定できます。Skill フォルダを読むその他の AI ツールでは、同梱の Skill をそのツールの Skill ディレクトリにコピーします：`npm root -g` でグローバルの npm ディレクトリを確認でき、同梱の Skill はその下の `papersearch/skills/paper-search/` にあります。コピーするときは `references/` を含むフォルダ全体を保持し、更新時は新しいバージョンからコピーし直します。インストール後、AI の新しいセッションを開くと使えます。

- `--targets all` は組み込みのすべての場所に同期します。更新するとパッケージが管理するファイルは上書きされ、旧バージョンでインストールされ新バージョンでは使わなくなったファイルは `skill-backups` バックアップフォルダに移ります。Skill ディレクトリに自分で追加したファイルは残ります。
- PaperSearch をアップグレードした後の最初の実行時に、インストール済みの Skill が自動で更新され、置き換えられた古いファイルは `~/.local/share/paper-search-cli/skill-backups/` にバックアップされます。自動更新しない場合：`paper-search config set PAPER_SEARCH_SKILL_AUTO_UPDATE false`。インストールした Skill がコマンドラインプログラムより新しい場合（たとえば先に GitHub から新しい Skill をインストールした場合）、古いバージョンに戻されることはなく、コマンドラインが 1 日 1 回 `npm install -g papersearch@latest` の実行を案内します。
- デスクトップ拡張機能をインストールしている場合、アップグレード後に初めてそれを使うときに拡張機能も先に自動更新され（ターミナルに 1 行表示されます）、そのままダウンロードを続けます。自動更新しない場合：`paper-search config set PAPER_SEARCH_SCHOOL_AUTO_UPDATE false` を設定し、以後は自分で `paper-search school update` を実行します。
- `paper-search doctor` は、組み込みのインストール先にある Skill の場所とバージョンの状態を表示します。

## コマンド一覧

| コマンド | 用途 |
|---|---|
| `paper-search search` | 論文のメタデータを検索 |
| `paper-search journal-metrics` | 雑誌の指標（EasyScholar） |
| `paper-search download` | 確認済みの論文の PDF をダウンロード |
| `paper-search cnki` | CNKI（中国知網）で中国語文献を検索（`cnki search`）・ダウンロード（`cnki download`）。デスクトップ拡張機能が必要 |
| `paper-search run <ツール>` | 特定のツールを直接呼び出す。引数は `--arg` か `--json-args` で指定 |
| `paper-search failures` | ダウンロード失敗の理由をまとめる |
| `paper-search runs` | 最近のダウンロード実行。`paper-search runs show latest --format text` で論文ごとに各ステップの結果と所要時間を表示し、実行中の一括ダウンロードは完了した本数も表示 |
| `paper-search update check` | 新しいバージョンがあるか確認 |
| `paper-search update install` | 新しいバージョンに更新（設定ウィンドウの「PaperSearch について」ページで「… に更新」を押しても、すべてのコンポーネントを一度に更新できる） |
| `paper-search update notes` | 各バージョンの変更点を 1 文ずつ表示（`--since 0.8.2` でそのバージョン以降、`0.8.3 --full` でそのバージョンの詳しい説明）。設定ウィンドウの「PaperSearch について」ページで更新を確認したときの「更新内容」と同じもの |
| `paper-search school` | デスクトップ拡張機能（学校購読ダウンロード、補足資料、進捗カプセル、設定ウィンドウ）のインストール、状態確認、更新、アンインストール |
| `paper-search zotero` | パソコンの Zotero を読み書きできるか。`open` で Zotero を起動、`allow` で書き込みの許可を求める。ライブラリの読み書きは `paper-search run` で `zotero_items`、`zotero_item`、`zotero_duplicates`、`zotero_export`、`zotero_save`、`zotero_edit` を呼ぶ |
| `paper-search setup` / `config` | キー、Skill、拡張機能を設定 |
| `paper-search settings` | 設定ウィンドウを開く：ダウンロード先、待機と通知、API キー、Zotero（デスクトップ拡張機能が必要） |
| `paper-search uninstall` | アンインストール：削除する内容（デスクトップ拡張機能と学校のログイン状態、実行記録、設定と API キー、各 AI ツールの Skill）をまず一覧にし、確認後にまとめて削除。ダウンロードした論文はそのまま。`--dry-run` は一覧表示のみで削除しない |
| `paper-search doctor` | ヘルスチェック：設定、使える機能、Skill と拡張機能の状態、接続方法（直接かプロキシ経由か） |
| `paper-search status` | 各検索ソースが使えるか。`--validate` で入力済みのキーを実際にテスト |
| `paper-search diagnostics` | 各機能に必要なキーと設定、そのうち入力済みのもの |
| `paper-search skills` | Skill の状態、差分、更新 |
| `paper-search smoke` | オフラインまたは実環境でのセルフチェック |
| `paper-search tools` | すべてのツール名と引数を一覧表示 |

コマンドは既定で JSON を出力します。`--pretty` で整形し、`--format text` で人が読むためのレポートを出力します。全コマンドは `paper-search tools --pretty` か [コマンド仕様](../skills/paper-search/references/cli-contract.md)を参照してください。個々のコマンドの書き方とすべての引数は `paper-search <コマンド> --help`（または `paper-search help <コマンド>`）で確認できます。

## その他の設定

`paper-search config set <設定項目> <値>` で変更するか、`paper-search setup <設定項目>` を実行します。

| 設定項目 | 役割 | 既定値 |
|---|---|---|
| `DEFAULT_DOWNLOAD_PATH` | ダウンロードした論文の既定の保存先フォルダ | 「ダウンロード」フォルダの `PaperSearch`（macOS は `~/Downloads/PaperSearch`、Windows は `C:\Users\<ユーザー名>\Downloads\PaperSearch`）。設定ウィンドウの「ダウンロード」ページでも変更できる |
| `PAPER_SEARCH_UNPAYWALL_EMAIL`、`CROSSREF_MAILTO` | Unpaywall で DOI からオープンアクセスの PDF を探すとき、Crossref の優先枠を使うときの連絡用メールアドレス | `paper-search setup` で空欄にすると自動生成。設定ウィンドウでも入力できる |
| `HTTP_PROXY`、`HTTPS_PROXY` | 検索とオープンダウンロードに使うプロキシ。環境変数 `NO_PROXY` に挙げたサイトには直接接続。学校購読ダウンロードのブラウザはシステムのプロキシを使う | 未設定 |
| `GOOGLE_SCHOLAR_PROXY_URL` | Google Scholar 用の出口プロキシ。直接接続が繰り返しブロックされるときに、利用が許可されたプロキシを使う | 未設定 |
| `PAPER_SEARCH_SKILL_AUTO_UPDATE` | `false` にすると、アップグレード後にインストール済みの Skill を自動更新しない | オン |
| `PAPER_SEARCH_SCHOOL_AUTO_UPDATE` | `false` にすると、アップグレード後にデスクトップ拡張機能を自動更新せず、自分で `paper-search school update` を実行する | オン |
| `PAPER_SEARCH_UPDATE_NOTIFY` | `false` にすると、新しいバージョンの通知を出さない | オン |
| `PAPER_SEARCH_MIRROR` | インストールと更新のダウンロード元：`auto` は公式ソースと中国本土のミラーを速度テストして速い方を使う；`official` は公式ソースのみ；`china` はミラーを優先。npm、uv、pip に自分で設定したソースはそのまま使う | `auto` |
| `PAPER_SEARCH_SCHOOL_DECLINED` | `true` にすると、AI はデスクトップ拡張機能のインストールを自分から勧めない（インストールしないと伝えると AI が自動で設定する）。インストールしたいときはそう伝えるだけでよい | 未設定 |
| `PAPER_SEARCH_SCHOOL_ENABLED` | 学校購読ダウンロードのオン/オフ | `paper-search school install` が自動で設定 |
| `PAPER_SEARCH_ZOTERO_SUPPLEMENTS` | `false` にすると、Zotero に保存するとき補足資料を含めない | オン。設定ウィンドウの Zotero ページでも変更可 |
| `PAPER_SEARCH_ZOTERO_METRICS` | `true` にすると、Zotero に保存するとき雑誌のインパクトファクター、四分位・分区、被引用数を書き込む（空のフィールドのみ）。分区の種類は `PAPER_SEARCH_ZOTERO_ZONE`（`jcr`、`cas_upgraded`、`cas_base`、`xr`。既定は `jcr`）、書き込み先のフィールドは `PAPER_SEARCH_ZOTERO_IMPACT_FIELD`、`PAPER_SEARCH_ZOTERO_ZONE_FIELD`、`PAPER_SEARCH_ZOTERO_CITATIONS_FIELD`（`libraryCatalog`、`callNumber`、`archive`、`archiveLocation`、`rights`、`extra`。既定はそれぞれ `libraryCatalog`、`callNumber`、`archiveLocation`） | オフ。設定ウィンドウの Zotero ページでも変更可 |

## トラブルシューティング

| 問題 | 対処 |
|---|---|
| `paper-search` コマンドが見つからない | `npm install -g papersearch` で再インストール |
| インストール時に `EEXIST` が出る、または旧パッケージ `paper-search-cli` から移行する | 先に `npm uninstall -g paper-search-cli` を実行してから `papersearch` をインストール。設定、Skill、学校ログイン、ダウンロード記録はすべて残る |
| 一部の機能が使えない | `paper-search doctor --format text` で足りないものを確認し、`paper-search setup` で設定 |
| Zotero を読めない、保存できない | `paper-search zotero --format text` が足りない手順を示します：Zotero を開く、Zotero の「設定 → 詳細」でオプションにチェックを入れる、Zotero 10 に更新する、または Zotero のダイアログで「常に許可」を選ぶ |
| 学校が購読している論文をダウンロードできない | `paper-search school status --format text` でデスクトップ拡張機能がインストールされているか確認。`paper-search failures --format text` で論文ごとの理由を確認 |
| ソースのレート制限 | `--max-results` を減らす、対応するキーを設定する、またはソースを変える |
| Google Scholar で確認ページが出る | しばらく待って再試行するか、`--sources no-key` に切り替える |
| AI が読み込む Skill が古い | `paper-search skills status --pretty` の後に `paper-search skills update`。AI の新しいセッションを開く |
| 先に学校にログインしたい、またはログインできるか試したい | `paper-search school login --doi <学校が購読している論文の DOI>`：ダウンロード用ブラウザが開くので、学校のログインページでログインする |
| デスクトップ拡張機能の更新またはアンインストール | `paper-search school update`、`paper-search school uninstall` |
| PaperSearch のアンインストール | `paper-search uninstall` で確認した後、`npm uninstall -g papersearch` を実行 |
| Windows の PowerShell で `npm` がブロックされる | `npm.cmd` を使うか、コマンドプロンプトで実行 |
| インストールや更新が遅い、止まる | `paper-search config set PAPER_SEARCH_MIRROR china` を実行してから入れ直す。AI がコマンドラインプログラムを入れるときも、npm 公式レジストリとミラー npmmirror を先に比べて速い方を使う |
| ダウンロードの失敗を報告したい | Issue の「Download failure or publisher request」テンプレートを使い、バージョン、OS、サイト、DOI を記入。`paper-search failures --export ./failure-report.zip` で失敗記録を書き出せる。添付する前に、中の `summary.md` とスクリーンショットに個人情報がないか確認 |
| アップグレード方法 | `npm install -g papersearch@latest`。アップグレード後の最初の実行時に、インストール済みの Skill が自動で更新される |
