import axios from 'axios';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { PMCSearcher } from '../../src/platforms/PMCSearcher.js';

const pdf = Buffer.alloc(10_100, 0x20);
pdf.write('%PDF-1.7\n', 0, 'latin1');
pdf.write('\n%%EOF\n', pdf.length - 7, 'latin1');
const pdfResponse = { status: 200, headers: { 'content-type': 'application/pdf', 'content-length': String(pdf.length) }, data: pdf };
const BUCKET = 'https://pmc-oa-opendata.s3.amazonaws.com';

describe('PMCSearcher', () => {
  let dir: string;

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const download = async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmc-download-test-'));
    return new PMCSearcher().downloadPdf('PMC3531190', { savePath: dir });
  };

  // The OA Web Service (oa.fcgi) was retired in August 2026 and answered 404 for every article (2026-12-07).
  it('downloads from the PMC Article Datasets bucket and never asks the retired OA Web Service', async () => {
    const md5 = createHash('md5').update(pdf).digest('hex');
    const urls: string[] = [];
    jest.spyOn(axios, 'get').mockImplementation(async (url: any) => {
      urls.push(String(url));
      if (url === `${BUCKET}/`) return { status: 200, data: '<ListBucketResult><CommonPrefixes><Prefix>PMC3531190.1/</Prefix></CommonPrefixes></ListBucketResult>' } as any;
      if (url === `${BUCKET}/metadata/PMC3531190.1.json`) return { status: 200, data: { pdf_url: `s3://pmc-oa-opendata/PMC3531190.1/PMC3531190.1.pdf?md5=${md5}` } } as any;
      if (url === `${BUCKET}/PMC3531190.1/PMC3531190.1.pdf`) return pdfResponse as any;
      throw new Error(`unexpected ${url}`);
    });

    const filePath = await download();
    expect(filePath).toContain('pmc_PMC3531190.pdf');
    expect(fs.readFileSync(filePath).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(urls.some(url => url.includes('oa.fcgi') || url.includes('europepmc'))).toBe(false);
  });

  it('falls back to the PDFs Europe PMC lists when neither NCBI channel has one', async () => {
    const urls: string[] = [];
    jest.spyOn(axios, 'get').mockImplementation(async (url: any) => {
      urls.push(String(url));
      if (url === `${BUCKET}/`) return { status: 200, data: '<ListBucketResult></ListBucketResult>' } as any;
      if (String(url).startsWith('https://europepmc.org/api/getPdf')) return { status: 404, headers: {}, data: Buffer.from('') } as any;
      if (String(url).includes('europepmc/webservices/rest/search')) {
        return { data: { resultList: { result: [{ fullTextUrlList: { fullTextUrl: [
          { documentStyle: 'pdf', site: 'Unpaywall', url: 'https://publisher.test/article.pdf' },
          { documentStyle: 'pdf', site: 'Unpaywall', url: 'https://publisher.test/article.pdf' }
        ] } }] } } } as any;
      }
      if (url === 'https://publisher.test/article.pdf') return pdfResponse as any;
      throw new Error(`unexpected ${url}`);
    });

    const filePath = await download();
    expect(filePath).toContain('pmc_PMC3531190.pdf');
    expect(urls.filter(url => url === 'https://publisher.test/article.pdf')).toHaveLength(1);
    expect(urls.some(url => url.includes('oa.fcgi'))).toBe(false);
  });
});

describe('PMCSearcher dates', () => {
  // 2026-12-12: as in PubMed, a paper online in May showed its December issue's date.
  it('dates a paper by when it first came out, online before its issue', () => {
    const paper = (new PMCSearcher() as any).parseSummary({ uid: '1', title: 'T', pubdate: '2026 Dec', epubdate: '2026 May 10' });
    expect(paper.publishedDate.toISOString().slice(0, 10)).toBe('2026-05-10');
    expect(paper.year).toBe(2026);
  });
});
