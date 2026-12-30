import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as Expo from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccount, setToken, signOut } from './auth';
import { setServerUrl } from './config';
import { keepSpace, openCopy, writePages } from './copy';
import { setLocale } from '../i18n';
import {
	canPush,
	openedByTap,
	pushHere,
	pushOn,
	pushPreferencesQuery,
	registerAtStart,
	serverPart,
	showsNow,
	switchDevice,
	switchKind,
	tapHandled,
	tapTarget as targetOf,
} from './push';
import type { Changes } from './copySync';
import { dropToken } from './pushToken';
import { queryClient } from './queryClient';
import { scheduleReminders, SERVER_CHANNEL, setChannels } from './reminders';

// Only AppState is used, and only by hooks.
vi.mock('react-native', () => ({ AppState: {} }));

const setPermission = (
	globalThis as unknown as { setNotificationPermission: (s: string) => void }
).setNotificationPermission;
const EMPTY_PAGE: Changes = {
	cursor: 'c1',
	hasMore: false,
	reload: false,
	products: [],
	locations: [],
	stockItems: [],
	settings: [],
	deletedProductIds: [],
	deletedLocationIds: [],
};
const SPACE = '0b5f1c1e-1111-4222-8333-444455556666';

let taps = 0;
/// A tap on a message with this data, each a message of its own.
const tapTarget = (data: unknown) =>
	targetOf({
		identifier: `tap-${++taps}`,
		content: { data: data as Record<string, unknown> },
	});

/// The fake server: what was asked, and how it answers (`space`: ok, offline or
/// an error code).
const calls: { name: string; variables: Record<string, unknown> }[] = [];
let preferences = { shopping: true, minStock: true };
let stored = true;
let space = 'ok';
let down = false;

const registered = () =>
	calls.filter((c) => c.name === 'AppRegisterPush').map((c) => c.variables);

beforeEach(async () => {
	queryClient.clear();
	calls.length = 0;
	preferences = { shopping: true, minStock: true };
	stored = true;
	space = 'ok';
	down = false;
	setServerUrl('https://stock.example.com');
	await setToken('t1');
	setAccount('anna');
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		if (!String(url).endsWith('/graphql')) throw new TypeError('offline');
		const { query, variables } = JSON.parse(init?.body as string) as {
			query: string;
			variables: Record<string, unknown>;
		};
		const name = /(?:query|mutation) (\w+)/.exec(query)![1]!;
		calls.push({ name, variables });
		if (name === 'AppSpace') {
			if (space === 'offline') throw new TypeError('offline');
			return Response.json(
				space === 'ok'
					? { data: { space: { id: SPACE } } }
					: { errors: [{ message: '', extensions: { code: space } }] }
			);
		}
		if (down) throw new TypeError('offline');
		if (name === 'AppUpdatePush')
			Object.assign(preferences, variables.input);
		return Response.json({
			data: {
				registerPushToken: stored,
				unregisterPushToken: true,
				myPushPreferences: preferences,
				updatePushPreferences: preferences,
			},
		});
	});
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const withoutProject = () =>
	vi
		.spyOn(Constants, 'expoConfig', 'get')
		.mockReturnValue({ extra: {} } as never);

describe('the server part of the page', () => {
	const on = { data: { push: true }, isError: false };
	const loaded = { data: preferences, isError: false };
	const none = { isError: false };

	it('has switches only when the server sends and the build can receive', () => {
		expect(serverPart(on, loaded, true)).toBe('ready');
		for (const push of [false, undefined])
			expect(
				serverPart({ data: { push }, isError: false }, none, true)
			).toBe('off');
		vi.spyOn(Expo, 'isRunningInExpoGo').mockReturnValue(true);
		expect(canPush()).toBe(false);
		expect(serverPart(on, loaded, true)).toBe('off');
	});

	it('is off in a build without a project id', () => {
		withoutProject();
		expect(serverPart(on, loaded, true)).toBe('off');
	});

	it('tells loading from not reachable', () => {
		expect(serverPart(none, none, true)).toBe('loading');
		expect(serverPart(on, none, true)).toBe('loading');
		expect(serverPart(on, none, false)).toBe('error');
		expect(serverPart({ isError: true }, none, true)).toBe('error');
		expect(serverPart(on, { isError: true }, true)).toBe('error');
	});
});

describe('registering', () => {
	it('asks for the permission and registers this device, nothing else', async () => {
		preferences = { shopping: false, minStock: false };
		expect(pushHere()).toBe(false);
		expect(await switchDevice(true)).toBe('done');
		expect(calls).toEqual([
			{
				name: 'AppRegisterPush',
				variables: { token: 'ExponentPushToken[x]' },
			},
		]);
		expect(pushHere()).toBe(true);
	});

	it('without the permission nothing is sent', async () => {
		setPermission('denied');
		const token = vi.spyOn(Notifications, 'getExpoPushTokenAsync');
		expect(await switchDevice(true)).toBe('denied');
		expect(calls).toEqual([]);
		expect(token).not.toHaveBeenCalled();
		expect(pushHere()).toBe(false);
	});

	it('is not on without a token or when the server does not store it', async () => {
		vi.spyOn(Notifications, 'getExpoPushTokenAsync').mockRejectedValueOnce(
			new Error('no google-services.json')
		);
		expect(await switchDevice(true)).toBe('failed');
		stored = false;
		expect(await switchDevice(true)).toBe('failed');
		expect(pushHere()).toBe(false);
		expect(pushOn()).toBe(false);
	});

	it('gives up on a token that never comes', async () => {
		setPermission('granted');
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			vi.spyOn(
				Notifications,
				'getExpoPushTokenAsync'
			).mockReturnValueOnce(new Promise(() => undefined));
			const done = switchDevice(true);
			await vi.advanceTimersByTimeAsync(15_000);
			expect(await done).toBe('failed');
		} finally {
			vi.useRealTimers();
		}
		// And does not block the next attempt.
		expect(await switchDevice(true)).toBe('done');
	});

	it('off removes only the token of this session, without the permission', async () => {
		await switchDevice(true);
		setPermission('denied');
		calls.length = 0;
		expect(await switchDevice(false)).toBe('done');
		expect(calls.map((c) => c.name)).toEqual(['AppUnregisterPush']);
		expect(pushHere()).toBe(false);
		setPermission('granted');
		await registerAtStart();
		expect(registered()).toEqual([]);
	});

	it('stays on when the server did not remove it', async () => {
		await switchDevice(true);
		down = true;
		expect(await switchDevice(false)).toBe('failed');
		expect(pushHere()).toBe(true);
	});

	it('a registration on its way does not outlive switching off', async () => {
		setPermission('granted');
		await switchDevice(true);
		await setToken('t2');
		setAccount('anna');
		calls.length = 0;
		const start = registerAtStart();
		await Promise.all([start, switchDevice(false)]);
		await registerAtStart();
		expect(calls.at(-1)?.name).toBe('AppUnregisterPush');
		expect(pushHere()).toBe(false);
	});

	it('the kinds change the account only, whatever this device does', async () => {
		setPermission('denied');
		const token = vi.spyOn(Notifications, 'getExpoPushTokenAsync');
		expect(await switchKind('shopping', false)).toBe('done');
		expect(queryClient.getQueryData(pushPreferencesQuery.queryKey)).toEqual(
			{ shopping: false, minStock: true }
		);
		expect(await switchKind('shopping', true)).toBe('done');
		expect(calls.map((c) => c.variables)).toEqual([
			{ input: { shopping: false } },
			{ input: { shopping: true } },
		]);
		expect(token).not.toHaveBeenCalled();
		expect(pushHere()).toBe(false);
		down = true;
		expect(await switchKind('shopping', false)).toBe('failed');
	});

	it('at start only what this account switched on here, without a question', async () => {
		const ask = vi.spyOn(Notifications, 'requestPermissionsAsync');
		setPermission('granted');
		await registerAtStart();
		expect(calls).toEqual([]);

		await switchDevice(true);
		await setToken('t2');
		setAccount('anna');
		calls.length = 0;
		setPermission('denied');
		await registerAtStart();
		expect(registered()).toEqual([]);
		setPermission('granted');
		await registerAtStart();
		expect(registered()).toHaveLength(1);
		expect(ask).not.toHaveBeenCalled();
	});

	it('tries again until this session is registered, and shows off until then', async () => {
		setPermission('granted');
		await switchDevice(true);
		await setToken('t2');
		setAccount('anna');
		calls.length = 0;
		down = true;
		await registerAtStart();
		expect(pushHere()).toBe(false);
		down = false;
		await registerAtStart();
		expect(pushHere()).toBe(true);
		expect(registered()).toHaveLength(2);
		// Back in the foreground: nothing left to do, also not twice at once.
		await Promise.all([registerAtStart(), registerAtStart()]);
		expect(registered()).toHaveLength(2);
	});

	it('at start nothing in Expo Go, and no error when Expo fails', async () => {
		setPermission('granted');
		await switchDevice(true);
		await setToken('t2');
		setAccount('anna');
		calls.length = 0;
		const token = vi
			.spyOn(Notifications, 'getExpoPushTokenAsync')
			.mockRejectedValue(new Error('offline'));
		await registerAtStart();
		expect(token).toHaveBeenCalledTimes(1);
		vi.spyOn(Expo, 'isRunningInExpoGo').mockReturnValue(true);
		await registerAtStart();
		expect(token).toHaveBeenCalledTimes(1);
		expect(registered()).toEqual([]);
	});

	it('belongs to the account and the server', async () => {
		await switchDevice(true);
		await setToken('t2');
		setAccount('ben');
		expect(pushOn()).toBe(false);
		setAccount('anna');
		expect(pushOn()).toBe(true);
		setServerUrl('https://other.example.com');
		expect(pushOn()).toBe(false);
	});

	it('a token that arrives after a change of the account is not sent', async () => {
		vi.spyOn(Notifications, 'getExpoPushTokenAsync').mockImplementationOnce(
			async () => {
				await setToken('t2');
				setAccount('ben');
				return { type: 'expo', data: 'ExponentPushToken[x]' };
			}
		);
		expect(await switchDevice(true)).toBe('failed');
		expect(registered()).toEqual([]);
		expect(pushOn()).toBe(false);
	});

	it('another account clears the messages of the last one, not reminders', async () => {
		await switchDevice(true);
		await setToken('t2');
		setAccount('ben');
		vi.spyOn(
			Notifications,
			'getPresentedNotificationsAsync'
		).mockResolvedValue([
			{
				request: {
					// As Android gives back what it showed itself.
					identifier:
						'expo-notifications://foreign_notifications?tag=FCM-1&id=0',
					content: {
						title: 'Einkaufsliste geändert',
						data: { 'android.title': 'Einkaufsliste geändert' },
					},
				},
			},
			{
				request: {
					identifier: 'wirestock-expiry-2026-12-30',
					content: { data: {} },
				},
			},
		] as never);
		const dismiss = vi.spyOn(Notifications, 'dismissNotificationAsync');
		await switchDevice(true);
		expect(dismiss.mock.calls).toEqual([
			['expo-notifications://foreign_notifications?tag=FCM-1&id=0'],
		]);
	});
});

describe('signing out', () => {
	it('drops the token on the phone when the server is not reachable', async () => {
		await switchDevice(true);
		const renew = vi.spyOn(
			Notifications,
			'setAutoServerRegistrationEnabledAsync'
		);
		const drop = vi
			.spyOn(Notifications, 'unregisterForNotificationsAsync')
			.mockRejectedValue(new Error('offline'));
		await signOut();
		expect(drop).toHaveBeenCalledTimes(1);
		expect(renew).toHaveBeenCalledWith(false);
		expect(pushOn()).toBe(false);
	});

	it('tries again until the token is gone', async () => {
		await switchDevice(true);
		const drop = vi
			.spyOn(Notifications, 'unregisterForNotificationsAsync')
			.mockRejectedValue(new Error('offline'));
		await signOut();
		await dropToken();
		expect(drop).toHaveBeenCalledTimes(2);
		drop.mockResolvedValue(undefined);
		await dropToken();
		await dropToken();
		expect(drop).toHaveBeenCalledTimes(3);
	});

	it('never removes a new registration', async () => {
		await switchDevice(true);
		const drop = vi
			.spyOn(Notifications, 'unregisterForNotificationsAsync')
			.mockRejectedValue(new Error('offline'));
		await signOut();
		await setToken('t2');
		setAccount('ben');
		// Still running when the next one asks: one after the other.
		await Promise.all([switchDevice(true), dropToken()]);
		expect(pushHere()).toBe(true);
		drop.mockClear();
		await dropToken();
		expect(drop).not.toHaveBeenCalled();
	});

	it('does not touch push when it was never on', async () => {
		const drop = vi.spyOn(Notifications, 'unregisterForNotificationsAsync');
		await signOut();
		expect(drop).not.toHaveBeenCalled();
	});
});

it('reminders stay when server messages are switched on and off', async () => {
	await scheduleReminders(
		[{ day: '2026-12-31', at: new Date(), count: 1, names: ['Milk'] }],
		() => ({ title: '', body: '' })
	);
	const before = await Notifications.getAllScheduledNotificationsAsync();
	expect(before).toHaveLength(1);
	await switchDevice(true);
	await switchKind('shopping', false);
	await switchDevice(false);
	expect(await Notifications.getAllScheduledNotificationsAsync()).toEqual(
		before
	);
});

it('the channels are named in the language of the app', async () => {
	const set = vi.spyOn(Notifications, 'setNotificationChannelAsync');
	await setChannels();
	setLocale('en');
	await setChannels();
	setLocale('de');
	expect(set.mock.calls.map(([id, c]) => [id, c.name])).toEqual([
		['expiry', 'Mindesthaltbarkeit'],
		[
			'expo_notifications_fallback_notification_channel',
			'Nachrichten vom Server',
		],
		['expiry', 'Best-before dates'],
		[
			'expo_notifications_fallback_notification_channel',
			'Messages from the server',
		],
	]);
});

describe('tapping', () => {
	const shopping = { kind: 'shopping', spaceId: SPACE };

	it('opens the list or the stock below minimum of the space', async () => {
		await switchDevice(true);
		expect(await tapTarget(shopping)).toBe(`/space/${SPACE}/shopping`);
		expect(await tapTarget({ kind: 'minStock', spaceId: SPACE })).toBe(
			`/space/${SPACE}/low-stock`
		);
	});

	it('follows nothing else', async () => {
		await switchDevice(true);
		calls.length = 0;
		for (const data of [
			undefined,
			null,
			'shopping',
			[],
			{},
			{ kind: 'shopping' },
			{ kind: 'toString', spaceId: SPACE },
			{ kind: ['shopping'], spaceId: SPACE },
			{ kind: 'shopping', spaceId: 7 },
			{ kind: 'shopping', spaceId: '' },
			{ kind: 'shopping', spaceId: '../settings' },
			{ kind: 'shopping', spaceId: `${SPACE}?x=1` },
			{ kind: 'shopping', spaceId: `${SPACE}\n` },
			{ url: 'https://example.com', spaceId: SPACE },
		])
			expect(await tapTarget(data)).toBeNull();
		expect(calls).toEqual([]);
	});

	it('an unknown space or lost access leads to the start page', async () => {
		await switchDevice(true);
		// Also when the phone still knows the space.
		queryClient.setQueryData(['space', SPACE], { id: SPACE });
		for (space of ['NOT_FOUND', 'A-FORBIDDEN'])
			expect(await tapTarget(shopping)).toBe('/');
	});

	it('offline only a space the phone knows opens', async () => {
		await switchDevice(true);
		space = 'offline';
		expect(await tapTarget(shopping)).toBe('/');
		queryClient.setQueryData(['space', SPACE], { id: SPACE });
		expect(await tapTarget(shopping)).toBe(`/space/${SPACE}/shopping`);
	});

	it('offline a space with a copy opens too', async () => {
		await switchDevice(true);
		space = 'offline';
		openCopy('anna');
		keepSpace(SPACE);
		expect(await tapTarget(shopping)).toBe('/');
		writePages(SPACE, [EMPTY_PAGE]);
		expect(await tapTarget(shopping)).toBe(`/space/${SPACE}/shopping`);
	});

	it('is handled once, also after a restart', async () => {
		await switchDevice(true);
		const request = {
			identifier: 'message-1',
			content: { data: shopping },
		};
		expect(await targetOf(request)).toBe(`/space/${SPACE}/shopping`);
		// Not yet: nothing was opened.
		expect(await targetOf(request)).not.toBeNull();
		tapHandled(request.identifier);
		calls.length = 0;
		expect(await targetOf(request)).toBeNull();
		expect(calls).toEqual([]);
		expect(
			await targetOf({ ...request, identifier: 'message-2' })
		).not.toBeNull();
	});

	it('waits for the sign-in, then opens for the same account', async () => {
		await switchDevice(true);
		await signOut();
		expect(await tapTarget(shopping)).toBeNull();
		await setToken('t2');
		// Whose token it is, is not known yet.
		expect(await tapTarget(shopping)).toBeNull();
		setAccount('anna');
		expect(await tapTarget(shopping)).toBe(`/space/${SPACE}/shopping`);
	});

	it('waits too when the session turns out to be over', async () => {
		await switchDevice(true);
		space = 'A-AUTH';
		expect(await tapTarget(shopping)).toBeNull();
	});

	it('another account or server asks nothing and sees the start page', async () => {
		await switchDevice(true);
		calls.length = 0;
		await setToken('t2');
		setAccount('ben');
		expect(await tapTarget(shopping)).toBe('/');
		setAccount('anna');
		setServerUrl('https://other.example.com');
		expect(await tapTarget(shopping)).toBe('/');
		expect(calls).toEqual([]);
	});
});

it('the start page knows that a server message opened the app', () => {
	const last = vi.spyOn(Notifications, 'getLastNotificationResponse');
	const tapped = (data: unknown) =>
		last.mockReturnValue({
			notification: {
				request: { identifier: 'message-1', content: { data } },
			},
		} as never);
	tapped({});
	expect(openedByTap()).toBe(false);
	tapHandled('message-1');
	tapped({ kind: 'shopping', spaceId: SPACE });
	expect(openedByTap()).toBe(false);
	tapHandled('message-0');
	expect(openedByTap()).toBe(true);
	// Handled now, but it did open this run.
	tapHandled('message-1');
	expect(openedByTap()).toBe(true);
});

it('an open app shows server messages only while this account wants them here', async () => {
	const message = { identifier: '0:1735', content: { data: {} } };
	const reminder = { ...message, identifier: 'wirestock-expiry-2026-12-30' };
	expect(showsNow(message)).toBe(false);
	expect(showsNow(reminder)).toBe(true);
	await switchDevice(true);
	expect(showsNow(message)).toBe(true);
	await signOut();
	expect(showsNow(message)).toBe(false);
	await setToken('t2');
	setAccount('ben');
	expect(showsNow(message)).toBe(false);
	expect(showsNow(reminder)).toBe(true);
});

it('the channel for server messages is the one the library falls back to', () => {
	const file = createRequire(import.meta.url)
		.resolve('expo-notifications/package.json')
		.replace(
			'package.json',
			'android/src/main/java/expo/modules/notifications/notifications/presentation/builders/BaseNotificationBuilder.kt'
		);
	// eslint-disable-next-line security/detect-non-literal-fs-filename -- the installed library
	expect(readFileSync(file, 'utf8')).toContain(
		`FALLBACK_CHANNEL_ID = "${SERVER_CHANNEL}"`
	);
});
