# CLAUDE.md

Guidance for Claude Code (and humans) working in this repo.

## Product

**DeveloperTangan** ("See yourself the way employers do"): an evidence-based upskilling tool for Malaysian tech students and graduates.

1. The user pastes links to public profiles (GitHub, GitLab, Kaggle, Hugging Face, LeetCode, Codeforces, Stack Overflow, picoCTF, CTFtime, itch.io, Credly, Devpost). They can also upload a resume and add a target job (as a URL or text).
2. The app rates each job requirement against evidence found in those profiles.
3. It suggests unique projects that close the gaps, plus events, courses, and other jobs that fit the user's current level.

The full spec is in `idea.txt`, and the pitch narrative is in `slide_ok.html`.

## Repo map

```
frontend/      Vanilla HTML/CSS/JS SPA. No framework, no build step, no package.json.
  index.html   All 3 views + modals. Loads data.js then app.js (globals, order matters).
  data.js      Global `const MOCK = {...}` holding ALL app data today.
  app.js       All logic/rendering. Hash routing: #analyze, #explore, #contribute.
  explore-map.js + vendor/three-0.128.0/ + assets/   3D/2D Malaysia map, lazy-loaded by app.js.
map-demo/      Offline map generator (map.py, needs shapely) and a standalone demo. Synthetic data.
backend/       PLANNED: Python FastAPI service (see below). Does not exist yet.
idea.txt       Product spec.
slide_ok.html  Pitch deck.
```

## Running (today)

Serve `frontend/` over HTTP. If you open `index.html` as a file, the lazy-loaded map scripts break.

```bash
python3 -m http.server 8000 -d frontend   # → http://localhost:8000
```

## Current state: everything is mocked

| Mock | Location | To be replaced by |
|---|---|---|
| All static lists (platforms, states, niches, types, events, communities, institutions, rewards) | `frontend/data.js` `MOCK` | `GET /api/static` (seeded SQLite) |
| Analysis result: 4 canned assessments picked by regex | `pickAssessment()` in `app.js:105` | `POST /api/analyze` + polling |
| Seniority handling: a regex lowers every tier; fake 900 ms delay | analyze submit handler in `app.js:557` | LLM job-understanding stage |
| Resume input (accepted, never read) | `index.html` analyze form | multipart upload → PDF parsing |
| Explore map supply/demand numbers, sample postings | `exploreCounts()` and related code in `app.js:186–343` | stays synthetic for now |
| Contributor auth, submissions, points, vouchers | `login()`, `reviewContribution()`, and form handlers in `app.js` | stays mocked for now |

## Planned backend: NOT YET IMPLEMENTED

This is the target design. The decisions below have been agreed; build to them unless told otherwise.

### Stack

- Python, **FastAPI** + Pydantic, managed with **uv** (`backend/pyproject.toml`), **pytest** + **ruff**.
- **LLM:** local **Ollama**. There are no paid API keys; the hackathon provides none. Default model `qwen2.5:7b-instruct`, set through env.
- **Store:** a **SQLite** file. Scraped data is temporary: rows are tagged by session and purged by TTL.
- **Retrieval:** **BM25 only** (`rank_bm25`, built in memory from the session's chunks). No embeddings.
- **Scraping:** `httpx` first, with optional **Playwright** as a fallback only when the extracted text comes back nearly empty.
- **Jobs:** **SerpAPI** Google Jobs (`engine=google_jobs`, `location=Malaysia`).
- **Kaggle:** the official **Kaggle API** (`kaggle` package), which lists a user's public notebooks and datasets. It does not return tier or medals.
- FastAPI serves `frontend/` as static files at `/`, with the API under `/api`. Both share one origin, so no CORS is needed.

### Run (once built)

```bash
ollama pull qwen2.5:7b-instruct
cd backend && uv sync
uv run uvicorn app.main:app --reload     # → http://localhost:8000, API docs at /docs
uv run pytest && uv run ruff check
```

### Env vars (`backend/.env`, see `.env.example`)

`OLLAMA_HOST`, `OLLAMA_MODEL`, `SERPAPI_KEY`, `KAGGLE_USERNAME`, `KAGGLE_KEY`, `GITHUB_TOKEN` (optional; raises GitHub's rate limit from 60 to 5000 requests/hr), `DB_PATH`, `SESSION_TTL_HOURS`, `PLAYWRIGHT_ENABLED`.

### Layout

```
backend/app/
  main.py  config.py  db.py  api.py  pipeline.py
  seed/static.json      # moved from frontend/data.js MOCK
  scrapers/             # base.py (Scraper protocol), registry.py (route by host)
                        # github, gitlab, huggingface, stackoverflow, codeforces  (public JSON APIs)
                        # leetcode (public GraphQL), kaggle (official API)
                        # generic (httpx + trafilatura → Playwright fallback), resume (pypdf), job_posting
  rag/                  # chunker.py, bm25.py (tokenizer keeps c++, c#, .net, node.js)
  llm/                  # client.py (the ONLY place that calls Ollama), schemas.py, prompts.py
  jobs/serpapi.py       # fetch + 24h cache in SQLite
backend/tests/          # respx-mocked HTTP + FakeLLM; no network or Ollama needed
```

### API

- `GET  /api/health`: reports whether Ollama is reachable, whether the model is pulled, and which keys are configured.
- `GET  /api/static`: returns the seeded lists in the same shape as `MOCK`.
- `POST /api/analyze`: takes multipart `profiles`, `job` (text or URL), `location`, and optionally `resume` (PDF). It returns `{id}`.
- `GET  /api/analyze/{id}`: returns `{status: queued|running|done|error, stage, stages[], warnings[], result?}`. The frontend polls it about every 1.5 s.

### Pipeline (`pipeline.py`)

Each stage is recorded so the frontend can show progress.

1. **Scrape.** Fetch all links concurrently, along with the resume PDF and the job URL. A failure adds a warning and the run continues.
2. **Understand the job.** The LLM extracts the title, the niche (one of the seeded niches), the seniority, and `requirements[]` (each core or specialised).
3. **Index.** Chunk the scraped text, store it in SQLite, and build a BM25 index.
4. **Assess skills.** For each requirement, the LLM expands it into keywords and BM25 returns the top-k chunks. The LLM then assigns tier 1–3 **citing chunk ids**, and the backend builds the evidence from the real chunks.
5. **Projects.** The LLM proposes 3 unique projects that target the tier 1–2 gaps. They build on the user's stack and must not duplicate their existing repos.
6. **Resources and events.** Events are filtered from SQLite by niche and state. The LLM picks resources from the seeded list.
7. **Jobs.** Query SerpAPI (through the cache), rank the results with BM25 against the user's strong skills, and have the LLM assign a readiness tier to the top 5.

### Result contract

The analysis result **must match the shape of `MOCK.assessments.*`**, so that the existing renderers in `app.js` work unchanged:

```js
{ title, niche,
  skills:    [{ name, tier: 1|2|3, requirement, coverage, evidence: [{ source, label, url, snippet, note }] }],
  projects:  [{ title, tags: [skillName], duration, description, steps: [string] }],
  resources: [{ title, type, description, duration }],
  jobs:      [{ title, company, location, salary, tier, description }] }
```

Tiers: skills use 3 = Strong evidence, 2 = Partial, 1 = Evidence gap. Jobs use 3 = Ready to apply, 2 = Nearly ready, 1 = Stretch role.

## Conventions

- **Frontend:**
  - Keep it vanilla JS with no build step and no framework.
  - Scripts are globals loaded in order. If you add `api.js`, it must come before `app.js`.
  - Use `"use strict"`.
- **The LLM is the decision engine, but it must be grounded:**
  - Every LLM call goes through `llm/client.py`, uses a Pydantic schema as the JSON `format`, and is validated, with one retry.
  - Every skill tier must cite retrieved chunk ids. Drop ids that don't exist. A skill with no valid evidence becomes tier 1.
  - Never let the LLM invent URLs, companies, or postings.
- **Scrapers:**
  - A scraper failure must never fail the whole analysis; record a warning instead.
  - Respect rate limits.
  - Prefer official or public APIs over HTML scraping.
  - **Do not scrape LinkedIn, Indeed, or JobStreet**, whose terms forbid it.
- **SerpAPI:** the free-tier quota is small. Always go through the cache. With no key or no quota, return `jobs: []` plus a warning, not fake postings.
- **Secrets:** never commit `.env`, `kaggle.json`, or `*.db`.
- **Python:** type hints, async I/O (`httpx.AsyncClient`), and ruff-clean code. Tests must not hit the network or Ollama.

## Still mocked after the backend lands

- the Explore map's supply and demand numbers and its sample postings
- contributor auth, submissions, points, rewards, and vouchers
