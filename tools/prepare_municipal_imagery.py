"""Export aligned aerials from College Station GIS. Requires Pillow and pyproj."""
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
from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = (-10732000, 3590200)
CITY = (0, 0, 26000, 22400)
CAMPUS = (5400, 6550, 3100, 2530)
SERVICES = {1940:'1940_Imagery',1953:'1953_Imagery',2025:'2025_Cached_Aerials_WGS84'}
GIS = 'https://gis.cstx.gov/csgis/rest/services/_Imagery/'


def read(url):
    for attempt in range(5):
        try:
            with urlopen(url, timeout=100) as response: return response.read()
        except OSError:
            if attempt==4: raise
            time.sleep(2**attempt)


def flight_extent(meta):
    e = meta['fullExtent']
    transform = Transformer.from_crs(e['spatialReference']['latestWkid'],3857,always_xy=True)
    l,b,r,t = transform.transform_bounds(e['xmin'],e['ymin'],e['xmax'],e['ymax'],densify_pts=20)
    left,top = math.floor((l-ORIGIN[0])/12)*12,math.floor((ORIGIN[1]-t)/12)*12
    return (left, top, math.ceil((r-ORIGIN[0]-left)/12)*12, math.ceil((ORIGIN[1]-b-top)/12)*12)


def export(service, rect, size, dest):
    if dest.exists():
        with Image.open(dest) as img: return img.getbbox() is not None
    x,y,w,h = rect
    extent = (ORIGIN[0]+x,ORIGIN[1]-y-h,ORIGIN[0]+x+w,ORIGIN[1]-y)
    query = dict(bbox=','.join(map(str,extent)),bboxSR=3857,imageSR=3857,size=','.join(map(str,size)),
                 format='png32',transparent='true',f='image')
    with Image.open(io.BytesIO(read(service+'/export?'+urlencode(query)))) as im:
        if im.size != size: raise ValueError((im.size,size))
        im = im.convert('RGBA')
        tmp = dest.with_suffix('.part')
        im.save(tmp,format='WEBP',quality=84,method=4)
        tmp.replace(dest)
        return im.getchannel('A').getbbox() is not None


def build(workers):
    rows = []
    citykeys = json.loads((ROOT/'buildings/tiles.js').read_text().split('=',1)[1].strip().rstrip(';'))
    for year,name in SERVICES.items():
        service = GIS+name+'/MapServer'
        folder = ROOT/f'buildings/flights/{year}'
        folder.mkdir(parents=True,exist_ok=True)
        meta = json.loads(read(service+'?f=json'))
        extent = CITY if year==2025 else flight_extent(meta)
        x,y,w,h = extent
        span = 3072 if year==2025 else 1536
        pixels = 2304 if year==2025 else 1536
        keys = citykeys if year==2025 else [(tx,ty) for tx in range(x//span,math.ceil((x+w)/span))
                                             for ty in range(y//span,math.ceil((y+h)/span))]
        def tile(key):
            tx,ty = key
            covered = export(service,(tx*span,ty*span,span,span),(pixels,pixels),folder/f'{tx}-{ty}.webp')
            return key if covered else None
        with ThreadPoolExecutor(workers) as pool:
            valid = [key for key in pool.map(tile,keys) if key is not None]
        for tx,ty in set(map(tuple,keys))-set(map(tuple,valid)):
            (folder/f'{tx}-{ty}.webp').unlink(missing_ok=True)
        export(service,extent,(2000,round(2000*h/w)),folder/'overview.webp')
        export(service,CAMPUS,(1850,round(1850*CAMPUS[3]/CAMPUS[2])),folder/'campus.webp')
        url = f'buildings/flights/{year}/'
        rows.append(dict(year=year,label=str(year),service=service,overview=url+'overview.webp',campus=url+'campus.webp',
                         box=extent,tileDir=url,span=span,keys=valid,pixels=pixels,credit=meta.get('copyrightText','')))
        print(year,extent,len(valid),'detail tiles',flush=True)
    (ROOT/'city/flights.js').write_text('window.MUNICIPAL_FLIGHTS='+json.dumps(rows,separators=(',',':'))+';\n')


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--workers',type=int,default=3)
    build(p.parse_args().workers)
