<script setup lang="ts">
	import { computed, nextTick, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { ScanBarcode } from '@lucide/vue';
	import { Alert, Button, Field, Input } from '@wirecore/wirelayer-vue';
	import BarcodeScanner from '../scan/BarcodeScanner.vue';
	import { MAX_SERIALS, sameCode, splitCodes } from '../../lib/devices';

	/// One field for each device. Fields are filled by typing, pasting several
	/// numbers or scanning one after the other.
	const props = defineProps<{
		/// How many devices there are.
		count: number;
		/// Numbers that are in stock already.
		taken?: string[];
		/// A field may stay empty.
		optional?: boolean;
		/// The amount is not the person's to change.
		fixed?: boolean;
	}>();
	/// The person has as many as they entered.
	const emit = defineEmits<{ fit: [count: number] }>();
	const codes = defineModel<string[]>({ required: true });
	const { t } = useI18n();

	const root = ref<HTMLElement>();
	const scanning = ref(false);
	const heard = ref('');
	const filled = computed(() => codes.value.filter((c) => c.trim()).length);
	/// Never fewer than what was typed: a smaller amount hides no number.
	const last = computed(() => codes.value.findLastIndex((c) => c.trim()) + 1);
	const fields = computed(() =>
		Math.min(Math.max(props.count, last.value), MAX_SERIALS)
	);
	const at = (i: number) => codes.value.at(i) ?? '';
	/// The list with this field changed.
	const changed = (i: number, code: string, list = codes.value) =>
		Array.from({ length: Math.max(list.length, i + 1) }, (_, n) =>
			n === i ? code : (list.at(n) ?? '')
		);
	const twice = (i: number) =>
		!!at(i).trim() &&
		codes.value.some((c, n) => n !== i && sameCode(c, at(i)));
	const isTaken = (i: number) =>
		!!at(i).trim() && !!props.taken?.some((c) => sameCode(c, at(i)));
	const problem = (i: number) =>
		twice(i)
			? t('devices.twice')
			: isTaken(i)
				? t('devices.taken')
				: at(i).trim().length > 64 && splitCodes(at(i)).length < 2
					? t('devices.tooLong')
					: undefined;

	/// The first field without a number, from `from` on, then from the start.
	function free(from: number, list = codes.value) {
		for (let n = 0; n < fields.value; n++) {
			const i = (from + n) % fields.value;
			if (!list.at(i)?.trim()) return i;
		}
		return -1;
	}
	async function focus(i: number) {
		await nextTick();
		root.value
			?.querySelector<HTMLInputElement>(`[data-serial="${i}"]`)
			?.focus();
	}
	/// Puts the numbers into the free fields and goes on to the next one; more
	/// than there are fields for stay on the screen as too many. All at once:
	/// the model has the new list only after the parent took it.
	function put(added: string[], from = 0, list = codes.value) {
		for (const code of added) {
			const i = free(from, list);
			list = i >= 0 ? changed(i, code, list) : [...list, code];
		}
		codes.value = list;
		return free(from, list);
	}
	function onPaste(event: ClipboardEvent, i: number) {
		const list = splitCodes(event.clipboardData?.getData('text') ?? '');
		if (list.length < 2) return;
		event.preventDefault();
		void focus(Math.max(put(list, i, changed(i, '')), 0));
	}
	/// Several typed into one field get one each.
	function onBlur(i: number) {
		const list = splitCodes(at(i));
		if (list.length > 1) put(list, i, changed(i, ''));
	}
	/// Hand scanners end with Enter: on to the next one, it never books.
	function onEnter(i: number) {
		const list = splitCodes(at(i));
		const next = list.length > 1 ? put(list, i, changed(i, '')) : free(i);
		if (next >= 0) void focus(next);
	}
	function onScan(text: string) {
		const known = (code: string) =>
			codes.value.some((c) => sameCode(c, code));
		const fresh = splitCodes(text).filter((code) => !known(code));
		put(fresh);
		heard.value = fresh.length
			? t('devices.scanned', { code: fresh.join(', ') })
			: t('devices.scannedTwice', { code: text });
	}
</script>

<template>
	<div ref="root" class="flex flex-col gap-3" data-testid="serials">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<span class="text-sm" role="status" data-testid="serials-count">{{
				t('devices.filled', { n: filled, all: count })
			}}</span>
			<Button
				type="button"
				variant="outline"
				size="sm"
				:leading-icon="ScanBarcode"
				:aria-expanded="scanning"
				data-testid="serials-scan"
				@click="scanning = !scanning"
				>{{
					t(scanning ? 'devices.scanClose' : 'devices.scan')
				}}</Button
			>
		</div>
		<template v-if="scanning">
			<BarcodeScanner @detected="onScan" />
			<p class="text-[13px] text-muted" aria-live="polite">
				{{ heard || t('devices.scanHint') }}
			</p>
		</template>
		<div
			class="-mx-1 grid max-h-80 grid-cols-1 gap-3 overflow-y-auto px-1 pb-1 sm:grid-cols-2"
		>
			<Field
				v-for="(_, i) in fields"
				:key="i"
				:label="t('devices.nth', { n: i + 1 })"
				:error="problem(i)"
			>
				<Input
					:model-value="at(i)"
					:required="!optional"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					:data-serial="i"
					data-testid="serial"
					@update:model-value="
						(v) => (codes = changed(i, String(v ?? '')))
					"
					@paste="(e: ClipboardEvent) => onPaste(e, i)"
					@blur="onBlur(i)"
					@keydown.enter.prevent="onEnter(i)"
				/>
			</Field>
		</div>
		<p class="text-[13px] text-muted">
			{{ t('devices.hint', { max: MAX_SERIALS }) }}
		</p>
		<Alert v-if="filled > count" status="warn" data-testid="serials-more"
			>{{ t('devices.more', { n: filled, all: count }) }}
			<template v-if="!fixed" #actions>
				<Button
					type="button"
					variant="outline"
					size="sm"
					data-testid="serials-fit"
					@click="emit('fit', filled)"
					>{{ t('devices.fit', { n: filled }) }}</Button
				>
			</template></Alert
		>
	</div>
</template>
