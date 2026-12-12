# School download: publisher support

The "Full text" and "Supplementary files" columns of this table apply only to the school download (school subscription downloads): they say on which publisher sites it works (as of 2026-12-08). "Works" means: when the user's school subscribes to the article and the publisher has a login route for this school, the program can get this article's PDF by itself. Whether the school subscribes is shown by the actual download result. Open-access articles are usually got first by open download and do not need this table.

- Support is per site, not per journal: journals on one site share its rules; the actual result depends on the target article.
- The program decides the row by the site the DOI actually redirects to. A DOI prefix is only a clue: when a journal changes publisher, its prefix stays the same (for example, ARD's `10.1136` articles are now on Elsevier).
- When the user asks "can journal X be downloaded": first say from this table whether the program can work through it, then say that the school's subscription is decided by the actual download; do not conclude from this table that the school has or lacks access.

Symbols: ✓ tested and got; ✓OA tested only with open-access articles; ○ has rules, but no successful file download on record yet; — no dedicated supplementary-file rules: the general rules fetch the files in the article page's supplementary section whose addresses contain this article's DOI; when none are got, it returns `supplements_not_supported`, and the full text is not affected.

## Publishers with dedicated rules

| Publisher | Site | Common DOI prefixes | Full text | Supplementary files |
| --- | --- | --- | --- | --- |
| Elsevier | ScienceDirect (journal articles, book chapters) | `10.1016` | ✓ | ✓ |
| Elsevier | Journals' own sites (cell.com, thelancet.com, ard.eular.org, oarsijournal.com, gastrojournal.org, jacc.org, etc.) | `10.1016`, `10.1053` | ✓ | ✓ |
| ASH (Blood, Blood Advances, etc.) | ScienceDirect, ashpublications.org | `10.1182` (`10.1182/blood.`, `10.1182/bloodadvances.` via Elsevier) | ✓OA | ✓ |
| Wiley | onlinelibrary.wiley.com and society subdomains (agupubs, acsjournals, physoc, etc.) | `10.1002`, `10.1111` | ✓ | ✓ |
| Springer Nature | SpringerLink, nature.com, BMC, SpringerOpen | `10.1007`, `10.1038`, `10.1186` | ✓ (Nature's news, video and research-highlight items have no PDF: `pdf_not_offered`) | ✓ |
| Oxford Academic (OUP) | academic.oup.com | `10.1093` | ✓ | ✓ |
| Wolters Kluwer (LWW) | Ovid, journals.lww.com | `10.1097`, `10.2106` | ✓ | ✓ |
| Taylor & Francis | tandfonline.com | `10.1080` | ✓ | ✓ |
| Sage | journals.sagepub.com | `10.1177` | ✓ | ✓ |
| NEJM | nejm.org and its evidence, ai and catalyst subdomains | `10.1056` | ✓ | ✓ |
| ASCE | ascelibrary.org | `10.1061` | ✓ | ✓ |
| ACS | pubs.acs.org | `10.1021` | ✓ | ✓ |
| JAMA Network | jamanetwork.com | `10.1001` | ✓OA | ✓ |
| Neurology (AAN) | neurology.org | `10.1212` | ✓OA | ✓ |
| AHA journals | ahajournals.org | `10.1161` | ✓OA | ✓ |
| Science | science.org (Science, Science Advances, etc.) | `10.1126` | ✓OA | ✓ |
| PNAS | pnas.org | `10.1073` | ✓ | ✓ |
| ACM Digital Library | dl.acm.org | `10.1145` | ✓ | ✓ |
| World Scientific | worldscientific.com | `10.1142` | ✓ | ✓ |
| Karger | karger.com | `10.1159` | ✓ | ✓ |
| RSC | pubs.rsc.org | `10.1039` | ✓OA | ✓ |
| IEEE | ieeexplore.ieee.org | `10.1109` | ✓ | ✓ |
| Thieme | thieme-connect.com / .de | `10.1055` | ✓ | ✓ |
| BMJ | bmj.com and the specialty journals' sites | `10.1136` | ✓ | ✓ |
| AIP Publishing | pubs.aip.org | `10.1063` | ✓OA | ✓ |
| Royal Society | royalsocietypublishing.org | `10.1098` | ✓OA | ✓ |
| APS (Physical Review) | journals.aps.org | `10.1103` | ✓OA | ✓ |
| IOP Publishing | iopscience.iop.org | `10.1088` | ✓ | ✓ |
| Optica | opg.optica.org | `10.1364` | ✓OA | ✓ |
| Annual Reviews | annualreviews.org | `10.1146` | ✓OA | ✓ |
| AMS | journals.ametsoc.org | `10.1175` | ✓OA | ✓ |
| Dove Medical Press | dovepress.com | `10.2147` | ✓ | ✓ |
| MDPI | mdpi.com | `10.3390` | ✓OA | ✓ |
| Frontiers | frontiersin.org | `10.3389` | ✓OA | ✓ |
| PLOS, Copernicus | their own sites | `10.1371`, `10.5194` | ✓ | ✓ |
| American Mathematical Society, American Accounting Association, Inter-Research | ams.org, publications.aaahq.org, int-res.com | `10.1090`, `10.2308`, `10.3354` | No school login; ends at once as `no_institution_entry` | — |

AIP, Optica and Royal Society keep supplementary files on Figshare; the program fetches the files through the Figshare links on the article page. When the page has no Figshare link: for AIP pages that state there are no supplementary files, an empty list is returned; Optica returns `supplements_not_supported`, which does not say whether this article has attachments. Figshare resources that are neither marked as belonging to this article nor linked from the article page with "supplementary" wording (datasets mentioned only in the data availability statement) are not downloaded, and do not count as supplementary-file failures.

## Sites without dedicated rules

When a DOI redirects to a site outside the table, the program tries the general rules: find the institutional login entry, choose the school's federation and the school, and fetch the PDF the page declares, checking identity before saving as usual. There are no supplementary-file rules.

| Result | Sites |
|---|---|
| Full text tested and got | Cambridge University Press (cambridge.org), American Physiological Society (journals.physiology.org), ASM (journals.asm.org), De Gruyter Brill (degruyterbrill.com), ADA (diabetesjournals.org), RSNA (pubs.rsna.org), Emerald (emerald.com; its institution sign-in is in the "Sign In" menu and goes through SeamlessAccess; the site sometimes shows its own reCAPTCHA page first, which the user completes in the browser when verification handling does not pass it) |
| No CARSI in the institution list | AACR (aacrjournals.org) |
| The school's sign-in is reached, but none of the test schools has enabled the publisher there (`institution_not_registered`) | Project Euclid (projecteuclid.org) |
| Institution login exists, but none of the test schools is in its lists (not tested) | University of Chicago Press (journals.uchicago.edu), INFORMS (pubsonline.informs.org), Duke University Press (read.dukeupress.edu), MIT Press (direct.mit.edu), APA PsycNET (psycnet.apa.org, OpenAthens only), ASME (asmedigitalcollection.asme.org; its sign-in page shows a human verification, passed automatically when verification handling is set up, otherwise completed by the user in the browser) |

`generic_institution_entry_missing` (no institutional login entry found) belongs to "待适配" (Pending support), with the reason "网站暂未适配" (Site not adapted yet): tell the user this kind of site has no rules yet; they can report this paper to the maintainers so rules get added, or download it on the campus network.

## Unsupported platforms

These return `unsupported_platform` or `unsupported_publisher`, without opening the browser, or end quickly: content only on ClinicalKey or EM-Consulte (including ScienceDirect articles stating access via ClinicalKey, with no PDF); Wanfang (万方) and VIP (维普) (CNKI 知网 is searched with `search_cnki` and downloaded with `download_cnki`, not by its DOIs); DOIs that cannot be resolved, point directly at a PDF file, or land on a Crossref multiple-resolution page. They are counted under "待适配" (Pending support): tell the user PaperSearch does not cover this source yet and they can download it on the source's own site; do not call it no access.

## Common school-related results

These results describe "the user's school at this publisher", not a program fault:

- `institution_federation_unavailable`: the publisher's institution list lacks the federation of the user's school, or this school, meaning this publisher has not enabled a route for the school. The program ends at once; suggest downloading on the campus network or school VPN.
- `no_institution_entry` ("网站不提供学校登录" (No school login offered)): the site offers no school login at all (member or subscriber accounts; institutions reach it by their network address), such as AMS (journals.ametsoc.org), the American Mathematical Society, the American Accounting Association and Inter-Research. This is the site's design, not a sign that the school lacks access, and no other school is tried. The program ends at once; suggest downloading on the campus network or school VPN.
- `institution_not_registered`: this login entry of the school and this publisher are not connected (as the publisher's or the school's login system says); there is no access through this entry, and it goes under "没权限" (No access); the school's other entries, the campus network or VPN may still work; do not treat it as the school having no subscription to the paper.
- `idp_no_return_to_publisher`: after school sign-in it stays on the school's own site and never returns to the publisher. It is reported as "学校登录系统出错" (School login error, under External); it often also means the publisher has not enabled the school, so suggest the campus network or school VPN as well as trying later.
- `entitlement_missing`: the publisher recognized the school and decided this article is not in the subscription. Say only that this article has no access with the current school; do not infer anything about the whole publisher.
- `no_entitlement`: marked with `paper-search-school entitlements set` as no access for this journal or publisher; afterwards the same journal or publisher is skipped directly; view or undo it with `paper-search-school entitlements` (`list` / `clear <key>`).
