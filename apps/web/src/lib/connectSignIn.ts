// The app's connect link skips the login page in WireCloud mode. A sign-in
// started there is remembered for this tab, so the connect page can finish
// without a second click; a link opened in an already signed-in browser
// still asks first.
const KEY = 'wirestock.connectSignIn';

/// The `state` of the app connect link a login returns to, else null.
export function connectState(to: string | undefined): string | null {
	if (!to?.startsWith('/connect-mobile?')) return null;
	return new URLSearchParams(to.slice(to.indexOf('?'))).get('state');
}

export function markConnectSignIn(state: string): void {
	sessionStorage.setItem(KEY, state);
}

/// True once, when this tab signed in for exactly this link.
export function takeConnectSignIn(state: string): boolean {
	const mine = sessionStorage.getItem(KEY) === state;
	sessionStorage.removeItem(KEY);
	return mine;
}
