import { onUnmounted } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { confirm } from '@wirecore/wirelayer-vue';

/// Asks before the page is left or reloaded while something would be lost.
export function useLeaveGuard(
	losing: () => boolean,
	question: () => Parameters<typeof confirm>[0]
) {
	const warn = (event: BeforeUnloadEvent) => {
		if (losing()) event.preventDefault();
	};
	window.addEventListener('beforeunload', warn);
	onUnmounted(() => window.removeEventListener('beforeunload', warn));
	onBeforeRouteLeave(() => !losing() || confirm(question()));
}
