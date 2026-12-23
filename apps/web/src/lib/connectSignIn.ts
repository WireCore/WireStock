// The app's connect link skips the login page in WireCloud mode and starts
// the WireCloud sign-in at once. The link's `state` is marked for this tab, so
// a second visit (Back from WireCloud, or a session cookie that did not stick)
// shows the button instead of starting again.
const KEY = 'wirestock.connectSignIn';

/// The `state` of the app connect link a login returns to, else null.
export function connectState(to: string | undefined): string | null {
	if (!to?.startsWith('/connect-mobile?')) return null;
	return new URLSearchParams(to.slice(to.indexOf('?'))).get('state');
}

/// Marks the sign-in for this link; false if this tab already started it.
export function markConnectSignIn(state: string): boolean {
	if (sessionStorage.getItem(KEY) === state) return false;
	sessionStorage.setItem(KEY, state);
	return true;
}

export function clearConnectSignIn(): void {
	sessionStorage.removeItem(KEY);
}
