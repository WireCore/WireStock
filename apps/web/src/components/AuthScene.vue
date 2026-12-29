<script setup lang="ts">
	import { onBeforeUnmount, onMounted, ref } from 'vue';
	import { authStage } from '../lib/authStage';

	// Six roller conveyors deliver parcels into the logo, drawn around 0/0.
	const SECONDS = 9;
	// The start of each track within the cycle, so the parcels do not arrive
	// together; a track carries four parcels, evenly spread.
	const OFFSETS: [side: number, row: number, start: number][] = [
		[-1, 0, 0],
		[-1, -1, 4.05],
		[-1, 1, 4.95],
		[1, 0, 8.19],
		[1, -1, 7.2],
		[1, 1, 2.7],
	];
	const SIZES = [46, 36, 42, 32];
	const tracks = OFFSETS.map(([side, row, start]) => ({
		path: row
			? `M${side * 1000} ${row * 286}H${side * 165.1}L${side * 60} ${row * 103.9}`
			: `M${side * 1000} 0H${side * 120}`,
		// The outer conveyors bend towards the logo; the parcels turn with them.
		moves: row
			? `${side * 1000} ${row * 286};${side * 190.1} ${row * 286};${side * 152.6} ${row * 264.3};${side * 60} ${row * 103.9}`
			: `${side * 1000} 0;${side * 120} 0`,
		times: row ? '0;0.7738;0.8238;1' : '0;1',
		turn: side * row * 60,
		parcels: SIZES.map((size, i) => ({
			size,
			begin: `-${((start + (i * SECONDS) / SIZES.length) % SECONDS).toFixed(2)}s`,
			fill: i ? '#222B3D' : '#3A1C12',
			stroke: i ? '#7C8BA8' : '#FF6B3D',
		})),
	}));
	const hexagon = (r: number) => {
		const x = (r * Math.sqrt(3)) / 2;
		return `0,${-r} ${x},${-r / 2} ${x},${r / 2} 0,${r} ${-x},${r / 2} ${-x},${-r / 2}`;
	};

	// CSS cannot stop the parcels (SVG animation), so they are paused here.
	const svg = ref<SVGSVGElement>();
	const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)');
	function applyMotion() {
		if (calm?.matches) svg.value?.pauseAnimations?.();
		else svg.value?.unpauseAnimations?.();
	}
	onMounted(() => {
		applyMotion();
		calm?.addEventListener('change', applyMotion);
	});
	onBeforeUnmount(() => calm?.removeEventListener('change', applyMotion));
</script>

<template>
	<svg
		ref="svg"
		class="scene"
		:data-stage="authStage"
		viewBox="-1000 -1000 2000 2000"
		fill="none"
		aria-hidden="true"
		data-testid="auth-scene"
	>
		<g stroke-linejoin="round">
			<template v-for="track in tracks" :key="track.path">
				<path :d="track.path" stroke="#1B2333" stroke-width="70" />
				<path :d="track.path" stroke="#0B0E14" stroke-width="62" />
				<path
					class="rollers"
					:d="track.path"
					stroke-width="54"
					stroke-dasharray="5 15"
				/>
			</template>
		</g>
		<template v-for="track in tracks" :key="track.path">
			<g v-for="parcel in track.parcels" :key="parcel.size">
				<animateTransform
					attributeName="transform"
					type="translate"
					:values="track.moves"
					:keyTimes="track.times"
					:dur="`${SECONDS}s`"
					:begin="parcel.begin"
					repeatCount="indefinite"
				/>
				<g>
					<animateTransform
						v-if="track.turn"
						attributeName="transform"
						type="rotate"
						:values="`0;0;${track.turn};${track.turn}`"
						:keyTimes="track.times"
						:dur="`${SECONDS}s`"
						:begin="parcel.begin"
						repeatCount="indefinite"
					/>
					<rect
						:x="-parcel.size / 2"
						:y="-parcel.size / 2"
						:width="parcel.size"
						:height="parcel.size"
						rx="4"
						:fill="parcel.fill"
						:stroke="parcel.stroke"
						stroke-width="3.5"
					/>
					<path
						:d="`M${-parcel.size / 8} ${-parcel.size / 2}v${parcel.size}M${parcel.size / 8} ${-parcel.size / 2}v${parcel.size}`"
						:stroke="parcel.stroke"
						stroke-width="2.5"
					/>
				</g>
			</g>
		</template>
		<g stroke-linejoin="round">
			<polygon
				v-for="n in 2"
				:key="n"
				class="wave"
				:points="hexagon(200)"
				stroke="#FF6B3D"
				stroke-width="3"
				opacity="0"
			/>
			<polygon
				:points="hexagon(206)"
				fill="#10141D"
				stroke="#1D2430"
				stroke-width="10"
			>
				<!-- The rim lights up when parcels arrive. -->
				<animate
					attributeName="stroke"
					values="#FF6B3D;#1D2430;#1D2430;#FF6B3D;#1D2430;#1D2430;#FF6B3D;#1D2430;#1D2430;#FF6B3D"
					keyTimes="0;.06;.089;.09;.15;.199;.2;.28;.999;1"
					:dur="`${SECONDS}s`"
					repeatCount="indefinite"
				/>
			</polygon>
			<polygon
				:points="hexagon(184)"
				stroke="#263044"
				stroke-width="3"
				stroke-dasharray="3 13"
			/>
		</g>
		<!-- The logo (favicon.svg) without its outer rim. -->
		<g
			transform="scale(3.5) translate(-50 -56)"
			stroke="#FF6B3D"
			stroke-width="6"
		>
			<polygon
				points="50,15 85.5,35.5 85.5,76.5 50,97 14.5,76.5 14.5,35.5"
				fill="#0B0E14"
				stroke-linejoin="round"
			/>
			<path d="M31 56H69V72H31ZM50 56V72M41 56V40H59V56" />
		</g>
	</svg>
</template>

<style scoped>
	.scene {
		position: absolute;
		top: 40%;
		left: 50%;
		width: min(2000px, 222vh);
		max-width: none;
		height: min(2000px, 222vh);
		transform: translate(-50%, -50%);
	}
	.rollers {
		stroke: #222b3d;
		transition: stroke 0.6s;
	}
	[data-stage='busy'] .rollers {
		stroke: #7a3a26;
	}
	[data-stage='done'] .rollers {
		stroke: #ff6b3d;
	}
	@media (prefers-reduced-motion: no-preference) {
		[data-stage='done'] .wave {
			animation: wave 1.6s cubic-bezier(0.2, 0.6, 0.4, 1);
		}
		[data-stage='done'] .wave + .wave {
			animation-delay: 0.25s;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.rollers {
			transition: none;
		}
	}
	@keyframes wave {
		from {
			opacity: 0.9;
			transform: scale(1);
		}
		to {
			opacity: 0;
			transform: scale(3.4);
		}
	}
</style>
