"""Borders of today's municipalities -> ref/borders_g1.tsv (bfs, name, MultiPolygon coordinates as JSON).

  ref_borders.py [YEAR]        default 2026

Source: "Generalisierte Gemeindegrenzen (G1)" of the Federal Statistical Office (BFS/OFS), open data, read from
the linked data service of the federal geodata infrastructure, https://geo.ld.admin.ch/query (SPARQL; see
https://www.geo.admin.ch/de/linked-data-dienst-geodaten-verlinken). The dataset there is
https://geo.ld.admin.ch/data/generalizedBordersG1:municipalities . Source to be named on the page:
"Bundesamt für Statistik (BFS), generalisierte Gemeindegrenzen".

The borders are generalised (a town has some dozen points, not thousands), in WGS84. Coordinates are rounded to
five decimals (about a metre); neighbours keep their common points, so areas can be joined (build_areas.py).
The service is asked once, here; the site reads the file's result from the database, never the service.
"""
import json, os, re, sys, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ENDPOINT = "https://geo.ld.admin.ch/query"
QUERY = """
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
PREFIX gn: <http://www.geonames.org/ontology#>
PREFIX dct: <http://purl.org/dc/terms/>
PREFIX schema: <http://schema.org/>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT ?bfs ?name ?wkt WHERE {
  ?s gn:featureCode gn:A.ADM3 ; dct:issued "%d-01-01"^^xsd:date ; schema:name ?name ;
     <https://geo.ld.admin.ch/def/bfsNumber> ?bfs ; geo:hasGeometry ?g .
  ?g geo:asWKT ?wkt . FILTER(CONTAINS(STR(?g), "geometry-g1"))
}"""


def rings(wkt):
    """WKT POLYGON / MULTIPOLYGON -> [[ring, ...], ...], a ring a list of [lon, lat] rounded to 5 decimals."""
    kind, body = re.match(r"\s*(MULTIPOLYGON|POLYGON)\s*(.*)$", wkt, re.S).groups()
    polys = re.findall(r"\(\(.*?\)\)", body, re.S) if kind == "MULTIPOLYGON" else [body]
    out = []
    for poly in polys:
        rs = []
        for ring in re.findall(r"\(([^()]+)\)", poly):
            pts = []
            for pair in ring.split(","):
                lon, lat = pair.split()[:2]
                p = [round(float(lon), 5), round(float(lat), 5)]
                if not pts or pts[-1] != p: pts.append(p)
            if len(pts) >= 4: rs.append(pts)
        if rs: out.append(rs)
    return out


def main():
    year = int(sys.argv[1]) if len(sys.argv) > 1 else 2026
    data = urllib.parse.urlencode({"query": QUERY % year}).encode()
    req = urllib.request.Request(ENDPOINT, data, {"accept": "application/sparql-results+json", "user-agent": "python-urllib"})
    rows = json.load(urllib.request.urlopen(req, timeout=300))["results"]["bindings"]
    seen = {}
    for r in rows:
        seen[int(r["bfs"]["value"])] = (r["name"]["value"], rings(r["wkt"]["value"]))
    with open(os.path.join(HERE, "ref", "borders_g1.tsv"), "w", encoding="utf-8") as f:
        f.write(f"# Generalisierte Gemeindegrenzen (G1) {year}, Bundesamt für Statistik (BFS); via {ENDPOINT}\n")
        for bfs in sorted(seen):
            f.write(f"{bfs}\t{seen[bfs][0]}\t{json.dumps(seen[bfs][1], separators=(',', ':'))}\n")
    print(len(seen), "municipalities of", year)


if __name__ == "__main__":
    main()
