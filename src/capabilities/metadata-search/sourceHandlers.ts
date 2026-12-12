/** What each search source's own tool does (search_arxiv …): its search, and the answer the tool gives. */
import { runDownloadFolder } from "../../config/ConfigService.js";
import { PaperFactory, type Paper } from "../../models/Paper.js";
import { PaperSource, type SearchOptions } from "../../platforms/PaperSource.js";
import { dateWindowOf, searchInWindow } from "./handler.js";
import { isPlatformAlias } from "../../registry/platformMetadata.js";
import { jsonTextResponse, type ToolHandler } from "../../registry/tools.js";

export const SOURCE_HANDLERS = {
  search_arxiv: async (args, searchers) => {
    const { query, maxResults, category, author, year, sortBy, sortOrder } =
      args;
    const { papers: results, note } = await searchInWindow("arxiv", searchers.arxiv, query, {
      maxResults,
      category,
      author,
      year,
      sortBy,
      sortOrder,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} arXiv papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_webofscience: async (args, searchers) => {
    const { query, maxResults, year, author, journal, sortBy, sortOrder } =
      args;
    if (!process.env.WOS_API_KEY) {
      throw new Error(
        "Web of Science API key not configured. Please set WOS_API_KEY environment variable.",
      );
    }

    const { papers: results, note } = await searchInWindow("webofscience", searchers.webofscience, query, {
      maxResults,
      year,
      author,
      journal,
      sortBy,
      sortOrder,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} Web of Science papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_pubmed: async (args, searchers) => {
    const {
      query,
      maxResults,
      year,
      author,
      journal,
      publicationType,
      sortBy,
    } = args;

    const { papers: results, note } = await searchInWindow("pubmed", searchers.pubmed, query, {
      maxResults,
      year,
      author,
      journal,
      publicationType,
      sortBy,
      ...dateWindowOf(args),
    } as SearchOptions);

    const rateStatus = searchers.pubmed.getRateLimiterStatus();
    const apiKeyStatus = searchers.pubmed.hasApiKey()
      ? "configured"
      : "not configured";
    const rateLimit = searchers.pubmed.hasApiKey()
      ? "10 requests/second"
      : "3 requests/second";

    return jsonTextResponse(
      `Found ${results.length} PubMed papers.${note}\n\nAPI Status: ${apiKeyStatus} (${rateLimit})\nRate Limiter: ${rateStatus.availableTokens}/${rateStatus.maxTokens} tokens available\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_biorxiv: async (args, searchers) => {
    const { query, maxResults, days, category } = args;
    const { papers: results, note } = await searchInWindow("biorxiv", searchers.biorxiv, query, {
      maxResults,
      days,
      category,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} bioRxiv papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_medrxiv: async (args, searchers) => {
    const { query, maxResults, days, category } = args;
    const { papers: results, note } = await searchInWindow("medrxiv", searchers.medrxiv, query, {
      maxResults,
      days,
      category,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} medRxiv papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_semantic_scholar: async (args, searchers) => {
    const { query, maxResults, year, fieldsOfStudy } = args;
    const { papers: results, note } = await searchInWindow("semantic", searchers.semantic, query, {
      maxResults,
      year,
      fieldsOfStudy,
      ...dateWindowOf(args),
    } as SearchOptions);

    const rateStatus = searchers.semantic.getRateLimiterStatus();
    const apiKeyStatus = searchers.semantic.hasApiKey()
      ? "configured"
      : "not configured (using free tier)";
    const rateLimit = searchers.semantic.hasApiKey()
      ? "200 requests/minute"
      : "20 requests/minute";

    return jsonTextResponse(
      `Found ${results.length} Semantic Scholar papers.${note}\n\nAPI Status: ${apiKeyStatus} (${rateLimit})\nRate Limiter: ${rateStatus.availableTokens}/${rateStatus.maxTokens} tokens available\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_iacr: async (args, searchers) => {
    const { query, maxResults, fetchDetails } = args;
    const { papers: results, note } = await searchInWindow("iacr", searchers.iacr, query, {
      maxResults,
      fetchDetails,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} IACR ePrint papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_google_scholar: async (args, searchers) => {
    const { query, maxResults, yearLow, yearHigh, author } = args;
    const { papers: results, note } = await searchInWindow("googlescholar", searchers.googlescholar, query, {
      maxResults,
      yearLow,
      yearHigh,
      author,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} Google Scholar papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_scihub: async (args, searchers) => {
    const { doiOrUrl, downloadPdf, savePath } = args;
    const resolvedSavePath = runDownloadFolder(savePath);

    const results = await searchers.scihub.search(doiOrUrl);
    if (results.length === 0) {
      return jsonTextResponse(`No paper found on Sci-Hub for: ${doiOrUrl}`);
    }

    const paper = results[0];
    let responseText = `Found paper on Sci-Hub:\n\n${JSON.stringify(PaperFactory.toDict(paper), null, 2)}`;

    if (downloadPdf && paper.pdfUrl) {
      try {
        const filePath = await searchers.scihub.downloadPdf(doiOrUrl, {
          savePath: resolvedSavePath,
        });
        responseText += `\n\nPDF downloaded successfully to: ${filePath}`;
      } catch (downloadError: any) {
        responseText += `\n\nFailed to download PDF: ${downloadError.message}`;
      }
    }

    return jsonTextResponse(responseText);
  },

  check_scihub_mirrors: async (args, searchers) => {
    const { forceCheck } = args;

    if (forceCheck) {
      await searchers.scihub.forceHealthCheck();
    }
    const mirrorStatus = searchers.scihub.getMirrorStatus();
    return jsonTextResponse(
      `Sci-Hub Mirror Status:\n\n${JSON.stringify(mirrorStatus, null, 2)}`,
    );
  },

  get_platform_status: async (args, searchers) => {
    const { validate } = args;
    const statusInfo: any[] = [];

    for (const [platformName, searcher] of Object.entries(searchers)) {
      if (isPlatformAlias(platformName)) continue;

      const capabilities = (searcher as PaperSource).getCapabilities();
      const hasApiKey = (searcher as PaperSource).hasApiKey();

      let apiKeyStatus = "not_required";
      if (capabilities.requiresApiKey) {
        if (hasApiKey) {
          if (validate) {
            try {
              const isValid = await (searcher as PaperSource).validateApiKey();
              apiKeyStatus = isValid ? "valid" : "invalid";
            } catch {
              apiKeyStatus = "unknown";
            }
          } else {
            apiKeyStatus = "configured";
          }
        } else {
          apiKeyStatus = "missing";
        }
      }

      let additionalInfo: any = {};
      if (platformName === "scihub") {
        const mirrorStatus = searchers.scihub.getMirrorStatus();
        additionalInfo = {
          mirrorCount: mirrorStatus.length,
          workingMirrors: mirrorStatus.filter((m) => m.status === "Working")
            .length,
        };
      }

      statusInfo.push({
        platform: platformName,
        baseUrl: (searcher as PaperSource).getBaseUrl(),
        capabilities,
        apiKeyStatus,
        ...additionalInfo,
      });
    }

    return jsonTextResponse(
      `Platform Status:\n\n${JSON.stringify(statusInfo, null, 2)}`,
    );
  },

  search_sciencedirect: async (args, searchers) => {
    const { query, maxResults, year, author, journal, openAccess } = args;
    if (!process.env.ELSEVIER_API_KEY) {
      throw new Error(
        "Elsevier API key not configured. Please set ELSEVIER_API_KEY environment variable.",
      );
    }
    const { papers: results, note } = await searchInWindow("sciencedirect", searchers.sciencedirect, query, {
      maxResults,
      year,
      author,
      journal,
      openAccess,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} ScienceDirect papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_springer: async (args, searchers) => {
    const {
      query,
      maxResults,
      year,
      author,
      journal,
      subject,
      openAccess,
      type,
    } = args;
    if (!process.env.SPRINGER_API_KEY) {
      throw new Error(
        "Springer API key not configured. Please set SPRINGER_API_KEY environment variable.",
      );
    }

    const { papers: results, note } = await searchInWindow("springer", searchers.springer, query, {
      maxResults,
      year,
      author,
      journal,
      subject,
      openAccess,
      type,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} Springer papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_scopus: async (args, searchers) => {
    const {
      query,
      maxResults,
      year,
      author,
      journal,
      affiliation,
      subject,
      openAccess,
      documentType,
    } = args;
    if (!process.env.ELSEVIER_API_KEY) {
      throw new Error(
        "Elsevier API key not configured. Please set ELSEVIER_API_KEY environment variable.",
      );
    }

    const { papers: results, note } = await searchInWindow("scopus", searchers.scopus, query, {
      maxResults,
      year,
      author,
      journal,
      affiliation,
      subject,
      openAccess,
      documentType,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} Scopus papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_crossref: async (args, searchers) => {
    const { query, maxResults, year, author, journal, sortBy, sortOrder } = args;
    const { papers: results, note } = await searchInWindow("crossref", searchers.crossref, query, {
      maxResults,
      year,
      author,
      journal,
      sortBy,
      sortOrder,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} Crossref papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_openalex: async (args, searchers) => {
    const { query, maxResults, year, author, journal } = args;
    const { papers: results, note } = await searchInWindow("openalex", searchers.openalex, query, {
      maxResults,
      year,
      author,
      journal,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} OpenAlex papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_unpaywall: async (args, searchers) => {
    const { query, maxResults } = args;
    const { papers: results, note } = await searchInWindow("unpaywall", searchers.unpaywall, query, {
      maxResults,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} Unpaywall record(s).${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_pmc: async (args, searchers) => {
    const { query, maxResults, year, author, journal } = args;
    const { papers: results, note } = await searchInWindow("pmc", searchers.pmc, query, {
      maxResults,
      year,
      author,
      journal,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} PMC papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_europepmc: async (args, searchers) => {
    const { query, maxResults, year, author, journal } = args;
    const { papers: results, note } = await searchInWindow("europepmc", searchers.europepmc, query, {
      maxResults,
      year,
      author,
      journal,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} Europe PMC papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_core: async (args, searchers) => {
    const { query, maxResults, year } = args;
    const { papers: results, note } = await searchInWindow("core", searchers.core, query, {
      maxResults,
      year,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} CORE papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },

  search_openaire: async (args, searchers) => {
    const { query, maxResults, year } = args;
    const { papers: results, note } = await searchInWindow("openaire", searchers.openaire, query, {
      maxResults,
      year,
      ...dateWindowOf(args),
    } as SearchOptions);

    return jsonTextResponse(
      `Found ${results.length} OpenAIRE papers.${note}\n\n${JSON.stringify(
        results.map((paper: Paper) => PaperFactory.toDict(paper)),
        null,
        2,
      )}`,
    );
  },
} satisfies Record<string, ToolHandler>;
