<script lang="ts">
	import * as m from '#lib/paraglide/messages.js';
	import { deserialize } from '$app/forms';
	import { afterNavigate, goto } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { getLocale, localizeHref } from '#lib/paraglide/runtime.js';
	import ResultMap, { type MapPlace, type MapStreet } from '#lib/ResultMap.svelte';
	import typewriter from '#lib/typewriter.ts';
	import type { PageData } from './$types';
	import pdfIds from './pdfIds.json';
	import { EXPORT_MAX, exportFileName, formatNumber, pageCount, scanId } from '#lib/search.ts';
	import { onMount, tick } from 'svelte';

	let { data }: { data: PageData } = $props();
	// #22: the search lives in the address of the page. The server answers it in `load` with one page of entries,
	// the number of hits and the hits per year; the form only builds the address.
	const search = $derived(data.search);
	type Answer = Extract<NonNullable<PageData['search']>, { results: unknown[] }>;
	const answer = $derived(search && 'results' in search ? (search as Answer) : undefined);
	type Entry = Answer['results'][number];
	// the list on screen: under a heading per year when it is ordered by year, else one run of entries (#23)
	const listSort = $derived(answer?.sort ?? 'year');
	type Group = { year: number | null; entries: Entry[] };
	let visibleResults = $derived.by((): Group[] => {
		const groups: Group[] = [];
		const displayItems: Entry[] = answer?.results ?? [];
		if (listSort !== 'year')
			return displayItems.length ? [{ year: null, entries: displayItems }] : [];
		displayItems.forEach((entry) => {
			if (entry.year === null) return;
			const last = groups.at(-1);
			if (last && last.year === entry.year) last.entries.push(entry);
			else groups.push({ year: entry.year, entries: [entry] });
		});
		return groups;
	});
	// what stands in the form: from the address, so that a link, a reload, the back button and the language switch
	// show the search they belong to
	const TEXT_FIELDS = [
		'searchstring',
		'entityname1',
		'entityname2',
		'supplement',
		'street',
		'locality',
		'phonenumber',
		'alliance'
	] as const;
	const first = page.url.searchParams;
	const fields = $state<Record<string, string>>(
		Object.fromEntries(TEXT_FIELDS.map((name) => [name, first.get(name) ?? '']))
	);
	let mode = $state(first.get('mode') ?? 'exact');
	let sort = $state(first.get('sort') ?? 'year');
	let kind = $state(first.get('kind') ?? '');
	let code = $state(first.get('code') ?? '');
	let nosub = $state(first.get('nosub') === 'on');
	const resetFullText = () => {
		fields.searchstring = '';
	};
	const resetTopical = () => {
		occupationText = '';
		occupationUnknown = false;
		for (const name of TEXT_FIELDS) if (name !== 'searchstring') fields[name] = '';
	};
	// the years from 1938 on that can be searched by field, as a sentence part: "1938, 1939, 1940 (partly), …"
	const fieldYears = $derived.by(() => {
		const years = data.fieldYears;
		if (!years) return '';
		return [...years.full, ...years.partial]
			.sort((a, b) => a - b)
			.map((year) =>
				years.partial.includes(year) ? `${year} (${m.search_fields_partly()})` : String(year)
			)
			.join(', ');
	});
	const fromToFields = $state<string[]>([first.get('from') || '1880', first.get('to') || '1950']);
	const from = $derived(Number(fromToFields[0]));
	const to = $derived(Number(fromToFields[1]));
	const loading = $derived(navigating.to !== null);

	const loaded = $derived(answer?.results.length ?? 0);
	// `total` is the number of all hits of the list (null: counting took too long)
	const total = $derived(answer?.total ?? null);
	const pageNo = $derived(answer?.page ?? 1);
	const firstShown = $derived(((answer?.page ?? 1) - 1) * (answer?.pageSize ?? 20));
	const pages = $derived(total === null || !answer ? null : pageCount(total));
	// a very broad search: the list ends before the hits do
	const beyond = $derived(total !== null && total > EXPORT_MAX);
	/** With fewer years the list of the counts says it all; from here on they are also drawn as bars (#58). */
	const CHART_MIN_YEARS = 5;
	/** A year with hits keeps a bar that can be seen and hit, however few they are (of 48 units). */
	const BAR_MIN = 4;
	/** The address of this search with some parts changed ('' removes one); always back to the first page unless `p` is given. */
	function address(change: Record<string, string>) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and read in one go
		const query = new URLSearchParams(page.url.searchParams.toString());
		query.delete('p');
		for (const [name, value] of Object.entries(change)) {
			if (value === '') query.delete(name);
			else query.set(name, value);
		}
		return `${localizeHref('/search')}?${query}`;
	}
	const errorText = $derived.by(() => {
		switch (search && 'error' in search ? search.error : undefined) {
			case undefined:
				return undefined;
			case 'too_short':
				return m.search_too_short();
			case 'no_criteria':
				return m.scarlet_warm_breeze_blow();
			case 'invalid_years':
				return m.magenta_foggy_mist_cover();
			case 'approx_too_short':
				return m.approx_too_short();
			case 'approx_too_broad':
				return m.approx_too_broad();
			default:
				return m.search_failed();
		}
	});
	let status = $state<HTMLElement>();
	// set once the page reacts to input: before that a submit reloads the page (it still works, but tests wait for it)
	let ready = $state(false);
	onMount(() => {
		ready = true;
	});
	// the occupation register (#58): names in the language of the page (German where there is no other)
	const occupationName = (o: { de: string; fr: string; it: string }) => {
		const locale = getLocale();
		return locale === 'fr' ? o.fr : locale === 'it' ? o.it : o.de;
	};
	const occupationById = $derived(new Map((data.occupations ?? []).map((o) => [o.id, o])));
	const occupationByName = $derived(
		new Map((data.occupations ?? []).map((o) => [occupationName(o).toLowerCase(), o.id]))
	);
	let occupationText = $state('');
	const occupationOf = (id: string | null) => {
		const o = id ? (data.occupations ?? []).find((o) => o.id === id) : undefined;
		return o ? occupationName(o) : '';
	};
	occupationText = occupationOf(first.get('occupation'));
	let occupationUnknown = $state(false);
	const occupationId = $derived(occupationByName.get(occupationText.trim().toLowerCase()) ?? '');
	// the books a search can be limited to (#50): one per network until 1910, the regional volumes from 1911
	const bookLabel = (b: {
		book: string;
		kind: string;
		years: string;
		firstYear: number;
		lastYear: number;
	}) => {
		if (b.kind !== 'volume') {
			return `${b.book} (${b.firstYear === b.lastYear ? b.firstYear : `${b.firstYear}–${b.lastYear}`})`;
		}
		const region = { '1': m.book_region_1(), '2': m.book_region_2(), '3': m.book_region_3() }[
			b.book
		];
		return `${m.book_volume({ n: b.book })}${region ? `: ${region}` : ''} (${b.years})`;
	};
	const bookByLabel = $derived(
		new Map((data.books ?? []).map((b) => [bookLabel(b).toLowerCase(), b.book]))
	);
	let bookText = $state('');
	const bookOf = (id: string | null) => {
		const b = id ? (data.books ?? []).find((b) => b.book === id) : undefined;
		return b ? bookLabel(b) : '';
	};
	bookText = bookOf(first.get('book'));
	let bookUnknown = $state(false);
	let bookInfoOpen = $state(false);
	const bookId = $derived(bookByLabel.get(bookText.trim().toLowerCase()) ?? '');
	// the area codes a search from 1930 on can be limited to (#50), with their entries in the years searched
	const CODE_FIRST_YEAR = 1930;
	const codeOffered = $derived(from >= CODE_FIRST_YEAR && (data.areaCodes?.codes.length ?? 0) > 0);
	const span = (years: Record<number, number>) => {
		let n = 0;
		for (let year = Math.max(from, CODE_FIRST_YEAR); year <= to; year++) n += years[year] ?? 0;
		return n;
	};
	const codeOptions = $derived(
		(data.areaCodes?.codes ?? [])
			.map((c) => ({ code: c.code, place: c.place, n: span(c.years) }))
			.filter((c) => c.n > 0)
	);
	// how many entries of the years searched carry a code, in per cent
	const codeShare = $derived.by(() => {
		const all = span(data.areaCodes?.totals ?? {});
		return all ? Math.round((100 * codeOptions.reduce((sum, c) => sum + c.n, 0)) / all) : 0;
	});
	const occupationLabels = (ids: string[]) =>
		ids
			.map((id) => (occupationById.get(id) ? occupationName(occupationById.get(id)!) : id))
			.join(', ');
	const kindLabel = (kind: string) =>
		({
			person: m.kind_person(),
			firma: m.kind_firma(),
			amt: m.kind_amt(),
			zusatz: m.kind_zusatz()
		})[kind] ?? kind;

	// the map of the hits (#45): asked for only when it is opened
	type MapData = {
		places: MapPlace[];
		/** hits per year of the whole result; not with the answer for a single year */
		years?: { year: number; n: number }[];
		total: number;
		shown: number;
		noLocality: number;
		unresolved: number;
	};
	let formElement = $state<HTMLFormElement>();
	// the search the list on screen answers, as the map, the street counts and the export are asked for it:
	// without the page of the list; `narrowed` keeps the municipality and the year the list is limited to
	const NARROWING = ['place', 'year'];
	function query(narrowed: boolean) {
		const body = new FormData();
		for (const [key, value] of page.url.searchParams) {
			if (key === 'p' || (!narrowed && NARROWING.includes(key))) continue;
			body.append(key, value);
		}
		return body;
	}
	/** What makes two addresses the same search: everything but the page and the narrowing of the list. */
	const searchKey = (url: { searchParams: Iterable<[string, string]> }) =>
		[...url.searchParams]
			.filter(([key]) => key !== 'p' && !NARROWING.includes(key))
			.map(([key, value]) => `${key}=${value}`)
			.sort()
			.join('&');
	let mapOpen = $state(false);
	let mapLoading = $state(false);
	let mapFailed = $state(false);
	let mapData = $state<MapData>();
	let mapYear = $state(1937);
	// the slider of the map (#6): one year of the result instead of all; the list is not narrowed
	let mapOnly = $state<{ year: number; data?: MapData }>();
	const mapYears = $derived(mapData?.years ?? []);
	const mapView = $derived(mapOnly?.data ?? mapData);
	// (a plain map: nothing on the page depends on what is in it)
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const yearMaps = new Map<number, MapData>();
	let yearTimer: ReturnType<typeof setTimeout> | undefined;
	const defaultMapYear = () =>
		Math.min(1950, Math.max(1880, Number(page.url.searchParams.get('to')) || 1950));

	function allYears() {
		clearTimeout(yearTimer);
		mapOnly = undefined;
		mapYear = defaultMapYear();
	}

	async function loadYear(year: number) {
		if (!answer) return;
		try {
			if (!yearMaps.has(year)) {
				const body = query(false);
				body.append('mapyear', String(year));
				const response = await fetch('?/map', {
					method: 'POST',
					body,
					headers: { 'x-sveltekit-action': 'true' }
				});
				const result = deserialize(await response.text());
				if (result.type !== 'success' || !result.data?.map) return;
				yearMaps.set(year, result.data.map as MapData);
			}
			// only if the reader has not moved on in the meantime
			if (mapOnly?.year === year) {
				mapOnly = { year, data: yearMaps.get(year) };
				mapYear = year;
			}
		} catch {
			// the map keeps what it shows
		}
	}

	/** The slider rests on the year with this index among the years that have hits. */
	function onlyYear(index: number) {
		const year = mapYears[index]?.year;
		if (year === undefined) return;
		mapOnly = { year, data: mapOnly?.data };
		clearTimeout(yearTimer);
		if (yearMaps.has(year)) void loadYear(year);
		else yearTimer = setTimeout(() => void loadYear(year), 200);
	}
	// a click on a circle narrows the list to that municipality; the map keeps the whole result
	const picked = $derived(answer?.place ?? undefined);
	// a navigation the reader started on the map: the page does not scroll away from it
	let stay = false;
	// the hits of the chosen municipality per street, for the towns that have street points (#46)
	type StreetData = {
		available: boolean;
		bfs?: number;
		streets?: MapStreet[];
		total?: number;
		shown?: number;
	};
	let streetData = $state<StreetData>();

	let streetsFor: number | undefined; // the municipality whose streets were asked for last
	async function loadStreets(bfs: number) {
		streetsFor = bfs;
		streetData = undefined;
		if (!answer) return;
		try {
			const body = query(false);
			body.append('place', String(bfs));
			const response = await fetch('?/streets', {
				method: 'POST',
				body,
				headers: { 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await response.text());
			// only if the reader has not chosen another place in the meantime
			if (result.type === 'success' && result.data?.streets && streetsFor === bfs) {
				streetData = result.data.streets as StreetData;
			}
		} catch {
			// no street points: the map stays at the municipality
		}
	}

	async function openMap() {
		mapOpen = true;
		if (mapData || !answer) return;
		// a municipality chosen before the page was loaded again: its streets belong to the map
		if (picked && !streetData) void loadStreets(picked.bfs);
		mapLoading = true;
		mapFailed = false;
		try {
			const body = query(false);
			const response = await fetch('?/map', {
				method: 'POST',
				body,
				headers: { 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await response.text());
			if (result.type === 'success' && result.data?.map) {
				mapData = result.data.map as MapData;
				// the map as it was at the end of the years searched (swisstopo has one state per year)
				mapYear = defaultMapYear();
			} else {
				mapFailed = true;
			}
		} catch {
			mapFailed = true;
		}
		mapLoading = false;
	}

	// all hits of the search on screen as a CSV file (#28)
	let exporting = $state(false);
	let exportFailed = $state(false);
	let exportTruncated = $state(false);
	async function exportCsv() {
		if (!answer || exporting) return;
		const asked = query(true);
		exporting = true;
		exportFailed = false;
		exportTruncated = false;
		try {
			const response = await fetch(localizeHref('/search/export'), {
				method: 'POST',
				body: asked
			});
			if (!response.ok) throw new Error(String(response.status));
			exportTruncated = response.headers.get('x-export-truncated') === '1';
			const link = document.createElement('a');
			link.href = URL.createObjectURL(await response.blob());
			// the server names the file after the search and the time of the query
			const named = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '');
			link.download = named ? named[1] : exportFileName(asked, new Date());
			document.body.append(link);
			link.click();
			link.remove();
			URL.revokeObjectURL(link.href);
		} catch {
			exportFailed = true;
		}
		exporting = false;
	}

	async function pick(place: { bfs: number | null; name: string | null } | undefined) {
		streetData = undefined;
		streetsFor = undefined;
		if (place?.bfs) void loadStreets(place.bfs);
		stay = true;
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- localizeHref builds the path
		await goto(address({ place: place?.bfs ? String(place.bfs) : '' }), { reset: false });
	}

	/** The form as an address: only what was filled in, so that a link to a search stays short. */
	const DEFAULTS: Record<string, string> = {
		from: '1880',
		to: '1950',
		mode: 'exact',
		sort: 'year'
	};
	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!formElement) return;
		const formData = new FormData(formElement);
		// a text in the occupation field that is not in the list: say so instead of searching without it
		occupationUnknown = occupationText.trim() !== '' && occupationId === '';
		if (occupationUnknown && String(formData.get('searchstring') ?? '').trim() === '') return;
		// the same for a book that is not in the list
		bookUnknown = bookText.trim() !== '' && bookId === '';
		if (bookUnknown) return;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and read in one go
		const asked = new URLSearchParams();
		for (const [name, value] of formData) {
			const text = typeof value === 'string' ? value.trim() : '';
			if (text !== '' && DEFAULTS[name] !== text) asked.set(name, text);
		}
		// a search without any term is sent all the same, so that the server can say what is missing
		if (![...TEXT_FIELDS, 'occupation'].some((name) => asked.has(name)))
			asked.set('searchstring', '');
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- localizeHref builds the path
		await goto(`${localizeHref('/search')}?${asked}`, { reset: false });
	}

	// after every change of the address: the form shows the search of the address, the map of another search is
	// dropped, and the answer comes into view
	let shownSearch = searchKey(page.url);
	afterNavigate(async (navigation) => {
		const now = page.url.searchParams;
		if (navigation.type !== 'enter') {
			for (const name of TEXT_FIELDS) fields[name] = now.get(name) ?? '';
			fromToFields[0] = now.get('from') || '1880';
			fromToFields[1] = now.get('to') || '1950';
			mode = now.get('mode') ?? 'exact';
			sort = now.get('sort') ?? 'year';
			kind = now.get('kind') ?? '';
			code = now.get('code') ?? '';
			nosub = now.get('nosub') === 'on';
			// (a text that is not in the list stays, with its note)
			if (now.get('occupation') || !occupationUnknown)
				occupationText = occupationOf(now.get('occupation'));
			if (now.get('book') || !bookUnknown) bookText = bookOf(now.get('book'));
		}
		if (searchKey(page.url) !== shownSearch) {
			shownSearch = searchKey(page.url);
			// a new search: the map and the street counts belong to the old one
			streetData = undefined;
			mapData = undefined;
			mapOnly = undefined;
			yearMaps.clear();
			clearTimeout(yearTimer);
			mapOpen = false;
			mapFailed = false;
			exportFailed = false;
			exportTruncated = false;
		}
		const fromMap = stay;
		stay = false;
		// the forms fill the screen: bring the answer into view. Not after a choice on the map (the reader is looking
		// at it), and not on the way back or forward, where the browser knows the place.
		if (!search || fromMap || navigation.type === 'popstate') return;
		await tick();
		const show = (behavior: 'smooth' | 'instant') =>
			status?.scrollIntoView({ behavior, block: 'start' });
		if (navigation.type !== 'enter') return show('smooth');
		// a page opened at the address of a search: at once, and again when the fonts have set the height of the form
		show('instant');
		await document.fonts?.ready;
		show('instant');
	});
</script>

<svelte:head>
	<title>{m.page_title_search()} – historic.localsearch</title>
</svelte:head>

<!-- #22: a GET form. With scripts the page builds a short address itself (submit); without them the browser sends
     every field, and the server reads the same names. -->
<form
	method="GET"
	class="container mx-auto flex flex-col justify-center"
	action={localizeHref('/search')}
	data-bg-color="white"
	data-ready={ready}
	bind:this={formElement}
	onsubmit={submit}
>
	<div class="box mx-auto flex w-full flex-col items-center px-4 pb-10 sm:w-fit md:px-16">
		<div class="w-[300px] md:w-[370px]">
			<h2>{m.emerald_soft_wood_carve()}</h2>
			<label>
				<span>{m.jasper_brown_rock_smooth()}</span>
				<input
					type="number"
					min="1880"
					max="1950"
					defaultValue="1880"
					bind:value={fromToFields[0]}
					onchange={() => {
						if (from > to) fromToFields[1] = from.toString();
					}}
					name="from"
				/>
				—
				<input
					type="number"
					min="1880"
					max="1950"
					defaultValue="1950"
					bind:value={fromToFields[1]}
					name="to"
					onchange={() => {
						if (to < from) fromToFields[0] = to.toString();
					}}
				/>
			</label>
			<!-- as typed, or also words that resemble the term (#26) -->
			<label class="mt-2 block">
				<span>{m.search_mode()}</span>
				<select name="mode" data-testid="mode" bind:value={mode}>
					<option value="exact">{m.bronze_cool_rain_drop()}</option>
					<option value="approx">{m.purple_fast_dog_run()}</option>
				</select>
			</label>
			<p class="pt-2 text-sm">{m.search_mode_note()}</p>
			<!-- limit to a book (#50): valid for both searches -->
			<div class="mt-2">
				<label for="book-input"><span>{m.field_book()}</span></label>
				<button
					type="button"
					class="info"
					aria-describedby="book-info"
					aria-expanded={bookInfoOpen}
					aria-label={m.book_info_label()}
					onclick={() => (bookInfoOpen = !bookInfoOpen)}
					data-testid="book-info-button"
				>
					i
				</button>
				<input
					id="book-input"
					class="mt-1 block"
					type="search"
					list="book-list"
					bind:value={bookText}
					maxlength="120"
					autocomplete="off"
					placeholder={m.field_book_all()}
					data-testid="book"
				/>
				<span
					id="book-info"
					role="tooltip"
					class="info-text"
					class:open={bookInfoOpen}
					data-testid="book-info"
				>
					{m.book_info()}
				</span>
				<input type="hidden" name="book" value={bookId} />
				<datalist id="book-list">
					{#each data.books ?? [] as b (b.book)}
						<option value={bookLabel(b)}></option>
					{/each}
				</datalist>
				{#if bookUnknown}
					<p class="pt-1 text-sm" role="alert" data-testid="book-unknown">{m.book_unknown()}</p>
				{/if}
			</div>
			<!-- limit to a network group by its area code (#50): only for searches from 1930 on -->
			{#if codeOffered}
				<label class="mt-2 block">
					<span>{m.field_code()}</span>
					<select name="code" data-testid="code" bind:value={code}>
						<option value="">{m.field_code_all()}</option>
						{#each codeOptions as c (c.code)}
							<option value={c.code}>{c.code} {c.place} ({formatNumber(c.n)})</option>
						{/each}
					</select>
				</label>
				<p class="pt-2 text-sm" data-testid="code-note">
					{m.field_code_note({ share: codeShare })}
				</p>
			{:else}
				<p class="pt-2 text-sm" data-testid="code-hint">{m.field_code_hint()}</p>
			{/if}
			<!-- the order of the list (#23) -->
			<label class="mt-2 block">
				<span>{m.sort_label()}</span>
				<select name="sort" data-testid="sort" bind:value={sort}>
					<option value="year">{m.sort_year()}</option>
					<option value="name">{m.sort_name()}</option>
					<option value="locality">{m.sort_locality()}</option>
				</select>
			</label>
		</div>
		<label>
			<h2>{m.lime_sweet_fruit_taste()}</h2>
			<input
				type="text"
				maxlength="60"
				onfocus={resetTopical}
				bind:value={fields.searchstring}
				name="searchstring"
			/>
		</label>
	</div>
	<button
		class="mx-auto h-10 w-fit -translate-y-5 rounded-full border border-current bg-white px-12 font-bold"
		type="submit"
	>
		{#if loading}
			<span in:typewriter={{ speed: 80 }}>
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- our own message text -->
				{@html m.chartreuse_cool_wind_whisper()}
			</span>
		{:else}
			{m.ochre_salty_ocean_spray()}
		{/if}
	</button>
	<div class="box mx-auto flex w-full flex-col items-center px-4 pb-10 sm:w-fit md:px-16">
		<div class="w-[300px] md:w-[370px]">
			<h2>{m.garnet_red_gem_glow()}</h2>
			<p>{m.moonstone_white_gem_gleam()}</p>
			{#if fieldYears}
				<p class="pt-2 text-sm" data-testid="field-years">
					{m.search_fields_from_1938({ years: fieldYears })}
				</p>
			{/if}
		</div>
		<input
			class="mt-4"
			type="text"
			onfocus={resetFullText}
			bind:value={fields.entityname1}
			maxlength="60"
			name="entityname1"
			placeholder={m.ruby_smooth_glass_cut()}
		/>
		<input
			class="mt-4"
			type="text"
			onfocus={resetFullText}
			bind:value={fields.entityname2}
			maxlength="60"
			name="entityname2"
			placeholder={m.mint_bitter_leaf_chew()}
		/>
		<input
			class="mt-4"
			type="text"
			onfocus={resetFullText}
			bind:value={fields.supplement}
			maxlength="60"
			name="supplement"
			placeholder={m.indigo_hot_flame_flicker()}
		/>
		<input
			class="mt-4"
			type="text"
			onfocus={resetFullText}
			bind:value={fields.street}
			maxlength="60"
			name="street"
			placeholder={m.agate_soft_silk_weave()}
		/>
		<input
			class="mt-4"
			type="text"
			onfocus={resetFullText}
			bind:value={fields.locality}
			maxlength="60"
			name="locality"
			placeholder={m.jade_dull_stone_grind()}
		/>
		<input
			class="mt-4"
			type="text"
			onfocus={resetFullText}
			bind:value={fields.phonenumber}
			maxlength="60"
			name="phonenumber"
			placeholder={m.lavender_dim_shadow_hide()}
		/>
		<!-- a normalised occupation or trade from the register (#58) -->
		<input
			class="mt-4"
			type="text"
			list="occupation-list"
			onfocus={resetFullText}
			bind:value={occupationText}
			maxlength="80"
			autocomplete="off"
			placeholder={m.field_occupation()}
			data-testid="occupation"
		/>
		<input type="hidden" name="occupation" value={occupationId} />
		<datalist id="occupation-list">
			{#each data.occupations ?? [] as o (o.id)}
				<option value={occupationName(o)}></option>
			{/each}
		</datalist>
		{#if occupationUnknown}
			<p class="w-[300px] pt-1 text-sm md:w-[370px]" role="alert" data-testid="occupation-unknown">
				{m.field_occupation_unknown()}
			</p>
		{/if}
		<p class="w-[300px] pt-2 text-sm md:w-[370px]">{m.field_occupation_note()}</p>
		<!-- what the re-reading of 1938–1950 knows about an entry (#58) -->
		<input
			class="mt-4"
			type="text"
			onfocus={resetFullText}
			bind:value={fields.alliance}
			maxlength="60"
			name="alliance"
			placeholder={m.field_alliance()}
		/>
		<div class="mt-4 w-[300px] md:w-[370px]">
			<label>
				<span>{m.field_kind()}</span>
				<select name="kind" data-testid="kind" bind:value={kind}>
					<option value="">{m.kind_all()}</option>
					<option value="person">{m.kind_person()}</option>
					<option value="firma">{m.kind_firma()}</option>
					<option value="amt">{m.kind_amt()}</option>
				</select>
			</label>
			<label class="mt-2 block">
				<input type="checkbox" name="nosub" bind:checked={nosub} />
				{m.field_nosub()}
			</label>
			<p class="pt-2 text-sm">{m.field_new_note()}</p>
		</div>
	</div>
	<button
		class="mx-auto h-10 w-fit -translate-y-5 rounded-full border border-current bg-white px-12 font-bold"
		type="submit"
	>
		{#if loading}
			<span in:typewriter={{ speed: 80 }}>
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- our own message text -->
				{@html m.chartreuse_cool_wind_whisper()}
			</span>
		{:else}
			{m.ochre_salty_ocean_spray()}
		{/if}
	</button>
</form>

<div class="container mx-auto scroll-mt-4" bind:this={status} aria-live="polite">
	{#if errorText}
		<p class="status" role="alert" data-testid="error">{errorText}</p>
	{:else if answer}
		{#if picked}
			<p class="status">
				<button
					class="rounded-full border border-current px-4"
					data-testid="picked"
					aria-label={m.map_only_remove({ name: picked.name })}
					onclick={() => pick(undefined)}
				>
					{m.map_only({ name: picked.name })} ×
				</button>
			</p>
		{/if}
		{#if answer.year !== null}
			<p class="status">
				<!-- eslint-disable svelte/no-navigation-without-resolve -- localizeHref builds the path -->
				<a
					class="chip"
					href={address({ year: '' })}
					data-sveltekit-reset="false"
					data-testid="year-only"
					aria-label={m.year_only_remove({ year: String(answer.year) })}
				>
					{m.year_only({ year: String(answer.year) })} ×
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</p>
		{/if}
		{#if loaded === 0 && pageNo === 1}
			<p class="status" data-testid="no-hits">{m.amethyst_shiny_crystal_sparkle()}</p>
		{:else}
			<p class="status font-bold" data-testid="hit-count">
				{total === null
					? m.search_hits_more({ count: formatNumber(firstShown + loaded) })
					: m.search_hits({ count: formatNumber(total) })}
			</p>
		{/if}
		{#if beyond}
			<p class="status" data-testid="list-limit">
				{m.pager_limit({ max: formatNumber(EXPORT_MAX) })}
			</p>
		{/if}
		<!-- the hits per year (#22): a click narrows the list to that year, the counts stay -->
		{#if answer.years && answer.years.length > 1}
			<div class="status" data-testid="years">
				<p class="pb-1 font-bold">{m.years_overview()}</p>
				<!-- the same counts as a curve (#58, O-6): one bar per year, years without hits stay empty. The list below
				     holds the numbers; the bars repeat its links for the mouse. -->
				{#if answer.years.length >= CHART_MIN_YEARS}
					{@const first = answer.years[0].year}
					{@const last = answer.years[answer.years.length - 1].year}
					{@const top = Math.max(...answer.years.map((row) => row.n))}
					<div class="chart pb-2" data-testid="years-chart" aria-hidden="true">
						<svg
							viewBox="0 0 {(last - first + 1) * 10} 48"
							preserveAspectRatio="none"
							class="block h-12 w-full"
						>
							{#each answer.years as row (row.year)}
								{@const height = Math.max(BAR_MIN, (row.n / top) * 46)}
								<!-- eslint-disable svelte/no-navigation-without-resolve -- localizeHref builds the path -->
								<a
									href={address({ year: answer.year === row.year ? '' : String(row.year) })}
									data-sveltekit-reset="false"
									tabindex="-1"
								>
									<title>{row.year}: {formatNumber(row.n)}</title>
									<rect
										x={(row.year - first) * 10 + 1}
										y={48 - height}
										width="8"
										{height}
										class:picked={answer.year === row.year}
									/>
								</a>
								<!-- eslint-enable svelte/no-navigation-without-resolve -->
							{/each}
						</svg>
						<p class="flex justify-between pt-1 text-sm"><span>{first}</span><span>{last}</span></p>
					</div>
					<p class="pb-1 text-sm" data-testid="years-note">{m.years_chart_note()}</p>
				{/if}
				<ul class="flex flex-wrap gap-x-3 gap-y-1">
					{#each answer.years as row (row.year)}
						<li>
							<!-- eslint-disable svelte/no-navigation-without-resolve -- localizeHref builds the path -->
							<a
								href={address({ year: answer.year === row.year ? '' : String(row.year) })}
								data-sveltekit-reset="false"
								aria-current={answer.year === row.year ? 'true' : undefined}
								data-testid="year-count"
							>
								{row.year}
							</a>
							<!-- eslint-enable svelte/no-navigation-without-resolve -->
							<span class="text-sm">{formatNumber(row.n)}</span>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
		{#if loaded > 0 || picked}
			<p class="status">
				<button
					class="h-10 rounded-full border border-current px-4"
					data-testid="map-toggle"
					aria-expanded={mapOpen}
					onclick={() => (mapOpen ? (mapOpen = false) : openMap())}
				>
					{mapOpen ? m.map_hide() : m.map_show()}
				</button>
				<span class="experimental">{m.map_experimental()}</span>
			</p>
		{/if}
	{/if}
</div>

{#if mapOpen && answer}
	<div class="container mx-auto px-4 pb-6" data-testid="map-panel">
		{#if mapLoading}
			<p class="py-2">{m.map_loading()}</p>
		{:else if mapFailed || !mapData || !mapView}
			<p class="py-2" role="alert" data-testid="map-error">{m.map_unavailable()}</p>
		{:else}
			<p class="py-2" data-testid="map-shown">
				{m.map_shown({
					shown: formatNumber(mapView.shown),
					total: formatNumber(mapView.total),
					places: formatNumber(mapView.places.length)
				})}
				{#if mapView.noLocality > 0}
					<span data-testid="map-no-locality">
						{m.map_no_locality({ count: formatNumber(mapView.noLocality) })}
					</span>
				{/if}
				{#if mapView.unresolved > 0}
					<span data-testid="map-unresolved">
						{m.map_unresolved({ count: formatNumber(mapView.unresolved) })}
					</span>
				{/if}
			</p>
			{#if mapYears.length > 1}
				<div class="flex flex-wrap items-center gap-3 pb-2" data-testid="map-years">
					<label class="font-bold" for="map-year">{m.map_year_label()}</label>
					<input
						id="map-year"
						class="min-w-40 flex-1"
						type="range"
						min="0"
						max={mapYears.length - 1}
						step="1"
						value={mapOnly
							? mapYears.findIndex((row) => row.year === mapOnly!.year)
							: mapYears.length - 1}
						data-testid="map-year"
						aria-valuetext={mapOnly ? String(mapOnly.year) : m.map_year_all()}
						oninput={(event) => onlyYear(Number(event.currentTarget.value))}
					/>
					<output class="font-bold" for="map-year" data-testid="map-year-shown">
						{mapOnly ? mapOnly.year : m.map_year_all()}
					</output>
					{#if mapOnly}
						<button
							class="rounded-full border border-current px-3"
							data-testid="map-year-all"
							onclick={allYears}
						>
							{m.map_year_all()} ×
						</button>
					{/if}
				</div>
				<p class="pb-2 text-sm" data-testid="map-year-note">
					{mapOnly ? m.map_year_only({ year: String(mapOnly.year) }) : m.map_year_hint()}
				</p>
			{/if}
			{#if mapView.places.length > 0}
				<ResultMap
					places={mapView.places}
					year={mapYear}
					keepView={mapYears.length > 1}
					selected={picked?.bfs}
					streets={streetData?.available ? streetData.streets : undefined}
					onpick={pick}
				/>
				{#if picked && streetData?.available && streetData.streets}
					<p class="pt-2" data-testid="map-streets">
						{m.map_streets({
							name: picked.name,
							shown: formatNumber(streetData.shown ?? 0),
							total: formatNumber(streetData.total ?? 0)
						})}
						<span class="text-sm">{m.map_street_source()}.</span>
					</p>
				{/if}
				<!-- the same as text, for those who do not use the map -->
				<p class="pt-3 font-bold">{m.map_largest()}</p>
				<ul class="flex flex-wrap gap-2 py-2" data-testid="map-list">
					{#each mapView.places.slice(0, 12) as place (place.bfs)}
						<li>
							<button class="rounded-full border border-current px-3" onclick={() => pick(place)}>
								{place.name}
								{formatNumber(place.n)}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
			<p class="py-2 text-sm">
				{m.map_note()}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- localizeHref builds the path -->
				<a href={localizeHref('/coverage')}>{m.coverage_nav()}</a>.
			</p>
		{/if}
	</div>
{/if}

{#if visibleResults.length > 0}
	<div class="container mx-auto" data-testid="list" data-sort={listSort}>
		{#each visibleResults as group (group.year)}
			{#if group.year !== null}
				<h2 class="text-4xl" data-testid="year">{group.year}</h2>
			{/if}
			{#each group.entries as result, i (i)}
				{@const scan = scanId(result.file, result.page)}
				{@const pageLink = `https://iiif.ptt-archiv.ch/iiif/3/${scan}/full/max/0/default.jpg`}
				<div class="flex min-h-24 gap-4 border-t-2 pb-4" data-testid="entry">
					{#if scan}
						<a
							class="thumbnail flex-shrink-0"
							href={pageLink}
							target="_blank"
							aria-label={m.topaz_hard_clay_mold()}
						>
							<img
								src="https://iiif.ptt-archiv.ch/iiif/3/{scan}/full/64,/0/default.jpg"
								srcset="https://iiif.ptt-archiv.ch/iiif/3/{scan}/full/128,/0/default.jpg 2x"
								width="64"
								height="96"
								loading="lazy"
								decoding="async"
								alt={m.topaz_hard_clay_mold()}
								data-testid="thumbnail"
							/>
						</a>
					{:else}
						<div class="thumbnail flex-shrink-0" aria-hidden="true"></div>
					{/if}
					<div>
						{#if result.entityname1}
							<p>
								<span class="font-bold">{result?.entityname1}</span>
								{#if result.entityname2}
									<br />{result?.entityname2}
								{/if}
								{#if result.street}
									<br />{result?.street}
								{/if}
								{#if result.locality}
									<br />{result?.locality}
								{/if}
								{#if result.phonenumber}
									<br />Tel. {result?.phonenumber}
								{/if}
							</p>
						{/if}
						<dl class="flex flex-wrap gap-2">
							{#if group.year === null && result.year !== null}
								<!-- no heading per year in a list ordered by name or place (#23) -->
								<div data-testid="entry-year">
									<dt>{m.result_year()}</dt>
									<dd>{result.year}</dd>
								</div>
							{/if}
							{#if result.similarity !== undefined && result.similarity < 1}
								<!-- approximate search (#26): not what was typed, but this much like it -->
								<div data-testid="similarity">
									<dt>{m.result_similarity()}</dt>
									<dd>{Math.round(result.similarity * 100)} %</dd>
								</div>
							{/if}
							{#if result.occupations?.length}
								<div data-testid="occupations">
									<dt>{m.result_occupation()}</dt>
									<dd>{occupationLabels(result.occupations)}</dd>
								</div>
							{/if}
							{#if result.kind}
								<div data-testid="kind-of-entry">
									<dt>{m.result_kind()}</dt>
									<dd>{kindLabel(result.kind)}</dd>
								</div>
							{/if}
							{#if result.title}
								<div>
									<dt>{m.result_title()}</dt>
									<dd>{result.title}</dd>
								</div>
							{/if}
							{#if result.alliance}
								<div data-testid="alliance">
									<dt>{m.result_alliance()}</dt>
									<dd>{result.alliance}</dd>
								</div>
							{/if}
							{#if result.network}
								<div>
									<dt>{m.sapphire_rough_metal_bend()}</dt>
									<dd>{result?.network}</dd>
								</div>
							{/if}
							{#if result.file}
								<div>
									<dt>{m.plum_dark_night_fall()}</dt>
									<dd>
										<a
											href="https://mfk.rechercheonline.ch/de/research/records/pttarchiv:{(
												pdfIds as Record<string, number>
											)[result.file]}"
											target="_blank"
										>
											{result.file}
										</a>
									</dd>
								</div>
							{/if}
							{#if result.page && scan}
								<div>
									<dt>{m.topaz_hard_clay_mold()}</dt>
									<dd>
										<a href={pageLink} target="_blank">{result?.page}</a>
									</dd>
								</div>
							{/if}
							{#if result.supplement}
								<div>
									<dt>{m.opal_rough_gravel_scatter()}</dt>
									<dd>{result?.supplement}</dd>
								</div>
							{/if}
							{#if result.aggregatedcontent}
								<div>
									<dt>{m.periwinkle_bitter_tea_brew()}</dt>
									<dd>
										<!-- eslint-disable-next-line svelte/no-at-html-tags -- escaped on the server (excerpt) -->
										{@html result?.aggregatedcontent}
									</dd>
								</div>
							{/if}
						</dl>
					</div>
				</div>
			{/each}
		{/each}
		<!-- the pages of the list (#22): links, so that every page has an address -->
		{#if pageNo > 1 || answer?.more}
			<nav class="flex items-center justify-center gap-4 pt-4" aria-label={m.pager_label()}>
				<!-- eslint-disable svelte/no-navigation-without-resolve -- localizeHref builds the path -->
				{#if pageNo > 1}
					<a
						class="chip"
						href={address({ p: pageNo > 2 ? String(pageNo - 1) : '' })}
						data-sveltekit-reset="false"
						rel="prev"
						data-testid="page-prev"
					>
						{m.pager_prev()}
					</a>
				{/if}
				<span data-testid="page-info">
					{pages === null
						? m.pager_page({ page: formatNumber(pageNo) })
						: m.pager_page_of({ page: formatNumber(pageNo), pages: formatNumber(pages) })}
				</span>
				{#if answer?.more}
					<a
						class="chip"
						href={address({ p: String(pageNo + 1) })}
						data-sveltekit-reset="false"
						rel="next"
						data-testid="page-next"
					>
						{m.pager_next()}
					</a>
				{/if}
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</nav>
		{/if}
		<!-- all hits of this search as a file (#28), under the list -->
		<div class="pt-6">
			<p class="status">
				<button
					class="h-10 rounded-full border border-current px-4"
					data-testid="export-csv"
					disabled={exporting}
					onclick={exportCsv}
				>
					{exporting ? m.export_loading() : m.export_csv()}
				</button>
				<span class="pl-2 text-sm">{m.export_note({ max: formatNumber(EXPORT_MAX) })}</span>
			</p>
			{#if exportFailed}
				<p class="status" role="alert" data-testid="export-error">{m.export_failed()}</p>
			{:else if exportTruncated}
				<p class="status" data-testid="export-truncated">
					{m.export_truncated({ max: formatNumber(EXPORT_MAX) })}
				</p>
			{/if}
		</div>
	</div>
{/if}

<style lang="postcss">
	.status {
		@apply px-4 py-2;
	}
	.chart {
		max-width: 36rem;
	}
	.chart rect {
		fill: currentColor;
		opacity: 0.55;
	}
	.chart a:hover rect,
	.chart rect.picked {
		opacity: 1;
	}
	.experimental {
		margin-left: 0.5em;
		padding: 0 0.4em;
		font-size: 0.75em;
		font-variant-caps: all-small-caps;
		letter-spacing: 0.1em;
		background-color: #fdfd03;
	}
	.box {
		box-shadow: 10px 10px 5px #aaa;
		background-color: #fdfd03;
		border: 1px solid #848484;
		border-radius: 1em;
		h2 {
			font-size: 1.5em;
			line-height: 1.5em;
			font-weight: 700;
			margin: 5px 0 5px 0;
			font-family: 'Favorit Regular', Helvetica, Arial, Geneva, Verdana, Tahoma, sans-serif;
			@apply mt-6;
		}
	}
	input[type='text'],
	input[type='search'] {
		width: 300px;
	}
	/* the [i] beside a field: its text shows on hover, on focus and after a tap (#50) */
	.info {
		width: 1.5em;
		height: 1.5em;
		border: 1px solid currentColor;
		border-radius: 50%;
		background: #fff;
		font-weight: 700;
		line-height: 1;
		cursor: help;
	}
	.info-text {
		display: none;
		@apply pt-1 text-sm;
	}
	.info:hover ~ .info-text,
	.info:focus-visible ~ .info-text,
	.info-text.open {
		display: block;
	}
	label span {
		@apply pr-4;
	}
	input {
		padding: 1px 2px 1px 10px;
		border-width: 0 0 1px 0;
		border-style: solid;
		line-height: 1.5em;
	}
	@media screen and (min-width: 780px) {
		input[type='text'],
		input[type='search'] {
			width: 370px;
		}
	}

	dt {
		display: inline;
		margin: 0 0.3em 0 0em;
		padding: 0 0.3em 0 0.3em;
		font-family: 'Favorit Bold', Helvetica, Arial, Geneva, Verdana, Tahoma, sans-serif;
		font-size: 0.75em;
		font-variant-caps: all-small-caps;
		letter-spacing: 0.1em;
		color: #000;
		background-color: rgb(200 223 190);
	}

	dd {
		display: inline;
	}

	a {
		border-bottom: 1px solid #000;
	}
	/* a link that looks like the round buttons of the page */
	a.chip {
		@apply inline-flex h-10 items-center rounded-full border border-current px-4;
	}
	a[aria-current='true'] {
		font-weight: 700;
		background-color: #fdfd03;
	}
	a:has(img) {
		border-bottom: none;
	}
	/* the scan of the page; the grey box holds its place while it loads, or when an entry has no page */
	.thumbnail {
		width: 64px;
		height: 96px;
		background: #e5e5e5;
	}
	.thumbnail img {
		width: 64px;
		height: 96px;
		object-fit: cover;
		object-position: top;
	}
</style>
