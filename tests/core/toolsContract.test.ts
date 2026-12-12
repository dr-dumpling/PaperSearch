import { describe, expect, it } from "@jest/globals";
import { toolList } from "../../src/core/tools.js";

// The contract of the edition with PaperSearch Pro's features; the one without them at the end.
const TOOLS = toolList(true);

const EXPECTED_TOOL_NAMES = [
  "search_papers",
  "search_arxiv",
  "search_webofscience",
  "search_pubmed",
  "search_biorxiv",
  "search_medrxiv",
  "search_semantic_scholar",
  "search_semantic_snippets",
  "search_snippets",
  "get_paper_citations",
  "get_paper_references",
  "search_iacr",
  "download_paper",
  "search_google_scholar",
  "get_paper_by_doi",
  "search_scihub",
  "check_scihub_mirrors",
  "get_platform_status",
  "query_journal_metrics",
  "search_sciencedirect",
  "search_springer",
  "search_scopus",
  "search_crossref",
  "search_openalex",
  "search_unpaywall",
  "search_pmc",
  "search_europepmc",
  "search_core",
  "search_openaire",
  "download_with_fallback",
  "download_batch",
  "search_dblp",
  "search_ieee",
  "search_acm",
  "search_usenix",
  "search_openreview",
  "search_springerlink",
  "zotero_items",
  "zotero_item",
  "zotero_duplicates",
  "zotero_export",
  "zotero_save",
  "zotero_edit",
  "search_cnki",
  "download_cnki",
];

const EXPECTED_SCHEMA_SUMMARY: Record<
  string,
  { required: string[]; properties: string[] }
> = {
  search_arxiv: {
    required: ["query"],
    properties: ["query", "maxResults", "category", "author", "year", "sortBy", "sortOrder", "from", "to"],
  },
  search_papers: {
    required: ["query"],
    properties: [
      "query",
      "platform",
      "sources",
      "maxResults",
      "year",
      "from",
      "to",
      "author",
      "journal",
      "category",
      "days",
      "fetchDetails",
      "fieldsOfStudy",
      "sortBy",
      "sortOrder",
    ],
  },
  search_webofscience: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "sortBy",
      "sortOrder",
      "from",
      "to",
    ],
  },
  search_pubmed: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "publicationType",
      "sortBy",
      "from",
      "to",
    ],
  },
  search_biorxiv: {
    required: ["query"],
    properties: ["query", "maxResults", "days", "category", "from", "to"],
  },
  search_medrxiv: {
    required: ["query"],
    properties: ["query", "maxResults", "days", "category", "from", "to"],
  },
  search_semantic_scholar: {
    required: ["query"],
    properties: ["query", "maxResults", "year", "fieldsOfStudy", "from", "to"],
  },
  search_semantic_snippets: {
    required: ["query"],
    properties: [
      "query",
      "limit",
      "year",
      "fieldsOfStudy",
      "paperIds",
      "authors",
      "venue",
      "minCitationCount",
      "publicationDateOrYear",
      "fields",
    ],
  },
  search_snippets: {
    required: ["query"],
    properties: ["query", "sources", "limit", "year"],
  },
  get_paper_citations: {
    required: [],
    properties: ["paperId", "doi", "arxivId"],
  },
  get_paper_references: {
    required: [],
    properties: ["paperId", "doi", "arxivId"],
  },
  search_iacr: {
    required: ["query"],
    properties: ["query", "maxResults", "fetchDetails", "from", "to"],
  },
  download_paper: {
    required: ["paperId", "platform"],
    properties: ["paperId", "platform", "savePath", "useEntitledAccess", "content", "markdown"],
  },
  search_google_scholar: {
    required: ["query"],
    properties: ["query", "maxResults", "yearLow", "yearHigh", "author", "from", "to"],
  },
  get_paper_by_doi: {
    required: [],
    properties: ["doi", "dois", "platform"],
  },
  search_scihub: {
    required: ["doiOrUrl"],
    properties: ["doiOrUrl", "downloadPdf", "savePath"],
  },
  check_scihub_mirrors: {
    required: [],
    properties: ["forceCheck"],
  },
  get_platform_status: {
    required: [],
    properties: ["validate"],
  },
  query_journal_metrics: {
    required: [],
    properties: ["journal", "journals", "file", "includeRaw"],
  },
  search_sciencedirect: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "openAccess",
      "from",
      "to",
    ],
  },
  search_springer: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "subject",
      "openAccess",
      "type",
      "from",
      "to",
    ],
  },
  search_scopus: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "affiliation",
      "subject",
      "openAccess",
      "documentType",
      "from",
      "to",
    ],
  },
  search_crossref: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "sortBy",
      "sortOrder",
      "journal",
      "from",
      "to",
    ],
  },
  search_openalex: {
    required: ["query"],
    properties: ["query", "maxResults", "year", "author", "journal", "from", "to"],
  },
  search_unpaywall: {
    required: ["query"],
    properties: ["query", "maxResults", "from", "to"],
  },
  search_pmc: {
    required: ["query"],
    properties: ["query", "maxResults", "year", "author", "journal", "from", "to"],
  },
  search_europepmc: {
    required: ["query"],
    properties: ["query", "maxResults", "year", "author", "journal", "from", "to"],
  },
  search_core: {
    required: ["query"],
    properties: ["query", "maxResults", "year", "from", "to"],
  },
  search_openaire: {
    required: ["query"],
    properties: ["query", "maxResults", "year", "from", "to"],
  },
  download_with_fallback: {
    required: ["source", "paperId"],
    properties: [
      "source",
      "paperId",
      "doi",
      "title",
      "savePath",
      "useEntitledAccess",
      "useSciHub",
      "content",
      "markdown",
      "batch",
    ],
  },
  download_batch: {
    // items, or resume to go on with an earlier batch (接着下, 2026-11-15).
    required: [],
    properties: ["items", "savePath", "folderName", "school", "useEntitledAccess", "useSciHub", "content", "markdown", "mode", "resume"],
  },
  search_dblp: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "venue",
      "articleTitle",
      "startRecord",
      "sortBy",
      "sortOrder",
      "from",
      "to",
    ],
  },
  search_ieee: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "venue",
      "articleTitle",
      "startRecord",
      "sortBy",
      "sortOrder",
      "from",
      "to",
    ],
  },
  search_acm: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "venue",
      "articleTitle",
      "startRecord",
      "sortBy",
      "sortOrder",
      "from",
      "to",
    ],
  },
  search_usenix: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "venue",
      "articleTitle",
      "startRecord",
      "sortBy",
      "sortOrder",
      "from",
      "to",
    ],
  },
  search_openreview: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "venue",
      "articleTitle",
      "startRecord",
      "sortBy",
      "sortOrder",
      "from",
      "to",
    ],
  },
  search_springerlink: {
    required: ["query"],
    properties: [
      "query",
      "maxResults",
      "year",
      "author",
      "journal",
      "venue",
      "articleTitle",
      "startRecord",
      "sortBy",
      "sortOrder",
      "from",
      "to",
    ],
  },
  zotero_items: {
    required: [],
    properties: ["collection", "subcollections", "query", "fulltext", "tag", "dois", "pmids", "missingPdf", "trash", "savedSearch", "collections", "limit"],
  },
  zotero_item: {
    required: ["item"],
    properties: ["item", "fulltext", "maxChars"],
  },
  zotero_duplicates: {
    required: [],
    properties: ["collection"],
  },
  zotero_export: {
    required: [],
    properties: ["items", "collection", "format", "style", "output"],
  },
  zotero_save: {
    required: [],
    properties: ["folder", "dois", "pmids", "papers", "collection", "tags", "supplements", "existingPdf", "metrics", "dryRun"],
  },
  zotero_edit: {
    required: ["action"],
    properties: ["action", "items", "item", "fields", "add", "remove", "text", "collection", "name", "parent", "dryRun"],
  },
  // CNKI (中国知网) through the desktop extension's download browser (2026-12-06).
  search_cnki: {
    required: [],
    properties: ["query", "field", "type", "pages", "conditions", "yearFrom", "yearTo", "degree"],
  },
  download_cnki: {
    required: ["items"],
    properties: ["items", "savePath", "folderName", "school"],
  },
};

function schemaFor(toolName: string): any {
  const tool = TOOLS.find((item) => item.name === toolName);
  if (!tool) throw new Error(`Tool not found: ${toolName}`);
  return tool.inputSchema;
}

function schemaSummary() {
  return Object.fromEntries(
    TOOLS.map((tool) => [
      tool.name,
      {
        required: tool.inputSchema.required || [],
        properties: Object.keys(tool.inputSchema.properties || {}),
      },
    ]),
  );
}

describe("tools contract", () => {
  it("keeps the public tool name set stable", () => {
    expect(TOOLS.map((tool) => tool.name)).toEqual(EXPECTED_TOOL_NAMES);
  });

  it("keeps each public tool schema field surface stable", () => {
    expect(schemaSummary()).toEqual(EXPECTED_SCHEMA_SUMMARY);
  });

  it("keeps citation expansion schemas explicit", () => {
    // both return everything they find: no limit
    for (const toolName of ["get_paper_citations", "get_paper_references"]) {
      expect(Object.keys(schemaFor(toolName).properties)).toEqual(["paperId", "doi", "arxivId"]);
    }
  });

  it("keeps the external authorized backend internal to download orchestration", () => {
    const schema = schemaFor("download_with_fallback");
    expect(schema.required).toEqual(["source", "paperId"]);
    expect(Object.keys(schema.properties)).toEqual([
      "source",
      "paperId",
      "doi",
      "title",
      "savePath",
      "useEntitledAccess",
      "useSciHub",
      "content",
      "markdown",
      "batch",
    ]);
    expect(schema.properties.useEntitledAccess).toEqual(
      expect.objectContaining({
        type: "boolean",
        default: true,
      }),
    );
    expect(schema.properties).not.toHaveProperty("institutional_access");
    expect(schema.properties).not.toHaveProperty("useInstitutionalAccess");
    expect(schema.properties).not.toHaveProperty("institutionalProvider");
    expect(schema.properties).not.toHaveProperty("authorizedBackend");
    expect(schema.properties).not.toHaveProperty("school");
  });

  it("exposes only a request-level entitled-access opt-out on download_paper", () => {
    const schema = schemaFor("download_paper");
    expect(schema.properties.useEntitledAccess).toEqual(
      expect.objectContaining({
        type: "boolean",
        default: true,
      }),
    );
    expect(schema.properties).not.toHaveProperty("authorizedBackend");
    expect(schema.properties).not.toHaveProperty("school");
  });

  it("without PaperSearch Pro's features: the same tools, with no Markdown kind, field or word (src/config/edition.ts)", () => {
    const open = toolList(false);
    expect(open.map((tool) => tool.name)).toEqual(EXPECTED_TOOL_NAMES);
    const summary = Object.fromEntries(open.map((tool) => [tool.name,
      { required: tool.inputSchema.required || [], properties: Object.keys(tool.inputSchema.properties || {}) }]));
    expect(summary).toEqual(Object.fromEntries(Object.entries(EXPECTED_SCHEMA_SUMMARY).map(([name, schema]) =>
      [name, { ...schema, properties: schema.properties.filter((property) => property !== "markdown") }])));
    expect(JSON.stringify(open)).not.toMatch(/markdown|article\.md|full-text package/i);
    const paper = open.find((tool) => tool.name === "download_paper")!.inputSchema as any;
    expect(paper.properties.content.enum).toEqual(["pdf"]);
  });

  it("does not expose the removed Wiley TDM search shim", () => {
    expect(TOOLS.map((tool) => tool.name)).not.toContain("search_wiley");
    expect(() => schemaFor("search_wiley")).toThrow(
      "Tool not found: search_wiley",
    );
  });
});
