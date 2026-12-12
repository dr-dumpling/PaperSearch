/**
 * Metadata text as plain text. Crossref deposits keep their markup and HTML
 * entities ("<i>E. coli</i>", "Arthritis &amp; Rheumatology"): entities are decoded,
 * then tags dropped (Europe PMC escapes them: "T&lt;sub&gt;2&lt;/sub&gt;", 2026-12-12),
 * runs of spaces collapsed.
 */
export declare function plainText(value: string): string;
//# sourceMappingURL=plainText.d.ts.map