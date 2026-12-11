import { handleZoteroDuplicates, handleZoteroEdit, handleZoteroExport, handleZoteroItem, handleZoteroItems, handleZoteroSave } from "./handler.js";
import { ZoteroDuplicatesSchema, ZoteroEditSchema, ZoteroExportSchema, ZoteroItemSchema, ZoteroItemsSchema, ZoteroSaveSchema } from "./schemas.js";
const NEEDS = "Zotero must be installed on this computer (it is opened when it is not running) with its option "
    + "\"Allow other applications on this computer to communicate with Zotero\" ticked (Settings → Advanced); "
    + "run `paper-search zotero` to see what is missing.";
export const ZOTERO_ITEMS_TOOL = {
    name: "zotero_items",
    description: "List or search the items of the user's Zotero library on this computer: a collection's items, a search (title, creator, year; "
        + "with fulltext every field and the indexed full text), a tag, the trash, a saved search; only those without a PDF (missingPdf); "
        + "or whether given DOIs / PMIDs are already in the library. With no parameter, the collections and tags. Read-only. " + NEEDS,
    inputSchema: {
        type: "object",
        properties: {
            collection: { type: "string", description: "A collection: its name, its path (\"parent/child\") or its key" },
            subcollections: { type: "boolean", description: "Also the items of the collections inside it. Default: false." },
            query: { type: "string", description: "Words to search for (title, creator, year)" },
            fulltext: { type: "boolean", description: "Search every field and the indexed full text too" },
            tag: { type: "string", description: "Only the items with this tag" },
            dois: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "DOIs to look up: which are in the library, which are not" },
            pmids: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "PMIDs to look up" },
            missingPdf: { type: "boolean", description: "Only the items that have no PDF; the answer's dois are what to download" },
            trash: { type: "boolean", description: "List the trash instead of the library" },
            savedSearch: { type: "string", description: "The items of a saved search, by its name or key" },
            collections: { type: "boolean", description: "List the collections and tags instead of items" },
            limit: { type: "number", minimum: 1, maximum: 5000, description: "Most items to show. Default: 200 (the answer's count and dois cover all)." },
        },
    },
};
export const ZOTERO_ITEM_TOOL = {
    name: "zotero_item",
    description: "Read one item of the user's Zotero library: its fields, its attachments and where their files are on this computer, its notes, "
        + "the annotations of its PDF, and with fulltext the text Zotero indexed. Read-only. " + NEEDS,
    inputSchema: {
        type: "object",
        properties: {
            item: { type: "string", description: "The item's key (8 letters and digits), its DOI or PMID, or its exact title" },
            fulltext: { type: "boolean", description: "Also the text Zotero indexed for its PDF" },
            maxChars: { type: "number", description: "Most characters of that text. Default: 20000." },
        },
        required: ["item"],
    },
};
export const ZOTERO_DUPLICATES_TOOL = {
    name: "zotero_duplicates",
    description: "Find the items of the user's Zotero library that are the same paper more than once (the same DOI; or the same title and year). "
        + "It only lists them, with whether each has a PDF; merging is done in Zotero's own \"Duplicate Items\". Read-only. " + NEEDS,
    inputSchema: {
        type: "object",
        properties: {
            collection: { type: "string", description: "Only this collection (name, path or key); the whole library when not given" },
        },
    },
};
export const ZOTERO_EXPORT_TOOL = {
    name: "zotero_export",
    description: "Export items or a collection of the user's Zotero library with Zotero's own translators (bibtex, biblatex, ris, csljson, csv, mods, "
        + "refer, tei, rdf_zotero), or as a bibliography or in-text citations in a citation style. Read-only. " + NEEDS,
    inputSchema: {
        type: "object",
        properties: {
            items: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "The items: keys, DOIs, PMIDs or exact titles" },
            collection: { type: "string", description: "A collection (name, path or key), instead of items" },
            format: { type: "string", description: "bibtex (default), biblatex, ris, csljson, csv, mods, refer, tei, rdf_zotero, bibliography, citation" },
            style: { type: "string", description: "For bibliography and citation: a citation style such as apa, vancouver, nature" },
            output: { type: "string", description: "A file to write the result into, instead of returning it" },
        },
    },
};
export const ZOTERO_SAVE_TOOL = {
    name: "zotero_save",
    description: "Save papers into the user's Zotero library on this computer: the papers of a download_batch folder (its records give each paper's DOI, PDF "
        + "and supplementary files), or papers by DOI / PMID. Each paper is looked up in the library first (DOI, PMID, title), so none is saved twice: "
        + "one not there is made a new item (its record from Crossref or PubMed; a CNKI article's from its search_cnki record: a download_cnki folder keeps them, or give it as cnki) with its files; one there without a PDF gets the PDF; one that "
        + "already has a PDF is left as it is unless existingPdf is \"add\". When the user turned it on (the settings window's Zotero page), the journal's "
        + "impact factor and zone and the paper's citations go into the fields they chose, only where those are empty. "
        + "Only adds; never deletes or replaces. Call it with dryRun first, tell the "
        + "user what will be saved where, and write only once they agree. Writing needs Zotero 10 and the user's \"Always Allow\" in Zotero's own dialog. " + NEEDS,
    inputSchema: {
        type: "object",
        properties: {
            folder: { type: "string", description: "A download_batch folder (the one that holds _run/)" },
            dois: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "DOIs to save as items (no files)" },
            pmids: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "PMIDs to save as items (no files)" },
            papers: {
                type: "array",
                description: "Papers with their files, when there is no download_batch folder: each a doi or pmid (a CNKI article: its search_cnki result as cnki), with pdf and supplements (file paths)",
                items: { type: "object", properties: { doi: { type: "string" }, pmid: { type: "string" }, title: { type: "string" }, year: { type: "string" },
                        pdf: { type: "string" }, supplements: { type: "array", items: { type: "string" } },
                        cnki: { type: "object", description: "A CNKI article's search_cnki result (id, title, authors, journal…): its item is made from it" } } },
            },
            collection: { type: "string", description: "The collection to put them in: its name, path (\"parent/child\") or key; made when it is not there" },
            tags: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "Tags for the items made new" },
            supplements: { type: "boolean", description: "Save supplementary files too. Default: the user's switch (on)." },
            existingPdf: { type: "string", enum: ["skip", "add"], description: "An item that already has a PDF: skip (default) leaves it as it is; add gives it this PDF too" },
            metrics: { type: "boolean", description: "Write the journal's impact factor and zone and the citations into empty fields. Default: the user's switch (off)." },
            dryRun: { type: "boolean", description: "Only list what would be done; write nothing" },
        },
    },
};
export const ZOTERO_EDIT_TOOL = {
    name: "zotero_edit",
    description: "Change the user's Zotero library on this computer, one kind of change a call: update (set fields of items), tag (add / remove tags), note (add a "
        + "note to an item), collect / uncollect (put items into, or take them out of, a collection), trash / restore (items into Zotero's trash and back; "
        + "nothing is deleted for good), metrics (write the journal's impact factor and zone and the citations anew, over what is there, into the fields "
        + "the user chose; the items given, or a collection's), create_collection, rename_collection, move_collection. "
        + "Call it with dryRun first, tell the user what will change, "
        + "and write only once they agree. Writing needs Zotero 10 and the user's \"Always Allow\" in Zotero's own dialog. " + NEEDS,
    inputSchema: {
        type: "object",
        properties: {
            action: { type: "string", enum: ["update", "tag", "note", "collect", "uncollect", "trash", "restore", "metrics", "create_collection", "rename_collection", "move_collection"] },
            items: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "The items: keys, DOIs, PMIDs or exact titles" },
            item: { type: "string", description: "One item (for note)" },
            fields: { type: "object", description: "update: the fields to set, e.g. {\"shortTitle\": \"…\"}; \"\" empties a field" },
            add: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "tag: tags to add" },
            remove: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "tag: tags to take off" },
            text: { type: "string", description: "note: the note's text" },
            collection: { type: "string", description: "The collection: its name, path (\"parent/child\") or key (for metrics: all its items)" },
            name: { type: "string", description: "create_collection, rename_collection: the name" },
            parent: { type: "string", description: "create_collection, move_collection: the collection it goes under; \"\" for the top" },
            dryRun: { type: "boolean", description: "Only list what would change; write nothing" },
        },
        required: ["action"],
    },
};
export const ZOTERO_TOOLS = [ZOTERO_ITEMS_TOOL, ZOTERO_ITEM_TOOL, ZOTERO_DUPLICATES_TOOL, ZOTERO_EXPORT_TOOL, ZOTERO_SAVE_TOOL, ZOTERO_EDIT_TOOL];
/** The Zotero tools, each with its arguments (none given: {}, where all are optional) and handler (core/tools.ts collects them). */
export const ZOTERO_TOOL_DEFINITIONS = {
    zotero_items: { tool: ZOTERO_ITEMS_TOOL, schema: ZoteroItemsSchema, argsOptional: true, handle: async (args) => handleZoteroItems(args) },
    zotero_item: { tool: ZOTERO_ITEM_TOOL, schema: ZoteroItemSchema, handle: async (args) => handleZoteroItem(args) },
    zotero_duplicates: { tool: ZOTERO_DUPLICATES_TOOL, schema: ZoteroDuplicatesSchema, argsOptional: true, handle: async (args) => handleZoteroDuplicates(args) },
    zotero_export: { tool: ZOTERO_EXPORT_TOOL, schema: ZoteroExportSchema, argsOptional: true, handle: async (args) => handleZoteroExport(args) },
    zotero_save: { tool: ZOTERO_SAVE_TOOL, schema: ZoteroSaveSchema, argsOptional: true, handle: async (args) => handleZoteroSave(args) },
    zotero_edit: { tool: ZOTERO_EDIT_TOOL, schema: ZoteroEditSchema, handle: async (args) => handleZoteroEdit(args) },
};
//# sourceMappingURL=tools.js.map