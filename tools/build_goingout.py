"""Builds public/data/going_out.json: bars, clubs, malls and culture venues in Târgu Mureș.

Source: OpenStreetMap via Overpass (tools/raw/overpass_goingout.txt -> tools/raw/osm_goingout.json).
Run: python3 tools/build_goingout.py
"""
import json
import re
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
raw = json.loads((ROOT / "tools/raw/osm_goingout.json").read_text())
places = json.loads((ROOT / "public/data/places.json").read_text())["places"]

KIND = {
    "bar": "bar", "pub": "bar", "biergarten": "bar",
    "nightclub": "club",
    "mall": "mall", "department_store": "mall",
    "cinema": "culture", "theatre": "culture",
}

out, seen = [], set()
for el in raw["elements"]:
    t = el.get("tags", {})
    kind = KIND.get(t.get("amenity")) or KIND.get(t.get("shop"))
    name = t.get("name")
    if not kind or not name:
        continue
    # betting shops and gaming halls are tagged as bars in OSM: not student nights out
    if re.search(r"\bbet\b|bet&|betting|casino|games", name, re.I) or t.get("gambling"):
        continue
    lat = el.get("lat") or el.get("center", {}).get("lat")
    lon = el.get("lon") or el.get("center", {}).get("lon")
    key = (name.lower(), kind)
    if lat is None or key in seen:
        continue
    seen.add(key)
    addr = " ".join(x for x in [t.get("addr:street"), t.get("addr:housenumber")] if x)
    out.append({
        "id": f"osm-{el['type'][0]}{el['id']}",
        "name": name,
        "kind": kind,
        "pos": [round(lon, 6), round(lat, 6)],
        "hours": t.get("opening_hours"),
        "addr": addr or None,
        "web": t.get("website") or t.get("contact:website"),
    })

# Promenada Mall is a known app place (not tagged as a mall in OSM)
for p in places:
    if p["id"] == "promenada" and not any(v["name"] == "Promenada Mall" for v in out):
        out.append({"id": "promenada", "name": "Promenada Mall", "kind": "mall", "pos": [p["lon"], p["lat"]], "hours": None, "addr": p.get("addr"), "web": None, "place": "promenada"})

order = {"club": 0, "bar": 1, "mall": 2, "culture": 3}
out.sort(key=lambda v: (order[v["kind"]], v["name"]))
(ROOT / "public/data/going_out.json").write_text(json.dumps({"_source": "© OpenStreetMap contributors (ODbL)", "venues": out}, ensure_ascii=False, indent=1))
print(len(out), "venues:", {k: sum(1 for v in out if v["kind"] == k) for k in order})
