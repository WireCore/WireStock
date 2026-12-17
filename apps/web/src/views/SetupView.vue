<script setup lang="ts">
	import { useI18n } from 'vue-i18n';
	import AuthForm from '../components/AuthForm.vue';
	import AuthLayout from '../components/AuthLayout.vue';

	const { t } = useI18n();
</script>

<template>
	<AuthLayout
		:title="t('auth.setupTitle')"
		:subtitle="t('auth.setupSubtitle')"
	>
		<AuthForm kind="setup" />
	</AuthLayout>
</template>
