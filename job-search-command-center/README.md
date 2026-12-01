# Job Search Command Center

A web app that does the legwork of job hunting and hands you a **finished application to review in 2–3 minutes**. It searches, tailors your resume and cover letter, drafts form answers, and tracks everything. **You press Submit.**

> Built for the ILMUCode hackathon (Build Week, 1–8 December 2026).

## The loop

1. **Set up once**: upload a resume, optionally set filters.
2. **Search**: pulls postings from public job APIs.
3. **Shortlist**: cards with a match score and the reason. One click: *Interested* / *Not interested*.
4. **Prepare**: tailored resume, cover letter and form answers for each *Interested* job.
5. **Review**: *Approve*, *Request changes* (with a note), or *Cancel*, repeated until happy. Every version is kept.
6. **Submit**: an application sheet with copy buttons and a link to the real form. You submit it yourself.
7. **Track**: approved applications are logged with links, date and stage.

## Principles

- **Nothing is sent without explicit approval.** There is no auto-submit anywhere.
- **Never invent facts.** Generated text may only use facts from the profile, saved stories and answers you gave. Keywords are added only where they truthfully apply, and every change is shown as a diff with its source.
- **Show what it learned**, and let you edit or delete any of it.
- **Minimal data.** Single user, stored locally in one JSON file you can delete from the UI. No sensitive categories are collected.

## Feature status

| # | Feature | Level built | Status |
|---|---------|-------------|--------|
| 1 | Resume upload and profile (PDF/DOCX) | Parse, check and correct | ✅ |
| 2 | Automated job search with filters | Remotive, Arbeitnow, The Muse + offline sample feed | ✅ |
| 3 | Shortlist with match score | Explainable deterministic score, one-click decisions, keyboard shortcuts | ✅ |
| 4 | Tailored resume + diff + PDF/DOCX export | Deterministic tailoring, optional guarded AI summary | ✅ |
| 5 | Tailored cover letter | Grounded template, optional guarded AI letter, PDF/DOCX/copy | ✅ |
| 6 | Review and revise loop with version history | Approve / Request changes / Cancel, every version and note kept | ✅ |
| 7 | Application form assistance | Basic: application sheet, copy buttons, link to the form | ✅ |
| 8 | Learning memory | Basic: Q&A bank, stories, style rules, plus a "What I've learned" page to edit or delete | ✅ |
| 9 | Application tracking + CSV export | Auto-logged on approval, one-click stage, reply, notes, days idle, table + board, CSV | ✅ |

Each feature lands as one commit (see `git log`).

## Tech

- **Backend**: Node.js 20+, Express, plain JSON file store (`data/store.json`, git-ignored).
- **Frontend**: dependency-free ES modules, no build step. Light and dark themes.
- **Parsing / export**: `pdfjs-dist`, `mammoth` (DOCX in), `pdfkit` and `docx` (out).
- **AI**: any OpenAI-compatible chat endpoint, set by environment variables (see below). Without one, the app uses a deterministic rule-based fallback so the whole loop still works offline. It is stricter, not smarter.

## Run it

```bash
cd job-search-command-center
npm install
npm start          # http://localhost:3000
npm test
```

Optional configuration (environment variables):

| Variable | Purpose |
|---|---|
| `PORT` | Port to listen on (default 3000) |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | OpenAI-compatible endpoint for generation. Leave unset for the offline fallback. |
| `JSC_STORE` | Path of the JSON store (default `data/store.json`) |

## Demo data

No real personal data is used in this repo. `samples/sample_resume.pdf` is a fictional resume ("Alex Sample") for demos, tests and screenshots. Real resumes are only used privately and are never committed (`data/` is git-ignored).

## Job sources

Public APIs and feeds only, no scraping: Remotive, Arbeitnow and The Muse, plus a bundled fictional sample feed. Terms to respect are noted at the top of `server/jobs/sources.js` (attribution and link-back, no heavy polling). A source that is down is reported in the UI and never breaks the search.

**Not yet verified against the live APIs.** The development sandbox could not reach them, so the adapters are tested against fixtures that follow each API's documented response format. Run one real search before the demo and check the source status line under the Search button.

## Open questions for the organizers

- Must the AI features *inside* the product use ILMU models? The AI layer is a single adapter (`server/llm.js`), so switching is a config change.

## Out of scope

Fully automatic submission, remembering *Not interested* jobs across searches, and multiple users.

## How the match score works

Scores are computed by rules, not by an AI, so each one can be explained (`server/match.js`): 45% skills overlap, 25% title fit, 20% seniority fit and 10% years of experience. A keyword counts as "yours" only if it appears somewhere in your profile, and anything the posting asks for that your profile lacks is shown as **Missing**. That list is also what the tailoring step is not allowed to add.

## How tailoring stays truthful

`server/tailor.js` follows three rules:

1. **Deterministic first.** It reorders your skills and bullets so what the job asks for comes first, and adds one "Strengths include…" line to the summary. Every added word comes from your own profile (or is directly implied, e.g. A/B testing → experimentation) and carries a "Source" tooltip. Your roles, dates, numbers and bullet wording are never changed.
2. **Skills you lack are never added.** They stay in the **Missing** list (e.g. dbt) and are not highlighted as matches.
3. **AI is optional and fenced in.** If an LLM is configured it may rewrite the summary only. The result must pass `findInventions()`: no vocabulary skill, number or employer that is absent from the profile. If it fails, the safe version is used and the review screen says so.
