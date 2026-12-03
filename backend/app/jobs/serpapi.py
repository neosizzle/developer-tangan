"""Live job postings from SerpAPI's Google Jobs engine, cached in SQLite to protect the free-tier quota.
Never fabricate postings: on any failure return no jobs plus a warning."""

import logging

import httpx

from app.config import Settings
from app.db import Database
from app.scrapers.base import clip

log = logging.getLogger(__name__)
ENDPOINT = "https://serpapi.com/search.json"


def normalize(raw: dict, default_location: str) -> dict:
    extensions = raw.get("detected_extensions") or {}
    apply = raw.get("apply_options") or []
    return {
        "title": raw.get("title", "Untitled role"),
        "company": raw.get("company_name", "Unknown company"),
        "location": raw.get("location") or default_location,
        "salary": extensions.get("salary") or "Salary not listed",
        "description": clip(raw.get("description", ""), 1500),
        "url": (apply[0].get("link") if apply else None) or raw.get("share_link") or "",
    }


async def search_jobs(
    query: str, client: httpx.AsyncClient, db: Database, settings: Settings
) -> tuple[list[dict], str | None]:
    """Return (postings, warning)."""
    if not settings.serpapi_key:
        return [], "Live jobs are off: set SERPAPI_KEY in backend/.env to see jobs that fit you."
    key = f"{query.strip().lower()}|{settings.serpapi_location.lower()}"
    cached = db.get_job_cache(key, settings.job_cache_hours * 3600)
    if cached is not None:
        log.info("Job cache hit for %r", key)
        return cached, None

    params = {
        "engine": "google_jobs",
        "q": query,
        "location": settings.serpapi_location,
        "gl": "my",
        "hl": "en",
        "api_key": settings.serpapi_key,
    }
    try:
        response = await client.get(ENDPOINT, params=params)
    except httpx.HTTPError as exc:
        return [], f"Could not reach SerpAPI: {exc.__class__.__name__}"
    if response.status_code == 401:
        return [], "SerpAPI rejected the key (check SERPAPI_KEY)."
    if response.status_code == 429:
        return [], "SerpAPI quota reached; live jobs are unavailable until it resets."
    if response.status_code != 200:
        return [], f"SerpAPI error (HTTP {response.status_code})."
    body = response.json()
    results = body.get("jobs_results") or []
    error = body.get("error") or ""
    if not results and error and "any results" not in error:  # e.g. "Your account has run out of searches."
        return [], f"SerpAPI: {error}"
    if not results:
        db.set_job_cache(key, [])
        return [], f"No live job postings found for “{query}”."
    postings = [normalize(raw, settings.serpapi_location) for raw in results]
    db.set_job_cache(key, postings)
    log.info("SerpAPI returned %d postings for %r", len(postings), query)
    return postings, None
