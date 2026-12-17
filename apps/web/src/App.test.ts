import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import App from './App.vue';

it('renders the heading and a formatted quantity', () => {
	const text = mount(App).text();
	expect(text).toContain('WireStock');
	expect(text).toContain('2 Stück');
});
