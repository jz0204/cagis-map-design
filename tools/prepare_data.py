"""Build the offline atlas data. Run with a Python that has GDAL, NumPy and Pillow."""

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

LAND = "https://di-nlcd.img.arcgis.com/arcgis/rest/services/USA_NLCD_Annual_LandCover/ImageServer"
CITY = "https://gis.cstx.gov/csgis/rest/services/_OpenData/OpenData_PDS/FeatureServer/3"
YEARS = list(range(1985, 2026, 5))
X0, Y0, CELL, WIDTH, HEIGHT = -50505, 852705, 30, 1500, 1200
CLASSES = [11, 21, 22, 23, 24, 31, 41, 42, 43, 52, 71, 81, 82, 90, 95]
# Modern reference labels, deliberately separate from the dated classifications.
PLACES = [
    ("Texas A&M", -96.3416, 30.6160, 0),
    ("Easterwood Airport", -96.3644, 30.5886, 0),
    ("Post Oak Mall", -96.3030, 30.6240, 0),
    ("Wellborn", -96.3006, 30.5340, 0),
    ("Lick Creek Park", -96.2118, 30.5637, 0),
    ("Bryan", -96.3670, 30.6610, 0),
    ("Northgate", -96.3467, 30.6198, 1),
    ("Kyle Field", -96.3410, 30.6102, 1),
    ("Southwood Valley", -96.3030, 30.5853, 1),
    ("Bee Creek Park", -96.3026, 30.6009, 1),
    ("Veterans Park", -96.2872, 30.6470, 1),
]


def request(url, **params):
    with urlopen(url + "?" + urlencode(params), timeout=90) as response:
        return response.read()


def pixel(x, y):
    return [round((x - X0) / CELL, 2), round((Y0 - y) / CELL, 2)]


def build(cache, output):
    gdal.UseExceptions()
    cache.mkdir(parents=True, exist_ok=True)
    query = json.loads(request(LAND + "/query", where="1=1", outFields="OBJECTID,Name",
                               returnGeometry="false", f="json"))
    catalog = {int(a["Name"].split("_")[3]): a for a in
               (f["attributes"] for f in query["features"]) if a["Name"].startswith("Annual_NLCD_LndCov_")}
    boundary_file = cache / "boundary.json"
    if not boundary_file.exists():
        boundary_file.write_bytes(request(CITY + "/query", where="1=1", outFields="OBJECTID",
                                          returnGeometry="true", outSR=5070, f="json", maxAllowableOffset=2))
    boundaries = json.loads(boundary_file.read_text())
    if boundaries.get("exceededTransferLimit") or not boundaries["features"]:
        raise ValueError("Incomplete municipal boundary")
    crs = osr.SpatialReference()
    crs.ImportFromEPSG(5070)
    geo = osr.SpatialReference()
    geo.ImportFromEPSG(4326)
    geo.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    project = osr.CoordinateTransformation(geo, crs)
    places = [[name, *pixel(*project.TransformPoint(lon, lat)[:2]), tier]
              for name, lon, lat, tier in PLACES]
    vectors = ogr.GetDriverByName("Memory").CreateDataSource("")
    layer = vectors.CreateLayer("city", crs)
    rings = []
    for feature in boundaries["features"]:
        geometry = feature["geometry"]
        record = ogr.Feature(layer.GetLayerDefn())
        record.SetGeometry(ogr.CreateGeometryFromEsriJson(json.dumps(geometry)))
        layer.CreateFeature(record)
        rings.extend([[pixel(x, y) for x, y in ring] for ring in geometry["rings"]])
    transform = (X0, CELL, 0, Y0, 0, -CELL)
    grid = gdal.GetDriverByName("MEM").Create("", WIDTH, HEIGHT, 1, gdal.GDT_Byte)
    grid.SetGeoTransform(transform)
    grid.SetProjection(crs.ExportToWkt())
    gdal.RasterizeLayer(grid, [1], layer, burn_values=[1])
    inside = grid.ReadAsArray().astype(bool)
    frames = []
    palette = [value for code in CLASSES for value in (code, code, code)]
    for year in YEARS:
        source = catalog[year]
        path = cache / f"{year}.tif"
        if not path.exists():
            path.write_bytes(request(
                LAND + "/exportImage", bbox=f"{X0},{Y0-HEIGHT*CELL},{X0+WIDTH*CELL},{Y0}",
                bboxSR=5070, imageSR=5070, size=f"{WIDTH},{HEIGHT}", format="tiff",
                pixelType="U8", interpolation="RSP_NearestNeighbor",
                renderingRule=json.dumps({"rasterFunction": "None"}), mosaicRule=json.dumps({
                    "mosaicMethod": "esriMosaicLockRaster", "lockRasterIds": [source["OBJECTID"]]}), f="image"))
        raster = gdal.Open(str(path))
        values = raster.ReadAsArray()
        if (raster.GetGeoTransform() != transform or values.shape != inside.shape or
                not np.isin(values, CLASSES).all()):
            raise ValueError(f"Unexpected grid or land-cover values in {year}")
        image = Image.frombytes("P", (WIDTH, HEIGHT), np.searchsorted(CLASSES, values).astype("uint8").tobytes())
        image.putpalette(palette)
        stream = io.BytesIO()
        image.save(stream, format="PNG", bits=4, optimize=True)
        count = int((inside & np.isin(values, (22, 23, 24))).sum())
        frames.append(dict(year=year, source=source["Name"], developed=count,
                           png=base64.b64encode(stream.getvalue()).decode("ascii")))
    result = dict(width=WIDTH, height=HEIGHT, meters=CELL, cityCells=int(inside.sum()),
                  rings=rings, places=places, frames=frames)
    output.write_text("window.ATLAS_DATA=" + json.dumps(result, separators=(",", ":")) + ";\n")
    print(f"{len(frames)} snapshots, {inside.sum()} city cells, {output.stat().st_size:,} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path, help="Directory for source rasters and boundary")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "assets/atlas-data.js")
    args = parser.parse_args()
    build(args.cache, args.output)
