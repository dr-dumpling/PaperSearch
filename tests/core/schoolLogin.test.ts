import { describe, expect, it } from "@jest/globals";
import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { blockedBySite, schoolAttemptDetails, schoolReasonWithDetail, schoolShortReason } from "../../src/infrastructure/school/index.js";
import { classifyFailureCode, FAILURE_CLASS_LABELS } from "../../src/infrastructure/runlog/failureClass.js";
import { LOGIN_NO_SCREEN, LOGIN_UNAVAILABLE, schoolLogin } from "../../src/management/school/login.js";

describe("paper-search school login", () => {
  const base = { executable: "/runtime/venv/bin/paper-search-school", env: {}, platform: "darwin" as const, exists: () => true };
  const never = async () => { throw new Error("must not run"); };

  it("needs the extension, a screen and an article's DOI before it starts anything", async () => {
    expect(await schoolLogin({ ...base, executable: "", doi: "10.1/x", run: never }))
      .toEqual({ ok: false, success: false, error: LOGIN_UNAVAILABLE, exitCode: 1 });
    expect(await schoolLogin({ ...base, platform: "linux", doi: "10.1/x", run: never }))
      .toEqual({ ok: false, success: false, error: LOGIN_NO_SCREEN, exitCode: 1 });
    expect(await schoolLogin({ ...base, doi: "elsevier", run: never })).toMatchObject({ ok: false, exitCode: 2 });
  });

  it("runs the backend's login and passes on its reply: success only once signed in", async () => {
    const calls: string[][] = [];
    const signedIn = { success: true, state: "signed_in", message: "已登录学校，这篇文章能看全文；之后下载沿用这个登录" };
    const result = await schoolLogin({ ...base, doi: "https://doi.org/10.1016/j.arth.2022.02.032", maxWait: 120,
      run: async (_file, args) => { calls.push(args); return { stdout: `progress\n${JSON.stringify(signedIn)}\n`, code: 0 }; } });
    expect(calls).toEqual([["login", "--doi", "10.1016/j.arth.2022.02.032", "--max-wait", "120"]]);
    expect(result).toEqual({ ...signedIn, ok: true });
    const closed = { success: false, state: "browser_closed", message: "下载浏览器被关闭了，没有完成登录" };
    expect(await schoolLogin({ ...base, doi: "10.1016/j.arth.2022.02.032",
      run: async () => ({ stdout: JSON.stringify(closed), code: 1 }) })).toEqual({ ...closed, ok: false, exitCode: 1 });
  });
});

describe("a download browser closed by the user", () => {
  it("is said as such and counted as the user's, not unexplained", () => {
    expect(schoolAttemptDetails("browser_closed").message).toBe("下载浏览器被关闭了，这一篇没有下完；需要时重新下载即可。");
    // Merged with the busy browser (2026-12-11), its own cause kept for the list.
    expect(schoolShortReason("browser_closed")).toBe("浏览器被关或占用");
    expect(schoolReasonWithDetail("browser_closed")).toBe("浏览器被关或占用（浏览器被关闭）");
    expect(classifyFailureCode("browser_closed")).toBe("user_side");
  });
});

describe("the download browser open when the school must change", () => {
  it("is the user's to close, said as a busy browser, not unexplained", () => {
    expect(schoolAttemptDetails("browser_busy").message).toContain("下载浏览器正开着");
    expect(schoolShortReason("browser_busy")).toBe("浏览器被关或占用");
    expect(schoolReasonWithDetail("browser_busy")).toBe("浏览器被关或占用（浏览器被占用）");
    expect(classifyFailureCode("browser_busy")).toBe("user_side");
  });
});

describe("every failure code the school backend sends", () => {
  // The backend's error_type literals: each needs its own message and short reason here, or a
  // new one is shown as a generic download failure (browser_busy was, until 2026-12-08).
  function pythonFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? pythonFiles(path) : name.endsWith(".py") ? [path] : [];
    });
  }

  it("has a message and a short reason on the CLI's side", () => {
    const codes = new Set<string>();
    for (const file of pythonFiles("school/paper_search_school")) {
      for (const match of readFileSync(file, "utf8").matchAll(/error_type\s*=\s*"([a-z_]+)"/g)) codes.add(match[1]);
    }
    expect(codes.size).toBeGreaterThan(3);
    const missing = [...codes].filter((code) =>
      schoolShortReason(code, "?") === "?" || schoolAttemptDetails(code).code !== code);
    expect(missing).toEqual([]);
  });
});

describe("a failure's text and the batch's one more try", () => {
  it("says the batch tries again only with its setting, 失败后自动重试, off by default (JACC, Windows 2026-12-10)", () => {
    // JACC failed 原因不明 (login_not_reached), its text said 批量最后会再试一次; the setting was off and nothing tried it.
    const codes = new Set(["login_not_reached", "captcha_required", "login_required", "publisher_temporarily_unavailable"]);
    for (const file of readdirSync("school/paper_search_school/engine", { recursive: true }) as string[]) {
      if (!file.endsWith(".py")) continue;
      for (const match of readFileSync(join("school/paper_search_school/engine", file), "utf8").matchAll(/error_type\s*=\s*"([a-z_]+)"/g)) codes.add(match[1]);
    }
    const promising = [...codes].filter((code) => {
      const said = schoolAttemptDetails(code).message;
      return /批量[^。；]*再试一次/.test(said) && !said.includes("失败后自动重试");
    });
    expect(promising).toEqual([]);
    expect(schoolAttemptDetails("login_not_reached").message).toContain("“接着下”");
    expect(FAILURE_CLASS_LABELS.unexplained).toContain("失败后自动重试");
  });
});

describe("the publisher's own outage page", () => {
  it("is said as the site's error, to be tried later, not no access", () => {
    expect(schoolAttemptDetails("publisher_temporarily_unavailable").message)
      .toBe("出版社网站暂时停止服务（它自己的维护或故障页面），未取得 PDF；这不代表没有权限，稍后再试。");
    expect(schoolShortReason("publisher_temporarily_unavailable")).toBe("网站出错");
    expect(schoolReasonWithDetail("publisher_temporarily_unavailable")).toBe("网站出错（出版社网站出错）");
    // Figshare's API refusing the files there, not the publisher blocking (Windows 2026-12-10): said 被网站拦截 since
    // 2026-12-11, its cause kept, and it pauses no publisher.
    expect(schoolShortReason("figshare_http_403")).toBe("被网站拦截");
    expect(schoolReasonWithDetail("figshare_http_403")).toBe("被网站拦截（附录仓储拒绝访问）");
    expect(blockedBySite("figshare_http_403")).toBe(false);
    expect(blockedBySite("access_blocked")).toBe(true);
  });
});
