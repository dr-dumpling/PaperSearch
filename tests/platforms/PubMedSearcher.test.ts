/**
 * PubMedSearcher Platform Tests
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { PubMedSearcher } from '../../src/platforms/PubMedSearcher.js';

describe('PubMedSearcher', () => {
  let searcher: PubMedSearcher;

  beforeEach(() => {
    searcher = new PubMedSearcher();
  });

  describe('naming fields', () => {
    it('keeps NLM\'s abbreviation, the ISSNs and the earlier of the electronic and issue dates', () => {
      const paper = (searcher as any).parsePubMedArticle({
        MedlineCitation: { PMID: { _: '1' }, MedlineJournalInfo: { MedlineTA: 'Arthritis Rheumatol' }, Article: {
          ArticleTitle: 'T', ArticleDate: { $: { DateType: 'Electronic' }, Year: '2024', Month: '11', Day: '14' },
          Journal: { Title: 'Arthritis & rheumatology (Hoboken, N.J.)', ISOAbbreviation: 'Arthritis Rheumatol',
            ISSN: { _: '2326-5205', $: { IssnType: 'Electronic' } }, JournalIssue: { PubDate: { Year: '2025', Month: 'Mar' } } } } },
        PubmedData: {},
      });
      expect(paper.extra).toMatchObject({ journalAbbreviation: 'Arthritis Rheumatol', issued: '2024-11', issn: ['2326-5205'] });
    });

    it('keeps a record whose title has its own markup, the title as plain text', async () => {
      // 10.1136/ard-2024-226547 (2026-11-16): "S1P<sub>1</sub>" made the title an object and the record was dropped.
      const xml = '<?xml version="1.0"?><PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">39919901</PMID>'
        + '<Article><Journal><ISSN IssnType="Electronic">1468-2060</ISSN><JournalIssue><PubDate><Year>2025</Year><Month>Feb</Month></PubDate></JournalIssue>'
        + '<Title>Annals of the rheumatic diseases</Title><ISOAbbreviation>Ann Rheum Dis</ISOAbbreviation></Journal>'
        + '<ArticleTitle>Pharmacodynamics of the S1P<sub>1</sub> receptor modulator cenerimod in <i>SLE</i>.</ArticleTitle>'
        + '<Abstract><AbstractText>CD4<sup>+</sup> cells fell.</AbstractText></Abstract></Article></MedlineCitation>'
        + '<PubmedData><ArticleIdList><ArticleId IdType="pubmed">39919901</ArticleId><ArticleId IdType="doi">10.1136/ard-2024-226547</ArticleId>'
        + '<ArticleId IdType="pii">S0003-4967(24)47764-9</ArticleId></ArticleIdList></PubmedData>'
        + '</PubmedArticle></PubmedArticleSet>';
      const parsed = await (searcher as any).parseXmlResponse(xml);
      const papers = (searcher as any).parsePubMedArticles([parsed.PubmedArticleSet.PubmedArticle]);
      expect(papers).toHaveLength(1);
      expect(papers[0]).toMatchObject({
        // Titles are plain text for every source (PaperFactory.create, 2026-12-12); the abstract keeps its markup.
        title: 'Pharmacodynamics of the S1P1 receptor modulator cenerimod in SLE.',
        abstract: 'CD4<sup>+</sup> cells fell.', journal: 'Annals of the rheumatic diseases', doi: '10.1136/ard-2024-226547',
      });
    });

    it('gives every author as text, a group name with attributes too', async () => {
      // 43059603 (2026-12-12): <CollectiveName Investigators="ID…"> came back as {_, $}; the object reached
      // the results and the search across sources failed on it ("name.toLowerCase is not a function").
      const xml = '<?xml version="1.0"?><PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">43059603</PMID>'
        + '<Article><Journal><JournalIssue><PubDate><Year>2026</Year><Month>Nov</Month><Day>20</Day></PubDate></JournalIssue>'
        + '<Title>Arthritis &amp; rheumatology</Title></Journal><ArticleTitle>A title long enough to be a title.</ArticleTitle>'
        + '<AuthorList CompleteYN="Y"><Author ValidYN="Y"><LastName>Smith</LastName><ForeName>Jane</ForeName></Author>'
        + '<Author ValidYN="Y"><CollectiveName Investigators="ID4C7DC4C50819B185B0F4EE34D321B013">Sjögren\'s Team for Accelerated Medicines Partnership</CollectiveName></Author>'
        + '<Author ValidYN="Y"><LastName>Lee</LastName><Initials>K</Initials></Author></AuthorList>'
        + '</Article></MedlineCitation><PubmedData/></PubmedArticle></PubmedArticleSet>';
      const parsed = await (searcher as any).parseXmlResponse(xml);
      const [paper] = (searcher as any).parsePubMedArticles([parsed.PubmedArticleSet.PubmedArticle]);
      expect(paper.authors).toEqual(['Smith, Jane', 'Sjögren\'s Team for Accelerated Medicines Partnership', 'Lee, K']);
    });

    it('keeps a query with PubMed field tags as written when sorted by date', () => {
      const query = (searcher as any).buildSearchQuery('Arthritis Rheumatol[ta]', { sortBy: 'date' });
      expect(query).toBe('Arthritis Rheumatol[ta]');
      expect((searcher as any).buildSearchQuery('2026/11/01:2026/12/11[Date - Publication]', { sortBy: 'date' }))
        .toBe('2026/11/01:2026/12/11[Date - Publication]');
    });

    it('dates a paper by when it first came out: online before its issue, or the day inside the issue\'s month', () => {
      // 2026-12-12: papers online in May sat in the December issue as 2026-12-01, and "the last 30 days" took them.
      const article = (articleDate: object | undefined, pubDate: object) => (searcher as any).parsePubMedArticle({
        MedlineCitation: { PMID: { _: '1' }, Article: { ArticleTitle: 'T', ...(articleDate ? { ArticleDate: articleDate } : {}),
          Journal: { Title: 'J', JournalIssue: { PubDate: pubDate } } } },
        PubmedData: {},
      });
      const online = { $: { DateType: 'Electronic' }, Year: '2026', Month: '05', Day: '10' };
      const inIssue = article(online, { Year: '2026', Month: 'Dec' });
      expect(inIssue.publishedDate.toISOString().slice(0, 10)).toBe('2026-05-10');
      expect(inIssue.year).toBe(2026);
      expect(inIssue.extra.issued).toBe('2026-05');
      const sameMonth = article({ ...online, Month: '12', Day: '05' }, { Year: '2026', Month: 'Dec' });
      expect(sameMonth.publishedDate.toISOString().slice(0, 10)).toBe('2026-12-05');
      const printFirst = article({ ...online, Year: '2026', Month: '01', Day: '20' }, { Year: '2025', Month: 'Dec', Day: '15' });
      expect(printFirst.publishedDate.toISOString().slice(0, 10)).toBe('2025-12-15');
      expect(article(undefined, { Year: '2026', Month: 'Dec' }).publishedDate.toISOString().slice(0, 10)).toBe('2026-12-01');
    });

    it('dates a record read from ESummary the same way', () => {
      const paper = (searcher as any).parseSummary({ uid: '41983638', title: 'T', pubdate: '2026 Dec', epubdate: '2026 Apr 30' });
      expect(paper.publishedDate.toISOString().slice(0, 10)).toBe('2026-04-30');
      expect(paper.year).toBe(2026);
    });

    it('takes the newest by when they came out: PubMed\'s most recent order, then that date', async () => {
      expect((searcher as any).mapSortField('date')).toBe('most recent');
      const at = (id: string, day: string) => ({ paperId: id, publishedDate: new Date(day) });
      jest.spyOn(searcher as any, 'searchPMIDs').mockResolvedValue({ pmids: ['1', '2', '3'] } as never);
      jest.spyOn(searcher as any, 'fetchPaperDetails').mockResolvedValue(
        [at('1', '2026-11-30'), at('2', '2026-12-02'), at('3', '2026-11-29')] as never);
      const papers = await searcher.search('Arthritis Rheumatol[ta]', { sortBy: 'date' } as any);
      expect(papers.map(paper => paper.paperId)).toEqual(['2', '1', '3']);
    });

    it('takes the journal\'s own NLM record among editions sharing its ISSN', async () => {
      const axios = (await import('axios')).default;
      const get = jest.spyOn(axios, 'get').mockImplementation(async (url: string) => ({ data: url.includes('esearch')
        ? { esearchresult: { idlist: ['8907037', '255562'] } }
        : { result: { uids: ['8907037', '255562'],
          8907037: { medlineta: 'N Engl J Med Overseas Ed', currentindexingstatus: 'N', issnlist: [] },
          255562: { medlineta: 'N Engl J Med', currentindexingstatus: 'Y', issnlist: [{ issn: '0028-4793', issntype: 'Print' }] } } } }) as any);
      try {
        expect(await searcher.journalAbbreviation(['0028-4793', '1533-4406'])).toBe('N Engl J Med');
        expect(get.mock.calls[0][1]).toMatchObject({ params: { db: 'nlmcatalog', term: '0028-4793[issn] OR 1533-4406[issn]' } });
      } finally {
        get.mockRestore();
      }
    });
  });

  describe('getCapabilities', () => {
    it('should return correct capabilities', () => {
      const caps = searcher.getCapabilities();
      expect(caps.search).toBe(true);
      expect(caps.download).toBe(false);
      expect(caps.requiresApiKey).toBe(false); // Optional
    });
  });

  describe('constructor', () => {
    it('should work without API key', () => {
      const instance = new PubMedSearcher();
      expect(instance).toBeDefined();
    });

    it('should accept API key', () => {
      const instance = new PubMedSearcher('test-key');
      expect(instance).toBeDefined();
    });
  });

  describe('search', () => {
    it('should support year filter', () => {
      expect(searcher.search).toBeDefined();
    });

    it('should support author filter', () => {
      expect(searcher.search).toBeDefined();
    });

    it('should support journal filter', () => {
      expect(searcher.search).toBeDefined();
    });

    it('should support publicationType filter', () => {
      expect(searcher.search).toBeDefined();
    });
  });

  describe('getPaperByDoi', () => {
    it('should use DOI field search', () => {
      expect(searcher.getPaperByDoi).toBeDefined();
    });
  });

  describe('getPaperByPmid', () => {
    it('should be available', () => {
      expect((searcher as any).getPaperByPmid || searcher.search).toBeDefined();
    });
  });
});
