import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db/index.ts';
import { volumeGaps, volumes } from '#lib/server/db/schema.ts';
import { asc, isNull, or, eq } from 'drizzle-orm';
import { missingVolumes } from '#lib/coverage.ts';
import pdfIds from '../search/pdfIds.json';

// The table `volumes` is a summary of `records`, written by db/volumes.sql after each import.
export const load: PageServerLoad = async () => {
	try {
		const rows = await getDb().select().from(volumes).orderBy(asc(volumes.year), asc(volumes.file));
		if (rows.length === 0) return { volumes: null, missing: [], gaps: [] };
		return {
			volumes: rows,
			// the gaps worth showing (#29): entries are missing, or nobody has looked yet
			gaps: await openGaps(),
			missing: missingVolumes(
				Object.keys(pdfIds),
				rows.map((row) => row.file)
			)
		};
	} catch (e) {
		console.error('coverage failed', e);
		return { volumes: null, missing: [], gaps: [] };
	}
};

/** The gaps inside the volumes that are not known to be harmless. Without the table (an older database): none. */
async function openGaps() {
	try {
		return await getDb()
			.select({
				file: volumeGaps.file,
				firstPage: volumeGaps.firstPage,
				lastPage: volumeGaps.lastPage,
				kind: volumeGaps.kind
			})
			.from(volumeGaps)
			.where(or(isNull(volumeGaps.kind), eq(volumeGaps.kind, 'entries')))
			.orderBy(asc(volumeGaps.file), asc(volumeGaps.firstPage));
	} catch {
		return [];
	}
}
