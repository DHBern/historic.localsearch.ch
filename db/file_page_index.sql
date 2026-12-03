-- #21: the index for everything that asks by volume and page (imports, corrections, the volume tables, the page
-- of an entry), and the end of the b-tree on the first name, which nothing uses (2 scans against 65,000 of the
-- trigram index on the same column). Needs the owner of the table; CONCURRENTLY, so the site keeps answering
-- (not inside a transaction).
--   psql -v ON_ERROR_STOP=1 -f db/file_page_index.sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_file_page ON records (file, page);
DROP INDEX CONCURRENTLY IF EXISTS idx_entityname2;
ANALYZE records;
