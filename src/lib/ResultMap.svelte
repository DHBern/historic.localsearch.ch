<script lang="ts">
	import 'leaflet/dist/leaflet.css';
	import * as m from '#lib/paraglide/messages.js';
	import { formatNumber } from '#lib/search.ts';
	import { onMount } from 'svelte';
	import type { Map as LeafletMap, LayerGroup, TileLayer } from 'leaflet';

	export type MapPlace = {
		bfs: number | null;
		name: string | null;
		canton: string | null;
		lat: number;
		lon: number;
		n: number;
		uncertain: number;
	};

	export type MapStreet = { name: string; lat: number; lon: number; n: number };

	/** The area of an area code (#89): closed lines of [lat, lon], drawn as one shape. */
	export type MapArea = { code: string; place: string; colour: number; rings: number[][][] };

	let {
		places,
		year,
		selected,
		streets,
		areas,
		largest,
		keepView = false,
		unit = 'hits',
		ahead,
		onbackground,
		onpick
	}: {
		places: MapPlace[];
		year: number;
		/** number of the municipality the list is limited to: the map zooms to it */
		selected?: number;
		/** the hits of the chosen municipality per street, where street points exist */
		streets?: MapStreet[];
		/** areas under the circles (#89); none: no such layer */
		areas?: MapArea[];
		/** the count the largest circle stands for; without it, the largest of `places` (#6: one scale for all years) */
		largest?: number;
		/** new places keep the view the reader has (a slider over the years), instead of framing them anew */
		keepView?: boolean;
		/** what a circle counts: hits of a search, or entries of a year */
		unit?: 'hits' | 'entries';
		/** years whose background is fetched ahead for the view on screen (#93: playing through the years) */
		ahead?: number[];
		/** the background of this year is now on screen (it follows `year` once its tiles have loaded) */
		onbackground?: (year: number) => void;
		onpick: (place: MapPlace) => void;
	} = $props();

	let element: HTMLDivElement;
	let map: LeafletMap | undefined;
	let circles: LayerGroup | undefined;
	let dots: LayerGroup | undefined;
	let shapes: LayerGroup | undefined;
	let tiles: TileLayer | undefined; // the background on screen
	let coming: TileLayer | undefined; // the background of the year asked for, while its tiles load
	let background = $state<number>(); // the year of the background on screen
	let leaflet: typeof import('leaflet') | undefined;
	let drawn: MapPlace[] | undefined; // the places the circles on the map stand for
	let zoom = $state<number>(); // for tests

	// a municipality and its surroundings
	const PLACE_ZOOM = 11;

	// swisstopo's "journey through time": the national map as it was in the given year
	const tileUrl = (of: number) =>
		`https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.zeitreihen/default/${of}1231/3857/{z}/{x}/{y}.png`;

	/** The whole result, or the chosen municipality with its surroundings. */
	function frame() {
		if (!leaflet || !map || places.length === 0) return;
		const chosen = selected === undefined ? undefined : places.find((p) => p.bfs === selected);
		if (chosen) {
			map.flyTo([chosen.lat, chosen.lon], Math.max(map.getZoom(), PLACE_ZOOM), { duration: 0.6 });
		} else {
			map.fitBounds(leaflet.latLngBounds(places.map((p) => [p.lat, p.lon])).pad(0.05), {
				maxZoom: PLACE_ZOOM
			});
		}
	}

	const label = (place: MapPlace) => {
		const values = {
			name: place.name ?? '',
			canton: place.canton ?? '',
			count: formatNumber(place.n)
		};
		const text = unit === 'entries' ? m.map_tooltip_entries(values) : m.map_tooltip(values);
		return place.uncertain > 0
			? `${text} – ${m.map_tooltip_uncertain({ count: formatNumber(place.uncertain) })}`
			: text;
	};

	function draw() {
		if (!leaflet || !map || !circles) return;
		const L = leaflet;
		circles.clearLayers();
		const most = largest ?? Math.max(1, ...places.map((place) => place.n));
		// smaller circles on a small map
		const scale = Math.min(1, Math.max(0.5, element.clientWidth / 900));
		// the area of a circle stands for the hits; the large ones first, so the small stay on top
		for (const place of places) {
			const circle = L.circleMarker([place.lat, place.lon], {
				radius: (3 + 19 * Math.sqrt(Math.min(1, place.n / most))) * scale,
				color: '#000',
				weight: 1,
				fillColor: '#fdfd03',
				fillOpacity: 0.65
			});
			// text only: Leaflet would read a string as HTML
			const tip = document.createElement('span');
			tip.textContent = label(place);
			circle.bindTooltip(tip);
			circle.on('click', () => onpick(place));
			circle.addTo(circles);
		}
		// a new result is framed anew; the same result keeps the view the user has
		if (drawn !== places) {
			const first = drawn === undefined;
			drawn = places;
			if (first || !keepView) frame();
		}
	}

	onMount(() => {
		let gone = false;
		// the library is loaded only when a map is opened
		import('leaflet').then((module) => {
			if (gone) return;
			const L = (leaflet = module.default ?? module);
			map = L.map(element, {
				minZoom: 6.5,
				maxZoom: 15,
				// quarter steps, so the country fills the frame
				zoomSnap: 0.25,
				maxBounds: [
					[45.3, 5.2],
					[48.3, 11.2]
				]
			});
			// the whole country, until there is a result to frame
			map.fitBounds([
				[45.82, 5.96],
				[47.81, 10.49]
			]);
			map.attributionControl.setPrefix(false);
			shownYear = year;
			tiles = L.tileLayer(tileUrl(year), { maxZoom: 15 }).addTo(map);
			onScreen(year);
			// the areas lie under the circles, whatever is drawn first
			map.createPane('areas').style.zIndex = '350';
			shapes = L.layerGroup().addTo(map);
			circles = L.layerGroup().addTo(map);
			dots = L.layerGroup().addTo(map);
			map.on('zoomend', () => (zoom = map?.getZoom()));
			draw();
			drawStreets();
			drawAreas();
		});
		return () => {
			gone = true;
			map?.remove();
		};
	});

	$effect(() => {
		void places;
		draw();
	});

	// another year: the map of that year under the same circles
	let shownYear: number | undefined;
	$effect(() => {
		const now = year;
		if (!map || !tiles || now === shownYear) return;
		shownYear = now;
		// a new layer instead of setUrl: on a zoom between two steps (zoomSnap) Leaflet redraws a layer with that
		// zoom unrounded, and asks for tiles that do not exist (…/8.25/…)
		// #93: the new layer loads unseen over the old one, which stays until the new tiles are there. A year that
		// is passed before its tiles came is dropped; the map on screen is never empty.
		backdrop(now);
	});

	let arrived = 0; // tiles of the layer that is loading
	let queued: number | undefined;
	function backdrop(of: number) {
		if (!leaflet || !map) return;
		if (coming) {
			// ... unless most of it is there already: then it is shown first, and the year asked for follows.
			// (On a slow connection a run would otherwise drop every year half-way and never show a new map.)
			const all = Object.keys((coming as unknown as { _tiles: object })._tiles ?? {}).length;
			if (all > 0 && 2 * arrived >= all) {
				queued = of;
				return;
			}
			coming.remove();
		}
		queued = undefined;
		arrived = 0;
		const next = leaflet.tileLayer(tileUrl(of), { maxZoom: 15, opacity: 0 }).addTo(map);
		coming = next;
		next.on('tileload', () => {
			if (coming === next) arrived++;
		});
		next.once('load', () => {
			if (coming !== next) return;
			next.setOpacity(1);
			tiles?.remove();
			tiles = next;
			coming = undefined;
			onScreen(of);
			if (queued !== undefined && queued !== of) backdrop(queued);
		});
	}

	// the source line names the year of the map that is on screen, not the one still loading
	let credited: string | undefined;
	function onScreen(of: number) {
		if (!map) return;
		if (credited) map.attributionControl.removeAttribution(credited);
		credited = m.map_attribution({ year: String(of) });
		map.attributionControl.addAttribution(credited);
		background = of;
		onbackground?.(of);
	}

	// #93: the tiles of the years to come, for the view on screen, fetched into the browser's cache
	// (a plain set and list: nothing on the page depends on them)
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const fetched = new Set<string>();
	const keep: HTMLImageElement[] = [];
	$effect(() => {
		const years = ahead ?? [];
		void background; // again when the view on screen has its tiles
		if (!leaflet || !tiles || years.length === 0) return;
		const onMap = (tiles as unknown as { _tiles: Record<string, { coords: object }> })._tiles ?? {};
		for (const of of years) {
			for (const tile of Object.values(onMap)) {
				const url = leaflet.Util.template(tileUrl(of), tile.coords);
				if (fetched.has(url)) continue;
				fetched.add(url);
				const image = new Image();
				image.src = url;
				keep.push(image);
				if (keep.length > 400) keep.shift();
			}
		}
	});

	// streets of the chosen town: small red dots, and the view goes to where they are
	function drawStreets() {
		if (!leaflet || !map || !dots) return;
		const L = leaflet;
		dots.clearLayers();
		if (!streets || streets.length === 0) return;
		const largest = Math.max(1, ...streets.map((street) => street.n));
		for (const street of streets) {
			const dot = L.circleMarker([street.lat, street.lon], {
				radius: 4 + 9 * Math.sqrt(street.n / largest),
				// red with a white edge: the town maps are printed in black
				color: '#fff',
				weight: 2,
				fillColor: '#e4003a',
				fillOpacity: 0.95
			});
			const tip = document.createElement('span');
			tip.textContent = m.map_street_tooltip({ name: street.name, count: formatNumber(street.n) });
			dot.bindTooltip(tip);
			dot.addTo(dots);
		}
		map.flyToBounds(L.latLngBounds(streets.map((street) => [street.lat, street.lon])).pad(0.1), {
			maxZoom: 15,
			duration: 0.6
		});
	}

	$effect(() => {
		void streets;
		drawStreets();
	});

	// the areas of the area codes: six tints, so that two areas that touch differ
	const TINTS = ['#e4003a', '#1f6feb', '#f2a900', '#1a7f37', '#8250df', '#00a3a3'];
	let areasShown = $state(0); // for tests
	function drawAreas() {
		if (!leaflet || !map || !shapes) return;
		const L = leaflet;
		shapes.clearLayers();
		map.attributionControl.removeAttribution(m.areas_attribution());
		areasShown = areas?.length ?? 0;
		if (!areas || areas.length === 0) return;
		map.attributionControl.addAttribution(m.areas_attribution());
		for (const area of areas) {
			const shape = L.polygon(area.rings as [number, number][][], {
				pane: 'areas',
				color: '#000',
				weight: 1.5,
				fillColor: TINTS[area.colour % TINTS.length],
				fillOpacity: 0.3
			});
			const tip = document.createElement('span');
			tip.textContent = m.areas_tooltip({ code: area.code, place: area.place });
			shape.bindTooltip(tip, { sticky: true });
			shape.addTo(shapes);
		}
	}

	$effect(() => {
		void areas;
		drawAreas();
	});

	// choosing a municipality zooms to it; removing the limit shows the whole result again
	let framed: number | undefined;
	$effect(() => {
		const now = selected;
		if (now === framed) return;
		framed = now;
		frame();
		// the streets of the town may be there before the list has caught up (#22): the view goes to them
		if (now !== undefined && streets?.length) drawStreets();
	});
</script>

<div
	bind:this={element}
	class="map"
	role="application"
	aria-label={unit === 'entries' ? m.netmap_label() : m.map_label()}
	data-testid="map"
	data-zoom={zoom}
	data-year={year}
	data-background={background}
	data-places={places.length}
	data-streets={streets?.length ?? 0}
	data-areas={areasShown}
></div>

<style>
	.map {
		/* the shape of the country */
		aspect-ratio: 3 / 2;
		max-height: 75vh;
		width: 100%;
		border: 1px solid #848484;
		background: #e5e5e5;
		/* below the page header */
		z-index: 0;
	}
</style>
