import httpx
import pytest

from app.scrapers.base import ScrapeContext, ScrapeError
from app.scrapers.codeforces import CodeforcesScraper
from app.scrapers.generic import GenericScraper
from app.scrapers.github import GitHubScraper
from app.scrapers.kaggle import KaggleScraper
from app.scrapers.registry import is_blocked, scraper_for
from app.scrapers.resume import parse_resume
from tests.conftest import mock_github


@pytest.fixture
async def ctx(settings):
    async with httpx.AsyncClient() as client:
        yield ScrapeContext(client=client, settings=settings)


def test_registry_routing():
    assert scraper_for("https://github.com/someone").name == "GitHub"
    assert scraper_for("https://www.kaggle.com/someone").name == "Kaggle"
    assert scraper_for("https://huggingface.co/spaces/a/b").name == "Hugging Face"
    assert scraper_for("https://play.picoctf.org/users/x").name == "picoCTF"
    assert scraper_for("https://someone.itch.io").name == "itch.io"
    assert scraper_for("https://example.com/me").name == "Web"
    assert is_blocked("https://www.linkedin.com/in/someone")
    assert not is_blocked("https://github.com/linkedin")


async def test_github_profile(respx_mock, ctx):
    mock_github(respx_mock)
    docs = await GitHubScraper().fetch("https://github.com/aisyah-dev", ctx)
    assert [d.kind for d in docs] == ["profile", "repo"]  # fork skipped
    repo = docs[1]
    assert repo.url == "https://github.com/aisyah-dev/ml-starter"
    assert "FastAPI" in repo.text and "Dockerfile" in repo.text


async def test_github_rate_limit_is_scrape_error(respx_mock, ctx):
    respx_mock.get("https://api.github.com/users/x").respond(403)
    respx_mock.get("https://api.github.com/users/x/repos").respond(403)
    with pytest.raises(ScrapeError, match="rate limited"):
        await GitHubScraper().fetch("https://github.com/x", ctx)


async def test_codeforces(respx_mock, ctx):
    respx_mock.get("https://codeforces.com/api/user.info").respond(
        json={"status": "OK", "result": [{"handle": "h", "rating": 1500, "maxRating": 1600, "rank": "specialist"}]}
    )
    respx_mock.get("https://codeforces.com/api/user.status").respond(
        json={
            "status": "OK",
            "result": [
                {
                    "verdict": "OK",
                    "programmingLanguage": "C++17",
                    "problem": {"contestId": 1, "index": "A", "rating": 800, "tags": ["greedy", "math"]},
                },
                {"verdict": "WRONG_ANSWER", "problem": {"contestId": 1, "index": "B", "tags": ["dp"]}},
            ],
        }
    )
    docs = await CodeforcesScraper().fetch("https://codeforces.com/profile/h", ctx)
    assert "Solved 1 distinct problems" in docs[0].text and "greedy" in docs[0].text and "dp" not in docs[0].text


async def test_generic_page_and_empty_page(respx_mock, ctx):
    body = (
        "<html><title>My CTF writeups</title><body><article>"
        + "<p>Solved a heap exploitation challenge using pwntools and gdb.</p>" * 10
        + "</article></body></html>"
    )
    respx_mock.get("https://ctftime.org/team/1").respond(html=body)
    docs = await GenericScraper("CTFtime").fetch("https://ctftime.org/team/1", ctx)
    assert docs[0].title == "My CTF writeups" and "pwntools" in docs[0].text

    respx_mock.get("https://example.com/spa").respond(html="<html><body><div id=root></div></body></html>")
    with pytest.raises(ScrapeError, match="PLAYWRIGHT_ENABLED"):
        await GenericScraper().fetch("https://example.com/spa", ctx)


async def test_kaggle_without_credentials_falls_back_to_generic(respx_mock, ctx):
    respx_mock.get("https://www.kaggle.com/someone").respond(html="<html><body></body></html>")
    with pytest.raises(ScrapeError, match="could not read"):
        await KaggleScraper().fetch("https://www.kaggle.com/someone", ctx)


def test_resume_txt_and_rejects():
    doc = parse_resume("cv.txt", b"Built a FastAPI service and trained pandas models for a retail client.")
    assert doc.source == "Resume" and "FastAPI" in doc.text
    with pytest.raises(ScrapeError):
        parse_resume("cv.docx", b"whatever")
    with pytest.raises(ScrapeError):
        parse_resume("cv.txt", b"short")
