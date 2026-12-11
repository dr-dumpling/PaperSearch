// The CLI fixture's synthetic DOIs have no repository copy. Never ask a live API.
import { appendFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import axios from 'axios';

// Searchers use axios, which goes through node:http/https: those fail at once too, so the open stages find
// nothing on any machine instead of waiting on the network.
for (const mod of [http, https]) {
  mod.request = mod.get = (...args) => {
    const target = args.find((arg) => typeof arg === 'string' || arg instanceof URL) || args[0]?.hostname || '';
    throw new Error(`Unexpected request in offline school backend CLI test: ${target}`);
  };
}

// doi.org, which the DOI's own landing stage (doi_landing) asks first: the synthetic DOIs are not registered there,
// so the stage is skipped without a request leaving the machine.
const axiosGet = axios.get.bind(axios);
axios.get = async (url, config) => {
  const target = String(url);
  if (target.startsWith('https://doi.org/ra/')) {
    return { status: 200, headers: {}, data: [{ DOI: target.slice('https://doi.org/ra/'.length), status: 'DOI does not exist' }] };
  }
  if (target.startsWith('https://doi.org/api/handles/')) return { status: 404, headers: {}, data: { responseCode: 100 } };
  return axiosGet(url, config);
};

// The batch's look at the network (networkLoss.ts networkReachable, a HEAD to doi.org and PubMed) after a paper the
// publisher's site did not serve: the network is up, the fixture backend being the site that failed.
const axiosHead = axios.head.bind(axios);
axios.head = async (url, config) => {
  const target = String(url);
  if (target === 'https://doi.org/' || target.startsWith('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/einfo.fcgi')) {
    return { status: 200, headers: {}, data: '' };
  }
  return axiosHead(url, config);
};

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

globalThis.fetch = async (input) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  const doi = url.searchParams.get('ids') || '';
  if (url.origin !== 'https://pmc.ncbi.nlm.nih.gov'
      || url.pathname !== '/tools/idconv/api/v1/articles/' || !/^10\.1000\//i.test(doi)) {
    throw new Error(`Unexpected fetch in offline school backend CLI test: ${url.origin}${url.pathname}`);
  }
  await heldUntilDownloadBegins(doi.toLowerCase());
  if (process.env.PAPER_SEARCH_TEST_PMC_LOG) {
    appendFileSync(process.env.PAPER_SEARCH_TEST_PMC_LOG, `${doi.toLowerCase()}\n`);
  }
  return new Response(JSON.stringify({ records: [] }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
};
