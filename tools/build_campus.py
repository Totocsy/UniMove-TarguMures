"""Build public/data/campus_guide.json from OpenStreetMap (tools/raw/osm_campus.json).

Raw data: Overpass query in tools/raw/overpass_campus.txt (buildings, entrances and
student-useful amenities around the UMFST campuses and dorms). Everything here is OSM
data (© OpenStreetMap contributors, ODbL); nothing is invented — unnamed buildings are
labelled generically with their tagged number of levels.
"""
import json, math, os

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "raw", "osm_campus.json")
OUT = os.path.join(HERE, "..", "public", "data", "campus_guide.json")

CAMPUSES = [
    {"id": "main", "place": "umfst-main", "center": [24.58167, 46.55495], "r": 300,
     "name": {"ro": "Corp central UMFST", "hu": "MOGYTTE főépület", "en": "UMFST main campus"}},
    {"id": "iorga", "place": "umfst-iorga", "center": [24.56824, 46.54718], "r": 220,
     "name": {"ro": "Campus N. Iorga", "hu": "N. Iorga campus", "en": "N. Iorga campus"}},
    {"id": "dorms", "place": "camin3", "center": [24.5733, 46.5531], "r": 260,
     "name": {"ro": "Cămine Cornișa", "hu": "Cornișa bentlakások", "en": "Cornișa dorms"}},
]
AMENITY_KIND = {"library": "library", "cafe": "food", "fast_food": "food", "restaurant": "food", "canteen": "food",
                "atm": "atm", "pharmacy": "pharmacy", "bicycle_parking": "bike"}


def dist(a, b):  # [lon, lat] metres
    kx = 111320 * math.cos(math.radians(a[1]))
    return math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 110540)


def centroid(ring):
    xs = [p[0] for p in ring]; ys = [p[1] for p in ring]
    return [round(sum(xs) / len(xs), 6), round(sum(ys) / len(ys), 6)]


def area(ring):
    c = ring[0]; kx = 111320 * math.cos(math.radians(c[1]))
    s = 0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        s += (x1 * kx) * (y2 * 110540) - (x2 * kx) * (y1 * 110540)
    return abs(s) / 2


els = json.load(open(RAW))["elements"]
out = {"_source": "© OpenStreetMap contributors (ODbL), Overpass API", "campuses": []}
for c in CAMPUSES:
    buildings, entrances, amenities = [], [], []
    for e in els:
        t = e.get("tags", {})
        if e["type"] == "way" and "building" in t and e.get("geometry"):
            ring = [[round(g["lon"], 6), round(g["lat"], 6)] for g in e["geometry"]]
            cen = centroid(ring)
            if dist(cen, c["center"]) > c["r"]:
                continue
            kind = t["building"]
            name = t.get("name")
            if kind in ("apartments", "house", "garage", "garages", "shed") and not (name and "ămin" in name):
                continue
            n_ent = sum(1 for n in els if n["type"] == "node" and "entrance" in n.get("tags", {})
                        and min(dist([n["lon"], n["lat"]], q) for q in ring) < 15)
            # named buildings, buildings tagged as university/dorm, or unnamed buildings with mapped entrances
            if not (name or kind in ("university", "college", "dormitory") or n_ent >= 2):
                continue
            if name and any(w in name for w in ("Bastion", "Biseric", "Grádics", "comandamentului")):
                kind = "landmark"
            elif name and ("Clinic" in name or "Spital" in name):
                kind = "hospital"
            elif name and "ămin" in name:
                kind = "dormitory"
            elif kind in ("university", "college") or (name and ("Facult" in name or "UMFST" in name)):
                kind = "university"
            elif not name:
                kind = "university"
            buildings.append({"id": e["id"], "name": name, "kind": kind, "levels": t.get("building:levels"),
                              "addr": " ".join(x for x in [t.get("addr:street"), t.get("addr:housenumber")] if x) or None,
                              "center": cen, "area": round(area(ring)), "ring": ring})
        elif e["type"] == "node":
            p = [round(e["lon"], 6), round(e["lat"], 6)]
            if dist(p, c["center"]) > c["r"] + 80:
                continue
            if "entrance" in t:
                entrances.append({"pos": p, "main": t["entrance"] == "main", "wheelchair": t.get("wheelchair")})
            elif t.get("amenity") in AMENITY_KIND:
                amenities.append({"pos": p, "kind": AMENITY_KIND[t["amenity"]], "name": t.get("name"),
                                  "hours": t.get("opening_hours")})
    buildings.sort(key=lambda b: (b["kind"] == "landmark", b["name"] is None, -b["area"]))
    # entrance -> nearest building (within 25 m) so the guide can say "N entrances"
    for b in buildings:
        b["entrances"] = [en["pos"] for en in entrances
                          if min(dist(en["pos"], q) for q in b["ring"]) < 25]
    out["campuses"].append({**{k: c[k] for k in ("id", "place", "center", "name")},
                            "buildings": buildings, "entrances": entrances, "amenities": amenities})
    print(c["id"], len(buildings), "buildings,", len(entrances), "entrances,", len(amenities), "amenities")

json.dump(out, open(OUT, "w"), ensure_ascii=False, separators=(",", ":"))
print("wrote", OUT, os.path.getsize(OUT), "bytes")
