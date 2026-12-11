import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { pubmedYears } from '../../src/platforms/PubMedSearcher.js';
import { scopusYears } from '../../src/platforms/ScopusSearcher.js';
import { springerYears } from '../../src/platforms/SpringerSearcher.js';
import { OpenAlexSearcher } from '../../src/platforms/OpenAlexSearcher.js';

// Each source's year filter read through yearRange (PaperSource.ts), 0.9.2. The forms the tools take ("2020",
// "2018-2022", "2018-") give the query each source sent before. Differences from before, on purpose: spaces are
// read ("2018 - 2022" was sent with them); a range of one year goes as that year ("2020-2020", the same papers);
// what yearRange cannot read adds no filter, as for the other sources (it was sent as it was, a failed search
// or no papers). PubMed alone still reads "-2022", up to a year, as it did.
const CASES: Array<[string | undefined, string, string, string]> = [
  // year, PubMed, Scopus, Springer
  ['2020', ' AND 2020[Publication Date]', ' AND PUBYEAR = 2020', ' year:2020'],
  ['2018-2022', ' AND 2018:2022[Publication Date]', ' AND PUBYEAR > 2017 AND PUBYEAR < 2023', ' year:2018 TO 2022'],
  ['2018-', ' AND 2018:3000[Publication Date]', ' AND PUBYEAR > 2017', ' year:2018 TO *'],
  ['0999', ' AND 0999[Publication Date]', ' AND PUBYEAR = 0999', ' year:0999'],
  ['-2022', ' AND 1900:2022[Publication Date]', '', ''],
  ['2018 - 2022', ' AND 2018:2022[Publication Date]', ' AND PUBYEAR > 2017 AND PUBYEAR < 2023', ' year:2018 TO 2022'],
  [' 2020 ', ' AND 2020[Publication Date]', ' AND PUBYEAR = 2020', ' year:2020'],
  ['2020-2020', ' AND 2020[Publication Date]', ' AND PUBYEAR = 2020', ' year:2020'],
  ['recent', '', '', ''],
  ['2018-22', '', '', ''],
  ['', '', '', ''],
  [undefined, '', '', ''],
];

describe('year filters, one source after another', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(CASES)('PubMed, Scopus and Springer read %p', (year, pubmed, scopus, springer) => {
    expect(pubmedYears(year)).toBe(pubmed);
    expect(scopusYears(year)).toBe(scopus);
    expect(springerYears(year)).toBe(springer);
  });

  it.each([
    ['2020', 'from_publication_date:2020-01-01,to_publication_date:2020-12-31'],
    ['2018-2022', 'from_publication_date:2018-01-01,to_publication_date:2022-12-31'],
    ['2018-', 'from_publication_date:2018-01-01'],
    ['2018 - 2022', 'from_publication_date:2018-01-01,to_publication_date:2022-12-31'],
    ['0999', 'from_publication_date:0999-01-01,to_publication_date:0999-12-31'],
    ['-2022', undefined],
    ['recent', undefined],
  ])('OpenAlex reads %p', async (year, filter) => {
    const searcher = new OpenAlexSearcher();
    const get = jest.fn(async (..._args: any[]) => ({ data: { results: [], meta: { count: 0 } } }));
    (searcher as any).client = { get };

    await searcher.search('knee osteoarthritis', { year });

    expect((get.mock.calls[0][1] as any).params.filter).toBe(filter);
  });
});
