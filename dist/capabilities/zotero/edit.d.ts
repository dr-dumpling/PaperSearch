/**
 * Changes to the user's Zotero library that are asked for one by one: an item's fields and
 * tags, a note added, items put into or taken out of a collection, items into the trash and
 * back; a collection made, renamed, moved. Each can be listed first without being done
 * (dryRun). Nothing is deleted for good: the trash is Zotero's, and what is in it can be restored.
 */
import { ZoteroClient } from "./ZoteroClient.js";
import { type MetricSettings, type MetricSources } from "./metrics.js";
export declare const EDIT_ACTIONS: readonly ["update", "tag", "note", "collect", "uncollect", "trash", "restore", "metrics", "create_collection", "rename_collection", "move_collection"];
export type EditAction = (typeof EDIT_ACTIONS)[number];
export interface EditOptions {
    action: EditAction;
    /** The items: keys, or DOIs. */
    items?: string[];
    /** One item (a note's). */
    item?: string;
    /** update: the fields to set ({"shortTitle": "…"}); "" empties one. */
    fields?: Record<string, string>;
    /** tag: tags to add, tags to take off. */
    add?: string[];
    remove?: string[];
    /** note: its text (plain, or HTML). */
    text?: string;
    /** The collection: its name, path or key. */
    collection?: string;
    /** create_collection, rename_collection: the name. */
    name?: string;
    /** create_collection, move_collection: the collection it goes under; "" for the top. */
    parent?: string;
    dryRun?: boolean;
    /** metrics: where they go and which zone (the user's choice when not given), and where they are looked up. */
    metricSettings?: MetricSettings;
    metricSources?: MetricSources;
}
export interface EditChange {
    /** The item or collection changed. */
    key?: string;
    title: string;
    /** What changes, in words: "tags +待读", "shortTitle: 旧 → 新". */
    change: string;
    done?: "changed" | "unchanged" | "failed";
    error?: string;
}
export interface EditResult {
    action: EditAction;
    dryRun: boolean;
    changes: EditChange[];
    changed: number;
    failed: number;
}
export declare function editZotero(client: ZoteroClient, options: EditOptions): Promise<EditResult>;
//# sourceMappingURL=edit.d.ts.map