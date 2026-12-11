import type { OutputMetadata } from '../../../../outputLayout.js';
import type { DownloadTier } from '../../DownloadTier.js';
export interface DoiLandingOptions {
    /** The pause before the one more try of a request the server answered 5xx; tests shorten it. */
    busyRetryMs?: number;
}
/**
 * Where the DOI itself leads, after the indexes (Unpaywall) had nothing.
 *
 * doi.org says which agency registered the DOI and the address it points to,
 * without visiting that address. A DOI that points straight at a PDF is
 * downloaded, whoever registered it. A DOI registered elsewhere than Crossref
 * (DataCite, JaLC, mEDRA …) is mostly a repository's record (Zenodo, DSpace,
 * institutional repositories), which Unpaywall does not index: its landing page
 * is read once and the PDF it declares (citation_pdf_url) is downloaded. A
 * Crossref DOI leads to the publisher's article page, which is left to the
 * later stages (publisher API, the browser).
 */
export declare function createDoiLandingTier(options?: DoiLandingOptions): DownloadTier;
/**
 * What DataCite says of a record the indexes did not know (Crossref, OpenAlex and PubMed name the paper first),
 * for its file's name: the journal it was published in when the record says so, else the repository that keeps
 * it (Zenodo, a university's), the date it was issued, its title. A Zenodo record was named 未知期刊_未知年份
 * (2026-12-09). Undefined when DataCite does not answer in time.
 */
export declare function dataciteNaming(doi: string): Promise<OutputMetadata | undefined>;
/** "Crossref", "DataCite", "JaLC", "mEDRA" …; "" when doi.org does not say. */
export declare function registrationAgency(doi: string): Promise<string>;
/** The address the DOI points to, read from its handle record (the address itself is not visited). */
export declare function doiTarget(doi: string): Promise<string>;
//# sourceMappingURL=doiLanding.d.ts.map