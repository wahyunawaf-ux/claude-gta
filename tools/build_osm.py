#!/usr/bin/env python3
"""Convert downloaded OSM tiles (Miami, South Beach->Brickell bbox) into a
compact game-data JSON: building OBBs, road polylines, POIs, parks, marinas,
and a land/water heightfield grid. Original business names are NOT used
(they are real brands); the game generates its own names from POI categories.
License: OpenStreetMap contributors, ODbL (see CREDITS.md).
"""
import glob, json, math, xml.etree.ElementTree as ET

TILES = "/data/tmp/opencode/tiles/tile_*.osm"
OUT = "/data/home/projects/gta/public/data/miami.json"
LON0, LAT0, LON1, LAT1 = -80.1950, 25.7700, -80.1180, 25.7905
M_PER_LON = 111320.0 * math.cos(math.radians(25.7803))
M_PER_LAT = 110540.0

def xy(lat, lon):
    return ((lon - LON0) * M_PER_LON, (lat - LAT0) * M_PER_LAT)  # meters, x east, z north

def r1(v): return round(float(v), 1)

nodes = {}
ways = []
for fn in sorted(glob.glob(TILES)):
    root = ET.parse(fn).getroot()
    for el in root:
        if el.tag == "node":
            nodes[el.get("id")] = (float(el.get("lat")), float(el.get("lon")))
        elif el.tag == "way":
            tags = {x.get("k"): x.get("v") for x in el.findall("tag")}
            refs = [n.get("ref") for n in el.findall("nd")]
            ways.append((el.get("id"), refs, tags))

def pts_of(refs):
    return [xy(*nodes[r]) for r in refs if r in nodes]

def simplify(points, eps):
    # Douglas-Peucker
    if len(points) < 3: return points
    def dseg(p, a, b):
        ax, ay = a; bx, by = b; px, py = p
        dx, dy = bx - ax, by - ay
        L = math.hypot(dx, dy)
        if L == 0: return math.hypot(px - ax, py - ay)
        return abs((py - ay) * dx - (px - ax) * dy) / L
    def rec(pts):
        if len(pts) < 3: return pts
        a, b = pts[0], pts[-1]
        i = max(range(1, len(pts) - 1), key=lambda k: dseg(pts[k], a, b))
        if dseg(pts[i], a, b) > eps:
            return rec(pts[:i + 1])[:-1] + rec(pts[i:])
        return [a, b]
    return rec(points)

def centroid(poly):
    n = len(poly)
    return (sum(p[0] for p in poly) / n, sum(p[1] for p in poly) / n)

def obb(poly):
    cx, cz = centroid(poly)
    # PCA for principal axis
    sxx = syy = sxy = 0.0
    for x, z in poly:
        dx, dz = x - cx, z - cz
        sxx += dx * dx; syy += dz * dz; sxy += dx * dz
    theta = 0.5 * math.atan2(2 * sxy, sxx - syy)
    c, s = math.cos(theta), math.sin(theta)
    us = [(x - cx) * c + (z - cz) * s for x, z in poly]
    vs = [-(x - cx) * s + (z - cz) * c for x, z in poly]
    w = (max(us) - min(us)) * 0.94
    d = (max(vs) - min(vs)) * 0.94
    return cx, cz, max(w, 2.0), max(d, 2.0), theta

def parse_height(tags, cx, cz):
    h = None
    if tags.get("height"):
        try: h = float(tags["height"].replace("m", "").strip())
        except ValueError: h = None
    if h is None and tags.get("building:levels"):
        try: h = float(tags["building:levels"]) * 3.2
        except ValueError: pass
    if h is None and tags.get("levels"):
        try: h = float(tags["levels"]) * 3.2
        except ValueError: pass
    if h is None:
        seed = int(abs(cx * 7 + cz * 13)) % 100 / 100.0
        h = 6.0 + seed * 9.0
        if tags.get("tourism") == "hotel" or tags.get("building") == "hotel":
            h = 18.0 + seed * 14.0
    return max(3.0, min(h, 160.0))

def district_kind(cx, cz, lon):
    if lon < -80.186: return 3   # Brickell/downtown towers
    if lon < -80.145: return 2   # causeway / bay islands
    if lon > -80.134: return 0   # South Beach / art-deco strip
    return 1                      # Miami Beach

DRIVABLE = {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link",
            "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified",
            "residential", "living_street", "service"}
WIDTHS = {"motorway": 15, "motorway_link": 7, "trunk": 13, "trunk_link": 7, "primary": 12,
          "primary_link": 7, "secondary": 11, "secondary_link": 7, "tertiary": 10,
          "tertiary_link": 7, "unclassified": 8, "residential": 8, "living_street": 6, "service": 5}

# --- land polygons (lon/lat) refined from geography; validated against coast ways below
ISLAND = [(-80.1190, 25.7700), (-80.1180, 25.7740), (-80.1190, 25.7790), (-80.1200, 25.7840),
          (-80.1215, 25.7905), (-80.1345, 25.7905), (-80.1370, 25.7850), (-80.1395, 25.7800),
          (-80.1410, 25.7750), (-80.1420, 25.7715), (-80.1400, 25.7700)]
MAINLAND = [(-80.1950, 25.7905), (-80.1860, 25.7905), (-80.1865, 25.7860), (-80.1860, 25.7810),
            (-80.1880, 25.7760), (-80.1910, 25.7720), (-80.1950, 25.7700)]
FISHER = [(-80.1590, 25.7730), (-80.1430, 25.7725), (-80.1425, 25.7700), (-80.1580, 25.7700)]
# bay islands (Venetian / Sunset / Star-Palm-Hibiscus chains + Watson Island),
# as thin lon/lat rectangles (lon0, lat0, lon1, lat1) approximating each isle strip
ISLE_STRIPS = [
    (-80.171, 25.7880, -80.157, 25.7905),   # Venetian north chain
    (-80.170, 25.7845, -80.157, 25.7870),   # Belle Isle strip
    (-80.157, 25.7818, -80.146, 25.7842),   # Sunset upper
    (-80.157, 25.7782, -80.146, 25.7804),   # Sunset mid
    (-80.157, 25.7746, -80.146, 25.7768),   # Sunset lower
    (-80.149, 25.7840, -80.141, 25.7868),   # Star Island
    (-80.150, 25.7795, -80.1415, 25.7822),  # Palm/Hibiscus
    (-80.185, 25.7785, -80.173, 25.7850),   # Watson Island
    (-80.195, 25.7700, -80.176, 25.7745),   # PortMiami / south shore blob
]
def in_strip(lon, lat):
    return any(a <= lon <= c and b <= lat <= d for a, b, c, d in ISLE_STRIPS)
ISLAND_POLYS = [ISLAND, MAINLAND, FISHER]

def in_poly(lon, lat, poly):
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % n]
        if (y1 > lat) != (y2 > lat):
            xi = (x2 - x1) * (lat - y1) / (y2 - y1) + x1
            if lon < xi: inside = not inside
    return inside

def is_land(lon, lat):
    return any(in_poly(lon, lat, p) for p in ISLAND_POLYS) or in_strip(lon, lat)

buildings, roads, paths, pois, parks, marinas, waters = [], [], [], [], [], [], []
seen_way_ids = set()
for way_id, refs, tags in ways:
    if way_id in seen_way_ids:  # border ways appear in multiple tiles; dedupe to avoid z-fighting/overlaps
        continue
    seen_way_ids.add(way_id)
    P = pts_of(refs)
    if len(P) < 2: continue
    hw = tags.get("highway", "")
    if "building" in tags and len(P) >= 4 and P[0] == P[-1]:
        poly = P[:-1]
        cx, cz = centroid(poly)
        clon = LON0 + cx / M_PER_LON; clat = LAT0 + cz / M_PER_LAT
        if not is_land(clon, clat): continue
        cx2, cz2, w, d, th = obb(poly)
        if w > 300 or d > 300: continue
        h = parse_height(tags, cx2, cz2)
        kind = district_kind(cx2, cz2, clon)
        if tags.get("tourism") == "hotel": kind = 5
        buildings.append([r1(cx2), r1(cz2), r1(w), r1(d), r1(h), round(th, 3), kind])
    elif hw in DRIVABLE:
        P = [(x, z) for x, z in P if 0 <= x <= (LON1 - LON0) * M_PER_LON and 0 <= z <= (LAT1 - LAT0) * M_PER_LAT]
        if len(P) < 2: continue
        sp = simplify(P, 1.5)
        if len(sp) < 2: continue
        try: lanes = max(1, min(8, int(tags.get("lanes", 2))))
        except ValueError: lanes = 2
        maxspeed = tags.get("maxspeed", "")
        roads.append({
            "p": [[r1(x), r1(z)] for x, z in sp],
            "w": WIDTHS.get(hw, 8) + (lanes - 2) * 1.6,
            "lanes": lanes,
            "bridge": 1 if tags.get("bridge") == "yes" else 0,
            "name": tags.get("name", "") if tags.get("name") else "",
            "hw": hw,
        })
    elif hw in ("pedestrian", "footway", "path", "cycleway", "steps", "living_street"):
        P = [(x, z) for x, z in P if 0 <= x <= (LON1 - LON0) * M_PER_LON and 0 <= z <= (LAT1 - LAT0) * M_PER_LAT]
        if len(P) < 2: continue
        sp = simplify(P, 1.0)
        if len(sp) >= 2:
            paths.append([[r1(x), r1(z)] for x, z in sp])
    elif tags.get("leisure") == "marina":
        cx, cz = centroid(P)
        marinas.append([r1(cx), r1(cz)])
    elif tags.get("leisure") in ("park", "garden", "pitch", "playground") and len(P) >= 4:
        sp = simplify(P[:-1] if P[0] == P[-1] else P, 2.0)
        if len(sp) >= 3:
            parks.append([[r1(x), r1(z)] for x, z in sp])
    elif tags.get("natural") == "water" and len(P) >= 4:
        sp = simplify(P[:-1] if P[0] == P[-1] else P, 2.0)
        if len(sp) >= 3:
            waters.append([[r1(x), r1(z)] for x, z in sp])

    # POIs from ways (nodes handled below)
    poi_type = None
    if tags.get("amenity") in ("restaurant", "cafe", "bar", "fast_food", "ice_cream", "bank",
                               "pharmacy", "fuel", "hospital", "school", "marketplace"):
        poi_type = tags["amenity"]
    elif tags.get("shop"):
        poi_type = "shop:" + tags["shop"]
    elif tags.get("tourism") in ("hotel", "attraction", "hostel"):
        poi_type = "tourism:" + tags["tourism"]
    elif tags.get("leisure") in ("fitness_centre", "nightclub", "casino"):
        poi_type = "leisure:" + tags["leisure"]
    if poi_type and P:
        cx, cz = centroid(P)
        pois.append([r1(cx), r1(cz), poi_type, tags.get("cuisine", "")])

# --- resolve OBB overlaps (adjacent L/T footprints): shrink overlapping pairs iteratively ---
def obb_overlap(a, b):
    axes = []
    for r in (a[5], b[5]):
        axes.append((math.cos(r), math.sin(r))); axes.append((-math.sin(r), math.cos(r)))
    dx, dz = b[0] - a[0], b[1] - a[1]
    def proj(o, ax):
        return (o[2] / 2) * abs(ax[0] * math.cos(o[5]) + ax[1] * math.sin(o[5])) + (o[3] / 2) * abs(-ax[0] * math.sin(o[5]) + ax[1] * math.cos(o[5]))
    return all(abs(dx * ax[0] + dz * ax[1]) <= proj(a, ax) + proj(b, ax) for ax in axes)

for _pass in range(30):
    grid = {}
    for i, b in enumerate(buildings):
        grid.setdefault((int(b[0] // 60), int(b[1] // 60)), []).append(i)
    shrunk = 0
    for i, a in enumerate(buildings):
        cx, cz = int(a[0] // 60), int(a[1] // 60)
        for gx in (cx - 1, cx, cx + 1):
            for gz in (cz - 1, cz, cz + 1):
                for j in grid.get((gx, gz), []):
                    if j <= i: continue
                    b = buildings[j]
                    if math.hypot(a[0] - b[0], a[1] - b[1]) > (math.hypot(a[2], a[3]) + math.hypot(b[2], b[3])) / 2 + 2: continue
                    if obb_overlap(a, b):
                        for o in (a, b):
                            o[2] = max(2.0, o[2] * 0.94); o[3] = max(2.0, o[3] * 0.94)
                        shrunk += 1
    print(f"overlap pass {_pass}: shrunk pairs {shrunk}")
    if not shrunk: break

# POI nodes
for nid, (lat, lon) in nodes.items():
    if not (LON0 <= lon <= LON1 and LAT0 <= lat <= LAT1): continue
    x, z = xy(lat, lon)
    # node tags were not stored in first pass; small second look (cheap: reparse only node tags)
    pois_nodes = None  # filled by second pass below
    break

# second pass just for node POIs (keeps memory OK at 73k nodes)
for fn in sorted(glob.glob(TILES)):
    root = ET.parse(fn).getroot()
    for el in root:
        if el.tag != "node": continue
        tags = {x.get("k"): x.get("v") for x in el.findall("tag")}
        poi_type = None
        if tags.get("amenity") in ("restaurant", "cafe", "bar", "fast_food", "ice_cream", "bank",
                                   "pharmacy", "fuel", "hospital", "school", "marketplace"):
            poi_type = tags["amenity"]
        elif tags.get("shop"):
            poi_type = "shop:" + tags["shop"]
        elif tags.get("tourism") in ("hotel", "attraction", "hostel"):
            poi_type = "tourism:" + tags["tourism"]
        if poi_type:
            x, z = xy(float(el.get("lat")), float(el.get("lon")))
            pois.append([r1(x), r1(z), poi_type, tags.get("cuisine", "")])

# heightfield grid: cell 25m. heights: land 0, water -3.2, smooth shore ramp by 1-cell blur
W_M = (LON1 - LON0) * M_PER_LON
H_M = (LAT1 - LAT0) * M_PER_LAT
CELL = 25.0
COLS = int(W_M / CELL) + 2
ROWS = int(H_M / CELL) + 2
heights = []
landflags = []
for r in range(ROWS):
    lat = LAT0 + (r + 0.5) * CELL / M_PER_LAT
    row, frow = [], []
    for c in range(COLS):
        lon = LON0 + (c + 0.5) * CELL / M_PER_LON
        land = is_land(lon, lat)
        landflags.append(1 if land else 0)
        row.append(0.0 if land else -3.2)
    heights.append(row)
# one blur pass for shore smoothness (only water cells adjacent to land rise a bit)
for r in range(ROWS):
    for c in range(COLS):
        if heights[r][c] < 0:
            nb = 0
            for dr, dc in ((1,0),(-1,0),(0,1),(0,-1)):
                rr, cc = r + dr, c + dc
                if 0 <= rr < ROWS and 0 <= cc < COLS and heights[rr][cc] >= 0: nb += 1
            if nb: heights[r][c] = -1.2

out = {
    "bbox": [LON0, LAT0, LON1, LAT1],
    "size": [round(W_M), round(H_M)],
    "cell": CELL, "cols": COLS, "rows": ROWS,
    "heights": [[round(h, 2) for h in row] for row in heights],
    "land": landflags,
    "buildings": buildings,
    "roads": roads,
    "paths": paths[:4000],
    "pois": pois,
    "parks": parks,
    "marinas": marinas,
    "waters": waters,
}
with open(OUT, "w") as f:
    json.dump(out, f, separators=(",", ":"))
print("buildings", len(buildings), "roads", len(roads), "paths", len(out["paths"]),
      "pois", len(pois), "parks", len(parks), "marinas", len(marinas), "waters", len(waters))
print("grid", COLS, "x", ROWS, "size_m", round(W_M), "x", round(H_M))
import os; print("out MB", round(os.path.getsize(OUT) / 1e6, 2))
from collections import Counter
print("building kinds", Counter(b[6] for b in buildings))
print("bridges", sum(r["bridge"] for r in roads))
