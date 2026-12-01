import { expect, test, type Page } from '@playwright/test';
import { openSearch, searchData } from './helpers.ts';

// One test per defect of the bug-fix epic (#32), against the fixture database.

async function fullText(page: Page, term: string) {
	await openSearch(page);
	await page.locator('input[name=searchstring]').fill(term);
	await page.locator('input[name=searchstring]').press('Enter');
}

const entries = (page: Page) => page.locator('[data-testid=entry]');

test('states the number of hits and the pages of the list (#7, #22)', async ({ page }) => {
	await fullText(page, 'Hodel');
	// the fixture has 3,092 hits: 155 pages of 20
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 3’092');
	await expect(page.getByTestId('page-info')).toHaveText('Seite 1 von 155');
	await expect(page.getByTestId('page-prev')).toHaveCount(0);
});

test('a complete list has a count and no notice (#7)', async ({ page }) => {
	await openSearch(page);
	await page.locator('input[name=from]').fill('1880');
	await page.locator('input[name=to]').fill('1900');
	await page.locator('input[name=entityname1]').fill('Hodel');
	await page.locator('input[name=entityname1]').press('Enter');
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 18');
	await expect(page.getByTestId('page-info')).toHaveCount(0);
});

test('says so when nothing was found (#8)', async ({ page }) => {
	await fullText(page, 'qqqxyzqq');
	await expect(page.getByTestId('no-hits')).toContainText('keine Treffer');
	await expect(entries(page)).toHaveCount(0);
});

test('explains a term that is too short (#8)', async ({ page }) => {
	await fullText(page, 'x');
	await expect(page.getByTestId('error')).toHaveText('Bitte geben Sie mindestens 2 Zeichen ein.');
});

test('an error replaces the previous result list', async ({ page }) => {
	await fullText(page, 'Hodel');
	await expect(entries(page)).toHaveCount(20);
	await page.locator('input[name=searchstring]').fill('x');
	await page.locator('input[name=searchstring]').press('Enter');
	await expect(page.getByTestId('error')).toBeVisible();
	await expect(entries(page)).toHaveCount(0);
});

test('marks the hit although the case differs (#9)', async ({ page }) => {
	await fullText(page, 'hodel');
	await expect(entries(page)).toHaveCount(20);
	const mark = entries(page).first().locator('mark');
	await expect(mark).toHaveText('Hodel');
});

test('does not treat the search term as HTML (#10)', async ({ page }) => {
	const dialogs: string[] = [];
	page.on('dialog', (dialog) => {
		dialogs.push(dialog.message());
		void dialog.dismiss();
	});
	await fullText(page, '<img src=x onerror=alert(1)>');
	await expect(page.getByTestId('no-hits')).toBeVisible();
	expect(dialogs).toEqual([]);
});

test('the links to other pages say where the reader is, and go when all is shown (#11, #22)', async ({
	page
}) => {
	await openSearch(page);
	await page.locator('input[name=to]').fill('1900');
	await page.locator('input[name=entityname1]').fill('Hodel');
	await page.locator('input[name=entityname1]').press('Enter');
	// 18 hits: fewer than one page, so there is nowhere to go
	await expect(entries(page)).toHaveCount(18);
	await expect(page.getByTestId('page-next')).toHaveCount(0);

	await fullText(page, 'Hodel');
	await expect(page.getByTestId('page-next')).toHaveText('Nächste Seite');
	await page.getByTestId('page-next').click();
	await expect(page.getByTestId('page-info')).toHaveText('Seite 2 von 155');
	await expect(page).toHaveURL(/[?&]p=2\b/);
	await page.getByTestId('page-prev').click();
	await expect(page.getByTestId('page-info')).toHaveText('Seite 1 von 155');
	// the first page has no number in its address
	await expect(page).not.toHaveURL(/[?&]p=/);
});

test('a new search starts again on the first page (#11)', async ({ page }) => {
	await fullText(page, 'Hodel');
	await page.getByTestId('page-next').click();
	await expect(page.getByTestId('page-info')).toHaveText('Seite 2 von 155');
	await page.locator('input[name=searchstring]').press('Enter');
	await expect(page.getByTestId('page-info')).toHaveText('Seite 1 von 155');
	await expect(entries(page)).toHaveCount(20);
});

// #22: a search is an address. It can be linked, loaded again and left with the back button; the server sends one
// page of the list, and the hits per year.

test('the address holds the search: a reload shows the same list and the same form (#22)', async ({
	page
}) => {
	await openSearch(page);
	await page.locator('input[name=from]').fill('1900');
	await page.locator('input[name=to]').fill('1920');
	await page.getByTestId('sort').selectOption('name');
	await page.locator('input[name=entityname1]').fill('Hodel');
	await page.locator('input[name=entityname1]').press('Enter');
	await expect(page.getByTestId('hit-count')).toBeVisible();
	// only what was filled in: the order by year and the exact spelling are not named
	const url = new URL(page.url());
	expect(Object.fromEntries(url.searchParams)).toEqual({
		from: '1900',
		to: '1920',
		sort: 'name',
		entityname1: 'Hodel'
	});
	const count = await page.getByTestId('hit-count').innerText();
	const first = await entries(page).first().innerText();
	await page.reload();
	await page.locator('form[data-ready=true]').waitFor();
	await expect(page.getByTestId('hit-count')).toHaveText(count);
	expect(await entries(page).first().innerText()).toBe(first);
	await expect(page.locator('input[name=entityname1]')).toHaveValue('Hodel');
	await expect(page.locator('input[name=from]')).toHaveValue('1900');
	await expect(page.locator('input[name=to]')).toHaveValue('1920');
	await expect(page.getByTestId('sort')).toHaveValue('name');
});

test('the back button returns to the search before, list and form (#22)', async ({ page }) => {
	await fullText(page, 'Hodel');
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 3’092');
	await page.locator('input[name=searchstring]').fill('Annoncenbureau');
	await page.locator('input[name=searchstring]').press('Enter');
	await expect(page.getByTestId('hit-count')).not.toHaveText('Treffer: 3’092');
	await page.goBack();
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 3’092');
	await expect(page.locator('input[name=searchstring]')).toHaveValue('Hodel');
});

test('the language switch keeps the search (#22)', async ({ page }) => {
	await fullText(page, 'Hodel');
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 3’092');
	await page.getByRole('button', { name: 'fr', exact: true }).click();
	await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
	await expect(page.getByTestId('hit-count')).toContainText('3’092');
	await expect(page.locator('input[name=searchstring]')).toHaveValue('Hodel');
});

test('the list reaches past the old limit of 2,500 entries (#22)', async ({ page }) => {
	await page.goto('/search?searchstring=Hodel&p=155');
	// 3,092 hits: the last page holds the last 12
	await expect(page.getByTestId('page-info')).toHaveText('Seite 155 von 155');
	await expect(entries(page)).toHaveCount(12);
	await expect(page.getByTestId('page-next')).toHaveCount(0);
	await expect(page.getByTestId('year').last()).toHaveText('1950');
});

// Entries of one page of a volume tie in the order of the list. Without a tie-break the database is free to return
// them in another order for another page, and an entry shows up twice or never.
for (const query of [
	{ entityname1: 'Hodel', from: '1919', to: '1921' },
	// (this one fails without the tie-break: counter-tested on 1.12.2026)
	{ searchstring: 'Hodel', from: '1930', to: '1950', sort: 'locality' }
] as Record<string, string>[]) {
	test(`every hit stands on exactly one page: ${JSON.stringify(query)} (#22)`, async ({
		request
	}) => {
		const first = await searchData(request, query);
		expect(first.total).toBeGreaterThan(40);
		const pages = Math.ceil(first.total! / 20);
		const walk = async (order: number[]) => {
			const seen = new Map<string, number>();
			for (const p of order) {
				const answer = await searchData(request, { ...query, p: String(p) });
				for (const row of answer.results!) {
					const key = JSON.stringify(row);
					seen.set(key, (seen.get(key) ?? 0) + 1);
				}
			}
			return seen;
		};
		const forward = await walk(Array.from({ length: pages }, (_, i) => i + 1));
		expect([...forward.values()].reduce((sum, n) => sum + n, 0)).toBe(first.total);
		// the whole result in one piece, as the export reads it: every entry as often as the pages show it
		const whole = new Map<string, number>();
		const csv = await request.post('/search/export', {
			form: query,
			headers: { origin: 'http://localhost:4173' }
		});
		const lines = (await csv.text()).slice(1).trimEnd().split('\r\n').slice(1);
		expect(lines.length).toBe(first.total);
		for (const line of lines) whole.set(line, (whole.get(line) ?? 0) + 1);
		expect([...forward.values()].sort()).toEqual([...whole.values()].sort());
		// and asked again from the last page to the first, the same
		const back = await walk(Array.from({ length: pages }, (_, i) => pages - i));
		expect([...back].sort()).toEqual([...forward].sort());
	});
}

test('the hits per year narrow the list with a click, and keep counting all years (#22)', async ({
	page
}) => {
	await openSearch(page);
	await page.locator('input[name=from]').fill('1900');
	await page.locator('input[name=to]').fill('1920');
	await page.locator('input[name=entityname1]').fill('Hodel');
	await page.locator('input[name=entityname1]').press('Enter');
	const all = await page.getByTestId('hit-count').innerText();
	const years = page.getByTestId('years');
	await expect(years).toContainText('Treffer pro Jahr');
	const item = years.locator('li').filter({ hasText: /^\s*1910/ });
	const n = (await item.locator('span').innerText()).trim();
	await item.getByTestId('year-count').click();
	await expect(page).toHaveURL(/[?&]year=1910\b/);
	await expect(page.getByTestId('hit-count')).toHaveText(`Treffer: ${n}`);
	await expect(page.getByTestId('year')).toHaveText(['1910']);
	// the overview still shows every year, the chosen one marked
	await expect(years.locator('li').filter({ hasText: /^\s*1905/ })).toHaveCount(1);
	await expect(item.getByTestId('year-count')).toHaveAttribute('aria-current', 'true');
	await page.getByTestId('year-only').click();
	await expect(page.getByTestId('hit-count')).toHaveText(all);
	await expect(page).not.toHaveURL(/[?&]year=/);
});

test('the hits per year are also drawn as bars, as high as their counts (#58)', async ({
	page
}) => {
	await openSearch(page);
	await page.locator('input[name=entityname1]').fill('Hodel');
	await page.locator('input[name=entityname1]').press('Enter');
	const years = page.getByTestId('years');
	await expect(years).toBeVisible();
	const counts = await years.locator('li').evaluateAll((items) =>
		items.map((li) => ({
			year: Number(li.querySelector('a')!.textContent),
			n: Number(li.querySelector('span')!.textContent!.replace(/\D/g, ''))
		}))
	);
	expect(counts.length).toBeGreaterThanOrEqual(5);
	const chart = page.getByTestId('years-chart');
	const bars = await chart.locator('rect').evaluateAll((rects) =>
		rects.map((rect) => ({
			x: Number(rect.getAttribute('x')),
			height: Number(rect.getAttribute('height')),
			label: rect.parentElement!.querySelector('title')!.textContent ?? ''
		}))
	);
	expect(bars.length).toBe(counts.length);
	// one bar per year with hits, placed by its year, and the highest bar is the year with most hits
	const first = counts[0].year;
	const top = Math.max(...counts.map((c) => c.n));
	counts.forEach((c, i) => {
		expect(bars[i].x).toBe((c.year - first) * 10 + 1);
		expect(bars[i].label.startsWith(`${c.year}:`)).toBe(true);
		expect(bars[i].height).toBeCloseTo(Math.max(4, (c.n / top) * 46), 3);
	});
	await expect(page.getByTestId('years-note')).toBeVisible();
	// a bar narrows the list like the year in the list below
	const at = counts.findIndex((c) => c.n === top);
	const pick = counts[at];
	await chart.locator('rect').nth(at).click();
	await expect(page).toHaveURL(new RegExp(`[?&]year=${pick.year}\\b`));
	await expect(page.getByTestId('hit-count')).toContainText(String(pick.n));
});

test('a search without a term says what is missing (#22)', async ({ page }) => {
	await openSearch(page);
	await page.locator('input[name=searchstring]').press('Enter');
	await expect(page.getByTestId('error')).toBeVisible();
	await expect(entries(page)).toHaveCount(0);
});

test('brings the answer into view (#12)', async ({ page }) => {
	await fullText(page, 'Hodel');
	await expect(page.getByTestId('hit-count')).toBeInViewport();
	await expect(entries(page).first()).toBeInViewport();
});

test('% and _ are searched as characters (#13)', async ({ page }) => {
	await fullText(page, '%%%');
	await expect(page.getByTestId('no-hits')).toBeVisible();
	await fullText(page, 'H_del');
	await expect(page.getByTestId('no-hits')).toBeVisible();
});

test('the help text describes the approximate search as it works (#14, #26)', async ({ page }) => {
	await openSearch(page);
	await page.getByRole('button', { name: 'Hilfe' }).click();
	const help = page.getByRole('dialog');
	await expect(help).toContainText('Nächste Seite');
	await expect(help).toContainText('Ungefähre Suche');
	await expect(help).toContainText('wie ähnlich');
	await expect(help).not.toContainText('auf eigene Gefahr');
});

test('pages have a title and a description (#15)', async ({ page, request }) => {
	await page.goto('/');
	await expect(page).toHaveTitle('historic.localsearch – Historisches Telephonbuch der Schweiz');
	await expect(page.locator('meta[name=description]')).toHaveAttribute(
		'content',
		'Suche in historischen Telefonbüchern von 1880 bis 1950'
	);
	await openSearch(page);
	await expect(page).toHaveTitle('Suche – historic.localsearch');
	expect((await request.get('/robots.txt')).status()).toBe(200);
});

test('each entry shows a small rendering of its own page (#24)', async ({ page }) => {
	await openSearch(page);
	await page.locator('input[name=entityname1]').fill('Annoncenbureau');
	await page.locator('input[name=entityname1]').press('Enter');
	const first = page.locator('[data-testid=entry]').first();
	const picture = first.locator('[data-testid=thumbnail]');
	const scan = /^https:\/\/iiif\.ptt-archiv\.ch\/iiif\/3\/P-260-1_Zuerich_1880_\d{4}\.jp2\/full\//;
	await expect(picture).toHaveAttribute('src', new RegExp(scan.source + '64,/0/default\\.jpg$'));
	await expect(picture).toHaveAttribute('loading', 'lazy');
	// the picture links to the full scan of the same page
	const small = await picture.getAttribute('src');
	await expect(first.locator('a.thumbnail')).toHaveAttribute(
		'href',
		small!.replace('/full/64,/', '/full/max/')
	);
});

// Field search from 1938 on: only the volumes that have been read again have fields.

test('a field search reaches the volumes of 1938–1950 that have fields', async ({ page }) => {
	await openSearch(page);
	await page.locator('input[name=from]').fill('1938');
	await page.locator('input[name=to]').fill('1950');
	// the field form stays, and says which years it covers
	await expect(page.getByTestId('field-years')).toContainText('1938 (teilweise)');
	await page.locator('input[name=entityname1]').fill('Hirschfelder');
	await page.locator('input[name=entityname1]').press('Enter');
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 1');
	await expect(entries(page).first()).toContainText('q. Mt-Blanc 23');
	await expect(entries(page).first()).toContainText('Genève');
});

test('a field search over all years includes 1938', async ({ page }) => {
	await openSearch(page);
	await page.locator('input[name=locality]').fill('Genève');
	await page.locator('input[name=street]').fill('Rhône');
	await page.locator('input[name=street]').press('Enter');
	await expect(page.getByTestId('year').last()).toHaveText('1938');
});

// What the re-reading knows about an entry (#58): kind, title, wife's family name.

async function fieldSearch(page: Page, fill: (page: Page) => Promise<void>) {
	await openSearch(page);
	await page.locator('input[name=from]').fill('1938');
	await fill(page);
	await page.locator('input[name=locality]').fill('Genève');
	await page.locator('input[name=locality]').press('Enter');
	await expect(page.getByTestId('hit-count')).toBeVisible();
}

test("an entry shows its kind, title and wife's family name", async ({ page }) => {
	await fieldSearch(page, async (p) => p.locator('input[name=entityname1]').fill('Hoch'));
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 1');
	await expect(page.getByTestId('alliance')).toContainText('Goerger');
	await expect(page.getByTestId('kind-of-entry')).toContainText('Person');
});

test("the wife's family name can be searched", async ({ page }) => {
	await fieldSearch(page, async (p) => p.locator('input[name=alliance]').fill('Zwahlen'));
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 1');
	await expect(entries(page).first()).toContainText('Hofler');
});

test('the search can be limited to firms, and second lines can be left out', async ({ page }) => {
	await fieldSearch(page, async (p) => p.getByTestId('kind').selectOption('firma'));
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 3');
	for (const kind of await page.getByTestId('kind-of-entry').allInnerTexts()) {
		expect(kind).toContain('Firma');
	}
	// all 19 entries of the volume, then without its one second line
	await fieldSearch(page, async () => {});
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 19');
	await fieldSearch(page, async (p) => p.locator('input[name=nosub]').check());
	await expect(page.getByTestId('hit-count')).toHaveText('Treffer: 18');
});

// The same three values for the older volumes, read from the printed fields by rule (#58, O-3).

test("the wife's family name is found in the older volumes too", async ({ page }) => {
	await openSearch(page);
	await page.locator('input[name=to]').fill('1937');
	await page.locator('input[name=alliance]').fill('Hodel');
	await page.locator('input[name=entityname1]').fill('Buser');
	await page.locator('input[name=entityname1]').press('Enter');
	await expect(page.getByTestId('hit-count')).toBeVisible();
	await expect(entries(page).first()).toContainText('Buser-Hodel');
	await expect(page.getByTestId('alliance').first()).toContainText('Hodel');
});

test('second lines of the older volumes can be left out', async ({ page }) => {
	const count = async (nosub: boolean) => {
		await openSearch(page);
		await page.locator('input[name=to]').fill('1937');
		if (nosub) await page.locator('input[name=nosub]').check();
		await page.locator('input[name=supplement]').fill('Wohn');
		await page.locator('input[name=supplement]').press('Enter');
		const status = page.getByTestId('hit-count').or(page.getByTestId('no-hits'));
		await expect(status).toBeVisible();
		return (await status.innerText()).replace(/\D/g, '');
	};
	const all = Number(await count(false));
	expect(all).toBeGreaterThan(0);
	expect(Number((await count(true)) || 0)).toBeLessThan(all);
});

// Occupation search with the register (#58, O-5).

test('an occupation from the list finds its spellings and abbreviations', async ({ page }) => {
	await openSearch(page);
	await page.getByTestId('occupation').fill('Kaufmann');
	await page.getByTestId('occupation').press('Enter');
	await expect(page.getByTestId('hit-count')).toBeVisible();
	// the first hits carry the word written out and abbreviated
	const shown = (await entries(page).allInnerTexts()).join('\n');
	expect(shown).toContain('Kaufmann');
	expect(shown).toContain('Kfm.');
	await expect(page.getByTestId('occupations').first()).toContainText('Kaufmann');
});

test('the occupation combines with a name', async ({ page }) => {
	await openSearch(page);
	await page.locator('input[name=entityname1]').fill('Hodel');
	await page.getByTestId('occupation').fill('Metzger');
	await page.getByTestId('occupation').press('Enter');
	await expect(page.getByTestId('hit-count')).toBeVisible();
	for (const entry of await entries(page).allInnerTexts()) {
		expect(entry).toContain('Hodel');
		expect(entry).toMatch(/Metzger|bouch/i);
	}
});

test('a text that is not in the list is not searched', async ({ page }) => {
	await openSearch(page);
	await page.getByTestId('occupation').fill('Raumfahrer');
	await page.getByTestId('occupation').press('Enter');
	await expect(page.getByTestId('occupation-unknown')).toBeVisible();
	await expect(page.getByTestId('hit-count')).toHaveCount(0);
});

// The approximate search (#26): six fixture entries are misread as "Hodei".
async function byName(
	page: Page,
	name: string,
	mode: 'exact' | 'approx',
	from = '1919',
	to = '1937'
) {
	await openSearch(page);
	await page.locator('input[name=from]').fill(from);
	await page.locator('input[name=to]').fill(to);
	await page.getByTestId('mode').selectOption(mode);
	await page.locator('input[name=entityname1]').fill(name);
	await page.locator('input[name=entityname1]').press('Enter');
}

test('the exact search does not find a misread name', async ({ page }) => {
	await byName(page, 'Hodel', 'exact', '1919', '1919');
	await expect(page.getByTestId('hit-count')).toBeVisible();
	await expect(page.getByText('Kamer-Hodei')).toHaveCount(0);
	await expect(page.getByTestId('similarity')).toHaveCount(0);
});

test('the approximate search finds it and says how close it is (#26)', async ({ page }) => {
	await byName(page, 'Hodel', 'approx', '1919', '1919');
	const hit = entries(page).filter({ hasText: 'Kamer-Hodei' });
	await expect(hit).toHaveCount(1);
	await expect(hit.getByTestId('similarity')).toHaveText(/Ähnlichkeit\s*\d\d %/);
	// entries spelled as typed are still there, without the note
	const exact = entries(page).filter({ hasText: /Hodel/ }).first();
	await expect(exact).toBeVisible();
	await expect(exact.getByTestId('similarity')).toHaveCount(0);
});

test('the approximate search works in the full text too (#26)', async ({ page }) => {
	await openSearch(page);
	await page.locator('input[name=from]').fill('1925');
	await page.locator('input[name=to]').fill('1925');
	await page.getByTestId('mode').selectOption('approx');
	await page.locator('input[name=searchstring]').fill('Hodel');
	await page.locator('input[name=searchstring]').press('Enter');
	await expect(entries(page).filter({ hasText: 'Guggenbühler-Hodei' })).toHaveCount(1);
});

test('the approximate search needs four characters (#26)', async ({ page }) => {
	await byName(page, 'Hod', 'approx');
	await expect(page.getByTestId('error')).toHaveText(
		'Für die ungefähre Suche geben Sie bitte mindestens 4 Zeichen ein.'
	);
});

test('the map counts the hits of the approximate search (#26)', async ({ page }) => {
	await byName(page, 'Hodel', 'approx', '1920', '1920');
	const count = await page.getByTestId('hit-count').textContent();
	await page.getByTestId('map-toggle').click();
	const n = count!.replace('Treffer: ', '');
	// the exact search has fewer hits in that year: the map must count the approximate ones
	await expect(page.getByTestId('map-shown')).toContainText(`von ${n} Treffern`);
});
