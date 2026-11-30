-- The areas of the area codes (network groups) of 1938–1950, for the map of the network (#89). One row per code:
-- the municipalities of today that carry it (`place_codes`), joined into one outline in today's borders.
-- Built by geo/build_areas.py from `place_codes` and the generalised municipal borders of the Federal Statistical
-- Office (geo/ref/borders_g1.tsv); geo/build_areas.sh calls this script. It replaces the whole content.
--   psql -v ON_ERROR_STOP=1 -v areasfile=geo/out/areas_load.tsv -f db/code_areas.sql
BEGIN;
CREATE TABLE IF NOT EXISTS code_areas (
	code text PRIMARY KEY,
	-- the municipality of the code with the most entries
	place text NOT NULL,
	municipalities integer NOT NULL,
	entries integer NOT NULL,
	-- 0..5, different for codes that touch
	colour integer NOT NULL,
	-- JSON: closed lines of [lat, lon]; one shape, even-odd rule (a line inside a line is a hole)
	rings text NOT NULL
);
GRANT SELECT ON code_areas TO PUBLIC;
CREATE TEMP TABLE code_areas_load (LIKE code_areas) ON COMMIT DROP;
-- \copy takes no variables: build the command first
\set copy_areas '\\copy code_areas_load FROM ' :'areasfile'
:copy_areas
-- an empty or broken file must not empty the table
SELECT count(*) > 0 AS ok FROM code_areas_load \gset
\if :ok
\else
  \echo 'ABORT: no rows in the file'
  ROLLBACK;
  \quit
\endif
DELETE FROM code_areas;
INSERT INTO code_areas SELECT * FROM code_areas_load;
ANALYZE code_areas;
SELECT count(*) AS codes, sum(municipalities) AS municipalities, sum(entries) AS entries FROM code_areas;
COMMIT;
