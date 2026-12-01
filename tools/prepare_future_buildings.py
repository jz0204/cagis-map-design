"""Illustrate plan-compatible building forms in the atlas's modeled growth areas.

Requires Shapely 2, NumPy and Pillow. Pass the municipal vector cache from
prepare_city_land.py. All predictions share one fixed layout at the three paces.
"""
import argparse
import base64
import io
import json
import math
import random
from collections import defaultdict, Counter
from pathlib import Path

import numpy as np
import shapely
from PIL import Image
from shapely.affinity import affine_transform, rotate, translate
from shapely.geometry import LineString, Point, Polygon, box
from shapely.strtree import STRtree

from prepare_footprints import CITY_GIS, geometry, query

ROOT = Path(__file__).resolve().parents[1]
# Spacing in local Web Mercator units is a scenario choice. The range selects
# observed reference outlines by physical area (m²), not a zoning restriction.
FAMILIES = {
    'Detached home': (36,35,65,360),
    'Large-lot home': (58,56,120,540),
    'Attached or multifamily building': (54,51,220,1150),
    'Urban residential building': (68,65,360,2000),
    'Neighborhood workplace': (63,53,150,1050),
    'Commercial or mixed-use building': (82,70,350,2400),
    'Medical or office building': (77,68,280,1900)
}
GROUP = {
    'Suburban Residential':'Detached home','Estate Residential':'Large-lot home',
    'Mixed Residential':'Attached or multifamily building','Urban Residential':'Urban residential building',
    'Neighborhood Center':'Neighborhood workplace','Neighborhood Commercial':'Neighborhood workplace',
    'Business Center':'Commercial or mixed-use building','Urban Center':'Commercial or mixed-use building',
    'General Commercial':'Commercial or mixed-use building','Redevelopment Areas':'Commercial or mixed-use building',
    'Medical':'Medical or office building'
}
PIXEL, BLOCK, SCALE = 25, 320, .86


def js_data(path):
    return json.loads(path.read_text().split('=',1)[1].strip().rstrip(';'))


def polygon(rings):
    geom = Polygon()
    for ring in rings:
        part=shapely.make_valid(Polygon(list(zip(ring[::2],ring[1::2]))))
        geom=part if geom.is_empty else geom.symmetric_difference(part)
    return geom


def encode(g):
    if g.geom_type in ('MultiPolygon','GeometryCollection'):
        return [line for part in g.geoms for line in encode(part)]
    if g.geom_type!='Polygon':return []
    lines=[]
    for line in (g.exterior,*g.interiors):
        xy=[]
        for x,y in list(line.coords)[:-1]:
            pair=[round(x),round(y)]
            if pair!=xy[-2:]:xy.extend(pair)
        if len(xy)>=6:lines.append(xy)
    return lines


def street_segments(geography):
    lines, widths=[], []
    for _,rank,parts in geography['roads']:
        for ring in parts:
            coords=list(zip(ring[::2],ring[1::2]))
            for start,end in zip(coords,coords[1:]):
                if start==end:continue
                lines.append(LineString([start,end]))
                widths.append([4,5,7,10,15][rank]+2)
    return lines,STRtree(lines),STRtree([g.buffer(w,quad_segs=2) for g,w in zip(lines,widths)])


def thoroughfares(cache, city, origin):
    service=CITY_GIS+'_PublicUse/PublicUse_PDS/MapServer/30'
    path=cache/'thoroughfares.json'
    if path.exists():
        rows=json.loads(path.read_text())
    else:
        where="FutureStat = 'Future' AND Existing_Status IN ('Future','Existing')"
        ids=sorted(query(service,where=where,returnIdsOnly='true')['objectIds'])
        rows=[]
        for start in range(0,len(ids),100):
            rows.extend(query(service,objectIds=','.join(map(str,ids[start:start+100])),
                              outFields='OBJECTID,Functional,Existing_Status',outSR=3857,
                              returnGeometry='true',geometryPrecision=2,maxAllowableOffset=.45)['features'])
        if sorted(f['attributes']['OBJECTID'] for f in rows)!=ids:
            raise ValueError('Incomplete thoroughfare plan')
        path.write_text(json.dumps(rows,separators=(',',':')))
    corridors=[];buffers=[]
    ox,oy=origin
    for f in rows:
        a=f['attributes'];new=a['Existing_Status']=='Future'
        kind=a['Functional'].replace('Seperation','Separation')
        clearance=30 if 'Freeway' in kind else 18 if 'Arterial' in kind else 11
        paths=[]
        for pairs in f['geometry']['paths']:
            g=LineString([(x-ox,oy-y) for x,y in pairs]).intersection(city)
            for line in (g.geoms if hasattr(g,'geoms') else [g]):
                if line.geom_type!='LineString' or line.length<3:continue
                points=list(line.simplify(1.5).coords)
                paths.append([round(c) for pair in points for c in pair])
                buffers.append(line.buffer(clearance))
        if paths:corridors.append([int(new),kind,paths])
    return corridors,STRtree(buffers)

def prototypes(buildings, types, shapes, city_heights, plans, plan_types):
    tree=STRtree(plans)
    samples=defaultdict(list)
    for row,g in zip(buildings,shapes):
        key,_,_,typ,_,_=row
        h=abs(city_heights.get(key,0))/10
        if not 2.5<=h<=32 or g.geom_type!='Polygon' or g.area<40 or len(g.interiors):continue
        land=tree.query(g.representative_point(),predicate='covered_by')
        if not len(land):continue
        group=GROUP.get(plan_types[land[0]])
        if not group:continue
        width,depth,lower,upper=FAMILIES[group]
        if not lower<=g.area*SCALE**2<=upper:continue
        if group in ('Detached home','Large-lot home') and h>11:continue
        if group not in ('Detached home','Large-lot home') and types[typ]=='Residential building':continue
        rect=g.minimum_rotated_rectangle
        coords=list(rect.exterior.coords);edges=[(coords[i+1][0]-coords[i][0],coords[i+1][1]-coords[i][1]) for i in range(2)]
        dx,dy=max(edges,key=lambda e:math.hypot(*e))
        if math.hypot(dx,dy)>width*1.12 or min(math.hypot(*e) for e in edges)>depth*.9:continue
        compact=g.area/rect.area
        if compact<.50:continue
        samples[group].append((key,g,h,math.degrees(math.atan2(dy,dx))))
    templates=[];choices=defaultdict(list)
    evidence={}
    for n,group in enumerate(FAMILIES):
        pool=sorted(samples[group],key=lambda entry:entry[0])
        if not pool:raise ValueError('No local reference buildings for '+group)
        chosen=random.Random(10241+n).sample(pool,min(36,len(pool)))
        evidence[group]=len(pool)
        for key,g,h,angle in chosen:
            center=g.centroid
            local=rotate(translate(g,-center.x,-center.y),-angle,origin=(0,0)).simplify(1.1)
            rings=encode(local)
            if not rings or not polygon(rings).is_valid:continue
            choices[group].append(len(templates))
            templates.append([group,round(h*10),rings[0]])
    return templates,choices,evidence


def arrival(shape,ranks):
    left,top,right,bottom=shape.bounds
    row0,col0=math.floor(top/PIXEL),math.floor(left/PIXEL)
    row1,col1=math.floor(bottom/PIXEL),math.floor(right/PIXEL)
    if row0<0 or col0<0 or row1>=ranks.shape[0] or col1>=ranks.shape[1]:return [0,0,0]
    crop=ranks[row0:row1+1,col0:col1+1]
    if row0==row1 and col0==col1:return [int(v) for v in crop[0,0]]
    cells=[]
    for r in range(row0,row1+1):
        for c in range(col0,col1+1):
            if shape.intersects(box(c*PIXEL,r*PIXEL,(c+1)*PIXEL,(r+1)*PIXEL)):cells.append(ranks[r,c])
    v=np.array(cells)
    return np.where(v.min(axis=0)>0,v.max(axis=0),0).astype(int).tolist()


def build(cache):
    inventory=js_data(ROOT/'buildings/footprints.js');geo=js_data(ROOT/'city/geography.js')
    land=js_data(ROOT/'city/land.js')
    ranks=np.array(Image.open(io.BytesIO(base64.b64decode(land['ranks'].split(',')[1]))).convert('RGB'))
    ox,oy=inventory['origin'];city=polygon(inventory['boundary'])
    rows=json.loads((cache/'landuse.json').read_text())
    plans=[];plan_types=[]
    for f in sorted(rows,key=lambda row:row['attributes']['OBJECTID']):
        geom=affine_transform(geometry(f),[1,0,0,-1,-ox,oy]).intersection(city)
        if geom.area<5:continue
        plans.append(geom);plan_types.append(f['attributes']['FLU_Description'])
    designations=sorted(set(plan_types));plan_tree=STRtree(plans)
    existing=[polygon(row[5]) for row in inventory['buildings']]
    roof_tree=STRtree(existing)
    lines,street_tree,road_space=street_segments(geo)
    corridors,planned_space=thoroughfares(cache,city,inventory['origin'])
    other_lines=[LineString(list(zip(r[::2],r[1::2]))) for r in [*geo['rail'],*geo['trails'],*[stream[1] for stream in geo['streams']]] if len(r)>=4]
    reserved=STRtree([g.buffer(4) for g in other_lines]+[polygon(r) for r in geo['water']])
    templates,choices,evidence=prototypes(inventory['buildings'],inventory['types'],existing,js_data(ROOT/'city/heights.js'),plans,plan_types)
    local_forms=[polygon([t[2]]) for t in templates]
    print('Local reference outlines:',evidence,flush=True)
    parks=json.loads((cache/'parks.json').read_text())
    park_tree=STRtree([affine_transform(geometry(f),[1,0,0,-1,-ox,oy]) for f in parks])
    # The final municipal polygons, observed buildings, roads, parks and water
    # are checked against the whole candidate footprint in local coordinates.
    indexed=defaultdict(list);buildings=[];centers=Counter()
    def spatial_bins(g):
        l,t,r,b=g.bounds
        return [(x,y) for x in range(math.floor(l/80),math.floor(r/80)+1)
                      for y in range(math.floor(t/80),math.floor(b/80)+1)]
    row,col=np.nonzero(ranks.any(axis=2))
    blocks=sorted(set(zip((col*PIXEL//BLOCK).tolist(),(row*PIXEL//BLOCK).tolist())))
    for bx,by in blocks:
        x0,y0=bx*BLOCK,by*BLOCK;mx,my=x0+BLOCK/2,y0+BLOCK/2
        block=box(x0,y0,x0+BLOCK,y0+BLOCK)
        groups=sorted({GROUP[plan_types[i]] for i in plan_tree.query(block,predicate='intersects') if plan_types[i] in GROUP})
        street=lines[street_tree.nearest(Point(mx,my))];(ax,ay),(ex,ey)=street.coords
        angle=round(math.degrees(math.atan2(ey-ay,ex-ax))%180)
        radians=math.radians(angle);cs,sn=math.cos(radians),math.sin(radians)
        for group in groups:
            sx,sy,_,_=FAMILIES[group]
            rng=random.Random((bx*487+by)*31+list(FAMILIES).index(group))
            for j in range(-math.ceil(BLOCK/sy),math.ceil(BLOCK/sy)+1):
                for i in range(-math.ceil(BLOCK/sx),math.ceil(BLOCK/sx)+1):
                    u=i*sx+rng.uniform(-2,2);v=j*sy+rng.uniform(-2,2)
                    x,y=round(mx+cs*u-sn*v),round(my+sn*u+cs*v)
                    if not(x0<=x<x0+BLOCK and y0<=y<y0+BLOCK and 0<=y<22400 and 0<=x<26000):continue
                    if not ranks[y//PIXEL,x//PIXEL].any():continue
                    index=rng.choice(choices[group])
                    form=translate(rotate(local_forms[index],angle,origin=(0,0)),x,y)
                    match=[p for p in plan_tree.query(form,predicate='covered_by') if GROUP.get(plan_types[p])==group]
                    if len(match)!=1:continue
                    steps=arrival(form,ranks)
                    if not any(steps):continue
                    clearance=form.buffer(1.8,quad_segs=2)
                    if any(len(tree.query(clearance,predicate='intersects')) for tree in [roof_tree,road_space,planned_space,reserved,park_tree]):continue
                    bins=spatial_bins(clearance)
                    if any(clearance.intersects(other) for k in bins for other in indexed[k]):continue
                    for k in bins:indexed[k].append(form)
                    buildings.append([x,y,index,angle,designations.index(plan_types[match[0]]),*steps])
                    if 0<steps[1]<=9:centers[(x//600,y//600)]+=1
    if not buildings or not centers:raise ValueError('No forecast forms')
    focus=centers.most_common(1)[0][0]
    features=[[designations.index(name),encode(poly.simplify(3,preserve_topology=True))] for name,poly in zip(plan_types,plans)]
    samples={group:dict(available=evidence[group],templates=len(choices[group])) for group in FAMILIES}
    data=dict(designations=designations,corridors=corridors,plans=[r for r in features if r[1]],templates=templates,buildings=buildings,
              focus=[focus[0]*600+300,focus[1]*600+300],samples=samples)
    (ROOT/'city/future.js').write_text('window.CITY_FUTURE='+json.dumps(data,separators=(',',':'))+';\n')
    print('Illustrative forms by 2040:',[sum(1 for b in buildings if b[5+i]) for i in range(3)],'focus',data['focus'],flush=True)


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('vector_cache',type=Path)
    build(p.parse_args().vector_cache)
