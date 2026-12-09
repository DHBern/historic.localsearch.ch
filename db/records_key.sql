-- #21: a primary key for `records`: (file, nr), the number of the entry inside its volume. What the number means
-- and how imports keep it: db/records_number.sql.
--
-- Run as the owner of the table, not while an import runs. The site keeps answering: the column is added without
-- rewriting the table, the numbers are filled volume by volume (one transaction each, a VACUUM every 20 volumes so
-- the table does not double in size), and the index is built CONCURRENTLY. Can be run again after a break: it
-- goes on with the volumes that have no numbers yet.
--   psql -v ON_ERROR_STOP=1 -f db/records_key.sql
-- Run on production on 9.12.2026 (about 100 minutes). Correction to the line above: the site kept answering, but
-- the search took 25 s to over a minute per query while the numbers were filled. See the README.
\set ON_ERROR_STOP 1
\timing on
ALTER TABLE records ADD COLUMN IF NOT EXISTS nr integer;

-- the order of the book: page, then the place of the row in the table (the order the import wrote them)
SELECT CASE WHEN step = 'fill' THEN format(
         'UPDATE records r SET nr = x.rn FROM (SELECT ctid, row_number() OVER (ORDER BY page, ctid) AS rn FROM records WHERE file = %1$L) x WHERE r.file = %1$L AND r.ctid = x.ctid',
         file) ELSE 'VACUUM records' END
  FROM (SELECT file, row_number() OVER (ORDER BY file) AS i
          FROM (SELECT DISTINCT file FROM records WHERE nr IS NULL) v) f
 CROSS JOIN LATERAL (VALUES ('fill', 1), ('vacuum', 2)) s(step, o)
 WHERE step = 'fill' OR i % 20 = 0
 ORDER BY i, o \gexec
VACUUM records;

SELECT count(*) = 0 AS filled FROM records WHERE nr IS NULL OR file IS NULL \gset
\if :filled
\else
  \echo ABORT: rows without a number or without a volume
  \quit
\endif

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS records_file_nr ON records (file, nr);
\ir records_number.sql
-- NOT NULL without a second pass under the exclusive lock: a validated CHECK proves it
ALTER TABLE records ADD CONSTRAINT records_file_set CHECK (file IS NOT NULL) NOT VALID;
ALTER TABLE records ADD CONSTRAINT records_nr_set CHECK (nr IS NOT NULL) NOT VALID;
ALTER TABLE records VALIDATE CONSTRAINT records_file_set;
ALTER TABLE records VALIDATE CONSTRAINT records_nr_set;
BEGIN;
SET LOCAL lock_timeout = '10s';
ALTER TABLE records ALTER COLUMN file SET NOT NULL, ALTER COLUMN nr SET NOT NULL;
ALTER TABLE records ADD CONSTRAINT records_pkey PRIMARY KEY USING INDEX records_file_nr DEFERRABLE;
ALTER TABLE records DROP CONSTRAINT records_file_set, DROP CONSTRAINT records_nr_set;
COMMIT;
ANALYZE records;
SELECT count(*) AS rows, count(DISTINCT file) AS volumes, max(nr) AS highest_number FROM records;
