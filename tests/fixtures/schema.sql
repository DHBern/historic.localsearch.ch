-- The table as it exists in production (one table), with the
-- trigram indexes the search relies on.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
DROP TABLE IF EXISTS records;
CREATE TABLE records (
	entityname1 text,
	entityname2 text,
	supplement text,
	street text,
	locality text,
	phonenumber text,
	year integer,
	page integer,
	file text,
	network text,
	aggregatedcontent text,
	-- from the re-reading of 1938-1950 only (#58)
	kind text,
	title text,
	alliance text,
	-- ids of the normalised occupations, from the occupation register (#58)
	occupations text[],
	-- the number of the entry inside its volume (#21): the last column, given by the trigger of db/records_number.sql
	nr integer NOT NULL,
	CONSTRAINT records_pkey PRIMARY KEY (file, nr) DEFERRABLE
);
\ir ../../db/records_number.sql
