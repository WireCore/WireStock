import { describe, expect, it } from 'vitest';
import { entryText } from './entry';

/// A field as React Native has it: it reports each change and each enter with its
/// whole text, in order, and takes a text of the app only when the app knows all
/// its changes. `js(false)`: the app stands still, events and timers pile up.
function device() {
	let now = 0;
	let native = '';
	let count = 0;
	let known = 0;
	let running = true;
	let shown = { value: '', text: '' };
	/// What the app believes the field has.
	let believed = '';
	let timer: { due: number; run: () => void } | undefined;
	const events: (() => void)[] = [];
	const entered: string[] = [];
	const written: string[] = [];
	const entry = entryText((next) => (shown = next), {
		now: () => now,
		set: (run, ms) => (timer = { due: now + ms, run }),
		clear: () => (timer = undefined),
	});
	/// A task of the app, with the write that follows its render.
	function task(run: () => void) {
		run();
		if (shown.value === believed) return;
		believed = shown.value;
		if (known !== count) return;
		native = believed;
		written.push(native);
	}
	/// `timerFirst`: the timer comes before the events that wait.
	function work(timerFirst = false) {
		if (!running) return;
		const tick = () => {
			if (!timer || timer.due > now) return;
			const { run } = timer;
			timer = undefined;
			task(run);
		};
		if (timerFirst) tick();
		while (events.length) task(events.shift()!);
		tick();
	}
	function put(text: string) {
		native = text;
		const at = ++count;
		events.push(() => {
			believed = text;
			known = at;
			entry.change(text);
		});
		work();
	}
	const field = {
		entry,
		entered,
		written,
		native: () => native,
		text: () => shown.text,
		put,
		/// Character by character.
		type: (text: string) => [...text].forEach((c) => put(native + c)),
		/// A whole text at once.
		commit: (text: string) => put(native + text),
		enter() {
			const text = native;
			events.push(() => {
				const taken = entry.submit(text);
				if (taken) entered.push(taken);
			});
			work();
		},
		wait(ms: number) {
			for (let i = 0; i < ms; i += 10) {
				now += 10;
				work();
			}
		},
		js(on: boolean, timerFirst = false) {
			running = on;
			work(timerFirst);
		},
	};
	return field;
}

describe('entryText', () => {
	it('a scanner without a pause, while the app stands still for over 2 s', () => {
		const f = device();
		const codes = ['SN-8001', 'SN-8002', 'SN-8003', 'SN-80031'];
		f.type('SN-8001');
		f.enter();
		f.type('SN');
		f.js(false);
		f.wait(2500);
		f.type('-8002');
		f.enter();
		f.type('SN-8');
		f.js(true);
		f.js(false);
		f.type('003');
		f.enter();
		f.wait(3000);
		// Nothing was written meanwhile.
		expect(f.written).toEqual([]);
		f.js(true, true);
		f.type('SN-80031');
		f.enter();
		expect(f.entered).toEqual(codes);
		f.wait(1000);
		expect(f.native()).toBe('');
	});

	it.each([0, 100, 1000])(
		'whole codes that begin like the last one, %i ms apart',
		(pause) => {
			const f = device();
			const codes = ['SN-1', 'SN-10', 'SN-100', 'SN-1', 'SN-1'];
			for (const code of codes) {
				f.commit(code);
				f.enter();
				f.wait(pause);
			}
			expect(f.entered).toEqual(codes);
		}
	);

	it.each([0, 290, 300, 310, 400, 590, 600, 1000])(
		'typed codes that begin alike, %i ms apart',
		(pause) => {
			const f = device();
			const codes = ['7', '77', 'SN-1', 'SN-1', 'SN-10', 'SN'];
			for (const code of codes) {
				f.type(code);
				f.enter();
				f.wait(pause);
			}
			expect(f.entered).toEqual(codes);
		}
	);

	it('words that are taken whole from the keyboard', () => {
		const f = device();
		for (const word of ['Milch', 'Milchreis']) {
			f.commit(word);
			f.enter();
			f.wait(1000);
		}
		expect(f.entered).toEqual(['Milch', 'Milchreis']);
	});

	it('a second enter on the same text is nothing, the same code again is', () => {
		const f = device();
		f.type('A1');
		f.enter();
		f.enter();
		expect(f.entered).toEqual(['A1']);
		f.type('A1');
		f.enter();
		expect(f.native()).toBe('A1A1');
		f.wait(1000);
		f.enter();
		expect(f.entered).toEqual(['A1', 'A1']);
	});

	it('the field that did not take the emptying is emptied later', () => {
		const f = device();
		f.type('A1');
		f.enter();
		f.wait(290);
		// The character is in the field, the app does not know yet.
		f.js(false);
		f.type('B');
		f.wait(10);
		f.js(true, true);
		expect(f.native()).toBe('A1B');
		expect(f.text()).toBe('B');
		f.type('2');
		f.enter();
		expect(f.entered).toEqual(['A1', 'B2']);
		f.wait(1000);
		expect(f.native()).toBe('');
	});

	it('what is typed behind the last one stands alone after a pause', () => {
		const f = device();
		f.type('A1');
		f.enter();
		f.type('B');
		f.wait(400);
		expect(f.native()).toBe('B');
		f.type('2');
		f.enter();
		expect(f.entered).toEqual(['A1', 'B2']);
	});

	it('a button takes what is new only', () => {
		const f = device();
		f.type('A1');
		expect(f.text()).toBe('A1');
		f.enter();
		expect(f.text()).toBe('');
		expect(f.entry.take()).toBe('');
		f.type('B2');
		expect(f.text()).toBe('B2');
		expect(f.entry.take()).toBe('B2');
		expect(f.entry.take()).toBe('');
		f.wait(1000);
		expect(f.native()).toBe('');
	});

	it('a button right after the field was written takes nothing twice', () => {
		const f = device();
		f.type('A1');
		f.enter();
		f.type('B2');
		f.wait(290);
		f.js(false);
		f.type('C');
		f.wait(10);
		// The write is refused, the button comes before the change is known.
		const { entry } = f;
		f.js(true, true);
		expect(f.text()).toBe('B2C');
		expect(entry.take()).toBe('B2C');
		f.type('D');
		expect(f.text()).toBe('D');
	});

	it('a text is given back once the field is idle', () => {
		const f = device();
		let ready = 0;
		f.type('X1');
		f.enter();
		f.type('A1');
		f.enter();
		f.entry.giveBack('A1', () => ready++);
		expect(f.native()).toBe('X1A1');
		// It counts already.
		expect(f.text()).toBe('A1');
		f.wait(1000);
		expect([f.native(), f.text(), ready]).toEqual(['A1', 'A1', 1]);
		f.type('2');
		f.enter();
		expect(f.entered).toEqual(['X1', 'A1', 'A12']);
	});

	it('not over the next one, and not when a button took it', () => {
		const f = device();
		f.type('A1');
		f.enter();
		f.entry.giveBack('A1');
		f.type('B2');
		f.enter();
		f.wait(1000);
		expect([f.native(), f.entered]).toEqual(['', ['A1', 'B2']]);
		f.entry.giveBack('A1');
		expect(f.entry.take()).toBe('A1');
		f.wait(1000);
		expect(f.native()).toBe('');
	});
});
