/**
 * A journal's impact factor and zone, and the paper's citations, written into the paper's Zotero item (user,
 * 2026-12-01). Off unless the user turns it on (the settings window's Zotero page). Each goes into the field the user
 * picks, Zotero One's places by default (文库编目, 索书号, 档案编号) and in its words: "9.2 (Q1)", "1" or "2 (CCF B)",
 * "95616 citation(s)"; "0" when EasyScholar does not know the journal. Saving fills empty fields only; the metrics
 * action of zotero_edit writes them anew. The impact factor and zone come from EasyScholar (its key needed: without
 * it they are not written at all), the citations from Crossref, as Zotero One's do (the same numbers, 2026-12-01).
 *
 * A journal named in Chinese (CNKI's) has no SCI impact factor and no JCR or 中科院 zone: neither is written, not even
 * "0", and the zone's field takes the Chinese core lists it is in instead ("北大核心；CSCD；科技核心", in the same place
 * as a journal's zone: no setting of its own); a CNKI article's citations are CNKI's count (user, 2026-12-06).
 * Journals named in other scripts are written as before.
 */
import axios from "axios";
import { API_ENDPOINTS, DEFAULT_MAILTO, USER_AGENT } from "../../config/constants.js";
import { getConfigValue } from "../../config/ConfigService.js";
import { extractZone, queryJournalMetrics } from "../journal-metrics/JournalMetricsService.js";
import { ZoteroError } from "./ZoteroClient.js";
import { doiOf } from "./library.js";
export const METRICS = ["impact", "zone", "citations"];
/** The zone of which table: JCR's quartiles first (what users abroad know), then 中科院's two and 新锐分区 (Zotero One's). */
export const ZONE_TABLES = ["jcr", "cas_upgraded", "cas_base", "xr"];
/** The fields a journal article has and seldom uses: where the user may put them. */
export const METRIC_FIELDS = ["libraryCatalog", "callNumber", "archive", "archiveLocation", "rights", "extra"];
/** Zotero's own names of the fields (its Chinese interface), and of the tables, for what the user is told. */
export const FIELD_NAMES = {
    libraryCatalog: "文库编目", callNumber: "索书号", archive: "档案", archiveLocation: "档案编号", rights: "版权", extra: "其他",
};
export const ZONE_NAMES = { jcr: "JCR 分区", cas_upgraded: "中科院升级版", cas_base: "中科院基础版", xr: "新锐分区" };
const FIELD_KEYS = {
    impact: "PAPER_SEARCH_ZOTERO_IMPACT_FIELD", zone: "PAPER_SEARCH_ZOTERO_ZONE_FIELD", citations: "PAPER_SEARCH_ZOTERO_CITATIONS_FIELD",
};
export const DEFAULT_METRIC_FIELDS = { impact: "libraryCatalog", zone: "callNumber", citations: "archiveLocation" };
const isField = (value) => METRIC_FIELDS.includes(value);
const isZone = (value) => ZONE_TABLES.includes(value);
/**
 * The user's choice. The zone not set: JCR's quartiles (the settings window saves a zone of its own as the switch is
 * turned on). Two of them in one field other than Extra (a config edited by hand): the usual fields for all three.
 */
export function metricSettings() {
    const zone = getConfigValue("PAPER_SEARCH_ZOTERO_ZONE");
    let fields = Object.fromEntries(METRICS.map((name) => {
        const value = getConfigValue(FIELD_KEYS[name]);
        return [name, isField(value) ? value : DEFAULT_METRIC_FIELDS[name]];
    }));
    const shared = Object.values(fields).filter((field) => field !== "extra");
    if (new Set(shared).size !== shared.length)
        fields = { ...DEFAULT_METRIC_FIELDS };
    return { on: getConfigValue("PAPER_SEARCH_ZOTERO_METRICS") === "true", zone: isZone(zone) ? zone : "jcr", zoneSet: isZone(zone), fields };
}
/** What each is called on its line of Extra (the field of other things, a line each). */
const ZONE_LABELS = { jcr: "JCR quartile", cas_upgraded: "CAS zone", cas_base: "CAS zone (basic)", xr: "XR zone" };
/** The line of Extra a Chinese journal's core lists take in the zone's place. */
const CHINESE_CORE_LABEL = "Chinese core";
const extraLabel = (name, zone, chineseCore = false) => (name === "impact" ? "Impact factor"
    : name === "citations" ? "Citations" : chineseCore ? CHINESE_CORE_LABEL : ZONE_LABELS[zone]);
const METRIC_LINE = new RegExp(`^(Impact factor|Citations|${CHINESE_CORE_LABEL}|${Object.values(ZONE_LABELS).map((label) => label.replace(/[()]/g, "\\$&")).join("|")}):`, "i");
/** A journal named in Chinese: CNKI's, judged by its name's Han characters. */
const CHINESE_NAME = /\p{Script=Han}/u;
const listed = (value) => { const text = String(value ?? "").trim(); return text === "0" ? "" : text; };
/** The Chinese core lists EasyScholar names a journal in, in their usual order: "北大核心；CSSCI；CSCD；科技核心"; "" for none. */
export function chineseCoreText(core) {
    const cssci = listed(core.cssci), cscd = listed(core.cscd);
    return [
        listed(core.pku) ? "北大核心" : "",
        cssci ? (/扩展/.test(cssci) ? "CSSCI（扩展版）" : "CSSCI") : "",
        cscd ? (/扩展/.test(cscd) ? "CSCD（扩展库）" : "CSCD") : "",
        listed(core.china_st_core) ? "科技核心" : "",
    ].filter(Boolean).join("；");
}
const easyScholar = async (names) => (getConfigValue("EASYSCHOLAR_KEY").trim() ? queryJournalMetrics({ journals: names }) : undefined);
const crossrefCitations = async (doi) => {
    const answer = await axios.get(`${API_ENDPOINTS.CROSSREF}/${encodeURIComponent(doi)}`, {
        params: { mailto: DEFAULT_MAILTO }, timeout: 20_000, validateStatus: () => true,
        headers: { "User-Agent": `${USER_AGENT} (mailto:${DEFAULT_MAILTO})`, Accept: "application/json" },
    });
    const count = answer.status === 200 ? answer.data?.message?.["is-referenced-by-count"] : undefined;
    return typeof count === "number" ? count : undefined;
};
const quartileOf = (core) => [core.jcr_quartile, core.ssci_quartile].map((value) => String(value ?? "").trim().toUpperCase()).find((value) => /^Q[1-4]$/.test(value)) ?? "";
/** "9.2 (Q1)"; "9.2" with no quartile; "0" with no impact factor. */
export function impactText(core) {
    const factor = String(core.impact_factor ?? "").trim(), quartile = quartileOf(core);
    return factor ? (quartile ? `${factor} (${quartile})` : factor) : "0";
}
/** "Q1" of JCR; "1" of a Chinese table, "2 (CCF B)" for a journal CCF ranks too; "0" when the table has no zone for it. */
export function zoneText(core, table) {
    if (table === "jcr")
        return quartileOf(core) || "0";
    const zone = extractZone(table === "cas_upgraded" ? core.cas_upgraded : table === "cas_base" ? core.cas_base : core.xr) ?? "0";
    return core.ccf ? `${zone} (CCF ${String(core.ccf).trim()})` : zone;
}
const journalOf = (item) => String(item.data.publicationTitle || item.data.journalAbbreviation || "").trim();
/** An item whose link is CNKI's (zotero_save gives a CNKI article its link.cnki.net/doi address). */
function fromCnki(data) {
    try {
        const host = new URL(String(data.url ?? "")).hostname.toLowerCase();
        return host === "cnki.net" || host.endsWith(".cnki.net");
    }
    catch {
        return false;
    }
}
/**
 * What each journal article would get: the values that could be found (a lookup that failed gives nothing, not "0").
 * ``citedBy``: citations known already, by item key (a CNKI article's, from its search record): no Crossref for those.
 */
export async function lookMetrics(items, settings, sources = {}, citedBy = new Map()) {
    const articles = items.filter((item) => item.data.itemType === "journalArticle");
    const names = [...new Set(articles.map(journalOf).filter(Boolean))];
    const rows = names.length ? await (sources.journals ?? easyScholar)(names) : [];
    const byName = new Map((rows ?? []).map((row) => [row.journal.trim().toLowerCase(), row]));
    const cited = sources.citations ?? crossrefCitations;
    const values = new Map();
    // A few DOIs at once: Crossref answers each in about half a second.
    let next = 0;
    const worker = async () => {
        while (next < articles.length) {
            const item = articles[next++];
            const value = {};
            const row = rows ? byName.get(journalOf(item).toLowerCase()) : undefined;
            if (row && row.status !== "error" && CHINESE_NAME.test(journalOf(item))) {
                // A Chinese journal: its impact factor and zone only when it has them, else nothing; its core lists in the zone's place.
                const found = row.status === "found" ? row.core : {};
                if (listed(found.impact_factor))
                    value.impact = impactText(found);
                const core = chineseCoreText(found);
                const zone = row.status === "found" ? zoneText(found, settings.zone) : "0";
                if (core)
                    Object.assign(value, { zone: core, chineseCore: true });
                else if (zone !== "0")
                    value.zone = zone;
            }
            else if (row && row.status !== "error") {
                value.impact = row.status === "found" ? impactText(row.core) : "0";
                value.zone = row.status === "found" ? zoneText(row.core, settings.zone) : "0";
            }
            const doi = doiOf(item.data);
            const known = citedBy.get(item.key);
            if (known !== undefined)
                value.citations = `${known} citation(s)`;
            // An article from CNKI (its link on cnki.net) keeps CNKI's count: Crossref's is another source's, and "更新指标"
            // has no CNKI count to give (2026-12-06).
            else if (doi && !fromCnki(item.data)) {
                try {
                    const count = await cited(doi);
                    if (count !== undefined)
                        value.citations = `${count} citation(s)`;
                }
                catch {
                    // Not told this time: the field stays as it is.
                }
            }
            values.set(item.key, value);
        }
    };
    await Promise.all(Array.from({ length: Math.min(4, articles.length) }, worker));
    return values;
}
/** The fields to write: into empty ones only, or over what is there (overwrite); a line of Extra by its label. */
export function metricPatch(data, values, settings, overwrite) {
    const patch = {};
    const before = String(data.extra ?? "");
    const lines = before ? before.split("\n") : [];
    for (const name of METRICS) {
        const value = values[name];
        if (value === undefined)
            continue;
        const field = settings.fields[name];
        if (field === "extra") {
            const label = extraLabel(name, settings.zone, values.chineseCore), line = `${label}: ${value}`;
            const at = lines.findIndex((each) => each.toLowerCase().startsWith(`${label.toLowerCase()}:`));
            if (at < 0)
                lines.push(line);
            else if (overwrite)
                lines[at] = line;
            continue;
        }
        const now = String(data[field] ?? "").trim();
        if (now === value || (now && !overwrite))
            continue;
        patch[field] = value;
    }
    if (lines.join("\n") !== before)
        patch.extra = lines.join("\n");
    return patch;
}
/**
 * Writes them into one item as it is now (read again: a plugin such as Zotero One may have filled the fields a moment
 * ago), and once more if Zotero says the item changed meanwhile. Gives the fields written; none when nothing was to.
 */
export async function applyMetrics(client, key, values, settings, overwrite) {
    for (let attempt = 0;; attempt += 1) {
        const now = await client.readJson(`/items/${key}`);
        const fields = metricPatch(now.data, values, settings, overwrite);
        if (!Object.keys(fields).length)
            return {};
        try {
            await client.writeJson("PATCH", `/items/${key}`, fields, { headers: { "If-Unmodified-Since-Version": String(now.version) } });
            return fields;
        }
        catch (error) {
            if (attempt > 0 || !(error instanceof ZoteroError) || error.status !== 412)
                throw error;
        }
    }
}
/** "文库编目: 9.2 (Q1)；索书号: 1" for what the user is told; of Extra, its lines of these. */
export const metricWords = (fields) => Object.entries(fields).map(([field, value]) => `${FIELD_NAMES[field] ?? field}: ${field === "extra"
    ? value.split("\n").filter((line) => METRIC_LINE.test(line)).join(" / ") : value}`).join("；");
//# sourceMappingURL=metrics.js.map