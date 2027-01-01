import { describe, expect, it } from 'vitest';
import { entryText } from './entry';

/// Plays what the field reports, `>` for enter. Gives what was entered, and what
/// is in the field at the end.
function play(...events: string[]) {
	const entry = entryText();
	const entered: string[] = [];
	let text = '';
	for (const event of events)
		if (event.startsWith('>')) {
			entered.push(entry.submit(event.slice(1), 0));
			text = '';
		} else text = entry.change(event, 0);
	return [entered, text];
}

describe('entryText', () => {
	it('takes the text of the enter, not what was reported before', () => {
		expect(play('S', 'SN-', '>SN-6001')).toEqual([['SN-6001'], '']);
		expect(play('>SN-6001')).toEqual([['SN-6001'], '']);
	});

	it('what is reported late belongs to the one before', () => {
		expect(
			play('S', 'SN-', '>SN-6001', 'SN-6', 'SN-60', 'SN-6001', 'S', 'SN')
		).toEqual([['SN-6001'], 'SN']);
		expect(play('>SN-6001', 'S', 'SN-6001', 'S')).toEqual([
			['SN-6001'],
			'S',
		]);
	});

	it('the next characters before the field is empty are not joined', () => {
		expect(play('A1', '>A1', 'A1A', 'A1A2', 'A2')).toEqual([['A1'], 'A2']);
		expect(play('A1', '>A1', 'A1A', 'A1A2', '>A1A2', 'A1A2A')).toEqual([
			['A1', 'A2'],
			'A',
		]);
		// Nothing of the second one was reported.
		expect(play('A1', '>A1', '>A1A2', 'A1A', 'A1A2', 'A')).toEqual([
			['A1', 'A2'],
			'A',
		]);
	});

	it('emptied in between: the next one may begin like the last', () => {
		expect(
			play('1', '12', '>12', '1', '12', '123', '>123', '1', '12')
		).toEqual([['12', '123'], '12']);
		expect(play('7', '>7', '7', '>7', '77')).toEqual([['7', '7'], '7']);
	});

	it('two enters on one text are one', () => {
		expect(play('A1', '>A1', '>A1')).toEqual([['A1', ''], '']);
	});

	it('a text that was put back counts as it stands', () => {
		const entry = entryText();
		entry.change('A1', 0);
		entry.submit('A1', 0);
		entry.set('A1');
		expect(entry.change('A12', 0)).toBe('A12');
		entry.set('A1');
		expect(entry.submit('A1', 0)).toBe('A1');
		expect(entry.change('A', 0)).toBe('A');
	});

	it('later on a pasted text that begins like the last one is whole', () => {
		const entry = entryText();
		entry.change('A1', 0);
		entry.submit('A1', 0);
		expect(entry.change('A12', 5000)).toBe('A12');
	});
});
