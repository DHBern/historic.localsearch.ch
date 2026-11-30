import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db/index.ts';
import { municipalities, placeYear } from '#lib/server/db/schema.ts';
import { and, asc, eq, ne } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import { csvLine } from '#lib/search.ts';

// the tables change only with an import: an hour in the browser, a day at the edge
const CACHE = 'public, max-age=3600, s-maxage=86400';

const file = (body: string, type: string, name: string) =>
	new Response(body, {
		headers: {
			'content-type': `${type}; charset=utf-8`,
			'content-disposition': `attachment; filename="${name}"`,
			'cache-control': CACHE
		}
	});

// five decimals are about a metre; real columns come back with float noise
const round = (value: number) => Math.round(value * 1e5) / 1e5;

/**
 * The numbers of the network map (#6) as files, from the small tables of db/place_year.sql:
 *   ?table=entries          CSV, entries per year and municipality of today; the row with bfs 0 holds the entries
 *                           of the year that are not on the map
 *   ?table=municipalities   CSV, the municipalities with their points
 *   ?year=1900              GeoJSON, the municipalities with entries in that year as points
 */
export const GET: RequestHandler = async ({ url }) => {
	const table = url.searchParams.get('table');
	const year = url.searchParams.get('year');
	const db = getDb();
	try {
		if (table === 'entries' && year === null) {
			const rows = await db
				.select({
					year: placeYear.year,
					bfs: placeYear.bfs,
					name: municipalities.name,
					canton: municipalities.canton,
					entries: placeYear.entries
				})
				.from(placeYear)
				.leftJoin(municipalities, eq(municipalities.bfs, placeYear.bfs))
				.orderBy(asc(placeYear.year), asc(placeYear.bfs));
			const lines = [csvLine(['year', 'bfs', 'municipality', 'canton', 'entries'])];
			for (const row of rows) {
				lines.push(csvLine([row.year, row.bfs, row.name ?? '', row.canton ?? '', row.entries]));
			}
			return file(lines.join(''), 'text/csv', 'historic-localsearch_entries-per-year.csv');
		}
		if (table === 'municipalities' && year === null) {
			const rows = await db.select().from(municipalities).orderBy(asc(municipalities.bfs));
			const lines = [csvLine(['bfs', 'municipality', 'canton', 'lat', 'lon'])];
			for (const row of rows) {
				lines.push(csvLine([row.bfs, row.name, row.canton, round(row.lat), round(row.lon)]));
			}
			return file(lines.join(''), 'text/csv', 'historic-localsearch_municipalities.csv');
		}
		if (year !== null && table === null) {
			const y = Number(year);
			if (!/^\d{4}$/.test(year) || y < 1880 || y > 1950) error(400, 'invalid year');
			const rows = await db
				.select({
					bfs: municipalities.bfs,
					name: municipalities.name,
					canton: municipalities.canton,
					lat: municipalities.lat,
					lon: municipalities.lon,
					entries: placeYear.entries
				})
				.from(placeYear)
				.innerJoin(municipalities, eq(municipalities.bfs, placeYear.bfs))
				.where(and(eq(placeYear.year, y), ne(placeYear.bfs, 0)))
				.orderBy(asc(municipalities.bfs));
			const features = rows.map((row) => ({
				type: 'Feature',
				geometry: { type: 'Point', coordinates: [round(row.lon), round(row.lat)] },
				properties: {
					year: y,
					bfs: row.bfs,
					municipality: row.name,
					canton: row.canton,
					entries: row.entries
				}
			}));
			return file(
				JSON.stringify({ type: 'FeatureCollection', features }),
				'application/geo+json',
				`historic-localsearch_${y}.geojson`
			);
		}
	} catch (e) {
		if (e && typeof e === 'object' && 'status' in e) throw e;
		console.error('network map export failed', e);
		error(503, 'unavailable');
	}
	error(400, 'table or year');
};
