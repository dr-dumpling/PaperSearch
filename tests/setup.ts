/**
 * Jest Test Setup
 * Global setup for all tests
 */

import { jest, beforeAll, afterAll, afterEach } from '@jest/globals';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRO_FEATURES_ENV, proFeaturesOf } from '../src/config/edition.js';

// Set test environment
process.env.NODE_ENV = 'test';
// Run ledgers from tests never land in the user's data directory.
process.env.PAPER_SEARCH_RUNLOG_DIR = mkdtempSync(join(tmpdir(), 'paper-search-runlog-'));
// Nor downloads in the user's download folder: without it, tests that name no folder used the
// one in the user's config (fixtures found in ~/Downloads, 2026-11-11). Tests of the default unset it.
process.env.DEFAULT_DOWNLOAD_PATH = mkdtempSync(join(tmpdir(), 'paper-search-downloads-'));
// CLI runs from tests never update the user's installed Skill; the sync's own tests turn it on.
process.env.PAPER_SEARCH_SKILL_AUTO_UPDATE = 'false';
// No test reaches the Zotero of the computer it runs on, nor starts one: an address nothing answers at and a
// program that is not there. The tests of Zotero point at their own stand-in (tests/helpers/fakeZotero.ts).
process.env.PAPER_SEARCH_ZOTERO_URL = 'http://127.0.0.1:9';
process.env.PAPER_SEARCH_ZOTERO_EXECUTABLE = join(tmpdir(), 'paper-search-no-zotero');
// Version checks have their own injected transport tests; other tests stay offline.
process.env.PAPER_SEARCH_UPDATE_NOTIFY = 'false';
// A development shell (maintainer/dev-env.sh) does not reach the tests: they set what they need.
for (const name of ['XDG_DATA_HOME', 'SCHOOL_DATA_DIR', 'PAPER_SEARCH_SCHOOL_EXECUTABLE', 'PAPER_SEARCH_SCHOOL_ENABLED',
  // and their names before 0.6.1
  'CARSI_DATA_DIR', 'PAPER_SEARCH_CARSI_EXECUTABLE', 'PAPER_SEARCH_CARSI_ENABLED']) {
  delete process.env[name];
}

// PaperSearch Pro's features as this edition's package.json has them (src/config/edition.ts): off in
// the public export. The tests of the Markdown turn them on at their top.
process.env[PRO_FEATURES_ENV] = proFeaturesOf(JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))) ? '1' : '0';

// Increase timeout for API tests
jest.setTimeout(30000);

// Mock console.error to reduce noise in tests
const originalConsoleError = console.error;
beforeAll(() => {
  console.error = jest.fn() as typeof console.error;
});

afterAll(() => {
  console.error = originalConsoleError;
});

// Clean up environment variables after each test
afterEach(() => {
  // Reset specific env vars that tests might modify
  delete process.env.WOS_API_VERSION;
  delete process.env.CROSSREF_MAILTO;
  delete process.env.WOS_VERBOSE_LOGGING;
  delete process.env.IEEE_API_KEY;
  delete process.env.GOOGLE_SCHOLAR_PROXY_URL;
  delete process.env.SCHOLAR_RATE_LIMIT_RPS;
  delete process.env.SCHOLAR_MAX_RETRIES;
  delete process.env.SCHOLAR_TIMEOUT_MS;
});

export {};
