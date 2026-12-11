/**
 * A Markdown not kept for a missing table (tables_missing), said in plain words: which tables and why, from how the
 * backend got the page's tables ready (``CapturedFulltextPage.prepared``, BMJ's adapter, 2026-12-11).
 */
/**
 * "0/2 tables; T1 http 429, T2 http 429" as "缺表 T1、T2（网站答 429）", the tables of each reason together, the reasons
 * apart ("缺表 T1（网站答 429） · T3（超时）"). A line about tables not in that shape as it is; undefined without one,
 * when it names no table missing (the table missing was not one the backend got ready), or when it is another site's
 * report of its preparation, not of tables (a count of formulas: ``fulltext_page.save_page`` takes any adapter's).
 */
export declare function tablesNote(prepared: string | undefined): string | undefined;
//# sourceMappingURL=tablesNote.d.ts.map