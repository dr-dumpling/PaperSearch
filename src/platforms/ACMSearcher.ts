/**
 * ACM Digital Library metadata through Crossref (ACM's DOI prefix 10.1145), not ACM's own search.
 * Before 2026-12-07 it had its own copy of the Crossref search, which read `2018-` as 2018 only and
 * dated papers by their print issue; it now goes through CrossrefSearcher and its queue.
 */

import { CrossrefPrefixSearcher } from './CrossrefPrefixSearcher.js';
import { CrossrefSearcher } from './CrossrefSearcher.js';

export class ACMSearcher extends CrossrefPrefixSearcher {
  constructor(crossref?: CrossrefSearcher) {
    super('acm', { prefixes: ['10.1145'], landing: doi => `https://dl.acm.org/doi/${doi}` }, crossref);
  }
}
