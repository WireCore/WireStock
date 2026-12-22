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
	'home.private': 'Private',
	'spaces.none': 'No spaces',
	'spaces.noneText': 'There are no spaces yet. Create them in the web app.',
	'spaces.context': 'Private or company',
	'spaces.readOnly': 'Read only',
	'spaces.error': 'Spaces could not be loaded.',
	'stock.search': 'Search stock',
	'stock.location': 'All locations',
	'stock.locationLabel': 'Filter by location',
	'stock.clearLocation': 'Clear filter',
	'stock.none': 'No stock found',
	'stock.noneText': 'Adjust the search or location.',
	'stock.review': 'check',
	'stock.expired': 'expired {date}',
	'stock.bestBefore': 'Best before {date}',
	'stock.error': 'Stock could not be loaded.',
	'net.offline': 'Offline',
	'net.offlineText': 'No network. Showing the data of the last refresh.',
	'net.asOf': 'As of: {time}',
	'net.noData': 'Offline and nothing loaded yet.',
	'spaces.readOnlySuspended':
		'This space is read-only: the WireCloud organisation is suspended. You can still read and export.',
	'spaces.readOnlyPrivate':
		'This space is read-only: your account has no private access in WireCloud. You can still read and export.',
};
