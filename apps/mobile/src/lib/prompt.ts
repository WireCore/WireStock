import { useSyncExternalStore } from 'react';

/// A question shown as a bottom drawer instead of an OS alert.
export type Prompt = { kind: 'reminders' } | { kind: 'unsent'; count: number };

let open: { prompt: Prompt; resolve: (yes: boolean) => void } | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/// Shows the drawer: true when the person goes ahead ("Erlauben", "Trotzdem
/// abmelden"), false for the other button or when it is closed. A newer
/// question closes an open one with false.
export function ask(prompt: Prompt): Promise<boolean> {
	open?.resolve(false);
	return new Promise((resolve) => {
		open = { prompt, resolve };
		emit();
	});
}

/// The answer to the open question, if any.
export function answer(yes: boolean): void {
	const current = open;
	open = null;
	emit();
	current?.resolve(yes);
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/// The open question; re-renders when it changes.
export function usePrompt(): Prompt | null {
	return useSyncExternalStore(subscribe, () => open?.prompt ?? null);
}
