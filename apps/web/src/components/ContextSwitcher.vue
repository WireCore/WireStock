<script setup lang="ts">
	import { computed, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRouter } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import {
		NativeSelect,
		SegmentedControl,
		SegmentedControlItem,
	} from '@wirecore/wirelayer-vue';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import { useContextStore } from '../stores/context';

	const { t } = useI18n();
	const router = useRouter();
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
		// The open space belongs to the other context: back to the start page.
		void router.push({ name: 'home' });
	}
</script>

<template>
	<!-- More than three entries do not fit the header: a select instead. -->
	<SegmentedControl
		v-if="items.length <= 3"
		:label="t('context.label')"
		:model-value="selected"
		@update:model-value="(v) => v && choose(v)"
	>
		<SegmentedControlItem
			v-for="item in items"
			:key="item.value"
			:value="item.value"
			:title="item.label"
			><span class="block max-w-36 truncate">{{
				item.label
			}}</span></SegmentedControlItem
		>
	</SegmentedControl>
	<div v-else class="w-56">
		<NativeSelect
			:aria-label="t('context.label')"
			:model-value="selected"
			:items="items"
			@update:model-value="choose"
		/>
	</div>
</template>
