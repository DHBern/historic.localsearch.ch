"""Areas of the area codes (network groups) of 1938-1950 for the map (#89): geo/build_areas.sh runs this.

  build_areas.py PLACE_CODES.tsv OUT_DIR     PLACE_CODES: bfs, code, municipality, entries (the table place_codes)

`place_codes` gives a municipality of today the code its entries of 1938-1950 carry. Here the borders of the
municipalities of one code (ref/borders_g1.tsv, Federal Statistical Office) are joined into one area: the lines
two municipalities of the same code share are left out, what remains is the outline. The areas are therefore
the network groups in TODAY's borders, with gaps where a municipality has no code.

A municipality that lies alone among other codes, far from the rest of its own, is left out: its code comes from
entries of a place of the same name elsewhere ("Wil" for Wil SG put in Wil ZH). The report lists them.

Writes OUT_DIR/areas_load.tsv (code, main place, municipalities, entries, colour, rings as JSON; COPY text
format) and areas_report.json. `rings` is a list of closed lines of [lat, lon]; drawn as ONE shape with the
even-odd rule, lines inside lines are holes. `colour` is a number 0..5, different for codes that touch.
"""
import collections, json, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ALONE_KM = 20      # no neighbour of the own code and the nearest of it this far: a wrong assignment
COLOURS = 6


def borders():
    """bfs -> list of rings ([lon, lat] points) of the municipality."""
    out = {}
    for line in open(os.path.join(HERE, "ref", "borders_g1.tsv"), encoding="utf-8"):
        if line.startswith("#"): continue
        bfs, _, rings = line.rstrip("\n").split("\t")
        out[int(bfs)] = [ring for poly in json.loads(rings) for ring in poly]
    return out


def edges(rings):
    for ring in rings:
        for a, b in zip(ring, ring[1:]):
            a, b = tuple(a), tuple(b)
            if a != b: yield (a, b) if a < b else (b, a)


def neighbours(border):
    """bfs -> the municipalities it shares a line with."""
    owners = collections.defaultdict(set)
    for bfs, rings in border.items():
        for e in edges(rings): owners[e].add(bfs)
    out = collections.defaultdict(set)
    for s in owners.values():
        for a in s: out[a] |= s - {a}
    return out


def middle(rings):
    pts = [p for ring in rings for p in ring]
    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)


def km(a, b):
    return math.hypot((a[0] - b[0]) * 76, (a[1] - b[1]) * 111.2)


def alone(code, border, near):
    """The municipalities whose code is not to be trusted: bfs -> km to the nearest of the same code."""
    mid = {b: middle(border[b]) for b in code}
    out = {}
    for b, c in code.items():
        coded = [code[n] for n in near[b] if n in code]
        if len(coded) < 2 or c in coded: continue
        others = [km(mid[b], mid[o]) for o in code if code[o] == c and o != b]
        if others and min(others) > ALONE_KM: out[b] = round(min(others), 1)
    return out


def outline(members, border):
    """The rings around a set of municipalities: every line that only one of them has, chained into closed lines."""
    count = collections.Counter(e for b in members for e in edges(border[b]))
    link = collections.defaultdict(list)
    for (a, b), n in count.items():
        if n % 2:
            link[a].append(b); link[b].append(a)
    rings = []
    for start in sorted(link):
        while link[start]:
            ring = [start]; at = start
            while True:
                nxt = link[at].pop(); link[nxt].remove(at)
                ring.append(nxt); at = nxt
                if at == start: break
            if len(ring) >= 4: rings.append([[lat, lon] for lon, lat in ring])
    return rings


def colours(codes, code, near):
    """A number per code, different for two codes with touching municipalities (the larger codes choose first)."""
    touch = collections.defaultdict(set)
    for b, c in code.items():
        for n in near[b]:
            if n in code and code[n] != c: touch[c].add(code[n])
    out = {}
    for c in sorted(codes, key=lambda c: (-len(touch[c]), c)):
        used = {out[t] for t in touch[c] if t in out}
        out[c] = next((k for k in range(COLOURS) if k not in used), len(used) % COLOURS)
    return out


def main():
    src, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True)
    border = borders(); code = {}; name = {}; entries = {}; unknown = []
    for line in open(src, encoding="utf-8"):
        bfs, c, municipality, n = line.rstrip("\n").split("\t"); bfs = int(bfs)
        if bfs not in border: unknown.append(bfs); continue
        code[bfs] = c; name[bfs] = municipality; entries[bfs] = int(n)
    near = neighbours(border)
    dropped = alone(code, border, near)
    for b in dropped: code.pop(b)
    members = collections.defaultdict(list)
    for b, c in code.items(): members[c].append(b)
    colour = colours(members, code, near)
    esc = lambda v: str(v).replace("\\", "\\\\").replace("\t", " ")
    with open(f"{out}/areas_load.tsv", "w", encoding="utf-8") as f:
        for c in sorted(members):
            ms = members[c]; main_place = name[max(ms, key=lambda b: entries[b])]
            rings = outline(ms, border)
            f.write("\t".join(esc(v) for v in (c, main_place, len(ms), sum(entries[b] for b in ms), colour[c],
                                               json.dumps(rings, separators=(",", ":")))) + "\n")
    report = {"codes": len(members), "municipalities": len(code), "all_municipalities": len(border),
              "without_border": unknown,
              "left_out": [{"bfs": b, "municipality": name[b], "km_to_own_code": d} for b, d in sorted(dropped.items())]}
    json.dump(report, open(f"{out}/areas_report.json", "w"), indent=1, ensure_ascii=False)
    print(f'areas: {len(members)} codes, {len(code)} of {len(border)} municipalities; left out as wrongly assigned: '
          + (", ".join(f"{name[b]} ({d} km)" for b, d in sorted(dropped.items())) or "none"))


if __name__ == "__main__":
    main()
