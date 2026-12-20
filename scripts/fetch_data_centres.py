#!/usr/bin/env python3
"""Fetch and parse England's Data Centre Map and Tracker CSV into GeoJSON."""

import csv
import io
import json
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

CSV_URL = "https://www.datacentremap.co.uk/england/data/england-data-centres.csv"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "data" / "england-data-centres.geojson"


def parse_number(value: str):
    if value is None:
        return None
    text = value.strip()
    if not text:
        return None
    try:
        num = float(text)
        return int(num) if num.is_integer() else num
    except ValueError:
        return text


def main() -> None:
    req = urllib.request.Request(
        CSV_URL,
        headers={"User-Agent": "heritage-constraints-screener/1.0"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw_bytes = resp.read()

    text = raw_bytes.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))

    features = []
    for row in reader:
        lat_raw = (row.get("lat") or "").strip()
        lon_raw = (row.get("lon") or "").strip()
        if not lat_raw or not lon_raw:
            continue
        try:
            lat = float(lat_raw)
            lon = float(lon_raw)
        except ValueError:
            continue

        features.append(
            {
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [lon, lat],
                },
                "properties": {
                    "id": (row.get("id") or "").strip(),
                    "name": (row.get("name") or "").strip(),
                    "stage": (row.get("stage") or "").strip(),
                    "capacity_mw": parse_number(row.get("capacity_mw")),
                    "developer": (row.get("developer") or "").strip(),
                    "council": (row.get("council") or "").strip(),
                    "place": (row.get("place") or "").strip(),
                    "position": (row.get("position") or "").strip(),
                    "planning_ref": (row.get("planning_ref") or "").strip(),
                    "permanent_jobs_claimed": parse_number(row.get("permanent_jobs_claimed")),
                    "formal_objections": parse_number(row.get("formal_objections")),
                    "support_comments": parse_number(row.get("support_comments")),
                    "petition_signatures": parse_number(row.get("petition_signatures")),
                    "page": (row.get("page") or "").strip(),
                },
            }
        )

    accessed_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    geojson = {
        "type": "FeatureCollection",
        "metadata": {
            "source": "England’s Data Centre Map and Tracker",
            "sourceUrl": CSV_URL,
            "accessed": accessed_date,
            "count": len(features),
        },
        "features": features,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(geojson, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(features)} data centre features to {OUTPUT_PATH} (accessed {accessed_date})")


if __name__ == "__main__":
    main()
