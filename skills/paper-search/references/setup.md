# Setup: "start setup" (请开始配置)

When the user says "start setup" (or "请开始配置", "配置 PaperSearch", "set up PaperSearch"), follow the flow below. Ask one question at a time and wait for the answer. Say each line quoted below in the user's language, as written (the Chinese is how it reads to a Chinese user), and add nothing to it: no other choices, conditions or explanations, and nothing left out. What a step says to do when the user answers one way or another (names no school, wants only part, says no) is for when they do; never offer it as a choice ("也可以回复……", skipping, installing only part).

1. Look first, asking nothing: `command -v paper-search`, and when it is there, `paper-search doctor --format text`. Whether this computer has a graphical interface: macOS and Windows have one; Linux has one when `DISPLAY` or `WAYLAND_DISPLAY` is set. Whether Google Chrome or Microsoft Edge is installed. When there is no Node.js 22 or later (`node --version`), say "先装 Node.js 22 以上（nodejs.org，下载慢可用国内镜像 npmmirror.com/mirrors/node），装好后在新终端里接着说“请开始配置”。" and stop; do not install Node.js for the user. In another language, leave the mirror out of it.
2. One question before anything is installed, asked only when something is to be installed:
   - With a graphical interface, when the desktop extension is not installed and the user did not turn it down before (`PAPER_SEARCH_SCHOOL_DECLINED` is not `true`): "接下来要安装 PaperSearch 的命令行程序和桌面扩展（约 100 MB），装好后能用学校账号下载全文、存进 Zotero，需要 Google Chrome 或 Microsoft Edge。现在开始安装吗？" With neither Chrome nor Edge its end reads "……需要 Google Chrome，本机没有，会一起装。现在开始安装吗？". When the command-line program is installed already, name only the extension.
   - Otherwise, only when the command-line program is missing: "接下来要安装 PaperSearch 的命令行程序。现在开始安装吗？"
   Ask it as written and wait for a yes or a no; do not offer installing only part of it. Only when the user says on their own that they want the command-line program but not the extension, install that alone, run `paper-search config set PAPER_SEARCH_SCHOOL_DECLINED true`, then go to B. When they want nothing installed, stop.
3. After their yes, install everything in one command, without stopping or asking between the parts:

```bash
npm install -g papersearch@latest && paper-search school install --yes --skip-school
```

In Windows PowerShell:

```powershell
npm.cmd install -g papersearch@latest; if ($?) { paper-search.cmd school install --yes --skip-school }
```

Choose npm's registry first, as "npm registry" below says. Leave out the npm part when the command-line program is there, and the school part when the extension is not to be installed. With neither Chrome nor Edge, put Chrome's install first in the same command: `brew install --cask google-chrome && …` on macOS, `winget install -e --id Google.Chrome; if ($?) { … }` on Windows (without Homebrew or winget, ask the user to install it from https://www.google.com/chrome/ and run the rest when they are done). On an npm permission error (`EACCES`), do not add `sudo`: give the command to the user to run in their own terminal. When the AI tool's command sandbox denies it (`EPERM`, "Operation not permitted" or "Read-only file system" on writing outside the working folder), follow "Command sandbox" in `browser-download.md`. Do not run `paper-search skills update`: this Skill is installed already. When the extension is installed, the settings window opens by itself on its first page, the list of its pages. Then go to A when the extension was installed, to B otherwise.

A. With the desktop extension

1. Ask: "你在哪所学校？以后下载订阅论文时用它登录。" and set it with `paper-search-school setup --institution "<school>"`, calling the backend by the full path `paper-search school status --format text` shows (see "School" in `school-setup.md`). When the user names none, leave it: they choose on the school-selection page at the first download.
2. Say, each page on its own line:

   > 设置窗口已打开，首页有四页设置：
   > - API key：建议把推荐的 6 项都填上（“推荐配置”里的 5 项和“搜正文片段（推荐配置）”里的 Sciverse）：YesCaptcha（网站验证时使用）、EasyScholar（查影响因子和分区）、OpenAlex（检索论文、查施引和参考文献）、Sciverse（搜正文片段）、Unpaywall 邮箱（找免费全文）、Crossref 邮箱（核对 DOI）。
   >   如果只用知网，只需要配置 EasyScholar（查中文核心），其他都不需要配置。
   > - 下载：下载文件夹位置、并行还是串行下载。
   > - 等待和提醒：等你登录学校的时间、系统通知。
   > - Zotero：要把论文存进 Zotero 的，需要在这里配置。
   >
   > 除了 API key，其他几页不改也能用。填完关掉窗口告诉我。

   The line on CNKI (知网) only to a user writing in Chinese. In another language, name the pages and the group as the settings window shows them in it (in English: API key, Recommended, Snippets (recommended), Downloads, Waits & alerts, Zotero). When the window did not open, or the extension was installed long ago, run `paper-search settings` first. Do not ask for keys or the folder in the chat.
3. When the user says they are done, run `paper-search doctor --format text` and say "配置好了，可以开始找文献、下载论文了。", adding only what is still missing, if anything.

B. Without the desktop extension

1. Say: "建议填 5 项：EasyScholar（查影响因子）、OpenAlex（检索论文、查施引和参考文献）、Sciverse（搜正文片段，覆盖全学科），以及 Unpaywall 和 Crossref 的联系邮箱（填常用邮箱，不用申请）。在终端运行 `paper-search setup --skip-school` 填写，填完告诉我。" To a user writing in Chinese, add after its first sentence: "如果只用知网，只需要配置 EasyScholar（查中文核心），其他都不需要配置。" Mention other keys only when the user asks; when they need none of these, go to step 3.
2. When the user says they are done, run `paper-search config test <KEY>` for each key they entered to confirm it works.
3. Ask: "下载的论文默认放哪个文件夹？" and save it (see "Default download folder" below).
4. Run `paper-search doctor --format text` and say "配置好了，可以开始找文献、下载论文了。"

Outside "start setup": when the user first wants a subscription article, the desktop extension is not installed, the user has not turned it down, and this computer has a graphical interface, ask once: "桌面扩展还没装（约 100 MB，需要 Google Chrome 或 Microsoft Edge），装好后能用学校账号下载全文。现在开始安装吗？"; after their yes, install it as step 3 says, then do A. When the user only asks what a capability lacks, mention only the key it needs and where to apply; for entering it, use the settings window (A) or the terminal (B).

## npm registry

Before every `npm install` of PaperSearch (setup, installing the command when only the Skill is installed, updating it), choose where npm downloads from. Do not ask the user about it.

1. Run `npm config get registry`. Anything but `https://registry.npmjs.org/` is the user's own choice: install as written, and it is used. When `paper-search` is installed, `paper-search config get PAPER_SEARCH_MIRROR` set to `official` means npm's registry without timing, and `china` means npmmirror without timing.
2. Otherwise time npm's registry and npmmirror, its mirror in China, at most 5 seconds each (in Windows PowerShell write `curl.exe` and `-o NUL`):

```bash
curl -s -o /dev/null -m 5 -w "%{http_code} %{time_total}\n" https://registry.npmjs.org/papersearch/latest
curl -s -o /dev/null -m 5 -w "%{http_code} %{time_total}\n" https://registry.npmmirror.com/papersearch/latest
```

3. When npmmirror answered 200 sooner, or npm's registry did not answer 200, say "npm 官方源较慢，这次改用国内镜像 npmmirror 安装。" and add `--registry=https://registry.npmmirror.com` to that `npm install` only (the user's npm settings stay as they are). Otherwise say nothing about it.
4. When an install with `--registry` fails for any reason but permissions (`EACCES`), run it once more without it.

`paper-search school install`, `school update` and `update install` choose their download sources by themselves: the faster of the official sources and the mirrors in China, keeping what the user set for npm, uv or pip; their output names a mirror when one is used. When the user finds an install slow or stuck all the same, `paper-search config set PAPER_SEARCH_MIRROR china` puts the mirrors first; `official` uses the official sources only; `auto` (the faster) is the default.

## Default download folder

During setup, or at the first download when it has not been set, first check whether it is set:

```bash
paper-search config get DEFAULT_DOWNLOAD_PATH
```

When it is not set (`configured` is `false`), ask the user: "Which folder should downloaded papers go to by default?" When the user gives a place, save it as a full path (`~` means the home folder):

```bash
paper-search config set DEFAULT_DOWNLOAD_PATH "~/Documents/Papers"
```

After that, do not pass `savePath` / `--save-path` when downloading: files go into a new `<YYYYMMDD-HHmmss>_PaperSearchDownload` folder created in this folder each time; pass it only when the user names another place for this download. When it is not set, files go to the PaperSearch folder in the user's Downloads folder (`~/Downloads/PaperSearch`; on Windows `C:\Users\<name>\Downloads\PaperSearch`). Users can also change this folder on the Downloads page of the settings window.
