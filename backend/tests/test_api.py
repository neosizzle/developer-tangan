import time

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.conftest import mock_github


@pytest.fixture
def client(settings, fake_llm):
    with TestClient(create_app(settings, llm=fake_llm)) as test_client:
        yield test_client


def test_static_data_replaces_mock(client):
    data = client.get("/api/static").json()
    assert {"platforms", "states", "niches", "events", "communities", "institutions", "rewards", "sample"} <= set(data)
    assert "assessments" not in data and "resources" not in data
    assert data["niches"][0]["name"] == "AI / Machine learning"


def test_frontend_is_served(client):
    response = client.get("/")
    assert response.status_code == 200 and "DeveloperTangan" in response.text


def test_analyze_validation(client):
    assert client.post("/api/analyze", data={"profiles": " ", "job": "x"}).status_code == 422
    assert client.post("/api/analyze", data={"profiles": "https://github.com/a", "job": " "}).status_code == 422
    assert client.get("/api/analyze/nope").status_code == 404


def test_analyze_flow_with_polling(client, respx_mock):
    mock_github(respx_mock)
    response = client.post(
        "/api/analyze",
        data={"profiles": "https://github.com/aisyah-dev", "job": "Junior ML engineer", "location": "all"},
        files={"resume": ("cv.txt", b"Trained pandas models and shipped a FastAPI service.", "text/plain")},
    )
    assert response.status_code == 202
    analysis_id = response.json()["id"]

    deadline = time.time() + 10
    while time.time() < deadline:
        status = client.get(f"/api/analyze/{analysis_id}").json()
        if status["status"] in ("done", "error"):
            break
        time.sleep(0.05)
    assert status["status"] == "done", status
    assert [s["state"] for s in status["stages"]] == ["done"] * 7
    assert {"title", "niche", "seniority", "skills", "projects", "resources", "jobs"} <= set(status["result"])


def test_health_reports_config(client, respx_mock):
    respx_mock.get("http://localhost:11434/api/tags").respond(json={"models": [{"name": "qwen2.5:7b-instruct"}]})
    health = client.get("/api/health").json()
    assert health["ollama"] == {"reachable": True, "model": "qwen2.5:7b-instruct", "model_pulled": True}
    assert health["serpapi_configured"] is False
