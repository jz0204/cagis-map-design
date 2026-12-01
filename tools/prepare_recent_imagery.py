"""Package fall 2024 USDA NAIP imagery for the city in the atlas coordinate system.

Requires Pillow and Shapely 2. The public STAC catalog and crop service provide the
original RGB bands, resampled to a north-up grid. Downloads resume tile by tile.
"""
import argparse
import io
import json
import math
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

from PIL import Image
from shapely.geometry import Polygon, box

ROOT = Path(__file__).resolve().parents[1]
STAC = 'https://planetarycomputer.microsoft.com/api/stac/v1/search'
CROP = 'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/'
RADIUS = 6378137
TILE, PIXELS = 1536, 2048
OVERVIEW_SCALE = 12
CAMPUS = (5400, 6550, 3100, 2530)


def download(url):
    for attempt in range(5):
        try:
            with urlopen(url, timeout=90) as response:
                return response.read()
        except OSError:
            if attempt == 4:
                raise
            time.sleep(2**attempt)


def lonlat(x, y):
    return (math.degrees(x/RADIUS), math.degrees(math.atan(math.sinh(y/RADIUS))))


def mercator(lon, lat):
    return RADIUS*math.radians(lon), RADIUS*math.asinh(math.tan(math.radians(lat)))


def catalog(origin, size, cache):
    left, top = origin
    bbox = (*lonlat(left-TILE, top-size[1]-TILE), *lonlat(left+size[0]+TILE, top+TILE))
    path = cache/'naip-2024-city.json'
    if not path.exists():
        params = dict(collections='naip', datetime='2024-01-01/2024-12-31', bbox=','.join(map(str,bbox)), limit=100)
        path.write_bytes(download(STAC+'?'+urlencode(params)))
    data = json.loads(path.read_bytes())
    if any(link['rel']=='next' for link in data['links']):
        raise ValueError('Paginate the STAC results before building this mosaic')
    return [(f['id'], Polygon([mercator(*p[:2]) for p in f['geometry']['coordinates'][0]]))
            for f in data['features'] if f['properties']['gsd']==.6]


def crop(scenes, bounds, size):
    area = box(*bounds)
    result = Image.new('RGBA', size)
    overlaps = [(g.intersection(area).area, key) for key, g in scenes if g.intersects(area)]
    for overlap, key in sorted(overlaps, reverse=True):
        if overlap < 5:
            continue
        params = [('collection','naip'),('item',key),('assets','image'),
                  ('bidx',1),('bidx',2),('bidx',3),('coord_crs','EPSG:3857'),
                  ('dst_crs','EPSG:3857'),('reproject','bilinear'),('return_mask','true')]
        url = CROP+','.join(map(str,bounds))+f'/{size[0]}x{size[1]}.webp?'+urlencode(params)
        tile = Image.open(io.BytesIO(download(url))).convert('RGBA')
        if tile.size != size:
            raise ValueError(f'Unexpected image size {tile.size} for {key}')
        # The best-covering scene is on top; fill only its nodata from neighbors.
        tile.alpha_composite(result)
        result = tile
        if result.getchannel('A').getextrema()[0] == 255:
            break
    return result


def build(cache, workers):
    cache.mkdir(parents=True, exist_ok=True)
    root = ROOT/'buildings/recent'
    root.mkdir(exist_ok=True)
    data = json.loads((ROOT/'buildings/footprints.js').read_text().split('=',1)[1].strip().rstrip(';'))
    ox, oy = data['origin']
    width, height = data['width'], data['height']
    city = Polygon()
    for ring in data['boundary']:
        city = city.symmetric_difference(Polygon(list(zip(ring[::2],ring[1::2]))).buffer(0))
    scenes = catalog((ox,oy),(width,height),cache)
    if not scenes:
        raise ValueError('No NAIP coverage')
    def bounds(x, y, w, h):
        return (ox+x, oy-y-h, ox+x+w, oy-y)
    keys = [(x,y) for x in range(math.ceil(width/TILE)) for y in range(math.ceil(height/TILE))
            if city.intersects(box(x*TILE,y*TILE,(x+1)*TILE,(y+1)*TILE))]
    def make(key):
        x,y = key
        dest = root/f'{x}-{y}.webp'
        if not dest.exists():
            im = crop(scenes,bounds(x*TILE,y*TILE,TILE,TILE),(PIXELS,PIXELS))
            if im.getchannel('A').getextrema()[0] != 255:
                raise ValueError(f'Incomplete coverage for city tile {key}')
            tmp = dest.with_suffix('.part')
            im.convert('RGB').save(tmp,format='WEBP',quality=83,method=4)
            tmp.replace(dest)
        return key
    with ThreadPoolExecutor(workers) as pool:
        for n, key in enumerate(pool.map(make,keys),1):
            if n%12==0: print('NAIP detail',n,'/',len(keys),flush=True)
    overview = Image.new('RGB',(math.ceil(width/OVERVIEW_SCALE),math.ceil(height/OVERVIEW_SCALE)))
    def overview_section(key):
        x,y = key
        w,h = min(6144,width-x),min(6144,height-y)
        target = (math.ceil(w/OVERVIEW_SCALE),math.ceil(h/OVERVIEW_SCALE))
        return (x//OVERVIEW_SCALE,y//OVERVIEW_SCALE),crop(scenes,bounds(x,y,w,h),target)
    sections = [(x,y) for x in range(0,width,6144) for y in range(0,height,6144)]
    with ThreadPoolExecutor(workers) as pool:
        for pos, im in pool.map(overview_section,sections):
            if im.getchannel('A').getextrema()[0]!=255: raise ValueError(f'Incomplete overview at {pos}')
            overview.paste(im,pos)
    overview.save(root/'overview.webp',quality=86,method=5)
    cx,cy,cw,ch = CAMPUS
    campus = Image.new('RGB',(round(cw*PIXELS/TILE),round(ch*PIXELS/TILE)))
    for tx,ty in keys:
        if tx*TILE < cx+cw and (tx+1)*TILE > cx and ty*TILE < cy+ch and (ty+1)*TILE > cy:
            with Image.open(root/f'{tx}-{ty}.webp') as im:
                campus.paste(im,(round((tx*TILE-cx)*PIXELS/TILE),round((ty*TILE-cy)*PIXELS/TILE)))
    campus.thumbnail((2500,2500),Image.Resampling.LANCZOS)
    campus.save(root/'campus.webp',quality=84)
    manifest = dict(span=TILE, pixels=PIXELS, keys=keys, overview='buildings/recent/overview.webp',
                    campus='buildings/recent/campus.webp', campusBox=CAMPUS, width=width,height=height,
                    scenes=[key for key,g in scenes if g.intersects(box(*bounds(0,0,width,height)))],
                    sourceBounds=[[key,*map(round,g.bounds)] for key,g in scenes])
    (ROOT/'city/recent.js').write_text('window.RECENT_IMAGERY='+json.dumps(manifest,separators=(',',':'))+';\n')
    print(len(keys),'tiles;',len(manifest['scenes']),'source scenes',flush=True)


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('cache',type=Path)
    p.add_argument('--workers',type=int,default=4)
    args=p.parse_args()
    build(args.cache,args.workers)
