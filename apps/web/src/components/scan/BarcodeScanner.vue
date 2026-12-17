<script setup lang="ts">
	import { onBeforeUnmount, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Alert, Button, Field, Input } from '@wirecore/wirelayer-vue';
	import { detectBarcode } from '../../lib/barcode';

	const emit = defineEmits<{ detected: [code: string]; close: [] }>();
	const { t } = useI18n();

	const video = ref<HTMLVideoElement>();
	const manual = ref('');
	const failed = ref(false);
	let stream: MediaStream | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	let busy = false;
	let closed = false;
	// Each distinct code is reported once per open scanner.
	const seen = new Set<string>();

	function report(code: string) {
		if (seen.has(code)) return;
		seen.add(code);
		emit('detected', code);
	}

	function stop() {
		closed = true;
		clearInterval(timer);
		stream?.getTracks().forEach((track) => track.stop());
		stream = undefined;
	}

	async function scan() {
		if (busy || !video.value) return;
		busy = true;
		try {
			const code = await detectBarcode(video.value);
			if (code) report(code);
		} catch {
			// a frame that cannot be read is skipped
		} finally {
			busy = false;
		}
	}

	async function start() {
		// No camera API or insecure context: fall back to typing.
		if (!navigator.mediaDevices?.getUserMedia) {
			failed.value = true;
			return;
		}
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: 'environment' },
			});
		} catch {
			failed.value = true;
			return;
		}
		// Closed while the permission prompt was open: release the camera.
		if (closed) {
			stream.getTracks().forEach((track) => track.stop());
			stream = undefined;
			return;
		}
		if (video.value) {
			video.value.srcObject = stream;
		}
		timer = setInterval(() => void scan(), 200);
	}

	function close() {
		stop();
		emit('close');
	}

	onBeforeUnmount(stop);
	void start();
</script>

<template>
	<div class="flex flex-col gap-2 rounded border p-2">
		<Alert v-if="failed" status="info">{{ t('scan.noCamera') }}</Alert>
		<video
			v-else
			ref="video"
			class="w-full rounded"
			playsinline
			autoplay
			muted
			data-testid="scan-video"
		/>
		<form class="flex items-end gap-2" @submit.prevent="report(manual)">
			<Field :label="t('scan.manual')"
				><Input v-model="manual" data-testid="scan-manual"
			/></Field>
			<Button type="submit" :disabled="!manual">{{
				t('scan.use')
			}}</Button>
		</form>
		<Button
			type="button"
			variant="secondary"
			data-testid="scan-close"
			@click="close"
			>{{ t('scan.close') }}</Button
		>
	</div>
</template>
