"""Join municipal height records to the shipped footprints. Requires Shapely 2.x."""

import argparse
import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from shapely import STRtree

from prepare_footprints import CITY_GIS, ORIGIN, geometry, layer, query

ROOT = Path(__file__).resolve().parents[1]
SERVICE = CITY_GIS + 'IT_GIS/CollegeStationInteractiveMap/MapServer/12'


def records(cache):
    cache.mkdir(parents=True, exist_ok=True)
    snapshot = cache / 'building-heights.json'
    if snapshot.exists():
        return json.loads(snapshot.read_text())
    where = 'LIDAR_HEIGHT > 0 OR BUILDING_HEIGHT > 0'
    ids = sorted(query(SERVICE, where=where, returnIdsOnly='true')['objectIds'])
    def fetch(start):
        values = query(SERVICE, where=where, orderByFields='OBJECTID', resultOffset=start,
                       resultRecordCount=750, outFields='OBJECTID,LIDAR_HEIGHT,BUILDING_HEIGHT',
                       returnGeometry='false')['features']
        return [r['attributes'] for r in values]
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = [r for group in pool.map(fetch, range(0, len(ids), 750)) for r in group]
    if sorted(a['OBJECTID'] for a in rows) != ids:
        raise ValueError('Height inventory changed during pagination')
    snapshot.write_text(json.dumps(rows, separators=(',', ':')))
    return rows


def physical_height(row):
    # Municipal dimensions are in feet. Store tenths of a meter, positive for
    # LiDAR, negative for the secondary building-height field.
    for field, sign in [('LIDAR_HEIGHT', 1), ('BUILDING_HEIGHT', -1)]:
        value = row.get(field)
        if value and 4 <= value <= 550:
            return sign * round(float(value) * .3048 * 10)
    return 0


def build(height_cache, footprint_cache, output):
    values = {int(a['OBJECTID']): physical_height(a) for a in records(height_cache)}
    inventory = json.loads((ROOT/'buildings/footprints.js').read_text().split('=', 1)[1].strip().removesuffix(';'))
    rows = inventory['buildings']
    result = {r[0]: values[int(r[0][1:])] for r in rows if r[0][0] == 'C' and values.get(int(r[0][1:]))}
    city = geometry(layer(footprint_cache, 'city', CITY_GIS + '_OpenData/OpenData_PDS/FeatureServer/3', 'OBJECTID', '1=1')[0])
    left, bottom, right, top = city.bounds
    extent = ','.join(map(str, (left-140, bottom-140, right+140, top+140)))
    source = layer(footprint_cache, 'foot', SERVICE, 'OBJECTID,FEATURE_TYPE,PROJECT_STATUS',
                   "(PROJECT_STATUS IS NULL OR PROJECT_STATUS IN ('CO - ISSUED','EXISTING'))", extent)
    municipal = [r for r in source if values.get(r['attributes']['OBJECTID'])]
    shapes = [geometry(f) for f in municipal]
    tree = STRtree(shapes)
    for key, _, _, _, _, rings in rows:
        if not key.startswith('T'):
            continue
        # Both polygons must describe the same structure, including courtyards.
        g = geometry({'geometry': {'rings': [[(ORIGIN[0]+x, ORIGIN[1]-y) for x, y in zip(r[::2], r[1::2])] for r in rings]}})
        if g.is_empty or not g.area:
            continue
        matches = []
        for i in tree.query(g, predicate='intersects'):
            other = shapes[i]
            overlap = g.intersection(other).area
            if overlap >= .85*g.area and overlap >= .85*other.area:
                matches.append(municipal[i]['attributes']['OBJECTID'])
        if len(matches) == 1:
            result[key] = values[matches[0]]
    output.write_text('window.BUILDING_HEIGHTS='+json.dumps(result, separators=(',', ':'))+';\n')
    print('Joined heights:', Counter(('LiDAR' if h > 0 else 'inventory', k[0]) for k, h in result.items()))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('height_cache', type=Path)
    parser.add_argument('footprint_cache', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT/'city/heights.js')
    args = parser.parse_args()
    build(args.height_cache, args.footprint_cache, args.output)
