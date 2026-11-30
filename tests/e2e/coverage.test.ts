import { expect, test } from '@playwright/test';

// #25: a page that says which volumes are in the database and how much of each.

test('the coverage page lists every volume of the database', async ({ page }) => {
	await page.goto('/coverage');
	await expect(page.getByRole('heading', { name: 'Was ist durchsuchbar?' })).toBeVisible();
	await expect(page.getByTestId('summary')).toContainText('1880 bis 1950');
	const first = page.getByTestId('volume').first();
	await expect(first).toContainText('1880');
	await expect(first).toContainText('Zuerich');
	await expect(first).toContainText('99');
	await expect(first).toContainText('ja');
	// 1938–1950 before the re-reading: text only
	const late = page
		.getByTestId('volume')
		.filter({ hasText: /^\s*1945/ })
		.first();
	await expect(late).toContainText('nur Volltext');
});

test('it names the volume that is in the catalogue but not in the database', async ({ page }) => {
	await page.goto('/coverage');
	// the fixture holds only a few volumes, so the list is long here; these two tell the cases apart
	await expect(page.getByTestId('missing')).toContainText('P-260-1_1_1931');
	// in the fixture, and in the catalogue under two spellings of its name
	await expect(page.getByTestId('missing')).not.toContainText('Gen\u00e8ve_1902');
});

test('the header leads to it, in the language of the page', async ({ page }) => {
	await page.goto('/en/search');
	await page.getByRole('link', { name: 'Coverage' }).click();
	await expect(page).toHaveURL(/\/en\/coverage$/);
	await expect(page.getByRole('heading', { name: 'What can be searched?' })).toBeVisible();
});

test('a volume names the pages where entries are missing, and the gaps nobody has looked at (#29)', async ({
	page
}) => {
	await page.goto('/coverage');
	// marked in the fixture as lost entries
	const lost = page.getByTestId('gap').filter({ hasText: '433–865' });
	await expect(lost).toHaveCount(1);
	await expect(lost).toHaveAttribute('data-kind', 'entries');
	await expect(lost).toHaveText('Einträge fehlen: S. 433–865');
	// it stands in the row of its volume
	await expect(page.getByTestId('volume').filter({ has: lost })).toContainText('1947');
	// marked as harmless (advertisements and the like): not shown
	await expect(page.getByTestId('gap').filter({ hasText: '378–769' })).toHaveCount(0);
	// not looked at
	await expect(page.locator('[data-testid=gap][data-kind=open]').first()).toContainText(
		'Seiten ohne Einträge, nicht geprüft: S.'
	);
	await expect(page.getByText('geprüft wurde das am Scan')).toBeVisible();
});
