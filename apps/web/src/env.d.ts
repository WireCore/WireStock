// ESLint's TypeScript service does not read `.vue` files; it needs this shim.
declare module '*.vue' {
	import type { Component } from 'vue';
	const component: Component;
	export default component;
}
