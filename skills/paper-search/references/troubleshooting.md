# When search commands fail

| Situation                                    | What to do                                                                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Command not found                            | Install it with the user's consent, as "When only the Skill is installed" in `management-layer.md` says                                                       |
| Windows PowerShell blocks `paper-search` or `npm` (script execution policy) | Use `paper-search.cmd` and `npm.cmd` instead; do not change the execution policy |
| On Windows, `--json-args` reports `is not valid JSON` | PowerShell removed the double quotes in the argument: write the JSON to a file and pass `--json-args '@<file path>'` |
| API key or email missing                     | Tell the user three things: which key this capability needs; where to apply (the address in the error or in `paper-search doctor --format text`); after applying, run `paper-search setup <KEY>` in their own terminal to enter it, then `paper-search config test <KEY>` to confirm it works. When the desktop extension is installed and the user is at this computer, you can also run `paper-search settings <KEY>` to open the settings window for the user to fill in (when it is not installed or there is no graphical interface, it returns an error with the terminal command). Once the key is entered, rerun the original command. |
| Google Scholar returns CAPTCHA/429 or an unusual-traffic page | Scholar is a best-effort source: `0.5 RPS` by default, successful results cached, stops at once on a verification page. Wait a while, then retry with `--platform googlescholar --max-results 1`; if needed, configure an authorized `GOOGLE_SCHOLAR_PROXY_URL`. It is not in the default `--sources all` list |
| Google Scholar still unavailable, and no key wanted | Use `paper-search search "<search terms>" --sources no-key --max-results 5 --pretty` (Crossref, PubMed, Europe PMC, arXiv, OpenReview)                        |
| 429 rate limit                               | Lower `--max-results`, switch platform, or suggest configuring an optional key                                                                               |
| 0 results                                    | Broaden the keywords, use English synonyms, switch platform, or widen with `--sources`                                                                       |
| Download failed                              | Use the unified `download_with_fallback` and report each attempt; failures involving the school's access are handled by the failure classes in `browser-download.md` |

Scholar settings: `SCHOLAR_RATE_LIMIT_RPS` (default `0.5`), `SCHOLAR_MAX_RETRIES` (default `2`), `SCHOLAR_TIMEOUT_MS` (default `15000`). Only adjust them in the more conservative direction. Scholar is for finding individual papers and topping up small searches; for batch searches use PubMed, Crossref and OpenAlex. Stop at a verification page and try again after a while.

## Network and proxy

Most users set nothing. When the proxy tool (Clash and the like) runs in TUN mode, or the sites can be reached directly, `paper-search` works as it is.

- Where requests go now: the "联网方式" (connection) line of `paper-search doctor --format text`: direct, or through a proxy and where that setting comes from.
- Search, citations, journal metrics and open-access downloads use a proxy only when one is set: the `HTTPS_PROXY` / `HTTP_PROXY` environment variables (for example from a proxy tool's "copy terminal proxy command"), or `paper-search config set HTTPS_PROXY <proxy URL>`. They do not follow the system proxy setting. Hosts listed in `NO_PROXY`, and this computer's own addresses, go direct.
- Suggest setting it only when the proxy tool runs as a system proxy without TUN and searches fail with connection errors or time-outs on sites abroad. Take the address and port from the proxy tool; do not guess them. `paper-search config unset HTTPS_PROXY` removes it.
- When stderr says "本机代理 … 连不上，这次不经它联网" (the proxy on this computer cannot be reached; not used this time), the proxy tool is closed or another program's temporary proxy is gone; that run connects without it. Tell the user to start the proxy tool again or remove the setting.
- School downloads run in the download browser, which follows the system proxy or TUN, not the settings above. Only when the user wants the download browser alone to use another exit, set the desktop extension's own setting: `<backend path> config set network_proxy <proxy URL>`, where `<backend path>` is the full path after "后端" (backend) on the "PaperSearch 配置" line of `paper-search school status`.
- When school downloads keep hitting verification pages or load slowly, the exit may be the cause (publishers trust cloud-server addresses less): suggest letting publisher sites go direct, or through a home or carrier-network node, in the proxy tool's rules.

