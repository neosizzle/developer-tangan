"""API and result models. The analysis result mirrors the shape the frontend renderers expect
(formerly MOCK.assessments.* in frontend/data.js), plus `seniority`.
"""

from typing import Literal

from pydantic import BaseModel, Field

Tier = Literal[1, 2, 3]
Seniority = Literal["entry", "mid", "senior"]


class Evidence(BaseModel):
    source: str
    label: str
    url: str
    snippet: str
    note: str


class Skill(BaseModel):
    name: str
    tier: Tier
    requirement: str
    coverage: str
    evidence: list[Evidence] = Field(default_factory=list)


class Project(BaseModel):
    title: str
    tags: list[str]
    duration: str
    description: str
    steps: list[str]


class Resource(BaseModel):
    title: str
    type: str
    description: str
    duration: str


class Job(BaseModel):
    title: str
    company: str
    location: str
    salary: str
    tier: Tier
    description: str
    url: str = ""


class AssessmentResult(BaseModel):
    title: str
    niche: str
    seniority: Seniority
    skills: list[Skill]
    projects: list[Project]
    resources: list[Resource]
    jobs: list[Job]


class StageStatus(BaseModel):
    key: str
    label: str
    state: Literal["pending", "running", "done"]


class AnalysisStatus(BaseModel):
    id: str
    status: Literal["queued", "running", "done", "error"]
    stage: str | None
    stage_label: str | None
    stages: list[StageStatus]
    warnings: list[str]
    error: str | None = None
    result: AssessmentResult | None = None


class AnalysisCreated(BaseModel):
    id: str
