/**
 * An article's landing page and the PDF it declares (``citation_pdf_url``, the
 * Google Scholar tag that repositories and most journal platforms print:
 * Zenodo, DSpace, EPrints, HAL, OJS, J-STAGE). Read with one plain request;
 * hosts that refuse plain requests are filtered out by the callers (oaHosts.ts).
 */
export interface LandingPage {
    /** Where the request ended after redirects. */
    url: string;
    /** The page itself was a PDF: download ``url``. */
    isPdf: boolean;
    /** The PDF addresses the page declares, absolute, in page order. */
    pdfUrls: string[];
    /** The record's title as the page declares it (citation_title). */
    title?: string;
}
export declare function readLandingPage(pageUrl: string, timeoutMs?: number): Promise<LandingPage>;
/** The ``citation_pdf_url`` meta tags of ``html``, resolved against ``baseUrl``. */
export declare function citationPdfUrls(html: string, baseUrl: string): string[];
//# sourceMappingURL=landingPage.d.ts.map