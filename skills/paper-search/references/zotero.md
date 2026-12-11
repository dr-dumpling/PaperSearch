# Zotero

PaperSearch reads and writes the Zotero library on this computer through Zotero's own local interface: no Zotero account, no API key, no plugin. Use it when the user wants downloaded papers in Zotero, wants the PDFs their Zotero items lack, or asks what is in their library.

## Before anything: the state

```bash
paper-search zotero --format text
```

It says whether Zotero is open, whether its library can be read, and whether PaperSearch may write to it; when something is missing it says which step. Tell the user that step in their words; do not do it for them.

PaperSearch works with Zotero 10 or later. When the user's Zotero is older, tell them only that it needs updating to Zotero 10 (Help → Check for Updates); do not say what older versions can do.

| What is missing | What the user does, once |
|---|---|
| Zotero is not open | Nothing: the tools open it. When it cannot be found, the user opens it. |
| Reading | In Zotero, Settings → Advanced, tick "Allow other applications on this computer to communicate with Zotero" (in a Chinese Zotero: 设置 → 高级 → 允许此计算机上的其他应用程序与 Zotero 通讯). PaperSearch goes on by itself once it is ticked. |
| Writing | Zotero 10 or later. At the first write Zotero shows its own dialog: the user chooses "Always Allow" (始终允许). "Allow" lets one write through and the work stops. |

`paper-search zotero open` opens Zotero; `paper-search zotero allow` asks Zotero for write permission ahead of the first write (its dialog shows); `paper-search settings zotero` opens the Zotero page of the settings window (with the desktop extension), where the user sees the state step by step and sets the switches below. When the user asks where Zotero is set up, name this page.

Never ask the user for a Zotero account, password or key, and never change Zotero's settings yourself. The key Zotero gives is kept by PaperSearch; do not look for it or print it.

## Save downloaded papers into Zotero

1. Download as usual (`download_batch`, with a `folderName`).
2. Where in Zotero: when the user named a collection, use it. Otherwise read the library's collections (`paper-search run zotero_items`) and ask once, with one suggestion, in the user's language and in about these words: "存到 Zotero 的哪个分类？建议放进已有的「<collection>」" when an existing collection fits the papers' topic, or "……建议新建「<name>」" with a short name for this batch's topic (the user's request or search, e.g. `SGLT2 heart failure`), under a fitting parent collection when there is one (`parent/child`). Use the answer as `collection`; with "不用分类" or the like, leave `collection` out (the library itself).
3. List what saving would do, writing nothing:

```bash
paper-search run zotero_save --json-args '{"folder":"<the batch folder>","collection":"<collection, e.g. parent/child>","dryRun":true}'
```

4. Tell the user the counts and the collection, and wait for their yes:
   - `new`: not in the library, made a new item with its PDF and supplementary files;
   - `add_pdf`: already there without a PDF, the PDF is added to that item;
   - `has_pdf`: already there with a PDF. It is left as it is. Ask once whether to add the downloaded PDF as well; only then pass `"existingPdf":"add"` (the PDF that is there stays);
   - `add_files`: already there with its PDF; only supplementary files are added;
   - `in_library`: already there with everything; nothing to add (it is still put into the collection);
   - `not_downloaded`: nothing of it was saved by the download, so nothing goes into Zotero.
5. Run the same call without `dryRun`. Report `written` and each row's `done` (`created`, `attached`, `collected`: only put into the collection, `left`: left as it was, `failed`), any `failed` with its `error`; pass on a row's `notes`.
6. Ask the user whether to keep the downloaded copies in the batch folder, now that the papers are in Zotero, or to delete them. Keeping is the default: delete nothing until they say so. When they choose to delete, first list what will go: the PDF and supplementary files of the papers whose row is `created` or `attached` (those files are in Zotero now), and of `has_pdf` rows only if they agree (Zotero kept its own PDF there). Nothing of a paper that `failed` or was `not_downloaded` goes. Move the files to the system's trash rather than deleting them for good where the system has one; remove a paper's folder only when it is empty, and the batch folder only when nothing but `_run/` is left and no paper is to be downloaded again. Then say what was removed.

Every paper is looked up in the library first (DOI, PMID, then title), so saving the same folder again makes nothing twice. A collection that does not exist is made. An item already in another collection is also put into this one: it is one item in both, not a copy. Supplementary files are saved with the paper unless the user turned that off ("补充材料也存进 Zotero" (Save supplementary files too) on the settings window's Zotero page, or `paper-search config set PAPER_SEARCH_ZOTERO_SUPPLEMENTS false`) or you pass `"supplements":false`.

Without a batch folder, name the papers: `"dois":[…]` or `"pmids":[…]` make items without files; `"papers":[{"doi":"…","pdf":"<path>","supplements":["<path>"]}]` gives each its files (the `path` and `supplements[].file` of a download's result).

## The journal's impact factor and the citations

When the user turned it on (the settings window's Zotero page, or `paper-search config set PAPER_SEARCH_ZOTERO_METRICS true`), `zotero_save` also writes the journal's impact factor and zone and the paper's citations into each journal article, in the fields the user chose, one value in each: by default Library Catalog (the impact factor, `9.2`), Call Number (the zone with its table's name, in the language Zotero shows, or PaperSearch's windows' language when Zotero's is not one of their six: `Q1` for JCR in every language; a Chinese table's zone such as `中科院 1区`, `中科院基础版 1区` or `新锐 1区` in Simplified Chinese, `CAS Zone 1`, `CAS Basic Zone 1` or `Xinrui Zone 1` in English; a journal CCF ranks gets its rank after a Chinese table's zone, `中科院 2区（CCF B）`) and Loc. in Archive (the citations, `95616`); on a line of Extra the value follows its label (`Impact factor: 9.2`). Nothing is written for what is not known: a journal EasyScholar does not know, a journal with no impact factor, or no zone in the chosen table. A journal named in Chinese gets the Chinese core lists it is in in the zone's field (`北大核心；CSSCI；CSCD；科技核心`); a CNKI article's citations are CNKI's count. Only empty fields are filled. When the user asks for it on one save while the switch is off, pass `"metrics":true`.

To write them anew over what is there (citations change; fields in the older form, such as `9.2 (Q1)` or `95616 citation(s)`, get the one above; a `0` written for what was not known is cleared, and a zone written in another language is written in the current one), list first and then write, with the user's yes:

```bash
paper-search run zotero_edit --json-args '{"action":"metrics","collection":"<collection>","dryRun":true}'
```

`items` instead of `collection` does it for some items. The impact factor and the zone need EasyScholar's key (`EASYSCHOLAR_KEY`); without it only the citations are written. `paper-search zotero --format text` says whether it is on, which zone (JCR, 中科院 upgraded or basic, 新锐) and where each goes. Without the settings window (no desktop extension), the user sets them with `paper-search config set`: `PAPER_SEARCH_ZOTERO_METRICS true`; `PAPER_SEARCH_ZOTERO_ZONE` `jcr` (default), `cas_upgraded`, `cas_base` or `xr`; `PAPER_SEARCH_ZOTERO_IMPACT_FIELD`, `PAPER_SEARCH_ZOTERO_ZONE_FIELD`, `PAPER_SEARCH_ZOTERO_CITATIONS_FIELD`: `libraryCatalog`, `callNumber`, `archive`, `archiveLocation`, `rights` or `extra`.

## The PDFs a collection lacks

```bash
paper-search run zotero_items --json-args '{"collection":"<collection>","missingPdf":true}'
```

Give the answer's `dois` to `download_batch`, then save that batch folder with `zotero_save` as above: each PDF goes to the item that was missing it. Items listed under `withoutDoi` cannot be downloaded by DOI; say how many there are.

## Look things up

```bash
paper-search run zotero_items                                                    # the collections and tags
paper-search run zotero_items --json-args '{"dois":["<DOI-1>","<DOI-2>"]}'       # which are in the library, which are not
paper-search run zotero_items --json-args '{"query":"<words>","fulltext":true}'  # search; fulltext also searches every field and the indexed text
paper-search run zotero_item --json-args '{"item":"<item key, DOI, PMID or exact title>"}'  # one item: fields, where its files are, notes, annotations
paper-search run zotero_duplicates                                               # the same paper saved more than once
paper-search run zotero_export --json-args '{"collection":"<collection>","format":"bibtex","output":"./refs.bib"}'
paper-search run zotero_export --json-args '{"items":["<key>"],"format":"bibliography","style":"apa"}'
```

`zotero_duplicates` only lists. To merge, the user opens "Duplicate Items" in Zotero: do not try to merge by trashing items.

## Change things

One kind of change a call, each first with `"dryRun":true` and the user's yes:

```bash
paper-search run zotero_edit --json-args '{"action":"tag","items":["<key>"],"add":["to read"],"dryRun":true}'
paper-search run zotero_edit --json-args '{"action":"update","items":["<key>"],"fields":{"shortTitle":"…"}}'
paper-search run zotero_edit --json-args '{"action":"note","item":"<key>","text":"…"}'
paper-search run zotero_edit --json-args '{"action":"collect","items":["<key>"],"collection":"<collection>"}'
paper-search run zotero_edit --json-args '{"action":"trash","items":["<key>"]}'
```

Actions: `update`, `tag`, `note`, `collect`, `uncollect`, `trash`, `restore`, `metrics` (above), `create_collection`, `rename_collection`, `move_collection`. `trash` moves items to Zotero's trash, from which `restore` brings them back; nothing is deleted for good.

## When a tool fails

The answer has a `code` and a `next` that says what to do; pass `next` on.

| `code` | Meaning |
|---|---|
| `zotero_not_running` | Zotero could not be opened: the user opens it |
| `zotero_read_off` | The option in Zotero's settings is not ticked |
| `zotero_too_old` | Zotero is too old: tell the user it needs Zotero 10 or later (Help → Check for Updates) |
| `zotero_write_needs_10` | Writing needs Zotero 10 or later |
| `zotero_write_busy` | Zotero shows no more dialogs for now: try again in a minute |
| `zotero_write_denied`, `zotero_write_once`, `zotero_no_answer` | Zotero's dialog: denied, allowed only once, or not answered. Try again when the user is ready to choose "Always Allow" |
| `zotero_collection_unknown`, `zotero_collection_ambiguous` | No such collection, or several of that name: use its path (`parent/child`) or key |
| `zotero_item_unknown` | No such item |
| `zotero_bad_request` | Zotero refused the request as written: check the arguments against `paper-search tools --pretty` |
