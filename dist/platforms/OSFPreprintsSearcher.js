/**
 * OSF Preprints through SHARE's search (Center for Open Science): SocArXiv, PsyArXiv, EdArXiv,
 * LawArXiv and the other preprint servers hosted on OSF; social sciences, psychology, education, law.
 * Public JSON, no key: https://share.osf.io/trove/docs. Every word must match; it gives the total
 * (very large ones only as "ten thousands and more"). One class serves all of OSF (`osf`) and each
 * server (`socarxiv`, ...), which is a filter on the publisher.
 */
import { PaperFactory } from '../models/Paper.js';
import { hasAuthor, withSearchInfo } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';
/** The OSF preprint servers searched one by one; `osf` is all of them. */
export const OSF_SERVERS = {
    socarxiv: 'https://osf.io/preprints/socarxiv',
    psyarxiv: 'https://osf.io/preprints/psyarxiv',
    edarxiv: 'https://osf.io/preprints/edarxiv',
    lawarxiv: 'https://osf.io/preprints/lawarxiv'
};
const first = (value) => (value || [])[0]?.['@value'] || '';
export class OSFPreprintsSearcher extends MetadataOnlySource {
    id;
    options = ['maxResults', 'year', 'author', 'sortBy'];
    publisher;
    /** `server`: one of OSF_SERVERS, or none for every OSF preprint. */
    constructor(id = 'osf') {
        super(id, 'https://share.osf.io/trove');
        this.id = id;
        this.publisher = OSF_SERVERS[id];
    }
    async search(query, options = {}) {
        try {
            const maxResults = Math.min(options.maxResults || 10, 100);
            const params = {
                cardSearchText: query,
                'cardSearchFilter[resourceType]': 'Preprint',
                // An author is checked here, among more of the list (SHARE has no author filter of its own).
                'page[size]': options.author ? Math.min(maxResults * 3, 100) : maxResults,
                acceptMediatype: 'application/json'
            };
            if (this.publisher)
                params['cardSearchFilter[publisher]'] = this.publisher;
            if (options.sortBy === 'date')
                params.sort = '-dateCreated';
            const years = MetadataOnlySource.years(options.year);
            if (years) {
                const list = [];
                for (let year = years[0]; year <= years[1] && list.length < 80; year += 1)
                    list.push(year);
                params['cardSearchFilter[dateCreated]'] = list.join(',');
            }
            const { data } = await this.getJson('/index-card-search', params, 'OSF Preprints search');
            const hits = Number(data?.meta?.total);
            const listed = (data?.data || [])
                .map(card => this.parseCard(card))
                .filter((paper) => Boolean(paper));
            const papers = listed.filter(paper => hasAuthor(paper.authors, options.author)).slice(0, maxResults);
            return withSearchInfo(papers, {
                ...(Number.isFinite(hits) ? { hits } : {}),
                // Fewer than asked for because the others were not by the author asked for.
                ...(papers.length < maxResults && listed.length > papers.length ? { listed: listed.length } : {})
            });
        }
        catch (error) {
            this.handleHttpError(error, 'search');
        }
    }
    parseCard(card) {
        const page = card['@id'] || '';
        const title = this.cleanText(first(card.title));
        if (!page || !title)
            return null;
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
//# sourceMappingURL=OSFPreprintsSearcher.js.map