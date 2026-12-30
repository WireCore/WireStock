import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import { i18n } from '../../i18n';
import ExpiryTimeline from './ExpiryTimeline.vue';
import type { StockRow } from './types';

const row = (id: string, name: string, expiresOn: string | null): StockRow => ({
	id,
	expiresOn,
	quantity: '1',
	needsReview: false,
	updatedAt: '2026-12-17T10:00:00Z',
	product: { id: `p${id}`, name, baseUnit: 'Stück' },
	location: { id: 'l1', name: 'Fridge' },
});

// Name and relative text of a timeline row.
const itemText = (item: { findAll: (s: string) => { text: () => string }[] }) =>
	item
		.findAll('span')
		.map((s) => s.text())
		.filter(Boolean)
		.join(' ');

function mountTimeline(rows: StockRow[], warnDays = 3) {
	return mount(ExpiryTimeline, {
		props: { rows, today: '2026-12-22', warnDays },
		global: { plugins: [i18n] },
	});
}

it('the timeline shows the next 14 days and the expired items in date order', () => {
	const wrapper = mountTimeline([
		row('1', 'Butter', '2026-12-29'),
		row('2', 'Salmon', '2026-12-20'),
		row('3', 'Milk', '2026-12-23'),
		row('4', 'Yoghurt', '2026-12-25'),
		row('5', 'Rice', null),
		row('6', 'Jam', '2027-01-06'), // 15 days: outside
		row('7', 'Eggs', '2027-01-05'), // 14 days: inside
	]);
	const items = wrapper.findAll('[data-testid="timeline-item"]');
	expect(items.map(itemText)).toEqual([
		'Salmon expired 2 days ago',
		'Milk tomorrow',
		'Yoghurt in 3 days',
		'Butter in 7 days',
		'Eggs in 14 days',
	]);
	expect(wrapper.text()).toContain('Next 14 days');
	// Axis: today and every fourth day.
	expect(wrapper.find('[data-testid="timeline-axis"]').text()).toBe(
		'Today12/2612/3001/03'
	);
});

it('timeline bars are to scale and coloured by state', () => {
	const wrapper = mountTimeline([
		row('1', 'Salmon', '2026-12-20'),
		row('2', 'Milk', '2026-12-23'),
		row('3', 'Yoghurt', '2026-12-25'),
		row('4', 'Butter', '2026-12-29'),
	]);
	const bars = wrapper.findAll('[data-testid="timeline-bar"]');
	// Width in % of the 14 days; the expired item is a dot without width.
	const widths = bars.map(
		(b) => parseFloat((b.element as HTMLElement).style.width) || 0
	);
	expect(widths).toEqual([
		0,
		expect.closeTo((1 / 14) * 100, 3),
		expect.closeTo((3 / 14) * 100, 3),
		50,
	]);
	expect(bars.map((b) => b.classes())).toEqual([
		expect.arrayContaining(['bg-danger']),
		expect.arrayContaining(['bg-warn']),
		// 3 days with warnDays 3: still soon.
		expect.arrayContaining(['bg-warn']),
		expect.arrayContaining(['bg-line-strong']),
	]);
	// Never shrunk next to the text, so a 13–14 day bar stays to scale.
	for (const bar of bars) expect(bar.classes()).toContain('shrink-0');
});

it('the timeline is hidden without items in the window', () => {
	const wrapper = mountTimeline([
		row('1', 'Rice', null),
		row('2', 'Jam', '2027-03-01'),
	]);
	expect(wrapper.find('section').exists()).toBe(false);
});

it('takes the date of the batch where the row has none, and names the batch', () => {
	const wrapper = mountTimeline([
		{
			...row('1', 'Salmon', null),
			lot: {
				id: 'x',
				code: 'L1',
				kind: 'batch',
				expiresOn: '2026-12-23',
			},
		},
	]);
	const item = wrapper.get('[data-testid="timeline-item"]');
	expect(item.text()).toContain('tomorrow');
	expect(item.text()).toContain('Batch L1');
});
