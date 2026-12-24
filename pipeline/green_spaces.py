"""Named green spaces of Metro Manila -> public/data/metro-manila/green-spaces.geojson.

    python green_spaces.py            # downloads to $TARSIER_WORK/overture (once), then writes

Source: Overture Maps base theme, land_use and land, read with HTTPS range requests so only the
Parquet row groups that touch Metro Manila are downloaded. Set SSL_CERT_FILE if a proxy re-signs TLS.
What is kept was checked by eye against satellite imagery; the lists below record those decisions.
"""

import json
import math
import os
import re
import sys
import unicodedata
import urllib.request
from pathlib import Path

import fsspec
import pyarrow.parquet as pq
import shapely
from shapely.geometry import shape

RELEASE = '2026-12-16.0'
BASE = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
OUT = Path(__file__).resolve().parents[1] / 'public/data/metro-manila'
BOX = (120.88, 14.33, 121.16, 14.80)  # METRO_MANILA_BOUNDS in src/data/metroManila.ts

MIN_HA = 0.45
MIN_PART_HA = 0.2  # smaller detached pieces and holes are dropped
MIN_INSIDE = 0.5  # share of a place that must lie inside the 17 cities
SIMPLIFY_M = 3.0
SAME_PLACE_M = 600  # pieces with one name closer than this are one place

# Local metres around 14.6 N, good enough for areas and simplification over 50 km
KX = 111_320 * math.cos(math.radians(14.6))
KY = 110_600

KIND_BY_CLASS = {
    'park': 'park', 'village_green': 'park', 'playground': 'park', 'zoo': 'park',
    'protected_landscape_seascape': 'park',
    'garden': 'garden',
    'forest': 'woodland', 'wood': 'woodland', 'nature_reserve': 'woodland',
    'golf_course': 'golf_course',
    'cemetery': 'memorial_park', 'grave_yard': 'memorial_park',
}

# Places of other classes (campuses, clubs, plazas, lawns) that are green on the ground: name -> kind
ALSO_INCLUDE = {name: 'campus' for name in (
    'University of the Philippines Diliman', 'Ateneo de Manila University', 'Miriam College',
    'De La Salle Araneta University', 'School of the Holy Spirit',
    'Sacred Heart Novitiate & Retreat House', 'Oblates of Mary Immaculate Retreat House',
    'Christ the King Mission Seminary',
)} | {name: 'park' for name in (
    'Academic Oval', 'Balara Filters Parks', 'Manila Polo Club', 'Bonifacio High Street South',
)}

# Tagged green but not a green space on the ground, or not a public name for one
EXCLUDE = {
    # Residential, factory or condominium compounds
    'Manotok Compound', 'PIMECO Compound', 'Marcelo Steel Compound', 'Circulo Verde',
    'Marikina Riverbanks', 'Casa Milan', 'Alabang Hills Clubhouse', 'Acropolis Greens Clubhouse',
    'Eugenio Park', 'AGC Lifestyle Park', 'North Parkview Park', 'Magdalena Rolling Hills Park',
    'Magdalena Park', 'Hardin ng Pagasa Botanical Garden',
    # Mall roofs, podium decks and commercial plazas
    'River Park', 'The Sky Garden', 'MOA Sky Park', 'MOA Sky Garden', 'North Sky Plaza',
    'South Sky Plaza', 'Sky Park', 'Fairview Terraces Walkway', 'Eastwood Mall Open Park',
    'Filinvest Axis Garden Park',
    # Paved, bare, built over or under construction
    'QMC Open Field', 'Taguig Community Center',
    'LKK Taguig North STP Recreational Park', 'Acacia Community Park', 'Commerce Trail',
    'Bridgetowne Obstacle Park', 'Central Park', 'Metropark Mini Park', 'Parang Plaza',
    'Glorieta Park', 'Pugad Lawin Shrine and Leisure Park', 'Paoville Park',
    'Hillsborough Aqua Park', 'Museo Pambata', 'Crocodile Park Manila', 'Malabon Zoo',
    'Las Piñas Golf Range', 'Manila Baywalk', 'Terrace Gardens', 'Southlinks Golf Club',
    'Corazon Aquino Democratic Space', 'Far Eastern University Diliman',
    # Strips too narrow to outline
    'Green Corridor', 'Spectrum Linear Park', 'T.S. Cruz Alley Park',
    'Tripa de Gallina Linear Park', 'Guadalupe Linear Park',
    'Roxas Boulevard Promenade - Light Park', 'Makati Riverside Park', 'Polo Riverwalk',
    # Not a name anyone would know the place by
    'Mini-forest',
}

# Cemeteries that are wall-to-wall tombs or paving
BUILT_CEMETERIES = {
    'Manila Chinese Cemetery', 'Manila North Cemetery', 'La Loma Cemetery',
    'Bagbag Public Cemetery', 'Pasig Catholic Cemetery', 'Tala Cemetery',
    'Pasay Municipal Cemetery', 'Pasig City Cemetery', 'Manila North Green Park',
    'San Juan City Cemetery', 'Tugatog Public Cemetery', 'Sangandaan Cemetery',
    'Mandaluyong City Cemetery', 'Our Lady of Lourdes Eternal Park', 'Hagonoy Catholic Cemetery',
    'Saint John Cemetery', 'Tipas Catholic Cemetery', 'Las Piñas Public Cemetery',
    'Serenity Memorial Park', 'Parañaque Catholic Cemetery', 'Pulo Public Cemetery',
    'Valenzuela Municipal Cemetery', 'Valenzuela Memorial Park', 'Pasay Catholic Cemetery',
    'St. Anne Catholic Cemetery', 'San Felipe Neri Parish Cemetery',
    'Everlasting Peace Memorial Park and Crematorium', 'Baesa Cemetery', 'Himlayang Palanyag',
    'San Jose Cemetery', 'Immaculate Memorial Garden', 'Novaliches Cemetery',
    'Iglesia Filipina Independiente Cemetery', 'Santo Tomas de Villa Nueva Cemetery',
    'Barangka Municipal Cemetery', 'Bagumbayan Catholic Cemetery', 'IFI Cemetery',
    'Bagbaguin Public Cemetery', 'Arkong Bato Public Cemetery', 'San Bartolome Cemetery',
    'Santa Martha Catholic Cemetery',
}

# Single shapes to leave out where another place of the same name stays
EXCLUDE_IDS = {
    'eb6d054b-98b8-36fb-979c-2a82dd3eb08a',  # second Tierra Santa site: a cleared lot
}

# Mostly water and islets off the city outlines, but part of Las Piñas and Parañaque
OFFSHORE = {'Las Piñas–Parañaque Wetland Park'}

# OpenStreetMap draws these two outlines across each other. The shared ground is taken out of the
# first and left to the second, so they meet along one border. No ground is added to either.
CARVE = {'La Mesa Watershed Reservation': 'La Mesa Eco Park'}

RENAME = {
    'Rajah Sulayman Park': 'Plaza Rajah Sulayman',
    'Monument of Heroes': 'Bantayog ng mga Bayani',
    'Parkeng Rizal': 'Rizal Park',
    'Las Piñas–Parañaque Critical Habitat and Ecotourism Area': 'Las Piñas–Parañaque Wetland Park',
    'Parkway Joggging Park': 'Parkway Jogging Park',
}


def fetch(work: Path, typ: str) -> list[dict]:
    cache = work / f'{typ}-{RELEASE}.json'
    if cache.exists():
        return json.loads(cache.read_text())
    prefix = f'release/{RELEASE}/theme=base/type={typ}/'
    request = urllib.request.Request(f'{BASE}?list-type=2&prefix={prefix}',
                                     headers={'User-Agent': 'data-pipeline'})
    listing = urllib.request.urlopen(request, timeout=60).read().decode()
    keys = re.findall(r'<Key>([^<]+\.parquet)</Key>', listing)
    web = fsspec.filesystem('https', client_kwargs={'trust_env': True})
    west, south, east, north = BOX
    rows = []
    for key in keys:
        parquet = pq.ParquetFile(web.open(BASE + key, block_size=2**20))
        meta = parquet.metadata
        column = {meta.schema.column(i).path: i for i in range(meta.num_columns)}

        def stats(group, name):
            return meta.row_group(group).column(column['bbox.' + name]).statistics

        groups = [g for g in range(meta.num_row_groups)
                  if stats(g, 'xmin').min <= east and stats(g, 'xmax').max >= west
                  and stats(g, 'ymin').min <= north and stats(g, 'ymax').max >= south]
        if not groups:
            continue
        table = parquet.read_row_groups(
            groups, columns=['id', 'names', 'class', 'geometry', 'bbox', 'sources'])
        for r in table.to_pylist():
            box = r['bbox']
            if box['xmin'] > east or box['xmax'] < west or box['ymin'] > north or box['ymax'] < south:
                continue
            geom = shapely.from_wkb(r['geometry'])
            if geom.geom_type not in ('Polygon', 'MultiPolygon'):
                continue
            names = r['names'] or {}
            if not names.get('primary'):
                continue
            rows.append({
                'id': r['id'],
                'name': names['primary'],
                'en': dict(names.get('common') or []).get('en'),
                'cls': r['class'],
                'sources': sorted({s['dataset'] for s in r['sources'] or []}),
                'g': shapely.to_geojson(geom),
            })
        print(typ, key.rsplit('/', 1)[1][:20], 'row groups', groups, file=sys.stderr)
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(rows))
    return rows


def to_m(g):
    return shapely.transform(g, lambda c: c * (KX, KY))


def to_deg(g):
    return shapely.transform(g, lambda c: c / (KX, KY))


def polygons(g) -> list:
    if g.geom_type == 'Polygon':
        return [] if g.is_empty else [g]
    return [p for part in getattr(g, 'geoms', []) for p in polygons(part)]


def clean(g_m):
    """Valid, lightly simplified polygons without slivers or pinholes (input in metres)."""
    g_m = shapely.make_valid(shapely.simplify(shapely.make_valid(g_m), SIMPLIFY_M))
    parts = sorted(polygons(g_m), key=lambda p: -p.area)
    parts = parts[:1] + [p for p in parts[1:] if p.area >= MIN_PART_HA * 1e4]
    parts = [shapely.Polygon(p.exterior,
                             [h for h in p.interiors if shapely.Polygon(h).area >= MIN_PART_HA * 1e4])
             for p in parts]
    return shapely.union_all(parts)


def display_name(row: dict) -> str:
    name = row['name'].strip()
    name = RENAME.get(name, RENAME.get(row['en'], row['en'] or name)).strip()
    name = re.sub(r'\s+', ' ', name)
    return name.title() if name.isupper() or name.islower() else name


def kind_of(row: dict, name: str) -> str | None:
    if name in EXCLUDE or name in BUILT_CEMETERIES:
        return None
    return ALSO_INCLUDE.get(name) or KIND_BY_CLASS.get(row['cls'])


def slug(name: str) -> str:
    ascii_name = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]+', '-', ascii_name.lower()).strip('-')


def build(rows: list[dict]):
    cities = json.loads((OUT / 'cities.geojson').read_text())
    metro = shapely.union_all([shape(f['geometry']) for f in cities['features']])
    shapely.prepare(metro)

    pieces: dict[str, list] = {}
    for row in rows:
        name = display_name(row)
        kind = kind_of(row, name)
        if not kind or row['id'] in EXCLUDE_IDS:
            continue
        g = shapely.make_valid(shapely.from_geojson(row['g']))
        if name not in OFFSHORE and g.intersection(metro).area < MIN_INSIDE * g.area:
            continue
        pieces.setdefault(name.casefold(), []).append((to_m(g), name, kind, row['sources']))

    places = []
    for group in pieces.values():
        group.sort(key=lambda p: -p[0].area)
        sites: list[list] = []
        for piece in group:
            near = [s for s in sites if any(piece[0].distance(q[0]) <= SAME_PLACE_M for q in s)]
            merged = [piece] + [q for s in near for q in s]
            sites = [s for s in sites if s not in near] + [merged]
        for site in sites:
            site.sort(key=lambda p: -p[0].area)
            union = shapely.union_all([p[0] for p in site])
            if len(site) > 1:  # close the hairline gaps between pieces
                union = union.buffer(4, join_style='mitre').buffer(-4, join_style='mitre')
            g = clean(union)
            if g.area >= MIN_HA * 1e4:
                places.append((g, site[0][1], site[0][2], {s for p in site for s in p[3]}))

    by_name = {name: g for g, name, _, _ in places}
    for i, (g, name, kind, from_) in enumerate(places):
        if name in CARVE:
            rest = g.difference(by_name[CARVE[name]])
            # Opening by 2 m removes the hairline slivers left where the two lines nearly agree
            rest = rest.intersection(rest.buffer(-2).buffer(2, join_style='mitre'))
            places[i] = (clean(rest), name, kind, from_)

    features, used, sources = [], {}, set()
    for g, name, kind, from_ in sorted(places, key=lambda p: (-p[0].area, p[1])):
        sources |= from_
        base = slug(name)
        used[base] = used.get(base, 0) + 1
        out = shapely.set_precision(to_deg(g), 1e-5)
        parts = sorted(polygons(out), key=lambda p: -p.area)
        out = shapely.orient_polygons(shapely.MultiPolygon(parts) if len(parts) > 1 else parts[0])
        label = shapely.maximum_inscribed_circle(to_m(parts[0]), 1.0).coords[0]
        geometry = json.loads(shapely.to_geojson(out))
        geometry['coordinates'] = round5(geometry['coordinates'])
        features.append({
            'type': 'Feature',
            'properties': {
                'id': base if used[base] == 1 else f'{base}-{used[base]}',
                'name': name,
                'kind': kind,
                'areaHa': round(g.area / 1e4, 2),
                'labelPoint': [round(label[0] / KX, 5), round(label[1] / KY, 5)],
            },
            'geometry': geometry,
        })
    return features, sources


def round5(v):
    return [round5(x) for x in v] if isinstance(v, list) else round(v, 5)


def main() -> None:
    work = Path(os.environ.get('TARSIER_WORK', 'tarsier-work')) / 'overture'
    rows = fetch(work, 'land_use') + fetch(work, 'land')
    features, sources = build(rows)
    text = json.dumps({'type': 'FeatureCollection', 'features': features},
                      ensure_ascii=False, separators=(',', ':'))
    (OUT / 'green-spaces.geojson').write_text(text + '\n', encoding='utf-8')
    print(len(features), 'places,', len(text.encode()), 'bytes; upstream sources:', sorted(sources))


if __name__ == '__main__':
    main()
