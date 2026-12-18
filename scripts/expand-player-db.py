#!/usr/bin/env python3
"""Merge the public Transfermarkt player/appearance snapshot into FTROOM's player DB."""
import csv, gzip, json, os, re, urllib.request
from collections import defaultdict
from pathlib import Path

BASE = "https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data/"
ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "players-db.json"

def fetch(name):
    path = Path("/tmp") / name
    url = BASE + name
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; FTROOM-Database-Bot/1.0; +https://github.com/Gekrem/Apex-F1)",
            "Accept": "application/gzip, application/octet-stream, */*",
            "Referer": "https://github.com/dcaribou/transfermarkt-datasets/",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=90) as response, path.open("wb") as output:
            output.write(response.read())
    except Exception as exc:
        raise RuntimeError(f"Could not download {name} from {url}: {exc}") from exc
    if not path.exists() or path.stat().st_size == 0:
        raise RuntimeError(f"Downloaded file is empty: {name}")
    return path

def rows(path):
    with gzip.open(path, "rt", encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)

def norm(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())

def field(row, *names):
    for name in names:
        if row.get(name):
            return row[name].strip()
    return ""

def main():
    print("Starting FTROOM source-data ingestion")
    db = json.loads(DB.read_text(encoding="utf-8"))
    club_names = set(db.get("clubs", []))
    club_map = {}
    for row in rows(fetch("clubs.csv.gz")):
        cid = field(row, "club_id", "id")
        name = field(row, "name", "club_name")
        if cid and name:
            club_map[cid] = name
            club_names.add(name)

    players = {norm(p.get("name")): p for p in db.get("players", []) if p.get("name")}
    by_id = {}
    for row in rows(fetch("players.csv.gz")):
        pid = field(row, "player_id", "id")
        name = field(row, "name", "player_name")
        if not pid or not name:
            continue
        by_id[pid] = name
        key = norm(name)
        if not key:
            continue
        current = field(row, "current_club_name")
        clubs = [current] if current else []
        old = players.get(key)
        if old:
            old["clubs"] = list(dict.fromkeys((old.get("clubs") or []) + clubs))
            old.setdefault("sourceIds", []).append(pid)
            target = old
        else:
            target = {"id": pid, "name": name, "clubs": clubs, "sourceIds": [pid]}
            players[key] = target

    # Appearance rows supply historical clubs, rather than only each player's current club.
    for row in rows(fetch("appearances.csv.gz")):
        pid = field(row, "player_id")
        name = by_id.get(pid) or field(row, "player_name")
        cid = field(row, "player_club_id", "club_id")
        club = club_map.get(cid)
        if not name or not club:
            continue
        target = players.get(norm(name))
        if target:
            if club not in target["clubs"]:
                target["clubs"].append(club)

    # Remove temporary source metadata and keep only players with a meaningful career record.
    final = []
    for p in players.values():
        p.pop("sourceIds", None)
        p["clubs"] = list(dict.fromkeys(c for c in p.get("clubs", []) if c))
        if p["clubs"]:
            final.append(p)
    db["players"] = sorted(final, key=lambda p: norm(p["name"]))
    db["clubs"] = sorted(club_names, key=str.casefold)
    db["playerCount"] = len(final)
    db["selection"] = "Merged FTROOM legacy career records with public Transfermarkt player profiles and appearance-based club histories; ambiguous duplicate names merged conservatively"
    db["source"] = "FTROOM legacy database + dcaribou/transfermarkt-datasets (CC0-1.0)"
    db["sourceCutoff"] = "Transfermarkt public snapshot through 2026-07-06; see upstream dataset status"
    DB.write_text(json.dumps(db, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"FTROOM database refreshed: {len(final)} players, {len(db['clubs'])} clubs")

if __name__ == "__main__":
    main()
