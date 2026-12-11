import { CONFIG_KEYS, listConfigEntries } from "../config/index.js";
import { getCapabilityProfileConfigKeysBySource, getCapabilityProfileSources, } from "../../registry/platformMetadata.js";
import { apiKeySetupCommand, apiKeySignupUrl } from "../../config/apiKeySignup.js";
const METADATA_FREE_SOURCES = getCapabilityProfileSources("metadata_free");
const METADATA_ENTITLED_SOURCES = getCapabilityProfileSources("metadata_entitled");
const OPEN_ACCESS_SOURCES = getCapabilityProfileSources("pdf_open_access");
const SCIHUB_SOURCES = getCapabilityProfileSources("pdf_scihub");
const SCHOOL_BACKEND_SOURCE = "school";
const METADATA_KEY_BY_SOURCE = getCapabilityProfileConfigKeysBySource([
    "metadata_entitled",
]);
export function buildCapabilityProfile(options = {}) {
    const configuredKeys = configuredConfigKeys();
    const school = schoolCapabilitySnapshot(options.schoolReadiness);
    const entries = [
        metadataSearchEntry(configuredKeys),
        citationExpansionEntry(),
        bodySnippetSearchEntry(configuredKeys),
        journalMetricsEntry(configuredKeys),
        pdfDiscoveryEntry(school),
        entitledAccessEntry(school),
    ];
    return {
        ok: entries.some((entry) => entry.status === "available" || entry.status === "degraded"),
        entries,
        summary: Object.fromEntries(entries.map((entry) => [entry.id, entry.status])),
    };
}
function metadataSearchEntry(configuredKeys) {
    const configuredEntitled = METADATA_ENTITLED_SOURCES.filter((source) => keysConfigured(configuredKeys, METADATA_KEY_BY_SOURCE[source] || []));
    const missingEntitled = METADATA_ENTITLED_SOURCES.filter((source) => !configuredEntitled.includes(source));
    return {
        id: "metadata_search",
        status: "available",
        reason: `Free metadata sources are available (${METADATA_FREE_SOURCES.join(", ")}). Sci-Hub is excluded from metadata_search; entitled metadata sources are ${configuredEntitled.length ? `configured for ${configuredEntitled.join(", ")}` : "not configured"}.`,
        configured: [...METADATA_FREE_SOURCES, ...configuredEntitled],
        missing: missingEntitled,
        sourceGroups: {
            free_sources: METADATA_FREE_SOURCES,
            entitled_sources: configuredEntitled,
            missing_entitled_sources: missingEntitled,
        },
        optionalKeys: unique(Object.values(METADATA_KEY_BY_SOURCE).flat()),
    };
}
function citationExpansionEntry() {
    return {
        id: "citation_expansion",
        status: "available",
        reason: "Citing papers come from OpenAlex, reference lists from the publisher's Crossref deposit or OpenAlex, without keys; OPENALEX_API_KEY lists citing papers beyond the newest 10,000.",
        configured: ["openalex", "crossref"],
        missing: [],
        sourceGroups: {
            citation_sources: ["openalex", "crossref", "semantic_scholar_graph"],
        },
        optionalKeys: ["OPENALEX_API_KEY"],
    };
}
/** Body snippets from Sciverse or Semantic Scholar, both every field: either key is enough, Sciverse's recommended. */
function bodySnippetSearchEntry(configuredKeys) {
    const sources = [
        { id: "sciverse", name: "Sciverse", key: "SCIVERSE_API_TOKEN" },
        { id: "semantic_snippet_index", name: "Semantic Scholar", key: "SEMANTIC_SCHOLAR_API_KEY" },
    ];
    const configured = sources.filter((source) => configuredKeys.has(source.key));
    const other = sources.find((source) => !configuredKeys.has(source.key));
    const keys = sources.map((source) => source.key);
    return {
        id: "body_snippet_search",
        status: configured.length ? "available" : "unavailable",
        reason: configured.length
            ? `Body snippets in every field from ${configured.map((source) => source.name).join(" and ")}`
                + (other ? `; ${other.key} adds ${other.name}.` : ".")
            : "Body snippets need SCIVERSE_API_TOKEN (recommended: every field, a token is easy to get) or SEMANTIC_SCHOLAR_API_KEY.",
        configured: configured.map((source) => source.id),
        missing: configured.length ? [] : keys,
        optionalKeys: keys,
        ...(configured.length ? {} : { keySetup: keys.map(keySetup) }),
    };
}
function journalMetricsEntry(configuredKeys) {
    const hasKey = configuredKeys.has("EASYSCHOLAR_KEY");
    return {
        id: "journal_metrics",
        status: hasKey ? "available" : "unavailable",
        reason: hasKey
            ? "EASYSCHOLAR_KEY is configured, so EasyScholar journal metrics can run."
            : "EASYSCHOLAR_KEY is missing; journal metrics are unavailable until the EasyScholar SecretKey is configured.",
        configured: hasKey ? ["easyscholar"] : [],
        missing: hasKey ? [] : ["EASYSCHOLAR_KEY"],
        requiredKeys: ["EASYSCHOLAR_KEY"],
        ...(hasKey ? {} : { keySetup: [keySetup("EASYSCHOLAR_KEY")] }),
    };
}
function keySetup(key) {
    const signupUrl = apiKeySignupUrl(key);
    return { key, ...(signupUrl ? { signupUrl } : {}), command: apiKeySetupCommand(key) };
}
function pdfDiscoveryEntry(school) {
    return {
        id: "pdf_discovery",
        status: "available",
        reason: `Open-access PDF discovery and the Sci-Hub fallback stage are available; ${school.reason}`,
        configured: [
            ...OPEN_ACCESS_SOURCES,
            ...school.configured,
            ...SCIHUB_SOURCES,
        ],
        missing: school.missing,
        sourceGroups: {
            open_access_sources: OPEN_ACCESS_SOURCES,
            entitled_access_sources: school.configured,
            missing_entitled_access_sources: school.missing,
            scihub_sources: SCIHUB_SOURCES,
        },
    };
}
function entitledAccessEntry(school) {
    return {
        id: "entitled_access",
        status: school.status,
        reason: `${school.reason} Publisher metadata keys do not enable entitled PDF retrieval.`,
        configured: school.configured,
        missing: school.missing,
        sourceGroups: {
            configured_sources: school.configured,
            missing_sources: school.missing,
        },
        readiness: {
            state: school.state,
            code: school.code,
        },
    };
}
function schoolCapabilitySnapshot(readiness) {
    if (!readiness) {
        return {
            state: "not_evaluated",
            code: "not_evaluated",
            status: "unavailable",
            reason: "School backend readiness was not evaluated in this capability snapshot.",
            configured: [],
            missing: [],
        };
    }
    switch (readiness.state) {
        case "available":
            return {
                state: readiness.state,
                code: readiness.code,
                status: "available",
                reason: "The optional school backend is enabled and contract-compatible.",
                configured: [SCHOOL_BACKEND_SOURCE],
                missing: [],
            };
        case "absent":
            return {
                state: readiness.state,
                code: readiness.code,
                status: "unavailable",
                reason: "The optional school backend executable is not available.",
                configured: [],
                missing: [SCHOOL_BACKEND_SOURCE],
            };
        case "incompatible":
            return {
                state: readiness.state,
                code: readiness.code,
                status: "unavailable",
                reason: "The optional school backend is not contract-compatible.",
                configured: [],
                missing: [],
            };
        case "disabled":
            return {
                state: readiness.state,
                code: readiness.code,
                status: "unavailable",
                reason: "The optional school backend integration is disabled.",
                configured: [],
                missing: [],
            };
    }
}
function configuredConfigKeys() {
    return new Set(listConfigEntries(false)
        .filter((entry) => entry.configured)
        .map((entry) => entry.key));
}
function keysConfigured(configuredKeys, keys) {
    return keys.length > 0 && keys.some((key) => configuredKeys.has(key));
}
function unique(values) {
    return [
        ...new Set(values.filter((key) => CONFIG_KEYS.includes(key))),
    ];
}
//# sourceMappingURL=index.js.map