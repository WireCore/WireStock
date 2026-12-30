<script setup lang="ts">
	import { computed } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { expiryState, relativeDays } from '@wirestock/client';
	import { bestBefore, lotLabel } from '../../lib/lots';
	import type { StockRow } from './types';

	const DAYS = 14;
	const props = defineProps<{
		rows: StockRow[];
		today: string;
		warnDays: number;
	}>();
	const { t, locale } = useI18n();

	// Calendar dates as UTC days, as in expiryState.
	const dayMs = 86_400_000;
	const daysFromToday = (iso: string) =>
		(Date.parse(iso.slice(0, 10)) - Date.parse(props.today)) / dayMs;
	const look = {
		expired: { bar: 'bg-danger', text: 'text-danger' },
		soon: { bar: 'bg-warn', text: 'text-warn' },
		ok: { bar: 'bg-line-strong', text: 'text-muted' },
	};

	// Expired items and those of the next 14 days, soonest first.
	const items = computed(() =>
		props.rows
			.flatMap((row) => {
				const expiresOn = bestBefore(row);
				return expiresOn && daysFromToday(expiresOn) <= DAYS
					? [{ row, expiresOn }]
					: [];
			})
			.map(({ row, expiresOn }) => {
				const days = daysFromToday(expiresOn);
				const state = expiryState(
					expiresOn,
					props.today,
					props.warnDays
				)!;
				return {
					row,
					days,
					look: look[state],
					// Expired items get a dot, not a bar.
					width: days < 0 ? undefined : `${(days / DAYS) * 100}%`,
					text: relativeDays(
						expiresOn,
						props.today,
						locale.value === 'de' ? 'de' : 'en'
					),
				};
			})
			.sort((a, b) => a.days - b.days)
	);
	const ticks = computed(() =>
		[0, 4, 8, 12].map((day) => {
			const label = day
				? new Intl.DateTimeFormat(locale.value, {
						day: '2-digit',
						month: '2-digit',
						timeZone: 'UTC',
					}).format(new Date(Date.parse(props.today) + day * dayMs))
				: t('stock.today');
			return {
				day,
				label,
				// In a monospaced font a label is `length` ch wide: the last
				// one stays inside on a phone.
				left: `min(${(day / DAYS) * 100}%, calc(100% - ${label.length}ch))`,
			};
		})
	);
</script>

<template>
	<section
		v-if="items.length"
		:aria-label="t('stock.expiring')"
		class="flex flex-col gap-3.5 border-b border-line pb-7"
	>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<h2 class="text-base font-semibold tracking-tight">
				{{ t('stock.expiring') }}
			</h2>
			<span class="text-sm text-muted">{{
				t('stock.nextDays', { days: DAYS })
			}}</span>
		</div>
		<div
			class="grid items-center gap-x-4 gap-y-2.5"
			style="grid-template-columns: minmax(6rem, 8.5rem) minmax(0, 1fr)"
		>
			<span></span>
			<div
				class="relative h-4 font-mono text-[11px] leading-4 text-muted"
				aria-hidden="true"
				data-testid="timeline-axis"
			>
				<!-- Four dates do not fit side by side on a phone. -->
				<span
					v-for="tick in ticks"
					:key="tick.day"
					class="absolute"
					:class="{ 'max-sm:hidden': tick.day === 8 }"
					:style="{ left: tick.left }"
					>{{ tick.label }}</span
				>
			</div>
			<div
				v-for="item in items"
				:key="item.row.id"
				class="contents"
				data-testid="timeline-item"
			>
				<span class="truncate font-medium"
					>{{ item.row.product.name
					}}<span
						v-if="lotLabel(item.row)"
						class="block truncate text-[13px] font-normal text-muted"
						>{{ lotLabel(item.row) }}</span
					></span
				>
				<!-- The bar never shrinks, so it stays to scale; a long one wraps the text below. -->
				<div class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
					<span
						class="h-2.5 max-w-full min-w-2.5 shrink-0 rounded-full"
						:class="item.look.bar"
						:style="{ width: item.width }"
						data-testid="timeline-bar"
					></span>
					<span
						class="text-sm whitespace-nowrap"
						:class="item.look.text"
						>{{ item.text }}</span
					>
				</div>
			</div>
		</div>
	</section>
</template>
