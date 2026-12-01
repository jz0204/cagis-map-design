"""Bundle the selected atlas, local data, images and font licenses in one HTML file."""

import argparse
import base64
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def data_url(path, mime):
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def bundle(output, page):
    html = (ROOT / page).read_text()

    def style(match):
        file = ROOT / match.group(1)
        css = re.sub(r"url\('([^']+\.ttf)'\)",
                     lambda m: "url(" + data_url(file.parent / m.group(1), "font/ttf") + ")",
                     file.read_text())
        return "<style>\n" + css + "\n</style>"

    def script(match):
        file = ROOT / match.group(1)
        js = file.read_text()
        if file.name == "flights.js":
            for record in json.loads(js.split("=",1)[1].strip().rstrip(";")):
                for size in ("overview","campus"):
                    url=record[size]
                    js=js.replace(json.dumps(url),json.dumps(data_url(ROOT/url,"image/webp")))
        if file.name == "surveys.js":
            images = []
            for i in range(6):
                images.append({size: data_url(file.parent / "photos" / f"survey-{i}-{size}.webp", "image/webp")
                               for size in ("overview", "campus")})
            js += "\nconst surveyImages=" + json.dumps(images, separators=(",", ":")) + ";"
            js += "\nwindow.SURVEYS.forEach(s=>{if(s.legacyId!=null)Object.assign(s,surveyImages[s.legacyId]);});"
        if file.name == "recent.js":
            for size in ("overview", "campus"):
                img = data_url(ROOT / "buildings/recent" / (size+".webp"), "image/webp")
                js += "\nwindow.RECENT_IMAGERY."+size+"="+json.dumps(img)+";"
            js += "\nwindow.RECENT_IMAGERY.compact=true;"
        if file.name == "tiles.js":
            # The compact edition fetches deep zooms from the original imagery service.
            # The site and the complete offline ZIP use their local tile pyramid.
            js = "window.ATLAS_TILES=null;"
        return "<script>\n" + js.replace("</script", "<\\/script") + "\n</script>"

    html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', style, html)
    html = re.sub(r'<script src="([^"]+)"></script>', script, html)
    licenses = "\n\n".join(p.read_text() for p in sorted((ROOT / "assets").glob("*-license.txt")))
    html = html.replace("</body>", '<script type="text/plain" id="font-licenses">\n' + licenses + "\n</script>\n</body>")
    output.write_text(html)
    print(output, output.stat().st_size, "bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--page", choices=["index.html", "land-cover.html"], default="index.html")
    args = parser.parse_args()
    bundle(args.output, args.page)
