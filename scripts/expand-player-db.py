#!/usr/bin/env python3
"""Refresh FTROOM from the published Transfermarkt snapshot without merging different people by name.

The upstream snapshot is frozen at 2026-07-06. This job refreshes/rebuilds the
local index from that snapshot; it does not claim to provide 2026/27 live squads.
"""
import csv
import gzip
import json
import re
import unicodedata
import urllib.request
from collections import defaultdict
from pathlib import Path

BASE = "https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data/"
ROOT = Path(__file__).resolve().parents[1]
DB_PATH = ROOT / "players-db.json"
OVERRIDES_PATH = ROOT / "legacy-player-overrides.json"
FILES = ("clubs.csv.gz", "players.csv.gz", "appearances.csv.gz")
SOURCE_CUTOFF = "2026-07-06 (player profiles); 2026-06-28 (appearances)"


def norm(value):
    value = unicodedata.normalize("NFKD", str(value or "").casefold().replace("ı", "i"))
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]", "", value)


def fetch(name):
    path = Path("/tmp") / name
    request = urllib.request.Request(
        BASE + name,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; FTROOM-Database-Bot/1.0; +https://github.com/Gekrem/Apex-F1)",
            "Accept": "application/gzip, application/octet-stream, */*",
            "Referer": "https://github.com/dcaribou/transfermarkt-datasets/",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=90) as response, path.open("wb") as output:
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                output.write(chunk)
    except Exception as exc:
        raise RuntimeError(f"Could not download {name}: {exc}") from exc
    if not path.exists() or path.stat().st_size < 32:
        raise RuntimeError(f"Downloaded file is missing or unexpectedly small: {name}")
    return path


def rows(path):
    with gzip.open(path, "rt", encoding="utf-8-sig", newline="") as stream:
        yield from csv.DictReader(stream)


def field(row, *names):
    for name in names:
        value = row.get(name)
        if value:
            return str(value).strip()
    return ""


def main():
    print("Starting identity-safe FTROOM database rebuild")
    old_db = json.loads(DB_PATH.read_text(encoding="utf-8")) if DB_PATH.exists() else {}
    old_players = old_db.get("players", [])
    old_clubs = set(old_db.get("clubs", []))

    paths = {name: fetch(name) for name in FILES}
    club_map = {}
    for row in rows(paths["clubs.csv.gz"]):
        club_id = field(row, "club_id", "id")
        club_name = field(row, "name", "club_name")
        if club_id and club_name:
            club_map[club_id] = club_name

    # Stable source IDs are the identity key. Never merge different people just
    # because their names (or accent-folded names) happen to be identical.
    players_by_id = {}
    for row in rows(paths["players.csv.gz"]):
        player_id = field(row, "player_id", "id")
        name = field(row, "name", "player_name")
        if not player_id or not name:
            continue
        player = players_by_id.setdefault(
            player_id, {"id": player_id, "name": name, "clubs": []}
        )
        if not player["name"]:
            player["name"] = name
        current_club = field(row, "current_club_name")
        if current_club and current_club not in player["clubs"]:
            player["clubs"].append(current_club)

    appearance_count = 0
    for row in rows(paths["appearances.csv.gz"]):
        player_id = field(row, "player_id")
        club_id = field(row, "player_club_id", "club_id")
        club_name = club_map.get(club_id)
        player = players_by_id.get(player_id)
        if player and club_name:
            appearance_count += 1
            if club_name not in player["clubs"]:
                player["clubs"].append(club_name)

    # Retain hand-curated legacy records that are not represented by a source ID.
    # This preserves records such as historic players absent from the export.
    for old in old_players:
        player_id = str(old.get("id", "")).strip()
        is_legacy = player_id.startswith(("legacy:", "ftroom-legacy-")) or bool(old.get("verifiedSources"))
        if is_legacy and player_id and player_id not in players_by_id:
            players_by_id[player_id] = {
                "id": player_id,
                "name": old.get("name", ""),
                "clubs": list(old.get("clubs") or []),
                **({"verifiedSources": list(old["verifiedSources"])} if old.get("verifiedSources") else {}),
            }

    # Reapply the audited override catalogue. Merge only when a single source
    # identity matches; otherwise retain a separate, source-backed legacy record.
    with OVERRIDES_PATH.open(encoding="utf-8") as stream:
        overrides = json.load(stream).get("players", [])
    by_name = defaultdict(list)
    for player in players_by_id.values():
        by_name[norm(player.get("name"))].append(player)

    legacy_added = 0
    for item in overrides:
        name = str(item.get("name") or "").strip()
        clubs = [str(club).strip() for club in item.get("clubs", []) if str(club).strip()]
        sources = item.get("sources", [])
        if not name or not clubs or not sources or any(not url.startswith("https://") for url in sources):
            raise RuntimeError(f"Invalid source-backed legacy override: {item!r}")
        matches = by_name.get(norm(name), [])
        if len(matches) == 1:
            target = matches[0]
            target["clubs"] = list(dict.fromkeys((target.get("clubs") or []) + clubs))
            target["verifiedSources"] = sorted(set(target.get("verifiedSources", [])) | set(sources))
        elif not matches:
            player_id = "legacy:" + norm(name)
            if player_id in players_by_id:
                raise RuntimeError(f"Legacy ID collision for {name}")
            target = {
                "id": player_id,
                "name": name,
                "clubs": list(dict.fromkeys(clubs)),
                "verifiedSources": sorted(set(sources)),
            }
            players_by_id[player_id] = target
            by_name[norm(name)].append(target)
            legacy_added += 1
        else:
            # A same-name collision cannot be safely assigned to one person.
            # Keep the evidence isolated instead of contaminating either record.
            player_id = "legacy:" + norm(name)
            target = players_by_id.get(player_id)
            if target is None:
                target = {
                    "id": player_id,
                    "name": name,
                    "clubs": list(dict.fromkeys(clubs)),
                    "verifiedSources": sorted(set(sources)),
                }
                players_by_id[player_id] = target
                by_name[norm(name)].append(target)
                legacy_added += 1
            else:
                target["clubs"] = list(dict.fromkeys(target["clubs"] + clubs))
                target["verifiedSources"] = sorted(set(target.get("verifiedSources", [])) | set(sources))

    final = []
    for player in players_by_id.values():
        player["clubs"] = list(dict.fromkeys(club for club in player.get("clubs", []) if club))
        if player.get("name") and player["clubs"]:
            final.append(player)
    final.sort(key=lambda player: (norm(player["name"]), str(player["id"])))

    club_names = sorted(old_clubs | set(club_map.values()) | {
        club for player in final for club in player["clubs"]
    }, key=str.casefold)
    ids = [str(player["id"]) for player in final]
    if not final or len(ids) != len(set(ids)):
        raise RuntimeError("Database integrity failure: empty player list or duplicate stable IDs")
    if any(not player["clubs"] for player in final):
        raise RuntimeError("Database integrity failure: a player has no club history")

    name_groups = defaultdict(int)
    for player in final:
        name_groups[norm(player["name"])] += 1
    collision_groups = sum(1 for count in name_groups.values() if count > 1)

    payload = {
        "source": "FTROOM legacy records + dcaribou/transfermarkt-datasets (CC0-1.0)",
        "sourceCutoff": SOURCE_CUTOFF,
        "sourceStatus": "FROZEN: upstream updates paused; 2026/27 squads are not covered",
        "selection": "Source-ID keyed player records with appearance-based club histories and audited legacy overrides; distinct player IDs are never merged by name",
        "playerCount": len(final),
        "legacySupplementCount": legacy_added,
        "appearanceRecordsProcessed": appearance_count,
        "normalizedNameCollisionGroups": collision_groups,
        "clubs": club_names,
        "players": final,
    }
    DB_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"FTROOM database refreshed: {len(final)} players, {len(club_names)} clubs")
    print(f"Processed {appearance_count:,} appearance records; retained {collision_groups} normalized-name collision groups.")
    print(f"Source status: frozen snapshot ({SOURCE_CUTOFF}); not a live 2026/27 squad feed.")


if __name__ == "__main__":
    main()
