import { ref } from 'vue';

/// What the picture beside the sign-in forms shows: the conveyors glow while
/// `busy`, the logo sends out a wave when `done`.
export const authStage = ref<'idle' | 'busy' | 'done'>('idle');

/// Shows the wave for a moment before the page changes; not where the picture
/// is hidden (small screens) or motion is unwanted.
export async function showSignedIn(): Promise<void> {
	authStage.value = 'done';
	const visible = window.matchMedia?.(
		'(min-width: 64rem) and (prefers-reduced-motion: no-preference)'
	).matches;
	if (visible) await new Promise((resolve) => setTimeout(resolve, 600));
}
