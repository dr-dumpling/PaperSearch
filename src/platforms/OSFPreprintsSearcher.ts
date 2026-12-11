/**
 * OSF Preprints through SHARE's search (Center for Open Science): SocArXiv, PsyArXiv, EdArXiv,
 * LawArXiv and the other preprint servers hosted on OSF; social sciences, psychology, education, law.
 * Public JSON, no key: https://share.osf.io/trove/docs. Every word must match; it gives the total
 * (very large ones only as "ten thousands and more"). One class serves all of OSF (`osf`) and each
 * server (`socarxiv`, ...), which is a filter on the publisher.
 */

import { Paper, PaperFactory } from '../models/Paper.js';
import { SearchOptions, hasAuthor, withSearchInfo } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';

type Value = Array<{ '@value'?: string; '@id'?: string }>;

interface TroveCard {
  '@id'?: string;
  title?: Value;
  description?: Value;
  identifier?: Value;
  dateCreated?: Value;
  creator?: Array<{ name?: Value }>;
  publisher?: Array<{ name?: Value; '@id'?: string }>;
  hasVersion?: Array<{ '@id'?: string }>;
  subject?: Array<{ prefLabel?: Value }>;
}

/** The OSF preprint servers searched one by one; `osf` is all of them. */
export const OSF_SERVERS: Record<string, string> = {
  socarxiv: 'https://osf.io/preprints/socarxiv',
  psyarxiv: 'https://osf.io/preprints/psyarxiv',
  edarxiv: 'https://osf.io/preprints/edarxiv',
  lawarxiv: 'https://osf.io/preprints/lawarxiv'
};

const first = (value: Value | undefined): string => (value || [])[0]?.['@value'] || '';

export class OSFPreprintsSearcher extends MetadataOnlySource {
  protected readonly options: (keyof SearchOptions)[] = ['maxResults', 'year', 'author', 'sortBy'];
  private readonly publisher?: string;

  /** `server`: one of OSF_SERVERS, or none for every OSF preprint. */
  constructor(private readonly id: string = 'osf') {
    super(id, 'https://share.osf.io/trove');
    this.publisher = OSF_SERVERS[id];
  }

  async search(query: string, options: SearchOptions = {}): Promise<Paper[]> {
    try {
      const maxResults = Math.min(options.maxResults || 10, 100);
      const params: Record<string, unknown> = {
        cardSearchText: query,
        'cardSearchFilter[resourceType]': 'Preprint',
        // An author is checked here, among more of the list (SHARE has no author filter of its own).
        'page[size]': options.author ? Math.min(maxResults * 3, 100) : maxResults,
        acceptMediatype: 'application/json'
      };
      if (this.publisher) params['cardSearchFilter[publisher]'] = this.publisher;
      if (options.sortBy === 'date') params.sort = '-dateCreated';
      const years = MetadataOnlySource.years(options.year);
      if (years) {
        const list: number[] = [];
        for (let year = years[0]; year <= years[1] && list.length < 80; year += 1) list.push(year);
        params['cardSearchFilter[dateCreated]'] = list.join(',');
      }

      const { data } = await this.getJson<any>('/index-card-search', params, 'OSF Preprints search');
      const hits = Number(data?.meta?.total);
      const listed = ((data?.data || []) as TroveCard[])
        .map(card => this.parseCard(card))
        .filter((paper): paper is Paper => Boolean(paper));
      const papers = listed.filter(paper => hasAuthor(paper.authors, options.author)).slice(0, maxResults);
      return withSearchInfo(papers, {
        ...(Number.isFinite(hits) ? { hits } : {}),
        // Fewer than asked for because the others were not by the author asked for.
        ...(papers.length < maxResults && listed.length > papers.length ? { listed: listed.length } : {})
      });
    } catch (error) {
      this.handleHttpError(error, 'search');
    }
  }

  private parseCard(card: TroveCard): Paper | null {
    const page = card['@id'] || '';
    const title = this.cleanText(first(card.title));
    if (!page || !title) return null;
    const identifiers = (card.identifier || []).map(item => item['@value'] || '');
    const doi = identifiers.map(value => value.match(/doi\.org\/(10\.[^\s?#]+)/i)?.[1]).find(Boolean) || '';
    const created = first(card.dateCreated);
    const [year, month, day] = created.split('-').map(Number);
    const server = (card.publisher || []).map(item => first(item.name)).filter(Boolean)[0] || '';
    const published = (card.hasVersion || []).map(item => item['@id'] || '').find(Boolean) || '';
    const osfId = page.replace(/\/+$/, '').split('/').pop() || page;
    return PaperFactory.create({
      paperId: doi || osfId,
      title,
      authors: (card.creator || []).map(person => this.cleanText(first(person.name))).filter(Boolean),
      abstract: this.cleanText(first(card.description)),
      doi,
      publishedDate: MetadataOnlySource.date(year, month, day),
      pdfUrl: /^https:\/\/osf\.io\/[a-z0-9]+$/i.test(page.replace(/\/+$/, '')) ? `${page.replace(/\/+$/, '')}/download` : '',
      url: page,
      source: this.id,
      journal: server || undefined,
      year: Number.isFinite(year) && year > 0 ? year : undefined,
      categories: (card.subject || []).map(subject => first(subject.prefLabel)).filter(Boolean),
      extra: { server, publishedVersion: published, preprint: true }
    });
  }
}
