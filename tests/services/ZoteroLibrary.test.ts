import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZoteroClient, ZoteroError } from "../../src/capabilities/zotero/ZoteroClient.js";
import { exportItems, findCollection, findDuplicates, findPaper, itemDetails, listCollections, listItems, lookup } from "../../src/capabilities/zotero/library.js";
import { startFakeZotero, type FakeZotero } from "../helpers/fakeZotero.js";

let zotero: FakeZotero;
let client: ZoteroClient;
let oa = "", exercise = "", other = "";
let lin = "", wang = "", old = "";

beforeEach(async () => {
  zotero = await startFakeZotero();
  client = new ZoteroClient({ url: zotero.url });
  oa = zotero.addCollection("骨关节炎");
  exercise = zotero.addCollection("运动干预", oa);
  other = zotero.addCollection("其他");
  zotero.addCollection("运动干预", other);
  lin = zotero.addItem({ itemType: "journalArticle", title: "Weight-bearing exercise and <i>cartilage</i> loading", date: "2025-03-01",
    DOI: "10.1016/J.JOCA.2025.01.001", PMID: "40000001", publicationTitle: "Osteoarthritis and Cartilage",
    creators: [{ creatorType: "author", firstName: "Mei", lastName: "Lin" }], collections: [exercise], tags: [{ tag: "待读" }] });
  wang = zotero.addItem({ itemType: "journalArticle", title: "Knee adduction moment in runners", date: "2024",
    extra: "PMID: 39000002\nDOI: 10.1002/art.42000", publicationTitle: "Arthritis & Rheumatology",
    creators: [{ creatorType: "author", firstName: "Hao", lastName: "Wang" }], collections: [exercise] });
  old = zotero.addItem({ itemType: "journalArticle", title: "Cartilage thickness after marathon training", date: "2019",
    creators: [{ creatorType: "author", firstName: "A", lastName: "Old" }], collections: [oa] });
  const pdf = zotero.addItem({ itemType: "attachment", parentItem: lin, linkMode: "imported_file", title: "PDF", contentType: "application/pdf" });
  zotero.addFile(pdf, "Lin 2025.pdf", Buffer.from("%PDF lin"));
  zotero.items.get(pdf)!.data.fulltext = "The full text of Lin 2025. ".repeat(10);
  zotero.addItem({ itemType: "note", parentItem: lin, note: "<p>方法部分可参考<br>第二行</p>\n<p>第二段 &amp; 结论</p>" });
  zotero.addItem({ itemType: "annotation", parentItem: pdf, annotationType: "highlight", annotationText: "cartilage T2 fell by 8%", annotationComment: "关键结果", annotationColor: "#ffd400", annotationPageLabel: "5" });
  // A link to a web page is not a PDF of the paper.
  zotero.addItem({ itemType: "attachment", parentItem: wang, linkMode: "linked_url", title: "Publisher page", url: "https://example.org/wang", contentType: "application/pdf" });
});
afterEach(async () => { await zotero.close(); });

describe("the Zotero library read", () => {
  it("names collections by their paths and tells two of one name apart", async () => {
    const collections = await listCollections(client);
    expect(collections.map((each) => each.path)).toEqual(["其他", "其他/运动干预", "骨关节炎", "骨关节炎/运动干预"].sort((a, b) => a.localeCompare(b)));
    expect(findCollection(collections, "骨关节炎/运动干预").key).toBe(exercise);
    expect(findCollection(collections, exercise).key).toBe(exercise);
    expect(findCollection(collections, "骨关节炎").key).toBe(oa);
    expect(() => findCollection(collections, "运动干预")).toThrow(ZoteroError);
    expect((() => { try { findCollection(collections, "运动干预"); } catch (error) { return (error as ZoteroError).code; } return ""; })()).toBe("zotero_collection_ambiguous");
    expect((() => { try { findCollection(collections, "没有的分类"); } catch (error) { return (error as ZoteroError).code; } return ""; })()).toBe("zotero_collection_unknown");
  });

  it("lists a collection's items with whether each has a PDF, and the DOIs to download", async () => {
    const all = await listItems(client, { collection: "骨关节炎/运动干预" });
    expect(all).toMatchObject({ collection: "骨关节炎/运动干预", count: 2 });
    const byKey = new Map(all.items.map((item) => [item.key, item]));
    expect(byKey.get(lin)).toMatchObject({ title: "Weight-bearing exercise and cartilage loading", firstAuthor: "Lin", year: "2025",
      journal: "Osteoarthritis and Cartilage", doi: "10.1016/j.joca.2025.01.001", pmid: "40000001", pdf: true, children: 2,
      collections: ["骨关节炎/运动干预"], tags: ["待读"] });
    // The DOI and PMID kept in Extra are read too; a link to a web page is not a PDF.
    expect(byKey.get(wang)).toMatchObject({ doi: "10.1002/art.42000", pmid: "39000002", pdf: false, children: 1 });

    const missing = await listItems(client, { collection: "骨关节炎", subcollections: true, missingPdf: true });
    expect(missing.items.map((item) => item.key).sort()).toEqual([wang, old].sort());
    expect(missing.dois).toEqual(["10.1002/art.42000"]);
    expect(missing.withoutDoi).toBe(1);
    // Without the collections inside it: its own items only.
    expect((await listItems(client, { collection: "骨关节炎", missingPdf: true })).items.map((item) => item.key)).toEqual([old]);
  });

  it("tells a PDF from the attachment Zotero opens first, reading attachments only where that one is a supplementary file", async () => {
    // Saved with its supplementary files and without the paper's PDF: Zotero's first attachment is a supplementary PDF.
    const only = zotero.addItem({ itemType: "journalArticle", title: "Only its supplementary files", DOI: "10.1000/supp", collections: [oa] });
    const supp = zotero.addItem({ itemType: "attachment", parentItem: only, linkMode: "imported_file", title: "Supplementary – Table S1", contentType: "application/pdf" });
    zotero.addFile(supp, "Supplementary - S1.pdf", Buffer.from("%PDF s1"));
    zotero.requests.length = 0;
    const missing = await listItems(client, { missingPdf: true });
    expect(missing.items.map((item) => item.key).sort()).toEqual([wang, old, only].sort());
    // A large library's attachments take Zotero long: only that one item's were read.
    expect(zotero.requests.filter((each) => each.endsWith("/children"))).toEqual([`GET /api/users/0/items/${only}/children`]);
  });

  it("finds an item by its exact title, and says so when it has none of that title", async () => {
    expect((await itemDetails(client, "Knee adduction moment in runners")).key).toBe(wang);
    await expect(itemDetails(client, "Knee adduction moment in walkers")).rejects.toMatchObject({ code: "zotero_item_unknown" });
  });

  it("searches, filters by tag, and shows at most the limit while counting all", async () => {
    expect((await listItems(client, { query: "cartilage" })).items.map((item) => item.key).sort()).toEqual([lin, old].sort());
    expect((await listItems(client, { query: "cartilage", collection: "骨关节炎/运动干预" })).items.map((item) => item.key)).toEqual([lin]);
    expect((await listItems(client, { query: "Arthritis & Rheumatology" })).count).toBe(0);
    expect((await listItems(client, { query: "Arthritis & Rheumatology", fulltext: true })).items.map((item) => item.key)).toEqual([wang]);
    expect((await listItems(client, { tag: "待读" })).items.map((item) => item.key)).toEqual([lin]);
    const limited = await listItems(client, { limit: 1 });
    expect(limited).toMatchObject({ count: 3, truncated: true });
    expect(limited.items).toHaveLength(1);
    expect(limited.dois).toHaveLength(2);
  });

  it("lists the trash and a saved search", async () => {
    zotero.items.get(old)!.data.deleted = 1;
    expect((await listItems(client, { trash: true })).items.map((item) => item.key)).toEqual([old]);
    expect((await listItems(client, {})).count).toBe(2);
    zotero.searches.push({ key: "SRCH0001", name: "近三年", items: [lin, wang] });
    expect((await listItems(client, { savedSearch: "近三年" })).items.map((item) => item.key).sort()).toEqual([lin, wang].sort());
    await expect(listItems(client, { savedSearch: "没有" })).rejects.toMatchObject({ code: "zotero_bad_request" });
  });

  it("finds a paper by its DOI, its PMID, or its title and year", async () => {
    expect((await findPaper(client, { doi: "https://doi.org/10.1016/j.joca.2025.01.001" })).map((found) => [found.item.key, found.by])).toEqual([[lin, "doi"]]);
    expect((await findPaper(client, { doi: "10.9999/none", pmid: "39000002" })).map((found) => [found.item.key, found.by])).toEqual([[wang, "pmid"]]);
    expect((await findPaper(client, { title: "Cartilage Thickness after Marathon Training.", year: "2019" })).map((found) => [found.item.key, found.by])).toEqual([[old, "title"]]);
    // Another year, or the same title under another DOI: another paper.
    expect(await findPaper(client, { title: "Cartilage thickness after marathon training", year: "2021" })).toEqual([]);
    expect(await findPaper(client, { doi: "10.9999/correction", title: "Weight-bearing exercise and cartilage loading", year: "2025" })).toEqual([]);
    const looked = await lookup(client, { dois: ["10.1002/ART.42000", "10.9999/none"], pmids: ["40000001"] });
    expect(looked.found.map((each) => [each.id, each.items[0].key])).toEqual([["10.1002/ART.42000", wang], ["40000001", lin]]);
    expect(looked.missing).toEqual(["10.9999/none"]);
  });

  it("reads one item: where its files are, its notes, its annotations, its indexed text", async () => {
    const details = await itemDetails(client, "10.1016/j.joca.2025.01.001", { fulltext: true, maxChars: 30 });
    expect(details.key).toBe(lin);
    expect(details.fields.publicationTitle).toBe("Osteoarthritis and Cartilage");
    expect(details.attachments).toHaveLength(1);
    expect(details.attachments[0]).toMatchObject({ title: "PDF", filename: "Lin 2025.pdf", contentType: "application/pdf", linkMode: "imported_file" });
    expect(readFileSync(details.attachments[0].path!, "utf8")).toBe("%PDF lin");
    // Its paragraphs and line breaks are lines of the text (Windows, 2026-12-01: they had become spaces).
    expect(details.notes.map((note) => note.text)).toEqual(["方法部分可参考\n第二行\n第二段 & 结论"]);
    expect(details.annotations).toEqual([expect.objectContaining({ type: "highlight", text: "cartilage T2 fell by 8%", comment: "关键结果", page: "5" })]);
    expect(details.fulltext).toMatchObject({ text: "The full text of Lin 2025. The", truncated: true });
    await expect(itemDetails(client, "ZZZZ9999")).rejects.toMatchObject({ code: "zotero_item_unknown" });
  });

  it("lists the same paper saved twice, by DOI and by title and year, and merges nothing", async () => {
    const again = zotero.addItem({ itemType: "journalArticle", title: "Weight-bearing exercise and cartilage loading (reprint)", date: "2025", DOI: "10.1016/j.joca.2025.01.001" });
    const twin = zotero.addItem({ itemType: "journalArticle", title: "Cartilage thickness after marathon training.", date: "2019-06" });
    // The same title and year under two DOIs: a paper and its correction, not one paper twice.
    zotero.addItem({ itemType: "journalArticle", title: "Knee adduction moment in runners", date: "2024", DOI: "10.1002/art.42999" });
    const before = zotero.items.size;
    const { groups } = await findDuplicates(client);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ by: "doi", value: "10.1016/j.joca.2025.01.001" });
    expect(groups[0].items.map((item) => [item.key, item.pdf])).toEqual([[lin, true], [again, false]]);
    expect(groups[1]).toMatchObject({ by: "title" });
    expect(groups[1].items.map((item) => item.key).sort()).toEqual([old, twin].sort());
    expect(zotero.items.size).toBe(before);
    expect(zotero.requests.every((line) => line.startsWith("GET "))).toBe(true);
    expect((await findDuplicates(client, { collection: "其他" })).groups).toEqual([]);
  });

  it("exports with Zotero's own translators, a bibliography in a style, and into a file", async () => {
    const bibtex = await exportItems(client, { items: [lin, wang], format: "bibtex" });
    expect(bibtex).toMatchObject({ format: "bibtex", count: 2 });
    expect(bibtex.text.split("\n")).toHaveLength(2);
    const bibliography = await exportItems(client, { collection: "骨关节炎/运动干预", format: "bibliography", style: "apa" });
    expect(bibliography.count).toBe(2);
    expect(bibliography.text).toContain("Weight-bearing exercise and cartilage loading [apa]");
    expect((await exportItems(client, { items: [lin], format: "citation" })).text).toBe(`${lin}\t(Lin, 2025)`);
    // An item named by its DOI is that item, not the whole library; one that is not there is said so.
    expect(await exportItems(client, { items: ["10.1016/j.joca.2025.01.001"], format: "bibtex" })).toMatchObject({ count: 1, text: `bibtex:${lin}:Weight-bearing exercise and <i>cartilage</i> loading` });
    await expect(exportItems(client, { items: ["10.9999/none"], format: "bibtex" })).rejects.toMatchObject({ code: "zotero_item_unknown" });
    const file = join(mkdtempSync(join(tmpdir(), "zotero-export-")), "refs.ris");
    expect(await exportItems(client, { items: [lin], format: "ris", output: file })).toMatchObject({ output: file, text: "", count: 1 });
    expect(readFileSync(file, "utf8")).toContain(`ris:${lin}`);
    await expect(exportItems(client, { items: [lin], format: "docx" })).rejects.toMatchObject({ code: "zotero_bad_request" });
    await expect(exportItems(client, { format: "bibtex" })).rejects.toMatchObject({ code: "zotero_bad_request" });
  });
});
