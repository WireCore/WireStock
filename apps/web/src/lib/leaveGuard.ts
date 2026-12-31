import { onUnmounted } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router';
import { confirm } from '@wirecore/wirelayer-vue';

/// Asks before the page is left or reloaded while something would be lost. The
/// result asks the same where the input goes without a change of the page.
export function useLeaveGuard(
	losing: () => boolean,
	question: () => Parameters<typeof confirm>[0]
) {
	const warn = (event: BeforeUnloadEvent) => {
		if (losing()) event.preventDefault();
	};
	window.addEventListener('beforeunload', warn);
	onUnmounted(() => window.removeEventListener('beforeunload', warn));
	const leave = () => !losing() || confirm(question());
	onBeforeRouteLeave(leave);
	// The same page for another id is built anew, its input is lost as well.
	onBeforeRouteUpdate((to, from) => to.path === from.path || leave());
	return leave;
}
