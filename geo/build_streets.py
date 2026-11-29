"""Street points for the map (#46): geo/build.sh runs this after the place table.

  build_streets.py STREETS.tsv OUT_DIR      STREETS: bfs, street, entries (street strings of the entries the place
                                            table puts in the municipalities of street_towns.txt)

Like the place table, this resolves the STRINGS, not the entries: "Forchstr. 381" -> Forchstrasse, with the point
the official directory of streets gives that street (ref/streets_official.csv). House numbers are not placed: the
point is one point of today's street of that name. A street that was renamed, a building given as address or a
misreading gets no row.

Writes OUT_DIR/streets_load.tsv (bfs, street as printed, name, lat, lon; COPY text format) and streets_report.json.
"""
import collections, csv, json, math, os, re, sys, unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
SAME_KM = 0.7   # two streets of one name in a municipality, this far apart: not decidable from the name

ABBR = [(r"str\.?$", "strasse"), (r"(?<=[a-zäöü])g\.$", "gasse"), (r"(?<=[a-zäöü])w\.$", "weg"),
        (r"(?<=[a-zäöü])pl\.$", "platz"), (r"(?<=[a-zäöü])q\.$", "quai"), (r"vorst\.$", "vorstadt"),
        (r"^Unt\. ", "Untere "), (r"^Ob\. ", "Obere "), (r"^St\.\s?(?=[A-Z])", "St. ")]


def fold(s):
    return "".join(c for c in unicodedata.normalize("NFD", s.lower().replace("ß", "ss")) if not unicodedata.combining(c))


def clean(street):
    """The street name in a street field: "Forchstr. 381" -> "Forchstrasse"; None if it names another place."""
    s = street.strip()
    if re.search(r",\s*[^\W\d_](?:[^\W\d_]|['’])", s): return None                    # "Zollstr. 24, W'thur"
    s = s.split("/")[0]
    s = re.sub(r"(?<=[a-zäöüé])-\s+(?=[a-zäöü])", "", s)               # "Weiher- weg"
    s = re.sub(r"-(?=str\b|strasse|gasse|weg|platz)", "", s)             # "Briner-str."
    s = re.sub(r"^\d+\s*(bis|ter|[a-c])?\s+", "", s)                     # "20 Bahnhofstr."
    dot = s.rstrip(" ,0123456789").endswith(".")
    s = re.sub(r"[,\s]+\d+[\dIlOo]*\s*(bis|ter|[a-z])?\.?$", "", s).strip(" ,.") + ("." if dot else "")
    s = re.sub(r"[,\s]+\d.*$", "", s).strip(" ,")
    for rx, rep in ABBR: s = re.sub(rx, rep, s)
    return s


def key(s):
    return "".join(re.sub(r"[^a-z0-9 ]+", " ", fold(s)).split()).replace("strasse", "str")


def km(a, b):
    return math.hypot((a[0] - b[0]) * 111.2, (a[1] - b[1]) * 76)


# French: the book prints "av. Gare 12", "r. du Rhône", "bd Gges-Favon", "Maupas"; the directory has
# "Avenue de la Gare", "Rue du Rhône", "Boulevard Georges-FAVON", "Rue du Maupas".
FR = [(r"^r\.?\s+", "rue "), (r"^av(?:en)?\.?\s+", "avenue "), (r"^ch\.?\s+", "chemin "), (r"^b(?:d|oul)\.?\s+", "boulevard "),
      (r"^pl\.?\s+", "place "), (r"^rte\.?\s+", "route "), (r"^q\.?\s+", "quai "), (r"^pass\.?\s+", "passage "),
      (r"^esc\.?\s+", "escaliers "), (r"^sq\.?\s+", "square "), (r"^prom\.?\s+", "promenade ")]
FR_WORDS = {"st": "saint", "ste": "sainte", "mt": "mont", "gd": "grand", "gde": "grande", "pt": "petit", "pte": "petite",
            "vx": "vieux", "dr": "docteur", "gal": "general"}
FR_TYPES = {"rue", "avenue", "chemin", "boulevard", "place", "route", "quai", "escaliers", "passage", "ruelle",
            "sentier", "square", "promenade", "cours", "allee"}
FR_SMALL = {"de", "du", "des", "la", "le", "les", "l", "d"}


def clean_fr(street):
    """The street name in a French street field: "12 av. Gare" -> "avenue Gare"; None if it names another place."""
    s = street.strip()
    if re.search(r",\s*[^\W\d_](?:[^\W\d_]|['’])", s): return None                    # "r. Vautier 45, Carouge"
    s = s.split("/")[0]
    s = re.sub(r"^\d+\s*(bis|ter|[a-c])?[,\s]+", "", s)                   # "20 r. Beau-Séjour"
    s = re.sub(r"[,\s]+\d.*$", "", s).strip(" ,")                         # "av. Gare 12 bis"
    for rx, rep in FR: s = re.sub(rx, rep, s, flags=re.I)
    return s


def words_fr(s):
    """The words that tell French streets apart: no articles, the usual short forms written out."""
    t = [FR_WORDS.get(w, w) for w in re.sub(r"[^a-z0-9 ]+", " ", fold(s)).split()]
    return [w for w in t if w not in FR_SMALL]


def short_for(a, b):
    """"gges" for "georges", "j" for "juste": the same first letter, and its letters in that order."""
    if a[:1] != b[:1]: return False
    rest = iter(b)
    return all(c in rest for c in a)


def find_fr(t, street):
    """The row of the register `t` of a French town for a cleaned street name, or None."""
    w = words_fr(street)
    if not w: return None
    hit = t["full"].get("".join(w))
    if hit: return hit
    if w[0] in FR_TYPES and len(w) > 1:
        # "boulevard gges favon": the same kind of street, the same last word, the words before it shortened
        same = t["last"].get((w[0], w[-1]), ())
        cands = [r for ws, r in same
                 if len(ws) == len(w) and all(short_for(a, b) for a, b in zip(w[1:-1], ws[1:-1]))]
        # "rue Petitot" for "Rue Jean-PETITOT": the book leaves out the first name
        if not cands and len(w) == 2: cands = [r for ws, r in same]
        return cands[0] if len(cands) == 1 else None
    # no kind of street ("Maupas", "Grand-Chêne"): the one street of that name, whatever its kind
    cands = t["core"].get("".join(w), ())
    # "Grand-Chêne" is the Rue and the Escaliers du Grand-Chêne: one place, if they lie together
    if cands and all(km(cands[0][1:], r[1:]) <= SAME_KM for r in cands):
        return next((r for r in cands if r[0].startswith("Rue ")), cands[0])
    return None


def register():
    """bfs -> key -> (name, lat, lon); names that stand for two distant streets are left out.
    A French town (most of its streets are a "Rue", "Chemin" or "Avenue") has {"full", "last", "core"} instead,
    for find_fr."""
    rows = collections.defaultdict(list)
    for r in csv.DictReader(open(os.path.join(HERE, "ref", "streets_official.csv"), encoding="utf-8")):
        rows[r["bfs"]].append((r["name"], float(r["lat"]), float(r["lon"])))
    out = {}
    for bfs, rs in rows.items():
        french = 2 * sum(r[0].startswith(("Rue ", "Chemin ", "Avenue ")) for r in rs) > len(rs)
        t = {}; twice = set()
        for r in rs:
            k = "".join(words_fr(r[0])) if french else key(r[0])
            if k in t and km(t[k][1:], r[1:]) > SAME_KM: twice.add(k)
            t.setdefault(k, r)
        for k in twice: t.pop(k, None)
        if french:
            last = collections.defaultdict(list); core = collections.defaultdict(list)
            for r in t.values():
                w = words_fr(r[0])
                if w[0] in FR_TYPES and len(w) > 1:
                    last[(w[0], w[-1])].append((w, r))
                    # not the roads named after where they lead: a bare "Renens" is the town, not the Chemin de Renens
                    if not re.match(r"(Route|Chemin) d(e |')", r[0]): core["".join(w[1:])].append(r)
            t = {"french": True, "full": t, "last": last, "core": core}
        out[bfs] = t
    return out


def find(reg, bfs, street):
    """The row (name, lat, lon) of the register for a street field as printed, or None."""
    t = reg.get(bfs)
    if not t: return None
    if "french" in t:
        c = clean_fr(street)
        return find_fr(t, c) if c else None
    c = clean(street)
    return t.get(key(c)) if c else None


def main():
    src, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True)
    reg = register(); rep = collections.defaultdict(collections.Counter)
    esc = lambda v: str(v).replace("\\", "\\\\").replace("\t", " ")
    with open(f"{out}/streets_load.tsv", "w", encoding="utf-8") as f:
        for line in open(src, encoding="utf-8"):
            bfs, street, n = line.rstrip("\n").split("\t"); n = int(n)
            rep[bfs]["entries"] += n; rep[bfs]["strings"] += 1
            hit = find(reg, bfs, street)
            if hit:
                rep[bfs]["placed"] += n
                f.write("\t".join(esc(v) for v in (bfs, street, hit[0], hit[1], hit[2])) + "\n")
    json.dump(rep, open(f"{out}/streets_report.json", "w"), indent=1)
    for bfs, v in sorted(rep.items()):
        print(f'streets {bfs}: {v["strings"]} strings, {v["placed"]} of {v["entries"]} entries with a street placed ({100 * v["placed"] / max(v["entries"], 1):.1f} %)')


if __name__ == "__main__":
    main()
