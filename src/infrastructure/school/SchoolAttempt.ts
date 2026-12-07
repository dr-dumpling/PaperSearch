/** Only fixed product messages cross the backend boundary; never forward raw hints. */
const MESSAGES: Record<string, string> = {
  login_required:
    "需要机构登录。请在 PaperSearch 专属下载环境完成登录后重试。",
  login_timeout:
    "等待机构登录超时。请检查下载浏览器并完成登录后重试；超时不代表没有全文权限。",
  login_paused:
    "这家出版社在本批中途停在了学校登录页、没有完成登录（前面的篇目经学校登录下到了），这一篇先暂停、没有下载；不代表没有权限。重新登录学校后接着下即可。",
  login_not_reached:
    "程序没能进入学校登录页的输入步骤（停在出版社页面或跳转途中），这不是没有权限；记为原因不明，批量最后会再试一次。",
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
    "出版社网站的人机验证在等待时间内没有通过（多半是短时间内访问太多，被网站拦截），本次未取得 PDF；这不代表没有权限。批量下载会先暂停这家出版社的篇目、其他照常，10 分钟后再试一次；单篇请稍后再试，或在下载浏览器里完成验证。",
  blocked_paused:
    "这家出版社的网站在本批中拦截了访问（人机验证没过或访问太多），这一篇暂停后没有去试（暂停 10 分钟再试时仍被拦截，或任务已终止）；不代表没有权限。过一阵或换网络后说“接着下”即可。",
  download_timeout:
    "下载等待超时。请检查下载浏览器是否在等待登录或人工验证，再重试。",
  timeout:
    "下载等待超时。请检查下载浏览器是否在等待登录或人工验证，再重试。",
  cancelled: "下载已取消。",
  profile_busy:
    "另一项下载正在使用专属下载环境，请等待其结束后重试。若上次进程异常退出，请按文档检查残留锁。",
  profile_unavailable: "无法锁定专属下载环境，请检查目录是否可写。",
  not_found: "未找到这篇论文的可用 PDF。",
  publisher_content_error:
    "出版社返回内容服务错误或没有这篇文章的页面，未取得 PDF。请核查出版社页面；此错误不代表需要重新登录。",
  publisher_unreachable:
    "出版社网站没有应答（连接被断开或打开超时），未取得 PDF。这不代表没有权限；稍后重试，或换一个网络再试。",
  browser_operation_timeout:
    "页面处理超过设定的等待时间，已停止这一篇的浏览器步骤；这不代表没有全文权限。可在下载窗口设置中调整其他页面等待时间后重试。",
  browser_unresponsive:
    "下载浏览器长时间没有响应，已结束这一篇，批量中的其他文章照常继续；可稍后单独重试这一篇。",
  browser_connection_lost:
    "和下载浏览器的连接断了，这一篇没有下完；批量换一个新的浏览器接着下其他文章，这一篇可以“接着下”重下。这不代表没有权限。",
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
    "这篇文章在网站上只有网页全文，文章页上没有任何 PDF（开放获取，不用学校登录）；勾选了 Markdown 时网页全文已存为 Markdown。这不代表没有权限，也不是下载出错。",
  access_blocked:
    "出版社网站拦截了当前网络（可能是当前网络被网站防护拦截，也可能是下载过多被暂停）；本次未取得 PDF，同一期刊本批后续文章直接跳过。可换网络或稍后再试。",
  rate_limited:
    "这家出版社一小时内的下载已到上限（防止学校因下载过多被暂停访问）；批量下载会等到可以继续时再下这一篇，单篇请稍后再试。",
  source_exception:
    "下载路径发生程序异常，请检查后端诊断记录；本次未取得 PDF。",
  suspicious_pdf: "后端未确认取得有效全文，请核查下载结果。",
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
  cnki_verification_repeated:
    "知网短时间内又一次要求安全验证。为免知网封禁学校的网络，知网的检索和下载已停下，没有继续自动通过验证；请过 10 分钟以上再试。",
  download_failed: "未取得可用 PDF；后端未提供可识别的失败分类。",
};

/**
 * The same outcomes in a few words, for the progress window's finished card
 * (one line each, next to the failure class); an unknown code gets ``unknown``.
 */
const SHORT_REASONS: Record<string, string> = {
  // 没权限 (no_access)
  entitlement_missing: "学校没有订阅",
  institution_federation_unavailable: "出版社没开通本校",
  institution_not_registered: "出版社没开通本校",
  no_entitlement: "你标记过没权限",
  // 要你处理 (user_side)
  login_timeout: "等你登录超时",
  user_skipped: "你跳过或终止了",
  cancelled: "你跳过或终止了",
  batch_stopped: "你跳过或终止了",
  login_page_closed: "浏览器被关闭",
  browser_closed: "浏览器被关闭",
  profile_busy: "浏览器被占用",
  login_credentials_rejected: "密码被学校拒绝",
  idp_account_locked: "账号被锁或密码过期",
  idp_password_expired: "账号被锁或密码过期",
  cnki_overseas_site: "换成中国大陆网络再试",
  browser_missing: "安装 Chrome",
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
  publisher_content_error: "出版社网站出错",
  publisher_unreachable: "出版社网站出错",
  http_404: "出版社网站出错",
  idp_login_error: "学校登录系统出错",
  idp_no_return_to_publisher: "学校登录系统出错",
  login_paused: "学校登录中途失效",
  network_unavailable: "网络中断",
  rate_limited: "达到每小时下载上限",
  article_not_yet_published: "全文还没上线",
  doi_not_resolved: "DOI 查不到",
  doi_not_registered: "DOI 查不到",
  cnki_article_not_found: "知网里没检索到",
  cnki_caj_only: "只有 CAJ 格式",
  no_institution_entry: "网站不提供学校登录",
  pdf_not_offered: "网站没有 PDF",
  // 待适配 (unsupported)
  unsupported_platform: "只在其他平台提供",
  unsupported_publisher: "网站暂未适配",
  generic_institution_entry_missing: "网站暂未适配",
  publisher_institution_entry_missing: "网站暂未适配",
  supplements_not_supported: "附录暂未适配",
  // 原因不明 (unexplained)
  download_failed: "没取到 PDF",
  not_found: "没取到 PDF",
  html_page: "没取到 PDF",
  invalid_pdf: "没取到 PDF",
  invalid_download_result: "没取到 PDF",
  source_exception: "没取到 PDF",
  profile_unavailable: "没取到 PDF",
  paywall: "没取到 PDF",
  pdf_wrong_article: "拿错 PDF",
  pdf_identity_mismatch: "拿错 PDF",
  pdf_identity_unverified: "没法确认 PDF",
  suspicious_pdf: "没法确认 PDF",
  browser_unresponsive: "页面或浏览器卡住",
  browser_operation_timeout: "页面或浏览器卡住",
  browser_connection_lost: "页面或浏览器卡住",
  download_timeout: "页面或浏览器卡住",
  timeout: "页面或浏览器卡住",
  login_not_reached: "没进入学校登录页",
  login_required: "没进入学校登录页",
  login_retries_exhausted: "没进入学校登录页",
  page_not_saved: "文章页没存下来",
};

export function schoolShortReason(code: string | undefined, unknown = SHORT_REASONS.download_failed): string {
  return code && Object.hasOwn(SHORT_REASONS, code) ? SHORT_REASONS[code] : unknown;
}

/**
 * 被网站拦截: the site blocked the current network, or its human verification was not passed. A
 * batch pauses the paper's publisher on it (batch.ts, user 2026-11-23).
 */
export function blockedBySite(code: string | undefined): boolean {
  return !!code && Object.hasOwn(SHORT_REASONS, code) && SHORT_REASONS[code] === SHORT_REASONS.access_blocked;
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

export function schoolAttemptDetails(code: string, trace?: { stoppedHost?: string; challengeType?: string }): {
  code: string;
  message: string;
} {
  const knownCode = Object.hasOwn(MESSAGES, code) ? code : "download_failed";
  // The school's site a login stopped on is a validated host name (SchoolResultNormalizer).
  const message = MESSAGES[knownCode].replace("{host}", trace?.stoppedHost || "学校的网站");
  // A verification that stopped the paper: which kind it was (a key the normalizer kept).
  const kind = knownCode === "captcha_required" && trace?.challengeType
    && Object.hasOwn(CHALLENGE_TYPE_LABELS, trace.challengeType) ? CHALLENGE_TYPE_LABELS[trace.challengeType] : "";
  return { code: knownCode, message: kind ? `${message}验证类型：${kind}。` : message };
}
