#!/usr/bin/env python3
"""Validate the player database and every hard-coded answer in the football quiz."""
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def norm(value):
    value = unicodedata.normalize("NFD", str(value).lower().replace("ı", "i"))
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]", "", value)


def fail(errors):
    for error in errors:
        print("ERROR:", error)
    raise SystemExit(1)


data = json.loads((ROOT / "players-db.json").read_text(encoding="utf-8"))
career_data = json.loads((ROOT / "career-order.json").read_text(encoding="utf-8"))
overrides = json.loads((ROOT / "legacy-player-overrides.json").read_text(encoding="utf-8"))
html = (ROOT / "index.html").read_text(encoding="utf-8")
errors = []

players = data.get("players", [])
clubs = data.get("clubs", [])
if data.get("playerCount") != len(players):
    errors.append(f"playerCount={data.get('playerCount')} but players has {len(players)} records")
if len({p.get("id") for p in players}) != len(players):
    errors.append("duplicate player IDs found")
if len(set(clubs)) != len(clubs):
    errors.append("duplicate club names found")
club_set = set(clubs)

# Career mode must load a complete, collision-safe chronological index.
career_players = career_data.get("players", {})
if not isinstance(career_players, dict):
    errors.append("career-order.json players must be an object")
    career_players = {}
if career_data.get("playerCount") != len(career_players):
    errors.append("career-order.json playerCount does not match its records")
if len(career_players) < 1000:
    errors.append("career-order.json contains fewer than 1,000 players")
normalized_name_counts = defaultdict(int)
for player in players:
    normalized_name_counts[norm(player.get("name", ""))] += 1
for name_key, history in career_players.items():
    if normalized_name_counts.get(name_key, 0) != 1:
        errors.append(f"career history key is missing or ambiguous in players-db.json: {name_key}")
    if not isinstance(history, list) or len(history) < 2:
        errors.append(f"career history needs at least two clubs: {name_key}")
    else:
        for club in history:
            if club not in club_set:
                errors.append(f"{name_key}: career club '{club}' is not in the club catalogue")
for player in players:
    if not player.get("name") or not player.get("name").strip():
        errors.append(f"empty player name for id {player.get('id')}")
    if not isinstance(player.get("clubs"), list) or not player["clubs"]:
        errors.append(f"empty club history for {player.get('name')}")
    else:
        for club in player["clubs"]:
            if club not in club_set:
                errors.append(f"{player.get('name')}: club '{club}' is not in the club catalogue")

override_names = set()
for item in overrides.get("players", []):
    name = item.get("name", "").strip()
    if not name or name in override_names:
        errors.append(f"empty or duplicate legacy override: {name!r}")
    override_names.add(name)
    if len(item.get("clubs", [])) < 1:
        errors.append(f"{name}: legacy override needs at least two clubs")
    sources = item.get("sources", [])
    if not sources or any(not source.startswith("https://") for source in sources):
        errors.append(f"{name}: missing HTTPS source references")

by_name = defaultdict(list)
for player in players:
    by_name[norm(player["name"])].append({norm(c) for c in player.get("clubs", [])})

alias_match = re.search(r"const answerAliases=(\{.*?\});", html)
answer_aliases = json.loads(alias_match.group(1)) if alias_match else {}
if not alias_match:
    errors.append("answerAliases mapping not found")

team_start = html.find("const teamAliases=")
team_end = html.find("function dbTeamName", team_start)
if team_start < 0 or team_end < 0:
    errors.append("teamAliases mapping not found")
    team_aliases = {}
else:
    team_section = html[team_start:team_end]
    team_aliases = {}
    for match in re.finditer(r'"([^"]+)":\[(.*?)\]', team_section):
        team_aliases[match.group(1)] = json.loads("[" + match.group(2) + "]")

normalized_clubs = {norm(c) for c in clubs}

# Regression checks for historic careers that were missing from the source export.
for player_name, required_clubs in {
    "Wesley Sneijder": ["Galatasaray", "Real Madrid", "Inter Milan"],
    "Gheorghe Hagi": ["Galatasaray", "Real Madrid"],
    "Elvir Baljić": ["Galatasaray", "Real Madrid"],
    "Flávio Conceição": ["Galatasaray", "Real Madrid"],
    "Álvaro Morata": ["Galatasaray", "Real Madrid"],
    "José Rodríguez": ["Galatasaray", "Real Madrid"],
    "Hamit Altintop": ["Galatasaray", "Real Madrid"],
    # Regression coverage for the previously reported Galatasaray–Inter lookup.
    "Goran Pandev": ["Galatasaray", "Inter Milan"],
    "Felipe Melo": ["Galatasaray", "Inter Milan"],
    "Hakan Şükür": ["Galatasaray", "Inter Milan"],
    "Emre Belözoğlu": ["Galatasaray", "Inter Milan"],
    "Emerson Ferreira da Rosa": ["Associazione Sportiva Roma", "Real Madrid"],
}.items():
    records = by_name.get(norm(player_name), [])
    if not any(all(norm(club) in record for club in required_clubs) for record in records):
        errors.append(f"{player_name}: missing verified career pairing {required_clubs}")

for alias, canonical in {
    "George Hagi": "Gheorghe Hagi",
    "Gica Hagi": "Gheorghe Hagi",
    "Elvir Baljic": "Elvir Baljić",
    "Flavio Conceicao": "Flávio Conceição",
    "Emerson": "Emerson Ferreira da Rosa",
}.items():
    if answer_aliases.get(alias) != canonical:
        errors.append(f"{alias} input alias is missing")


def canonical_team(team):
    for candidate in team_aliases.get(team, [team]):
        if norm(candidate) in normalized_clubs:
            return norm(candidate)
    return norm(team)


round_pattern = re.compile(
    r'makeRound\("([^"]+)","([^"]+)","[^"]+","[^"]+",(\[[^\]]*\])'
)
rounds = []
for match in round_pattern.finditer(html):
    answers = json.loads(re.sub(r",\s*\]", "]", match.group(3)))
    rounds.append((match.group(1), match.group(2), answers))
if not rounds:
    errors.append("no quiz rounds found")
round_teams = {team for team_a, team_b, _ in rounds for team in (team_a, team_b)}
if len(round_teams) != 100:
    errors.append(f"expected 100 distinct quiz teams, found {len(round_teams)}")
if len(rounds) != 150:
    errors.append(f"expected 150 quiz pairings, found {len(rounds)}")
for team in round_teams:
    if team not in team_aliases and norm(team) not in normalized_clubs:
        errors.append(f"{team}: missing database team alias")
wiki_start = html.find("const teamWikiTitles=")
wiki_end = html.find("};", wiki_start)
wiki_section = html[wiki_start:wiki_end]
wiki_titles = set(re.findall(r'"([^"]+)":', wiki_section))
for team in round_teams:
    if team not in wiki_titles:
        errors.append(f"{team}: missing club logo lookup title")

unmatched = []
for team_a, team_b, answers in rounds:
    a, b = canonical_team(team_a), canonical_team(team_b)
    valid_count = 0
    for answer in answers:
        lookup = answer_aliases.get(answer, answer)
        records = by_name.get(norm(lookup), [])
        valid = any(a in record and b in record for record in records)
        if valid:
            valid_count += 1
        else:
            unmatched.append(f"{team_a} / {team_b}: {answer}")
    if valid_count == 0:
        errors.append(f"{team_a} / {team_b}: no valid answer in the database")

if unmatched:
    errors.extend("unmatched round answer: " + item for item in unmatched)

# Accent-insensitive names can collide; the browser must retain all records
# under each normalized name instead of overwriting one player's club history.
if "playerIndex.get(key).push(new Set" not in html:
    errors.append("normalized-name collision-safe player index is missing")
if "records.some(clubs=>clubs.has(a)&&clubs.has(b))" not in html:
    errors.append("playerHasBoth does not test each same-name record independently")

if errors:
    fail(errors)

duplicate_normalized_groups = sum(1 for records in by_name.values() if len(records) > 1)
print(
    f"PASS: {len(players):,} players, {len(clubs):,} clubs, "
    f"{len(overrides.get('players', []))} source-backed legacy overrides, "
    f"{len(rounds)} rounds and {sum(len(r[2]) for r in rounds)} verified answer candidates."
)
print(
    f"INFO: {duplicate_normalized_groups} accent/case-normalized name groups retained as separate records."
)
