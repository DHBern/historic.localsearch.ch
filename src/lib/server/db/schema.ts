import {
	bigint,
	index,
	integer,
	pgTable,
	primaryKey,
	real,
	text,
	timestamp
} from 'drizzle-orm/pg-core';

export const records = pgTable(
	'records',
	{
		entityname1: text(),
		entityname2: text(),
		supplement: text(),
		street: text(),
		locality: text(),
		phonenumber: text(),
		year: integer(),
		page: integer(),
		file: text(),
		network: text(),
		aggregatedcontent: text(),
		// from the re-reading of 1938–1950 only (#58): person / firma / amt / zusatz, title, wife's family name
		kind: text(),
		title: text(),
		alliance: text(),
		// ids of the normalised occupations and trades found in the supplement (#58), filled by db/occupations_fill.sql
		occupations: text().array()
		// the table also has `nr`, the number of the entry inside its volume: (file, nr) is the primary key (#21,
		// db/records_number.sql). It is not read here yet: a volume that is imported again gets new numbers
	},
	(table) => {
		return {
			idxEntityname1: index('idx_entityname1').using(
				'btree',
				table.entityname1.asc().nullsLast().op('text_ops')
			),
			idxFilePage: index('idx_file_page').using(
				'btree',
				table.file.asc().nullsLast().op('text_ops'),
				table.page.asc().nullsLast().op('int4_ops')
			),
			idxLocality: index('idx_locality').using(
				'btree',
				table.locality.asc().nullsLast().op('text_ops')
			),
			idxPhonenumber: index('idx_phonenumber').using(
				'btree',
				table.phonenumber.asc().nullsLast().op('text_ops')
			),
			idxStreet: index('idx_street').using('btree', table.street.asc().nullsLast().op('text_ops')),
			idxTrgmAggregatedcontent: index('idx_trgm_aggregatedcontent').using(
				'gin',
				table.aggregatedcontent.asc().nullsLast().op('gin_trgm_ops')
			),
			idxTrgmEntityname1: index('idx_trgm_entityname1').using(
				'gin',
				table.entityname1.asc().nullsLast().op('gin_trgm_ops')
			),
			idxTrgmEntityname2: index('idx_trgm_entityname2').using(
				'gin',
				table.entityname2.asc().nullsLast().op('gin_trgm_ops')
			),
			idxTrgmLocality: index('idx_trgm_locality').using(
				'gin',
				table.locality.asc().nullsLast().op('gin_trgm_ops')
			),
			idxTrgmPhonenumber: index('idx_trgm_phonenumber').using(
				'gin',
				table.phonenumber.asc().nullsLast().op('gin_trgm_ops')
			),
			idxTrgmStreet: index('idx_trgm_street').using(
				'gin',
				table.street.asc().nullsLast().op('gin_trgm_ops')
			),
			idxTrgmSupplement: index('idx_trgm_supplement').using(
				'gin',
				table.supplement.asc().nullsLast().op('gin_trgm_ops')
			)
		};
	}
);

/** One row per volume, filled by db/volumes.sql after every import (#25). */
export const volumes = pgTable('volumes', {
	file: text().primaryKey(),
	year: integer().notNull(),
	entries: integer().notNull(),
	pages: integer().notNull(),
	firstPage: integer('first_page'),
	lastPage: integer('last_page'),
	withFields: integer('with_fields').notNull(),
	places: text().notNull(),
	updated: timestamp({ withTimezone: true }).notNull()
});

/**
 * Runs of pages without entries inside a volume, filled by db/volumes.sql (#29). `kind` says what the scans show:
 * 'entries' (entries are missing), 'other' (the pages hold none), null (not looked at).
 */
export const volumeGaps = pgTable(
	'volume_gaps',
	{
		file: text().notNull(),
		firstPage: integer('first_page').notNull(),
		lastPage: integer('last_page').notNull(),
		pages: integer().notNull(),
		kind: text(),
		note: text()
	},
	(table) => [primaryKey({ columns: [table.file, table.firstPage] })]
);

/** The books a search can be limited to, filled by db/books.sql after db/volumes.sql (#50). */
export const books = pgTable('books', {
	book: text().primaryKey(),
	// 'network': one book per telephone network (until 1910); 'volume': a regional volume (from 1911)
	kind: text().notNull(),
	firstYear: integer('first_year').notNull(),
	lastYear: integer('last_year').notNull(),
	years: text().notNull(),
	volumes: integer().notNull(),
	entries: bigint({ mode: 'number' }).notNull()
});

/** Which volumes belong to a book; a volume of two networks belongs to both. */
export const bookFiles = pgTable(
	'book_files',
	{ book: text().notNull(), file: text().notNull() },
	(table) => [primaryKey({ columns: [table.book, table.file] })]
);

/** The area code of a municipality of today, filled by db/area_codes.sql after geo/build.sh (#50). */
export const placeCodes = pgTable('place_codes', {
	bfs: integer().primaryKey(),
	code: text().notNull(),
	municipality: text().notNull(),
	entries: integer().notNull()
});

/** Entries per year and area code (their own, or that of their place), for the form. */
export const codeYears = pgTable(
	'code_years',
	{ year: integer().notNull(), code: text().notNull(), entries: integer().notNull() },
	(table) => [primaryKey({ columns: [table.year, table.code] })]
);

/** Entries per year and municipality of today (bfs 0: not on the map), filled by db/place_year.sql (#6). */
export const placeYear = pgTable(
	'place_year',
	{ year: integer().notNull(), bfs: integer().notNull(), entries: integer().notNull() },
	(table) => [primaryKey({ columns: [table.year, table.bfs] })]
);

/** Name and point of a municipality of today, filled by db/place_year.sql (#6). */
export const municipalities = pgTable('municipalities', {
	bfs: integer().primaryKey(),
	name: text().notNull(),
	canton: text().notNull(),
	lat: real().notNull(),
	lon: real().notNull()
});

/** The area of an area code of 1938–1950 in today's municipal borders, filled by geo/build_areas.sh (#89). */
export const codeAreas = pgTable('code_areas', {
	code: text().primaryKey(),
	place: text().notNull(),
	municipalities: integer().notNull(),
	entries: integer().notNull(),
	colour: integer().notNull(),
	rings: text().notNull()
});

/** Where a locality string of a volume is: filled by geo/build.sh after every import (#43). */
export const places = pgTable(
	'places',
	{
		locality: text().notNull(),
		file: text().notNull(),
		name: text().notNull(),
		bfs: integer().notNull(),
		municipality: text().notNull(),
		canton: text().notNull(),
		lat: real().notNull(),
		lon: real().notNull(),
		placeLat: real('place_lat').notNull(),
		placeLon: real('place_lon').notNull(),
		method: text().notNull(),
		confidence: text().notNull()
	},
	(table) => [primaryKey({ columns: [table.locality, table.file] })]
);

/**
 * Where a locality string is when its volume alone does not say (#71): one row per string, volume and network
 * of the entry ("Reinach" with "Aarg." and with "Bld."). A key of `places` has no row here.
 */
export const placesNet = pgTable(
	'places_net',
	{
		locality: text().notNull(),
		file: text().notNull(),
		network: text().notNull(),
		name: text().notNull(),
		bfs: integer().notNull(),
		municipality: text().notNull(),
		canton: text().notNull(),
		lat: real().notNull(),
		lon: real().notNull(),
		placeLat: real('place_lat').notNull(),
		placeLon: real('place_lon').notNull(),
		method: text().notNull(),
		confidence: text().notNull()
	},
	(table) => [primaryKey({ columns: [table.locality, table.file, table.network] })]
);

/** Where a street string of a municipality is: filled by geo/build.sh for the towns in geo/street_towns.txt (#46). */
export const streets = pgTable(
	'streets',
	{
		bfs: integer().notNull(),
		street: text().notNull(),
		name: text().notNull(),
		lat: real().notNull(),
		lon: real().notNull()
	},
	(table) => [primaryKey({ columns: [table.bfs, table.street] })]
);

/** The normalised occupations and trades (#58): filled by occ/build.sh from occ/register.tsv. */
export const occupationRegister = pgTable('occupation_register', {
	id: text().primaryKey(),
	kind: text().notNull(),
	class: text().notNull(),
	de: text().notNull(),
	fr: text().notNull(),
	it: text().notNull()
});
