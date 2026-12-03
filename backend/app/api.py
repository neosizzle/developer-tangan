import asyncio
import uuid

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from app.llm.client import ollama_status
from app.pipeline import STAGE_LABELS, STAGES, AnalysisInput
from app.schemas import AnalysisCreated, AnalysisStatus, StageStatus

router = APIRouter(prefix="/api")
MAX_RESUME_BYTES = 5 * 1024 * 1024
MAX_PROFILES = 12


@router.get("/health")
async def health(request: Request) -> dict:
    settings = request.app.state.settings
    return {
        "ollama": await ollama_status(settings),
        "serpapi_configured": bool(settings.serpapi_key),
        "kaggle_configured": settings.kaggle_configured,
        "github_token_configured": bool(settings.github_token),
        "playwright_enabled": settings.playwright_enabled,
    }


@router.get("/static")
async def static_data(request: Request) -> dict:
    """Seeded app data in the same shape the frontend used as MOCK (minus canned assessments)."""
    data = request.app.state.db.all_static()
    data.pop("resources", None)  # internal catalog for the pipeline
    return data


@router.post("/analyze", status_code=202, response_model=AnalysisCreated)
async def analyze(
    request: Request,
    profiles: str = Form(...),
    job: str = Form(...),
    location: str = Form("all"),
    resume: UploadFile | None = File(None),
) -> AnalysisCreated:
    lines = [line.strip() for line in profiles.splitlines() if line.strip()]
    if not lines:
        raise HTTPException(422, "Add at least one public profile link.")
    if len(lines) > MAX_PROFILES:
        raise HTTPException(422, f"Add at most {MAX_PROFILES} profile links.")
    if not job.strip():
        raise HTTPException(422, "Add a target job or a short description of the role.")

    resume_payload = None
    if resume is not None and resume.filename:
        data = await resume.read(MAX_RESUME_BYTES + 1)
        if len(data) > MAX_RESUME_BYTES:
            raise HTTPException(413, "Resume must be 5 MB or smaller.")
        resume_payload = (resume.filename, data)

    state = request.app.state
    state.db.purge_expired(state.settings.session_ttl_hours)
    analysis_id = uuid.uuid4().hex
    state.db.create_analysis(analysis_id)
    task = asyncio.create_task(state.pipeline.run(analysis_id, AnalysisInput(lines, job, location, resume_payload)))
    state.tasks.add(task)  # keep a reference so the task is not garbage-collected
    task.add_done_callback(state.tasks.discard)
    return AnalysisCreated(id=analysis_id)


@router.get("/analyze/{analysis_id}", response_model=AnalysisStatus)
async def analysis_status(analysis_id: str, request: Request) -> AnalysisStatus:
    row = request.app.state.db.get_analysis(analysis_id)
    if row is None:
        raise HTTPException(404, "Analysis not found or expired.")
    keys = [key for key, _ in STAGES]
    current = keys.index(row["stage"]) if row["stage"] in keys else (len(keys) if row["status"] == "done" else -1)
    stages = [
        StageStatus(
            key=key,
            label=label,
            state="done" if i < current else "running" if i == current and row["status"] == "running" else "pending",
        )
        for i, (key, label) in enumerate(STAGES)
    ]
    return AnalysisStatus(
        id=analysis_id,
        status=row["status"],
        stage=row["stage"],
        stage_label=STAGE_LABELS.get(row["stage"]) if row["stage"] else None,
        stages=stages,
        warnings=row["warnings"],
        error=row["error"],
        result=row["result"],
    )
