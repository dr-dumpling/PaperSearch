# PaperSearch roadmap

Updated 2026-12-01. The main line ahead is **making batch downloads and setup easier**. What PaperSearch does today is in the [README](../README.en.md), how it works in the [architecture notes](./ARCHITECTURE.md), and what each release changed in the [changelog](../CHANGELOG.md) (in Chinese).

Features you want and problems you meet are welcome in [Issues](https://github.com/dr-dumpling/PaperSearch/issues/new/choose).

## In progress: easier batch downloads and setup

| Goal | What you get |
|---|---|
| Hundreds of papers without a break | Long batches across publishers hold up; a browser that hangs or crashes costs only the paper it was on, and files already saved stay |
| Smoother sign-in and verification | More school sign-in and verification pages covered; an expired sign-in asks you to sign in again promptly instead of waiting |
| A new computer ready in one go | Hints at every step from the browser and your school to the first paper; smoother upgrades and settings migration on Windows |
| A better progress capsule | Better-timed reminders, with no early prompt when the school sign-in page lets you through by itself; less of the browser briefly jumping to the front on Windows when it starts or changes pages; a cleaner look |

## Planned: better paper search and snippet search

First a look at how similar tools search papers and full-text snippets, then the direction: finding more, more precisely, with results that are easier to check.

## Candidates (votes welcome)

- **More ways into a school's subscriptions**: besides academic identity federations and OpenAthens, the WebVPN, EZproxy and similar access that schools provide.

## Ongoing maintenance

- Rate limits, caching and retries handled one way throughout, so a new source needs less setup of its own.
- Commands, JSON output, the bundled Skill and the documentation kept consistent; every new feature comes with automated tests and real downloads.

## Taking part

- **A download failed**: use the download failure issue template with your version, system, the DOI and what happened; `paper-search failures` shows where the run's records are and how to export them for the issue.
- **A publisher you want supported**: name the site and the DOI of an article you have access to; or add the rules yourself following [school/CONTRIBUTING.md](../school/CONTRIBUTING.md).
- **Your school cannot sign in, or is not supported yet**: use the school sign-in issue template, with the school's name and website domain, what PaperSearch replied during setup, and the publisher and DOI where it went wrong.
