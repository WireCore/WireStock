<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { ScanBarcode, Search } from '@lucide/vue';
	import { Alert, Button, Input, Spinner } from '@wirecore/wirelayer-vue';
	import BarcodeScanner from '../scan/BarcodeScanner.vue';
	import {
		devicesQuery,
		isText,
		sameCode,
		splitCodes,
		type DeviceRow,
	} from '../../lib/devices';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import ReturnButton from './ReturnButton.vue';

	/// Finds devices of a list by their number, typed or scanned. A number that
	/// is not in the list is looked up, so the person learns where it is.
	const props = defineProps<{
		spaceId: string;
		productId: string;
		/// The devices of the list.
		here: { id: string; code: string }[];
		/// Where a device goes that comes back.
		returnTo?: string;
	}>();
	const emit = defineEmits<{
		found: [lotId: string];
		returned: [device: DeviceRow, locationId: string];
	}>();
	/// The text, to narrow the list down.
	const search = defineModel<string>({ required: true });
	const { t } = useI18n();

	type Other = { code: string; text: string; device?: DeviceRow };
	const others = ref<Other[]>([]);
	const looking = ref(0);
	const scanning = ref(false);
	const heard = ref('');

	const drop = (code: string) =>
		(others.value = others.value.filter((o) => !sameCode(o.code, code)));
	async function look(code: string) {
		const known = props.here.find((d) => sameCode(d.code, code));
		if (known) {
			heard.value = t('devices.found', { code: known.code });
			drop(code);
			emit('found', known.id);
			return;
		}
		looking.value++;
		try {
			const { devices } = await gql(devicesQuery, {
				spaceId: props.spaceId,
				productId: props.productId,
				codes: [code],
			});
			const [device] = devices.devices;
			drop(code);
			others.value.push({
				code: device?.lot.code ?? code,
				device,
				text: device
					? isText(device, props.spaceId, devices.spaces)
					: t('devices.unknown', { code }),
			});
		} catch (e) {
			drop(code);
			others.value.push({ code, text: `${code}: ${errorText(e)}` });
		} finally {
			looking.value--;
		}
	}
	/// Hand scanners end with Enter: it finds, it never books.
	function onEnter() {
		const codes = splitCodes(search.value);
		search.value = '';
		for (const code of codes) void look(code);
	}
	function onScan(text: string) {
		for (const code of splitCodes(text)) void look(code);
	}
</script>

<template>
	<div class="flex flex-col gap-3">
		<div class="flex items-center gap-2">
			<Input
				v-model="search"
				type="search"
				class="min-w-0 flex-1"
				:leading-icon="Search"
				:placeholder="t('devices.search')"
				:aria-label="t('devices.search')"
				autocomplete="off"
				data-testid="find-device"
				@keydown.enter.prevent="onEnter"
			/>
			<Button
				type="button"
				variant="outline"
				:leading-icon="ScanBarcode"
				:aria-expanded="scanning"
				data-testid="find-scan"
				@click="scanning = !scanning"
				>{{
					t(scanning ? 'devices.scanClose' : 'devices.scan')
				}}</Button
			>
		</div>
		<BarcodeScanner v-if="scanning" @detected="onScan" />
		<p
			class="text-[13px] text-muted"
			:class="{ 'sr-only': !scanning }"
			aria-live="polite"
		>
			{{ heard }}
		</p>
		<Spinner v-if="looking" size="sm" :label="t('stock.searching')" />
		<Alert
			v-for="other in others"
			:key="other.code"
			status="warn"
			:classes="{ actions: 'shrink' }"
			data-testid="device-other"
			>{{ other.text }}
			<template #actions>
				<ReturnButton
					v-if="other.device?.assignment"
					:issued="[other.device.assignment]"
					:location-id="returnTo"
					@returned="
						(_, locationId) => {
							drop(other.code);
							emit('returned', other.device!, locationId);
						}
					"
				/>
				<slot
					v-if="other.device"
					name="other"
					:device="other.device"
					:done="() => drop(other.code)"
				/>
				<Button
					type="button"
					variant="text"
					size="sm"
					data-testid="device-other-drop"
					@click="drop(other.code)"
					>{{ t('devices.dismiss') }}</Button
				>
			</template></Alert
		>
	</div>
</template>
