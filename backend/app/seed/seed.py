"""Load static app data (formerly frontend/data.js) into SQLite.

`assessments` were the canned analysis results; they are not served. Their `resources` become the
learning-resource catalog the pipeline picks from, tagged with each assessment's niche.
"""

import json
from pathlib import Path
from typing import Any

from app.db import Database

STATIC_PATH = Path(__file__).with_name("static.json")
SERVED_KEYS = (
    "platforms",
    "states",
    "niches",
    "types",
    "sample",
    "communities",
    "events",
    "contributions",
    "institutions",
    "rewards",
)


def load_static_file() -> dict[str, Any]:
    return json.loads(STATIC_PATH.read_text(encoding="utf-8"))


def resource_catalog(data: dict[str, Any]) -> list[dict[str, Any]]:
    catalog = []
    for assessment in data.get("assessments", {}).values():
        for resource in assessment.get("resources", []):
            catalog.append({**resource, "niche": assessment["niche"]})
    return catalog


def seed(db: Database, force: bool = False) -> None:
    if db.get_static("platforms") is not None and not force:
        return
    data = load_static_file()
    for key in SERVED_KEYS:
        db.set_static(key, data[key])
    db.set_static("resources", resource_catalog(data))
