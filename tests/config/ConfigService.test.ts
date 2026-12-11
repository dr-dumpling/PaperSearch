import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { homedir, tmpdir } from "os";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import {
  CONFIG_KEYS,
  environmentOverrides,
  environmentOverridesSaid,
  migrateLegacyConfigFile,
  RETIRED_CONFIG_KEYS,
  resolveDownloadPath,
  getConfigPath,
  getConfigValue,
  importEnvFile,
  initUserConfig,
  isConfigTrue,
  listConfigEntries,
  loadUserConfigIntoEnv,
  readUserConfig,
  setUserConfigValue,
  unsetUserConfigValue,
} from "../../src/config/ConfigService.js";

describe("ConfigService", () => {
  it("uses one download preference and notices edits made by the capsule", () => {
    const old = process.env.DEFAULT_DOWNLOAD_PATH;
    try {
      delete process.env.DEFAULT_DOWNLOAD_PATH;
      expect(resolveDownloadPath()).toBe(join(homedir(), "Downloads", "PaperSearch"));
      setUserConfigValue("DEFAULT_DOWNLOAD_PATH", "/first");
      loadUserConfigIntoEnv();
      expect(resolveDownloadPath()).toBe("/first");
      writeFileSync(getConfigPath(), JSON.stringify({ DEFAULT_DOWNLOAD_PATH: "/from-capsule" }));
      expect(resolveDownloadPath()).toBe("/from-capsule");
      expect(resolveDownloadPath("/explicit")).toBe("/explicit");
      process.env.DEFAULT_DOWNLOAD_PATH = "/shell-override";
      expect(resolveDownloadPath()).toBe("/shell-override");
    } finally {
      if (old === undefined) delete process.env.DEFAULT_DOWNLOAD_PATH;
      else process.env.DEFAULT_DOWNLOAD_PATH = old;
    }
  });
  it("says which saved values the shell's environment wins over, the environment still winning (settings audit, 2026-12-11)", () => {
    const old = { path: process.env.DEFAULT_DOWNLOAD_PATH, key: process.env.SEMANTIC_SCHOLAR_API_KEY };
    try {
      writeFileSync(getConfigPath(), JSON.stringify({ DEFAULT_DOWNLOAD_PATH: "/from-window", SEMANTIC_SCHOLAR_API_KEY: "saved-key-1234567" }));
      process.env.DEFAULT_DOWNLOAD_PATH = "/from-shell";
      process.env.SEMANTIC_SCHOLAR_API_KEY = "saved-key-1234567";
      expect(resolveDownloadPath()).toBe("/from-shell");
      // The same value in both is no override; a different one is, its saved value masked.
      expect(environmentOverrides().map((entry) => [entry.key, entry.source, entry.savedButOverridden]))
        .toEqual([["DEFAULT_DOWNLOAD_PATH", "environment", "/fro...ndow"]]);
      expect(environmentOverridesSaid(["DEFAULT_DOWNLOAD_PATH"])).toContain("a change in the settings window does not take effect");
      expect(environmentOverridesSaid([])).toBeUndefined();
      delete process.env.DEFAULT_DOWNLOAD_PATH;
      expect(environmentOverrides()).toEqual([]);
    } finally {
      for (const [name, value] of [["DEFAULT_DOWNLOAD_PATH", old.path], ["SEMANTIC_SCHOLAR_API_KEY", old.key]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it("drops the keys nothing read from the config file, keeping the rest (settings audit, 2026-12-11)", () => {
    expect([...RETIRED_CONFIG_KEYS].filter((key) => (CONFIG_KEYS as readonly string[]).includes(key))).toEqual([]);
    writeFileSync(getConfigPath(), JSON.stringify({ LOG_LEVEL: "debug", RATE_LIMIT_BURST: "5", CROSSREF_MAILTO: "a@b.org" }));
    expect(migrateLegacyConfigFile()).toBe(true);
    expect(readUserConfig()).toEqual({ CROSSREF_MAILTO: "a@b.org" });
    expect(migrateLegacyConfigFile()).toBe(false);
    expect(() => setUserConfigValue("LOG_LEVEL", "debug")).toThrow("Unsupported config key: LOG_LEVEL");
  });

  it("drops a saved OpenAIRE key: OpenAIRE is searched without one (the user, 2026-12-11)", () => {
    expect(CONFIG_KEYS).not.toContain("OPENAIRE_API_KEY");
    writeFileSync(getConfigPath(), JSON.stringify({ OPENAIRE_API_KEY: "eyJ.saved.token", CORE_API_KEY: "core-key" }));
    expect(migrateLegacyConfigFile()).toBe(true);
    expect(readUserConfig()).toEqual({ CORE_API_KEY: "core-key" });
    expect(() => setUserConfigValue("OPENAIRE_API_KEY", "x")).toThrow("Unsupported config key: OPENAIRE_API_KEY");
  });

  it("selects the configured executable with environment precedence", () => {
    const previous = process.env.PAPER_SEARCH_SCHOOL_EXECUTABLE;
    try {
      delete process.env.PAPER_SEARCH_SCHOOL_EXECUTABLE;
      setUserConfigValue(
        "PAPER_SEARCH_SCHOOL_EXECUTABLE",
        "/candidate/bin/paper-search-school",
      );
      expect(getConfigValue("PAPER_SEARCH_SCHOOL_EXECUTABLE")).toBe(
        "/candidate/bin/paper-search-school",
      );
      process.env.PAPER_SEARCH_SCHOOL_EXECUTABLE = "/override/bin/paper-search-school";
      expect(getConfigValue("PAPER_SEARCH_SCHOOL_EXECUTABLE")).toBe(
        "/override/bin/paper-search-school",
      );
    } finally {
      if (previous === undefined)
        delete process.env.PAPER_SEARCH_SCHOOL_EXECUTABLE;
      else process.env.PAPER_SEARCH_SCHOOL_EXECUTABLE = previous;
    }
  });
  let tempDir: string;
  let originalConfigFile: string | undefined;
  let originalSemanticKey: string | undefined;
  let originalSchoolEnabled: string | undefined;
  let originalScholarProxy: string | undefined;
  let originalScholarRate: string | undefined;
  let originalScholarRetries: string | undefined;
  let originalScholarTimeout: string | undefined;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "paper-search-config-test-"));
    originalConfigFile = process.env.PAPER_SEARCH_CONFIG_FILE;
    originalSemanticKey = process.env.SEMANTIC_SCHOLAR_API_KEY;
    originalSchoolEnabled = process.env.PAPER_SEARCH_SCHOOL_ENABLED;
    process.env.PAPER_SEARCH_CONFIG_FILE = join(tempDir, "config.json");
    delete process.env.SEMANTIC_SCHOLAR_API_KEY;
    delete process.env.PAPER_SEARCH_SCHOOL_ENABLED;
    originalScholarProxy = process.env.GOOGLE_SCHOLAR_PROXY_URL;
    originalScholarRate = process.env.SCHOLAR_RATE_LIMIT_RPS;
    originalScholarRetries = process.env.SCHOLAR_MAX_RETRIES;
    originalScholarTimeout = process.env.SCHOLAR_TIMEOUT_MS;
    delete process.env.GOOGLE_SCHOLAR_PROXY_URL;
    delete process.env.SCHOLAR_RATE_LIMIT_RPS;
    delete process.env.SCHOLAR_MAX_RETRIES;
    delete process.env.SCHOLAR_TIMEOUT_MS;
  });

  afterEach(() => {
    if (originalConfigFile === undefined)
      delete process.env.PAPER_SEARCH_CONFIG_FILE;
    else process.env.PAPER_SEARCH_CONFIG_FILE = originalConfigFile;

    if (originalSemanticKey === undefined)
      delete process.env.SEMANTIC_SCHOLAR_API_KEY;
    else process.env.SEMANTIC_SCHOLAR_API_KEY = originalSemanticKey;

    if (originalSchoolEnabled === undefined)
      delete process.env.PAPER_SEARCH_SCHOOL_ENABLED;
    else process.env.PAPER_SEARCH_SCHOOL_ENABLED = originalSchoolEnabled;

    if (originalScholarProxy === undefined)
      delete process.env.GOOGLE_SCHOLAR_PROXY_URL;
    else process.env.GOOGLE_SCHOLAR_PROXY_URL = originalScholarProxy;

    if (originalScholarRate === undefined)
      delete process.env.SCHOLAR_RATE_LIMIT_RPS;
    else process.env.SCHOLAR_RATE_LIMIT_RPS = originalScholarRate;
    if (originalScholarRetries === undefined)
      delete process.env.SCHOLAR_MAX_RETRIES;
    else process.env.SCHOLAR_MAX_RETRIES = originalScholarRetries;
    if (originalScholarTimeout === undefined)
      delete process.env.SCHOLAR_TIMEOUT_MS;
    else process.env.SCHOLAR_TIMEOUT_MS = originalScholarTimeout;

    rmSync(tempDir, { recursive: true, force: true });
  });

  it("creates and reads a user config file", () => {
    const init = initUserConfig();
    expect(init.path).toBe(getConfigPath());
    expect(init.created).toBe(true);

    setUserConfigValue("SEMANTIC_SCHOLAR_API_KEY", "semantic-test-key");
    expect(readUserConfig()).toEqual({
      SEMANTIC_SCHOLAR_API_KEY: "semantic-test-key",
    });

    unsetUserConfigValue("SEMANTIC_SCHOLAR_API_KEY");
    expect(readUserConfig()).toEqual({});
  });

  it("names the file, line and column of a broken config without quoting it", () => {
    // A literal backslash-n after the closing brace, as a mis-escaped script once wrote.
    writeFileSync(getConfigPath(), '{\n  "EASYSCHOLAR_KEY": "secret-value"\n}\\n');

    let message = "";
    let code = "";
    try {
      readUserConfig();
    } catch (error) {
      message = (error as Error).message;
      code = (error as { code?: string }).code ?? "";
    }
    expect(code).toBe("CONFIG_INVALID");
    expect(message).toContain(`Config file is not valid JSON (line 3, column 2): ${getConfigPath()}`);
    expect(message).toContain("run `paper-search setup` to create a new one");
    expect(message).not.toContain("secret-value");

    writeFileSync(getConfigPath(), "[]");
    expect(() => readUserConfig()).toThrow(`Config file is not a JSON object: ${getConfigPath()}`);
  });

  it("reads a config saved with a UTF-8 BOM", () => {
    writeFileSync(getConfigPath(), '\uFEFF{"DEFAULT_DOWNLOAD_PATH": "D:\\\\Papers"}\r\n');
    expect(readUserConfig()).toEqual({ DEFAULT_DOWNLOAD_PATH: "D:\\Papers" });
  });

  it("loads user config into missing environment variables without overriding shell env", () => {
    setUserConfigValue("SEMANTIC_SCHOLAR_API_KEY", "from-config");
    process.env.SEMANTIC_SCHOLAR_API_KEY = "from-env";

    expect(loadUserConfigIntoEnv()).toEqual([]);
    expect(process.env.SEMANTIC_SCHOLAR_API_KEY).toBe("from-env");

    delete process.env.SEMANTIC_SCHOLAR_API_KEY;
    expect(loadUserConfigIntoEnv()).toEqual(["SEMANTIC_SCHOLAR_API_KEY"]);
    expect(process.env.SEMANTIC_SCHOLAR_API_KEY).toBe("from-config");
  });

  it("imports supported keys from a dotenv file and masks listed values", () => {
    const envPath = join(tempDir, ".env");
    writeFileSync(
      envPath,
      [
        "SEMANTIC_SCHOLAR_API_KEY=semantic-test-key",
        "PAPER_SEARCH_UNPAYWALL_EMAIL=user@example.com",
        "CORE_MAX_RESULTS_CAP=300",
        "UNSUPPORTED_KEY=ignored",
      ].join("\n"),
    );

    const result = importEnvFile(envPath);
    expect(result.imported).toEqual([
      "SEMANTIC_SCHOLAR_API_KEY",
      "PAPER_SEARCH_UNPAYWALL_EMAIL",
      "CORE_MAX_RESULTS_CAP",
    ]);

    const entries = listConfigEntries();
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "SEMANTIC_SCHOLAR_API_KEY",
          configured: true,
          value: "sema...-key",
        }),
        expect.objectContaining({
          key: "PAPER_SEARCH_UNPAYWALL_EMAIL",
          configured: true,
          value: "us***@example.com",
        }),
        expect.objectContaining({
          key: "CORE_MAX_RESULTS_CAP",
          configured: true,
          value: "***",
        }),
      ]),
    );
  });

  it("keeps the Elsevier metadata key and rejects the removed Wiley TDM token", () => {
    setUserConfigValue("ELSEVIER_API_KEY", "elsevier-metadata-key");

    expect(readUserConfig()).toEqual({
      ELSEVIER_API_KEY: "elsevier-metadata-key",
    });
    expect(() => setUserConfigValue("WILEY_TDM_TOKEN", "legacy-token")).toThrow(
      "Unsupported config key: WILEY_TDM_TOKEN",
    );
  });

  it("exposes the opt-in flag, explicit executable and the user's no, without account settings", () => {
    expect(CONFIG_KEYS.filter((key) => key.includes("SCHOOL"))).toEqual([
      "PAPER_SEARCH_SCHOOL_ENABLED",
      "PAPER_SEARCH_SCHOOL_EXECUTABLE",
      "PAPER_SEARCH_SCHOOL_DECLINED",
      "PAPER_SEARCH_SCHOOL_AUTO_UPDATE",
    ]);
  });

  it("enables the school backend only for the exact true string in user config", () => {
    expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(false);

    for (const value of ["false", "TRUE", "1", "yes", " true ", ""]) {
      setUserConfigValue("PAPER_SEARCH_SCHOOL_ENABLED", value);
      expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(false);
    }

    setUserConfigValue("PAPER_SEARCH_SCHOOL_ENABLED", "true");
    expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(true);
  });

  it("gives the environment value priority over user config without coercion", () => {
    setUserConfigValue("PAPER_SEARCH_SCHOOL_ENABLED", "true");

    for (const value of ["false", "TRUE", "1", "yes", " true ", ""]) {
      process.env.PAPER_SEARCH_SCHOOL_ENABLED = value;
      expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(false);
    }

    process.env.PAPER_SEARCH_SCHOOL_ENABLED = "true";
    expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(true);
  });

  it.each([
    ["", false],
    ["false", true],
  ])(
    "does not overwrite an explicitly defined %p environment value from user config",
    (environmentValue, configured) => {
      setUserConfigValue("PAPER_SEARCH_SCHOOL_ENABLED", "true");
      process.env.PAPER_SEARCH_SCHOOL_ENABLED = environmentValue;

      expect(loadUserConfigIntoEnv()).not.toContain(
        "PAPER_SEARCH_SCHOOL_ENABLED",
      );
      expect(process.env.PAPER_SEARCH_SCHOOL_ENABLED).toBe(environmentValue);
      expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(false);
      expect(
        listConfigEntries(true).find(
          (entry) => entry.key === "PAPER_SEARCH_SCHOOL_ENABLED",
        ),
      ).toEqual(
        expect.objectContaining({
          configured,
          source: "environment",
        }),
      );
    },
  );

  it("lets a value copied from the config file follow a later write of that file", () => {
    // setup reported the extension disabled right after installing it: the
    // process kept the copy "false" it had loaded (review 2026-11-02).
    setUserConfigValue("PAPER_SEARCH_SCHOOL_ENABLED", "false");
    expect(loadUserConfigIntoEnv()).toContain("PAPER_SEARCH_SCHOOL_ENABLED");
    expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(false);

    setUserConfigValue("PAPER_SEARCH_SCHOOL_ENABLED", "true");
    expect(process.env.PAPER_SEARCH_SCHOOL_ENABLED).toBe("true");
    expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(true);
    expect(
      listConfigEntries(true).find(
        (entry) => entry.key === "PAPER_SEARCH_SCHOOL_ENABLED",
      )?.source,
    ).toBe("user_config");

    unsetUserConfigValue("PAPER_SEARCH_SCHOOL_ENABLED");
    expect(process.env.PAPER_SEARCH_SCHOOL_ENABLED).toBeUndefined();
    expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(false);
  });

  it("keeps the environment's own value when the config file is written", () => {
    process.env.PAPER_SEARCH_SCHOOL_ENABLED = "false";
    setUserConfigValue("PAPER_SEARCH_SCHOOL_ENABLED", "true");
    expect(process.env.PAPER_SEARCH_SCHOOL_ENABLED).toBe("false");
    expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(false);
  });

  it("does not carry user-config provenance across config file paths", () => {
    const firstConfigPath = join(tempDir, "first-config.json");
    const secondConfigPath = join(tempDir, "second-config.json");

    process.env.PAPER_SEARCH_CONFIG_FILE = firstConfigPath;
    setUserConfigValue("PAPER_SEARCH_SCHOOL_ENABLED", "true");
    expect(loadUserConfigIntoEnv()).toContain("PAPER_SEARCH_SCHOOL_ENABLED");
    expect(
      listConfigEntries(true).find(
        (entry) => entry.key === "PAPER_SEARCH_SCHOOL_ENABLED",
      )?.source,
    ).toBe("user_config");

    process.env.PAPER_SEARCH_CONFIG_FILE = secondConfigPath;
    setUserConfigValue("PAPER_SEARCH_SCHOOL_ENABLED", "true");
    process.env.PAPER_SEARCH_SCHOOL_ENABLED = "true";

    expect(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")).toBe(true);
    expect(
      listConfigEntries(true).find(
        (entry) => entry.key === "PAPER_SEARCH_SCHOOL_ENABLED",
      )?.source,
    ).toBe("environment");
  });

  it("accepts Scholar proxy configuration and masks the full proxy value", () => {
    setUserConfigValue(
      "GOOGLE_SCHOLAR_PROXY_URL",
      "socks5://user:password@127.0.0.1:1080",
    );

    const entry = listConfigEntries().find(
      (item) => item.key === "GOOGLE_SCHOLAR_PROXY_URL",
    );
    expect(entry).toEqual({
      key: "GOOGLE_SCHOLAR_PROXY_URL",
      configured: true,
      source: "user_config",
      value: "***configured***",
    });
  });

  it("accepts the low-volume Scholar tuning keys", () => {
    setUserConfigValue("SCHOLAR_RATE_LIMIT_RPS", "0.5");
    setUserConfigValue("SCHOLAR_MAX_RETRIES", "2");
    setUserConfigValue("SCHOLAR_TIMEOUT_MS", "15000");

    expect(readUserConfig()).toEqual(
      expect.objectContaining({
        SCHOLAR_RATE_LIMIT_RPS: "0.5",
        SCHOLAR_MAX_RETRIES: "2",
        SCHOLAR_TIMEOUT_MS: "15000",
      }),
    );
  });
});
