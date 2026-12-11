import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { createEntitledAccessTier } from "../../src/capabilities/download/content/pdf/school.js";
import type { SchoolBackend } from "../../src/infrastructure/school/index.js";
import { normalizeDownloadResult } from "../../src/infrastructure/school/SchoolResultNormalizer.js";
import type { DownloadTierContext } from "../../src/capabilities/download/content/pdf/DownloadTier.js";
import { textPdf } from "../fixtures/textPdf.js";

describe("Entitled PDF acceptance", () => {
  let directory: string;
  let context: DownloadTierContext;
  beforeEach(() => {
    directory = mkdtempSync(
      join(tmpdir(), "paper-search-entitled-acceptance-"),
    );
    context = {
      searchers: {} as any,
      source: "crossref",
      paperId: "10.1000/target",
      title: "Nutrition and health",
      savePath: directory,
      useEntitledAccess: true,
      useSciHub: false,
    };
  });
  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("preserves a verified PDF and propagates a stop received during backend cleanup", async () => {
    const path = join(directory, "paper.pdf");
    writeFileSync(path, textPdf([["Nutrition and health", "doi:10.1000/target"]]));
    const backend: SchoolBackend = { probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }), downloadLegalDoi: async () => ({
      kind: "success", identifier: context.paperId, path, trace: { state: "batch_stopped" },
    }) };
    const result = await createEntitledAccessTier(backend).run(context);
    expect(result).toMatchObject({ status: "ok", path, code: "batch_stopped", verified: true });
    expect(existsSync(path)).toBe(true);
  });

  it("passes on the saved school it came through, and how many had no access (没权限时换下一所学校)", async () => {
    const path = join(directory, "paper.pdf");
    writeFileSync(path, textPdf([["Nutrition and health", "doi:10.1000/target"]]));
    const got = { downloadLegalDoi: async () => ({ kind: "success", identifier: context.paperId, path, school: "乙大学" }) } as unknown as SchoolBackend;
    expect(await createEntitledAccessTier(got).run(context)).toMatchObject({ status: "ok", school: "乙大学" });
    const none = { downloadLegalDoi: async () => ({ kind: "attempt_error", identifier: context.paperId, code: "entitlement_missing",
      message: "", schoolsTried: 2 }) } as unknown as SchoolBackend;
    expect(await createEntitledAccessTier(none).run(context)).toMatchObject({ status: "error", code: "entitlement_missing", schools: 2 });
  });

  it("keeps an empty list of supplementary files: the page was checked and listed none", async () => {
    // A resume asked for them all again when it was dropped (Windows, 2026-11-16).
    const path = join(directory, "paper.pdf");
    writeFileSync(path, textPdf([["Nutrition and health", "doi:10.1000/target"]]));
    const backend = { downloadLegalDoi: async () => ({ kind: "success", identifier: context.paperId, path, supplements: [] }) } as unknown as SchoolBackend;
    const result = await createEntitledAccessTier(backend).run({ ...context, withSupplements: true } as DownloadTierContext);
    expect(result).toMatchObject({ status: "ok", supplements: [] });
  });

  it.each([
    ["10.1000/other", "pdf_identity_mismatch"],
    ["", "pdf_identity_unverified"],
  ])(
    "retains but rejects a file with article DOI %s",
    async (articleDoi, code) => {
      const path = join(directory, "paper.pdf");
      writeFileSync(
        path,
        textPdf([
          // Another article's front page, or a page that names no article.
          articleDoi
            ? ["Another article", `doi:${articleDoi}`]
            : ["A document without identifiers"],
          ["References", "doi:10.1000/target"],
        ]),
      );
      const backend = {
        downloadLegalDoi: jest.fn(async () => ({
          kind: "success",
          identifier: context.paperId,
          path,
        })),
      } as unknown as SchoolBackend;
      const result = await createEntitledAccessTier(backend).run(context);
      expect(result).toMatchObject({
        status: "error",
        code,
        review: { path, reason: code },
      });
      expect(result.path).toBeUndefined();
      expect(existsSync(path)).toBe(true);
    },
  );

  it.each([
    "login_required",
    "paywall",
    "entitlement_missing",
    "cloudflare_blocked",
    "download_timeout",
    "browser_operation_timeout",
    "batch_stopped",
    "profile_busy",
    "publisher_content_error",
    "access_blocked",
    "source_exception",
  ])("preserves actionable %s without raw backend hints", async (code) => {
    const backend = {
      downloadLegalDoi: jest.fn(async () => ({
        kind: "attempt_error",
        identifier: context.paperId,
        code,
        message: "cookie=private https://example.org/?token=private",
      })),
    } as unknown as SchoolBackend;
    const result = await createEntitledAccessTier(backend).run(context);
    expect(result).toMatchObject({ status: "error", code });
    expect(JSON.stringify(result)).not.toMatch(/cookie|token|private|https/);
  });

  it.each([
    ["login_timeout", "登录超时"],
    ["login_page_closed", "页面已关闭"],
    ["login_credentials_rejected", "凭证被拒绝"],
    ["login_retries_exhausted", "重试次数已用尽"],
    ["institution_not_registered", "登录入口和这家出版社之间没有开通"],
    ["generic_institution_entry_missing", "按通用规则没有找到机构登录入口"],
    ["no_institution_entry", "这个网站没有学校登录入口"],
    ["pdf_not_offered", "只有网页全文，文章页上没有任何 PDF"],
    ["unsupported_publisher", "没有指向 PaperSearch 能登录的出版社网站"],
  ])(
    "preserves %s from MCP JSON through normalization and the tier",
    async (code, message) => {
      const payload = {
        success: false,
        error_type: code,
        action: "review_browser",
        reason: "cookie=private https://example.org/?token=private",
        reason_code: "institution_pdf_entitlement_missing",
        agent_hint: "private raw backend error",
        source_failures: [{ reason: "private raw exception" }],
      };
      const backend = {
        downloadLegalDoi: jest.fn(async () =>
          normalizeDownloadResult(
            { content: [{ type: "text", text: JSON.stringify(payload) }] },
            context.paperId,
          ),
        ),
      } as unknown as SchoolBackend;
      const result = await createEntitledAccessTier(backend).run(context);
      expect(result).toMatchObject({ status: "error", code });
      expect(result.message).toContain(message);
      expect(result.path).toBeUndefined();
      expect(JSON.stringify(result)).not.toMatch(
        /cookie|token|private|https|entitlement_missing/,
      );
    },
  );

  it("passes on that the visit which took the PDF saw no full text on the article page", () => {
    const outcome = (extra: Record<string, unknown>) => normalizeDownloadResult({ content: [{ type: "text",
      text: JSON.stringify({ success: true, file: "/tmp/x.pdf", ...extra }) }] }, context.paperId);
    expect(outcome({ fulltext_page_not_shown: true })).toMatchObject({ kind: "success", fulltextNotShown: true });
    expect(outcome({})).not.toHaveProperty("fulltextNotShown");
  });

  it("keeps where a wait on a school login ended, a fixed word only", async () => {
    for (const [page, kept] of [["school_login", "school_login"], ["publisher", "publisher"], ["somewhere?token=x", undefined]] as const) {
      const payload = { success: false, error_type: "login_timeout", action: "review_browser",
        artifacts: { driver: "publisher", state: "login_timeout", login_wait_page: page } };
      const backend = {
        downloadLegalDoi: jest.fn(async () =>
          normalizeDownloadResult({ content: [{ type: "text", text: JSON.stringify(payload) }] }, context.paperId),
        ),
      } as unknown as SchoolBackend;
      const result = await createEntitledAccessTier(backend).run(context);
      expect(result.trace?.loginWaitPage).toBe(kept);
    }
  });

  it.each([
    ["uis.example.edu.cn", "（uis.example.edu.cn）"],
    ["uis.example.edu.cn/?token=private", "（学校的网站）"],
  ])("names the school's site a login stopped on, a host name only: %s", async (host, shown) => {
    const payload = {
      success: false,
      error_type: "idp_no_return_to_publisher",
      action: "review_browser",
      artifacts: { driver: "publisher", state: "idp_no_return_to_publisher", stopped_host: host },
    };
    const backend = {
      downloadLegalDoi: jest.fn(async () =>
        normalizeDownloadResult({ content: [{ type: "text", text: JSON.stringify(payload) }] }, context.paperId),
      ),
    } as unknown as SchoolBackend;
    const result = await createEntitledAccessTier(backend).run(context);
    expect(result).toMatchObject({ status: "error", code: "idp_no_return_to_publisher" });
    expect(result.message).toContain(shown);
    expect(result.message).toContain("没有回到出版社");
    expect(JSON.stringify(result)).not.toMatch(/token|private/);
  });

  it.each([
    ["hcaptcha_image", "hcaptcha_image", "验证类型：hCaptcha 图像识别。"],
    ["cloudflare", "cloudflare", "验证类型：Cloudflare 5 秒盾。"],
    ["not-a-kind<script>", undefined, ""],
  ])("names the kind of verification that stopped the paper (user, 2026-11-25): %s", async (kind, kept, said) => {
    const payload = {
      success: false,
      error_type: "captcha_required",
      action: "review_access",
      artifacts: { driver: "publisher", state: "challenge_or_viewer_timeout", challenge_type: kind },
    };
    const backend = {
      downloadLegalDoi: jest.fn(async () =>
        normalizeDownloadResult({ content: [{ type: "text", text: JSON.stringify(payload) }] }, context.paperId),
      ),
    } as unknown as SchoolBackend;
    const result = await createEntitledAccessTier(backend).run(context);
    expect(result).toMatchObject({ status: "error", code: "captcha_required" });
    expect(result.trace?.challengeType).toBe(kept);
    if (said) expect(result.message).toContain(said);
    else expect(result.message).not.toContain("验证类型");
    expect(JSON.stringify(result)).not.toContain("<script>");
  });

  it.each([
    ["academic.example", "遇到没认出的人机验证（academic.example）"],
    ["academic.example/x?token=1", "遇到没认出的人机验证（出版社的网站）"],
  ])("says a verification the program does not know as such, by its site (record 651): %s", async (site, said) => {
    const payload = { success: false, error_type: "captcha_required", action: "review_access",
      artifacts: { driver: "publisher", state: "challenge_or_viewer_timeout", challenge_type: "other", challenge_host: site } };
    const backend = {
      downloadLegalDoi: jest.fn(async () =>
        normalizeDownloadResult({ content: [{ type: "text", text: JSON.stringify(payload) }] }, context.paperId),
      ),
    } as unknown as SchoolBackend;
    const result = await createEntitledAccessTier(backend).run(context);
    expect(result).toMatchObject({ status: "error", code: "captcha_required" });
    expect(result.message).toContain(said);
    expect(result.message).not.toContain("验证类型");
    expect(JSON.stringify(result)).not.toContain("token");
  });

  it.each([
    { error_type: "login_page_closed_unknown", action: "review_browser" },
    { error_type: "__proto__", action: "review_browser" },
    { error_type: "download_failed", action: "review_browser" },
  ])(
    "does not infer a login or entitlement diagnosis from reason text: %j",
    async (fields) => {
      const backend = {
        downloadLegalDoi: jest.fn(async () =>
          normalizeDownloadResult(
            {
              content: [{
                type: "text",
                text: JSON.stringify({
                  success: false,
                  ...fields,
                  reason: "login_page_closed institution_pdf_entitlement_missing cookie=private",
                }),
              }],
            },
            context.paperId,
          ),
        ),
      } as unknown as SchoolBackend;
      expect(await createEntitledAccessTier(backend).run(context)).toMatchObject({
        status: "error",
        code: "download_failed",
      });
    },
  );
});
