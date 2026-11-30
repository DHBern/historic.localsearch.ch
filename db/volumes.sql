-- One row per phone-book volume: what the coverage page (/coverage) shows (#25).
-- Counting 8 million rows takes seconds, so the page reads this small table instead.
-- Run it after every import or correction of `records`; it replaces the whole content.
BEGIN;
CREATE TABLE IF NOT EXISTS volumes (
	file text PRIMARY KEY,
	year integer NOT NULL,
	entries integer NOT NULL,
	-- pages that have at least one entry, and the first and last of them
	pages integer NOT NULL,
	first_page integer,
	last_page integer,
	-- entries with a name field (the others are searchable as text only)
	with_fields integer NOT NULL,
	-- the three places with the most entries
	places text NOT NULL,
	updated timestamptz NOT NULL
);
GRANT SELECT ON volumes TO PUBLIC;
DELETE FROM volumes;
INSERT INTO volumes
SELECT v.file, v.year, v.entries, v.pages, v.first_page, v.last_page, v.with_fields,
       coalesce(p.places, ''), now()
FROM (
	SELECT file, min(year) AS year, count(*) AS entries, count(DISTINCT page) AS pages,
	       min(page) AS first_page, max(page) AS last_page, count(entityname1) AS with_fields
	FROM records
	WHERE file IS NOT NULL AND year IS NOT NULL
	GROUP BY file
) v
LEFT JOIN (
	SELECT file, string_agg(locality, ', ' ORDER BY n DESC, locality) AS places
	FROM (
		SELECT file, locality, count(*) AS n,
		       row_number() OVER (PARTITION BY file ORDER BY count(*) DESC, locality) AS r
		FROM records
		WHERE file IS NOT NULL AND locality IS NOT NULL AND btrim(locality) <> ''
		GROUP BY file, locality
	) t
	WHERE r <= 3
	GROUP BY file
) p USING (file);
SELECT count(*) AS volumes, sum(entries) AS entries FROM volumes;

-- #29: one row per page with entries, and the gaps inside the volumes. An import can be checked against these
-- without a pass over all rows (ptt_phonebook_tools: datafix/check_volume.py), and the coverage page names the
-- gaps where entries are missing.
--   volume_pages  entries per page, and a mark of the page (the smallest hash of its entries): two volumes with
--                 the same marks on most pages are the same volume imported twice
--   volume_gaps   runs of three or more pages without entries after the first tenth of a volume (before that
--                 stands the front matter), with what db/known_gaps.sql knows about them (kind NULL: not looked at)
\ir known_gaps.sql
CREATE TABLE IF NOT EXISTS volume_pages (
	file text NOT NULL,
	page integer NOT NULL,
	entries integer NOT NULL,
	mark text NOT NULL,
	PRIMARY KEY (file, page)
);
CREATE TABLE IF NOT EXISTS volume_gaps (
	file text NOT NULL,
	first_page integer NOT NULL,
	last_page integer NOT NULL,
	pages integer NOT NULL,
	kind text,
	note text,
	PRIMARY KEY (file, first_page)
);
GRANT SELECT ON volume_pages, volume_gaps TO PUBLIC;
DELETE FROM volume_pages;
INSERT INTO volume_pages
SELECT file, page, count(*), min(md5(coalesce(aggregatedcontent, '')))
FROM records
WHERE file IS NOT NULL AND page IS NOT NULL
GROUP BY file, page;
DELETE FROM volume_gaps;
INSERT INTO volume_gaps
SELECT p.file, p.prev + 1, p.page - 1, p.page - p.prev - 1, k.kind, k.note
FROM (SELECT file, page, lag(page) OVER (PARTITION BY file ORDER BY page) AS prev FROM volume_pages) p
JOIN volumes v USING (file)
LEFT JOIN known_gaps k ON k.file = p.file AND k.first_page = p.prev + 1 AND k.last_page = p.page - 1
WHERE p.page - p.prev - 1 >= 3 AND p.prev + 1 - v.first_page >= 0.1 * (v.last_page - v.first_page + 1);
ANALYZE volume_pages;
SELECT coalesce(kind, 'not looked at') AS gaps, count(*) AS runs, sum(pages) AS pages FROM volume_gaps GROUP BY 1 ORDER BY 1;
COMMIT;
