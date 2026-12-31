<script setup lang="ts">
	import {
		computed,
		nextTick,
		onBeforeUnmount,
		ref,
		useId,
		watch,
	} from 'vue';
	import { useI18n } from 'vue-i18n';
	import { ArrowLeft, Barcode, Plus, ScanBarcode, Search } from '@lucide/vue';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
		todayIso,
		type Unit,
	} from '@wirestock/client';
	import type { ResultOf } from '@graphql-typed-document-node/core';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		DatePicker,
		Dialog,
		DialogContent,
		Field,
		IconButton,
		Input,
		NativeSelect,
		Spinner,
		toast,
	} from '@wirecore/wirelayer-vue';
	import BarcodeScanner from '../scan/BarcodeScanner.vue';
	import PriceField from '../suppliers/PriceField.vue';
	import TabularNum from '../TabularNum.vue';
	import LotError from './LotError.vue';
	import LotFields from './LotFields.vue';
	import ProductTile from './ProductTile.vue';
	import { lookupCodeQuery, productDatabaseQuery } from '../../lib/catalog';
	import { devicesQuery, whereText } from '../../lib/devices';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { parsePrice } from '../../lib/prices';
	import { useLotEntry } from '../../lib/lotEntry';
	import type { Tracking } from '../../lib/lots';
	import {
		bookMutation,
		locationLabel,
		productsQuery,
		stockTotalsQuery,
		type LocationRow,
	} from '../../lib/stock';
	import { tellKept } from '../../lib/suppliers';
	import { defaultLocation, useEntryUnit } from '../../lib/units';

	const props = defineProps<{
		spaceId: string;
		locations: LocationRow[];
		/// Preselected location.
		locationId?: string | null;
		/// How it starts: search (default) or scan.
		initialMode?: 'search' | 'code';
		/// The space has the module `units`: a unit can be chosen.
		units?: boolean;
		/// The space has the module `minStock`: products have a default location.
		minStock?: boolean;
		/// The space has the module `batches`: new batches can be received.
		batches?: boolean;
		/// The same for the module `serials` and new serial numbers.
		serials?: boolean;
		/// The module `orders`: a batch can say who it came from.
		orders?: boolean;
		/// The person sets prices and the space has the module `valuation`.
		prices?: boolean;
	}>();
	const emit = defineEmits<{
		done: [];
		cancel: [];
		/// Opens the page of a device that was looked for.
		device: [lotId: string];
	}>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();
	const listId = useId();
	const content = ref<{ focusFirst: () => unknown }>();

	// Created once per opened dialog and reused on retry, so a double click
	// or a retry books once.
	const movementId = newMovementId();

	/// What is received. `catalog`: an own product; `hidden`: a code of a
	/// product the user cannot see (the server resolves it); `database`: known
	/// to the product database; `new`: everything else. The last two are
	/// created by the booking and their name can be changed.
	type Picked = {
		kind: 'catalog' | 'hidden' | 'database' | 'new';
		productId?: string;
		code?: string;
		name: string;
		detail: string;
		unit?: string;
		units?: Unit[];
		imageUrl?: string | null;
		tracking?: Tracking;
		/// The code that was looked up is the serial number of this one too.
		device?: { id: string; code: string; name: string } | null;
	};

	const step = ref<'search' | 'scan' | 'details'>(
		props.initialMode === 'code' ? 'scan' : 'search'
	);
	const search = ref('');
	const code = ref('');
	const picked = ref<Picked>();
	const productName = ref('');
	const location = ref(props.locationId ?? '');
	// The location came from the product's default, not from the user.
	const presetLocation = ref(false);
	const quantity = ref('');
	const entry = useEntryUnit(
		() =>
			picked.value && {
				baseUnit: picked.value.unit,
				units: picked.value.units,
			},
		() => props.units
	);
	const { unitId } = entry;
	const expiresOn = ref<string | null>(null);
	// The date came from the product's shelf life (helper text).
	const suggested = ref(false);
	const note = ref('');
	/// Per base unit, also when a pack is received.
	const price = ref('');
	const priceInvalid = ref(false);
	const error = ref('');
	const quantityError = ref(false);
	const nameError = ref(false);
	const looking = ref(false);
	// The latest code lookup wins; typing on or leaving the step drops it.
	let lookupRun = 0;
	function cancelLookup() {
		lookupRun++;
		looking.value = false;
	}

	async function go(to: 'search' | 'scan' | 'details') {
		cancelLookup();
		error.value = '';
		step.value = to;
		await nextTick();
		content.value?.focusFirst();
	}

	function applyShelfLife(days: number | null | undefined) {
		if (suggested.value) expiresOn.value = null;
		suggested.value = false;
		if (days == null || expiresOn.value) return;
		const d = new Date();
		d.setDate(d.getDate() + days);
		expiresOn.value = todayIso(d);
		suggested.value = true;
	}
	/// The amount in base units.
	const count = computed(() => {
		const q = parseQuantity(quantity.value);
		return q === null ? null : entry.toBase(Number(q));
	});
	const lot = useLotEntry({
		spaceId: props.spaceId,
		product: () =>
			picked.value && {
				id: picked.value.productId,
				tracking: picked.value.tracking,
			},
		batches: () => props.batches,
		serials: () => props.serials,
		orders: () => props.orders,
		expiresOn,
		suggested,
		count: () => count.value,
		setCount: (n) => {
			unitId.value = '';
			quantity.value = String(n);
		},
	});
	const { setExpiresOn } = lot;

	/// Fills in the product's default location while none is chosen.
	async function presetDefault(what: Picked) {
		if (presetLocation.value) location.value = '';
		presetLocation.value = false;
		if (!props.minStock || !what.productId || location.value) return;
		const id = await defaultLocation(
			queryClient,
			props.spaceId,
			what.productId,
			props.locations
		);
		// Another item or a location was chosen meanwhile.
		if (picked.value?.productId !== what.productId || location.value)
			return;
		location.value = id;
		presetLocation.value = !!id;
	}

	function pick(
		what: Picked,
		shelfLifeDays?: number | null,
		codeUnitId?: string
	) {
		// Before the product changes: the date of its batch goes.
		lot.reset();
		// A device is one piece; another product does not keep that amount.
		if (what.tracking === 'serial') quantity.value ||= '1';
		else if (picked.value?.tracking === 'serial') quantity.value = '';
		picked.value = what;
		price.value = '';
		priceInvalid.value = false;
		unitId.value = codeUnitId ?? '';
		void presetDefault(what);
		productName.value = what.name;
		nameError.value = false;
		applyShelfLife(shelfLifeDays);
		void go('details');
	}

	type Suggestion = {
		name: string;
		manufacturer?: string | null;
		gtin: string;
		imageUrl?: string | null;
	};
	const pickSuggestion = (s: Suggestion) =>
		pick({
			kind: 'database',
			code: s.gtin,
			name: s.name,
			detail: s.manufacturer
				? t('stock.fromDatabaseBy', { manufacturer: s.manufacturer })
				: t('stock.fromDatabase'),
			imageUrl: s.imageUrl,
		});

	type Lookup = ResultOf<typeof lookupCodeQuery>['lookupCode'];
	/// Whether the code is only the serial number of a device: product codes win.
	/// The catalog may keep one with other leading zeros than it was scanned with.
	function onlyDevice({ device, product, unit }: Lookup, value: string) {
		if (!device || unit || product?.id !== device.product.id) return false;
		const bare = (code: string) => code.replace(/\s|^[\s0]+/g, '');
		return !product.codes.some((c) => bare(c) === bare(value));
	}
	/// A hand scanner sends Enter before any result is here: a serial number
	/// opens its device, everything else waits for the results.
	async function openDevice(text: string) {
		const run = lookupRun;
		const { devices } = await gql(devicesQuery, {
			spaceId: props.spaceId,
			codes: [text],
		}).catch(() => ({ devices: null }));
		const [device] = devices?.devices ?? [];
		if (device && run === lookupRun) emit('device', device.lot.id);
	}

	async function lookUp(value: string) {
		cancelLookup();
		const run = lookupRun;
		code.value = value;
		error.value = '';
		looking.value = true;
		try {
			const { lookupCode } = await gql(lookupCodeQuery, {
				spaceId: props.spaceId,
				code: value,
			});
			if (run !== lookupRun) return;
			const { device } = lookupCode;
			const also = device && {
				id: device.lot.id,
				code: device.lot.code,
				name: device.product.name,
			};
			if (device && onlyDevice(lookupCode, value)) {
				emit('device', device.lot.id);
			} else if (lookupCode.product) {
				const p = lookupCode.product;
				pick(
					{
						kind: 'catalog',
						productId: p.id,
						name: p.name,
						detail: t('stock.fromCatalog'),
						unit: p.baseUnit,
						units: p.units,
						imageUrl: p.imageUrl,
						tracking: p.tracking,
						device: also,
					},
					p.shelfLifeDays,
					lookupCode.unit?.id
				);
			} else if (lookupCode.existsInCatalog) {
				// The pack is booked as one, or the person learns that it is not.
				const { unit } = lookupCode;
				const pack =
					unit && !props.units
						? t('scan.existsUnit', {
								unit: unit.name,
								factor: formatQuantity(
									Number(unit.factor),
									'',
									locale.value
								).trim(),
							})
						: '';
				pick(
					{
						kind: 'hidden',
						device: also,
						code: value,
						name: t('scan.existsTitle'),
						detail: [t('scan.exists'), pack]
							.filter(Boolean)
							.join(' '),
						...(unit && {
							unit: t('catalog.unitBase'),
							units: [unit],
						}),
					},
					null,
					unit?.id
				);
			} else if (lookupCode.suggestion) {
				pickSuggestion(lookupCode.suggestion);
			} else {
				pick({
					kind: 'new',
					code: value,
					name: '',
					detail: t('stock.unknownCode', { code: value }),
				});
			}
		} catch (e) {
			if (run === lookupRun) error.value = errorText(e);
		} finally {
			if (run === lookupRun) looking.value = false;
		}
	}

	// The row chosen with the arrow keys or the mouse, by key: rows move while
	// results come in. Without one the first row is active.
	const chosen = ref('');
	// The search text the queries use, after a short typing pause.
	const term = ref('');
	let typing: ReturnType<typeof setTimeout> | undefined;
	watch(search, (value) => {
		chosen.value = '';
		cancelLookup();
		error.value = '';
		clearTimeout(typing);
		typing = setTimeout(() => (term.value = value.trim()), 250);
	});
	onBeforeUnmount(() => clearTimeout(typing));

	const catalog = useQuery({
		queryKey: computed(() => ['products', props.spaceId, term.value]),
		queryFn: () =>
			gql(productsQuery, { spaceId: props.spaceId, search: term.value }),
		enabled: computed(() => !!term.value),
	});
	const { data: totals } = useQuery({
		queryKey: computed(() => [
			'stock',
			props.spaceId,
			'totals',
			term.value,
		]),
		queryFn: () =>
			gql(stockTotalsQuery, {
				spaceId: props.spaceId,
				search: term.value,
			}),
		enabled: computed(() => !!term.value),
	});
	const database = useQuery({
		queryKey: computed(() => [
			'productDatabase',
			props.spaceId,
			term.value,
		]),
		queryFn: () =>
			gql(productDatabaseQuery, {
				spaceId: props.spaceId,
				search: term.value,
			}),
		enabled: computed(() => term.value.length >= 3),
		// Extra results only: a failure shows none.
		retry: false,
		staleTime: 5 * 60_000,
	});

	/// Those the catalog has, also with the devices that are not in stock.
	const devices = useQuery({
		queryKey: computed(() => [
			'stock',
			props.spaceId,
			'devices',
			term.value,
		]),
		queryFn: () =>
			gql(devicesQuery, {
				spaceId: props.spaceId,
				search: term.value,
				take: 5,
			}),
		enabled: computed(() => !!props.serials && term.value.length >= 2),
	});

	const asCode = computed(() => {
		const clean = search.value.replace(/\s+/g, '');
		return /^\d{8,14}$/.test(clean) ? clean : '';
	});

	function productLine(p: {
		id: string;
		category?: string | null;
		baseUnit: string;
	}) {
		const total = totals.value?.stockTotals.find(
			(s) => s.product.id === p.id
		);
		// Nothing while the totals load or failed, never a wrong "not in stock".
		const stock = !totals.value
			? undefined
			: total
				? t('stock.onHand', {
						quantity: formatQuantity(
							Number(total.quantity),
							p.baseUnit,
							locale.value
						),
					})
				: t('stock.notInStock');
		return [p.category, stock].filter(Boolean).join(', ');
	}

	type Row = {
		key: string;
		testId: string;
		label: string;
		detail: string;
		imageUrl?: string | null;
		icon?: typeof Plus;
		own?: boolean;
		run: () => void;
	};
	// Own products first, then the product database, then what always works.
	const groups = computed(() => {
		const text = search.value.trim();
		// Results of an older text are never shown for a newer one.
		const current = !!text && text === term.value;
		const own: Row[] = (
			current ? (catalog.data.value?.products ?? []) : []
		).map((p) => ({
			key: p.id,
			testId: 'product-option',
			own: true,
			label: p.name,
			detail: productLine(p),
			imageUrl: p.imageUrl,
			run: () =>
				pick(
					{
						kind: 'catalog',
						productId: p.id,
						name: p.name,
						detail: productLine(p),
						unit: p.baseUnit,
						units: p.units,
						imageUrl: p.imageUrl,
						tracking: p.tracking,
					},
					p.shelfLifeDays
				),
		}));
		const list = current ? devices.data.value?.devices : undefined;
		const found: Row[] = (list?.devices ?? []).map((d) => ({
			key: d.lot.id,
			testId: 'device-option',
			label: d.lot.code,
			detail: `${d.product.name}, ${whereText(d, props.spaceId, list!.spaces)}`,
			icon: Barcode,
			own: true,
			run: () => emit('device', d.lot.id),
		}));
		const known: Row[] = (
			current ? (database.data.value?.searchProductDatabase ?? []) : []
		).map((s) => ({
			key: s.wcpdProductId,
			testId: 'database-option',
			label: s.name,
			detail: [s.manufacturer, t('stock.notInCatalog')]
				.filter(Boolean)
				.join(', '),
			imageUrl: s.imageUrl,
			run: () => pickSuggestion(s),
		}));
		const actions: Row[] = [
			{
				key: 'new',
				testId: 'receive-new',
				label:
					text && !asCode.value
						? t('stock.createNamed', { name: text })
						: t('stock.create'),
				detail: t('stock.createText'),
				icon: Plus,
				run: () =>
					pick({
						kind: 'new',
						name: asCode.value ? '' : text,
						code: asCode.value || undefined,
						detail: t('stock.createdOnBook'),
					}),
			},
			{
				key: 'scan',
				testId: 'receive-scan',
				label: t('stock.scanCode'),
				detail: t('stock.scanText'),
				icon: ScanBarcode,
				run: () => void go('scan'),
			},
		];
		return [
			{ key: 'catalog', label: t('stock.groupCatalog'), rows: own },
			{ key: 'devices', label: t('devices.tab'), rows: found },
			{ key: 'database', label: t('stock.groupDatabase'), rows: known },
			{ key: 'actions', label: t('stock.groupActions'), rows: actions },
		].filter((g) => g.rows.length);
	});
	const rows = computed(() => groups.value.flatMap((g) => g.rows));
	const loading = computed(
		() =>
			!!search.value.trim() &&
			(search.value.trim() !== term.value ||
				catalog.isFetching.value ||
				devices.isFetching.value ||
				database.isFetching.value)
	);
	const nothing = computed(
		() =>
			!!term.value &&
			!loading.value &&
			!!catalog.data.value &&
			groups.value.length === 1
	);
	const active = computed(
		() => rows.value.find((r) => r.key === chosen.value) ?? rows.value[0]
	);

	const optionId = (row: Row | undefined) =>
		row ? `${listId}-${row.key}` : undefined;
	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const n = rows.value.length;
			const at = rows.value.findIndex((r) => r === active.value);
			const next =
				rows.value[(at + (event.key === 'ArrowDown' ? 1 : n - 1)) % n];
			chosen.value = next?.key ?? '';
			void nextTick(() =>
				document
					.getElementById(optionId(next) ?? '')
					?.scrollIntoView?.({ block: 'nearest' })
			);
		} else if (event.key === 'Enter') {
			event.preventDefault();
			// A typed or hand-scanned barcode: straight to what it is.
			if (asCode.value && !chosen.value) {
				void lookUp(asCode.value);
				return;
			}
			// While results load, a quick Enter only takes an own product: what
			// it would create may be about to appear.
			const row = active.value;
			if (chosen.value || !loading.value || row?.own) row?.run();
			else if (props.serials) void openDevice(search.value.trim());
		}
	}

	const changeable = computed(
		() => picked.value?.kind === 'database' || picked.value?.kind === 'new'
	);

	// Comma or dot, more than 0.
	function submit() {
		const q = parseQuantity(quantity.value);
		quantityError.value = q === null || Number(q) === 0;
		nameError.value = changeable.value && !productName.value.trim();
		priceInvalid.value =
			!!price.value.trim() && parsePrice(price.value) === null;
		const lotOk = lot.check();
		if (
			q === null ||
			quantityError.value ||
			nameError.value ||
			priceInvalid.value ||
			!lotOk
		)
			return;
		book.mutate(q);
	}

	const book = useMutation({
		mutationFn: (q: string) =>
			gql(bookMutation, {
				input: {
					movementId,
					spaceId: props.spaceId,
					type: 'receive',
					productId: picked.value?.productId,
					code: picked.value?.code,
					...(changeable.value && {
						productName: productName.value.trim(),
					}),
					locationId: location.value,
					quantity: q,
					...entry.input.value,
					...lot.input(),
					...(expiresOn.value && { expiresOn: expiresOn.value }),
					...(price.value.trim() && {
						unitPrice: parsePrice(price.value),
					}),
					...(note.value && { note: note.value }),
				},
			}),
		onSuccess: async ({ book }) => {
			// Without a batch by the person's choice there is nothing to tell.
			if (book.lotMissing && lot.tracking === 'none')
				toast({
					type: 'warn',
					title: t('lots.missingTitle'),
					description: t('lots.missingText', {
						name: picked.value?.name,
					}),
				});
			tellKept(book.keptSuppliers);
			await queryClient.invalidateQueries({ queryKey: ['lots'] });
			await queryClient.invalidateQueries({ queryKey: ['stock'] });
			await queryClient.invalidateQueries({ queryKey: ['movements'] });
			await queryClient.invalidateQueries({ queryKey: ['products'] });
			// A booking adds and drops automatic entries.
			await queryClient.invalidateQueries({ queryKey: ['shopping'] });
			emit('done');
		},
		onError: async (e) => (error.value = await lot.refuse(e)),
	});

	const unitSum = computed(() => {
		const q = parseQuantity(quantity.value);
		return entry.sum(q === null ? null : Number(q));
	});
	// What was refused belongs to the message.
	watch(error, (text) => {
		if (!text) lot.refused = lot.knownDate = '';
	});
	const locationItems = computed(() => [
		{ value: '', label: '–' },
		...props.locations.map((l) => ({
			value: l.id,
			label: locationLabel(l),
		})),
	]);
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<!-- At a fixed height, so the dialog does not jump while results come. -->
		<DialogContent
			ref="content"
			:title="
				step === 'scan' ? t('stock.scanCode') : t('stock.title.receive')
			"
			size="lg"
			class="ws-touch"
			position="top"
			scroll-behavior="inside"
			:classes="{ positioner: 'sm:pt-[10vh] sm:pb-[10vh]' }"
		>
			<template #header>
				<div
					v-if="step === 'search'"
					class="flex min-w-0 flex-1 items-center gap-2"
				>
					<Input
						v-model="search"
						class="min-w-0 flex-1"
						:leading-icon="Search"
						:placeholder="t('stock.searchPlaceholder')"
						:aria-label="t('stock.searchLabel')"
						role="combobox"
						aria-expanded="true"
						:aria-controls="listId"
						:aria-activedescendant="optionId(active)"
						autocomplete="off"
						data-testid="product-search"
						data-autofocus
						@keydown="onKeydown"
					/>
					<Button
						:leading-icon="ScanBarcode"
						:classes="{
							base: 'bg-accent text-on-accent hover:bg-accent hover:opacity-90 max-sm:hidden',
						}"
						data-testid="search-scan"
						@click="go('scan')"
						>{{ t('spaces.scan') }}</Button
					>
				</div>
				<div v-else class="flex min-w-0 flex-1 items-center gap-1">
					<IconButton
						:icon="ArrowLeft"
						:label="t('stock.backToSearch')"
						variant="text"
						data-testid="receive-back"
						:disabled="book.isPending.value"
						@click="go('search')"
					/>
					<span
						class="truncate font-semibold tracking-[-0.02em]"
						aria-hidden="true"
						>{{
							step === 'scan'
								? t('stock.scanCode')
								: t('stock.title.receive')
						}}</span
					>
				</div>
			</template>

			<LotError
				v-if="error"
				:entry="lot"
				:title="step === 'details' ? t('stock.bookFailed') : undefined"
				@solved="(left) => (error = left)"
				@without="submit"
				>{{ error }}</LotError
			>

			<div v-if="step === 'search'" class="-mx-2 flex flex-col gap-1">
				<Alert
					v-if="catalog.error.value && !loading"
					status="danger"
					class="mx-2"
					>{{ errorText(catalog.error.value) }}</Alert
				>
				<p v-if="!search.trim()" class="px-2.5 py-2 text-sm text-muted">
					{{ t('stock.searchHint') }}
				</p>
				<p
					v-else-if="nothing"
					class="px-2.5 py-2 text-sm text-muted"
					data-testid="search-none"
				>
					{{ t('stock.noMatchAnywhere', { name: search.trim() }) }}
				</p>
				<div
					:id="listId"
					role="listbox"
					:aria-label="t('stock.results')"
				>
					<div
						v-for="group in groups"
						:key="group.key"
						role="group"
						:aria-labelledby="`${listId}-g-${group.key}`"
						class="flex flex-col gap-0.5 pb-1.5"
					>
						<span
							:id="`${listId}-g-${group.key}`"
							class="px-2.5 pt-2.5 pb-1 font-mono text-[11px] tracking-label text-muted uppercase"
							>{{ group.label }}</span
						>
						<!-- The field keeps the focus and moves through the options. -->
						<div
							v-for="row in group.rows"
							:id="optionId(row)"
							:key="row.key"
							role="option"
							:aria-selected="row === active"
							class="flex min-h-14 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-1.5 text-sm"
							:class="{ 'bg-line': row === active }"
							:data-testid="row.testId"
							@mousemove="chosen = row.key"
							@mousedown.prevent
							@click="row.run()"
						>
							<span v-if="row.icon" class="ws-tile"
								><component
									:is="row.icon"
									class="size-5"
									aria-hidden="true"
							/></span>
							<ProductTile v-else :image-url="row.imageUrl" />
							<span class="flex min-w-0 flex-1 flex-col">
								<span class="font-semibold">{{
									row.label
								}}</span>
								<TabularNum
									class="text-[13px] text-muted"
									:text="row.detail"
								/>
							</span>
						</div>
					</div>
				</div>
				<Spinner
					v-if="loading || looking"
					size="sm"
					class="px-2.5 py-1"
					:label="t('stock.searching')"
				/>
			</div>

			<div v-else-if="step === 'scan'" class="flex flex-col gap-4">
				<BarcodeScanner @detected="lookUp" />
				<form
					class="flex items-end gap-2"
					@submit.prevent="code.trim() && lookUp(code)"
				>
					<Field :label="t('stock.code')" class="min-w-0 flex-1"
						><Input
							v-model="code"
							mono
							inputmode="numeric"
							data-testid="code"
							data-autofocus
					/></Field>
					<Button
						type="submit"
						variant="outline"
						:disabled="!code.trim()"
						data-testid="code-use"
						>{{ t('scan.use') }}</Button
					>
				</form>
			</div>

			<form
				v-else-if="picked"
				:id="formId"
				class="flex flex-col gap-4"
				novalidate
				@submit.prevent="submit"
			>
				<div v-if="changeable" class="flex items-start gap-3">
					<ProductTile
						v-if="picked.imageUrl"
						:image-url="picked.imageUrl"
						class="mt-6"
					/>
					<Field
						class="min-w-0 flex-1"
						:label="t('stock.name')"
						:helper-text="picked.detail"
						:error="nameError ? t('stock.nameMissing') : undefined"
						><Input
							v-model="productName"
							required
							data-testid="product-name"
							:data-autofocus="picked.name ? undefined : ''"
					/></Field>
				</div>
				<div
					v-else
					class="flex min-h-14 items-center gap-3 rounded-lg bg-line px-2.5 py-1.5 text-sm"
					data-testid="picked-product"
				>
					<ProductTile :image-url="picked.imageUrl" />
					<span class="flex min-w-0 flex-1 flex-col">
						<span class="font-semibold">{{ picked.name }}</span>
						<TabularNum
							class="text-[13px] text-muted"
							:text="picked.detail"
						/>
					</span>
					<Button
						variant="outline"
						size="sm"
						type="button"
						:disabled="book.isPending.value"
						@click="go('search')"
						>{{ t('stock.change') }}</Button
					>
				</div>
				<Alert
					v-if="picked.device"
					status="info"
					data-testid="also-device"
					>{{ t('devices.alsoCode', picked.device) }}
					<template #actions>
						<Button
							variant="outline"
							size="sm"
							type="button"
							data-testid="open-device"
							@click="emit('device', picked.device.id)"
							>{{ t('devices.open') }}</Button
						>
					</template></Alert
				>
				<div class="grid grid-cols-2 gap-3">
					<Field
						:label="t('stock.quantity')"
						:helper-text="unitSum || undefined"
						:error="
							quantityError
								? t('stock.quantityInvalid')
								: undefined
						"
					>
						<Input
							v-model="quantity"
							inputmode="decimal"
							required
							:suffix="
								entry.units.value.length
									? undefined
									: picked.unit
							"
							data-testid="quantity"
							:data-autofocus="picked.name ? '' : undefined"
						/>
					</Field>
					<Field
						v-if="entry.units.value.length"
						:label="t('stock.unit')"
					>
						<NativeSelect
							v-model="unitId"
							data-testid="quantity-unit"
							:items="entry.items.value"
						/>
					</Field>
					<Field
						:label="t('stock.location')"
						:class="{ 'col-span-2': entry.units.value.length }"
					>
						<NativeSelect
							v-model="location"
							data-testid="location"
							:items="locationItems"
							@update:model-value="presetLocation = false"
						/>
					</Field>
				</div>
				<LotFields :entry="lot" />
				<Field
					:label="t('stock.bestBefore')"
					:helper-text="
						lot.dateOf
							? t('lots.dateTaken', { code: lot.dateOf })
							: suggested && expiresOn
								? t('stock.shelfLifeHint')
								: undefined
					"
				>
					<DatePicker
						:model-value="expiresOn"
						:locale="locale"
						clearable
						@update:model-value="setExpiresOn"
					/>
				</Field>
				<PriceField
					v-if="prices"
					v-model="price"
					:unit="picked.unit ?? t('catalog.unitBase')"
					:invalid="priceInvalid"
				/>
				<Field :label="t('stock.note')" optional
					><Input v-model="note" data-testid="note"
				/></Field>
			</form>
			<template v-if="step === 'details'" #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="book.isPending.value"
					data-testid="book-submit"
					>{{ t('stock.book') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
