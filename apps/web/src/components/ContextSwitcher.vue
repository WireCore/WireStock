<script setup lang="ts">
	import { computed, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useQuery } from '@tanstack/vue-query';
	import { Field, NativeSelect } from '@wirecore/wirelayer-vue';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import { useContextStore } from '../stores/context';

	const { t } = useI18n();
	const context = useContextStore();
	const { data } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});

	const memberships = computed(() =>
		(data.value?.me.organizations ?? []).map((m) => ({
			id: m.organization.id,
			name: m.organization.name,
			role: m.role,
		}))
	);
	watch(data, (value) => {
		if (value) context.restore(value.me.id, memberships.value);
	});

	const items = computed(() => [
		{ value: 'personal', label: t('context.personal') },
		...memberships.value.map((o) => ({
			value: `org:${o.id}`,
			label: o.name,
		})),
	]);
	const selected = computed(() =>
		context.current.kind === 'personal'
			? 'personal'
			: `org:${context.current.id}`
	);

	function choose(value: string) {
		const org = memberships.value.find((o) => `org:${o.id}` === value);
		context.select(
			org ? { kind: 'organization', ...org } : { kind: 'personal' }
		);
	}
</script>

<template>
	<Field :label="t('context.label')">
		<NativeSelect
			:model-value="selected"
			:items="items"
			@update:model-value="choose"
		/>
	</Field>
</template>
