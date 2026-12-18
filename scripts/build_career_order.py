import csv
import gzip
import io
import json
import re
import unicodedata
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB_PATH = ROOT / "players-db.json"
OUT_PATH = ROOT / "career-order.json"
BASE = "https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data/"

def read_gzip_csv(filename):
    request = urllib.request.Request(BASE + filename, headers={"User-Agent": "Mozilla/5.0 (compatible; FTROOM-Career-Index/1.0; +https://github.com/Gekrem/Apex-F1)", "Accept": "application/gzip, application/octet-stream, */*", "Referer": "https://github.com/dcaribou/transfermarkt-datasets/"})
    with urllib.request.urlopen(request, timeout=180) as response:
        raw = response.read()
    with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
        text = io.TextIOWrapper(stream, encoding="utf-8-sig", newline="")
        yield from csv.DictReader(text)

def norm(value):
    value = value.lower().replace("ı", "i")
    value = unicodedata.normalize("NFD", value)
    value = "".join(c for c in value if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]", "", value)

def main():
    db = json.loads(DB_PATH.read_text(encoding="utf-8"))
    player_by_id = {}
    for player in db["players"]:
        player_id = str(player.get("id", "")).strip()
        if player_id and player.get("name"):
            player_by_id[player_id] = player["name"]

    club_names = {}
    for row in read_gzip_csv("clubs.csv.gz"):
        club_id = str(row.get("club_id", "")).strip()
        name = (row.get("name") or row.get("club_name") or "").strip()
        if club_id and name:
            club_names[club_id] = name
    if len(club_names) < 100:
        raise RuntimeError(f"Club tablosu eksik: {len(club_names)}")

    # Career output is keyed by normalized display name. Exclude collisions
    # rather than silently overwriting one player's history with another's.
    name_counts = defaultdict(int)
    for name in player_by_id.values():
        name_counts[norm(name)] += 1

    first_appearance = {}
    for row in read_gzip_csv("appearances.csv.gz"):
        player_id = str(row.get("player_id", "")).strip()
        club_id = str(row.get("player_club_id", "")).strip()
        date = (row.get("date") or "").strip()
        if player_id not in player_by_id or club_id not in club_names or not date:
            continue
        key = (player_id, club_id)
        if key not in first_appearance or date < first_appearance[key]:
            first_appearance[key] = date

    by_player = defaultdict(list)
    for (player_id, club_id), date in first_appearance.items():
        by_player[player_id].append((date, club_names[club_id]))
    result = {}
    for player_id, history in by_player.items():
        if name_counts[norm(player_by_id[player_id])] != 1:
            continue
        history.sort(key=lambda item: (item[0], item[1].casefold()))
        clubs, seen = [], set()
        for date, name in history:
            token = name.casefold()
            if token not in seen:
                seen.add(token)
                clubs.append(name)
        if len(clubs) >= 2:
            result[norm(player_by_id[player_id])] = clubs

    if len(result) < 1000:
        raise RuntimeError(f"Yetersiz kronolojik kariyer kaydı: {len(result)}")
    payload = {
        "source": "dcaribou/transfermarkt-datasets appearances",
        "method": "Each player's clubs are ordered by their first recorded senior appearance date.",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "playerCount": len(result),
        "players": result,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(result)} oyuncu için ilk resmî maç tarihine göre kronolojik kariyer sırası üretildi.")

if __name__ == "__main__":
    main()
