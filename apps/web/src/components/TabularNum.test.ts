import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import TabularNum from './TabularNum.vue';

it('makes only the digit runs tabular', () => {
	const wrapper = mount(TabularNum, {
		props: { text: '1,5 kg' },
		attrs: { class: 'text-muted' },
	});
	expect(wrapper.text()).toBe('1,5 kg');
	expect(wrapper.classes()).toContain('text-muted');
	expect(wrapper.findAll('.ws-num').map((s) => s.text())).toEqual(['1', '5']);
});
