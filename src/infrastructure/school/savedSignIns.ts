/** The schools whose sign-in the desktop extension fills in for the user: their accounts as its config.json keeps them. */
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { resolveDefaultSchoolProfileDir } from "./SchoolBackendClient.js";

/**
 * How many schools have their account saved with auto sign-in on (the backend's ``school_logins``: by entityID, each
 * {username, password, enabled}, schools/school_login.py), read without the backend, which need not run. 0 without
 * the file, or one that cannot be read (the backend reads a broken file as its defaults). Nothing of an account is
 * returned.
 */
export function autoSignInSchools(env: Record<string, string | undefined> = process.env): number {
  const file = join(resolveDefaultSchoolProfileDir(env), "config.json");
  if (!existsSync(file)) return 0;
  let logins: unknown;
  try {
    logins = (JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")) as Record<string, unknown> | null)?.school_logins;
  } catch (error) {
    if (error instanceof SyntaxError) return 0;
    throw error;
  }
  if (!logins || typeof logins !== "object" || Array.isArray(logins)) return 0;
  return Object.values(logins as Record<string, unknown>).filter((entry) => {
    const account = entry as Record<string, unknown> | null;
    return !!account && typeof account === "object" && account.enabled === true && !!account.username && !!account.password;
  }).length;
}
