"""Download public campus ground features and produce the local detail layer for the city map."""

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
SERVICE = 'https://gis.tamu.edu/arcgis/rest/services/FCOR/TAMU_Basemap_20261008/MapServer/'
ORIGIN = (-10732000, 3590200)
AREA = dict(geometry='-10732000,3567800,-10706000,3590200', geometryType='esriGeometryEnvelope',
            spatialRel='esriSpatialRelIntersects', inSR=3857)
LAYERS = {'parking': [9, 10], 'pavement': [13], 'driveways': [19], 'sidewalks': [18], 'steps': [15], 'ramps': [16],
          'water': [14, 53], 'gardens': [58], 'runways': [49], 'fields': [27, 30, 33, 36, 39, 42, 45, 48],
          'markings': [26, 29, 32, 35, 38, 41, 44, 47]}


def query(layer, **params):
    with urlopen(SERVICE+str(layer)+'/query?'+urlencode(dict(f='json', **params)), timeout=90) as response:
        result = json.load(response)
    if 'error' in result:
        raise ValueError(result['error'])
    return result


def records(layer_id, cache):
    path = cache/f'ground-{layer_id}.json'
    if path.exists():
        return json.loads(path.read_text())
    selection = query(layer_id, where='1=1', returnIdsOnly='true', **AREA)
    ids = sorted(selection['objectIds'] or [])
    oid = selection['objectIdFieldName']
    field = oid+',Common_Name,Species,Status,Date_Planted,Date_Removed' if layer_id == 4 else oid
    def page(start):
        part = ids[start:start+150]
        result = query(layer_id, objectIds=','.join(map(str, part)), outFields=field, returnGeometry='true',
                       outSR=3857, maxAllowableOffset=.35, geometryPrecision=1)['features']
        if sorted(r['attributes'][oid] for r in result) != part:
            raise ValueError(f'Incomplete geometry in layer {layer_id}')
        return result
    with ThreadPoolExecutor(max_workers=4) as pool:
        result = [r for group in pool.map(page, range(0, len(ids), 150)) for r in group]
    path.write_text(json.dumps(result, separators=(',', ':')))
    return result


def year(value):
    if isinstance(value, (int, float)) and value:
        return datetime.fromtimestamp(value/1000, timezone.utc).year
    return 0


def local(x, y):
    return round(x-ORIGIN[0]), round(ORIGIN[1]-y)


def encode(line, polygon):
    points = []
    for x, y, *_ in line:
        point = local(x, y)
        if not points or points[-1] != point:
            points.append(point)
    if polygon and points[0] == points[-1]:
        points.pop()
    return [v for point in points for v in point] if len(points) >= (3 if polygon else 2) else []


def build(cache, output):
    cache.mkdir(parents=True, exist_ok=True)
    groups = {}
    for key, layers in LAYERS.items():
        rings = []
        for layer in layers:
            for feature in records(layer, cache):
                geometry = feature.get('geometry') or {}
                for ring in geometry.get('rings', geometry.get('paths', [])):
                    if ring:
                        path = encode(ring, 'rings' in geometry)
                        if path:
                            rings.append(path)
        groups[key] = rings
    trees, names = [], {}
    for row in records(4, cache):
        attr, point = row['attributes'], row.get('geometry')
        status = str(attr['Status'] or '').lower()
        if not point or year(attr['Date_Removed']) or status in ('removed', 'dead', 'stump'):
            continue
        name = str(attr['Common_Name'] or attr['Species'] or 'Tree').strip()
        index = names.setdefault(name, len(names))
        trees.append([*local(point['x'], point['y']), index, year(attr['Date_Planted'])])
    data = dict(geometry=groups, treeNames=list(names), trees=trees)
    output.write_text('window.CAMPUS_GROUND='+json.dumps(data, separators=(',', ':'))+';\n')
    print('Campus detail paths', {k: len(v) for k, v in groups.items()}, 'trees', len(trees))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT/'city/campus.js')
    args = parser.parse_args()
    build(args.cache, args.output)
