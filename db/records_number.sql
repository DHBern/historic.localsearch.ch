-- #21: the number of an entry inside its volume. (file, nr) is the primary key of `records`.
--
-- - An INSERT without a number gets the next free one of its volume (trigger). So `INSERT INTO records SELECT *
--   FROM staging` keeps working, as long as the staging table has no `nr` of its own: the import scripts of the
--   tools repository drop it from their `(LIKE records)` copies.
-- - `records_renumber(volume)` counts a volume again from 1, in the order of the book (page, then the order the
--   rows came in). The import scripts call it after they replaced a volume or pages of it.
--
-- So the numbers of a volume change when it is imported again, and only then. Once a volume is not read again,
-- (file, nr) is a permanent address of its entries. A correction that deletes a row leaves a gap; it does not
-- move the other numbers.
--
-- Idempotent; also loaded by the test fixture.
CREATE OR REPLACE FUNCTION records_number() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  slot text;
  last text;
BEGIN
  IF NEW.nr IS NULL THEN
    -- the highest number of the volume is looked up once per transaction and counted on from there: asking the
    -- table for every row of an import is quadratic (each look passes the rows the import has just deleted)
    slot := 'records_nr.v' || md5(NEW.file);
    last := current_setting(slot, true);
    IF last IS NULL OR last = '' THEN
      SELECT coalesce(max(nr), 0)::text INTO last FROM records WHERE file = NEW.file;
    END IF;
    NEW.nr := last::integer + 1;
    PERFORM set_config(slot, NEW.nr::text, true);
  ELSE
    -- a row that brings its number moves the count on, so a later row without one cannot collide with it
    slot := 'records_nr.v' || md5(NEW.file);
    last := current_setting(slot, true);
    IF last IS NOT NULL AND last <> '' AND last::integer < NEW.nr THEN
      PERFORM set_config(slot, NEW.nr::text, true);
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS records_number ON records;
CREATE TRIGGER records_number BEFORE INSERT ON records FOR EACH ROW EXECUTE FUNCTION records_number();

CREATE OR REPLACE FUNCTION records_renumber(vol text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE changed integer;
BEGIN
  -- the numbers swap places inside one statement: the key is checked at its end
  SET CONSTRAINTS records_pkey DEFERRED;
  UPDATE records r SET nr = x.rn
    FROM (SELECT ctid, row_number() OVER (ORDER BY page, nr) AS rn FROM records WHERE file = vol) x
   WHERE r.file = vol AND r.ctid = x.ctid AND r.nr IS DISTINCT FROM x.rn;
  GET DIAGNOSTICS changed = ROW_COUNT;
  SET CONSTRAINTS records_pkey IMMEDIATE;
  -- rows that follow in this transaction count on from the new end
  PERFORM set_config('records_nr.v' || md5(vol), (SELECT coalesce(max(nr), 0)::text FROM records WHERE file = vol), true);
  RETURN changed;
END $$;
