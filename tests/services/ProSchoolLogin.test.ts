import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import {
  prepareProSchoolLogin,
  proSchoolLoginNotice,
  SCHOOL_LOGIN_ENV,
  SCHOOL_LOGIN_OFF_ENV,
  useMarkdownPro,
} from "../../src/capabilities/download/content/markdown/pro.js";
import { schoolLoginEnv } from "../../src/infrastructure/school/index.js";
import { settingsWindowEnv } from "../../src/management/school/settingsWindow.js";
import { downloadBatch } from "../../src/capabilities/download/batch/batch.js";
import type { SchoolBackend } from "../../src/infrastructure/school/index.js";
import { fakeMarkdownPro } from "../helpers/fakeMarkdownPro.js";

// PaperSearch Pro's features on, whatever the edition (src/config/edition.ts).
process.env.PAPER_SEARCH_PRO_FEATURES = "1";

// PaperSearch Pro's school sign-in: its Python part written beside
// Pro and named for the backend once Pro may be used; never otherwise.
describe("PaperSearch Pro's school sign-in, prepared for the backend", () => {
  let dir: string;
  let env: Record<string, string | undefined>;
  const files = { "school_login/__init__.py": "API = 1\n", "school_login/schools/carsi/a_school.py": "STATUS = 'trial'\n" };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "paper-search-pro-login-"));
    env = { PAPER_SEARCH_PRO_PATH: join(dir, "index.js"), [SCHOOL_LOGIN_ENV]: "/stale/school_login.py" };
  });
  afterEach(() => {
    useMarkdownPro(undefined);
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes the package beside Pro, the user's alone, names its entry, and drops a school Pro no longer has", async () => {
    useMarkdownPro(fakeMarkdownPro({ schoolLogin: { apiVersion: 1, files: () => files } }));
    const entry = await prepareProSchoolLogin(env);
    expect(entry).toBe(join(dir, "school", "school_login", "__init__.py"));
    expect(env[SCHOOL_LOGIN_ENV]).toBe(entry);
    for (const [path, text] of Object.entries(files)) expect(readFileSync(join(dir, "school", path), "utf8")).toBe(text);
    if (process.platform !== "win32") expect(statSync(entry!).mode & 0o777).toBe(0o600);
    const fewer = { "school_login/__init__.py": "API = 1\n" };
    useMarkdownPro(fakeMarkdownPro({ schoolLogin: { apiVersion: 1, files: () => fewer } }));
    await prepareProSchoolLogin(env);
    expect(existsSync(join(dir, "school", "school_login", "schools", "carsi", "a_school.py"))).toBe(false);
  });

  it("names none when Pro is missing, may not be used now, or has another interface", async () => {
    for (const pro of [undefined,
      fakeMarkdownPro({ access: () => ({ ok: false, code: "markdown_pro_offline" }), schoolLogin: { apiVersion: 1, files: () => files } }),
      fakeMarkdownPro({ schoolLogin: { apiVersion: 2, files: () => files } }),
      fakeMarkdownPro()]) {
      useMarkdownPro(pro);
      env[SCHOOL_LOGIN_ENV] = "/stale/school_login.py";
      expect(await prepareProSchoolLogin(env)).toBeUndefined();
      expect(env[SCHOOL_LOGIN_ENV]).toBeUndefined();
    }
    expect(existsSync(join(dir, "school"))).toBe(false);
  });

  it("says so when saved schools' auto sign-in will not be filled in, Pro gone or its access lapsed (settings audit, 2026-12-11)", async () => {
    // The desktop extension's accounts: two with auto sign-in on, one off, one without its password.
    env.XDG_DATA_HOME = join(dir, "data");
    const school = join(dir, "data", "paper-search-cli", "school");
    mkdirSync(school, { recursive: true });
    writeFileSync(join(school, "config.json"), JSON.stringify({ school_logins: {
      "https://idp.a.edu/idp": { username: "u1", password: "p1", enabled: true, off: "" },
      "https://idp.b.edu/idp": { username: "u2", password: "p2", enabled: true, off: "" },
      "https://idp.c.edu/idp": { username: "u3", password: "p3", enabled: false, off: "user" },
      "https://idp.d.edu/idp": { username: "u4", password: "", enabled: true },
    } }));
    const cases: Array<[ReturnType<typeof fakeMarkdownPro> | undefined, string, string]> = [
      [fakeMarkdownPro({ access: () => ({ ok: false, code: "markdown_pro_offline", message: "offline past its grace" }),
        schoolLogin: { apiVersion: 1, files: () => files } }), "markdown_pro_offline", "PaperSearch Pro 暂不可用（offline past its grace）"],
      [undefined, "markdown_pro_required", "PaperSearch Pro 没有安装"],
      [fakeMarkdownPro({ schoolLogin: { apiVersion: 2, files: () => files } }), "school_login_api", "不配套"],
    ];
    for (const [pro, code, why] of cases) {
      useMarkdownPro(pro);
      expect(await prepareProSchoolLogin(env)).toBeUndefined();
      expect([env[SCHOOL_LOGIN_ENV], env[SCHOOL_LOGIN_OFF_ENV]]).toEqual([undefined, code]);
      expect(proSchoolLoginNotice()).toContain(`2 所学校存了账号、开着自动登录，这次不会自动填写：`);
      expect(proSchoolLoginNotice()).toContain(why);
    }
    // A batch says it in its first lines (its own log, batch.log too).
    const lines: string[] = [];
    const backend = { probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
      downloadLegalDoi: async () => { throw new Error("tiers are faked"); } } as unknown as SchoolBackend;
    await downloadBatch({} as never, { mode: "entitled_only", items: [{ doi: "10.1000/x" }], savePath: join(dir, "out") }, backend,
      (line) => lines.push(line), () => [{ id: "entitled_access", stage: "entitled_access",
        run: async () => ({ status: "ok", verified: true, path: "/tmp/x.pdf", message: "ok" }) }]);
    const at = lines.findIndex((line) => line.startsWith("[批量] 2 所学校存了账号、开着自动登录"));
    expect([at >= 0, at < 3]).toEqual([true, true]);
    // Pro usable: filled in, nothing said; the backend is told nothing of a lapse.
    useMarkdownPro(fakeMarkdownPro({ schoolLogin: { apiVersion: 1, files: () => files } }));
    expect(await prepareProSchoolLogin(env)).toBeDefined();
    expect([env[SCHOOL_LOGIN_OFF_ENV], proSchoolLoginNotice()]).toEqual([undefined, undefined]);
    // No account with auto sign-in on: nothing said either.
    writeFileSync(join(school, "config.json"), JSON.stringify({ school_logins: {} }));
    useMarkdownPro(undefined);
    await prepareProSchoolLogin(env);
    expect([env[SCHOOL_LOGIN_OFF_ENV], proSchoolLoginNotice()]).toEqual([undefined, undefined]);
    // The backend gets the reason with the rest of the sign-in's settings.
    expect(schoolLoginEnv({ [SCHOOL_LOGIN_OFF_ENV]: "markdown_pro_offline" })).toEqual({ [SCHOOL_LOGIN_OFF_ENV]: "markdown_pro_offline" });
  });

  it("goes to the backend and the settings window, with the maintainers' trial switch", () => {
    const given = { PAPER_SEARCH_PRO_SCHOOL_LOGIN: "/data/pro/school_login.py", PAPER_SEARCH_SCHOOL_LOGIN_TRIAL: "1",
      PAPER_SEARCH_SCHOOL_LOGIN_SURVEY: "1" };
    expect(schoolLoginEnv(given)).toEqual(given);
    expect(schoolLoginEnv({})).toEqual({});
    const window = settingsWindowEnv({ dataDir: "/data", configFile: "/cfg.json", cli: "" }, { ...given, PAPER_SEARCH_PRO_FEATURES: "1" });
    expect(window).toMatchObject(given);
  });
});
