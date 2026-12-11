/**
 * How many schools have their account saved with auto sign-in on (the backend's ``school_logins``: by entityID, each
 * {username, password, enabled}, schools/school_login.py), read without the backend, which need not run. 0 without
 * the file, or one that cannot be read (the backend reads a broken file as its defaults). Nothing of an account is
 * returned.
 */
export declare function autoSignInSchools(env?: Record<string, string | undefined>): number;
//# sourceMappingURL=savedSignIns.d.ts.map