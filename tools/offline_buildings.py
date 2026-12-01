"""Package the complete map, including citywide roof-scale aerial detail, for offline use."""

import argparse
import json
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

ROOT = Path(__file__).resolve().parents[1]


def bundle(output):
    keys = (ROOT / "buildings/tiles.js").read_text().strip().removeprefix("window.ATLAS_TILES=").removesuffix(";")
    tiles = json.loads(keys)
    rasters = [f"buildings/tiles/{i}-{x}-{y}.webp" for i in range(6) for x, y in tiles]
    photos = [f"buildings/photos/survey-{i}-{size}.webp" for i in range(6) for size in ("overview", "campus")]
    html = (ROOT / "index.html").read_text()
    scripts = re.findall(r'<script src="([^"]+)"', html)
    styles = re.findall(r'<link rel="stylesheet" href="([^"]+)"', html)
    fonts = [f.relative_to(ROOT).as_posix() for pattern in ("*.ttf", "*-license.txt") for f in (ROOT / "assets").glob(pattern)]
    recent = json.loads((ROOT / "city/recent.js").read_text().split("=", 1)[1].strip().rstrip(";"))
    municipal = json.loads((ROOT / "city/flights.js").read_text().split("=", 1)[1].strip().rstrip(";"))
    photos.extend([recent["overview"], recent["campus"]])
    rasters.extend(f"buildings/recent/{x}-{y}.webp" for x, y in recent["keys"])
    for flight in municipal:
        photos.extend([flight["overview"], flight["campus"]])
        rasters.extend(f"{flight['tileDir']}{x}-{y}.webp" for x, y in flight["keys"])
    files = ["index.html", *styles, *scripts, *fonts, *photos, *rasters]
    for name in files:
        if not (ROOT / name).is_file():
            raise FileNotFoundError(name)
    with ZipFile(output, "w", compression=ZIP_DEFLATED, compresslevel=6) as archive:
        for name in files:
            mode = ZIP_STORED if name.endswith(".webp") else ZIP_DEFLATED
            archive.write(ROOT / name, name, compress_type=mode)
    with ZipFile(output) as archive:
        if archive.testzip() is not None:
            raise ValueError("Offline archive failed integrity check")
    print(f"{len(rasters)} detail tiles, {len(files)} files, {output.stat().st_size:,} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    bundle(parser.parse_args().output)
