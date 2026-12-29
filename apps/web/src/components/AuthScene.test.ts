import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import { authStage } from '../lib/authStage';
import AuthScene from './AuthScene.vue';

afterEach(() => {
	vi.unstubAllGlobals();
	authStage.value = 'idle';
});

it('draws six conveyors with four parcels each and follows the stage', async () => {
	const wrapper = mount(AuthScene);
	expect(wrapper.findAll('.rollers')).toHaveLength(6);
	expect(wrapper.findAll('rect')).toHaveLength(24);
	expect(wrapper.attributes('aria-hidden')).toBe('true');
	authStage.value = 'busy';
	await nextTick();
	expect(wrapper.attributes('data-stage')).toBe('busy');
});

it('stands still when the system asks for reduced motion', () => {
	const pause = vi.fn();
	vi.stubGlobal('matchMedia', () => ({
		matches: true,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	}));
	Object.assign(SVGElement.prototype, { pauseAnimations: pause });
	mount(AuthScene);
	expect(pause).toHaveBeenCalled();
	delete (SVGElement.prototype as { pauseAnimations?: unknown })
		.pauseAnimations;
});
