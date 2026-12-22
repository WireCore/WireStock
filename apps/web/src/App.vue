<template>
	<RouterView />
	<Toaster />
</template>

<script setup lang="ts">
	import { RouterView } from 'vue-router';
	import { Toaster } from '@wirecore/wirelayer-vue';
</script>
