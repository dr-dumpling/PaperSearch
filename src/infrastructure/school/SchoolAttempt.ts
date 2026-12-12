import type { SchoolTrace } from "./types.js";
import { pageKind } from "../../models/articleType.js";

/**
 * Chrome did not start where this command runs, without its own sandbox either (the launch's rule, backend.py
 * _chrome_persistent, record 732; WorkBuddy, 2026-12-11: macOS forbade its helpers their sandbox). The backend says
 * browser_closed with chrome_sandbox_blocked; the command line gives it this code of its own, the user's way out being
 * another: the system terminal, not the app it runs in (leaving WorkBuddy's command sandbox did not help, as told).
 */
export const CHROME_SANDBOX_BLOCKED = "chrome_sandbox_blocked";

/** What to do about it, said once a batch: its first paper's note, last line, finished card, JSON, `paper-search failures`. */
export const CHROME_BLOCKED_HINT = "请在系统终端（macOS 的“终端”、Windows 的 PowerShell）里运行同一条下载命令";

/**
 * A batch's paper after the download profile could not be had (another download on it, or this command's own browser
 * that would not end): not tried this way, left for 接着下 (SchoolBackendClient.profileStuck, 2026-12-12).
 */
export const PROFILE_BUSY_UNTRIED = "profile_busy_untried";

/** A paper after the first one the app kept from the download browser: the first one's note says what to do. */
const CHROME_BLOCKED_AGAIN =
  "下载浏览器在运行这条命令的环境里起不来（见本批第一篇的说明），本批（或这条命令）不再启动它，这一篇没有走学校订阅下载；这不是学校、网站或 PaperSearch 的问题，也不代表没有权限。";

/**
 * Only fixed product messages cross the backend boundary; never forward raw hints. A batch's one more try (原因不明 at
 * its end, a blocking site's publisher after its pause) is said with its setting, 失败后自动重试, off by default: an
 * unconditional "批量最后会再试一次" promised a try that did not come (JACC, Windows 2026-12-10).
 */
const MESSAGES: Record<string, string> = {
  login_required:
    "需要机构登录。请在 PaperSearch 专属下载环境完成登录后重试。",
  login_timeout:
    "等待机构登录超时。请检查下载浏览器并完成登录后重试；超时不代表没有全文权限。",
  login_paused:
    "这家出版社在本批中途停在了学校登录页、没有完成登录（前面的篇目经学校登录下到了），这一篇先暂停、没有下载；不代表没有权限。重新登录学校后接着下即可。",
  login_not_reached:
    "程序没能进入学校登录页的输入步骤（停在出版社页面或跳转途中），这不是没有权限；记为原因不明，可以稍后“接着下”再试（设置里开了“失败后自动重试”时，批量最后会再试一次）。",
  login_page_closed: "机构登录页面已关闭。请重新打开下载浏览器后重试。",
  browser_closed: "下载浏览器被关闭了，这一篇没有下完；需要时重新下载即可。",
  login_credentials_rejected:
    "机构登录凭证被拒绝。请在下载浏览器核查登录提示并手动处理；不自动重复提交。",
  login_retries_exhausted:
    "机构登录重试次数已用尽。请核查下载浏览器状态后再决定是否重试。",
  idp_login_error:
    "学校统一身份认证返回了错误页（例如“50000 未知错误”）。请稍后重试；若反复出现，请向学校图书馆确认这家出版社是否开通了学校账号登录。",
  idp_account_locked:
    "学校统一身份认证提示账号已被锁定，程序无法继续登录。请按学校的说明解锁账号后重试。",
  idp_no_return_to_publisher:
    "学校登录后停在了学校自己的页面（{host}），没有回到出版社：可能是学校没有为这家出版社开通学校账号登录，也可能是学校登录系统这一次没把你送回出版社。可以稍后用“接着下”再试；多次都这样，多半是学校没开通。",
  idp_password_expired:
    "学校统一身份认证提示密码已过期。请先到学校的统一身份认证修改密码，再重试。",
  user_skipped:
    "已按你的操作跳过这一篇；没有记住期刊，以后会照常下载。",
  batch_stopped:
    "已按你的操作终止任务，后续篇目不再下载；已保存的文件保留。",
  no_entitlement:
    "已按你的记录跳过：该期刊或出版社标记为无权限，未打开浏览器。查看或撤销记录：paper-search-school entitlements。",
  institution_federation_unavailable:
    "出版社没开通本校（机构列表里没有它，或只有自动登录用不了的另一套登录），这所学校经出版社登录拿不到这篇；有别的学校时批量最后会换学校再试。校园网或学校 VPN 下可能仍能访问。",
  institution_not_registered:
    "出版社没开通本校：学校的这个登录入口和这家出版社之间没有开通，经这个入口拿不到这篇；有别的学校时批量最后会换学校再试。校园网或学校 VPN 下可能仍能访问。",
  paywall:
    "页面提示全文访问受限，尚不能确认机构登录或订阅状态；请核查页面，不要连续重复登录。",
  entitlement_missing:
    "学校登录后仍拿不到全文，学校可能没有订阅这部分内容：出版社仍限制这篇论文的全文访问。请核查机构订阅范围、年份和账号权限；不自动重复登录。",
  cloudflare_blocked:
    "网页需要人工安全验证。请在下载浏览器完成验证后重试。",
  captcha_required:
    "出版社网站的人机验证在等待时间内没有通过（多半是短时间内访问太多，被网站拦截），本次未取得 PDF；这不代表没有权限。请稍后再试（批量说“接着下”），或在下载浏览器里完成验证；设置里开了“失败后自动重试”时，批量会先暂停这家出版社的篇目、其他照常，10 分钟后再试一次。",
  // Its publisher paused and blocked again when tried once more; how else a paper is left so: blockedUntriedDetails.
  blocked_paused:
    "这家出版社的网站在本批中拦截了访问（人机验证没过或访问太多），暂停 10 分钟后再试时又被拦截，本批不再试这家出版社余下的篇目，这一篇没有去试；不代表没有权限。过一阵或换网络后说“接着下”即可。",
  download_timeout:
    "下载等待超时。请检查下载浏览器是否在等待登录或人工验证，再重试。",
  timeout:
    "下载等待超时。请检查下载浏览器是否在等待登录或人工验证，再重试。",
  cancelled: "下载已取消。",
  profile_busy:
    "另一项下载正在使用专属下载环境，请等待其结束后重试。若上次进程异常退出，请按文档检查残留锁。",
  profile_unavailable: "无法锁定专属下载环境，请检查目录是否可写。",
  institution_list_not_shown:
    "学校列表没有出来：出版社的机构搜索对学校的名字没有返回结果（程序照人的做法补输过），选学校的页面等到了时间；不是没有权限，也不是学校不在列表里。设置里开了“失败后自动重试”时，批量最后会再试一次；也可以稍后“接着下”。",
  pdf_transfer_timeout:
    "PDF 很大（{size}），在设定的时间里没传完（同一浏览器里同时在下的大文件会争用网速）；PDF 已经开始传，不是没有权限，也不是页面卡住。设置里开了“失败后自动重试”时，批量最后会再试一次；也可以稍后“接着下”。",
  [PROFILE_BUSY_UNTRIED]:
    "本批前面一篇发现下载浏览器的专属环境被占着（另一项下载正在用它，或上一篇的下载浏览器没能结束），本批余下的篇目不再走学校订阅下载，这一篇没有去试；这不代表没有权限。等另一项下载结束或关掉残留的下载浏览器后，说“接着下”即可。",
  // Switching schools needs the last school's sign-in cleared, which cannot be done while the
  // download browser is open (orchestrator.py, action close_browser).
  browser_busy:
    "换学校前要先清掉上一所学校的登录，但下载浏览器正开着。等正在进行的下载结束或关掉下载浏览器后，重新下载这一篇。",
  not_found: "未找到这篇论文的可用 PDF。",
  publisher_content_error:
    "出版社返回内容服务错误或没有这篇文章的页面，未取得 PDF。请核查出版社页面；此错误不代表需要重新登录。",
  publisher_unreachable:
    "出版社网站没有应答（连接被断开或打开超时），未取得 PDF。这不代表没有权限；稍后重试，或换一个网络再试。",
  publisher_temporarily_unavailable:
    "出版社网站暂时停止服务（它自己的维护或故障页面），未取得 PDF；这不代表没有权限，稍后再试。",
  browser_operation_timeout:
    "页面处理超过设定的等待时间，已停止这一篇的浏览器步骤；这不代表没有全文权限。可在下载窗口设置中调整其他页面等待时间后重试。",
  browser_unresponsive:
    "下载浏览器长时间没有响应，已结束这一篇，批量中的其他文章照常继续；可稍后单独重试这一篇。",
  browser_connection_lost:
    "和下载浏览器的连接断了，这一篇没有下完；批量换一个新的浏览器接着下其他文章，这一篇可以“接着下”重下。这不代表没有权限。",
  backend_exited:
    "下载后端在这一篇下到一半时退出了（浏览器卡住时后端会退出；批量里同时在下的篇目会换新的后端各重下一次），这一篇没有下完；这不代表没有权限，可以“接着下”重下。",
  in_progress:
    "同一篇论文（同一个 DOI）正在下载，这一次没有再下一份；这不代表没有权限，需要时“接着下”即可。",
  unsupported_platform:
    "这篇文章的全文只在出版社的另一个平台上（如 EM-Consulte、ClinicalKey），PaperSearch 还没有这个平台的规则，本次未取得 PDF；这不代表没有权限：学校订阅了该平台的，可在校园网下到该平台下载。",
  article_not_yet_published:
    "这篇论文已录用，但出版社还没有上线全文（页面写明正式发表后才能阅读）；本次未取得 PDF，正式发表后再下载。这不代表没有权限。",
  page_not_saved:
    "学校订阅下载打开了这篇文章，但全文网页没存下来（页面一直在变、跳到了别处或读取超时）；这不代表没有权限，可以“接着下”再试。",
  doi_not_resolved:
    "doi.org 还查不到这个 DOI（刚上线的文章常要过几天才登记，也可能当时连不上 doi.org），这家出版社的文章页只能经 DOI 打开，没有打开浏览器，本次未取得 PDF；这不代表没有权限，过几天再下即可。",
  network_unavailable:
    "连不上网络（doi.org 和 PubMed 都没有应答），这一篇没有下载；不是 DOI 不存在，也不代表没有权限。批量下载会等网络恢复后重下这一篇，单篇请联网后再试。",
  doi_not_registered:
    "这个 DOI 从没在 doi.org 登记过：文章已发表一个多月，是出版社没有登记，不是网络问题，以后重下也查不到；PubMed 里也没有出版社给的其他链接。没有打开浏览器，本次未取得 PDF；这不代表没有权限，可以在出版社网站按标题找到这篇后自己下载。",
  unsupported_publisher:
    "这篇文章的 DOI 没有指向 PaperSearch 能登录的出版社网站（DOI 解析失败、直接指向 PDF 文件，或是暂不支持的平台），没有打开浏览器，本次未取得 PDF；这不代表没有权限，可在校园网下到出版社页面自己下载。",
  generic_institution_entry_missing:
    "这家出版社还没有专门的规则，按通用规则没有找到机构登录入口；可以把这篇报告给我们补规则，或在校园网下下载。",
  publisher_institution_entry_missing:
    "PaperSearch 在出版社的文章页上没找到学校登录入口：多半是这本期刊的页面和 PaperSearch 的规则对不上（期刊从别的出版社并过来、网站改版等），是 PaperSearch 要补的规则（暂不支持），不代表没有权限。截图和诊断记录见 paper-search failures，可以发给我们修规则；急用可在校园网下自己下载。",
  no_institution_entry:
    "这个网站没有学校登录入口：文章页上只有网站自己的个人账户登录（邮箱和密码、ORCID），或者什么登录都没有（开放获取的网站常这样），程序没有去登录，也没有等你登录。这不代表学校没有订阅：开放获取的文章可以直接在网站上阅读和下载，订阅内容可以在校园网或学校 VPN 下下载。",
  pdf_not_offered:
    "出版社没有这一篇的 PDF：它在网站上只有网页全文，文章页上没有任何 PDF（如只有网页的开放获取文章，期刊的新闻、视频、研究亮点这类条目），学校登录也不会有；勾选了 Markdown 时网页全文已存为 Markdown。这不代表没有权限，也不是下载出错。",
  not_pdf:
    "开放获取的地址给的不是 PDF，而是一个网页或别的文件（如 Word 文档；不是人机验证页），也没写 PDF 的地址：可能是失效的链接，或网站只把 PDF 放在网页里。装了桌面扩展时，学校订阅下载会用浏览器再试一次。",
  access_blocked:
    "出版社网站拦截了当前网络（可能是当前网络被网站防护拦截，也可能是下载过多被暂停）；本次未取得 PDF，同一期刊本批后续文章直接跳过。可换网络或稍后再试。",
  rate_limited:
    "这家出版社一小时内的下载已到上限（防止学校因下载过多被暂停访问）；批量下载会等到可以继续时再下这一篇，单篇请稍后再试。",
  source_exception:
    "下载路径发生程序异常，请检查后端诊断记录；本次未取得 PDF。",
  suspicious_pdf: "后端没确认拿到的是这篇的全文，文件留在运行记录的诊断文件夹；这篇算成功、PDF 待核对，请打开看一眼。",
  pdf_wrong_article:
    "捕获到的 PDF 首页印着另一篇文章的 DOI（常见于阅读器残留上一篇或出版社返回说明文档），已丢弃，未保存。请检查后端运行记录。",
  invalid_download_result: "下载后端返回的结果无法使用，请检查后端版本兼容性。",
  cnki_article_not_found:
    "在知网按题名检索没有找到这一篇（题名有改动，或知网已下架），本次未取得 PDF；可以在知网重新检索后再下载。这不代表没有权限。",
  cnki_caj_only:
    "这篇在知网只提供 CAJ 格式，没有 PDF，未下载；需要时请在知网下载 CAJ，用 CAJViewer 打开。这不代表没有权限。",
  cnki_overseas_site:
    "知网把当前网络转到了国际版，PaperSearch 只支持国内站。请换成中国大陆网络再试，开着代理的话关掉全局模式。",
  browser_missing:
    "这台电脑上没有找到 Google Chrome 或 Microsoft Edge，学校订阅下载要用其中一个。请先从 https://www.google.com/chrome/ 安装 Chrome，再重新下载。",
  [CHROME_SANDBOX_BLOCKED]:
    `下载浏览器（Chrome）在运行这条命令的环境里起不来：关掉它自己的沙盒再启动一次也没起来，多半是运行这条命令的应用（如 AI 工具）限制了它。学校订阅下载没有进行；这不是学校、网站或 PaperSearch 的问题，也不代表没有权限。${CHROME_BLOCKED_HINT}。`,
  cnki_verification_repeated:
    "知网短时间内又一次要求安全验证。为免知网封禁学校的网络，知网的检索和下载已停下，没有继续自动通过验证；请过 10 分钟以上再试。",
  download_failed: "未取得可用 PDF；后端未提供可识别的失败分类。",
};

/**
 * How a blocking publisher's paper was left untried (blocked_paused), each said as it happened. Windows, 2026-12-10:
 * PLOS answered three papers in a row with HTTP 429, the batch gave its other 7 up at once, no pause, no stop, and their
 * note said "暂停 10 分钟再试时仍被拦截，或任务已终止". ``after_pause``: its papers paused, blocked again when tried once
 * more; ``in_row``: ``{count}`` of its papers blocked one after another without 失败后自动重试, no pause; ``stopped``: the
 * user stopped the batch while its papers were paused.
 */
export type BlockedUntried = "after_pause" | "in_row" | "stopped";

const BLOCKED_UNTRIED: Readonly<Record<BlockedUntried, string>> = {
  after_pause: MESSAGES.blocked_paused,
  in_row:
    "这家出版社的网站在本批中连续 {count} 篇拦截了访问（人机验证没过或访问太多），本批不再试这家出版社余下的篇目，这一篇没有去试，也没有暂停后再试（设置里开了“失败后自动重试”时，会先暂停 10 分钟再试一次）；不代表没有权限。过一阵或换网络后说“接着下”即可。",
  stopped:
    "这家出版社的网站在本批中拦截了访问（人机验证没过或访问太多），这一篇随这家出版社的篇目暂停，暂停期间你终止了任务，没有去试；不代表没有权限。过一阵或换网络后说“接着下”即可。",
};

export function blockedUntriedDetails(how: BlockedUntried, inRow: number): { code: "blocked_paused"; message: string } {
  return { code: "blocked_paused", message: BLOCKED_UNTRIED[how].replace("{count}", String(inRow)) };
}

/**
 * A note that says the batch will go on with the paper later, as it reads once the user's stop ended the paper instead.
 * Windows, 2026-12-10: the paper waiting for its publisher's hour when 终止 was pressed kept "批量下载会等到可以继续时再下
 * 这一篇". Undefined for a code whose note promises nothing.
 */
const STOPPED_NOTES: Readonly<Record<string, string>> = {
  rate_limited:
    "这家出版社一小时内的下载已到上限（防止学校因下载过多被暂停访问）；这一篇在等待时你终止了任务，没有下载。需要时说“接着下”重下。",
};

export function stoppedNote(code: string | undefined): string | undefined {
  return code && Object.hasOwn(STOPPED_NOTES, code) ? STOPPED_NOTES[code] : undefined;
}

/**
 * The same outcomes in a few words, for the progress window's finished card
 * (one line each, next to the failure class); an unknown code gets ``unknown``.
 * The user, 2026-12-11: fewer of them, merged where the user does the same about them; each merged one keeps
 * its code's own cause in REASON_DETAILS (the list, `paper-search failures`) and in MESSAGES.
 */
const SHORT_REASONS: Record<string, string> = {
  // 没权限 (no_access)
  entitlement_missing: "学校没有权限",
  institution_federation_unavailable: "学校没有权限",
  institution_not_registered: "学校没有权限",
  no_entitlement: "你标记过没权限",
  // 要你处理 (user_side)
  login_timeout: "等你登录超时",
  user_skipped: "你跳过或终止了",
  cancelled: "你跳过或终止了",
  batch_stopped: "你跳过或终止了",
  login_page_closed: "浏览器被关或占用",
  browser_closed: "浏览器被关或占用",
  profile_busy: "浏览器被关或占用",
  [PROFILE_BUSY_UNTRIED]: "浏览器被关或占用",
  browser_busy: "浏览器被关或占用",
  login_credentials_rejected: "学校账号有问题",
  idp_account_locked: "学校账号有问题",
  idp_password_expired: "学校账号有问题",
  cnki_overseas_site: "换成中国大陆网络再试",
  browser_missing: "安装 Chrome",
  [CHROME_SANDBOX_BLOCKED]: "运行环境挡住了浏览器",
  // 外部原因 (external)
  access_blocked: "被网站拦截",
  cloudflare_blocked: "被网站拦截",
  captcha_required: "被网站拦截",
  verification_page: "被网站拦截",
  blocked_paused: "被网站拦截",
  http_429: "被网站拦截",
  figshare_http_403: "被网站拦截",
  challenge_timeout: "被网站拦截",
  publisher_access_blocked: "被网站拦截",
  cnki_verification_repeated: "被网站拦截",
  publisher_content_error: "网站出错",
  publisher_unreachable: "网站出错",
  publisher_temporarily_unavailable: "网站出错",
  http_404: "网站出错",
  idp_login_error: "网站出错",
  idp_no_return_to_publisher: "网站出错",
  login_paused: "学校登录已过期",
  network_unavailable: "网络中断",
  rate_limited: "达到每小时下载上限",
  article_not_yet_published: "全文还没上线",
  doi_not_resolved: "查不到这篇",
  doi_not_registered: "查不到这篇",
  cnki_article_not_found: "查不到这篇",
  cnki_caj_only: "网站没有 PDF",
  no_institution_entry: "网站不提供学校登录",
  pdf_not_offered: "网站没有 PDF",
  not_pdf: "网站没有 PDF",
  // 待适配 (unsupported)
  unsupported_platform: "网站暂未适配",
  unsupported_publisher: "网站暂未适配",
  generic_institution_entry_missing: "网站暂未适配",
  publisher_institution_entry_missing: "网站暂未适配",
  supplements_not_supported: "网站暂未适配",
  // 原因不明 (unexplained)
  download_failed: "没拿到 PDF",
  not_found: "没拿到 PDF",
  html_page: "没拿到 PDF",
  invalid_pdf: "没拿到 PDF",
  invalid_download_result: "没拿到 PDF",
  in_progress: "没拿到 PDF",
  source_exception: "没拿到 PDF",
  profile_unavailable: "没拿到 PDF",
  paywall: "没拿到 PDF",
  pdf_wrong_article: "没拿到 PDF",
  pdf_identity_mismatch: "没拿到 PDF",
  pdf_identity_unverified: "PDF 待核对",
  suspicious_pdf: "PDF 待核对",
  browser_unresponsive: "中途卡住",
  browser_operation_timeout: "中途卡住",
  browser_connection_lost: "中途卡住",
  backend_exited: "中途卡住",
  pdf_transfer_timeout: "PDF 很大传输超时",
  institution_list_not_shown: "学校列表没有出来",
  download_timeout: "中途卡住",
  timeout: "中途卡住",
  login_not_reached: "中途卡住",
  login_required: "中途卡住",
  login_retries_exhausted: "中途卡住",
  page_not_saved: "中途卡住",
};

/**
 * A merged wording's own cause, per code (the wording before 2026-12-11, or the step it stopped at): written after it in
 * the batch's list and in `paper-search failures`, so nothing said before is lost.
 */
const REASON_DETAILS: Readonly<Record<string, string>> = {
  entitlement_missing: "学校没有订阅",
  institution_federation_unavailable: "出版社没开通本校",
  institution_not_registered: "出版社没开通本校",
  login_page_closed: "浏览器被关闭",
  browser_closed: "浏览器被关闭",
  profile_busy: "浏览器被占用",
  institution_list_not_shown: "出版社的机构搜索没有返回结果",
  [PROFILE_BUSY_UNTRIED]: "浏览器被占用，没有去试",
  browser_busy: "浏览器被占用",
  login_credentials_rejected: "密码被学校拒绝",
  idp_account_locked: "账号被锁",
  idp_password_expired: "密码过期",
  figshare_http_403: "附录仓储拒绝访问",
  publisher_content_error: "出版社网站出错",
  publisher_unreachable: "出版社网站出错",
  publisher_temporarily_unavailable: "出版社网站出错",
  http_404: "出版社网站出错",
  idp_login_error: "学校登录系统出错",
  idp_no_return_to_publisher: "学校登录系统出错",
  doi_not_resolved: "DOI 查不到",
  doi_not_registered: "DOI 查不到",
  cnki_article_not_found: "知网里没检索到",
  cnki_caj_only: "只有 CAJ 格式",
  not_pdf: "网站给的不是 PDF",
  unsupported_platform: "只在其他平台提供",
  supplements_not_supported: "附录暂未适配",
  pdf_wrong_article: "拿到的是另一篇，已丢弃",
  pdf_identity_mismatch: "拿到的是另一篇，已丢弃",
  browser_unresponsive: "页面或浏览器没响应",
  browser_operation_timeout: "页面或浏览器没响应",
  browser_connection_lost: "页面或浏览器没响应",
  backend_exited: "页面或浏览器没响应",
  download_timeout: "页面或浏览器没响应",
  timeout: "页面或浏览器没响应",
  login_not_reached: "停在出版社页面、没到学校登录",
  login_required: "停在出版社页面、没到学校登录",
  login_retries_exhausted: "停在出版社页面、没到学校登录",
  page_not_saved: "文章页没存下来",
};

/** ``code``'s own cause behind its merged wording; undefined where the wording says it all. */
export function schoolReasonDetail(code: string | undefined): string | undefined {
  return code && Object.hasOwn(REASON_DETAILS, code) ? REASON_DETAILS[code] : undefined;
}

/** The wording with its code's own cause after it: "学校没有权限（出版社没开通本校）". */
export function schoolReasonWithDetail(code: string | undefined, unknown?: string): string {
  const detail = schoolReasonDetail(code);
  const short = schoolShortReason(code, unknown);
  return detail && detail !== short ? `${short}（${detail}）` : short;
}

/** A slow large PDF in a few words with its size: "PDF 很大（69 MB），传输超时"; without a size, the short reason. */
export function transferReason(sizeMb: number | undefined): string {
  return sizeMb ? `PDF 很大（${sizeMb} MB），传输超时` : SHORT_REASONS.pdf_transfer_timeout;
}

export function schoolShortReason(code: string | undefined, unknown = SHORT_REASONS.download_failed): string {
  return code && Object.hasOwn(SHORT_REASONS, code) ? SHORT_REASONS[code] : unknown;
}

const SUPPLEMENT_NOT_SAVED = "附录没下载成功";

/**
 * A supplementary file's failure in a few words. The main text's reasons that speak of the PDF ("没拿到 PDF") say
 * 附录没下载成功 instead: the paper's PDF is saved (Windows, 2026-12-08: "附录未下全 1 篇：没取到 PDF 1").
 */
export function supplementShortReason(code: string | undefined): string {
  const reason = schoolShortReason(code, SUPPLEMENT_NOT_SAVED);
  return /PDF/.test(reason) ? SUPPLEMENT_NOT_SAVED : reason;
}

/**
 * The site blocked the current network, or its human verification was not passed (被网站拦截). A batch pauses the
 * paper's publisher on it (batch.ts, user 2026-11-23). By code, not by its words: figshare's refusal is said so too
 * since 2026-12-11 and pauses nothing.
 */
const BLOCKED_BY_SITE = new Set(["access_blocked", "cloudflare_blocked", "captcha_required", "verification_page", "blocked_paused",
  "http_429", "challenge_timeout", "publisher_access_blocked", "cnki_verification_repeated"]);

export function blockedBySite(code: string | undefined): boolean {
  return !!code && BLOCKED_BY_SITE.has(code);
}

/**
 * The kinds of verification the backend tells apart on a verification page (browser/challenge/kinds.py
 * LABELS, the same keys and names): the record names the one a paper last waited on (the user, 2026-11-25).
 */
export const CHALLENGE_TYPE_LABELS: Readonly<Record<string, string>> = {
  recaptcha_v2: "reCAPTCHA v2",
  recaptcha_v3: "reCAPTCHA v3",
  hcaptcha: "hCaptcha",
  cloudflare: "Cloudflare 5 秒盾",
  image_code: "图片英数字识别",
  recaptcha_v2_image: "reCAPTCHA v2 图像识别",
  hcaptcha_image: "hCaptcha 图像识别",
  funcaptcha_image: "FunCaptcha 图像识别",
  awswaf_image: "AWS WAF / bCaptcha 图像识别",
  turnstile: "Cloudflare Turnstile",
  friendly_captcha: "Friendly Captcha",
  geetest: "GeeTest",
  datadome: "DataDome",
  perimeterx: "PerimeterX",
  aliyun: "阿里云验证码",
  tencent: "腾讯验证码",
  aj_captcha: "AJ-Captcha（知网安全验证）",
  other: "其他验证（未分出类型）",
};

/**
 * A verification the program does not know (its kind "other"; the user, 2026-12-10: say so, to have it added): the
 * code stays captcha_required, the batch handles it as any site's block; only its words differ (没认出的人机验证 in
 * the lists, batchSummary.ts). The diagnostics keep the page (record 642).
 */
const UNRECOGNISED_MESSAGE =
  "遇到没认出的人机验证（{site}）：PaperSearch 还不认识这种验证，没能自动处理，等待时间内也没有完成，本次未取得 PDF；这不代表没有权限。" +
  "可以在下载浏览器里完成验证后说“接着下”；这一页已存在诊断记录里（paper-search failures 可以看到），发给我们就能补上这种验证。";

export function unrecognisedVerification(code: string | undefined, trace?: { challengeType?: unknown }): boolean {
  return code === "captcha_required" && trace?.challengeType === "other";
}

export function schoolAttemptDetails(code: string, trace?: SchoolTrace): {
  code: string;
  message: string;
} {
  if (code === CHROME_SANDBOX_BLOCKED && trace?.chromeBlockedBefore) return { code, message: CHROME_BLOCKED_AGAIN };
  if (unrecognisedVerification(code, trace)) {
    return { code, message: UNRECOGNISED_MESSAGE.replace("{site}", trace?.challengeHost || "出版社的网站") };
  }
  const knownCode = Object.hasOwn(MESSAGES, code) ? code : "download_failed";
  // The school's site a login stopped on is a validated host name (SchoolResultNormalizer).
  const message = MESSAGES[knownCode].replace("{host}", trace?.stoppedHost || "学校的网站");
  // A verification that stopped the paper: which kind it was (a key the normalizer kept).
  const kind = knownCode === "captcha_required" && trace?.challengeType
    && Object.hasOwn(CHALLENGE_TYPE_LABELS, trace.challengeType) ? CHALLENGE_TYPE_LABELS[trace.challengeType] : "";
  if (knownCode === "pdf_transfer_timeout") {
    return { code: knownCode, message: message.replace("{size}", trace?.pdfSizeMb ? `${trace.pdfSizeMb} MB` : "大小不明") };
  }
  // A paper without a PDF whose page names its kind (JSON-LD @type, dc.type, …): said first.
  const page = knownCode === "pdf_not_offered" ? pageKind(trace?.pageKind) : undefined;
  if (page) return { code: knownCode, message: `出版社页面标明这一篇是${page.label}（${trace!.pageKind}）。${message}` };
  return { code: knownCode, message: kind ? `${message}验证类型：${kind}。` : message };
}
