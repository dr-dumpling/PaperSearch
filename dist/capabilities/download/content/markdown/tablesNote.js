/**
 * A Markdown not kept for a missing table (tables_missing), said in plain words: which tables and why, from how the
 * backend got the page's tables ready (``CapturedFulltextPage.prepared``, BMJ's adapter, 2026-12-11).
 */
/** The backend's reasons for a table it did not get, as the note says them. */
const WHY = [
    [/^http (\d{3})$/, (status) => `网站答 ${status}`],
    [/^no table in the answer$/, () => "网站没给表格"],
    [/^timed out$/, () => "超时"],
    [/^not fetched$/, () => "请求出错"],
    [/^no link$/, () => "页面上没有表格链接"],
    [/^no time left$/, () => "时间用完"],
];
const ENTRY = /^(.+?) (http \d{3}|no table in the answer|timed out|not fetched|no link|no time left)$/;
/**
 * "0/2 tables; T1 http 429, T2 http 429" as "缺表 T1、T2（网站答 429）", the tables of each reason together, the reasons
 * apart ("缺表 T1（网站答 429） · T3（超时）"). A line about tables not in that shape as it is; undefined without one,
 * when it names no table missing (the table missing was not one the backend got ready), or when it is another site's
 * report of its preparation, not of tables (a count of formulas: ``fulltext_page.save_page`` takes any adapter's).
 */
export function tablesNote(prepared) {
    const line = prepared?.trim();
    if (!line)
        return undefined;
    const shape = /^(\d+)\/(\d+) tables(?:; (.+))?$/.exec(line);
    if (!shape)
        return /\btables?\b/i.test(line) ? line : undefined;
    if (!shape[3])
        return undefined;
    const byWhy = new Map();
    for (const entry of shape[3].split(", ")) {
        const parts = ENTRY.exec(entry.trim());
        if (!parts)
            return line;
        const [, id, reason] = parts;
        const [pattern, say] = WHY.find(([known]) => known.test(reason));
        const why = say(pattern.exec(reason)[1] ?? "");
        byWhy.set(why, [...(byWhy.get(why) ?? []), id === "a table" ? "无编号的表" : id]);
    }
    return [...byWhy].map(([why, tables], at) => `${at ? "" : "缺表 "}${tables.join("、")}（${why}）`).join(" · ");
}
//# sourceMappingURL=tablesNote.js.map