import { describe, expect, it } from "@jest/globals";
import { parseToolArgs } from "../../src/core/schemas.js";

// The command line reads digits as numbers: `--year 2024`, `--arg query=33782057` (2026-12-08).
describe("a number given where a tool takes text", () => {
  it("becomes text for text fields and stays a number for number fields", () => {
    expect(parseToolArgs("search_papers", { query: "osteoarthritis", year: 2024, maxResults: 3 }))
      .toEqual(expect.objectContaining({ year: "2024", maxResults: 3 }));
    expect(parseToolArgs("search_pubmed", { query: 33782057, maxResults: 1 }))
      .toEqual(expect.objectContaining({ query: "33782057", maxResults: 1 }));
  });

  it("goes through a transform and leaves other values alone", () => {
    const args = parseToolArgs("download_with_fallback", { source: "crossref", paperId: 12345, useSciHub: false });
    expect(args.paperId).toBe("12345");
    expect(args.useSciHub).toBe(false);
  });
});
