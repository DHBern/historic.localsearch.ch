import type { Actions, PageServerLoad } from './$types';
import { getDb } from '#lib/server/db/index.ts';
import {
	books,
	codeYears,
	placeCodes,
	occupationRegister,
	places,
	placesNet,
	records,
	streets,
	volumes
} from '#lib/server/db/schema.ts';
import { and, asc, count, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import { fail } from '@sveltejs/kit';
import { EXPORT_MAX, excerpt } from '#lib/search.ts';
import {
	CODE_FIRST_YEAR,
	approxSetup,
	criteria,
	networkKey,
	tieBreak
} from '#lib/server/criteria.ts';

// counting the hits of a very broad search must not hold up the answer
const COUNT_TIMEOUT_MS = 4000;
// an approximate search of a frequent word reads much of the table: it gives up after this long
const APPROX_TIMEOUT_MS = 20000;

/** Entries on one page of the list (#22). */
const PAGE_SIZE = 20;
/** The list can be turned as far as the export reaches. */
const LAST_PAGE = EXPORT_MAX / PAGE_SIZE;

/**
 * One page of entries in the order asked for (#22), and whether more follow. An approximate search (#26) also says
 * of every entry how much it resembles the term (`similarity`, 1 = as typed).
 */
async function pageOf(
	where: SQL | undefined,
	order: SQL[],
	page: number,
	similarity?: SQL<number>
) {
	const rows = await getDb().transaction(async (tx) => {
		if (similarity) await tx.execute(approxSetup);
		await tx.execute(sql.raw(`set local statement_timeout = ${APPROX_TIMEOUT_MS}`));
		return await tx
			.select({ ...getTableColumns(records), similarity: similarity ?? sql<null>`null` })
			.from(records)
			.where(where)
			.orderBy(...order, tieBreak)
			.limit(PAGE_SIZE + 1)
			.offset((page - 1) * PAGE_SIZE);
	});
	return { rows: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
}

/**
 * The hits per year of a search, all its years (#22): the overview above the list, and the number of all hits.
 * Null when counting a very broad search takes too long; the list is then shown without them.
 */
async function yearCounts(where: SQL | undefined, approx: boolean) {
	try {
		return await getDb().transaction(async (tx) => {
			if (approx) await tx.execute(approxSetup);
			await tx.execute(sql.raw(`set local statement_timeout = ${COUNT_TIMEOUT_MS}`));
			return await tx
				.select({ year: records.year, n: count() })
				.from(records)
				.where(where)
				.groupBy(records.year)
				.orderBy(asc(records.year));
		});
	} catch {
		return null;
	}
}

/** The municipality the list is narrowed to, by its number: its name for the page. */
async function placeName(bfs: number) {
	try {
		const [row] = await getDb()
			.select({ name: places.municipality })
			.from(places)
			.where(eq(places.bfs, bfs))
			.limit(1);
		return row?.name ?? String(bfs);
	} catch {
		return String(bfs);
	}
}

/** The parts of the query string that make a search: without any of them the page shows the form only. */
const TERMS = [
	'searchstring',
	'entityname1',
	'entityname2',
	'supplement',
	'street',
	'locality',
	'phonenumber',
	'alliance',
	'occupation'
];

/**
 * The answer to the search in the query string (#22): one page of entries, the number of hits, and the hits per
 * year. Undefined without a search; `error` says what was wrong with it.
 */
async function answer(query: URLSearchParams) {
	if (!TERMS.some((name) => (query.get(name) ?? '').trim() !== '')) {
		// a search that was sent without any term says so; the bare page does not
		return query.has('from') || query.has('searchstring')
			? { error: 'no_criteria' as const }
			: undefined;
	}
	const found = criteria(query, true);
	if ('error' in found) return { error: found.error };
	const asked = query.get('p') ?? '1';
	const page = /^\d{1,4}$/.test(asked) ? Math.min(LAST_PAGE, Math.max(1, Number(asked))) : 1;
	const placeAsked = Number(query.get('place') ?? '');
	try {
		const [list, counted, place] = await Promise.all([
			pageOf(found.where, found.order, page, found.similarity),
			yearCounts(found.whereAllYears, found.approx),
			placeAsked ? placeName(placeAsked) : undefined
		]);
		const years = counted
			?.filter((row) => row.year !== null)
			.map((row) => ({ year: row.year!, n: row.n }));
		const all = counted?.reduce((sum, row) => sum + row.n, 0);
		// the hits of the list: of the one year it is narrowed to, else of all
		const total =
			found.year === undefined
				? (all ?? null)
				: counted
					? (years!.find((row) => row.year === found.year)?.n ?? 0)
					: null;
		return {
			// the entry text goes to the page as HTML: escaped, hits marked
			results: list.rows.map((row) => ({
				...row,
				similarity: row.similarity === null ? undefined : Number(row.similarity),
				aggregatedcontent: row.aggregatedcontent
					? excerpt(row.aggregatedcontent, found.searchString)
					: row.aggregatedcontent
			})),
			total,
			years: years ?? null,
			year: found.year ?? null,
			place: placeAsked ? { bfs: placeAsked, name: place! } : null,
			page,
			pageSize: PAGE_SIZE,
			more: list.more && page < LAST_PAGE,
			sort: found.sort
		};
	} catch (e) {
		console.error('search failed', e);
		// an approximate search that ran out of time: say what helps
		return { error: found.approx ? ('approx_too_broad' as const) : ('failed' as const) };
	}
}

/**
 * Hits per municipality of today for the whole result, for the map (#44): one row per municipality with its
 * point, and what cannot be shown. The table `places` knows where a locality string of a volume is (#43);
 * `places_net` knows it for the names a volume holds twice, by the network of the entry (#71).
 */
async function placeCounts(where: SQL | undefined, approx: boolean, withYears: boolean) {
	const db = getDb();
	return await db.transaction(async (tx) => {
		if (approx) await tx.execute(approxSetup);
		await tx.execute(sql.raw(`set local statement_timeout = ${COUNT_TIMEOUT_MS}`));
		// a key is in one of the two tables at most
		const bfs = sql<number | null>`coalesce(${places.bfs}, ${placesNet.bfs})`;
		const name = sql<string | null>`coalesce(${places.municipality}, ${placesNet.municipality})`;
		const canton = sql<string | null>`coalesce(${places.canton}, ${placesNet.canton})`;
		const lat = sql<number | null>`coalesce(${places.lat}, ${placesNet.lat})`;
		const lon = sql<number | null>`coalesce(${places.lon}, ${placesNet.lon})`;
		const rows = await tx
			.select({
				bfs,
				name,
				canton,
				lat,
				lon,
				n: count(),
				// hits whose place was only matched by a similar spelling
				uncertain:
					sql<number>`count(*) filter (where coalesce(${places.confidence}, ${placesNet.confidence}) = 'low')`.mapWith(
						Number
					),
				// hits without any locality (volumes without fields)
				noLocality:
					sql<number>`count(*) filter (where ${records.locality} is null or btrim(${records.locality}) = '')`.mapWith(
						Number
					)
			})
			.from(records)
			.leftJoin(places, and(eq(places.locality, records.locality), eq(places.file, records.file)))
			.leftJoin(
				placesNet,
				and(
					eq(placesNet.locality, records.locality),
					eq(placesNet.file, records.file),
					sql`${placesNet.network} = ${networkKey}`
				)
			)
			.where(where)
			.groupBy(bfs, name, canton, lat, lon);
		const unplaced = rows.find((row) => row.bfs === null);
		const placed = rows
			.filter((row) => row.bfs !== null)
			.map(({ bfs, name, canton, lat, lon, n, uncertain }) => ({
				bfs,
				name,
				canton,
				// five decimals are about a metre; real columns come back with float noise
				lat: Math.round(lat! * 1e5) / 1e5,
				lon: Math.round(lon! * 1e5) / 1e5,
				n,
				uncertain
			}))
			.sort((a, b) => b.n - a.n);
		const shown = placed.reduce((sum, row) => sum + row.n, 0);
		// the hits per year, for the slider over the years of the result (#6)
		const years = withYears
			? await tx
					.select({ year: records.year, n: count() })
					.from(records)
					.where(and(where, sql`${records.year} is not null`))
					.groupBy(records.year)
					.orderBy(asc(records.year))
			: undefined;
		return {
			places: placed,
			years: years as { year: number; n: number }[] | undefined,
			total: shown + (unplaced?.n ?? 0),
			shown,
			noLocality: unplaced?.noLocality ?? 0,
			unresolved: (unplaced?.n ?? 0) - (unplaced?.noLocality ?? 0)
		};
	});
}

/**
 * Hits per street inside one municipality, for the map zoomed into a town (#46). `streets` knows the point of a
 * street string for the municipalities that have street points; for all others `available` is false.
 */
async function streetCounts(where: SQL | undefined, bfs: number, approx: boolean) {
	const db = getDb();
	return await db.transaction(async (tx) => {
		if (approx) await tx.execute(approxSetup);
		await tx.execute(sql.raw(`set local statement_timeout = ${COUNT_TIMEOUT_MS}`));
		const [known] = await tx.select({ n: count() }).from(streets).where(eq(streets.bfs, bfs));
		if (!known || known.n === 0) return { available: false as const };
		// `where` already limits the hits to the municipality
		const rows = await tx
			.select({
				name: streets.name,
				lat: streets.lat,
				lon: streets.lon,
				n: count(),
				noStreet:
					sql<number>`count(*) filter (where ${records.street} is null or btrim(${records.street}) = '')`.mapWith(
						Number
					)
			})
			.from(records)
			.leftJoin(streets, and(eq(streets.bfs, bfs), eq(streets.street, records.street)))
			.where(where)
			.groupBy(streets.name, streets.lat, streets.lon);
		const unplaced = rows.find((row) => row.name === null);
		const placed = rows
			.filter((row) => row.name !== null)
			.map(({ name, lat, lon, n }) => ({
				name: name!,
				lat: Math.round(lat! * 1e5) / 1e5,
				lon: Math.round(lon! * 1e5) / 1e5,
				n
			}))
			.sort((a, b) => b.n - a.n);
		const shown = placed.reduce((sum, row) => sum + row.n, 0);
		return {
			available: true as const,
			bfs,
			streets: placed,
			total: shown + (unplaced?.n ?? 0),
			shown,
			noStreet: unplaced?.noStreet ?? 0,
			unresolved: (unplaced?.n ?? 0) - (unplaced?.noStreet ?? 0)
		};
	});
}

/** The register of normalised occupations, for the suggestions in the form; empty if the table is missing. */
async function occupationList() {
	try {
		return await getDb().select().from(occupationRegister).orderBy(asc(occupationRegister.de));
	} catch {
		return [];
	}
}

/** The books a search can be limited to, for the suggestions in the form; empty if the table is missing (#50). */
async function bookList() {
	try {
		return await getDb()
			.select({
				book: books.book,
				kind: books.kind,
				years: books.years,
				firstYear: books.firstYear,
				lastYear: books.lastYear
			})
			.from(books)
			.orderBy(asc(books.kind), asc(books.book));
	} catch {
		return [];
	}
}

/**
 * The area codes a search from 1930 on can be limited to (#50): per code its largest place and the entries per
 * year, and the entries of every year, so that the form can say how many of them carry a code. Empty if the
 * tables are missing.
 */
async function codeList() {
	try {
		const db = getDb();
		const counts = await db
			.select()
			.from(codeYears)
			.orderBy(asc(codeYears.code), asc(codeYears.year));
		const towns = await db
			.selectDistinctOn([placeCodes.code], {
				code: placeCodes.code,
				place: placeCodes.municipality
			})
			.from(placeCodes)
			.orderBy(asc(placeCodes.code), sql`${placeCodes.entries} desc`);
		const totals = await db
			.select({ year: volumes.year, entries: sql<number>`sum(${volumes.entries})`.mapWith(Number) })
			.from(volumes)
			.where(sql`${volumes.year} >= ${CODE_FIRST_YEAR}`)
			.groupBy(volumes.year);
		const place = new Map(towns.map((t) => [t.code, t.place]));
		const byCode = new Map<string, Record<number, number>>();
		for (const c of counts) {
			if (!byCode.has(c.code)) byCode.set(c.code, {});
			byCode.get(c.code)![c.year] = c.entries;
		}
		return {
			codes: [...byCode].map(([code, years]) => ({ code, place: place.get(code) ?? '', years })),
			totals: Object.fromEntries(totals.map((t) => [t.year, t.entries])) as Record<number, number>
		};
	} catch {
		return { codes: [], totals: {} as Record<number, number> };
	}
}

/**
 * The page: the answer to the search in its address (#22), and what the form offers. Which years from 1938 on can
 * be searched by field (all their volumes, or only some; the others are still text only) comes from the table
 * `volumes`, so the form follows the imports by itself.
 */
export const load: PageServerLoad = async ({ url }) => {
	// the search itself, and what the form offers, side by side
	const [search, form] = await Promise.all([answer(url.searchParams), formData()]);
	return { ...form, search };
};

async function formData() {
	try {
		const [rows, occupations, bookRows, areaCodes] = await Promise.all([
			getDb()
				.select({
					year: volumes.year,
					all: count(),
					withFields: sql<number>`count(*) filter (where ${volumes.withFields} > 0)`.mapWith(Number)
				})
				.from(volumes)
				.where(sql`${volumes.year} >= 1938`)
				.groupBy(volumes.year)
				.orderBy(asc(volumes.year)),
			occupationList(),
			bookList(),
			codeList()
		]);
		return {
			occupations,
			books: bookRows,
			areaCodes,
			fieldYears: {
				full: rows.filter((r) => r.withFields === r.all).map((r) => r.year),
				partial: rows.filter((r) => r.withFields > 0 && r.withFields < r.all).map((r) => r.year)
			}
		};
	} catch {
		// no table, no database (preview builds): the form works without the note
		return { fieldYears: null, occupations: [], books: [], areaCodes: { codes: [], totals: {} } };
	}
}

export const actions: Actions = {
	/** The same search, counted per municipality: asked for only when the map is opened. */
	map: async (event) => {
		const formData = await event.request.formData();
		const found = criteria(formData, false);
		if ('error' in found) return fail(400, { error: found.error });
		// one year of the result only: the slider of the map (#6)
		const only = formData.get('mapyear');
		let where = found.where;
		if (typeof only === 'string' && only !== '') {
			const year = Number(only);
			if (!/^\d{4}$/.test(only) || year < 1880 || year > 1950) {
				return fail(400, { error: 'map_unavailable' as const });
			}
			where = and(where, eq(records.year, year));
		}
		try {
			return { map: await placeCounts(where, found.approx, where === found.where) };
		} catch (e) {
			// a very broad search runs into the time limit: no map, the list is not affected
			console.error('map count failed', e);
			return fail(503, { error: 'map_unavailable' as const });
		}
	},

	/** The hits of one municipality, counted per street: asked for when the map zooms into a town. */
	streets: async (event) => {
		const formData = await event.request.formData();
		const bfs = Number(formData.get('place'));
		const found = criteria(formData, true);
		if ('error' in found) return fail(400, { error: found.error });
		if (!Number.isInteger(bfs) || bfs < 1) return fail(400, { error: 'invalid_place' as const });
		try {
			return { streets: await streetCounts(found.where, bfs, found.approx) };
		} catch (e) {
			console.error('street count failed', e);
			return fail(503, { error: 'map_unavailable' as const });
		}
	}
};
