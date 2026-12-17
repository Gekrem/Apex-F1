#!/usr/bin/env python3
"""Build a broad, appearance-verified player / club database from Transfermarkt datasets.

Includes every player with at least one recorded senior appearance, plus source-audited legacy supplements, rather than
only the top 10,000. Ambiguous identical names are excluded to avoid merging
different players and accidentally validating a false club pairing.
"""
import csv, gzip, json, urllib.request, unicodedata
from collections import defaultdict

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

def key(name):
    return unicodedata.normalize("NFKC", name).casefold().strip()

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

    player_clubs = defaultdict(set)
    appearance_count = 0
    for row in rows(paths["appearances.csv.gz"]):
        pid, cid = row.get("player_id"), row.get("player_club_id")
        if pid in player_names and cid in club_names:
            player_clubs[pid].add(cid)
            appearance_count += 1

    # A text-only answer field cannot disambiguate two different people with
    # exactly the same normalized name. Exclude those names rather than merge.
    ids_by_name = defaultdict(list)
    for pid in player_clubs:
        if player_clubs[pid]:
            ids_by_name[key(player_names[pid])].append(pid)

    unique_ids = [ids[0] for ids in ids_by_name.values() if len(ids) == 1]
    players = [{
        "id": pid,
        "name": player_names[pid],
        "clubs": sorted({club_names[cid] for cid in player_clubs[pid]})
    } for pid in unique_ids]
    # Merge manually researched historic careers that the appearance export misses.
    # Each supplemental entry carries source URLs for later auditing.
    with open("legacy-player-overrides.json", encoding="utf-8") as source_file:
        supplements = json.load(source_file)
    by_name = {key(p["name"]): p for p in players}
    added_supplements = 0
    for item in supplements.get("players", []):
        name = (item.get("name") or "").strip()
        clubs = [c.strip() for c in item.get("clubs", []) if c.strip()]
        sources = item.get("sources", [])
        if not name or not clubs or not sources or any(not s.startswith("https://") for s in sources):
            raise RuntimeError(f"Invalid legacy supplement: {item!r}")
        normalized = key(name)
        if normalized not in by_name and len(clubs) < 2:
            raise RuntimeError(f"New legacy player needs at least two verified clubs: {item!r}")
        if normalized in by_name:
            player = by_name[normalized]
            player["clubs"] = sorted(set(player["clubs"]) | set(clubs))
            player["verifiedSources"] = sorted(set(player.get("verifiedSources", [])) | set(sources))
        else:
            player = {
                "id": "legacy:" + normalized,
                "name": name,
                "clubs": sorted(set(clubs)),
                "verifiedSources": sorted(set(sources))
            }
            players.append(player)
            by_name[normalized] = player
            added_supplements += 1

    players.sort(key=lambda p: key(p["name"]))

    if not players or any(not p["clubs"] for p in players):

        raise RuntimeError("Player database validation failed: empty player set or missing club history")
    payload = {
        "source": "dcaribou/transfermarkt-datasets",
        "sourceCutoff": "2026-06-28 (appearances); player profiles through 2026-07-06",
        "selection": "All uniquely named players with recorded senior appearances plus source-audited legacy career supplements; ambiguous names excluded",
        "playerCount": len(players),
        "legacySupplementCount": added_supplements,
        "appearanceRecordsProcessed": appearance_count,
        "ambiguousNamesExcluded": sum(1 for ids in ids_by_name.values() if len(ids) > 1),
        "clubs": sorted(set(club_names.values())),
        "players": players
    }
    with open("players-db.json", "w", encoding="utf-8") as out:
        json.dump(payload, out, ensure_ascii=False, separators=(",", ":"))
    print(f"Built {len(players)} players ({added_supplements} source-backed legacy supplements) from {appearance_count:,} appearance records and {len(club_names)} clubs.")

if __name__ == "__main__":
    main()
