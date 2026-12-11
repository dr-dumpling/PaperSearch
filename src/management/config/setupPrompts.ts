/** What `paper-search setup` asks by default, in this order: the keys most worth having, each with why. */
import type { ConfigKey } from "../../config/ConfigService.js";

export interface SetupPrompt {
  key: ConfigKey;
  label: string;
  secret: boolean;
}

export const DEFAULT_SETUP_PROMPTS: SetupPrompt[] = [
  {
    key: "OPENALEX_API_KEY",
    label: "OpenAlex API key, recommended: free, ten times the daily searches, citing papers and references",
    secret: true,
  },
  {
    key: "PAPER_SEARCH_UNPAYWALL_EMAIL",
    label: "Unpaywall email, recommended for open-access DOI lookup",
    secret: false,
  },
  {
    key: "CROSSREF_MAILTO",
    label: "Crossref contact email, recommended for polite API access",
    secret: false,
  },
  {
    key: "CORE_API_KEY",
    label: "CORE API key, optional but recommended for stable CORE access",
    secret: true,
  },
  {
    key: "EASYSCHOLAR_KEY",
    label: "EasyScholar SecretKey, required for journal metrics (IF/JCR/CAS)",
    secret: true,
  },
  {
    key: "SCIVERSE_API_TOKEN",
    label: "Sciverse API token, recommended: full-text snippets in every field",
    secret: true,
  },
  {
    key: "SEMANTIC_SCHOLAR_API_KEY",
    label: "Semantic Scholar API key, optional: more full-text snippets in every field (applications are reviewed)",
    secret: true,
  },
  {
    key: "PAPER_SEARCH_SCHOOL_ENABLED",
    label:
      "School subscription downloads switch, set by paper-search school install; enter true only once it is installed",
    secret: false,
  },
];
