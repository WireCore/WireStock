<script setup lang="ts">
	import { computed } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import type { LotEntry } from '../../lib/lotEntry';
	import { dayText } from '../../lib/lots';
	import ReturnButton from './ReturnButton.vue';

	/// Why a receipt was refused, with the way on.
	const props = defineProps<{ entry: LotEntry; title?: string }>();
	/// `solved`: the message is dealt with. `without`: book it so.
	const emit = defineEmits<{ solved: []; without: [] }>();
	const { t } = useI18n();
	const way = computed(() =>
		props.entry.knownDate
			? {
					testId: 'take-lot-date',
					label: t('lots.dateTake', {
						date: dayText(props.entry.knownDate),
					}),
					run: () => {
						props.entry.takeKnownDate();
						emit('solved');
					},
				}
			: props.entry.taken.length
				? {
						testId: 'drop-taken',
						label: t('devices.dropTaken', props.entry.taken.length),
						run: () => {
							props.entry.dropTaken();
							emit('solved');
						},
					}
				: props.entry.refused && props.entry.tracking !== 'none'
					? {
							testId: 'book-without',
							label: t(
								`lots.bookWithout.${props.entry.tracking}`
							),
							run: () => {
								props.entry.goWithout();
								emit('without');
							},
						}
					: undefined
	);
</script>

<template>
	<Alert status="danger" :title="title"
		><slot />
		<template v-if="way" #actions>
			<!-- What came back with its return is not received as well. -->
			<ReturnButton
				:issued="entry.issued"
				@returned="
					(a) => {
						entry.dropTaken([a.lot.code]);
						emit('solved');
					}
				"
			/>
			<Button
				variant="outline"
				size="sm"
				type="button"
				:data-testid="way.testId"
				@click="way.run"
				>{{ way.label }}</Button
			>
		</template></Alert
	>
</template>
