<script setup lang="ts">
	import { computed } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRouter } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { Avatar, Menu } from '@wirecore/wirelayer-vue';
	import { gql } from '../../lib/graphql';
	import { meDocument } from '../../lib/me';
	import { useSessionStore } from '../../stores/session';

	const { t } = useI18n();
	const router = useRouter();
	const session = useSessionStore();
	const { data } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	const name = computed(() => data.value?.me.name ?? '');

	const items = computed(() => [
		{
			value: 'settings',
			label: t('app.settings'),
			to: { name: 'settings' },
		},
		{ value: 'signOut', label: t('app.signOut') },
	]);

	async function select(value: string) {
		if (value !== 'signOut') return;
		await session.signOut();
		await router.push({ name: 'login' });
	}
</script>

<template>
	<Menu
		:items="items"
		:link-as="RouterLink"
		placement="bottom-end"
		@select="select"
	>
		<Avatar
			as="button"
			size="sm"
			variant="solid"
			:name="name"
			:src="data?.me.image ?? undefined"
			:aria-label="t('app.account', { name })"
		/>
	</Menu>
</template>
