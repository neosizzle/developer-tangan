"""Structured outputs the LLM must return. Passed to Ollama as a JSON schema (`format`), then validated.
Keep these flat and small: a 7B model follows simple schemas far more reliably."""

from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field

# Small models sometimes answer 0 or 4; clamp rather than fail the whole call.
TierInt = Annotated[int, AfterValidator(lambda value: max(1, min(3, value)))]


class Requirement(BaseModel):
    name: str = Field(description="Short skill name, 1-4 words, e.g. 'Model deployment'")
    requirement: str = Field(description="One sentence: what the job needs for this skill")
    level: Literal["core", "specialised"]
    keywords: list[str] = Field(description="5-10 search keywords incl. tools, libraries, synonyms")


class JobUnderstanding(BaseModel):
    title: str = Field(description="Role title without seniority words, e.g. 'Machine Learning Engineer'")
    niche: str = Field(description="Exactly one of the allowed niches")
    seniority: Literal["entry", "mid", "senior"]
    requirements: list[Requirement] = Field(description="4 to 6 distinct requirements")


class Citation(BaseModel):
    chunk_id: str = Field(description="An id like 'c12' from the evidence list")
    note: str = Field(description="One sentence: how this evidence meets or falls short of the requirement")


class SkillJudgement(BaseModel):
    name: str
    tier: TierInt = Field(description="3 = strong evidence, 2 = partial evidence, 1 = no real evidence")
    coverage: str = Field(description="Very short summary, e.g. 'Covers training, not deployment'")
    citations: list[Citation] = Field(default_factory=list)


class SkillJudgements(BaseModel):
    skills: list[SkillJudgement]


class ProjectIdea(BaseModel):
    title: str
    tags: list[str] = Field(description="Skill names (from the given list) this project builds")
    duration: str = Field(description="e.g. '1–2 weeks'")
    description: str = Field(description="One or two sentences")
    steps: list[str] = Field(description="3 to 5 concrete steps")


class ProjectIdeas(BaseModel):
    projects: list[ProjectIdea]


class JobJudgement(BaseModel):
    index: int
    tier: TierInt = Field(description="3 = ready to apply, 2 = nearly ready, 1 = stretch role")


class JobJudgements(BaseModel):
    jobs: list[JobJudgement]
