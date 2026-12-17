#!/usr/bin/env python3
"""Build a verified 10,000-player / club-appearance database from Transfermarkt datasets.

This script is executed by the repository workflow and publishes players-db.json.
"""
import csv, gzip, io, json, os, urllib.request
from collections import Counter, defaultdict

BASE = "https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data/"
FILES = ("players.csv.gz", "appearances.csv.gz", "clubs.csv.gz")

def download(name):
    path = "/tmp/" + name
    req = urllib.request.Request(BASE + name, headers={"User-Agent": "F1ROOM-football-quiz/1.0"})
    with urllib.request.urlopen(req, timeout=180) as response, open(path, "wb") as out:
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk: break
            out.write(chunk)
    return path

def rows(path):
    with gzip.open(path, "rt", encoding="utf-8-sig", newline="") as stream:
        yield from csv.DictReader(stream)

def main():
    paths = {name: download(name) for name in FILES}
    player_names = {}
    for row in rows(paths["players.csv.gz"]):
        pid, name = row.get("player_id"), (row.get("name") or "").strip()
        if pid and name: player_names[pid] = name

    club_names = {}
    for row in rows(paths["clubs.csv.gz"]):
        cid, name = row.get("club_id"), (row.get("name") or "").strip()
        if cid and name: club_names[cid] = name

    appearances = Counter()
    player_clubs = defaultdict(set)
    for row in rows(paths["appearances.csv.gz"]):
        pid, cid = row.get("player_id"), row.get("player_club_id")
        if pid and cid and pid in player_names and cid in club_names:
            appearances[pid] += 1
            player_clubs[pid].add(cid)

    ranked = sorted(appearances, key=lambda pid: (-appearances[pid], player_names[pid].casefold(), pid))[:10000]
    players = [{
        "id": pid,
        "name": player_names[pid],
        "clubs": sorted({club_names[cid] for cid in player_clubs[pid]})
    } for pid in ranked]
    if len(players) != 10000:
        raise RuntimeError(f"Expected 10,000 verified players, found {len(players)}")
    if any(not p["clubs"] for p in players):
        raise RuntimeError("A selected player has no verified club appearances")
    payload = {
        "source": "dcaribou/transfermarkt-datasets",
        "sourceCutoff": "2026-06-28 (appearances); player profiles through 2026-07-06",
        "selection": "10,000 players ranked by recorded senior appearances",
        "playerCount": len(players),
        "clubs": sorted(set(club_names.values())),
        "players": players
    }
    with open("players-db.json", "w", encoding="utf-8") as out:
        json.dump(payload, out, ensure_ascii=False, separators=(",", ":"))
    print(f"Built {len(players)} players from {sum(appearances.values()):,} appearance records and {len(club_names)} clubs.")

if __name__ == "__main__":
    main()
