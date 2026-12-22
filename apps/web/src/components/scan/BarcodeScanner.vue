<script setup lang="ts">
	import { onBeforeUnmount, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { CameraOff } from '@lucide/vue';
	import { detectBarcode } from '../../lib/barcode';

	const emit = defineEmits<{ detected: [code: string] }>();
	const { t } = useI18n();

	const video = ref<HTMLVideoElement>();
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
		// No camera API or insecure context: the code is typed instead.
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
		// Unmounted while the permission prompt was open: release the camera.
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

	onBeforeUnmount(stop);
	void start();
</script>

<template>
	<div
		v-if="failed"
		class="flex h-47 shrink-0 flex-col items-center justify-center gap-2.5 rounded-xl bg-bg-2 p-5 text-center"
		role="status"
		data-testid="scan-no-camera"
	>
		<CameraOff class="size-6 text-muted" aria-hidden="true" />
		<strong class="font-semibold">{{ t('scan.noCameraTitle') }}</strong>
		<span class="text-sm text-muted">{{ t('scan.noCamera') }}</span>
	</div>
	<video
		v-else
		ref="video"
		class="h-47 w-full shrink-0 rounded-xl bg-black object-cover"
		:aria-label="t('scan.camera')"
		playsinline
		autoplay
		muted
		data-testid="scan-video"
	/>
</template>
