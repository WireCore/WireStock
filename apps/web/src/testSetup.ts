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
