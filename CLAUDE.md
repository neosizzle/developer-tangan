# CLAUDE.md

Guidance for Claude Code (and humans) working in this repo.

## Product

**DeveloperTangan** ("See yourself the way employers do"): an evidence-based upskilling tool for Malaysian tech students and graduates.

1. The user pastes links to public profiles (GitHub, GitLab, Kaggle, Hugging Face, LeetCode, Codeforces, Stack Overflow, picoCTF, CTFtime, itch.io, Credly, Devpost). They can also upload a resume and add a target job (as a URL or text).
2. A local LLM rates each job requirement against evidence found in those profiles.
3. It suggests unique projects that close the gaps, plus events, courses, and live jobs that fit the user's current level.

The full spec is in `idea.txt`, and the pitch narrative is in `slide_ok.html`.

## Repo map

```
backend/       Python FastAPI service: scraping → BM25 → local LLM (Ollama via LangChain). Also serves frontend/.
frontend/      Vanilla HTML/CSS/JS SPA. No framework, no build step, no package.json.
  index.html   All 3 views + modals. Loads only api.js.
  api.js       API client. Fetches /api/static into global `DATA`, then injects app.js.
  app.js       All logic/rendering. Hash routing: #analyze, #explore, #contribute. Reads `DATA` at load time.
  explore-map.js + vendor/three-0.128.0/ + assets/   3D/2D Malaysia map, lazy-loaded by app.js.
map-demo/      Offline map generator (map.py, needs shapely) and a standalone demo. Synthetic data.
idea.txt       Product spec.
slide_ok.html  Pitch deck.
```

## Running

```bash
ollama pull qwen2.5:7b-instruct            # ~4.7 GB, one-off
cd backend
cp .env.example .env                       # then fill in SERPAPI_KEY / Kaggle token if you have them
uv sync
uv run uvicorn app.main:app --reload       # → http://localhost:8000 (app), /docs (API), /api/health
```

The frontend **needs the backend**: it loads all its data from `/api/static`. Open it through uvicorn, not with `file://` or a separate static server. Otherwise the page shows a "backend isn't reachable" banner.

Check and test:

```bash
cd backend
uv run pytest                  # no network or Ollama needed (respx + FakeLLM)
uv run ruff check . && uv run ruff format --check .
```

To try a different model without editing `.env`, run `OLLAMA_MODEL=qwen3:0.6b uv run uvicorn app.main:app`. Small models run the pipeline, but their judgements are poor.

## Backend

### Stack

- Python 3.11+, **FastAPI** + Pydantic, managed with **uv** (`backend/pyproject.toml`, `uv.lock`), **pytest** + **ruff**.
- **LLM:** local **Ollama** through **LangChain** (`langchain-ollama` `ChatOllama`, `with_structured_output(method="json_schema")`). There are no paid API keys. The default model is `qwen2.5:7b-instruct`.
- **Store:** a **SQLite** file (`backend/data/`, gitignored). Scraped documents, chunks, and analyses are keyed by analysis id and purged after `SESSION_TTL_HOURS`.
- **Retrieval:** **BM25 only**, our own implementation in `rag/bm25.py`.
  - It uses Lucene-style IDF, which stays positive. `rank_bm25`'s Okapi IDF goes negative on tiny corpora and returned nothing.
  - No embeddings.
- **Scraping:** `httpx` + `trafilatura`. Optional **Playwright** fallback (`uv sync --extra browser`, `PLAYWRIGHT_ENABLED=true`) is used only when a page yields almost no text.
- **Jobs:** **SerpAPI** Google Jobs (`engine=google_jobs`, `location=Malaysia`, `gl=my`), cached for 24 h per query.
- **Kaggle:** the official **Kaggle API** (`kaggle` 2.x). It lists public notebooks (and pulls the source of the top 3) and datasets, but has no tier or medals.
  - Without credentials, Kaggle falls back to the generic scraper.
  - Gotcha: the client calls `exit(1)` on auth failure, so `scrapers/kaggle.py` catches `SystemExit`.

### Env vars (`backend/.env`, documented in `.env.example`)

- **LLM:** `OLLAMA_HOST`, `OLLAMA_MODEL`.
- **Jobs:** `SERPAPI_KEY`, `SERPAPI_LOCATION`, `JOB_CACHE_HOURS`.
- **Kaggle:** `KAGGLE_API_TOKEN`, or the legacy pair `KAGGLE_USERNAME` + `KAGGLE_KEY`.
- **GitHub:** `GITHUB_TOKEN` (optional). Raises the limit from 60 to 5000 requests/hour; a profile costs about 18 requests.
- **Storage:** `DB_PATH`, `SESSION_TTL_HOURS`.
- **Scraping:** `PLAYWRIGHT_ENABLED`.

### Layout

```
backend/app/
  main.py        create_app(settings, llm) — lifespan wires DB, seed, httpx client, Pipeline; mounts frontend/ at /
  config.py      pydantic-settings (reads backend/.env)
  api.py         routes (below)
  pipeline.py    the 7-stage analysis + grounding rules
  schemas.py     API/result models (the result contract)
  db.py          SQLite: static_data, analyses, documents, chunks, job_cache
  seed/          static.json (formerly frontend/data.js MOCK) + seed.py
  scrapers/      base.py (Scraper protocol, Document, ScrapeError), registry.py (route by host, blocklist)
                 github, gitlab, huggingface, stackoverflow, codeforces (public JSON APIs), leetcode (unofficial GraphQL),
                 kaggle (official API), generic (any page; picoCTF/CTFtime/itch.io/Credly/Devpost/job URLs), resume (pypdf)
  rag/           chunker.py (220-word windows, 40 overlap, ids c1..cN), bm25.py
  llm/           client.py (the ONLY place that calls the LLM), schemas.py (LLM output models), prompts.py
  jobs/serpapi.py
backend/tests/   conftest.py has FakeLLM + mock_github(); tests use respx, never the network
```

### API

- `GET  /api/health`: Ollama reachability, whether the model is pulled, and which keys are configured.
- `GET  /api/static`: seeded lists (platforms, states, niches, types, sample, communities, events, contributions, institutions, rewards).
- `POST /api/analyze` (multipart): `profiles` (newline-separated URLs, max 12), `job` (text or a URL), `location` (a state, `all` or `Online`), and optional `resume` (PDF or .txt, up to 5 MB). Returns `202 {id}`. The run happens in an in-process asyncio task.
- `GET  /api/analyze/{id}`: `{status: queued|running|done|error, stage, stage_label, stages[{key,label,state}], warnings[], error, result}`. The frontend polls this every 1.5 s.

### Pipeline (`pipeline.py`)

1. **scrape.** Fetch all links concurrently, and read the job URL if one was given.
   - Blocked hosts and failed scrapes become **warnings**; the run continues.
   - A job URL that can't be read is a user-facing error ("paste the text instead").
2. **understand.** LLM → `JobUnderstanding`: title, niche, seniority (`entry|mid|senior`), and 4–6 requirements, each with `keywords`.
   - The niche is snapped to a seeded niche.
   - Duplicate requirements are removed.
3. **index.** Chunk the documents, persist them to SQLite, and build BM25.
4. **assess.** BM25 retrieves the top 5 chunks per requirement, using its name, text and keywords. Then the LLM (in batches of 3 requirements) returns a tier and citations.
5. **projects.** The LLM proposes 3 projects aimed at the gaps. The backend then:
   - drops any that duplicate an existing repo or notebook title;
   - snaps tags to real skill names.
6. **resources.** Deterministic, with **no LLM**: BM25 ranks the seeded per-niche catalog (taken from the old mock assessments) against the gap skills. Events are filtered client-side by `result.niche`.
7. **jobs.** SerpAPI query = `"{title} {state}"`. BM25 ranks the postings against the user's strong skills, then the LLM gives readiness tiers for the top 5.

### Result contract

The frontend renderers (`renderAssessment` in `app.js`) consume exactly this shape (`schemas.AssessmentResult`):

```js
{ title, niche, seniority: "entry"|"mid"|"senior",
  skills:    [{ name, tier: 1|2|3, requirement, coverage, evidence: [{ source, label, url, snippet, note }] }],
  projects:  [{ title, tags: [skillName], duration, description, steps: [string] }],
  resources: [{ title, type, description, duration }],
  jobs:      [{ title, company, location, salary, tier, description, url }] }
```

- **Skill tiers:** 3 = Strong evidence, 2 = Partial, 1 = Evidence gap.
- **Job tiers:** 3 = Ready to apply, 2 = Nearly ready, 1 = Stretch role.
- Resume evidence has `url: ""`, which the UI renders as plain text.

## Conventions

- **Frontend:**
  - Keep it vanilla JS with no build step and no framework. Use `"use strict"`.
  - App data lives in the global `DATA`, set by `api.js` before `app.js` runs.
  - If you change the result contract, update `schemas.py`, `renderAssessment`, and this file together.
- **The LLM is the decision engine, but the backend enforces grounding (`pipeline.py`):**
  - Every LLM call goes through `LLM.structured(schema, system, user)` in `llm/client.py`. It validates against the schema and retries once with the error.
  - Keep LLM schemas small and flat (they target 7B models). Clamp numbers rather than fail.
  - Evidence is built only from chunk ids that BM25 actually retrieved **for that requirement**. Unknown ids are dropped, and there is one evidence row per source document.
  - A skill with no valid citation is tier 1, "No matching evidence".
  - Never let the LLM invent URLs, companies, postings or resources.
- **Scrapers:**
  - Implement the `Scraper` protocol and register in `registry.py`.
  - Raise `ScrapeError` with a human-readable reason. Failures must never fail the whole analysis.
  - Respect rate limits; prefer official or public APIs over HTML scraping.
  - **Do not scrape LinkedIn, Indeed or JobStreet**: they are on the blocklist because their terms forbid it.
- **SerpAPI:** the free quota is small, so always go through `search_jobs` (cached). With no key or no quota, return `jobs: []` plus a warning, never fake postings.
- **Secrets:** never commit `.env`, `kaggle.json`, `access_token`, or `*.db`. These are already in `.gitignore`.
- **Python:**
  - Type hints, async I/O over the shared `httpx.AsyncClient`, ruff-clean code (line length 120).
  - Tests must not hit the network or Ollama. Use `respx_mock` and `FakeLLM`.

## Still mocked

- **Explore map:** the supply and demand numbers and the sample postings (`exploreCounts()` and related code in `app.js`).
- **Contributor flow:** auth, submissions, points, rewards and vouchers (`login()`, `reviewContribution()`, form handlers in `app.js`). Their seed data comes from `/api/static`, but all state is in-memory in the browser.
