# College Station · City in Time

Open [index.html](index.html) for a full-screen, searchable digital map of College Station, Texas. The map runs directly in a browser and has no API key or build step. To serve the repository locally, run `python3 -m http.server 4173 --bind 0.0.0.0` from its root.

- **Street map and 3D.** Search addresses, roads, landmarks and named campus buildings. Select a footprint for its source, construction year and reported stories where available. At neighborhood scale the campus includes surveyed walks, ramps, steps, sports fields, parking and trees.
- **History, 1891–2026.** The inventory contains 36,280 surviving building outlines, of which 16,177 have a university date or a conservative parcel estimate. Drag the year or press Play to watch them appear. From 1985, nine observed land-cover maps show the wider city's development. From 1990, rust and teal mark gains and losses in developed land over each observation interval. Modern street names provide orientation. The layers control includes recorded annexation areas and building-age colors.
- **Aerial surveys, 1981–82 to 2022.** Watch six photographic surveys at one position or drag the comparison divider between two flights. These are direct observations of past buildings and streets, including roofs that have since disappeared.
- **What if?, 2027–2040.** The model allocates newly developed land on an equal-area 30-meter grid at half, one or one-and-a-half times the 2015–2025 pace. Eligibility follows selected city plan designations. The simulation excludes developed cells, water, wetlands, mapped parks and occupied footprint cells. Streets and patterns of recent development influence the allocation. Purple shows hypothetical land development. Individual future buildings are unknown.

## Data and packaging

- `python3 tools/offline_buildings.py college-station-city-map.zip` packages the complete offline map with 228 detailed aerial tiles. Extract the archive and open `index.html`.
- `python3 tools/standalone.py college-station-city-map.html` creates a single file with all city vectors, historical land cover, the simulation, six citywide photo overviews and close campus imagery. Deeper aerial views elsewhere request additional imagery from the original service when online.
- [prepare_footprints.py](tools/prepare_footprints.py) rebuilds the building inventory and associations. [prepare_campus_ground.py](tools/prepare_campus_ground.py) rebuilds the detailed campus surface and tree layer. [prepare_data.py](tools/prepare_data.py) acquires the land-cover rasters and city boundary. [prepare_city_land.py](tools/prepare_city_land.py) uses that raster cache and a local or fresh municipal vector cache to reproduce the observed change layers and growth scenarios.
- The in-map **Map data & sources** panel documents geometry, observation dates, assumptions and source services. The earlier [land-cover study](land-cover.html) is also available.
