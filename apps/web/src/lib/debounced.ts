import { onBeforeUnmount, ref, watch, type Ref } from 'vue';

/// The trimmed text after a short typing pause, for searches on the server.
export function useDebounced(text: Ref<string>) {
	const term = ref(text.value.trim());
	let typing: ReturnType<typeof setTimeout> | undefined;
	watch(text, (value) => {
		clearTimeout(typing);
		typing = setTimeout(() => (term.value = value.trim()), 250);
	});
	onBeforeUnmount(() => clearTimeout(typing));
	return term;
}
