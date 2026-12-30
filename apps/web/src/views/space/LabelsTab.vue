<script setup lang="ts">
	import { computed, inject, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { keepPreviousData, useQuery } from '@tanstack/vue-query';
	import QRCode from 'qrcode';
	import { Printer, Search } from '@lucide/vue';
	import {
		Alert,
		Button,
		Checkbox,
		Field,
		Input,
		NativeSelect,
		SegmentedControl,
		SegmentedControlItem,
	} from '@wirecore/wirelayer-vue';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { download } from '../../lib/imports';
	import {
		labelProductsQuery,
		labelsMutation,
		labelsPdf,
		MAX_LABELS,
		PER_SHEET,
		type LabelChoice,
		type LabelFormat,
		type LabelKind,
	} from '../../lib/labels';
	import { locationTree } from '../../lib/stock';
	import { spaceKey } from './context';

	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const given = (history.state as { labels?: LabelChoice } | null)?.labels;

	const format = ref<LabelFormat>('a4');
	const kind = ref<LabelKind>(given?.kind ?? 'location');
	const ticked = ref<Record<LabelKind, string[]>>({
		location: [],
		product: [],
		...(given && { [given.kind]: given.ids }),
	});

	const tree = computed(() => locationTree(space.locations.value));
	const search = ref('');
	const term = useDebounced(search);
	const {
		data: found,
		error: searchError,
		refetch,
	} = useQuery({
		queryKey: computed(() => ['products', space.id, 'labels', term.value]),
		queryFn: () =>
			gql(labelProductsQuery, {
				spaceId: space.id,
				search: term.value || null,
			}),
		enabled: () => kind.value === 'product',
		placeholderData: keepPreviousData,
	});
	const rows = computed(() =>
		kind.value === 'location'
			? tree.value.map(({ location: { id, name }, depth }) => ({
					id,
					name,
					depth,
				}))
			: (found.value?.products ?? []).map((p) => ({ ...p, depth: 0 }))
	);

	/// What is printed; a location deleted meanwhile is not.
	const ids = computed(() =>
		kind.value === 'product'
			? ticked.value.product
			: tree.value
					.map((n) => n.location.id)
					.filter((id) => ticked.value.location.includes(id))
	);
	/// A location ticks and unticks everything in it.
	function tick(id: string, on: boolean) {
		const at = tree.value.findIndex((n) => n.location.id === id);
		const all = [id];
		if (kind.value === 'location')
			for (const n of tree.value.slice(at + 1)) {
				if (n.depth <= tree.value.at(at)!.depth) break;
				all.push(n.location.id);
			}
		gone.value = 0;
		const rest = ticked.value[kind.value].filter((x) => !all.includes(x));
		ticked.value[kind.value] = on ? [...rest, ...all] : rest;
	}

	/// Products that were deleted or merged since they were ticked. The server
	/// does not say which ids it does not know, so after its NOT_FOUND this
	/// looks through the catalog and takes the missing ones out.
	const gone = ref(0);
	async function dropGone(asked: string[]): Promise<boolean> {
		const missing = new Set(asked);
		for (let skip = 0; missing.size; skip += 200) {
			const { products } = await gql(labelProductsQuery, {
				spaceId: space.id,
				skip,
			});
			for (const { id } of products) missing.delete(id);
			if (products.length < 200) break;
		}
		if (!missing.size) return false;
		ticked.value.product = ticked.value.product.filter(
			(id) => !missing.has(id)
		);
		gone.value = missing.size;
		void refetch();
		return true;
	}
	const isGone = (e: unknown) =>
		(e as { code?: string }).code === 'NOT_FOUND';

	const tooMany = computed(() => ids.value.length > MAX_LABELS);
	const first = computed(() => (format.value === 'a4' ? PER_SHEET : 1));
	// Making the labels for the preview also makes their codes, once.
	const { data: preview, error: previewError } = useQuery({
		queryKey: computed(() => [
			'labels',
			space.id,
			kind.value,
			first.value,
			ids.value,
		]),
		queryFn: async () => {
			const asked = { kind: kind.value, ids: ids.value };
			const { labels } = await gql(labelsMutation, {
				spaceId: space.id,
				...asked,
				first: first.value,
			}).catch(async (e: unknown) => {
				if (asked.kind === 'product' && isGone(e))
					await dropGone(asked.ids);
				throw e;
			});
			return Promise.all(
				labels.map(async (label) => ({
					...label,
					qr: await QRCode.toDataURL(label.url, {
						errorCorrectionLevel: 'M',
						margin: 0,
						width: 240,
					}),
				}))
			);
		},
		enabled: () => ids.value.length > 0 && !tooMany.value,
		placeholderData: keepPreviousData,
		retry: false,
	});
	const shown = computed(() => (ids.value.length ? preview.value : []) ?? []);

	const count = computed(() => {
		const labels = t('labels.count', ids.value.length);
		const sheets = Math.ceil(ids.value.length / PER_SHEET);
		return format.value === 'a4' && sheets
			? t('labels.onSheets', { labels, n: sheets }, sheets)
			: labels;
	});

	const busy = ref(false);
	const error = ref('');
	async function print() {
		busy.value = true;
		error.value = '';
		const asked = { kind: kind.value, ids: ids.value };
		try {
			const pdf = await labelsPdf(space.id, {
				...asked,
				format: format.value,
				locale: locale.value,
			});
			download(`${t('labels.tab')} ${space.name.value}.pdf`, pdf);
		} catch (e) {
			const dropped =
				asked.kind === 'product' &&
				isGone(e) &&
				(await dropGone(asked.ids).catch(() => false));
			if (!dropped) error.value = errorText(e);
		} finally {
			busy.value = false;
		}
	}
</script>

<template>
	<div
		class="ws-touch mt-3 grid grid-cols-1 items-start gap-7 lg:grid-cols-2"
	>
		<section class="flex min-w-0 flex-col gap-5">
			<h2 class="text-base font-semibold">{{ t('labels.title') }}</h2>
			<Field :label="t('labels.format')" class="max-w-[360px]">
				<NativeSelect
					v-model="format"
					data-testid="labels-format"
					:items="[
						{ value: 'a4', label: t('labels.a4') },
						{ value: 'roll62', label: t('labels.roll62') },
					]"
				/>
			</Field>
			<Field :label="t('labels.for')">
				<SegmentedControl v-model="kind" required>
					<SegmentedControlItem
						value="location"
						:label="t('locations.places')"
						class="max-sm:min-h-11"
						data-testid="labels-locations"
					/>
					<SegmentedControlItem
						value="product"
						:label="t('labels.products')"
						class="max-sm:min-h-11"
						data-testid="labels-products"
					/>
				</SegmentedControl>
			</Field>
			<h3 id="labels-list" class="-mb-3 text-sm font-medium">
				{{
					t(
						kind === 'location'
							? 'locations.places'
							: 'labels.products'
					)
				}}
			</h3>
			<Input
				v-if="kind === 'product'"
				v-model="search"
				type="search"
				:leading-icon="Search"
				:placeholder="t('catalog.search')"
				:aria-label="t('catalog.search')"
				data-testid="labels-search"
			/>
			<Alert v-if="searchError && kind === 'product'" status="danger">{{
				errorText(searchError)
			}}</Alert>
			<div
				role="group"
				aria-labelledby="labels-list"
				class="flex max-h-[28rem] flex-col overflow-y-auto"
				data-testid="labels-list"
			>
				<Checkbox
					v-for="row in rows"
					:key="row.id"
					:checked="ticked[kind].includes(row.id)"
					:classes="{
						base: 'min-h-10 shrink-0 items-center max-sm:min-h-11',
						label: 'min-w-0 wrap-anywhere',
					}"
					:style="{
						paddingInlineStart: `${4 + Math.min(row.depth, 8) * 24}px`,
					}"
					@update:checked="(on) => tick(row.id, on === true)"
					>{{ row.name }}</Checkbox
				>
				<p
					v-if="!rows.length && (kind === 'location' || found)"
					class="text-muted"
				>
					{{
						t(
							kind === 'location'
								? 'labels.noLocations'
								: 'stock.noMatch'
						)
					}}
				</p>
			</div>
			<p
				v-if="kind === 'product' && rows.length === 200"
				class="text-muted text-sm"
			>
				{{ t('labels.firstProducts') }}
			</p>
			<Alert v-if="tooMany" status="warn">{{
				t('errors.reasons.TOO_MANY_LABELS')
			}}</Alert>
			<Alert
				v-if="gone && kind === 'product'"
				status="warn"
				data-testid="labels-gone"
				>{{ t('labels.gone', gone) }}</Alert
			>
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<div class="flex flex-wrap items-center gap-3.5">
				<Button
					:leading-icon="Printer"
					:loading="busy"
					:disabled="busy || !ids.length || tooMany"
					data-testid="labels-print"
					@click="print"
					>{{ t('labels.print') }}</Button
				>
				<span
					class="text-muted text-sm"
					role="status"
					data-testid="labels-count"
					>{{ count }}</span
				>
				<Button
					v-if="ids.length"
					variant="text"
					size="sm"
					@click="ticked[kind] = []"
					>{{ t('bulk.clear') }}</Button
				>
			</div>
		</section>
		<section
			:aria-label="t('labels.preview')"
			class="bg-bg-2 min-w-0 rounded-[20px] p-4 sm:p-6"
		>
			<Alert v-if="previewError && ids.length" status="danger">{{
				errorText(previewError)
			}}</Alert>
			<p v-else-if="!shown.length" class="text-muted text-sm">
				{{ t('labels.nothing') }}
			</p>
			<!-- Paper: black on white in the dark mode too. -->
			<ul
				v-else
				class="grid bg-white text-[#0a0a0a] shadow-lg"
				:class="
					format === 'a4'
						? 'grid-cols-2 p-3 sm:p-5'
						: 'mx-auto max-w-80'
				"
				data-testid="labels-preview"
			>
				<li
					v-for="label in shown"
					:key="label.id"
					class="flex min-w-0 items-center gap-2 border border-dashed border-[#bdbdbd] p-2 sm:gap-3 sm:p-3"
				>
					<img
						:src="label.qr"
						:alt="t('labels.qrOf', { name: label.name })"
						class="size-12 shrink-0 sm:size-16"
					/>
					<div class="min-w-0">
						<div
							class="line-clamp-2 text-sm font-semibold wrap-anywhere sm:text-base sm:leading-5"
						>
							{{ label.name }}
						</div>
						<div class="mt-1 truncate text-[11px] text-[#555]">
							{{ label.detail }}
						</div>
					</div>
				</li>
				<li
					v-if="format === 'a4' && shown.length % 2"
					class="border border-dashed border-[#bdbdbd]"
					aria-hidden="true"
				/>
			</ul>
		</section>
	</div>
</template>
