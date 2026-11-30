import { expect, test } from '@playwright/test';
import { openSearch } from './helpers.ts';

// #6: the network on a map without a search, year by year, and a slider over the years of a result.

async function openMap(page: import('@playwright/test').Page, query = '') {
	await page.goto(`/map${query}`);
	await page.locator('[data-ready=true]').waitFor();
}

test('the map of the network shows the entries of one year per municipality', async ({ page }) => {
	await openMap(page, '?year=1880');
	await expect(page.getByRole('heading', { name: 'Das Telefonnetz auf der Karte' })).toBeVisible();
	await expect(page.getByTestId('year-shown')).toHaveText('1880');
	// the fixture holds the whole first book of Zürich: 99 entries, all placed, in one municipality
	await expect(page.getByTestId('summary')).toContainText(
		'1880: 99 Einträge, davon 99 auf der Karte'
	);
	await expect(page.getByTestId('netmap')).toHaveAttribute('data-shown', '1880');
	await expect(page.getByTestId('map')).toHaveAttribute('data-places', '1');
	await expect(page.getByTestId('map-list')).toContainText('Zürich 99');
	// the bar of the year is drawn (its height is set in the browser: the page allows no inline styles)
	const column = page.locator('[data-testid=chart] [data-year="1880"] .column');
	expect((await column.boundingBox())!.height).toBeGreaterThan(5);
	// the map under the circles is that of the year
	await expect(page.getByTestId('map')).toHaveAttribute('data-year', '1880');
});

test('the year can be changed by buttons, slider and bars', async ({ page }) => {
	await openMap(page, '?year=1880');
	await page.getByTestId('year-next').click();
	await expect(page.getByTestId('year-shown')).toHaveText('1881');
	await expect(page.getByTestId('netmap')).toHaveAttribute('data-shown', '1881');
	await expect(page.getByTestId('map')).toHaveAttribute('data-year', '1881');
	await page.getByTestId('year-slider').fill('1900');
	await expect(page.getByTestId('year-shown')).toHaveText('1900');
	await expect(page.getByTestId('netmap')).toHaveAttribute('data-shown', '1900');
	await page.locator('[data-testid=chart] [data-year="1880"]').click();
	await expect(page.getByTestId('year-shown')).toHaveText('1880');
	await expect(page.getByTestId('year-prev')).toBeDisabled();
});

test('a year with a missing volume is marked, in the text and in the chart', async ({ page }) => {
	// the fixture has no volume of 1931 at all; the catalogue has three
	await openMap(page, '?year=1931');
	await expect(page.getByTestId('incomplete')).toContainText('Dieses Jahr ist unvollständig');
	await expect(page.getByTestId('incomplete')).toContainText('Nicht in der Datenbank');
	await expect(page.locator('[data-testid=chart] [data-year="1931"]')).toHaveClass(
		/incomplete-year/
	);
	// 1880 is whole
	await page.locator('[data-testid=chart] [data-year="1880"]').click();
	await expect(page.getByTestId('incomplete')).toHaveCount(0);
	await expect(page.locator('[data-testid=chart] [data-year="1880"]')).not.toHaveClass(
		/incomplete-year/
	);
});

test('a municipality shows its own entries per year', async ({ page }) => {
	await openMap(page, '?year=1880');
	await page
		.getByTestId('map-list')
		.getByRole('button', { name: /Zürich/ })
		.click();
	await expect(page.getByTestId('chart-title')).toContainText('Zürich: Einträge pro Jahr');
	await expect(page.getByTestId('place-year')).toContainText('Zürich: 99 Einträge im Jahr 1880');
	await expect(page.locator('[data-testid=chart] [data-year="1880"]')).toHaveAttribute(
		'data-value',
		'99'
	);
	await page.getByTestId('place-reset').click();
	await expect(page.getByTestId('chart-title')).toContainText('Einträge pro Jahr. Schwarz');
});

test('the data of the map: a year, a place, and nothing else', async ({ request }) => {
	const year = await request.get('/map/data?year=1880');
	expect(year.status()).toBe(200);
	expect(year.headers()['cache-control']).toContain('max-age');
	const { places } = await year.json();
	expect(places).toHaveLength(1);
	expect(places[0]).toMatchObject({ name: 'Zürich', canton: 'ZH', n: 99 });
	const place = await (await request.get(`/map/data?place=${places[0].bfs}`)).json();
	expect(place.series[0]).toEqual({ year: 1880, n: 99 });
	// the series of a place and the years agree
	const again = await (await request.get('/map/data?year=1881')).json();
	const zh = again.places.find((p: { bfs: number }) => p.bfs === places[0].bfs);
	expect(place.series.find((row: { year: number }) => row.year === 1881)?.n).toBe(zh?.n);
	for (const bad of [
		'',
		'?year=1700',
		'?year=abc',
		'?place=0',
		'?place=x',
		'?year=1900&place=261'
	]) {
		expect((await request.get(`/map/data${bad}`)).status(), bad).toBe(400);
	}
});

test('the header leads to the map', async ({ page }) => {
	await page.goto('/');
	await page.getByTestId('nav-map').click();
	await expect(page).toHaveURL(/\/map$/);
	await expect(page.getByRole('heading', { name: 'Das Telefonnetz auf der Karte' })).toBeVisible();
});

test('the map of a result has a slider over the years with hits', async ({ page }) => {
	await openSearch(page);
	await page.locator('input[name=entityname1]').fill('Hodel');
	await page.locator('input[name=from]').fill('1900');
	await page.locator('input[name=to]').fill('1910');
	await page.locator('input[name=entityname1]').press('Enter');
	const hits = await page.getByTestId('hit-count').textContent();
	await page.getByTestId('map-toggle').click();
	await expect(page.getByTestId('map-year-shown')).toHaveText('Alle Jahre');
	const all = await page.getByTestId('map-shown').textContent();
	// the first year with hits
	await page.getByTestId('map-year').fill('0');
	await expect(page.getByTestId('map-year-shown')).toHaveText('1900');
	await expect(page.getByTestId('map-year-note')).toContainText('nur das Jahr 1900');
	await expect(page.getByTestId('map')).toHaveAttribute('data-year', '1900');
	await expect(page.getByTestId('map-shown')).not.toHaveText(all!);
	// the list is not narrowed
	await expect(page.getByTestId('hit-count')).toHaveText(hits!);
	await page.getByTestId('map-year-all').click();
	await expect(page.getByTestId('map-year-shown')).toHaveText('Alle Jahre');
	await expect(page.getByTestId('map-shown')).toHaveText(all!);
	await expect(page.getByTestId('map')).toHaveAttribute('data-year', '1910');
});

test('the hits of the years add up to the hits of the result', async ({ request }) => {
	const ask = async (form: Record<string, string>) => {
		const response = await request.post('/search?/map', {
			form,
			headers: { 'x-sveltekit-action': 'true', origin: 'http://localhost:4173' }
		});
		const body = await response.json();
		if (body.type !== 'success') return { status: body.status as number };
		const values = JSON.parse(String(body.data)) as unknown[];
		const map = values.find((v) => typeof v === 'object' && v !== null && 'shown' in v) as Record<
			string,
			number
		>;
		const years =
			values[map.years] === undefined || values[map.years] === null
				? undefined
				: (values[map.years] as number[]).map((i) => {
						const row = values[i] as Record<string, number>;
						return { year: values[row.year] as number, n: values[row.n] as number };
					});
		return { status: 200, total: values[map.total] as number, years };
	};
	const form = { entityname1: 'Hodel', from: '1900', to: '1910' };
	const whole = await ask(form);
	expect(whole.years!.length).toBeGreaterThan(1);
	expect(whole.years!.reduce((sum, row) => sum + row.n, 0)).toBe(whole.total);
	const one = await ask({ ...form, mapyear: String(whole.years![0].year) });
	expect(one.total).toBe(whole.years![0].n);
	expect(one.years).toBeUndefined();
	expect((await ask({ ...form, mapyear: '19x0' })).status).toBe(400);
});

test('after a change of the year the map still asks for tiles that exist (whole zoom steps)', async ({
	page
}) => {
	const asked: string[] = [];
	await page.route('https://wmts.geo.admin.ch/**', (route) => {
		asked.push(route.request().url());
		return route.abort();
	});
	await openMap(page, '?year=1880');
	const map = page.getByTestId('map');
	await expect(map).toHaveAttribute('data-year', '1880');
	// out to the smallest zoom, which lies between two steps of the tiles (6.5)
	await expect(async () => {
		if ((await map.getAttribute('data-zoom')) !== '6.5') {
			await map.locator('.leaflet-control-zoom-out').click();
		}
		expect(await map.getAttribute('data-zoom')).toBe('6.5');
	}).toPass();
	await expect(map).toHaveAttribute('data-zoom', '6.5');
	await page.getByTestId('year-next').click();
	await expect(map).toHaveAttribute('data-year', '1881');
	await expect
		.poll(() => asked.filter((url) => url.includes('/18811231/')).length)
		.toBeGreaterThan(0);
	const zooms = asked.map((url) => url.split('/3857/')[1].split('/')[0]);
	expect(zooms.filter((zoom) => !/^\d+$/.test(zoom))).toEqual([]);
});

test('the numbers of the map can be downloaded: all years, the municipalities, one year as GeoJSON', async ({
	page,
	request
}) => {
	await openMap(page, '?year=1880');
	await expect(page.getByTestId('export-year')).toHaveAttribute('href', '/map/export?year=1880');
	await page.getByTestId('year-next').click();
	await expect(page.getByTestId('export-year')).toHaveAttribute('href', '/map/export?year=1881');

	const entries = await request.get('/map/export?table=entries');
	expect(entries.headers()['content-type']).toContain('text/csv');
	expect(entries.headers()['content-disposition']).toContain('entries-per-year.csv');
	const lines = (await entries.text()).trim().split(/\r?\n/);
	expect(lines[0]).toBe('year,bfs,municipality,canton,entries');
	// the fixture holds the whole first book of Zürich
	expect(lines).toContain('1880,261,Zürich,ZH,99');
	// every year has its sum: the rows of a year add up to what the page says
	const of1880 = lines.filter((line) => line.startsWith('1880,'));
	expect(of1880.reduce((sum, line) => sum + Number(line.split(',').pop()), 0)).toBe(99);

	const places = await request.get('/map/export?table=municipalities');
	const placeLines = (await places.text()).trim().split(/\r?\n/);
	expect(placeLines[0]).toBe('bfs,municipality,canton,lat,lon');
	const zurich = placeLines.find((line) => line.startsWith('261,'))!.split(',');
	expect(Number(zurich[3])).toBeCloseTo(47.37, 1);
	expect(Number(zurich[4])).toBeCloseTo(8.54, 1);

	const year = await request.get('/map/export?year=1880');
	expect(year.headers()['content-type']).toContain('application/geo+json');
	const geo = await year.json();
	expect(geo.type).toBe('FeatureCollection');
	expect(geo.features).toHaveLength(1);
	expect(geo.features[0].properties).toEqual({
		year: 1880,
		bfs: 261,
		municipality: 'Zürich',
		canton: 'ZH',
		entries: 99
	});
	// GeoJSON: longitude first
	expect(geo.features[0].geometry.coordinates[0]).toBeCloseTo(8.54, 1);

	for (const bad of ['', '?table=records', '?year=1700', '?year=1900&table=entries']) {
		expect((await request.get(`/map/export${bad}`)).status()).toBe(400);
	}
});

test('the network groups of 1938–1950 can be shown as areas, with the source of the borders (#89)', async ({
	page,
	request
}) => {
	await openMap(page, '?year=1920');
	// before 1938 the books print no area code: the switch is off and says why
	await expect(page.getByTestId('areas-toggle')).toBeDisabled();
	await expect(page.getByTestId('areas-early')).toContainText('erst ab 1938');

	await openMap(page, '?year=1940');
	const map = page.getByTestId('map');
	await expect(map).toHaveAttribute('data-areas', '0');
	await page.getByTestId('areas-toggle').check();
	// the fixture has one municipality with a code: Genève, 022
	await expect(map).toHaveAttribute('data-areas', '1');
	await expect(map.locator('.leaflet-areas-pane path')).toHaveCount(1);
	const note = page.getByTestId('areas-note');
	await expect(note).toContainText('1 Netzgruppen');
	await expect(note).toContainText('in den heutigen Gemeindegrenzen');
	await expect(note).toContainText('Bundesamt für Statistik (BFS)');
	await expect(note).toContainText('Open Data');
	await expect(note.getByRole('link')).toHaveAttribute(
		'href',
		'https://geo.ld.admin.ch/data/generalizedBordersG1:municipalities'
	);
	await expect(map.locator('.leaflet-control-attribution')).toContainText('Gemeindegrenzen: BFS');
	// the areas lie under the circles
	const order = await map.evaluate((node) => {
		const z = (name: string) =>
			Number(getComputedStyle(node.querySelector(`.leaflet-${name}-pane`)!).zIndex);
		return z('areas') < z('overlay');
	});
	expect(order).toBe(true);
	// off again: the areas and their source line go
	await page.getByTestId('areas-toggle').uncheck();
	await expect(map).toHaveAttribute('data-areas', '0');
	await expect(map.locator('.leaflet-control-attribution')).not.toContainText('Gemeindegrenzen');

	const data = await (await request.get('/map/data?areas=1')).json();
	expect(data.areas).toHaveLength(1);
	expect(data.areas[0]).toMatchObject({ code: '022', place: 'Genève', municipalities: 1 });
	// closed lines of [lat, lon] in Genève
	const ring = data.areas[0].rings[0];
	expect(ring[0]).toEqual(ring[ring.length - 1]);
	expect(ring[0][0]).toBeCloseTo(46.2, 0);
	expect(ring[0][1]).toBeCloseTo(6.1, 0);
	expect(data.covered).toBe(1);
	expect((await request.get('/map/data?areas=1&year=1940')).status()).toBe(400);
});

// #93: a 1×1 picture stands in for a tile; the tiles of chosen years are held back until the test lets them go
const TILE = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
	'base64'
);
async function holdTiles(page: import('@playwright/test').Page, year: number) {
	const asked: string[] = [];
	const held: (() => void)[] = [];
	let open = false;
	await page.route('https://wmts.geo.admin.ch/**', async (route) => {
		const url = route.request().url();
		asked.push(url);
		if (!open && url.includes(`/${year}1231/`)) await new Promise<void>((go) => held.push(go));
		await route.fulfill({ contentType: 'image/png', body: TILE });
	});
	return {
		asked,
		held,
		release: () => {
			open = true;
			held.splice(0).forEach((go) => go());
		}
	};
}

test('the map of the year before stays until the map of the new year has loaded (#93)', async ({
	page
}) => {
	const tiles = await holdTiles(page, 1881);
	await openMap(page, '?year=1880');
	const map = page.getByTestId('map');
	await expect(map).toHaveAttribute('data-background', '1880');
	await page.getByTestId('year-next').click();
	await expect(map).toHaveAttribute('data-year', '1881');
	await expect.poll(() => tiles.held.length).toBeGreaterThan(0);
	// the tiles of 1881 are on their way: the map of 1880 is still there, and the source line still names it
	await expect(map).toHaveAttribute('data-background', '1880');
	expect(await map.locator('.leaflet-tile-pane img[src*="/18801231/"]').count()).toBeGreaterThan(0);
	await expect(map.locator('.leaflet-control-attribution')).toContainText('Stand 1880');
	tiles.release();
	await expect(map).toHaveAttribute('data-background', '1881');
	await expect(map.locator('.leaflet-tile-pane img[src*="/18801231/"]')).toHaveCount(0);
	await expect(map.locator('.leaflet-control-attribution')).toContainText('Stand 1881');
	await expect(map.locator('.leaflet-control-attribution')).not.toContainText('Stand 1880');
});

test('a year passed before its map came is dropped: the map goes from 1880 to the year the reader stops at (#93)', async ({
	page
}) => {
	const tiles = await holdTiles(page, 1881);
	await openMap(page, '?year=1880');
	const map = page.getByTestId('map');
	await expect(map).toHaveAttribute('data-background', '1880');
	await page.getByTestId('year-next').click();
	await expect.poll(() => tiles.held.length).toBeGreaterThan(0);
	await page.getByTestId('year-next').click();
	// 1882 is not held: it comes, although 1881 never did
	await expect(map).toHaveAttribute('data-background', '1882');
	await expect(map.locator('.leaflet-tile-pane img[src*="/18811231/"]')).toHaveCount(0);
	tiles.release();
});

test('playing waits for the map of a year, and fetches the next years ahead (#93)', async ({
	page
}) => {
	const tiles = await holdTiles(page, 1882);
	await openMap(page, '?year=1880');
	const map = page.getByTestId('map');
	await expect(map).toHaveAttribute('data-background', '1880');
	await page.getByTestId('year-play').click();
	await expect(page.getByTestId('year-shown')).toHaveText('1882');
	await expect.poll(() => tiles.held.length).toBeGreaterThan(0);
	// the map of 1882 does not come: the run stays at 1882 for more than two of its steps ...
	await page.waitForTimeout(2200);
	await expect(page.getByTestId('year-shown')).toHaveText('1882');
	await expect(map).toHaveAttribute('data-background', '1881');
	// ... and has asked for the tiles of the years to come in the meantime
	expect(tiles.asked.some((url) => url.includes('/18831231/'))).toBe(true);
	tiles.release();
	await expect(page.getByTestId('year-shown')).toHaveText('1883');
	await page.getByTestId('year-play').click();
});

test('a map that is mostly there is shown before the next year is fetched (#93)', async ({
	page
}) => {
	// the tiles of 1881 come, except the last one asked for
	const held: (() => void)[] = [];
	let seen = 0;
	let last = Infinity;
	await page.route('https://wmts.geo.admin.ch/**', async (route) => {
		const url = route.request().url();
		if (url.includes('/18811231/') && ++seen >= last)
			await new Promise<void>((go) => held.push(go));
		await route.fulfill({ contentType: 'image/png', body: TILE });
	});
	await openMap(page, '?year=1880');
	const map = page.getByTestId('map');
	await expect(map).toHaveAttribute('data-background', '1880');
	// (the view settles on the places of the year first)
	const count = () => map.locator('.leaflet-tile-pane img').count();
	await expect.poll(count).toBeGreaterThan(2);
	await page.waitForTimeout(800);
	last = await count();
	await page.getByTestId('year-next').click();
	await expect.poll(() => held.length).toBe(1);
	await page.getByTestId('year-next').click();
	await expect(map).toHaveAttribute('data-year', '1882');
	// 1881 is not thrown away: once its last tile is there it is shown, and 1882 follows
	await expect(map).toHaveAttribute('data-background', '1880');
	held.splice(0).forEach((go) => go());
	await expect(map).toHaveAttribute('data-background', '1882');
});
