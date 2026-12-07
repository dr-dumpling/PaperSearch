// The CLI fixture's synthetic DOIs have no repository copy. Never ask a live API.
import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';

function parseTargetUrl(mod, args) {
  const first = args[0];
  if (typeof first === 'string' || first instanceof URL) {
    try {
      return new URL(first);
    } catch {
      return null;
    }
  }
  if (first && typeof first === 'object') {
    const proto = first.protocol || (mod === https ? 'https:' : 'http:');
    const host = first.hostname || first.host || '';
    const path = first.path || '/';
    if (!host) return null;
    try {
      return new URL(`${proto}//${host}${path}`);
    } catch {
      return null;
    }
  }
  return null;
}

// An open-access lane with papers left while the school's first download runs, for tests of what happens beside
// it: with PAPER_SEARCH_TEST_PMC_HOLD_UNTIL, every paper after the first one looked up waits until that file is there
// (the fake school backend writes it as that download begins), up to 30 s.
let firstDoi;
async function heldUntilDownloadBegins(doi) {
  const marker = process.env.PAPER_SEARCH_TEST_PMC_HOLD_UNTIL;
  if (!marker || (firstDoi ??= doi) === doi) return;
  for (const end = Date.now() + 30_000; !existsSync(marker) && Date.now() < end;) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function fakeIdconvRequest(doi, callback) {
  const req = new EventEmitter();
  req.destroyed = false;
  req.aborted = false;
  req.setTimeout = () => req;
  req.setNoDelay = () => req;
  req.setSocketKeepAlive = () => req;
  req.setHeader = () => {};
  req.getHeader = () => undefined;
  req.removeHeader = () => {};
  req.write = () => true;
  req.abort = () => {
    req.destroyed = true;
    req.aborted = true;
  };
  req.destroy = (err) => {
    if (req.destroyed) return req;
    req.destroyed = true;
    if (err) queueMicrotask(() => req.emit('error', err));
    queueMicrotask(() => req.emit('close'));
    return req;
  };
  if (typeof callback === 'function') req.once('response', callback);
  req.end = () => {
    void (async () => {
      await heldUntilDownloadBegins(doi.toLowerCase());
      if (req.destroyed) return;
      if (process.env.PAPER_SEARCH_TEST_PMC_LOG) {
        appendFileSync(process.env.PAPER_SEARCH_TEST_PMC_LOG, `${doi.toLowerCase()}\n`);
      }
      const res = Readable.from([JSON.stringify({ records: [] })]);
      res.statusCode = 200;
      res.statusMessage = 'OK';
      res.headers = { 'content-type': 'application/json' };
      req.emit('response', res);
    })();
    return req;
  };
  return req;
}

// Searchers use axios, which goes through node:http/https: allow only synthetic 10.1000/*
// idconv lookups and fail everything else at once instead of waiting on the network.
for (const mod of [http, https]) {
  mod.request = mod.get = (...args) => {
    const parsed = parseTargetUrl(mod, args);
    const doi = parsed?.searchParams.get('ids') || '';
    if (
      mod === https &&
      parsed?.hostname === 'pmc.ncbi.nlm.nih.gov' &&
      parsed.pathname === '/tools/idconv/api/v1/articles/' &&
      /^10\.1000\//i.test(doi)
    ) {
      const callback = typeof args.at(-1) === 'function' ? args.at(-1) : undefined;
      return fakeIdconvRequest(doi, callback);
    }
    const target = args.find((arg) => typeof arg === 'string' || arg instanceof URL) || args[0]?.hostname || '';
    throw new Error(`Unexpected request in offline school backend CLI test: ${target}`);
  };
}

globalThis.fetch = async (input) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  throw new Error(`Unexpected fetch in offline school backend CLI test: ${url.origin}${url.pathname}`);
};
