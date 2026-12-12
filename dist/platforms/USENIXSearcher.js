import { PaperFactory } from '../models/Paper.js';
import { PaperSource, searchInfoOf, withSearchInfo } from './PaperSource.js';
import { DBLPSearcher } from './DBLPSearcher.js';
const USENIX_TERMS = [
    'usenix',
    'osdi',
    'fast',
    'nsdi',
    'atc',
    'security symposium',
    'lisa',
    'srecon',
    'hotcloud',
    'hotstorage',
    'hotsec',
    'woot'
];
export class USENIXSearcher extends PaperSource {
    dblp;
    constructor(dblpSearcher = new DBLPSearcher()) {
        super('usenix', 'https://dblp.org/search/publ/api');
        this.dblp = dblpSearcher;
    }
    getCapabilities() {
        return {
            search: true,
            download: false,
            fullText: false,
            citations: false,
            requiresApiKey: false,
            supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy', 'sortOrder']
        };
    }
    async search(query, options = {}) {
        const maxResults = options.maxResults || 10;
        let dblpResults;
        try {
            dblpResults = await this.dblp.search(`${query} USENIX`, {
                ...options,
                maxResults: Math.min(Math.max(maxResults * 4, 40), 100)
            });
        }
        catch (error) {
            this.handleHttpError(error, 'search');
        }
        const papers = dblpResults
            .filter(paper => this.isUsenixPaper(paper))
            .map(paper => this.toUsenixPaper(paper))
            .slice(0, maxResults);
        const notApplied = searchInfoOf(dblpResults)?.notApplied;
        return withSearchInfo(papers, notApplied ? { notApplied } : {});
    }
    async downloadPdf(_paperId, _options = {}) {
        throw new Error('USENIX search returns metadata only; use returned URLs or download_with_fallback.');
    }
    async readPaper(_paperId, _options = {}) {
        throw new Error('USENIX search does not provide full-text extraction.');
    }
    isUsenixPaper(paper) {
        const haystack = [
            paper.title,
            paper.journal || '',
            paper.url,
            paper.doi,
            JSON.stringify(paper.extra || {})
        ].join(' ').toLowerCase();
        return USENIX_TERMS.some(term => haystack.includes(term));
    }
    toUsenixPaper(paper) {
        return PaperFactory.create({
            ...paper,
            paperId: paper.paperId,
            title: paper.title,
            source: 'usenix',
            extra: {
                ...(paper.extra || {}),
                backingSource: 'dblp',
                originalSource: paper.source
            }
        });
    }
}
//# sourceMappingURL=USENIXSearcher.js.map