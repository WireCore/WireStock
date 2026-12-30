import * as Expo from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccount, setToken, signOut } from './auth';
import { setServerUrl } from './config';
import { setLocale } from '../i18n';
import {
	canPush,
	openedByTap,
	pushOn,
	pushPreferencesQuery,
	registerAtStart,
	serverPart,
	switchPush,
	tapTarget,
} from './push';
import { queryClient } from './queryClient';
import { scheduleReminders, setChannels } from './reminders';

const setPermission = (
	globalThis as unknown as { setNotificationPermission: (s: string) => void }
).setNotificationPermission;
const SPACE = '0b5f1c1e-1111-4222-8333-444455556666';

/// The fake server: what was asked, and how it answers (`space`: ok, offline or
/// an error code).
const calls: { name: string; variables: Record<string, unknown> }[] = [];
let preferences = { shopping: true, minStock: true };
let stored = true;
let space = 'ok';

const registered = () =>
	calls.filter((c) => c.name === 'AppRegisterPush').map((c) => c.variables);

beforeEach(async () => {
	queryClient.clear();
	calls.length = 0;
	preferences = { shopping: true, minStock: true };
	stored = true;
	space = 'ok';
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
		if (name === 'AppUpdatePush')
			Object.assign(preferences, variables.input);
		return Response.json({
			data: {
				registerPushToken: stored,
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
	it('switching on asks for the permission, saves and registers', async () => {
		expect(await switchPush('shopping', true)).toBe('done');
		expect(calls).toEqual([
			{ name: 'AppUpdatePush', variables: { input: { shopping: true } } },
			{
				name: 'AppRegisterPush',
				variables: { token: 'ExponentPushToken[x]' },
			},
		]);
		expect(pushOn()).toBe(true);
		expect(queryClient.getQueryData(pushPreferencesQuery.queryKey)).toEqual(
			preferences
		);
	});

	it('without the permission nothing is sent', async () => {
		setPermission('denied');
		const token = vi.spyOn(Notifications, 'getExpoPushTokenAsync');
		expect(await switchPush('minStock', true)).toBe('denied');
		expect(calls).toEqual([]);
		expect(token).not.toHaveBeenCalled();
		expect(pushOn()).toBe(false);
	});

	it('is not on without a token or when the server does not store it', async () => {
		vi.spyOn(Notifications, 'getExpoPushTokenAsync').mockRejectedValueOnce(
			new Error('no google-services.json')
		);
		expect(await switchPush('shopping', true)).toBe('failed');
		stored = false;
		expect(await switchPush('shopping', true)).toBe('failed');
		expect(pushOn()).toBe(false);
	});

	it('switching off needs neither the permission nor a token', async () => {
		setPermission('denied');
		expect(await switchPush('shopping', false)).toBe('done');
		expect(preferences).toEqual({ shopping: false, minStock: true });
		expect(registered()).toEqual([]);
	});

	it('at start only what this account switched on here, without a question', async () => {
		const ask = vi.spyOn(Notifications, 'requestPermissionsAsync');
		setPermission('granted');
		await registerAtStart();
		expect(calls).toEqual([]);

		await switchPush('shopping', true);
		calls.length = 0;
		await registerAtStart();
		expect(registered()).toHaveLength(1);

		ask.mockClear();
		setPermission('denied');
		await registerAtStart();
		expect(registered()).toHaveLength(1);
		expect(ask).not.toHaveBeenCalled();
	});

	it('at start not when both are switched off', async () => {
		setPermission('granted');
		await switchPush('shopping', true);
		await switchPush('shopping', false);
		await switchPush('minStock', false);
		calls.length = 0;
		await registerAtStart();
		expect(registered()).toEqual([]);
	});

	it('at start nothing in Expo Go, and no error when Expo fails', async () => {
		setPermission('granted');
		await switchPush('shopping', true);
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
		await switchPush('shopping', true);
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
		expect(await switchPush('shopping', true)).toBe('failed');
		expect(registered()).toEqual([]);
		expect(pushOn()).toBe(false);
	});

	it('another account clears the messages of the last one, not reminders', async () => {
		await switchPush('shopping', true);
		await setToken('t2');
		setAccount('ben');
		vi.spyOn(
			Notifications,
			'getPresentedNotificationsAsync'
		).mockResolvedValue([
			{
				request: {
					identifier: 'server',
					content: { data: { kind: 'shopping', spaceId: SPACE } },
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
		await switchPush('shopping', true);
		expect(dismiss.mock.calls).toEqual([['server']]);
	});
});

describe('signing out', () => {
	it('drops the token on the phone when the server is not reachable', async () => {
		await switchPush('shopping', true);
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
	await switchPush('shopping', true);
	await switchPush('shopping', false);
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
		await switchPush('shopping', true);
		expect(await tapTarget(shopping)).toBe(`/space/${SPACE}/shopping`);
		expect(await tapTarget({ kind: 'minStock', spaceId: SPACE })).toBe(
			`/space/${SPACE}/low-stock`
		);
	});

	it('follows nothing else', async () => {
		await switchPush('shopping', true);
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
		await switchPush('shopping', true);
		// Also when the phone still knows the space.
		queryClient.setQueryData(['space', SPACE], { id: SPACE });
		for (space of ['NOT_FOUND', 'A-FORBIDDEN'])
			expect(await tapTarget(shopping)).toBe('/');
	});

	it('offline only a space the phone knows opens', async () => {
		await switchPush('shopping', true);
		space = 'offline';
		expect(await tapTarget(shopping)).toBe('/');
		queryClient.setQueryData(['space', SPACE], { id: SPACE });
		expect(await tapTarget(shopping)).toBe(`/space/${SPACE}/shopping`);
	});

	it('waits for the sign-in, then opens for the same account', async () => {
		await switchPush('shopping', true);
		await signOut();
		expect(await tapTarget(shopping)).toBeNull();
		await setToken('t2');
		// Whose token it is, is not known yet.
		expect(await tapTarget(shopping)).toBeNull();
		setAccount('anna');
		expect(await tapTarget(shopping)).toBe(`/space/${SPACE}/shopping`);
	});

	it('waits too when the session turns out to be over', async () => {
		await switchPush('shopping', true);
		space = 'A-AUTH';
		expect(await tapTarget(shopping)).toBeNull();
	});

	it('another account or server asks nothing and sees the start page', async () => {
		await switchPush('shopping', true);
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
			notification: { request: { content: { data } } },
		} as never);
	tapped({});
	expect(openedByTap()).toBe(false);
	tapped({ kind: 'shopping', spaceId: SPACE });
	expect(openedByTap()).toBe(true);
});
