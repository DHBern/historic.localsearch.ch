import { afterAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { testDatabaseEnv } from '../env.ts';

// Checks the test database itself: if these fail, the fixture is not loaded
// (run `pnpm test:db`) and every other failure is noise.
const env = testDatabaseEnv();
const sql = postgres({
	host: env.DATABASE_HOST,
	port: Number(env.DATABASE_PORT),
	database: env.DATABASE_NAME,
	user: env.DATABASE_USER,
	pass: env.DATABASE_PASSWORD
});
afterAll(() => sql.end());

describe('fixture database', () => {
	it('holds the fixture rows', async () => {
		const [{ n }] = await sql`select count(*)::int n from records`;
		expect(n).toBe(3700);
	});

	it('has the trigram extension the search needs', async () => {
		const rows = await sql`select 1 from pg_extension where extname = 'pg_trgm'`;
		expect(rows).toHaveLength(1);
	});

	it('has more "Hodel" hits than the 2,500 rows a search used to return', async () => {
		const [{ n }] = await sql`
			select count(*)::int n from records
			where entityname1 ilike '%Hodel%' or aggregatedcontent ilike '%Hodel%'`;
		expect(n).toBe(3092);
	});

	it('covers fields (up to 1937, and one volume of 1938) and text fragments (from 1938)', async () => {
		const [{ fields, fragments }] = await sql`
			select count(*) filter (where year <= 1937 and entityname1 is not null)::int fields,
			       count(*) filter (where year >= 1938 and entityname1 is null)::int fragments
			from records`;
		expect(fields).toBeGreaterThan(1000);
		expect(fragments).toBeGreaterThan(1000);
	});

	it('has the place table for the map, built by geo/build.sh', async () => {
		const [zh] = await sql`
			select municipality, canton, confidence from places
			where locality = 'Zürich' and file = 'P-260-1_Zuerich_1880'`;
		expect(zh).toEqual({ municipality: 'Zürich', canton: 'ZH', confidence: 'high' });
		// every row points into Switzerland
		const [{ n }] = await sql`
			select count(*)::int n from places
			where lat not between 45.8 and 47.9 or lon not between 5.9 and 10.5`;
		expect(n).toBe(0);
	});

	it('has the pages and the gaps of the volumes, built by db/volumes.sql (#29)', async () => {
		// one row per page with entries, with the number of entries on it
		const [{ pages, entries }] =
			await sql`select count(*)::int pages, sum(entries)::int entries from volume_pages`;
		const [{ n }] =
			await sql`select count(*)::int n from (select distinct file, page from records where page is not null) x`;
		expect(pages).toBe(n);
		expect(entries).toBe(3700);
		// a gap is a run of pages without entries between two pages that have some
		const gaps = await sql`
			select g.file, g.first_page, g.last_page, g.pages,
			       exists (select 1 from volume_pages p where p.file = g.file and p.page between g.first_page and g.last_page) inside,
			       exists (select 1 from volume_pages p where p.file = g.file and p.page = g.first_page - 1) before,
			       exists (select 1 from volume_pages p where p.file = g.file and p.page = g.last_page + 1) after
			from volume_gaps g`;
		expect(gaps.length).toBeGreaterThan(10);
		for (const gap of gaps) {
			expect(gap.pages).toBe(gap.last_page - gap.first_page + 1);
			expect(gap.pages).toBeGreaterThanOrEqual(3);
			expect([gap.inside, gap.before, gap.after]).toEqual([false, true, true]);
		}
		// the list of gaps looked at on the scans is loaded with it
		const [known] =
			await sql`select count(*)::int n, count(*) filter (where kind = 'entries')::int lost from known_gaps`;
		expect(known.n).toBeGreaterThan(60);
		expect(known.lost).toBeGreaterThan(0);
	});

	it('has the occupation register and the occupations of the entries', async () => {
		const [{ n }] = await sql`select count(*)::int n from occupation_register`;
		expect(n).toBeGreaterThan(100);
		const forms = await sql`
			select distinct supplement from records
			where occupations @> array['landwirt'] order by 1`;
		// one occupation, several printed forms
		expect(forms.length).toBeGreaterThan(1);
		// every id in the entries is an id of the register
		const [{ unknown }] = await sql`
			select count(*)::int unknown from (select distinct unnest(occupations) id from records) x
			where id not in (select id from occupation_register)`;
		expect(unknown).toBe(0);
	});
});
