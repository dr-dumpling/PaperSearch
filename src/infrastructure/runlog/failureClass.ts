/**
 * Every failed institutional download is in one of five classes (ADR 0012; the list with every
 * reason and what follows it: docs/contracts/failure-reasons.zh.md): evidenced no access (the
 * school cannot have this paper: another saved school is tried at a batch's end); the user's to
 * do (their steps, settings or the school account); the site's, the school's or the network's
 * error (try again later); a site PaperSearch has no rules for yet, or whose rules missed this
 * journal's page, or an article only on a platform it has no rules for (PaperSearch's to fix: 待适配, named
 * 暂不支持 until 2026-11-25, which read as "PaperSearch cannot support this site"); or unexplained (tried once more at a batch's end,
 * investigated). "No access" is never concluded from a missing PDF, a timeout or an error.
 * Five since 2026-11-22 (user: eight classes and 58 phrasings were too many to follow; the
 * school's errors go with the site's and the network's; names of four characters at most, 外部原因
 * and 暂不支持, phrasings of ten at most): school_side, publisher_or_network and
 * article_or_site became external, adaptation went into unsupported.
 */
export type FailureClass = "no_access" | "user_side" | "external" | "unsupported" | "unexplained";

export const FAILURE_CLASSES: readonly FailureClass[] = ["no_access", "user_side", "external", "unsupported", "unexplained"];

/** Names, the same in counts, the progress window's tags and the failures list. */
export const FAILURE_CLASS_NAMES: Readonly<Record<FailureClass, string>> = {
  no_access: "没权限",
  user_side: "要你处理",
  external: "外部原因",
  unsupported: "待适配",
  unexplained: "原因不明",
};

/** The name with what it means, for the failures list's headings. */
export const FAILURE_CLASS_LABELS: Readonly<Record<FailureClass, string>> = {
  no_access: "没权限（学校用不了这篇，批量最后换下一所学校再试）",
  user_side: "要你处理（你的操作、设置或学校账号）",
  external: "外部原因（网站、学校或网络的问题，过会儿再试）",
  unsupported: "待适配（PaperSearch 的规则还没覆盖这个网站，我们来补）",
  unexplained: "原因不明（留诊断记录；开了“失败后自动重试”时批量最后再试一次）",
};

const CLASS_OF_CODE: Readonly<Record<string, FailureClass>> = {
  // The publisher denied the recognised school; the publisher has no route for
  // the school's federation; the user
  // marked the journal or publisher as without access.
  entitlement_missing: "no_access",
  institution_federation_unavailable: "no_access",
  // The school's sign-in is not enabled for the publisher: the publisher says so (Optica: "Your
  // organization does not have access via SSO"), or the school's login system does (SYSU's for
  // JAMA: "The application you have accessed is not registered for use with this service"). No
  // access by this way in, as one with no route for the school (user, 2026-11-19; it was
  // user_or_external). Another entry of the school may still have it.
  institution_not_registered: "no_access",
  no_entitlement: "no_access",
  // Yours: you skipped, cancelled, stopped the batch, closed the login page or the
  // browser, or did not finish signing in within the wait; another run of yours held
  // the browser; the institutional download was not run; PaperSearch Pro not
  // installed, or its key needed.
  user_skipped: "user_side",
  cancelled: "user_side",
  batch_stopped: "user_side",
  login_timeout: "user_side",
  // CNKI sent the network to its overseas site (a proxy's global mode): the user turns it off (cnki.py).
  cnki_overseas_site: "user_side",
  // Neither Google Chrome nor Microsoft Edge on this computer: the user installs Chrome (browser/backend.py).
  browser_missing: "user_side",
  // The app running the command keeps the download browser from starting (macOS, record 732): run it in Terminal.
  chrome_sandbox_blocked: "user_side",
  login_page_closed: "user_side",
  browser_closed: "user_side",
  profile_busy: "user_side",
  // The batch's later papers once the profile stayed held: not tried, left for 接着下.
  profile_busy_untried: "user_side",
  browser_busy: "user_side",
  // A Markdown missing figures, not kept, as the institutional download, which reads the
  // page, never ran (2026-11-16).
  institutional_not_run: "user_side",
  // The Markdown is PaperSearch Pro's: not installed, or its key needed (2026-11-18).
  markdown_pro_required: "user_side",
  markdown_pro_key_required: "user_side",
  // The school account's: its login refused the saved password, locked the account or found
  // the password expired (the user updates it).
  login_credentials_rejected: "user_side",
  idp_account_locked: "user_side",
  idp_password_expired: "user_side",
  // The school's login system's errors: it failed, it ended on its own site (the school not
  // having enabled the publisher, or this once), it stopped working mid-batch at a publisher
  // it had worked at, the paper waiting, not tried (user, 2026-11-15).
  idp_login_error: "external",
  idp_no_return_to_publisher: "external",
  login_paused: "external",
  // The publisher's or the network's: the site blocked the network or asked for a human
  // verification that did not pass (a firewall's page answered instead of a file:
  // Figshare, 2026-11-08), answered with its error page or not at all; the network was
  // down (neither doi.org nor PubMed answered, 2026-11-17); the per-hour limit kept for
  // the school; PubMed Central did not answer the Markdown's lookup (Windows,
  // 2026-11-16); a figure or a table of the page not fetched (BMJ, 2026-11-16);
  // PaperSearch Pro's server not reached for its weekly check.
  access_blocked: "external",
  cloudflare_blocked: "external",
  // The site's human verification not passed within the wait (the backend's
  // challenge_or_viewer_timeout; download_timeout, unexplained, until 2026-11-23: JAMA, BMJ).
  captcha_required: "external",
  verification_page: "external",
  // A batch paused the paper when its publisher's site blocked another of its papers, and did not
  // try it (its one retry after the pause blocked again, or the user stopped the batch first;
  // user, 2026-11-23).
  blocked_paused: "external",
  // Supplementary files the site refused: too many requests (BMJ Open's files page, 2026-11-23),
  // its verification not passed, its block.
  http_429: "external",
  // Figshare's public API refusing the files of a paper (AIP's figshare deposits): open data, so a
  // 403 is a refusal of this network, not a subscription the school lacks; the same API answered
  // from another network (Windows, 2026-11-25: 44 files).
  figshare_http_403: "external",
  challenge_timeout: "external",
  publisher_access_blocked: "external",
  // CNKI asked for a verification again within ten minutes: the backend stopped rather than pass it (cnki.py).
  cnki_verification_repeated: "external",
  publisher_content_error: "external",
  publisher_unreachable: "external",
  // The publisher's own maintenance or outage page (IEEE Xplore's "temporarily unavailable"): its doing, tried again
  // after a wait (review 2026-12-08: it fell to unexplained).
  publisher_temporarily_unavailable: "external",
  // A supplementary file its page links that the site answers 404 for: the links are the page's
  // own (every site's rules read them from the page), so the site lists a file it does not have
  // (AHA's circoutcomes.125.012945 linked ".../circcqo-2025-012945-supplemental", 2026-11-22).
  http_404: "external",
  network_unavailable: "external",
  rate_limited: "external",
  pmc_failed: "external",
  figures_missing: "external",
  tables_missing: "external",
  markdown_pro_offline: "external",
  // The article's or the site's own: accepted, its full text not online yet (Optica,
  // 2026-11-08); doi.org not knowing the DOI yet (2026-11-15) or never (a paper published
  // long ago, PubMed listing no other link, 2026-11-16); the site offers no school login
  // at all, only its own accounts or none (an open-access site): its design, not evidence
  // that the school has no access, nor a site our rules do not know (user, 2026-11-18).
  article_not_yet_published: "external",
  doi_not_resolved: "external",
  doi_not_registered: "external",
  // A CNKI article its title no longer finds on CNKI (renamed, withdrawn): the site's, not a lack of access.
  cnki_article_not_found: "external",
  // A CNKI article offered as CAJ only: the site's format, not a lack of access (user, 2026-12-06).
  cnki_caj_only: "external",
  no_institution_entry: "external",
  // An article open to all that its site gives as a web page only: nothing on its page names a PDF
  // (CAA Reviews, 2026-11-24).
  pdf_not_offered: "external",
  // A large PDF that had begun to come when the time ran out: the line's speed, tried again at the batch's end.
  pdf_transfer_timeout: "external",
  // The publisher's institution search listed nothing for the school's name (its site's search): tried again at the end.
  institution_list_not_shown: "external",
  // An open-access address that answered with a web page, not a verification page and not its PDF, whose
  // page declares no PDF either: a dead link's "not found" page, a record page, a viewer wrapping the PDF
  // (the open stages, 2026-12-07; called a challenge page until then). The site's, as pdf_not_offered.
  not_pdf: "external",
  // The article only on a platform PaperSearch has no rules for (EM-Consulte, ClinicalKey): the school's access
  // there never tried, so not no access (user, 2026-11-25: it was external for a day, "需单独订阅" read as no access);
  // a DOI leading to no site to sign in on; a site without a profile where the shared rules found no
  // institution entry: no rules for that site yet.
  unsupported_platform: "unsupported",
  unsupported_publisher: "unsupported",
  generic_institution_entry_missing: "unsupported",
  // Supplementary files: no rule for the site's files yet.
  supplements_not_supported: "unsupported",
  // A publisher with rules of its own whose article page showed no login entry the rules found:
  // its rules did not fit this journal's page (Thieme's Thrombosis and Haemostasis, whose DOI
  // prefix the rule did not know, 2026-11-22). PaperSearch's to fix, not a lack of access (user);
  // its own class until 2026-11-22, now with the sites not supported yet.
  publisher_institution_entry_missing: "unsupported",
};

export function classifyFailureCode(code: string | undefined): FailureClass {
  return code && Object.hasOwn(CLASS_OF_CODE, code) ? CLASS_OF_CODE[code] : "unexplained";
}

/**
 * A PDF whose first page did not show it is this paper (PDF 待核对): saved, to be looked over, not a failure (the user,
 * 2026-12-11). A record before then said ``status: error`` for it, its file in the run's diagnostics alone.
 */
export const REVIEW_CODES: ReadonlySet<string> = new Set(["pdf_identity_unverified", "suspicious_pdf"]);

/** A result's or a run record's ``review`` naming a PDF its first page did not confirm: where it is kept for review. */
export function reviewPath(review: unknown): string | undefined {
  if (!review || typeof review !== "object") return undefined;
  const { path, reason } = review as Record<string, unknown>;
  return typeof path === "string" && path && typeof reason === "string" && REVIEW_CODES.has(reason) ? path : undefined;
}

/**
 * A run record (or a result) of a paper saved with a PDF to check: the PDF to open. Saved as its main text since
 * 2026-12-11 (``status: ok``, ``review.saved``): its ``path``; a record from before that day said it failed and kept it
 * in the run's diagnostics alone: ``review.path``. Undefined for any other, a paper the user's stop left too.
 */
export function pdfToCheck(record: { status?: unknown; path?: unknown; review?: unknown; stopped?: unknown }): string | undefined {
  const kept = reviewPath(record.review);
  if (!kept || record.stopped === true) return undefined;
  if (record.status === "ok") {
    return (record.review as { saved?: unknown }).saved === true && typeof record.path === "string" && record.path ? record.path : undefined;
  }
  return record.path ? undefined : kept;
}

export interface FailureDescription {
  failureClass: FailureClass;
  /** no_access: the page's words or the decisive step. */
  evidence?: string;
  /** unexplained: the last step the browser reached. */
  stoppedAt?: string;
}

interface BackendEvent {
  state?: string;
  detail?: string;
}

/** Steps recorded after the outcome was decided (and the supplementary-file step). */
function afterTheOutcome(state: string): boolean {
  return state.startsWith("supplements_") || state === "publisher_session_saved" || state === "entitlement_denied";
}

/**
 * The class of a failed entitled-access stage, from its code and the
 * backend's diagnostic (or record) as the run ledger keeps it.
 */
export function describeFailure(
  code: string | undefined,
  backend?: Record<string, unknown>,
  trace?: Record<string, unknown>,
): FailureDescription {
  const detail = (backend?.diagnostic ?? backend?.record) as Record<string, unknown> | undefined;
  const events = (Array.isArray(detail?.events) ? detail.events : []) as BackendEvent[];
  let failureClass = classifyFailureCode(code);
  if (code === "login_timeout" && !events.some((event) => event.state === "login_wait_ended")) {
    // Recorded before the wait's page was kept (2026-11-01): the wait may have
    // run out on the article, where the user had nothing to do.
    failureClass = "unexplained";
  }
  if (failureClass === "no_access") {
    const evidence = noAccessEvidence(code, detail, events);
    return evidence ? { failureClass, evidence } : { failureClass };
  }
  if (failureClass === "unexplained" || code === "publisher_institution_entry_missing") {
    const exception = typeof trace?.exception === "string" ? `程序异常：${trace.exception.slice(0, 160)}` : "";
    // The backend's own words for a login it ended itself: an institution search that listed nothing in its time
    // ("机构搜索 30 秒内没有任何结果", 2026-12-11), not whatever step came after it.
    const searched = [...events].reverse().find((event) => event.state === "institution_search_empty" && event.detail);
    const stoppedAt = (searched ? String(searched.detail).slice(0, 200) : lastStep(events)) || exception;
    return stoppedAt ? { failureClass, stoppedAt } : { failureClass };
  }
  return { failureClass };
}

function noAccessEvidence(
  code: string | undefined,
  detail: Record<string, unknown> | undefined,
  events: BackendEvent[],
): string | undefined {
  if (code === "no_entitlement") return "你标记过该期刊或出版社没权限";
  if (code === "institution_not_registered") {
    // The page's own words, as the backend kept them on its block event: the publisher's, or the
    // school's login system's; not said whose, the words name the site (user, 2026-11-19).
    const said = [...events].reverse().find((event) => event.state === "institution_not_registered" && event.detail);
    return said ? `这个登录入口没有开通：${String(said.detail).slice(0, 160)}` : "这个登录入口没有开通";
  }
  if (code === "institution_federation_unavailable") {
    const notFound = [...events].reverse().find((event) => event.state === "auto_institution_not_found");
    const [said, where] = String(notFound?.detail ?? "").split(" @ ");
    // The backend's note after the school's name ("(search: …)", "(listed only …)") in words.
    const name = said?.replace(/\s*\(.*$/, "").trim();
    const site = where ? `（${hostOf(where) || where.slice(0, 60)}）` : "";
    if (!name) return "出版社没开通本校";
    const school = /^[\x21-\x7e]/.test(name) ? ` ${name} ` : name;  // a space beside a name in Latin letters
    if (said.includes("listed only with another of its sign-ins")) return `出版社只列了${school}的另一套登录，自动登录用不了${site}`;
    if (said.includes("listed only without a school sign-in")) return `出版社列出的${school}入口都不经学校登录${site}`;
    return `出版社的机构列表里没有${school.trimEnd()}${site}`;
  }
  const denied = [...events].reverse().find((event) => event.state === "entitlement_denied");
  if (denied?.detail) return String(denied.detail);
  const lines = (Array.isArray(detail?.access_evidence) ? detail.access_evidence : [])
    .filter((line): line is string => typeof line === "string" && line.trim() !== "");
  const denial = lines.find((line) =>
    /\b(?:does not|do not|not|no)\b.{0,40}\b(?:subscribe|subscribed|subscription|access|available|registered|purchased)\b/i.test(line),
  );
  // The publisher's own check decided (ScienceDirect reads its access panel);
  // records before 2026-11-01 kept only "Brought to you by", not the denial.
  return denial ?? "出版社判定学校没有订阅（这条记录没有保存页面原文）";
}

function lastStep(events: BackendEvent[]): string | undefined {
  const last = [...events].reverse().find((event) => event.state && !afterTheOutcome(event.state));
  if (!last?.state) return undefined;
  const detail = last.detail ? String(last.detail) : "";
  return detail ? `${last.state}：${detail.slice(0, 120)}` : last.state;
}

export function hostOf(url: unknown): string {
  if (typeof url !== "string") return "";
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}
