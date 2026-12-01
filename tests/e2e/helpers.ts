import type { APIRequestContext, Page } from '@playwright/test';

/**
 * Open the search page and wait until it reacts to input. A test that types before that submits the form the
 * plain way: the page reloads, the search still works, but everything the test set up in the page is gone.
 */
export async function openSearch(page: Page) {
	await page.goto('/search');
	await page.locator('form[data-ready=true]').waitFor();
}

type Row = Record<string, unknown>;
export type Answer = {
	error?: string;
	results?: Row[];
	total?: number | null;
	years?: { year: number; n: number }[] | null;
	year?: number | null;
	page?: number;
	more?: boolean;
	sort?: string;
};

/**
 * The answer of the server to a search, past the form (#22: a search is a GET with its terms in the query string).
 * Read from the data SvelteKit sends for the page, a flat list in which objects hold the positions of their values.
 */
export async function searchData(
	request: APIRequestContext,
	query: Record<string, string>
): Promise<Answer> {
	const response = await request.get(`/search/__data.json?${new URLSearchParams(query)}`);
	const body = (await response.json()) as { nodes: ({ type: string; data?: unknown[] } | null)[] };
	const values = body.nodes.filter((node) => node?.type === 'data').at(-1)!.data!;
	const seen = new Map<number, unknown>();
	const value = (index: number): unknown => {
		if (index < 0) return index === -1 ? undefined : null;
		if (seen.has(index)) return seen.get(index);
		const raw = values[index];
		if (Array.isArray(raw)) {
			const list: unknown[] = [];
			seen.set(index, list);
			for (const item of raw) list.push(value(item as number));
			return list;
		}
		if (raw !== null && typeof raw === 'object') {
			const object: Row = {};
			seen.set(index, object);
			for (const [key, at] of Object.entries(raw)) object[key] = value(at as number);
			return object;
		}
		return raw;
	};
	const page = value(0) as { search?: Answer };
	return page.search ?? {};
}
