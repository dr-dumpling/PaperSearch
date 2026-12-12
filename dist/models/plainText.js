const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** A tag: `<i>`, `</sub>`, `<jats:p>`, `<span class="x">`, `<br/>`; not a lone "<" in text ("p < 0.05"). */
const TAG = /<\/?[a-z][\w:.-]*(?:\s[^<>]*)?\/?>/gi;
/**
 * Metadata text as plain text. Crossref deposits keep their markup and HTML
 * entities ("<i>E. coli</i>", "Arthritis &amp; Rheumatology"): entities are decoded,
 * then tags dropped (Europe PMC escapes them: "T&lt;sub&gt;2&lt;/sub&gt;", 2026-12-12),
 * runs of spaces collapsed.
 */
export function plainText(value) {
    return value
        .replace(TAG, "")
        .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
        if (name[0] !== "#")
            return NAMED[name.toLowerCase()] ?? entity;
        const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
        return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    })
        .replace(TAG, "")
        .replace(/\s+/g, " ")
        .trim();
}
//# sourceMappingURL=plainText.js.map