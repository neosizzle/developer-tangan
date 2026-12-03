import httpx

from app.pipeline import AnalysisInput, Pipeline
from tests.conftest import mock_github

SERP = {
    "jobs_results": [
        {
            "title": "Frontend Developer",
            "company_name": "Web Co",
            "location": "Penang",
            "description": "React, CSS and accessibility.",
            "share_link": "https://g.co/1",
        },
        {
            "title": "Junior ML Engineer",
            "company_name": "Data Sdn Bhd",
            "location": "Kuala Lumpur",
            "description": "Python, pandas, FastAPI model serving with Docker.",
            "detected_extensions": {"salary": "RM 4K–6K a month"},
            "apply_options": [{"link": "https://apply/2"}],
        },
    ]
}


async def run(db, settings, llm, inp) -> dict:
    async with httpx.AsyncClient() as client:
        db.create_analysis("a1")
        await Pipeline(db, settings, llm, client).run("a1", inp)
    return db.get_analysis("a1")


async def test_pipeline_grounds_citations_and_builds_contract(respx_mock, db, settings, fake_llm):
    mock_github(respx_mock)
    settings.serpapi_key = "test-key"
    serp_route = respx_mock.get("https://serpapi.com/search.json").respond(json=SERP)

    row = await run(
        db,
        settings,
        fake_llm,
        AnalysisInput(
            profiles=["https://github.com/aisyah-dev", "https://www.linkedin.com/in/aisyah"],
            job="Junior ML Engineer. Python, FastAPI, Docker, Rust firmware.",
            location="Selangor",
            resume=("cv.txt", b"Built a pandas data pipeline and a FastAPI prediction service for a retail client."),
        ),
    )
    assert row["status"] == "done", row["error"]
    result = row["result"]

    assert result["niche"] == "AI / Machine learning"  # snapped to a seeded niche
    assert result["seniority"] == "entry"
    names = [s["name"] for s in result["skills"]]
    assert names == ["Python", "Model deployment", "Embedded Rust"]  # duplicate requirement removed

    by_name = {s["name"]: s for s in result["skills"]}
    python = by_name["Python"]
    assert python["tier"] == 3 and len(python["evidence"]) == 1  # bogus c999 and duplicate cite dropped
    assert (
        python["evidence"][0]["url"].startswith("https://github.com/aisyah-dev")
        or python["evidence"][0]["source"] == "Resume"
    )
    rust = by_name["Embedded Rust"]
    assert rust["tier"] == 1 and rust["evidence"] == [] and rust["coverage"] == "No matching evidence"

    titles = [p["title"] for p in result["projects"]]
    assert "ml-starter" not in titles and len(titles) == 2  # duplicate of an existing repo dropped
    rust_project = next(p for p in result["projects"] if "Rust" in p["title"])
    assert rust_project["tags"] == ["Embedded Rust"]  # tags normalised to real skill names
    assert next(p for p in result["projects"] if "Malay" in p["title"])["tags"]  # fallback to gap skills

    assert result["resources"] and all(
        set(r) == {"title", "type", "description", "duration"} for r in result["resources"]
    )

    jobs = result["jobs"]
    assert jobs[0]["company"] == "Data Sdn Bhd" and jobs[0]["tier"] == 3 and jobs[0]["url"] == "https://apply/2"
    assert jobs[0]["salary"] == "RM 4K–6K a month" and jobs[1]["salary"] == "Salary not listed"
    assert serp_route.calls.last.request.url.params["q"] == "Machine Learning Engineer Selangor"

    assert any("linkedin.com" in w for w in row["warnings"])
    assert fake_llm.calls == ["JobUnderstanding", "SkillJudgements", "ProjectIdeas", "JobJudgements"]
    assert db.get_chunks("a1")  # evidence persisted in the temporary store


async def test_job_cache_avoids_second_serpapi_call(respx_mock, db, settings, fake_llm):
    mock_github(respx_mock)
    settings.serpapi_key = "test-key"
    serp_route = respx_mock.get("https://serpapi.com/search.json").respond(json=SERP)
    inp = AnalysisInput(profiles=["https://github.com/aisyah-dev"], job="ML engineer")
    async with httpx.AsyncClient() as client:
        pipeline = Pipeline(db, settings, fake_llm, client)
        for analysis_id in ("x1", "x2"):
            db.create_analysis(analysis_id)
            await pipeline.run(analysis_id, inp)
    assert serp_route.call_count == 1
    assert db.get_analysis("x2")["result"]["jobs"]


async def test_no_serpapi_key_means_no_jobs_and_a_warning(respx_mock, db, settings, fake_llm):
    mock_github(respx_mock)
    row = await run(db, settings, fake_llm, AnalysisInput(profiles=["https://github.com/aisyah-dev"], job="ML"))
    assert row["status"] == "done"
    assert row["result"]["jobs"] == []
    assert any("SERPAPI_KEY" in w for w in row["warnings"])


async def test_failed_scrape_is_a_warning_not_a_failure(respx_mock, db, settings, fake_llm):
    respx_mock.get("https://api.github.com/users/ghost").respond(404)
    respx_mock.get("https://api.github.com/users/ghost/repos").respond(404)
    row = await run(db, settings, fake_llm, AnalysisInput(profiles=["https://github.com/ghost"], job="ML"))
    assert row["status"] == "done"
    assert all(s["tier"] == 1 for s in row["result"]["skills"])
    assert any("github.com/ghost" in w for w in row["warnings"])


async def test_blocked_job_url_is_a_user_facing_error(db, settings, fake_llm):
    row = await run(
        db,
        settings,
        fake_llm,
        AnalysisInput(profiles=["https://example.com/me"], job="https://www.linkedin.com/jobs/view/123"),
    )
    assert row["status"] == "error" and "Paste the job" in row["error"]
