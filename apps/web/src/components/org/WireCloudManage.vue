<script setup lang="ts">
	import { useI18n } from 'vue-i18n';
	import { Link } from '@lucide/vue';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import { useSessionStore } from '../../stores/session';

	const { t } = useI18n();
	const session = useSessionStore();
</script>

<template>
	<Alert
		status="info"
		:title="t('wirecloud.managedTitle')"
		data-testid="wirecloud-managed"
	>
		{{ t('wirecloud.managedHint') }}
		<template v-if="session.instance?.wirecloudUrl" #actions>
			<Button as-child variant="outline" size="sm" :leading-icon="Link"
				><a :href="session.instance.wirecloudUrl">{{
					t('wirecloud.manage')
				}}</a></Button
			>
		</template>
	</Alert>
</template>
