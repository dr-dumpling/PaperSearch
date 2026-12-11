/**
 * Changes to the user's Zotero library that are asked for one by one: an item's fields and
 * tags, a note added, items put into or taken out of a collection, items into the trash and
 * back; a collection made, renamed, moved. Each can be listed first without being done
 * (dryRun). Nothing is deleted for good: the trash is Zotero's, and what is in it can be restored.
 */
import { ZoteroClient, ZoteroError } from "./ZoteroClient.js";
import { fieldsOf } from "./itemData.js";
import { findCollection, itemOf, listCollections } from "./library.js";
import { applyMetrics, lookMetrics, metricPatch, metricSettings, metricWords, type MetricSettings, type MetricSources } from "./metrics.js";
import { ensureCollection } from "./save.js";
import type { ZoteroCollection, ZoteroObject } from "./types.js";

export const EDIT_ACTIONS = ["update", "tag", "note", "collect", "uncollect", "trash", "restore", "metrics", "create_collection", "rename_collection", "move_collection"] as const;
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

export interface EditResult { action: EditAction; dryRun: boolean; changes: EditChange[]; changed: number; failed: number }

/** What the other actions are for: not set as fields. */
const NOT_FIELDS = new Set(["key", "version", "itemType", "collections", "tags", "relations", "deleted", "parentItem", "dateAdded", "dateModified", "creators"]);

const escapeHtml = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Plain text as a note's paragraphs; HTML as it is. */
const noteHtml = (text: string): string =>
  /^\s*</.test(text) ? text : text.split(/\n{2,}/).map((block) => `<p>${escapeHtml(block.trim()).replace(/\n/g, "<br>")}</p>`).join("");

const patch = (client: ZoteroClient, kind: "items" | "collections", object: { key: string; version: number }, body: Record<string, unknown>) =>
  client.writeJson("PATCH", `/${kind}/${object.key}`, body, { headers: { "If-Unmodified-Since-Version": String(object.version) } });

export async function editZotero(client: ZoteroClient, options: EditOptions): Promise<EditResult> {
  const need = (value: unknown, what: string) => {
    if (value === undefined || value === "" || (Array.isArray(value) && !value.length)) throw new ZoteroError("zotero_bad_request", `${options.action} needs ${what}`);
  };
  const changes: EditChange[] = [];
  /** Each change's work, done after all of them are known to be possible. */
  const work: Array<() => Promise<void>> = [];
  const plan = (change: EditChange, run: () => Promise<unknown>) => {
    changes.push(change);
    work.push(async () => {
      try {
        await run();
        change.done = "changed";
      } catch (error) {
        change.done = "failed";
        change.error = error instanceof Error ? error.message : String(error);
      }
    });
  };
  const same = (change: EditChange) => changes.push({ ...change, done: "unchanged" });
  const titleOf = (item: ZoteroObject) => String(item.data.title ?? item.data.note ?? item.key).replace(/<[^>]+>/g, "").slice(0, 80);
  const wanted = async (): Promise<ZoteroObject[]> => {
    need(options.items ?? (options.item ? [options.item] : []), "items");
    const found: ZoteroObject[] = [];
    for (const each of options.items ?? [options.item!]) found.push(await itemOf(client, each, { trash: options.action === "restore" }));
    return found;
  };
  const collections = async () => listCollections(client);

  switch (options.action) {
    case "update": {
      need(options.fields && Object.keys(options.fields), "fields");
      const bad = Object.keys(options.fields!).filter((name) => NOT_FIELDS.has(name));
      if (bad.length) throw new ZoteroError("zotero_bad_request", `Not fields to set with update: ${bad.join(", ")} (tags, collections and the trash have their own actions)`);
      for (const item of await wanted()) {
        // Zotero drops a field the item's type does not have without a word (10.0.9): said here instead.
        const valid = await fieldsOf(client, String(item.data.itemType));
        const unknown = Object.keys(options.fields!).filter((name) => !valid.has(name));
        if (unknown.length) throw new ZoteroError("zotero_bad_request", `A ${String(item.data.itemType)} has no field ${unknown.join(", ")}`);
        const differing = Object.entries(options.fields!).filter(([name, value]) => String(item.data[name] ?? "") !== value);
        const change = { key: item.key, title: titleOf(item), change: differing.map(([name, value]) => `${name}: ${String(item.data[name] ?? "") || "（空）"} → ${value || "（空）"}`).join("; ") };
        if (!differing.length) same({ ...change, change: "already so" });
        else plan(change, () => patch(client, "items", item, Object.fromEntries(differing)));
      }
      break;
    }
    case "tag": {
      need([...(options.add ?? []), ...(options.remove ?? [])], "add or remove");
      for (const item of await wanted()) {
        const now = ((item.data.tags ?? []) as Array<{ tag: string; type?: number }>);
        const adding = (options.add ?? []).filter((tag) => !now.some((each) => each.tag === tag));
        const removing = (options.remove ?? []).filter((tag) => now.some((each) => each.tag === tag));
        const change = { key: item.key, title: titleOf(item), change: [...adding.map((tag) => `+${tag}`), ...removing.map((tag) => `-${tag}`)].join(" ") };
        if (!adding.length && !removing.length) same({ ...change, change: "already so" });
        else plan(change, () => patch(client, "items", item, { tags: [...now.filter((each) => !removing.includes(each.tag)), ...adding.map((tag) => ({ tag }))] }));
      }
      break;
    }
    case "note": {
      need(options.text?.trim(), "text");
      for (const item of await wanted()) {
        plan({ key: item.key, title: titleOf(item), change: `note: ${options.text!.trim().slice(0, 60)}` }, async () => {
          const made = await client.writeJson<{ success?: Record<string, string>; failed?: Record<string, { message?: string }> }>(
            "POST", "/items", [{ itemType: "note", parentItem: item.key, note: noteHtml(options.text!), tags: [], relations: {} }]);
          if (!made.success?.["0"]) throw new ZoteroError("zotero_error", made.failed?.["0"]?.message ?? "Zotero did not make the note");
        });
      }
      break;
    }
    case "collect":
    case "uncollect": {
      need(options.collection, "collection");
      const items = await wanted();
      const all = await collections();
      let target: ZoteroCollection | undefined;
      try {
        target = findCollection(all, options.collection!);
      } catch (error) {
        // Put into a collection that is not there yet: it is made. Taken out of one that is not there: nothing to do.
        if (options.action === "uncollect" || !(error instanceof ZoteroError) || error.code !== "zotero_collection_unknown") throw error;
      }
      const path = target?.path ?? options.collection!;
      for (const item of items) {
        const now = (item.data.collections ?? []) as string[];
        const inIt = Boolean(target && now.includes(target.key));
        const change = { key: item.key, title: titleOf(item), change: options.action === "collect" ? `into “${path}”${target ? "" : " (made)"}` : `out of “${path}”` };
        if ((options.action === "collect") === inIt) same({ ...change, change: options.action === "collect" ? `already in “${path}”` : `not in “${path}”` });
        else plan(change, async () => {
          target ??= (await ensureCollection(client, options.collection!)).collection;
          const fresh = await client.readJson<ZoteroObject>(`/items/${item.key}`);
          const before = (fresh.data.collections ?? []) as string[];
          await patch(client, "items", fresh, { collections: options.action === "collect" ? [...new Set([...before, target.key])] : before.filter((key) => key !== target!.key) });
        });
      }
      break;
    }
    case "trash":
    case "restore": {
      for (const item of await wanted()) {
        const inTrash = Boolean(item.data.deleted);
        const change = { key: item.key, title: titleOf(item), change: options.action === "trash" ? "into the trash" : "out of the trash" };
        if ((options.action === "trash") === inTrash) same({ ...change, change: inTrash ? "already in the trash" : "not in the trash" });
        else plan(change, () => patch(client, "items", item, { deleted: options.action === "trash" ? 1 : 0 }));
      }
      break;
    }
    case "metrics": {
      // The impact factor, zone and citations written anew (saving fills empty fields only): the items asked, or a collection's.
      const settings = options.metricSettings ?? metricSettings();
      let items: ZoteroObject[];
      if (options.items?.length || options.item) items = await wanted();
      else {
        need(options.collection, "items or collection");
        const target = findCollection(await collections(), options.collection!);
        items = (await client.readJson<ZoteroObject[]>(`/collections/${target.key}/items/top`)).filter((item) => !["attachment", "note", "annotation"].includes(item.data.itemType));
      }
      const values = await lookMetrics(items, settings, options.metricSources);
      for (const item of items) {
        const value = values.get(item.key);
        if (!value) { same({ key: item.key, title: titleOf(item), change: "not a journal article" }); continue; }
        const fields = metricPatch(item.data, value, settings, true);
        const change = { key: item.key, title: titleOf(item), change: metricWords(fields) };
        if (!Object.keys(fields).length) same({ ...change, change: [value.impact, value.zone, value.citations].some(Boolean) ? "already so" : "nothing found" });
        else plan(change, () => applyMetrics(client, item.key, value, settings, true));
      }
      break;
    }
    case "create_collection": {
      need(options.name?.trim(), "name");
      const all = await collections();
      const parent = options.parent ? findCollection(all, options.parent) : undefined;
      const path = parent ? `${parent.path}/${options.name!.trim()}` : options.name!.trim();
      if (all.some((each) => each.path === path)) same({ title: path, change: "already there" });
      else plan({ title: path, change: "made" }, () => ensureCollection(client, path));
      break;
    }
    case "rename_collection": {
      need(options.collection, "collection");
      need(options.name?.trim(), "name");
      const target = findCollection(await collections(), options.collection!);
      const change = { key: target.key, title: target.path, change: `renamed to “${options.name!.trim()}”` };
      if (target.name === options.name!.trim()) same({ ...change, change: "already so" });
      else plan(change, async () => patch(client, "collections", await client.readJson<ZoteroObject>(`/collections/${target.key}`), { name: options.name!.trim() }));
      break;
    }
    case "move_collection": {
      need(options.collection, "collection");
      if (options.parent === undefined) throw new ZoteroError("zotero_bad_request", "move_collection needs parent (\"\" for the top)");
      const all = await collections();
      const target = findCollection(all, options.collection!);
      const parent = options.parent ? findCollection(all, options.parent) : undefined;
      if (parent && (parent.key === target.key || parent.path.startsWith(`${target.path}/`))) {
        throw new ZoteroError("zotero_bad_request", `"${target.path}" cannot be moved into itself`);
      }
      const change = { key: target.key, title: target.path, change: parent ? `moved under “${parent.path}”` : "moved to the top" };
      if ((target.parent ?? "") === (parent?.key ?? "")) same({ ...change, change: "already there" });
      else plan(change, async () => patch(client, "collections", await client.readJson<ZoteroObject>(`/collections/${target.key}`), { parentCollection: parent?.key ?? false }));
      break;
    }
    default:
      throw new ZoteroError("zotero_bad_request", `Unknown action "${String(options.action)}": one of ${EDIT_ACTIONS.join(", ")}`);
  }
  if (!options.dryRun && work.length) {
    await client.allowLasting();
    for (const each of work) await each();
  }
  const count = (done: EditChange["done"]) => changes.filter((change) => change.done === done).length;
  return { action: options.action, dryRun: options.dryRun === true, changes, changed: count("changed"), failed: count("failed") };
}
