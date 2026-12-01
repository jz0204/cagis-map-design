"""Build observed land-cover snapshots, five-year change and a conditional 2027–2040 model.

The raster cache is produced by prepare_data.py. The vector cache can be empty.
Run with GDAL, NumPy, SciPy and Pillow.
"""

import argparse
import base64
import io
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import numpy as np
from osgeo import gdal, ogr, osr
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter

ROOT = Path(__file__).resolve().parents[1]
CITY = 'https://gis.cstx.gov/csgis/rest/services/'
WEB_BOX = (-10732000, 3567800, -10706000, 3590200)
WIDE_BOX = (-10745000, 3558200, -10693000, 3599800)
YEARS = range(1985, 2026, 5)
PLAN_TYPES = {'Suburban Residential', 'Mixed Residential', 'Urban Residential', 'Neighborhood Center',
              'Business Center', 'Neighborhood Commercial', 'General Commercial', 'Urban Center',
              'Estate Residential', 'Medical', 'Redevelopment Areas'}
MAJOR_ROADS = {'FREEWAY', 'MAJOR ARTERIAL', 'MINOR ARTERIAL', 'MAJOR COLLECTOR'}
PALETTE = {0: 'eaece7', 11: 'a9cedc', 21: 'e6e8dc', 22: 'eeebe5', 23: 'e8e6e2', 24: 'e5e2df',
           31: 'e8e3d7', 41: 'bbd1b3', 42: 'b3cdae', 43: 'bed1b7', 52: 'd1dcc3', 71: 'e2e6ce',
           81: 'e5e7d5', 82: 'e9e6d5', 90: 'bed5c5', 95: 'c9dcca'}


def vector(cache, name, service, field):
    file = cache / (name + '.json')
    if file.exists():
        return json.loads(file.read_text())
    def query(**parameters):
        with urlopen(CITY + service + '/query?' + urlencode(dict(f='json', **parameters)), timeout=90) as response:
            data = json.load(response)
        if 'error' in data:
            raise ValueError(data['error'])
        return data
    ids = sorted(query(where='1=1', geometry=','.join(map(str, WEB_BOX)), geometryType='esriGeometryEnvelope',
                       inSR=3857, spatialRel='esriSpatialRelIntersects', returnIdsOnly='true')['objectIds'])
    features = []
    for start in range(0, len(ids), 75):
        page = ids[start:start+75]
        features.extend(query(objectIds=','.join(map(str, page)), outFields='OBJECTID,'+field,
                              returnGeometry='true', outSR=3857, maxAllowableOffset=.45, geometryPrecision=2)['features'])
    if sorted(f['attributes']['OBJECTID'] for f in features) != ids:
        raise ValueError('Incomplete '+name+' layer')
    file.write_text(json.dumps(features, separators=(',', ':')))
    return features


def png(image):
    stream = io.BytesIO()
    image.save(stream, format='PNG', optimize=True)
    return 'data:image/png;base64,'+base64.b64encode(stream.getvalue()).decode('ascii')


def surfaces(reference, geometries, source_crs, all_touched=False):
    storage = ogr.GetDriverByName('Memory').CreateDataSource('features')
    layer = storage.CreateLayer('features', source_crs)
    for geometry in geometries:
        feature = ogr.Feature(layer.GetLayerDefn())
        feature.SetGeometry(geometry)
        layer.CreateFeature(feature)
    grid = local_raster(reference)
    gdal.RasterizeLayer(grid, [1], layer, burn_values=[1], options=['ALL_TOUCHED=TRUE'] if all_touched else [])
    return grid.ReadAsArray().astype(bool)


def local_raster(reference, values=None):
    grid = gdal.GetDriverByName('MEM').Create('', reference.RasterXSize, reference.RasterYSize, 1, gdal.GDT_Byte)
    grid.SetGeoTransform(reference.GetGeoTransform())
    grid.SetProjection(reference.GetProjection())
    if values is not None:
        grid.GetRasterBand(1).WriteArray(values)
    return grid


def project(source, wide=False):
    width, height = (1300, 1040) if wide else (1040, 896)
    return gdal.Warp('', source, format='MEM', dstSRS='EPSG:3857', outputBounds=WIDE_BOX if wide else WEB_BOX,
                     width=width, height=height, resampleAlg='near').ReadAsArray()


def esri(features):
    for row in features:
        yield ogr.CreateGeometryFromEsriJson(json.dumps(row['geometry']))


def building_polygons(inventory):
    x0, y0 = inventory['origin']
    for building in inventory['buildings']:
        for coordinates in building[-1]:
            ring = ogr.Geometry(ogr.wkbLinearRing)
            for x, y in zip(coordinates[::2], coordinates[1::2]):
                ring.AddPoint_2D(x0+x, y0-y)
            ring.CloseRings()
            polygon = ogr.Geometry(ogr.wkbPolygon)
            polygon.AddGeometry(ring)
            yield polygon


def build(rasters, vectors, output):
    gdal.UseExceptions()
    vectors.mkdir(parents=True, exist_ok=True)
    ref = gdal.Open(str(rasters/'2025.tif'))
    web = osr.SpatialReference()
    web.ImportFromEPSG(3857)
    boundary = json.loads((rasters/'boundary.json').read_text())['features']
    inside = surfaces(ref, esri(boundary), ref.GetSpatialRef())
    images, changes, developed_counts = [], [], []
    prior = None
    colors = [0]*768
    for code, rgb in PALETTE.items():
        colors[code*3:code*3+3] = bytes.fromhex(rgb)
    for year in YEARS:
        source = gdal.Open(str(rasters/f'{year}.tif'))
        if source.GetGeoTransform() != ref.GetGeoTransform() or source.GetProjection() != ref.GetProjection():
            raise ValueError(f'Grid mismatch in {year}')
        cover = source.ReadAsArray()
        developed = np.isin(cover, [22, 23, 24])
        developed_counts.append(int((developed & inside).sum()))
        observed = project(source, wide=True)
        surface = Image.frombytes('P', (1300, 1040), observed.tobytes())
        surface.putpalette(colors)
        images.append(png(surface))
        if prior is not None:
            change = np.zeros_like(cover, dtype='uint8')
            change[inside & developed & ~prior] = 1
            change[inside & prior & ~developed] = 2
            change_image = Image.frombytes('P', (1040, 896), project(local_raster(ref, change)).tobytes())
            change_image.putpalette([0, 0, 0, 185, 88, 44, 43, 127, 123]+[0]*759)
            change_image.info['transparency'] = bytes([0, 156, 170])
            changes.append(png(change_image))
        if year == 2015:
            decade_start = developed.copy()
        prior = developed
    plan_rows = vector(vectors, 'landuse', '_OpenData/OpenData_PDS/MapServer/18', 'FLU_Description')
    parks = vector(vectors, 'parks', 'IT_GIS/CollegeStationInteractiveMap/MapServer/13', 'PARK_NAME')
    roads = vector(vectors, 'roads', 'IT_GIS/CollegeStationInteractiveMap/MapServer/6', 'FSC')
    plan = surfaces(ref, esri(f for f in plan_rows if f['attributes']['FLU_Description'] in PLAN_TYPES), web)
    park = surfaces(ref, esri(parks), web, True)
    major = surfaces(ref, esri(f for f in roads if f['attributes']['FSC'] in MAJOR_ROADS), web, True)
    inventory = json.loads((ROOT/'buildings/footprints.js').read_text().split('=', 1)[1].strip().removesuffix(';'))
    occupied = surfaces(ref, building_polygons(inventory), web, True)
    capacity = inside & plan & ~occupied & ~park & np.isin(cover, [31, 41, 42, 43, 52, 71, 81, 82])
    rate = (developed_counts[-1]-developed_counts[-3])/10
    distance_to_roads = np.minimum(distance_transform_edt(~major), 45)
    recent_density = gaussian_filter((developed & ~decade_start).astype(float), sigma=8)
    fixed_score = .34*distance_to_roads-12*recent_density
    ranks, counts = [], []
    for pace in (.5, 1, 1.5):
        fill, available = developed.copy(), capacity.copy()
        arrival, annual = np.zeros_like(cover, dtype='uint8'), []
        allocated = 0
        for step in range(1, 15):
            scores = distance_transform_edt(~fill)+fixed_score
            candidates = np.flatnonzero(available)
            ordered = candidates[np.argsort(scores.flat[candidates], kind='stable')]
            chosen = ordered[:max(0, round(step*rate*pace)-allocated)]
            arrival.flat[chosen] = step
            fill.flat[chosen], available.flat[chosen] = True, False
            allocated += len(chosen)
            annual.append(allocated)
        assert np.all(capacity[arrival > 0]) and allocated == np.count_nonzero(arrival)
        ranks.append(project(local_raster(ref, arrival)))
        counts.append(annual)
    data = dict(images=images, changes=changes, years=list(YEARS), ranks=png(Image.fromarray(np.dstack(ranks))),
                counts=counts, annualCells=rate, capacity=int(capacity.sum()))
    output.write_text('window.CITY_LAND='+json.dumps(data, separators=(',', ':'))+';\n')
    print('Annual developed cells', rate, 'capacity', data['capacity'], '2040 cumulative cells', [a[-1] for a in counts])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('raster_cache', type=Path)
    parser.add_argument('vector_cache', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT/'city/land.js')
    args = parser.parse_args()
    build(args.raster_cache, args.vector_cache, args.output)
