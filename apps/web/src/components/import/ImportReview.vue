<script setup lang="ts">
	import { computed, nextTick, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Download } from '@lucide/vue';
	import { formatQuantity } from '@wirestock/client';
	import {
		Alert,
		Badge,
		Button,
		Checkbox,
		Menu,
		NativeSelect,
		Pagination,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import { lotText } from '../../lib/lots';
	import { priceText } from '../../lib/prices';
	import TabularNum from '../TabularNum.vue';
	import {
		PAGE,
		problemText,
		type Mode,
		type ReviewRow,
	} from '../../lib/imports';
	import { vTableRoles } from '../../lib/tableRoles';

	const props = defineProps<{
		rows: ReviewRow[];
		/// New products the plan still allows; null: no limit.
		productsLeft: number | null;
		/// Why the prices of the file are left out.
		pricesIgnored: 'RIGHT' | 'MODULE' | null;
		/// The stock is another one than when the overview was made, or other
		/// lines count.
		outdated?: 'stock' | 'lines';
		busy: boolean;
		/// The names of custom fields by `custom:<id>`.
		names: ReadonlyMap<string, string>;
	}>();
	const emit = defineEmits<{
		back: [];
		start: [];
		errors: [];
		choose: [lines: number[], mode: Mode];
		/// The other devices of a place stay, or go.
		stay: [group: number, on: boolean];
	}>();
	const { t, locale } = useI18n();
	// "Start" is below up to 50 lines, the warning above them.
	const warning = ref<HTMLElement>();
	watch(
		() => props.outdated,
		async (now) => {
			if (!now) return;
			await nextTick();
			warning.value?.focus();
			warning.value?.scrollIntoView({ block: 'center' });
		}
	);

	const of = (action: string) =>
		props.rows.filter((r) => r.action === action);
	const taken = (action: string) =>
		of(action).filter((r) => r.mode !== 'skip').length;
	const errors = computed(() => of('error').length);
	const count = computed(() => taken('create') + taken('update'));

	const filter = ref('');
	const page = ref(1);
	const filters = computed(() => [
		{ value: '', label: t('import.all', { n: plain(props.rows.length) }) },
		{
			value: 'create',
			label: t('import.filterCreate', { n: plain(of('create').length) }),
		},
		{
			value: 'update',
			label: t('import.filterUpdate', { n: plain(of('update').length) }),
		},
		{
			value: 'error',
			label: t('import.filterError', { n: plain(errors.value) }),
		},
	]);
	const shown = computed(() =>
		filter.value ? of(filter.value) : props.rows
	);
	watch(filter, () => (page.value = 1));
	/// The shown lines, on all pages, that have a choice.
	const open = computed(() => shown.value.filter((r) => r.open));
	const modes = (['add', 'set', 'skip'] as const).map((value) => ({
		value,
		label: t(`import.modes.${value}`),
	}));
	/// A line without a quantity is taken over or not.
	const choices = (r: ReviewRow) =>
		r.quantity == null
			? [
					{ value: 'add', label: t('import.modes.apply') },
					{ value: 'skip', label: t('import.modes.skip') },
				]
			: modes;
	function chooseAll(mode: string) {
		emit(
			'choose',
			// A line without a quantity has nothing to set.
			open.value
				.filter((r) => mode !== 'set' || r.quantity != null)
				.map((r) => r.line),
			mode as Mode
		);
	}

	const columns = computed<DataTableColumn<ReviewRow>[]>(() => [
		{
			id: 'line',
			header: t('import.line'),
			cellClass: 'text-muted max-sm:hidden!',
		},
		{
			id: 'item',
			header: t('import.item'),
			cellClass: 'max-sm:col-span-2 sm:min-w-40 wrap-anywhere',
		},
		{
			id: 'place',
			header: t('import.place'),
			cellClass: (r) =>
				r.locationPath
					? 'max-sm:col-span-2 sm:min-w-40 wrap-anywhere'
					: 'max-sm:hidden!',
		},
		{
			id: 'change',
			header: t('import.change'),
			cellClass: (r) =>
				r.now === null ? 'max-sm:hidden!' : 'max-sm:col-span-2',
		},
		{
			id: 'action',
			header: t('import.action'),
			cellClass: (r) =>
				r.action === 'error'
					? 'max-sm:col-span-2 wrap-anywhere'
					: 'max-sm:self-center',
		},
		{
			id: 'choice',
			header: t('import.choice'),
			cellClass: (r) =>
				!r.open
					? 'max-sm:hidden!'
					: r.action === 'error'
						? 'max-sm:col-span-2'
						: '',
		},
	]);
	// On phones a line is a card, its state and choice side by side at the end.
	const cards = {
		table: 'max-sm:block max-sm:[&>tbody]:block',
		head: 'max-sm:sr-only',
		row: 'max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)] max-sm:py-2 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1',
	};
	const rowId = (r: ReviewRow) => String(r.line);
	const nameOf = (r: ReviewRow) =>
		r.productName ?? r.row.name ?? r.row.code ?? '–';
	const quantity = (n: number, r: ReviewRow) =>
		formatQuantity(n, r.baseUnit ?? r.row.unit ?? '', locale.value).trim();
	const plain = (n: number) => formatQuantity(n, '', locale.value).trim();
	const dateText = (iso: string) =>
		new Intl.DateTimeFormat(locale.value, {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			timeZone: 'UTC',
		}).format(new Date(iso));
	const state = (r: ReviewRow) =>
		r.action !== 'error' && r.mode === 'skip'
			? 'skip'
			: r.unchanged && r.mode !== 'set'
				? 'unchanged'
				: r.action;
	/// A count is no purchase: its price only starts one.
	const priceKept = (r: ReviewRow) =>
		r.mode === 'set' &&
		r.price != null &&
		!r.startsPrice &&
		Number(r.price) !== Number(r.averagePrice);
	const perUnit = (price: string, r: ReviewRow) =>
		priceText(price, r.baseUnit ?? r.row.unit ?? '');
	const priceOf = (r: ReviewRow) =>
		r.price == null || r.mode === 'skip' || r.kept.includes('price')
			? ''
			: r.mode === 'add'
				? t('import.price', { price: perUnit(r.price, r) })
				: r.startsPrice
					? t('import.startPrice', { price: perUnit(r.price, r) })
					: '';
	const keptOf = (r: ReviewRow) => [
		...r.kept,
		...(priceKept(r) && !r.kept.includes('price') ? ['price'] : []),
	];
	/// There can be 200.
	const SHOWN = 5;
	const unfolded = ref(new Set<number>());
	const namesOf = (r: ReviewRow) => {
		const all = r.leftover!.serials;
		return unfolded.value.has(r.line) ? all : all.slice(0, SHOWN);
	};
	const VARIANTS: Record<string, 'success' | 'info' | 'danger'> = {
		create: 'success',
		update: 'info',
		error: 'danger',
	};
</script>

<template>
	<section v-table-roles class="flex min-w-0 flex-col gap-6">
		<h2 class="sr-only">{{ t('import.check') }}</h2>
		<dl class="flex flex-wrap gap-x-12 gap-y-3" data-testid="import-counts">
			<div
				v-for="[label, n] in [
					['willCreate', taken('create')],
					['willUpdate', taken('update')],
					['withErrors', errors],
				] as const"
				:key="label"
			>
				<dt class="text-[13px] text-muted">
					{{ t(`import.${label}`) }}
				</dt>
				<dd class="text-[28px]/9 font-semibold tracking-[-0.03em]">
					{{ plain(n) }}
				</dd>
			</div>
		</dl>
		<div
			ref="warning"
			role="status"
			tabindex="-1"
			class="outline-none empty:hidden"
		>
			<Alert
				v-if="outdated"
				status="warn"
				:title="
					t(
						outdated === 'stock'
							? 'import.changedTitle'
							: 'import.linesTitle'
					)
				"
				data-testid="import-changed"
				>{{
					t(
						outdated === 'stock'
							? 'import.changedText'
							: 'import.linesText'
					)
				}}</Alert
			>
		</div>
		<Alert
			v-if="rows.some((r) => r.reason === 'LIMIT')"
			status="warn"
			:title="t('import.limitTitle')"
			>{{ t('import.limitText', productsLeft ?? 0) }}</Alert
		>
		<Alert
			v-if="pricesIgnored"
			status="info"
			:title="t('import.pricesTitle')"
			data-testid="import-prices"
			>{{ t(`import.pricesIgnored.${pricesIgnored}`) }}</Alert
		>
		<Alert
			v-if="errors"
			status="warn"
			:title="t('import.errorsTitle', errors)"
			>{{ t('import.errorsText') }}
			<template #actions>
				<Button
					variant="outline"
					size="sm"
					:leading-icon="Download"
					data-testid="import-errors"
					@click="emit('errors')"
					>{{ t('import.errorsCsv') }}</Button
				>
			</template>
		</Alert>
		<div class="flex flex-wrap items-center gap-3">
			<NativeSelect
				v-model="filter"
				class="w-60 max-sm:w-full"
				:aria-label="t('import.filter')"
				:items="filters"
				data-testid="import-filter"
			/>
			<Menu
				:items="modes"
				:classes="{ content: 'max-sm:[&_[role=menuitem]]:h-11' }"
				@select="chooseAll"
			>
				<Button
					variant="outline"
					:disabled="!open.length"
					data-testid="import-all"
					>{{
						t(
							'import.forAll',
							{ n: plain(open.length) },
							open.length
						)
					}}</Button
				>
			</Menu>
		</div>
		<DataTable
			:data="shown.slice((page - 1) * PAGE, page * PAGE)"
			:columns="columns"
			:caption="t('import.caption')"
			:get-row-id="rowId"
			:empty-text="t('import.none')"
			:classes="cards"
		>
			<template #cell-line="{ row }"
				><span class="ws-num">{{ row.line }}</span></template
			>
			<template #cell-item="{ row }">
				<span class="flex flex-col">
					<span class="font-semibold">{{ nameOf(row) }}</span>
					<span class="text-[13px] text-muted sm:hidden">{{
						t('import.lineOf', { n: row.line })
					}}</span>
					<span v-if="row.batch" class="text-[13px] text-muted">{{
						lotText({ code: row.batch, kind: 'batch' })
					}}</span>
					<span
						v-if="row.tracking"
						class="text-[13px] text-muted"
						data-testid="import-tracking"
						>{{ t(`import.tracking.${row.tracking}`) }}</span
					>
					<span v-if="priceOf(row)" class="text-[13px] text-muted">{{
						priceOf(row)
					}}</span>
					<span
						v-if="keptOf(row).length"
						class="text-[13px] text-muted"
						data-testid="import-kept"
						>{{
							t('import.kept', {
								fields: keptOf(row)
									.map(
										(f) =>
											names.get(f) ??
											t(
												f.startsWith('custom:')
													? 'customFields.deletedField'
													: `import.fields.${f}`
											)
									)
									.join(', '),
							})
						}}</span
					>
				</span>
			</template>
			<template #cell-place="{ row }">
				<span class="flex flex-col items-start">
					<span>{{ row.locationPath ?? '–' }}</span>
					<span
						v-if="row.newLocation"
						class="text-[13px] text-muted"
						>{{ t('import.newPlace') }}</span
					>
					<TabularNum
						v-if="row.expiresOn"
						class="text-[13px] text-muted"
						:text="
							t('import.until', { date: dateText(row.expiresOn) })
						"
					/>
					<TabularNum
						v-if="row.openedOn"
						class="text-[13px] text-muted"
						:text="
							t('import.opened', { date: dateText(row.openedOn) })
						"
					/>
				</span>
			</template>
			<template #cell-change="{ row }">
				<span
					v-if="row.now !== null && row.after !== null"
					class="flex flex-col"
				>
					<span data-testid="import-change"
						><span class="sr-only">{{
							`${t('import.from')} `
						}}</span
						><TabularNum
							class="text-muted"
							:text="plain(row.now)" /><span aria-hidden="true">
							→ </span
						><span class="sr-only">{{ ` ${t('import.to')} ` }}</span
						><TabularNum
							class="font-semibold"
							:text="quantity(row.after, row)"
					/></span>
					<span
						v-if="row.otherStock"
						class="text-[13px] text-muted"
						>{{
							t(
								row.batch || row.devicesHere != null
									? 'import.otherLoose'
									: 'import.other',
								{
									quantity: quantity(
										Number(row.otherStock),
										row
									),
								}
							)
						}}</span
					>
					<span
						v-if="row.leftover"
						class="flex max-w-80 flex-col items-start text-[13px]"
						data-testid="import-leftover"
					>
						<Checkbox
							:checked="row.leftover.out"
							:classes="{ base: 'max-sm:min-h-11' }"
							@update:checked="
								(on) =>
									emit(
										'stay',
										row.leftover!.group,
										on !== true
									)
							"
							>{{
								t(
									'import.leftover',
									{ n: plain(row.leftover.serials.length) },
									row.leftover.serials.length
								)
							}}</Checkbox
						>
						<span class="text-muted wrap-anywhere">{{
							t(
								row.leftover.out
									? 'import.goes'
									: 'import.remains',
								{ names: namesOf(row).join(', ') }
							)
						}}</span>
						<Button
							v-if="
								namesOf(row).length <
								row.leftover.serials.length
							"
							variant="text"
							size="sm"
							@click="unfolded.add(row.line)"
							>{{
								t('history.moreLots', {
									n: row.leftover.serials.length - SHOWN,
								})
							}}</Button
						>
						<span
							v-if="
								row.leftover.total > row.leftover.serials.length
							"
							class="text-muted"
							>{{
								t('import.leftoverCut', {
									n: plain(
										row.leftover.total -
											row.leftover.serials.length
									),
								})
							}}</span
						>
					</span>
				</span>
				<template v-else>–</template>
			</template>
			<template #cell-action="{ row }">
				<span v-if="row.action === 'error'" class="text-danger">{{
					problemText(row, row.row, names)
				}}</span>
				<Badge v-else :variant="VARIANTS[state(row)] ?? 'outline'">{{
					t(`import.actions.${state(row)}`)
				}}</Badge>
			</template>
			<template #cell-choice="{ row }">
				<NativeSelect
					v-if="row.open"
					:model-value="row.mode"
					:items="choices(row)"
					class="min-w-44"
					:aria-label="t('import.choiceOf', { n: row.line })"
					data-testid="import-mode"
					@update:model-value="
						(v) => emit('choose', [row.line], v as Mode)
					"
				/>
			</template>
		</DataTable>
		<Pagination
			v-model:page="page"
			:count="shown.length"
			:page-size="PAGE"
			variant="auto"
			show-summary
			hide-single-page
			:classes="{ trigger: 'max-sm:size-11' }"
		/>
		<div class="flex flex-wrap items-center gap-2">
			<Button
				:disabled="!count || busy"
				data-testid="import-start"
				@click="emit('start')"
				>{{
					busy
						? t('import.checking')
						: t(
								outdated === 'stock'
									? 'import.startChanged'
									: 'import.start',
								{ n: plain(count) },
								count
							)
				}}</Button
			>
			<Button variant="outline" :disabled="busy" @click="emit('back')">{{
				t('import.back')
			}}</Button>
		</div>
	</section>
</template>
