import type { de } from './de';

export const en: Record<keyof typeof de, string> = {
	'connect.title': 'Connect WireStock',
	'connect.text':
		'Sign in to your WireStock in the browser to connect this app.',
	'connect.server': 'Server: {server}',
	'connect.noServer': 'No server set.',
	'connect.button': 'Connect',
	'connect.cancelled': 'Cancelled.',
	'connect.invalid': 'Invalid answer from the server.',
	'connect.failed': 'Connecting failed ({code}).',
	'home.title': 'Spaces',
	'settings.title': 'Settings',
	'settings.open': 'Open settings',
	'settings.server': 'Server',
	'settings.serverHelp':
		'Address of your WireStock, e.g. https://stock.example.com. Changing it signs you out.',
	'settings.serverInvalid':
		'Please enter an https:// address (http:// only for local addresses in development builds).',
	'settings.save': 'Save',
	'settings.saved': 'Saved.',
	'settings.account': 'Account',
	'settings.signOut': 'Sign out',
	'update.title': 'Please update the app',
	'update.text':
		'This server is newer than the app. Install the latest version of WireStock.',
};
