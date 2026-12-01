import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { ZoteroClient } from "../../src/capabilities/zotero/ZoteroClient.js";
import { editZotero } from "../../src/capabilities/zotero/edit.js";
import { startFakeZotero, type FakeZotero } from "../helpers/fakeZotero.js";

let zotero: FakeZotero;
let client: ZoteroClient;
let oa = "", lin = "", wang = "";

beforeEach(async () => {
  zotero = await startFakeZotero();
  client = new ZoteroClient({ url: zotero.url });
  oa = zotero.addCollection("骨关节炎");
  lin = zotero.addItem({ itemType: "journalArticle", title: "Cartilage loading", DOI: "10.1000/lin", shortTitle: "", tags: [{ tag: "待读" }], collections: [oa] });
  wang = zotero.addItem({ itemType: "journalArticle", title: "Knee moments", DOI: "10.1000/wang" });
});
afterEach(async () => { await zotero.close(); });

const data = (key: string) => zotero.items.get(key)!.data;

describe("changes to the Zotero library", () => {
  it("lists a change first and writes nothing; then makes it", async () => {
    const before = await editZotero(client, { action: "update", items: [lin, "10.1000/wang"], fields: { shortTitle: "软骨负荷" }, dryRun: true });
    expect(before).toMatchObject({ dryRun: true, changed: 0 });
    expect(before.changes.map((change) => [change.key, change.change, change.done])).toEqual([
      [lin, "shortTitle: （空） → 软骨负荷", undefined], [wang, "shortTitle: （空） → 软骨负荷", undefined]]);
    expect(zotero.prompts).toBe(0);
    expect(data(lin).shortTitle).toBe("");

    const done = await editZotero(client, { action: "update", items: [lin, "10.1000/wang"], fields: { shortTitle: "软骨负荷" } });
    expect(done).toMatchObject({ dryRun: false, changed: 2, failed: 0 });
    expect([data(lin).shortTitle, data(wang).shortTitle]).toEqual(["软骨负荷", "软骨负荷"]);
    expect(data(lin).title).toBe("Cartilage loading");
    // Already so: nothing is written again.
    const again = await editZotero(client, { action: "update", items: [lin], fields: { shortTitle: "软骨负荷" } });
    expect(again.changes[0]).toMatchObject({ done: "unchanged", change: "already so" });
    await expect(editZotero(client, { action: "update", items: [lin], fields: { tags: "x" } })).rejects.toMatchObject({ code: "zotero_bad_request" });
    // A field the item's type does not have: Zotero would drop it silently.
    await expect(editZotero(client, { action: "update", items: [lin], fields: { bookTitle: "x" } })).rejects.toMatchObject({ code: "zotero_bad_request", message: "A journalArticle has no field bookTitle" });
    await expect(editZotero(client, { action: "update", items: ["ZZZZ9999"], fields: { title: "x" } })).rejects.toMatchObject({ code: "zotero_item_unknown" });
  });

  it("adds and takes off tags, and adds a note", async () => {
    const tagged = await editZotero(client, { action: "tag", items: [lin, wang], add: ["重要", "待读"], remove: ["没有的"] });
    expect(tagged.changes.map((change) => change.change)).toEqual(["+重要", "+重要 +待读"]);
    expect(data(lin).tags).toEqual([{ tag: "待读" }, { tag: "重要" }]);
    await editZotero(client, { action: "tag", items: [lin], remove: ["待读"] });
    expect(data(lin).tags).toEqual([{ tag: "重要" }]);

    await editZotero(client, { action: "note", item: lin, text: "方法部分可参考\n第二行 <b>不是</b> 标签\n\n另一段" });
    const note = [...zotero.items.values()].find((item) => item.data.itemType === "note")!;
    expect(note.data).toMatchObject({ parentItem: lin, note: "<p>方法部分可参考<br>第二行 &lt;b&gt;不是&lt;/b&gt; 标签</p><p>另一段</p>" });
  });

  it("puts items into a collection (made when it is not there), takes them out, and nothing else of them changes", async () => {
    const collected = await editZotero(client, { action: "collect", items: [lin, wang], collection: "骨关节炎/运动干预" });
    expect(collected.changed).toBe(2);
    const made = [...zotero.collections.values()].find((each) => each.data.name === "运动干预")!;
    expect(made.data.parentCollection).toBe(oa);
    expect(data(lin).collections).toEqual([oa, made.key]);
    expect(data(wang).collections).toEqual([made.key]);
    expect((await editZotero(client, { action: "collect", items: [lin], collection: "骨关节炎" })).changes[0].done).toBe("unchanged");

    await editZotero(client, { action: "uncollect", items: [lin], collection: "骨关节炎" });
    expect(data(lin).collections).toEqual([made.key]);
    expect(zotero.items.has(lin)).toBe(true);
    await expect(editZotero(client, { action: "uncollect", items: [lin], collection: "没有的" })).rejects.toMatchObject({ code: "zotero_collection_unknown" });
  });

  it("moves items into the trash and back, never deleting", async () => {
    const trashed = await editZotero(client, { action: "trash", items: [lin] });
    expect(trashed.changes[0]).toMatchObject({ change: "into the trash", done: "changed" });
    expect(data(lin).deleted).toBe(1);
    expect((await editZotero(client, { action: "trash", items: [lin] })).changes[0].done).toBe("unchanged");
    // By its DOI too, though the searches leave the trash out.
    await editZotero(client, { action: "restore", items: ["10.1000/lin"] });
    expect(data(lin).deleted).toBeUndefined();
    expect(zotero.requests.some((line) => line.startsWith("DELETE "))).toBe(false);
  });

  it("makes, renames and moves collections", async () => {
    await editZotero(client, { action: "create_collection", name: "运动干预", parent: "骨关节炎" });
    await editZotero(client, { action: "create_collection", name: "综述" });
    expect((await editZotero(client, { action: "create_collection", name: "综述" })).changes[0].done).toBe("unchanged");
    const exercise = [...zotero.collections.values()].find((each) => each.data.name === "运动干预")!;
    const reviews = [...zotero.collections.values()].find((each) => each.data.name === "综述")!;
    expect(exercise.data.parentCollection).toBe(oa);

    await editZotero(client, { action: "rename_collection", collection: "骨关节炎/运动干预", name: "运动与负重" });
    expect(exercise.data.name).toBe("运动与负重");
    await editZotero(client, { action: "move_collection", collection: "运动与负重", parent: "综述" });
    expect(exercise.data.parentCollection).toBe(reviews.key);
    await editZotero(client, { action: "move_collection", collection: "综述/运动与负重", parent: "" });
    expect(exercise.data.parentCollection).toBe(false);
    await expect(editZotero(client, { action: "move_collection", collection: "综述", parent: "综述" })).rejects.toMatchObject({ code: "zotero_bad_request" });
    await expect(editZotero(client, { action: "rename_collection", collection: "综述" })).rejects.toMatchObject({ code: "zotero_bad_request" });
  });

  it("writes nothing when the user does not choose Always Allow", async () => {
    zotero.options.answer = "deny";
    await expect(editZotero(client, { action: "trash", items: [lin] })).rejects.toMatchObject({ code: "zotero_write_denied" });
    expect(data(lin).deleted).toBeUndefined();
  });
});
