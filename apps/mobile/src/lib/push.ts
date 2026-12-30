import { useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { t } from '../i18n';
import { gql, gqlWithin } from './api';
import { getAccount, getToken } from './auth';
import { serverUrl } from './config';
import { readableCopy } from './copy';
import { isLost } from './copySync';
import { inTurn, dropToken } from './pushToken';
import { queryClient } from './queryClient';
import {
	isReminder,
	reminderGranted,
	SERVER_CHANNEL,
	setChannels,
} from './reminders';
import { spaceDocument, spaceKey } from './spaces';
import { PUSH_DROP_KEY, PUSH_KEY, PUSH_SESSION_KEY, storage } from './storage';

/// How long a tap waits for the server before it goes by what the phone knows.
const TAP_TIMEOUT_MS = 5000;
/// How long the token and then the server may take; iOS may never answer.
const TOKEN_TIMEOUT_MS = 15_000;
/// The last tapped message that was dealt with.
const TAP_KEY = 'wirestock.push.tap';

const preferencesDocument = graphql(`
	query AppPushPreferences {
		myPushPreferences {
			shopping
			minStock
		}
	}
`);

const updateDocument = graphql(`
	mutation AppUpdatePush($input: UpdatePushPreferencesInput!) {
		updatePushPreferences(input: $input) {
			shopping
			minStock
		}
	}
`);

const registerDocument = graphql(`
	mutation AppRegisterPush($token: String!) {
		registerPushToken(token: $token)
	}
`);

const unregisterDocument = graphql(`
	mutation AppUnregisterPush {
		unregisterPushToken
	}
`);

/// What the server tells; the page behind each message.
const PAGES = { shopping: 'shopping', minStock: 'low-stock' } as const;
export type PushKind = keyof typeof PAGES;

type Eas = { projectId?: string } | null | undefined;
const projectId = () =>
	(Constants.easConfig as Eas)?.projectId ??
	(Constants.expoConfig?.extra?.eas as Eas)?.projectId;

/// Whether this build can receive messages at all: Expo Go cannot, and a build
/// without an Expo project gets no token.
export const canPush = () => !isRunningInExpoGo() && !!projectId();

/// The signed-in account on this server; null without one.
function owner(): string | null {
	const account = getAccount();
	const server = serverUrl();
	return account && server ? `${account}|${server}` : null;
}

/// Whether this account switched server messages on, on this device.
export function pushOn(): boolean {
	const me = owner();
	return !!me && storage.getItemSync(PUSH_KEY) === me;
}

/// The same, and the server has the token of this session: messages arrive.
export const pushHere = () =>
	pushOn() && !!storage.getItemSync(PUSH_SESSION_KEY);

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/// `pushHere` for screens; a registration can succeed in the background.
export const usePushHere = () => useSyncExternalStore(subscribe, pushHere);

/// Of the person, for all their devices.
export const pushPreferencesQuery = {
	queryKey: ['push'],
	queryFn: async () => (await gql(preferencesDocument)).myPushPreferences,
};

export const usePushPreferences = (enabled: boolean) =>
	useQuery({ ...pushPreferencesQuery, enabled });

type Loaded<T> = { data?: T; isError: boolean };

/// What the page shows under "Vom Server": switches only when they do something.
export function serverPart(
	instance: Loaded<{ push?: boolean }>,
	preferences: Loaded<unknown>,
	online: boolean
): 'off' | 'loading' | 'error' | 'ready' {
	if (!canPush() || (instance.data && !instance.data.push)) return 'off';
	if (preferences.data) return 'ready';
	return !online || instance.isError || preferences.isError
		? 'error'
		: 'loading';
}

/// Gives up on `work` after `ms`; its later answer is ignored.
function within<T>(ms: number, work: Promise<T>): Promise<T> {
	let timer: ReturnType<typeof setTimeout>;
	return Promise.race([
		work,
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error('Timeout')), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/// The session this run of the app registered.
let registered: string | null = null;

/// Sends the token of this device to the server; false when it is not stored.
/// `asked`: the person switches it on, else it must be on. `device` comes from
/// the token listener, which must not ask for it again.
const register = ({
	asked,
	device,
}: {
	asked?: boolean;
	device?: Notifications.DevicePushToken;
} = {}): Promise<boolean> =>
	inTurn(async () => {
		const me = owner();
		const session = getToken();
		if (!me || (!asked && !pushOn())) return false;
		if (!asked && !device && registered === session && pushHere())
			return true;
		const { data: token } = await within(
			TOKEN_TIMEOUT_MS,
			Notifications.getExpoPushTokenAsync({
				projectId: projectId(),
				devicePushToken: device,
			})
		);
		// Signed out or another account meanwhile.
		const gone = () => owner() !== me || getToken() !== session;
		if (gone()) return false;
		const answer = await gqlWithin(TOKEN_TIMEOUT_MS, registerDocument, {
			token,
		});
		if (!answer.registerPushToken || gone()) return false;
		if (storage.getItemSync(PUSH_KEY) !== me) {
			await clearMessages();
			if (gone()) return false;
		}
		storage.setItemSync(PUSH_KEY, me);
		storage.setItemSync(PUSH_SESSION_KEY, '1');
		// The token is in use again: nothing left to remove from a sign-out.
		storage.removeItemSync(PUSH_DROP_KEY);
		registered = session;
		emit();
		return true;
	});

/// Clears the tray except for our reminders. A message does not say whom it was
/// for, and Android gives back those it showed itself without their data.
async function clearMessages(): Promise<void> {
	try {
		const shown = await Notifications.getPresentedNotificationsAsync();
		for (const { request } of shown)
			if (!isReminder(request.identifier))
				await Notifications.dismissNotificationAsync(
					request.identifier
				);
	} catch {
		// They stay in the tray; the server checks the space after a tap.
	}
}

export type Switched = 'done' | 'denied' | 'failed';

/// Switches the messages on this device on or off, for the signed-in account.
/// Only this asks for the permission; the kinds of the account stay.
export async function switchDevice(on: boolean): Promise<Switched> {
	try {
		if (on) {
			if (!(await reminderGranted())) {
				await setChannels();
				const { status } =
					await Notifications.requestPermissionsAsync();
				if (status !== Notifications.PermissionStatus.GRANTED)
					return 'denied';
			}
			return (await register({ asked: true })) ? 'done' : 'failed';
		}
		await inTurn(async () => {
			await gqlWithin(TOKEN_TIMEOUT_MS, unregisterDocument, {});
			storage.removeItemSync(PUSH_KEY);
			storage.removeItemSync(PUSH_SESSION_KEY);
			emit();
			await clearMessages();
		});
		return 'done';
	} catch {
		return 'failed';
	}
}

/// Switches a kind on or off for the account, on all its devices.
export async function switchKind(
	kind: PushKind,
	on: boolean
): Promise<Switched> {
	try {
		const saved = await gqlWithin(TOKEN_TIMEOUT_MS, updateDocument, {
			input: { [kind]: on },
		});
		queryClient.setQueryData(
			pushPreferencesQuery.queryKey,
			saved.updatePushPreferences
		);
		return 'done';
	} catch {
		return 'failed';
	}
}

/// The registration ends with the session and the token can change: every start
/// sends it again while this device is switched on and allowed, once it worked
/// not again in this run. Never asks for the permission.
export async function registerAtStart(): Promise<void> {
	try {
		if (canPush() && pushOn() && (await reminderGranted()))
			await register();
	} catch {
		// Offline, or a build without google-services.json: tried again.
	}
}

/// Registers after the start and the sign-in, and when the token changes; what
/// failed is tried again when the network is back or the app comes to the
/// foreground, the removal of an old token too. `sends`: the server sends
/// messages.
export function usePush(
	account: string | null,
	sends: boolean,
	online: boolean
) {
	useEffect(() => {
		const work = () => {
			void dropToken();
			if (account && sends) void registerAtStart();
		};
		if (online) work();
		const sub = AppState.addEventListener('change', (state) => {
			if (state === 'active') work();
		});
		return () => sub.remove();
	}, [account, sends, online]);
	useEffect(() => {
		// Expo Go throws at the listener.
		if (!account || !sends || !canPush()) return;
		const sub = Notifications.addPushTokenListener((device) => {
			void register({ device }).catch(() => undefined);
		});
		return () => sub.remove();
	}, [account, sends]);
}

type Request = Pick<Notifications.NotificationRequest, 'identifier'> & {
	content: Pick<Notifications.NotificationContent, 'data'>;
};

/// Whether the open app shows a notification: a server message only while the
/// signed-in account has them switched on here.
export const showsNow = ({ identifier }: Pick<Request, 'identifier'>) =>
	isReminder(identifier) || pushOn();

/// The kind and the space of a tapped server message; null for anything else and
/// for one dealt with before: Android hands the tap that started the app over again
/// when it starts it anew from the recent apps.
function messageOf({
	identifier,
	content,
}: Request): { kind: PushKind; spaceId: string } | null {
	const { kind, spaceId } = content.data ?? {};
	return (kind === 'shopping' || kind === 'minStock') &&
		typeof spaceId === 'string' &&
		/^[\w-]{1,64}$/.test(spaceId) &&
		storage.getItemSync(TAP_KEY) !== identifier
		? { kind, spaceId }
		: null;
}

/// Where a tapped message leads. Null: nowhere, or not yet, because nobody is
/// signed in. The start page for a message of another account or server and for a
/// space that is gone or not the person's any more.
export async function tapTarget(
	request: Request
): Promise<'/' | `/space/${string}/${(typeof PAGES)[PushKind]}` | null> {
	const message = messageOf(request);
	const me = owner();
	if (!message || !me) return null;
	if (!pushOn()) return '/';
	const { kind, spaceId } = message;
	try {
		const { space } = await gqlWithin(TAP_TIMEOUT_MS, spaceDocument, {
			id: spaceId,
		});
		if (owner() !== me) return null;
		queryClient.setQueryData(spaceKey(spaceId), space);
	} catch (error) {
		// The session was over: once more after the sign-in.
		if (owner() !== me) return null;
		const known =
			queryClient.getQueryData(spaceKey(spaceId)) ??
			readableCopy(spaceId);
		if (isLost(error) || !known) return '/';
	}
	// The page may be open already.
	void queryClient.invalidateQueries({
		queryKey: [kind === 'shopping' ? 'shopping' : 'lowStock', spaceId],
	});
	// eslint-disable-next-line security/detect-object-injection -- checked above
	return `/space/${spaceId}/${PAGES[kind]}`;
}

/// The target of this message is being opened: never again.
export function tapHandled(identifier: string): void {
	storage.setItemSync(TAP_KEY, identifier);
	Notifications.clearLastNotificationResponse();
}

let opened = false;
/// Whether a server message was tapped in this run of the app: then the start
/// page does not open the last space over it.
export function openedByTap(): boolean {
	const last = Notifications.getLastNotificationResponse();
	return (opened ||= !!last && !!messageOf(last.notification.request));
}

/// Dev only: in ten seconds a local message like the server's, for this account.
export async function testMessage(kind: PushKind, spaceId: string) {
	storage.setItemSync(PUSH_KEY, owner() ?? '');
	await Notifications.scheduleNotificationAsync({
		content: {
			title: t(`push.${kind}`),
			body: 'test',
			data: { kind, spaceId },
		},
		trigger: {
			type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
			seconds: 10,
			channelId: SERVER_CHANNEL,
		},
	});
}
