import { useSyncExternalStore } from 'react';
import { de } from './de';
import { en } from './en';

const dictionaries = { de, en };
export type Locale = keyof typeof dictionaries;
export type TextKey = keyof typeof de;

let locale: Locale = 'de';
const listeners = new Set<() => void>();

/// The account's language, else the device's; German otherwise.
export function pickLocale(
	account: string | null | undefined,
	device: string | null | undefined
): Locale {
	for (const tag of [account, device]) {
		const lang = tag?.slice(0, 2);
		if (lang === 'de' || lang === 'en') return lang;
	}
	return 'de';
}

export function setLocale(next: Locale): void {
	if (next === locale) return;
	locale = next;
	listeners.forEach((listener) => listener());
}

/// The text in the current language; `{name}` is replaced from `params`.
export function t(key: TextKey, params: Record<string, string> = {}): string {
	return dictionaries[locale][key].replace(
		/\{(\w+)\}/g,
		(_, name: string) => params[name] ?? `{${name}}`
	);
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/// The current language; re-renders the screen when it changes.
export function useLocale(): Locale {
	return useSyncExternalStore(subscribe, () => locale);
}
