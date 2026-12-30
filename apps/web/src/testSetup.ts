import { enableAutoUnmount } from '@vue/test-utils';
import { afterEach } from 'vitest';
import { i18n } from './i18n';

// Tests read the English source texts.
i18n.global.locale.value = 'en';

// jsdom has no layout, so no scrollIntoView.
Element.prototype.scrollIntoView = () => {};

// jsdom has no ResizeObserver; WireLayer overlays (Menu) position with it.
globalThis.ResizeObserver ??= class {
	observe() {}
	unobserve() {}
	disconnect() {}
};

// An open dialog that is only wiped from the page keeps its focus trap, which
// throws as soon as a later test focuses something.
enableAutoUnmount(afterEach);
