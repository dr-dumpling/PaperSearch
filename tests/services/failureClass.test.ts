import { describe, expect, it } from "@jest/globals";
import { classifyFailureCode, describeFailure } from "../../src/infrastructure/runlog/failureClass.js";

const diagnostic = (fields: Record<string, unknown>) => ({ diagnostic: { file: "/x/diagnostic.json", ...fields } });

describe("failure classes (ADR 0012)", () => {
  it("puts each code in one class, and anything unknown in unexplained", () => {
    expect(classifyFailureCode("entitlement_missing")).toBe("no_access");
    expect(classifyFailureCode("institution_federation_unavailable")).toBe("no_access");
    expect(classifyFailureCode("no_entitlement")).toBe("no_access");
    // Five classes since 2026-11-22 (user: the eight and their 58 phrasings were too many to follow).
    expect(classifyFailureCode("user_skipped")).toBe("user_side");
    expect(classifyFailureCode("profile_busy")).toBe("user_side");
    // The school account's: the user updates the password.
    expect(classifyFailureCode("login_credentials_rejected")).toBe("user_side");
    expect(classifyFailureCode("idp_password_expired")).toBe("user_side");
    // The school's login system's errors go with the site's and the network's (user, 2026-11-22).
    expect(classifyFailureCode("idp_login_error")).toBe("external");
    expect(classifyFailureCode("idp_no_return_to_publisher")).toBe("external");
    expect(classifyFailureCode("login_paused")).toBe("external");
    expect(classifyFailureCode("access_blocked")).toBe("external");
    // A human verification not passed in time is the site's block, not a page that hung (JAMA, BMJ, 2026-11-23); so are
    // the papers a batch paused for it and left untried, and a files page answering 429 (BMJ Open).
    for (const code of ["captcha_required", "blocked_paused", "http_429", "figshare_http_403", "challenge_timeout",
      "publisher_access_blocked"]) {
      expect([code, classifyFailureCode(code)]).toEqual([code, "external"]);
    }
    expect(classifyFailureCode("network_unavailable")).toBe("external");
    // The publisher's own outage page (IEEE Xplore, 2026-12-07): the site's, not unexplained.
    expect(classifyFailureCode("publisher_temporarily_unavailable")).toBe("external");
    expect(classifyFailureCode("doi_not_resolved")).toBe("external");
    expect(classifyFailureCode("article_not_yet_published")).toBe("external");
    // A site offering no school login at all (an open-access one): the site's doing, not no access.
    expect(classifyFailureCode("no_institution_entry")).toBe("external");
    // An open article whose site gives it as a web page only (CAA Reviews).
    expect(classifyFailureCode("pdf_not_offered")).toBe("external");
    // An open-access address answering with a web page instead of its PDF (2026-12-07).
    expect(classifyFailureCode("not_pdf")).toBe("external");
    // PaperSearch's to fix: no rules for the site, or its rules missed the journal's page.
    expect(classifyFailureCode("publisher_institution_entry_missing")).toBe("unsupported");
    // Only on a platform without rules (EM-Consulte, ClinicalKey): its access never tried, not no access (user, 2026-11-25).
    expect(classifyFailureCode("unsupported_platform")).toBe("unsupported");
    expect(classifyFailureCode("unsupported_publisher")).toBe("unsupported");
    expect(classifyFailureCode("generic_institution_entry_missing")).toBe("unsupported");
    for (const code of ["download_failed", "download_timeout", "login_not_reached", "login_required",
      "source_exception", "pdf_identity_unverified", "pdf_wrong_article", undefined, "toString"]) {
      expect(classifyFailureCode(code)).toBe("unexplained");
    }
  });

  it("counts a login timeout as the user's only when the record says it ended on a page for the user", () => {
    const ended = diagnostic({ events: [{ state: "login_wait_ended", detail: "school_login" }] });
    expect(describeFailure("login_timeout", ended).failureClass).toBe("user_side");
    // Neurological Research before the fix: the wait ran out on the article; older records cannot tell.
    const old = diagnostic({ events: [{ state: "sso_entry_clicked" }, { state: "login_state", detail: "MRI markers | https://www.tandfonline.com/doi/full/x" }, { state: "user_wait_expired" }] });
    expect(describeFailure("login_timeout", old)).toEqual({ failureClass: "unexplained", stoppedAt: "user_wait_expired" });
  });

  it("counts an entry the publisher has not enabled as no access by it, never as no subscription", () => {
    // No access by this way in, as no route for the school (user, 2026-11-19); the words say so.
    expect(describeFailure("institution_not_registered", diagnostic({
      access_evidence: ["The application you are trying to access is not registered"],
    }))).toEqual({ failureClass: "no_access", evidence: "这个登录入口没有开通" });
    const optica = diagnostic({ events: [{ state: "institution_not_registered",
      detail: "Your organization does not have access via SSO @ https://www.opticaopen.org/default.cfm" }] });
    expect(describeFailure("institution_not_registered", optica)).toEqual({ failureClass: "no_access",
      evidence: "这个登录入口没有开通：Your organization does not have access via SSO @ https://www.opticaopen.org/default.cfm" });
    expect(describeFailure("institution_not_registered", optica).evidence).not.toMatch(/订阅|subscri/);
  });

  it("keeps the evidence for no access", () => {
    const denied = diagnostic({ access_evidence: ["Access provided by Hong Mu-lan University", "Hong Mu-lan University does not subscribe to this content"] });
    expect(describeFailure("entitlement_missing", denied)).toEqual({
      failureClass: "no_access", evidence: "Hong Mu-lan University does not subscribe to this content",
    });
    const sage = diagnostic({ events: [
      { state: "auto_institution_not_found", detail: "Hong Mu-lan @ https://journals.sagepub.com/action/ssostart?redirectUri=x" },
      { state: "auto_institution_not_found", detail: "Hong Mu-lan @ https://login.openathens.net/auth?t=x" },
      { state: "institution_federation_unavailable" },
    ] });
    expect(describeFailure("institution_federation_unavailable", sage).evidence).toBe("出版社的机构列表里没有 Hong Mu-lan（login.openathens.net）");
    // The backend's note in words (Sage and JAMA listed the school only by its library's other sign-in, 2026-11-22).
    const other = diagnostic({ events: [{ state: "auto_institution_not_found",
      detail: "西沼大学 (listed only with another of its sign-ins: 1 entry) @ https://journals.sagepub.com/action/ssostart?x" }] });
    expect(describeFailure("institution_federation_unavailable", other).evidence)
      .toBe("出版社只列了西沼大学的另一套登录，自动登录用不了（journals.sagepub.com）");
    expect(describeFailure("no_entitlement").evidence).toBe("你标记过该期刊或出版社没权限");
    // ScienceDirect's own check decided; the backend keeps the page's words as an event.
    const sciencedirect = diagnostic({ access_evidence: ["Brought to you by:Hong Mu-Lan University"], events: [
      { state: "entitlement_denied", detail: "Hong Mu-lan University does not subscribe to this content on ScienceDirect." }] });
    expect(describeFailure("entitlement_missing", sciencedirect).evidence)
      .toBe("Hong Mu-lan University does not subscribe to this content on ScienceDirect.");
    // An older record kept only the school's name: "recognised" is not the evidence.
    expect(describeFailure("entitlement_missing", diagnostic({ access_evidence: ["Brought to you by:Hong Mu-Lan University"] })).evidence)
      .toBe("出版社判定学校没有订阅（这条记录没有保存页面原文）");
  });

  it("says where an unexplained failure stopped, before the steps taken after the outcome", () => {
    const capture = diagnostic({ events: [
      { state: "pdf_capture_started" },
      { state: "pdf_entry_gated", detail: "get access / access through institution shown" },
      { state: "pdf_candidate", detail: "https://www.tandfonline.com/doi/pdf/10.1080/0142159x.2026.2752868?needAccess=true" },
      { state: "supplements_found", detail: "0" },
      { state: "supplements_saved", detail: "0/0" },
    ] });
    expect(describeFailure("download_failed", capture)).toEqual({
      failureClass: "unexplained",
      stoppedAt: "pdf_candidate：https://www.tandfonline.com/doi/pdf/10.1080/0142159x.2026.2752868?needAccess=true",
    });
    expect(describeFailure("download_failed")).toEqual({ failureClass: "unexplained" });
    expect(describeFailure("download_failed", diagnostic({ events: [{ state: "pdf_capture_started" },
      { state: "supplements_not_supported", detail: "LWW" }] })).stoppedAt).toBe("pdf_capture_started");
    expect(describeFailure("source_exception", undefined, { exception: "TypeError: x is undefined" }).stoppedAt)
      .toBe("程序异常：TypeError: x is undefined");
  });

  it("says an institution search that listed nothing in its time, whatever came after it", () => {
    // Sage, wintest43: the search took 10 s of nothing for the school's absence; the user, 2026-12-11: no answer in
    // 30 s is 中途卡住 with what was seen, not 没权限.
    const said = "机构搜索 30 秒内没有任何结果（Hong Mu-lan University @ https://journals.example/action/ssostart）";
    const record = diagnostic({ events: [
      { state: "auto_institution_search", detail: "Hong Mu-lan University @ https://journals.example/action/ssostart" },
      { state: "institution_search_empty", detail: said },
      { state: "snapshot", detail: "supplements page | https://journals.example/doi/10.1000/x | A study" },
      { state: "fulltext_page_not_saved", detail: "fulltext_denied: Get access" },
      { state: "supplements_saved", detail: "0/0" },
    ] });
    expect(describeFailure("login_not_reached", record)).toEqual({ failureClass: "unexplained", stoppedAt: said });
  });
});
