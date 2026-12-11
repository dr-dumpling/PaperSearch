/**
 * NCBI's E-utilities allow 3 requests a second from one address without a key, 10 with one, across
 * every database (https://www.ncbi.nlm.nih.gov/books/NBK25497/). PubMed and PubMed Central searched
 * at once went over it and PubMed Central was refused (2026-12-07, the `medicine` group): keyless
 * requests of both now share this pace; PubMed with its key keeps its own 10 a second.
 */
import { RateLimiter } from '../infrastructure/rate-limit/RateLimiter.js';
export const ncbiKeylessPace = new RateLimiter({ requestsPerSecond: 3, burstCapacity: 3 });
//# sourceMappingURL=ncbiShared.js.map