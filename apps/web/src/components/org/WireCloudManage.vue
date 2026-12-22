<script setup lang="ts">
	import { useI18n } from 'vue-i18n';
	import { useSessionStore } from '../../stores/session';

	const { t } = useI18n();
	const session = useSessionStore();
</script>

<template>
	<p data-testid="wirecloud-managed">
		{{ t('wirecloud.managedHint') }}
		<a
			v-if="session.instance?.wirecloudUrl"
			:href="session.instance.wirecloudUrl"
			class="text-primary underline"
			>{{ t('wirecloud.manage') }}</a
		>
	</p>
</template>
