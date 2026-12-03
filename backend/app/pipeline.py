"""The analysis pipeline: scrape → understand job → index → assess (BM25 + LLM, cited) → projects →
resources → jobs. Each stage is written to the analyses table so the frontend can poll progress.

Grounding rules enforced here (not trusted to the LLM):
- a skill's evidence is built only from chunk ids that BM25 actually retrieved for that requirement;
- a skill with no valid citation is tier 1;
- jobs come only from SerpAPI results; resources only from the seeded catalog.
"""

import asyncio
import difflib
import logging
import re
from dataclasses import dataclass, field

import httpx

from app.config import Settings
from app.db import Database
from app.jobs.serpapi import search_jobs
from app.llm import prompts
from app.llm.client import LLM, LLMError
from app.llm.schemas import JobJudgements, JobUnderstanding, ProjectIdeas, Requirement, SkillJudgements
from app.rag.bm25 import BM25Index, tokenize
from app.rag.chunker import Chunk, chunk_document
from app.schemas import AssessmentResult, Evidence, Job, Project, Resource, Skill
from app.scrapers.base import Document, ScrapeContext, ScrapeError, clip, host_of
from app.scrapers.generic import fetch_page
from app.scrapers.registry import is_blocked, scraper_for
from app.scrapers.resume import parse_resume

log = logging.getLogger(__name__)

STAGES: list[tuple[str, str]] = [
    ("scrape", "Fetching your public profiles…"),
    ("understand", "Reading the job requirements…"),
    ("index", "Indexing your evidence…"),
    ("assess", "Matching evidence to each requirement…"),
    ("projects", "Designing projects for your gaps…"),
    ("resources", "Picking learning resources…"),
    ("jobs", "Finding jobs that fit you today…"),
]
STAGE_LABELS = dict(STAGES)

TOP_K_CHUNKS = 5
ASSESS_BATCH = 3
CHUNK_PROMPT_CHARS = 700
MAX_JOBS = 5
PROJECT_KINDS = {"repo", "notebook", "model", "dataset", "space"}
URL_RE = re.compile(r"^https?://\S+$")


class AnalysisError(Exception):
    """User-facing failure that stops the analysis (e.g. the job posting cannot be read)."""


@dataclass
class AnalysisInput:
    profiles: list[str]
    job: str
    location: str = "all"
    resume: tuple[str, bytes] | None = None


@dataclass
class RunState:
    analysis_id: str
    warnings: list[str] = field(default_factory=list)


def best_snippet(text: str, query_tokens: set[str], limit: int = 240) -> str:
    body = text.split(": ", 1)[1] if text.startswith("[") and ": " in text else text
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", body) if len(s.strip()) > 20]
    if not sentences:
        return clip(body, limit)
    best = max(sentences, key=lambda s: len(query_tokens & set(tokenize(s))))
    return clip(best, limit)


def closest(value: str, options: list[str]) -> str:
    lowered = {option.lower(): option for option in options}
    if value.lower() in lowered:
        return lowered[value.lower()]
    match = difflib.get_close_matches(value.lower(), list(lowered), n=1, cutoff=0)
    return lowered[match[0]] if match else options[0]


def _norm(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", value.lower()).strip()


class Pipeline:
    def __init__(self, db: Database, settings: Settings, llm: LLM, client: httpx.AsyncClient):
        self.db = db
        self.settings = settings
        self.llm = llm
        self.client = client

    # ---- orchestration -------------------------------------------------------------------------

    async def run(self, analysis_id: str, inp: AnalysisInput) -> None:
        state = RunState(analysis_id)
        try:
            result = await self._run(state, inp)
            self.db.update_analysis(
                analysis_id, status="done", stage=None, result=result.model_dump(), warnings=state.warnings
            )
        except (AnalysisError, LLMError) as exc:
            self.db.update_analysis(analysis_id, status="error", error=str(exc), warnings=state.warnings)
        except Exception as exc:
            log.exception("Analysis %s failed", analysis_id)
            self.db.update_analysis(
                analysis_id, status="error", error=f"Unexpected error: {exc}", warnings=state.warnings
            )

    def _stage(self, state: RunState, key: str) -> None:
        log.info("[%s] %s", state.analysis_id[:8], key)
        self.db.update_analysis(state.analysis_id, status="running", stage=key, warnings=state.warnings)

    async def _run(self, state: RunState, inp: AnalysisInput) -> AssessmentResult:
        self._stage(state, "scrape")
        docs, job_text = await asyncio.gather(self.scrape(state, inp), self.read_job(inp.job))

        self._stage(state, "understand")
        job = await self.understand(job_text)

        self._stage(state, "index")
        chunks = self.index(state, docs)
        bm25 = BM25Index(chunks, [chunk.text for chunk in chunks])

        self._stage(state, "assess")
        skills = await self.assess(job, bm25)

        self._stage(state, "projects")
        projects = await self.projects(job, skills, docs)

        self._stage(state, "resources")
        resources = self.resources(job.niche, skills)

        self._stage(state, "jobs")
        jobs = await self.jobs(state, job, skills, inp.location)

        return AssessmentResult(
            title=job.title,
            niche=job.niche,
            seniority=job.seniority,
            skills=skills,
            projects=projects,
            resources=resources,
            jobs=jobs,
        )

    # ---- 1. scrape -----------------------------------------------------------------------------

    async def scrape(self, state: RunState, inp: AnalysisInput) -> list[Document]:
        urls = list(dict.fromkeys(line.strip() for line in inp.profiles if line.strip()))
        allowed = []
        for url in urls:
            if not URL_RE.match(url):
                state.warnings.append(f"Skipped “{clip(url, 60)}”: not a link.")
            elif is_blocked(url):
                state.warnings.append(f"Skipped {host_of(url)}: that site does not allow scraping.")
            else:
                allowed.append(url)

        ctx = ScrapeContext(client=self.client, settings=self.settings)
        results = await asyncio.gather(*(scraper_for(url).fetch(url, ctx) for url in allowed), return_exceptions=True)
        docs: list[Document] = []
        for url, result in zip(allowed, results, strict=True):
            if isinstance(result, BaseException):
                reason = str(result) if isinstance(result, ScrapeError) else result.__class__.__name__
                log.warning("Scrape failed for %s: %r", url, result)
                state.warnings.append(f"Couldn't read {url}: {reason}")
            else:
                docs.extend(result)

        if inp.resume:
            try:
                docs.append(parse_resume(*inp.resume))
            except ScrapeError as exc:
                state.warnings.append(f"Resume: {exc}")

        if not docs:
            state.warnings.append("No evidence could be collected, so every requirement shows as a gap.")
        return docs

    async def read_job(self, job: str) -> str:
        job = job.strip()
        if not URL_RE.match(job):
            return clip(job, 8000)
        if is_blocked(job):
            raise AnalysisError(
                f"{host_of(job)} does not allow scraping. Paste the job's requirements as text instead."
            )
        try:
            title, text = await fetch_page(job, ScrapeContext(client=self.client, settings=self.settings))
        except (ScrapeError, httpx.HTTPError) as exc:
            raise AnalysisError(f"Couldn't read the job posting ({exc}). Paste its text instead.") from exc
        if len(text) < 100:
            raise AnalysisError("The job posting page had no readable text. Paste its requirements instead.")
        return clip(f"{title}\n{text}", 8000)

    # ---- 2. understand -------------------------------------------------------------------------

    async def understand(self, job_text: str) -> JobUnderstanding:
        niches = [niche["name"] for niche in self.db.get_static("niches") or []]
        job = await self.llm.structured(
            JobUnderstanding,
            prompts.UNDERSTAND_SYSTEM.format(niches="; ".join(niches)),
            prompts.UNDERSTAND_USER.format(job=job_text),
        )
        if niches:
            job.niche = closest(job.niche, niches)
        seen: set[str] = set()
        requirements: list[Requirement] = []
        for requirement in job.requirements:
            if requirement.name.strip() and _norm(requirement.name) not in seen:
                seen.add(_norm(requirement.name))
                requirements.append(requirement)
        if not requirements:
            raise LLMError("The model could not extract any requirements from the job.")
        job.requirements = requirements[:6]
        return job

    # ---- 3. index ------------------------------------------------------------------------------

    def index(self, state: RunState, docs: list[Document]) -> list[Chunk]:
        chunks: list[Chunk] = []
        for doc in docs:
            doc_id = self.db.add_document(state.analysis_id, doc.source, doc.kind, doc.url, doc.title, doc.text)
            chunks.extend(chunk_document(doc_id, doc.source, doc.url, doc.title, doc.text, len(chunks) + 1))
        self.db.add_chunks(state.analysis_id, [chunk.__dict__ for chunk in chunks])
        return chunks

    # ---- 4. assess -----------------------------------------------------------------------------

    async def assess(self, job: JobUnderstanding, bm25: BM25Index[Chunk]) -> list[Skill]:
        retrieved: list[list[Chunk]] = []
        for requirement in job.requirements:
            query = [requirement.name, requirement.requirement, *requirement.keywords]
            retrieved.append([chunk for chunk, _ in bm25.search(query, k=TOP_K_CHUNKS)])

        skills: list[Skill] = []
        for start in range(0, len(job.requirements), ASSESS_BATCH):
            batch = list(
                zip(
                    job.requirements[start : start + ASSESS_BATCH], retrieved[start : start + ASSESS_BATCH], strict=True
                )
            )
            skills.extend(await self._assess_batch(job, batch))
        return skills

    async def _assess_batch(self, job: JobUnderstanding, batch: list[tuple[Requirement, list[Chunk]]]) -> list[Skill]:
        blocks = []
        for number, (requirement, chunks) in enumerate(batch, 1):
            evidence = (
                "\n".join(f"[{c.id}] {clip(c.text, CHUNK_PROMPT_CHARS)}" for c in chunks) or "(no evidence found)"
            )
            blocks.append(
                f"## Requirement {number}: {requirement.name} ({requirement.level})\n"
                f"{requirement.requirement}\nEvidence chunks:\n{evidence}"
            )
        judgements = await self.llm.structured(
            SkillJudgements,
            prompts.ASSESS_SYSTEM.format(seniority_bar=prompts.SENIORITY_BAR[job.seniority]),
            prompts.ASSESS_USER.format(blocks="\n\n".join(blocks)),
        )
        by_name = {_norm(j.name): j for j in judgements.skills}

        skills = []
        for position, (requirement, chunks) in enumerate(batch):
            judgement = by_name.get(_norm(requirement.name))
            if judgement is None and position < len(judgements.skills):
                judgement = judgements.skills[position]
            allowed = {chunk.id: chunk for chunk in chunks}
            query_tokens = set(tokenize(" ".join([requirement.name, *requirement.keywords])))
            evidence: list[Evidence] = []
            cited_docs: set[int] = set()
            for citation in judgement.citations if judgement else []:
                chunk = allowed.pop(citation.chunk_id.strip().strip("[]"), None)  # pop: no duplicate cites
                if chunk and chunk.doc_id not in cited_docs:  # one evidence row per source document
                    cited_docs.add(chunk.doc_id)
                    evidence.append(
                        Evidence(
                            source=chunk.source,
                            label=chunk.title,
                            url=chunk.url,
                            snippet=best_snippet(chunk.text, query_tokens),
                            note=citation.note,
                        )
                    )
            if evidence and judgement:
                tier, coverage = judgement.tier, judgement.coverage
            else:
                tier, coverage = 1, "No matching evidence"
            skills.append(
                Skill(
                    name=requirement.name,
                    tier=tier,
                    requirement=requirement.requirement,
                    coverage=coverage,
                    evidence=evidence,
                )
            )
        return skills

    # ---- 5. projects ---------------------------------------------------------------------------

    async def projects(self, job: JobUnderstanding, skills: list[Skill], docs: list[Document]) -> list[Project]:
        existing = [doc.title for doc in docs if doc.kind in PROJECT_KINDS]
        stack_text = " ".join(doc.text[:400] for doc in docs if doc.kind in PROJECT_KINDS)
        stack = sorted({m.group(1) for m in re.finditer(r"Languages?: ([^.\n]+)", stack_text)})
        ideas = await self.llm.structured(
            ProjectIdeas,
            prompts.PROJECTS_SYSTEM.format(seniority=job.seniority),
            prompts.PROJECTS_USER.format(
                title=job.title,
                niche=job.niche,
                seniority=job.seniority,
                skills="\n".join(f"- {s.name}: {s.tier}" for s in skills),
                existing=", ".join(existing[:40]) or "none found",
                stack="; ".join(stack)[:400] or "unknown",
            ),
        )
        skill_names = {_norm(s.name): s.name for s in skills}
        gaps = [s.name for s in skills if s.tier < 3] or [s.name for s in skills]
        existing_norm = [_norm(title) for title in existing]
        projects: list[Project] = []
        for idea in ideas.projects:
            title_norm = _norm(idea.title)
            if any(difflib.SequenceMatcher(None, title_norm, other).ratio() > 0.85 for other in existing_norm):
                continue  # duplicates something the candidate already built
            tags = list(dict.fromkeys(skill_names[_norm(t)] for t in idea.tags if _norm(t) in skill_names))
            projects.append(
                Project(
                    title=idea.title,
                    tags=tags or gaps[:2],
                    duration=idea.duration,
                    description=idea.description,
                    steps=[step for step in idea.steps if step.strip()][:5],
                )
            )
        return projects[:3]

    # ---- 6. resources --------------------------------------------------------------------------

    def resources(self, niche: str, skills: list[Skill]) -> list[Resource]:
        catalog = self.db.get_static("resources") or []
        in_niche = [item for item in catalog if item.get("niche") == niche]
        pool = in_niche if len(in_niche) >= 2 else catalog
        gaps = " ".join(s.name + " " + s.requirement for s in skills if s.tier < 3) or niche
        ranked = [
            item for item, _ in BM25Index(pool, [f"{r['title']} {r['description']}" for r in pool]).search(gaps, k=3)
        ]
        for item in pool:  # top up with unranked niche resources
            if len(ranked) >= 3:
                break
            if item not in ranked:
                ranked.append(item)
        return [Resource(**{k: item[k] for k in ("title", "type", "description", "duration")}) for item in ranked]

    # ---- 7. jobs -------------------------------------------------------------------------------

    async def jobs(self, state: RunState, job: JobUnderstanding, skills: list[Skill], location: str) -> list[Job]:
        query = job.title
        if location and location not in ("all", "Online"):
            query = f"{query} {location}"
        postings, warning = await search_jobs(query, self.client, self.db, self.settings)
        if warning:
            state.warnings.append(warning)
        if not postings:
            return []

        strengths = [s for s in skills if s.tier >= 2] or skills
        profile_query = " ".join(f"{s.name} {s.requirement}" for s in strengths) + f" {job.niche}"
        index = BM25Index(postings, [f"{p['title']} {p['title']} {p['description']}" for p in postings])
        top = [p for p, _ in index.search(profile_query, k=MAX_JOBS)]
        top += [p for p in postings if p not in top][: MAX_JOBS - len(top)]

        judgements = await self.llm.structured(
            JobJudgements,
            prompts.JOBS_SYSTEM,
            prompts.JOBS_USER.format(
                skills="\n".join(f"- {s.name}: {s.tier}" for s in skills),
                postings="\n\n".join(
                    f"[{i}] {p['title']} at {p['company']}\n{clip(p['description'], 900)}" for i, p in enumerate(top)
                ),
            ),
        )
        tiers = {j.index: j.tier for j in judgements.jobs if 0 <= j.index < len(top)}
        jobs = [Job(**posting, tier=tiers.get(i, 1)) for i, posting in enumerate(top)]
        return sorted(jobs, key=lambda j: j.tier, reverse=True)
