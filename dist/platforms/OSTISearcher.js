/**
 * OSTI.gov: the US Department of Energy's records (energy, engineering, physical sciences; journal
 * articles and technical reports, 5.18 million). Public JSON API, no key: https://www.osti.gov/api/v1/docs
 * Every word must match; the total is the `X-Total-Count` header.
 */
import { PaperFactory } from '../models/Paper.js';
import { dayRange, hasAuthor, withSearchInfo } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';
export class OSTISearcher extends MetadataOnlySource {
    options = ['maxResults', 'year', 'author'];
    constructor() {
        super('osti', 'https://www.osti.gov/api/v1');
    }
    async search(query, options = {}) {
        try {
            const maxResults = Math.min(options.maxResults || 10, 100);
            const params = { q: query, rows: maxResults, page: 1 };
            // The years and a date window, as one range of days (dayRange): OSTI takes days, written MM/DD/YYYY.
            const days = dayRange(options);
            const us = (day) => `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}`;
            if (days.from)
                params.publication_date_start = us(days.from);
            if (days.to)
                params.publication_date_end = us(days.to);
            if (options.author)
                params.author = options.author;
            const { data, headers } = await this.getJson('/records', params, 'OSTI search');
            const papers = (Array.isArray(data) ? data : [])
                .map(record => this.parseRecord(record))
                .filter((paper) => Boolean(paper))
                .filter(paper => hasAuthor(paper.authors, options.author));
            const hits = Number(headers['x-total-count']);
            return withSearchInfo(papers, Number.isFinite(hits) ? { hits } : {});
        }
        catch (error) {
            this.handleHttpError(error, 'search');
        }
    }
    parseRecord(record) {
        const id = String(record.osti_id ?? '').trim();
        const title = this.cleanText(record.title || '');
        if (!id || !title)
            return null;
        const publishedDate = record.publication_date ? this.parseDate(record.publication_date) : null;
        const links = record.links || [];
        const landing = links.find(link => link.rel === 'citation')?.href || `https://www.osti.gov/biblio/${id}`;
        const fulltext = links.find(link => link.rel === 'fulltext')?.href || '';
        return PaperFactory.create({
            paperId: id,
            title,
            authors: (record.authors || []).map(name => MetadataOnlySource.personName(name)).filter(Boolean),
            abstract: this.cleanText(record.description || ''),
            doi: (record.doi || '').trim(),
            publishedDate,
            // OSTI's full-text link is a landing page for most records, not a PDF.
            pdfUrl: '',
            url: landing,
            source: 'osti',
            journal: record.journal_name || undefined,
            volume: record.journal_volume || undefined,
            issue: record.journal_issue || undefined,
            year: publishedDate ? publishedDate.getUTCFullYear() : undefined,
            keywords: record.subjects || [],
            publicationTypes: record.product_type ? [record.product_type] : [],
            extra: {
                productType: record.product_type || '',
                reportNumber: record.report_number || '',
                publisher: record.publisher || '',
                fullTextPage: fulltext
            }
        });
    }
}
//# sourceMappingURL=OSTISearcher.js.map