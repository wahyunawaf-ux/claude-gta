#!/usr/bin/env python3
"""Generate audit map PNGs from the game data + latest bench report.
1) ground-coverage map: land/water grid colored by height, road probe points pass/fail.
2) building overlap map: OBB footprints, remaining SAT-overlap pairs highlighted red.
3) district density map: buildings/roads/pois per district band (west->east strips).
Data (c) OpenStreetMap contributors, ODbL.
"""
import json, math, random
from PIL import Image, ImageDraw

DATA = json.load(open("/data/home/projects/gta/public/data/miami.json"))
REPORT = json.load(open("/data/home/projects/gta/report.json"))
OUT = "/data/home/projects/gta/tools/audit"
import os
os.makedirs(OUT, exist_ok=True)
W, H = DATA["size"]
S = 1400 / W  # px per meter (x)
def PX(x, zN):
    return (x * S, 900 - zN * S)  # canvas 1400x900 approx (H_m*S ~ 317) -> use dynamic below

CW, CH = 1400, 380
def px(x, zN):
    return (x * S, CH - zN * S)

img = Image.new("RGB", (CW, CH), (10, 26, 40))
dr = ImageDraw.Draw(img)
# land/water from height grid
heights, cols, rows, cell = DATA["heights"], DATA["cols"], DATA["rows"], DATA["cell"]
for r in range(rows):
    for c in range(cols):
        h = heights[r][c]
        col = (180, 158, 110) if h < -0.05 else ((190, 175, 130) if c * cell > 7280 else (128, 124, 112))
        x0, y1 = px(c * cell, r * cell)
        dr.rectangle([x0, y1 - cell * S, x0 + cell * S + 1, y1], fill=col)
# roads
for road in DATA["roads"]:
    pts = [px(x, z) for x, z in road["p"]]
    if len(pts) > 1:
        dr.line(pts, fill=(210, 210, 205), width=1)
# buildings
for b in DATA["buildings"]:
    x, y = px(b[0], b[1])
    dr.ellipse([x - 1.5, y - 1.5, x + 1.5, y + 1.5], fill=(70, 90, 120))
# ground probe points (recomputed sample: every 7th graph-ish road point)
probe = REPORT["audits"]["groundProbe"]
dr.text((10, 8), f"GROUND AUDIT checked={probe['checked']} misses={probe['misses']} skipped={probe['skipped']} maxErr={probe['maxErr']}m  (roads drawn white, buildings blue dots)", fill=(255, 255, 120))
img.save(f"{OUT}/audit-ground.png")
print("wrote audit-ground.png")

# --- overlap map ---
def obb_overlap(a, b):
    axes = []
    for r in (a[5], b[5]):
        axes.append((math.cos(r), math.sin(r))); axes.append((-math.sin(r), math.cos(r)))
    dx, dz = b[0] - a[0], b[1] - a[1]
    def proj(o, ax):
        return (o[2] / 2) * abs(ax[0] * math.cos(o[5]) + ax[1] * math.sin(o[5])) + (o[3] / 2) * abs(-ax[0] * math.sin(o[5]) + ax[1] * math.cos(o[5]))
    return all(abs(dx * ax[0] + dz * ax[1]) <= proj(a, ax) + proj(b, ax) for ax in axes)

img2 = Image.new("RGB", (CW, CH), (18, 18, 24))
d2 = ImageDraw.Draw(img2)
bad = set()
bs = DATA["buildings"]
grid = {}
for i, b in enumerate(bs):
    grid.setdefault((int(b[0] // 60), int(b[1] // 60)), []).append(i)
for i, a in enumerate(bs):
    cx, cz = int(a[0] // 60), int(a[1] // 60)
    for gx in (cx - 1, cx, cx + 1):
        for gz in (cz - 1, cz, cz + 1):
            for j in grid.get((gx, gz), []):
                if j <= i: continue
                b = bs[j]
                if math.hypot(a[0] - b[0], a[1] - b[1]) > (math.hypot(a[2], a[3]) + math.hypot(b[2], b[3])) / 2 + 2: continue
                if obb_overlap(a, b):
                    bad.add(i); bad.add(j)
for i, b in enumerate(bs):
    x, y = px(b[0], b[1])
    col = (255, 60, 60) if i in bad else (90, 110, 140)
    r = 3 if i in bad else 1.6
    d2.ellipse([x - r, y - r, x + r, y + r], fill=col)
d2.text((10, 8), f"BUILDING OVERLAP AUDIT: {len(bad)//2} overlapping pairs remain (red) of {len(bs)} buildings", fill=(255, 255, 120))
img2.save(f"{OUT}/audit-overlaps.png")
print("wrote audit-overlaps.png bad buildings:", len(bad))

# --- district density bars ---
img3 = Image.new("RGB", (CW, CH), (12, 20, 28))
d3 = ImageDraw.Draw(img3)
bands = [("Downtown/Brickell", 0, 1200), ("Bay islands/causeway", 1200, 3300), ("Venetian/Sunset", 3300, 5200), ("Miami Beach mid", 5200, 6600), ("South Beach", 6600, 7800)]
stats = []
for name, x0, x1 in bands:
    nb = sum(1 for b in bs if x0 <= b[0] < x1)
    nr = sum(1 for r in DATA["roads"] if x0 <= r["p"][0][0] < x1)
    length_m = sum(math.hypot(r["p"][i][0] - r["p"][i - 1][0], r["p"][i][1] - r["p"][i - 1][1]) for r in DATA["roads"] if x0 <= r["p"][0][0] < x1 for i in range(1, len(r["p"])))
    np_ = sum(1 for p in DATA["pois"] if x0 <= p[0] < x1)
    stats.append((name, nb, nr, length_m / 1000.0, np_))
    per_km = (nb + np_) / max(0.1, length_m / 1000.0)
    print(name, f"buildings={nb} roads={nr} roadKm={length_m/1000:.1f} pois={np_} propsPerKm~{per_km:.0f}")
maxv = max((s[4] for s in stats)) or 1
y = 50
for name, nb, nr, km, np_ in stats:
    d3.text((20, y), f"{name}: {nb} bld, {km:.1f} km roads, {np_} POIs", fill=(230, 230, 230))
    d3.rectangle([20, y + 18, 20 + 600, y + 30], outline=(90, 90, 90))
    d3.rectangle([20, y + 18, 20 + 600 * (np_ / maxv), y + 30], fill=(55, 200, 180))
    y += 56
d3.text((10, 8), "DISTRICT DENSITY (buildings / road-km / POIs per west-east band)", fill=(255, 255, 120))
img3.save(f"{OUT}/audit-density.png")
print("wrote audit-density.png")
