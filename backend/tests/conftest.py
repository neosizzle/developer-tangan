import re

import pytest

from app.config import Settings
from app.db import Database
from app.llm.schemas import (
    Citation,
    JobJudgement,
    JobJudgements,
    JobUnderstanding,
    ProjectIdea,
    ProjectIdeas,
    Requirement,
    SkillJudgement,
    SkillJudgements,
)
from app.seed.seed import seed


class FakeLLM:
    """Deterministic stand-in for Ollama. Cites the first retrieved chunk of each requirement plus a bogus id
    (which the pipeline must drop), so tests exercise the grounding rules."""

    def __init__(self):
        self.calls: list[str] = []

    async def structured(self, schema, system, user):
        self.calls.append(schema.__name__)
        if schema is JobUnderstanding:
            return JobUnderstanding(
                title="Machine Learning Engineer",
                niche="ai/machine learning",  # not exact: pipeline must snap it to a seeded niche
                seniority="entry",
                requirements=[
                    Requirement(
                        name="Python",
                        requirement="Write maintainable Python",
                        level="core",
                        keywords=["python", "pandas", "pytest"],
                    ),
                    Requirement(
                        name="Model deployment",
                        requirement="Serve a model behind an API",
                        level="core",
                        keywords=["fastapi", "docker", "api", "deploy"],
                    ),
                    Requirement(
                        name="Embedded Rust",
                        requirement="Write firmware in Rust",
                        level="specialised",
                        keywords=["rust", "embedded", "firmware"],
                    ),
                    Requirement(name="python", requirement="duplicate", level="core", keywords=["python"]),
                ],
            )
        if schema is SkillJudgements:
            skills = []
            for block in re.split(r"(?=## Requirement \d+: )", user):
                header = re.match(r"## Requirement \d+: (.+?) \(", block)
                if not header:
                    continue
                ids = re.findall(r"\[(c\d+)\]", block)
                citations = [Citation(chunk_id="c999", note="hallucinated")]
                if ids:
                    citations.insert(0, Citation(chunk_id=ids[0], note="Shows this skill."))
                    citations.append(Citation(chunk_id=ids[0], note="duplicate cite"))
                skills.append(SkillJudgement(name=header.group(1), tier=3, coverage="Covered", citations=citations))
            return SkillJudgements(skills=skills)
        if schema is ProjectIdeas:
            return ProjectIdeas(
                projects=[
                    ProjectIdea(
                        title="ml-starter", tags=["Python"], duration="1 week", description="dup", steps=["a", "b", "c"]
                    ),
                    ProjectIdea(
                        title="Rust sensor firmware with CI",
                        tags=["embedded rust", "Made Up"],
                        duration="2–3 weeks",
                        description="Firmware project.",
                        steps=["one", "two", "three"],
                    ),
                    ProjectIdea(
                        title="Malay sentiment API",
                        tags=["Nope"],
                        duration="2 weeks",
                        description="Serve a model.",
                        steps=["x", "y", "z"],
                    ),
                ]
            )
        if schema is JobJudgements:
            return JobJudgements(
                jobs=[JobJudgement(index=0, tier=3), JobJudgement(index=1, tier=1), JobJudgement(index=42, tier=3)]
            )
        raise AssertionError(f"unexpected schema {schema}")


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(
        _env_file=None,
        db_path=tmp_path / "test.db",
        serpapi_key=None,
        kaggle_api_token=None,
        kaggle_username=None,
        kaggle_key=None,
        github_token=None,
        playwright_enabled=False,
    )


@pytest.fixture
def db(settings) -> Database:
    database = Database(settings.db_path)
    seed(database)
    yield database
    database.close()


@pytest.fixture
def fake_llm() -> FakeLLM:
    return FakeLLM()


def mock_github(respx_mock, user: str = "aisyah-dev") -> None:
    api = "https://api.github.com"
    respx_mock.get(f"{api}/users/{user}").respond(
        json={
            "login": user,
            "name": "Aisyah",
            "bio": "ML student",
            "public_repos": 2,
            "followers": 3,
            "html_url": f"https://github.com/{user}",
        }
    )
    respx_mock.get(f"{api}/users/{user}/repos").respond(
        json=[
            {
                "name": "ml-starter",
                "full_name": f"{user}/ml-starter",
                "html_url": f"https://github.com/{user}/ml-starter",
                "description": "Pandas feature engineering and pytest suite",
                "language": "Python",
                "topics": ["pandas"],
                "stargazers_count": 5,
                "pushed_at": "2026-10-01",
                "fork": False,
            },
            {"name": "forked", "full_name": f"{user}/forked", "html_url": "x", "fork": True},
        ]
    )
    respx_mock.get(f"{api}/repos/{user}/ml-starter/languages").respond(json={"Python": 1000, "Dockerfile": 20})
    respx_mock.get(f"{api}/repos/{user}/ml-starter/readme").respond(
        text="# ml-starter\nTyped Python functions with pandas transformations. Tested with pytest. "
        "A FastAPI endpoint serves predictions from a Docker container."
    )
