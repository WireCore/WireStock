import { useEffect, useState } from 'react';

/// Without an event for so long the field is idle.
const IDLE_MS = 300;
/// A timer that comes later than this waited for the app, and so may events.
const SLACK_MS = 100;

const phone = {
	now: () => Date.now(),
	set: (run: () => void, ms: number): unknown => setTimeout(run, ms),
	clear: (timer: unknown) => clearTimeout(timer as number),
};

/// What is typed into a field that takes one entry after the other on enter. A hand
/// scanner types faster than the app answers, and a text the app writes meanwhile is
/// not taken by the field. So nothing is written during a burst: what was entered
/// stays in the field and is cut off from the texts that follow. The field is emptied
/// once it is idle. `show` gets what the field has to have, and what of it is new.
export function entryText(
	show: (field: { value: string; text: string }) => void,
	clock: typeof phone = phone
) {
	/// The text of the field, and its beginning that was entered already.
	let value = '';
	let used = '';
	/// The entered beginning before the app wrote, until it is certain that the
	/// field took the new text.
	let before: string | undefined;
	/// To be put into the field again once it is idle.
	let back: { text: string; then?: () => void } | undefined;
	let timer: unknown;

	const rest = () => value.slice(used.length);
	const text = () => rest() || back?.text || '';
	const tell = () => show({ value, text: text() });

	function wait() {
		clock.clear(timer);
		const due = clock.now() + IDLE_MS;
		timer = clock.set(
			() => (clock.now() - due > SLACK_MS ? wait() : idle()),
			IDLE_MS
		);
	}

	function idle() {
		// A refused text would have been reported by now.
		before = undefined;
		const next = text();
		const then = rest() ? undefined : back?.then;
		back = undefined;
		if (next !== value) {
			before = used;
			value = next;
			wait();
		}
		used = '';
		tell();
		then?.();
	}

	/// What the field reports. `again`: also without a new character.
	function read(now: string, again: boolean) {
		if (
			before &&
			now.startsWith(before) &&
			(again || now.length > before.length)
		) {
			// The field did not take what the app wrote.
			const all = before + used;
			used = now.startsWith(all) ? all : before;
		} else if (!now.startsWith(used)) used = '';
		before = undefined;
		value = now;
	}

	function take(): string {
		const entry = text();
		used = value;
		back = undefined;
		wait();
		tell();
		return entry;
	}

	return {
		change: (now: string) => {
			read(now, false);
			if (rest()) back = undefined;
			wait();
			tell();
		},
		/// The enter with the text of its event; gives the entry, '' without a new one.
		submit: (now: string): string => {
			read(now, true);
			if (rest()) return take();
			wait();
			tell();
			return '';
		},
		/// The entry for a button.
		take,
		/// Puts an entry back, unless the next one is being typed already. `then`:
		/// it stands in the field.
		giveBack: (entry: string, then?: () => void) => {
			if (rest()) return;
			back = { text: entry, then };
			wait();
			tell();
		},
		stop: () => clock.clear(timer),
	};
}

/// `entryText` for a field: `value` is for the field alone, `text` is what was not
/// entered yet.
export function useEntry() {
	const [field, show] = useState({ value: '', text: '' });
	const [entry] = useState(() => entryText(show));
	useEffect(() => entry.stop, [entry]);
	return { ...field, ...entry };
}
