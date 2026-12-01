"""Rebuild buildings/footprints.js from the city and university inventories (Shapely 2.x).

Use an empty cache to acquire a new snapshot. A refresh can change counts and coverage.
"""

import argparse
import json
import math
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import shapely
from shapely.geometry import Polygon
from shapely.strtree import STRtree

CITY_GIS = "https://gis.cstx.gov/csgis/rest/services/"
UNIVERSITY = "https://gis.tamu.edu/arcgis/rest/services/FCOR/TAMU_Basemap_20261008/MapServer"
ORIGIN = (-10732000, 3590200)
SIZE = (26000, 22400)
NAMES = {
    "LOW-DENSITY RESIDENTIAL": "Residential building", "HIGH-DENSITY RESIDENTIAL": "Multifamily building",
    "SCHOOL": "School", "HOSPITAL": "Hospital", "BANK": "Bank", "MALL": "Shopping center",
    "COMMERCIAL": "Commercial building",
}
PLACES = [
    ("Texas A&M", -96.3416, 30.6160), ("Easterwood Airport", -96.3635, 30.5886),
    ("Post Oak Mall", -96.3025, 30.6240), ("Wellborn", -96.3006, 30.5340),
    ("Lick Creek Park", -96.2118, 30.5637), ("Southwood Valley", -96.303, 30.5853),
]


def query(service, **params):
    url = service + "/query?" + urlencode(dict(f="json", **params), safe=",")
    with urlopen(url, timeout=90) as response:
        data = json.load(response)
    if "error" in data:
        raise ValueError(data["error"])
    return data


def layer(cache, name, service, fields, where, view=None):
    area = {} if view is None else dict(geometry=view, geometryType="esriGeometryEnvelope",
                                        inSR=3857, spatialRel="esriSpatialRelIntersects")
    # Save the ID ordering so that a resumed download can't silently mix page boundaries.
    manifest = cache / (name + "-ids.json")
    if manifest.exists():
        ids = json.loads(manifest.read_text())
    else:
        ids = sorted(query(service, where=where, returnIdsOnly="true", **area)["objectIds"])
        manifest.write_text(json.dumps(ids))

    def page(index):
        expected = ids[index:index + 150]
        path = cache / f"{name}-small-{index//150}.json"
        if path.exists():
            rows = json.loads(path.read_text())
        else:
            rows = query(service, objectIds=",".join(map(str, expected)), outFields=fields,
                         returnGeometry="true", outSR=3857, geometryPrecision=2,
                         maxAllowableOffset=.18 if name == "foot" else .3)["features"]
            path.write_text(json.dumps(rows, separators=(",", ":")))
        if sorted(r["attributes"]["OBJECTID"] for r in rows) != expected:
            raise ValueError(f"Incomplete or inconsistent page {path}")
        return rows

    with ThreadPoolExecutor(max_workers=4) as pool:
        return [row for page_rows in pool.map(page, range(0, len(ids), 150)) for row in page_rows]


def geometry(feature):
    rings = feature["geometry"]["rings"]
    if len(rings) == 1:
        polygon = Polygon(rings[0])
        return polygon if polygon.is_valid else shapely.make_valid(polygon)
    result = Polygon()
    for ring in rings:
        if len(ring) >= 4:
            result = result.symmetric_difference(shapely.make_valid(Polygon(ring)))
    return result


def local(x, y):
    return [round(x - ORIGIN[0]), round(ORIGIN[1] - y)]


def outline(g):
    if g.geom_type in ("MultiPolygon", "GeometryCollection"):
        return [r for part in g.geoms for r in outline(part)]
    if g.geom_type != "Polygon":
        return []
    result = []
    for ring in [g.exterior, *g.interiors]:
        encoded = []
        for x, y in ring.coords:
            point = local(x, y)
            if point != encoded[-2:]:
                encoded.extend(point)
        if len(encoded) >= 8:
            result.append(encoded[:-2])
    return result


def recorded_year(value):
    s = str(value or "").strip()
    return int(s) if s.isdigit() and 1800 <= int(s) <= 2026 else 0


def university_buildings(cache, city):
    rows, polygons = [], []
    for part in [2, 3]:
        path = cache / f"campus-{part}.json"
        if not path.exists():
            data = query(f"{UNIVERSITY}/{part}", where="1=1", geometry="-10730000,3569900,-10708350,3588670",
                         geometryType="esriGeometryEnvelope", inSR=3857, spatialRel="esriSpatialRelIntersects",
                         outFields="OBJECTID,BldgName,BldgYear,IsBldg", outSR=3857,
                         maxAllowableOffset=.18, geometryPrecision=2)
            path.write_text(json.dumps(data))
        data = json.loads(path.read_text())
        if data.get("exceededTransferLimit"):
            raise ValueError("University layer requires pagination")
        for f in data["features"]:
            a = f["attributes"]
            if str(a["IsBldg"]).strip() != "Y":
                continue
            g = geometry(f)
            if g.is_empty or not city.covers(g.representative_point()):
                continue
            rings = outline(g)
            if rings:
                name = (a["BldgName"] or "").strip()
                rows.append([f"T{part}-{a['OBJECTID']}", recorded_year(a["BldgYear"]), "T", "Campus building", name, rings])
                polygons.append(g)
    return rows, polygons


def build(cache, output):
    cache.mkdir(parents=True, exist_ok=True)
    city = geometry(layer(cache, "city", CITY_GIS + "_OpenData/OpenData_PDS/FeatureServer/3",
                          "OBJECTID", "1=1")[0])
    xmin, ymin, xmax, ymax = city.bounds
    bbox = ",".join(map(str, [xmin-140, ymin-140, xmax+140, ymax+140]))
    feet = layer(cache, "foot", CITY_GIS + "IT_GIS/CollegeStationInteractiveMap/MapServer/12",
                 "OBJECTID,FEATURE_TYPE,PROJECT_STATUS", "(PROJECT_STATUS IS NULL OR PROJECT_STATUS IN ('CO - ISSUED','EXISTING'))", bbox)
    properties = layer(cache, "parcel", CITY_GIS + "_PublicUse/PublicUse_PDS/MapServer/0",
                       "OBJECTID,YEARBUILT,ImpCnt", "1=1", bbox)
    roofs = [geometry(f) for f in feet]
    parcels = [geometry(f) for f in properties]
    anchors = shapely.point_on_surface(roofs)
    roof_index, parcel_index = STRtree(parcels).query(anchors, predicate="intersects")
    occupancy = Counter(parcel_index)
    candidates = defaultdict(list)
    for i, j in zip(roof_index, parcel_index):
        candidates[i].append(j)
    rows, campus = university_buildings(cache, city)
    campus_tree = STRtree(campus)
    for i, (f, g) in enumerate(zip(feet, roofs)):
        if g.is_empty or not city.covers(anchors[i]):
            continue
        overlap = sum(g.intersection(campus[j]).area for j in campus_tree.query(g, predicate="intersects"))
        if overlap > g.area * .45:
            continue
        rings = outline(g)
        if not rings:
            continue
        year = 0
        if len(candidates[i]) == 1 and g.area:
            j = candidates[i][0]
            a = properties[j]["attributes"]
            if occupancy[j] == 1 and a["ImpCnt"] == 1 and g.intersection(parcels[j]).area >= .95*g.area:
                year = recorded_year(a["YEARBUILT"])
        a = f["attributes"]
        rows.append([f"C{a['OBJECTID']}", year, "P" if year else "U",
                     NAMES.get(a["FEATURE_TYPE"], "Mapped building"), "", rings])
    types = sorted({r[3] for r in rows})
    for row in rows:
        row[3] = types.index(row[3])
    rows.sort(key=lambda r: r[0])
    places = [[name, *local(6378137*math.radians(lon), 6378137*math.log(math.tan(math.pi/4+math.radians(lat)/2)))]
              for name, lon, lat in PLACES]
    data = dict(buildings=rows, types=types, boundary=outline(city), places=places, origin=list(ORIGIN),
                width=SIZE[0], height=SIZE[1])
    output.write_text("window.BUILDINGS=" + json.dumps(data, separators=(",", ":")) + ";\n")
    print(len(rows), "footprints,", sum(bool(r[1]) for r in rows), "dated")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "buildings/footprints.js")
    args = parser.parse_args()
    build(args.cache, args.output)
