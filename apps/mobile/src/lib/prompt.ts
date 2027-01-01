import { useSyncExternalStore } from 'react';

/// A question shown as a bottom drawer instead of an OS alert.
export type Prompt =
	| { kind: 'reminders' }
	| { kind: 'unsent'; count: number }
	/// Removing the offline copy of a space with waiting bookings.
	| { kind: 'removeCopy'; count: number }
	/// Leaving the scan mode with lines: true throws them away.
	| { kind: 'scanList'; count: number }
	/// Signing out, which deletes them.
	| { kind: 'scanLost'; count: number }
	| { kind: 'receiptLost'; count: number };

/// true: go ahead, false: the other button, null: closed without an answer.
export type Answer = boolean | null;

let open: { prompt: Prompt; resolve: (answer: Answer) => void } | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/// Shows the drawer: true when the person goes ahead ("Erlauben", "Trotzdem
/// abmelden"), false for the other button, null when it is closed (X, back,
/// outside). A newer question closes an open one with null.
export function ask(prompt: Prompt): Promise<Answer> {
	open?.resolve(null);
	return new Promise((resolve) => {
		open = { prompt, resolve };
		emit();
	});
}

/// The answer to the open question, if any.
export function answer(reply: Answer): void {
	const current = open;
	open = null;
	emit();
	current?.resolve(reply);
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/// The open question; re-renders when it changes.
export function usePrompt(): Prompt | null {
	return useSyncExternalStore(subscribe, () => open?.prompt ?? null);
}
