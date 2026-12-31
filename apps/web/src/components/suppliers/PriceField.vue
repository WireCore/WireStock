<script setup lang="ts">
	import { computed } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Field, Input } from '@wirecore/wirelayer-vue';
	import { parsePrice, priceText } from '../../lib/prices';

	/// A net price per base unit as it is typed; `parsePrice` reads it.
	const props = defineProps<{
		unit: string;
		/// What was typed is no price.
		invalid?: boolean;
		required?: boolean;
	}>();
	const text = defineModel<string>({ required: true });
	const { t } = useI18n();
	/// How it is read: "1.234" is no thousand.
	const read = computed(() => {
		const price = parsePrice(text.value);
		return price === null ? undefined : priceText(price, props.unit);
	});
</script>

<template>
	<Field
		:label="t('suppliers.price')"
		:optional="!required"
		:helper-text="read ?? t('suppliers.priceHint')"
		:error="invalid ? t('suppliers.priceInvalid') : undefined"
		><Input
			v-model="text"
			:required="required"
			inputmode="decimal"
			autocomplete="off"
			:suffix="`€ / ${unit}`"
			data-testid="price"
	/></Field>
</template>
