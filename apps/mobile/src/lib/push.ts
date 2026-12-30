import { useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { t } from '../i18n';
import { gql, gqlWithin } from './api';
import { getAccount } from './auth';
import { serverUrl } from './config';
import { isLost } from './copySync';
import { queryClient } from './queryClient';
import { reminderGranted, SERVER_CHANNEL, setChannels } from './reminders';
import { spaceDocument, spaceKey } from './spaces';
import { PUSH_KEY, storage } from './storage';

/// How long a tap waits for the server before it goes by what the phone knows.
const TAP_TIMEOUT_MS = 5000;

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

/// Sends the token of this device to the server; false when it is not stored.
/// `device` comes from the token listener, which must not ask for it again.
async function register(
	device?: Notifications.DevicePushToken
): Promise<boolean> {
	const me = owner();
	const { data: token } = await Notifications.getExpoPushTokenAsync({
		projectId: projectId(),
		devicePushToken: device,
	});
	// Signed out or another account meanwhile.
	if (!me || owner() !== me) return false;
	if (!(await gql(registerDocument, { token })).registerPushToken)
		return false;
	if (storage.getItemSync(PUSH_KEY) !== me) {
		await clearMessages().catch(() => undefined);
		storage.setItemSync(PUSH_KEY, me);
	}
	return true;
}

/// A message does not say whom it was for: those of the last account go before
/// they would count as this one's.
async function clearMessages(): Promise<void> {
	for (const {
		request,
	} of await Notifications.getPresentedNotificationsAsync())
		if (messageOf(request.content.data))
			await Notifications.dismissNotificationAsync(request.identifier);
}

/// Switches a message on or off; only this asks for the permission.
export async function switchPush(
	kind: PushKind,
	on: boolean
): Promise<'done' | 'denied' | 'failed'> {
	try {
		if (on && !(await reminderGranted())) {
			await setChannels();
			const { status } = await Notifications.requestPermissionsAsync();
			if (status !== Notifications.PermissionStatus.GRANTED)
				return 'denied';
		}
		const saved = await gql(updateDocument, { input: { [kind]: on } });
		queryClient.setQueryData(
			pushPreferencesQuery.queryKey,
			saved.updatePushPreferences
		);
		// On this device already: the next start registers again.
		if (on && !(await register().catch(() => false)) && !pushOn())
			return 'failed';
		return 'done';
	} catch {
		return 'failed';
	}
}

/// The registration ends with the session and the token can change: every start
/// sends it again, while a message is switched on and allowed. Never asks.
export async function registerAtStart(): Promise<void> {
	try {
		if (!canPush() || !pushOn() || !(await reminderGranted())) return;
		const wanted = await queryClient.fetchQuery(pushPreferencesQuery);
		if (wanted.shopping || wanted.minStock) await register();
	} catch {
		// Offline, or a build without google-services.json: the next start.
	}
}

/// Registers at the start and after the sign-in, and when the token changes.
/// `sends`: the server sends messages.
export function usePush(account: string | null, sends: boolean) {
	useEffect(() => {
		// Expo Go throws at the listener.
		if (!account || !sends || !canPush()) return;
		void registerAtStart();
		const sub = Notifications.addPushTokenListener((token) => {
			if (pushOn()) void register(token).catch(() => undefined);
		});
		return () => sub.remove();
	}, [account, sends]);
}

/// The kind and the space of a server message; null for anything else.
function messageOf(data: unknown): { kind: PushKind; spaceId: string } | null {
	const { kind, spaceId } = (data ?? {}) as Record<string, unknown>;
	return (kind === 'shopping' || kind === 'minStock') &&
		typeof spaceId === 'string' &&
		/^[\w-]{1,64}$/.test(spaceId)
		? { kind, spaceId }
		: null;
}

/// Where a tapped message leads. Null: nowhere, or not yet, because nobody is
/// signed in. The start page for a message of another account or server and for a
/// space that is gone or not the person's any more.
export async function tapTarget(
	data: unknown
): Promise<'/' | `/space/${string}/${(typeof PAGES)[PushKind]}` | null> {
	const message = messageOf(data);
	const me = owner();
	if (!message || !me) return null;
	if (!pushOn()) return '/';
	const { kind, spaceId } = message;
	try {
		await gqlWithin(TAP_TIMEOUT_MS, spaceDocument, { id: spaceId });
	} catch (error) {
		// The session was over: once more after the sign-in.
		if (owner() !== me) return null;
		if (isLost(error) || !queryClient.getQueryData(spaceKey(spaceId)))
			return '/';
	}
	// The page may be open already.
	void queryClient.invalidateQueries({
		queryKey: [kind === 'shopping' ? 'shopping' : 'lowStock', spaceId],
	});
	// eslint-disable-next-line security/detect-object-injection -- checked above
	return `/space/${spaceId}/${PAGES[kind]}`;
}

let opened = false;
/// Whether a server message was tapped in this run of the app: then the start
/// page does not open the last space over it.
export const openedByTap = (): boolean =>
	(opened ||= !!messageOf(
		Notifications.getLastNotificationResponse()?.notification.request
			.content.data
	));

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
