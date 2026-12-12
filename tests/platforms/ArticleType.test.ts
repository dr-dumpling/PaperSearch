import { describe, expect, it } from '@jest/globals';
import { articleKind, noPdfKind, pageKind, withKind, withoutKind } from '../../src/models/articleType.js';
import { failure } from '../../src/capabilities/download/batch/batchSummary.js';
import { PaperFactory } from '../../src/models/Paper.js';
import { PubMedSearcher } from '../../src/platforms/PubMedSearcher.js';
import { dedupePapers } from '../../src/capabilities/metadata-search/MultiSourceSearchService.js';

// Nature listed by PubMed for a week (2026-12-12): 42 news items, 6 errata, a review and 31 papers, the results saying
// nothing of which was which; a journal's download then took them all.
describe('one kind of paper for each record', () => {
  it.each([
    [['Journal Article'], 'research'],
    [['Journal Article', "Research Support, Non-U.S. Gov't"], 'research'],
    [['Randomized Controlled Trial', 'Journal Article'], 'research'],
    [['News'], 'news'],
    [['Published Erratum'], 'correction'],
    [['Retraction of Publication'], 'correction'],
    [['Journal Article', 'Retracted Publication'], 'retracted'],
    [['Journal Article', 'Review'], 'review'],
    [['Systematic Review', 'Meta-Analysis', 'Journal Article'], 'review'],
    [['Case Reports', 'Journal Article'], 'case_report'],
    [['Practice Guideline', 'Journal Article'], 'guideline'],
    [['Letter'], 'letter'],
    [['Letter', 'Comment'], 'letter'],
    [['Comment', 'Journal Article'], 'editorial'],
    [['Editorial'], 'editorial'],
    [['News', 'Comment'], 'news'],
    [['Meeting Abstract'], 'other'],
    [["Research Support, N.I.H., Extramural"], 'unknown'],
    [[], 'unknown'],
  ])('PubMed %j is %s', (types, kind) => {
    expect(articleKind(types, 'pubmed')).toEqual({ type: kind });
  });

  it('reads Europe PMC\'s and PMC\'s article types, OpenAlex\'s and Semantic Scholar\'s, and never guesses Crossref\'s', () => {
    expect(articleKind(['research-article', 'Journal Article'], 'europepmc')).toEqual({ type: 'research' });
    expect(articleKind(['review-article'], 'europepmc')).toEqual({ type: 'review' });
    expect(articleKind(['correction'], 'europepmc')).toEqual({ type: 'correction' });
    expect(articleKind(['article'], 'openalex')).toEqual({ type: 'research', approximate: true });
    expect(articleKind(['erratum'], 'openalex')).toEqual({ type: 'correction' });
    expect(articleKind(['JournalArticle'], 'semantic')).toEqual({ type: 'research', approximate: true });
    expect(articleKind(['JournalArticle', 'Review'], 'semantic')).toEqual({ type: 'review' });
    expect(articleKind(['LettersAndComments'], 'semantic')).toEqual({ type: 'letter' });
    expect(articleKind(['journal-article'], 'crossref')).toEqual({ type: 'unknown' });
    expect(articleKind(['posted-content'], 'crossref')).toEqual({ type: 'other', preprint: true });
  });

  it('gives each paper its kind and its source\'s types in the results', () => {
    const paper = PaperFactory.create({ paperId: '1', title: 'T', source: 'pubmed', publicationTypes: ['News'] });
    expect(PaperFactory.toDict(paper)).toMatchObject({ article_type: 'news', publication_types: 'News' });
    expect(PaperFactory.toDict(PaperFactory.create({ paperId: '2', title: 'T', source: 'openalex', publicationTypes: ['article'] })))
      .toMatchObject({ article_type: 'research', article_type_approximate: true });
    expect(PaperFactory.toDict(PaperFactory.create({ paperId: '3', title: 'T', source: 'crossref' })))
      .toMatchObject({ article_type: 'unknown', publication_types: '' });
  });

  it('reads PubMed\'s types from its records and its summaries', async () => {
    const searcher = new PubMedSearcher();
    const xml = '<?xml version="1.0"?><PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">43149663</PMID>'
      + '<Article><Journal><JournalIssue><PubDate><Year>2026</Year><Month>Dec</Month></PubDate></JournalIssue><Title>Nature</Title></Journal>'
      + '<ArticleTitle>Cracked - researchers solve the paradox of egg shells.</ArticleTitle>'
      + '<PublicationTypeList><PublicationType UI="D016433">News</PublicationType></PublicationTypeList></Article></MedlineCitation>'
      + '<PubmedData/></PubmedArticle></PubmedArticleSet>';
    const parsed = await (searcher as any).parseXmlResponse(xml);
    const [paper] = (searcher as any).parsePubMedArticles([parsed.PubmedArticleSet.PubmedArticle]);
    expect([paper.publicationTypes, paper.articleType]).toEqual([['News'], 'news']);
    const summary = (searcher as any).parseSummary({ uid: '43154588', title: 'A universal log for medical AI.', pubdate: '2026 Dec',
      pubtype: ['Journal Article'] });
    expect([summary.publicationTypes, summary.articleType]).toEqual([['Journal Article'], 'research']);
  });

  it('keeps the kind a source names precisely when several list one paper', () => {
    const crossref = PaperFactory.create({ paperId: '10.1038/d41586-026-03990-4', doi: '10.1038/d41586-026-03990-4', title: 'Cracked',
      source: 'crossref', publicationTypes: ['journal-article'] });
    const pubmed = PaperFactory.create({ paperId: '43149663', doi: '10.1038/d41586-026-03990-4', title: 'Cracked', source: 'pubmed',
      publicationTypes: ['News'] });
    const [merged] = dedupePapers([crossref, pubmed]);
    expect([merged.source, merged.articleType, merged.publicationTypes]).toEqual(['crossref', 'news', ['News']]);
    const openalex = PaperFactory.create({ paperId: 'W1', doi: '10.1/x', title: 'X', source: 'openalex', publicationTypes: ['article'] });
    const europepmc = PaperFactory.create({ paperId: 'E1', doi: '10.1/x', title: 'X', source: 'europepmc', publicationTypes: ['review-article'] });
    const [better] = dedupePapers([openalex, europepmc]);
    expect([better.articleType, better.articleTypeApproximate]).toEqual(['review', undefined]);
  });

  it.each([
    ['scopus', ['Article'], { type: 'research' }],
    ['scopus', ['Note'], { type: 'editorial' }],
    ['scopus', ['Conference Paper'], { type: 'research', approximate: true }],
    ['webofscience', ['Editorial Material'], { type: 'editorial' }],
    ['springer', ['OriginalPaper', 'Article'], { type: 'research' }],
    ['springer', ['NewsAndViews', 'Article'], { type: 'news' }],
    ['ieee', ['Conferences'], { type: 'research', approximate: true }],
    ['hal', ['ART'], { type: 'research', approximate: true }],
    ['hal', ['THESE'], { type: 'other' }],
    ['hal', ['UNDEFINED'], { type: 'other', preprint: true }],
    ['eric', ['Journal Articles', 'Reports - Research'], { type: 'research' }],
    ['eric', ['Journal Articles', 'Opinion Papers'], { type: 'editorial' }],
    ['eric', ['Journal Articles', 'Information Analyses'], { type: 'review' }],
    ['eric', ['Dissertations/Theses - Doctoral Dissertations'], { type: 'other' }],
    ['dblp', ['Conference and Workshop Papers'], { type: 'research', approximate: true }],
    ['dblp', ['Informal and Other Publications'], { type: 'other', preprint: true }],
    ['usenix', ['Conference and Workshop Papers'], { type: 'research', approximate: true }],
    ['osti', ['Technical Report'], { type: 'other' }],
    ['econbiz', ['article', 'Aufsatz in Zeitschrift', 'Article in journal'], { type: 'research', approximate: true }],
    ['econbiz', ['book', 'Graue Literatur', 'Working Paper'], { type: 'other', preprint: true }],
    ['openaire', ['Article'], { type: 'research', approximate: true }],
    ['openaire', ['Contribution for newspaper or weekly magazine'], { type: 'news' }],
    ['core', ['research article'], { type: 'research', approximate: true }],
    ['unpaywall', ['journal-article'], { type: 'unknown' }],
    ['acm', ['proceedings-article'], { type: 'research', approximate: true }],
    ['cnki', ['报纸'], { type: 'news' }],
    ['cnki', ['博士'], { type: 'other' }],
    ['cnki', ['期刊'], { type: 'unknown' }],
    ['arxiv', [], { type: 'other', preprint: true }],
    ['ssrn', ['posted-content'], { type: 'other', preprint: true }],
    ['doaj', [], { type: 'unknown' }],
    ['openalex', ['conference-paper'], { type: 'research', approximate: true }],
    ['semantic', ['JournalArticle', 'Conference'], { type: 'research', approximate: true }],
  ])('%s %j', (source, types, kind) => {
    expect(articleKind(types as string[], source as string)).toEqual(kind);
  });

  it('names a page without a PDF by its own types, a video as such, and says the paper with it', () => {
    expect(pageKind('Nature Video; WebPage')).toEqual({ type: 'news', label: '视频' });
    expect(pageKind('WebPage; News; article')).toEqual({ type: 'news', label: '新闻' });
    expect(pageKind('Research Highlight')?.label).toBe('新闻');
    expect(pageKind('Career Q&A')?.label).toBe('新闻');
    expect(pageKind('Author Correction')?.label).toBe('勘误');
    expect(pageKind('WebPage')).toBeUndefined();
    expect(noPdfKind(undefined, 'news')).toEqual({ label: '新闻' });
    expect(noPdfKind('WebPage', 'unknown')).toBeUndefined();
    expect(withKind('网站没有 PDF', { label: '视频' })).toBe('网站没有 PDF（视频）');
    expect(withoutKind('网站没有 PDF（视频）')).toBe('网站没有 PDF');
    expect(withoutKind('学校没有权限（出版社没开通本校）')).toBe('学校没有权限（出版社没开通本校）');
    const item = (attempt: object, articleType?: string) => ({ index: 1, paperId: '10.1038/x', doi: '10.1038/x', status: 'error',
      message: '', attempts: [{ stage: 'entitled_access', status: 'error', code: 'pdf_not_offered', message: '', ...attempt }],
      ...(articleType ? { articleType } : {}) }) as any;
    expect(failure(item({ pageKind: 'Nature Video; WebPage' }), 'main').reason).toBe('网站没有 PDF（视频）');
    expect(failure(item({}, 'news'), 'main').reason).toBe('网站没有 PDF（新闻）');
    expect(failure(item({}), 'main').reason).toBe('网站没有 PDF');
  });
});
