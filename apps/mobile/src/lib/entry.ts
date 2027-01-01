import { useState } from 'react';

/// So long what the field reports can still contain the entry before.
const LATE_MS = 2000;

/// What is typed into a field that takes one entry after the other on enter. A hand
/// scanner types faster than the app answers: changes may be reported after the
/// enter, and the next characters may stand behind an entry that is not cleared yet.
/// So an entry is the text of the enter itself, and it is cut off from what comes
/// behind it. `now` is for tests.
export function entryText(lateMs = LATE_MS) {
	/// Of the entry that is being typed.
	let text = '';
	/// What stood in the field at the last enter, and how much of it was reported.
	let sent: { raw: string; told: number; until: number } | undefined;

	const last = (now: number) =>
		sent && now < sent.until ? sent : (sent = undefined);
	const behind = (raw: string, now: number) => {
		const before = last(now)?.raw;
		return before !== undefined &&
			raw.length > before.length &&
			raw.startsWith(before)
			? raw.slice(before.length)
			: undefined;
	};

	return {
		text: () => text,
		/// The field was given this text by the app.
		set(next: string) {
			text = next;
			sent = undefined;
		},
		/// A reported change; gives what belongs to the next entry.
		change(raw: string, now = Date.now()): string {
			const rest = behind(raw, now);
			if (rest !== undefined) text = rest;
			else if (
				sent &&
				raw.length > sent.told &&
				sent.raw.startsWith(raw)
			) {
				sent.told = raw.length;
				text = '';
			} else {
				sent = undefined;
				text = raw;
			}
			return text;
		},
		/// The enter with the text of its event; gives the entry, '' for a second
		/// enter on the same text.
		submit(raw: string, now = Date.now()): string {
			if (last(now)?.raw === raw) return '';
			const entry = behind(raw, now) ?? raw;
			const told = entry.startsWith(text) ? text.length : 0;
			sent = {
				raw,
				told: raw.length - entry.length + told,
				until: now + lateMs,
			};
			text = '';
			return entry;
		},
	};
}

/// `entryText` with the state of the field.
export function useEntry() {
	const [entry] = useState(() => entryText());
	const [text, setText] = useState('');
	return {
		text,
		set: (next: string) => {
			entry.set(next);
			setText(next);
		},
		change: (raw: string) => setText(entry.change(raw)),
		/// Takes the entry and empties the field.
		submit: (raw: string) => {
			const taken = entry.submit(raw);
			setText('');
			return taken;
		},
		/// Gives an entry back, unless the next one is being typed already.
		giveBack: (taken: string): boolean => {
			if (entry.text()) return false;
			entry.set(taken);
			setText(taken);
			return true;
		},
	};
}
