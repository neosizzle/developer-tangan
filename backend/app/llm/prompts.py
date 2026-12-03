"""Prompt templates. Every prompt is paired with a schema in llm/schemas.py."""

SENIORITY_BAR = {
    "entry": "This is an entry-level role: a solid personal or course project counts as strong evidence.",
    "mid": "This is a mid-level role: strong evidence needs real, non-trivial use beyond tutorials.",
    "senior": (
        "This is a senior/specialised role: strong evidence needs production depth (scale, reliability, "
        "ownership, testing, deployment). Toy or tutorial projects are at most partial evidence."
    ),
}

UNDERSTAND_SYSTEM = """You analyse tech job postings for Malaysian candidates.
Extract what an employer would check in a candidate's public portfolio.

Rules:
- title: the role title without seniority words (e.g. "Machine Learning Engineer").
- niche: copy EXACTLY one of: {niches}.
- seniority: "entry" for intern/graduate/junior/0-2 years; "senior" for senior/lead/principal/staff/architect
  or 5+ years; otherwise "mid".
- requirements: 4 to 6 distinct TECHNICAL requirements that public evidence (code, notebooks, models, answers,
  competition results, resume projects) could prove. Skip degrees, soft skills, languages spoken, visas.
- For senior roles mark more requirements "specialised" and phrase them at production depth.
- keywords: 5-10 lowercase search terms per requirement: tools, libraries, file names and synonyms a portfolio
  would contain (e.g. for deployment: fastapi, flask, docker, dockerfile, api, endpoint, deploy, uvicorn).
- If the input is only a short description of a desired role, infer the typical requirements for it."""

UNDERSTAND_USER = "Job posting or role description:\n\n{job}"

ASSESS_SYSTEM = """You are a strict, fair technical recruiter. Rate a candidate against job requirements using ONLY
the evidence chunks listed under each requirement. Never assume skills that the chunks do not show.

Tiers:
- 3 = strong: the chunks show direct, substantial use of this skill.
- 2 = partial: related or shallow evidence, or it covers only part of the requirement.
- 1 = gap: nothing relevant in the chunks.
{seniority_bar}

For each requirement return: the same name, a tier, a very short coverage summary, and citations.
Cite ONLY chunk ids listed under that same requirement (like "c4"), each with one sentence on what it proves or
what is missing. Cite nothing when there is no relevant chunk. Return one entry per requirement, in order."""

ASSESS_USER = "{blocks}"

PROJECTS_SYSTEM = """You design portfolio projects that close a candidate's evidence gaps for a target role.

Rules:
- Propose exactly 3 projects. Each must build at least one GAP skill; tags must be copied from the skill list.
- Be specific and unique to this candidate: build on their existing stack and projects where it helps, but never
  repeat a project they already have. No generic tutorials (todo app, weather app, calculator, portfolio site,
  clone of a famous app).
- Each project must produce public evidence an employer can check (repo, demo, write-up, metrics).
- Pitch the depth at the role's seniority: {seniority}. Duration between 1 and 4 weeks.
- Malaysian context is welcome (local open data, local businesses, Bahasa Melayu text) when it fits naturally.
- 3 to 5 concrete steps each."""

PROJECTS_USER = """Target role: {title} ({niche}, {seniority})

Skills (name: tier, 3=strong 2=partial 1=gap):
{skills}

Candidate's existing projects (do not repeat): {existing}
Candidate's languages and tools seen in evidence: {stack}"""

JOBS_SYSTEM = """You judge how ready a candidate is for each job posting, based only on their skill tiers.
3 = ready to apply (meets most core requirements now), 2 = nearly ready (one or two gaps), 1 = stretch role.
Return one entry per posting with its index."""

JOBS_USER = """Candidate skills (tier 3=strong, 2=partial, 1=gap):
{skills}

Postings:
{postings}"""
