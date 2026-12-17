import csv
import gzip
import io
import json
import re
import unicodedata
import urllib.request
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB_PATH = ROOT / "players-db.json"
OUT_PATH = ROOT / "career-order.json"
URL = "https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data/transfers.csv.gz"

def norm(value):
    value = value.lower().replace("ı", "i")
    value = unicodedata.normalize("NFD", value)
    value = "".join(c for c in value if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]", "", value)

def main():
    db = json.loads(DB_PATH.read_text(encoding="utf-8"))
    valid = defaultdict(list)
    for player in db["players"]:
        valid[norm(player["name"])].append(player["name"])
    valid = {k: v[0] for k, v in valid.items() if len(v) == 1}

    request = urllib.request.Request(URL, headers={"User-Agent": "FutbolKariyerYolu/1.0"})
    with urllib.request.urlopen(request, timeout=120) as response:
        raw = response.read()
    with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
        text = io.TextIOWrapper(stream, encoding="utf-8-sig", newline="")
        reader = csv.DictReader(text)
        required = {"player_name", "transfer_date", "from_club_name", "to_club_name"}
        if not reader.fieldnames or not required.issubset(reader.fieldnames):
            raise RuntimeError("Transfer CSV kolonları beklenen şemayla eşleşmiyor.")
        grouped = defaultdict(list)
        for row in reader:
            key = norm(row.get("player_name") or "")
            date = (row.get("transfer_date") or "").strip()
            if key in valid and date:
                grouped[key].append((date, row.get("from_club_name") or "", row.get("to_club_name") or ""))

    result = {}
    for key, transfers in grouped.items():
        transfers.sort(key=lambda x: x[0])
        clubs = []
        seen = set()
        def add(name):
            name = name.strip()
            token = norm(name)
            if name and token and token not in seen:
                seen.add(token)
                clubs.append(name)
        for index, (date, source, target) in enumerate(transfers):
            if index == 0:
                add(source)
            add(target)
        if len(clubs) >= 2:
            result[key] = clubs

    if len(result) < 1000:
        raise RuntimeError(f"Yetersiz kronolojik kayıt: {len(result)}")
    payload = {
        "source": "dcaribou/transfermarkt-datasets",
        "generatedAt": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(),
        "playerCount": len(result),
        "players": result,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(result)} oyuncu için kronolojik kariyer sırası üretildi.")

if __name__ == "__main__":
    main()
