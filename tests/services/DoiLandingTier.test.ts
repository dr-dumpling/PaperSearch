import axios from "axios";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { textPdf } from "../fixtures/textPdf.js";
import { createDoiLandingTier, dataciteNaming } from "../../src/capabilities/download/content/pdf/open/tiers/doiLanding.js";
import { createUnpaywallTier } from "../../src/capabilities/download/content/pdf/open/tiers/unpaywall.js";
import { citationPdfUrls } from "../../src/capabilities/download/content/pdf/open/landingPage.js";
import { browserFallsBack, oaHostPolicy } from "../../src/capabilities/download/content/pdf/open/oaHosts.js";
import { UnpaywallSearcher } from "../../src/platforms/UnpaywallSearcher.js";

const pdf = textPdf([["Example article", "doi:10.5281/zenodo.123"]]);
const pdfResponse = () => ({ status: 200, headers: { "content-type": "application/pdf", "content-length": String(pdf.length) }, data: pdf });
const page = (html: string, url: string) => ({
  status: 200,
  headers: { "content-type": "text/html; charset=utf-8" },
  data: Readable.from([Buffer.from(html)]),
  request: { res: { responseUrl: url } },
});
const doiApi = (doi: string, agency: string, target: string) => ({
  [`https://doi.org/ra/${doi}`]: { status: 200, data: [{ DOI: doi, RA: agency }] },
  [`https://doi.org/api/handles/${doi}?type=URL`]: {
    status: 200,
    data: { responseCode: 1, values: [{ type: "URL", data: { value: target } }] },
  },
});
const context = (doi: string, extra: Record<string, unknown> = {}) => ({
  searchers: {} as never,
  source: "crossref",
  paperId: doi,
  doi,
  savePath: mkdtempSync(join(tmpdir(), "paper-search-doi-")),
  useEntitledAccess: true,
  useSciHub: false,
  ...extra,
});
/** A server's 5xx as axios throws it. */
const busy = (status: number) => {
  throw Object.assign(new Error(`Request failed with status code ${status}`), { response: { status } });
};
const datacite = (doi: string, attributes: Record<string, unknown>, repository?: string) => ({
  [`https://api.datacite.org/dois/${doi}?include=client`]: {
    status: 200,
    data: { data: { attributes }, ...(repository ? { included: [{ type: "clients", attributes: { name: repository } }] } : {}) },
  },
});
/** axios.get answering from ``routes``; every URL asked is recorded. */
function serve(routes: Record<string, unknown | (() => unknown)>) {
  const asked: string[] = [];
  jest.spyOn(axios, "get").mockImplementation(async (url: string) => {
    asked.push(url);
    const route = routes[url];
    if (route === undefined) throw new Error(`unexpected ${url}`);
    return (typeof route === "function" ? (route as () => unknown)() : route) as never;
  });
  return asked;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe("the DOI's own landing page (doi_landing)", () => {
  it("downloads the PDF a repository record declares when the DOI is not Crossref's", async () => {
    const asked = serve({
      ...doiApi("10.26240/heal.ntua.1", "DataCite", "https://dspace.example.edu/handle/1/53356"),
      "https://dspace.example.edu/handle/1/53356": () => page(
        '<html><head><meta name="citation_title" content="Semantic segmentation &amp; robots"><meta content="/bitstream/1/53356/1/thesis.pdf" name="citation_pdf_url"/></head></html>',
        "https://dspace.example.edu/handle/1/53356",
      ),
      "https://dspace.example.edu/bitstream/1/53356/1/thesis.pdf": pdfResponse,
    });
    const record = context("10.26240/heal.ntua.1") as Record<string, unknown>;
    const result = await createDoiLandingTier().run(record as never);
    expect(result.status).toBe("ok");
    // Crossref has no title for a DataCite DOI: the record's own title serves the identity check.
    expect(record.title).toBe("Semantic segmentation & robots");
    expect(existsSync(result.path!)).toBe(true);
    expect(result.trace).toMatchObject({ agency: "DataCite", pdfUrl: "https://dspace.example.edu/bitstream/1/53356/1/thesis.pdf" });
    expect(asked).toContain("https://dspace.example.edu/bitstream/1/53356/1/thesis.pdf");
  });

  it("takes a Zenodo record's PDF through its records API, not its slow page", async () => {
    const asked = serve({
      ...doiApi("10.5281/zenodo.123", "DataCite", "https://zenodo.org/doi/10.5281/zenodo.123"),
      "https://zenodo.org/api/records/123": {
        status: 200,
        data: { metadata: { title: "A technical note" }, files: [
          { key: "data.csv", links: { self: "https://zenodo.org/api/records/124/files/data.csv/content" } },
          { key: "paper.pdf", links: { self: "https://zenodo.org/api/records/124/files/paper.pdf/content" } },
        ] },
      },
      "https://zenodo.org/api/records/124/files/paper.pdf/content": pdfResponse,
    });
    const record = context("10.5281/zenodo.123", { title: "Given by the caller" }) as Record<string, unknown>;
    const result = await createDoiLandingTier().run(record as never);
    expect(result.status).toBe("ok");
    expect(record.title).toBe("Given by the caller");
    expect(result.trace).toMatchObject({ via: "zenodo_api", pdfUrl: "https://zenodo.org/api/records/124/files/paper.pdf/content" });
    expect(asked).not.toContain("https://zenodo.org/doi/10.5281/zenodo.123");
  });

  it("does not visit the publisher's page a Crossref DOI leads to", async () => {
    const asked = serve(doiApi("10.1000/article", "Crossref", "https://publisher.example.com/article/1"));
    const result = await createDoiLandingTier().run(context("10.1000/article"));
    expect(result.status).toBe("skipped");
    expect(asked).not.toContain("https://publisher.example.com/article/1");
  });

  it("downloads a PDF the DOI points straight at, whoever registered it", async () => {
    serve({
      ...doiApi("10.1000/direct", "Crossref", "https://journal.example.org/uploads/issue4.pdf"),
      "https://journal.example.org/uploads/issue4.pdf": pdfResponse,
    });
    const result = await createDoiLandingTier().run(context("10.1000/direct"));
    expect(result.status).toBe("ok");
  });

  it("leaves arXiv to the final preprint stage and bot-protected hosts to the browser", async () => {
    serve(doiApi("10.48550/arxiv.2401.00001", "DataCite", "https://arxiv.org/abs/2401.00001"));
    const arxiv = context("10.48550/arxiv.2401.00001") as Record<string, unknown>;
    const deferred = await createDoiLandingTier().run(arxiv as never);
    expect(deferred.status).toBe("skipped");
    expect(arxiv.preprintIds).toEqual(["2401.00001"]);

    jest.restoreAllMocks();
    serve(doiApi("10.1000/wiley", "DataCite", "https://onlinelibrary.wiley.com/doi/10.1000/wiley"));
    const browser = await createDoiLandingTier().run(context("10.1000/wiley"));
    expect(browser).toMatchObject({ status: "skipped", code: "browser_only" });
  });

  it("tries a repository's page and file once more after a pause when it answers 5xx (ETH, 2026-12-09)", async () => {
    let pages = 0;
    let files = 0;
    const asked = serve({
      ...doiApi("10.3929/ethz-c-1", "DataCite", "https://repo.example.edu/handle/1/1"),
      "https://repo.example.edu/handle/1/1": () => (pages++ === 0 ? busy(500) : page(
        '<meta name="citation_pdf_url" content="https://repo.example.edu/bitstreams/1/download">',
        "https://repo.example.edu/entities/publication/1",
      )),
      "https://repo.example.edu/bitstreams/1/download": () => (files++ === 0 ? busy(500) : pdfResponse()),
    });
    const result = await createDoiLandingTier({ busyRetryMs: 0 }).run(context("10.3929/ethz-c-1") as never);
    expect(result.status).toBe("ok");
    expect(result.trace?.retried).toEqual(["repo.example.edu HTTP 500, tried again after 0 s", "repo.example.edu HTTP 500, tried again after 0 s"]);
    expect(asked.filter((url) => url === "https://repo.example.edu/bitstreams/1/download")).toHaveLength(2);
  });

  it("says both answers when the server is still busy, and does not try a 4xx again", async () => {
    serve({
      ...doiApi("10.3929/ethz-c-2", "DataCite", "https://repo.example.edu/handle/1/2"),
      "https://repo.example.edu/handle/1/2": () => busy(503),
    });
    const down = await createDoiLandingTier({ busyRetryMs: 0 }).run(context("10.3929/ethz-c-2") as never);
    expect(down).toMatchObject({ status: "error",
      message: "repo.example.edu: the record's page could not be read (Request failed with status code 503. The same again after 0 s.)" });

    jest.restoreAllMocks();
    const asked = serve({
      ...doiApi("10.3929/ethz-c-3", "DataCite", "https://repo.example.edu/handle/1/3"),
      "https://repo.example.edu/handle/1/3": () => page('<meta name="citation_pdf_url" content="https://repo.example.edu/3.pdf">', "https://repo.example.edu/handle/1/3"),
      "https://repo.example.edu/3.pdf": () => ({ status: 404, headers: { "content-type": "text/html" }, data: Readable.from([Buffer.from("<html>Not found</html>")]) }),
    });
    const gone = await createDoiLandingTier({ busyRetryMs: 0 }).run(context("10.3929/ethz-c-3") as never);
    expect(gone).toMatchObject({ status: "error", message: "repo.example.edu: PDF download failed with HTTP 404: provider refused the request" });
    expect(gone.trace).not.toHaveProperty("retried");
    expect(asked.filter((url) => url === "https://repo.example.edu/3.pdf")).toHaveLength(1);
  });

  it("names the record by DataCite when the indexes knew nothing of it: its repository and when it was issued (Zenodo, 2026-12-09)", async () => {
    const asked = serve({
      ...doiApi("10.5281/zenodo.9", "DataCite", "https://zenodo.org/records/9"),
      "https://zenodo.org/api/records/9": { status: 200, data: { metadata: { title: "Trunk rotation" },
        files: [{ key: "a.pdf", links: { self: "https://zenodo.org/api/records/9/files/a.pdf/content" } }] } },
      "https://zenodo.org/api/records/9/files/a.pdf/content": pdfResponse,
      ...datacite("10.5281/zenodo.9", { titles: [{ title: "Trunk rotation" }], publisher: "Some Publications LLC", publicationYear: 2026,
        container: {}, dates: [{ date: "2026-12-08", dateType: "Issued" }] }, "Zenodo"),
    });
    const result = await createDoiLandingTier().run(context("10.5281/zenodo.9") as never);
    expect(result.status).toBe("ok");
    expect(result.naming).toEqual({ repository: "Zenodo", year: 2026, issued: "2026-12", title: "Trunk rotation" });

    // The indexes knew the journal: DataCite is not asked.
    asked.length = 0;
    const known = await createDoiLandingTier().run(context("10.5281/zenodo.9", { outputMetadata: { journal: "J Test" } }) as never);
    expect(known.naming).toBeUndefined();
    expect(asked.some((url) => url.startsWith("https://api.datacite.org/"))).toBe(false);
  });

  it("takes the journal a DataCite record names before its repository, and its year without a date", async () => {
    serve({
      ...datacite("10.1000/dc.1", { titles: [{ title: "A" }], publicationYear: "2024",
        relatedItems: [{ relationType: "IsPublishedIn", relatedItemType: "Journal", titles: [{ title: "Journal of Tests" }] }] }, "Some Repository"),
      ...datacite("10.1000/dc.2", { titles: [{ title: "B" }], container: { type: "Series", title: "Working Papers" } }),
    });
    expect(await dataciteNaming("10.1000/dc.1")).toEqual({ journal: "Journal of Tests", year: 2024, title: "A" });
    expect(await dataciteNaming("10.1000/dc.2")).toEqual({ journal: "Working Papers", title: "B" });
    expect(await dataciteNaming("10.1000/dc.3")).toBeUndefined();
  });

  it("is skipped when doi.org has no address for the DOI", async () => {
    serve({
      "https://doi.org/ra/10.1000/missing": { status: 200, data: [{ DOI: "10.1000/missing", status: "DOI does not exist" }] },
      "https://doi.org/api/handles/10.1000/missing?type=URL": { status: 404, data: { responseCode: 100 } },
    });
    const result = await createDoiLandingTier().run(context("10.1000/missing"));
    expect(result).toEqual({ status: "skipped", message: "doi.org gives no address for this DOI." });
  });
});

describe("citation_pdf_url", () => {
  it("reads either attribute order, quotes, entities and relative addresses", () => {
    const html = [
      "<meta name='citation_title' content='x'>",
      '<META NAME="citation_pdf_url" CONTENT="https://repo.example.edu/bitstream/1/a.pdf?x=1&amp;y=2">',
      '<meta content="../files/b.pdf" name="citation_pdf_url" />',
      '<meta name="citation_pdf_url" content="https://repo.example.edu/bitstream/1/a.pdf?x=1&amp;y=2">',
    ].join("\n");
    expect(citationPdfUrls(html, "https://repo.example.edu/handle/1/view")).toEqual([
      "https://repo.example.edu/bitstream/1/a.pdf?x=1&y=2",
      "https://repo.example.edu/handle/files/b.pdf",
    ]);
  });
});

describe("Unpaywall locations that are the record's page", () => {
  it("downloads the PDF the page declares (HAL)", async () => {
    const asked = serve({
      "https://hal.science/hal-1": () => page(
        '<meta name="citation_pdf_url" content="https://hal.science/hal-1/document" />',
        "https://hal.science/hal-1",
      ),
      "https://hal.science/hal-1/document": pdfResponse,
    });
    const result = await createUnpaywallTier().run(context("10.1000/hal", {
      searchers: {
        unpaywall: {
          resolvePdfCandidates: async () => [{ url: "https://hal.science/hal-1", hostType: "repository", version: "publishedVersion" }],
        },
      },
    }) as never);
    expect(result.status).toBe("ok");
    expect(result.trace).toMatchObject({ pdfUrl: "https://hal.science/hal-1/document" });
    expect(asked).toEqual(["https://hal.science/hal-1", "https://hal.science/hal-1", "https://hal.science/hal-1/document"]);
  });
});

describe("Unpaywall locations given only as a page (2026-12-07: 13 Crossref misses)", () => {
  const unpaywall = (candidates: Array<Record<string, unknown>>) => ({ resolvePdfCandidates: async () => candidates });

  it("keeps a location without url_for_pdf, after the PDFs of its version, but not a doi.org link", async () => {
    const searcher = new UnpaywallSearcher("tests@example.org");
    (searcher as any).fetchRecord = async () => ({
      oa_locations: [
        { url: "https://journal.example.org/article/view/7", host_type: "publisher", version: "publishedVersion" },
        { url_for_pdf: "https://repo.example.edu/7.pdf", url: "https://repo.example.edu/7", host_type: "repository", version: "submittedVersion" },
        { url_for_pdf: "https://journal.example.org/7.pdf", host_type: "publisher", version: "publishedVersion" },
        { url: "https://doi.org/10.1000/seven", host_type: "publisher", version: "publishedVersion" },
      ],
    });
    expect(await searcher.resolvePdfCandidates("10.1000/seven")).toEqual([
      { url: "https://journal.example.org/7.pdf", hostType: "publisher", version: "publishedVersion" },
      { url: "https://journal.example.org/article/view/7", hostType: "publisher", version: "publishedVersion", page: true },
      { url: "https://repo.example.edu/7.pdf", hostType: "repository", version: "submittedVersion" },
    ]);
  });

  it("downloads the PDF the page declares and says which page gave it", async () => {
    const asked = serve({
      "https://journal.example.org/article/view/7": () => page(
        '<meta name="citation_pdf_url" content="https://journal.example.org/article/download/7/12">',
        "https://journal.example.org/article/view/7",
      ),
      "https://journal.example.org/article/download/7/12": pdfResponse,
    });
    const result = await createUnpaywallTier().run(context("10.1000/seven", {
      searchers: { unpaywall: unpaywall([{ url: "https://journal.example.org/article/view/7", hostType: "publisher", version: "publishedVersion", page: true }]) },
    }) as never);
    expect(result.status).toBe("ok");
    expect(result.trace).toMatchObject({ page: "https://journal.example.org/article/view/7", pdfUrl: "https://journal.example.org/article/download/7/12" });
    expect(asked).toEqual(["https://journal.example.org/article/view/7", "https://journal.example.org/article/download/7/12"]);
  });

  it("says what a location gave instead of a PDF: a Word document is no web page, nor read as one (2026-12-09)", async () => {
    const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document;charset=utf-8";
    const asked = serve({
      "https://repo.example.es/bitstream/1/guidelines.docx": () => ({ status: 200, headers: { "content-type": docx },
        data: Readable.from([Buffer.from("PK\u0003\u0004word/document.xml")]) }),
    });
    const result = await createUnpaywallTier().run(context("10.1000/docx", {
      searchers: { unpaywall: unpaywall([{ url: "https://repo.example.es/bitstream/1/guidelines.docx", hostType: "repository", version: "publishedVersion" }]) },
    }) as never);
    expect(result).toMatchObject({ status: "error", code: "not_pdf",
      message: `repo.example.es: Resolved URL returned a Word document instead of a PDF (content-type was ${docx}).` });
    expect(asked).toEqual(["https://repo.example.es/bitstream/1/guidelines.docx"]);
  });

  it("fails as a web page instead of a PDF when the page declares none", async () => {
    const asked = serve({
      "https://journal.example.org/article/view/8": () => page("<html><title>Article</title></html>", "https://journal.example.org/article/view/8"),
    });
    const result = await createUnpaywallTier().run(context("10.1000/eight", {
      searchers: { unpaywall: unpaywall([{ url: "https://journal.example.org/article/view/8", hostType: "publisher", version: "publishedVersion", page: true }]) },
    }) as never);
    expect(result).toMatchObject({ status: "error", code: "not_pdf" });
    expect(asked).toEqual(["https://journal.example.org/article/view/8"]);
  });
});

describe("MDPI and Springer by plain request first (2026-12-07)", () => {
  const challenge = () => ({
    status: 200,
    headers: { "content-type": "text/html" },
    data: Readable.from([Buffer.from("<html><title>Just a moment...</title><script src=/cdn-cgi/challenge-platform/></script></html>")]),
  });
  const located = (url: string) => ({ resolvePdfCandidates: async () => [{ url, hostType: "publisher", version: "publishedVersion" }] });

  it("is a plain host now, whose verification page goes to the browser", async () => {
    expect(oaHostPolicy("https://www.mdpi.com/2072-4292/17/13/2152/pdf")).toBe("http");
    expect(oaHostPolicy("https://link.springer.com/content/pdf/10.1007/s1.pdf")).toBe("http");
    expect(oaHostPolicy("https://bmcbioinformatics.biomedcentral.com/counter/pdf/10.1186/x")).toBe("browser");
    expect(browserFallsBack("https://www.mdpi.com/x/pdf")).toBe(true);
    expect(browserFallsBack("https://journal.example.org/x.pdf")).toBe(false);
    serve({ "https://www.mdpi.com/2072-4292/17/13/2152/pdf": challenge });
    const result = await createUnpaywallTier().run(context("10.3390/rs17132152", {
      searchers: { unpaywall: located("https://www.mdpi.com/2072-4292/17/13/2152/pdf") },
    }) as never);
    expect(result).toMatchObject({ status: "skipped", code: "browser_only" });
  });

  it("downloads the PDF when the plain request gets it", async () => {
    serve({ "https://www.mdpi.com/2072-4292/17/13/2152/pdf": pdfResponse });
    const result = await createUnpaywallTier().run(context("10.3390/rs17132152", {
      searchers: { unpaywall: located("https://www.mdpi.com/2072-4292/17/13/2152/pdf") },
    }) as never);
    expect(result.status).toBe("ok");
  });

  it("reports another site's verification page as such", async () => {
    serve({ "https://journal.example.org/9.pdf": challenge });
    const result = await createUnpaywallTier().run(context("10.1000/nine", {
      searchers: { unpaywall: located("https://journal.example.org/9.pdf") },
    }) as never);
    expect(result).toMatchObject({ status: "error", code: "verification_page" });
  });
});
