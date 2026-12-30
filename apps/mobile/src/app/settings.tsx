import {
	Alert,
	Avatar,
	Button,
	Card,
	Field,
	Input,
	Switch,
	Text,
} from '@wirecore/wirelayer-native';
import { onlineManager } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { CloudDownload, LogOut } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QueueStatus } from '../components/booking/QueueStatus';
import { t, useLocale } from '../i18n';
import { getToken, signOut, useSession } from '../lib/auth';
import { serverUrl, setServerUrl, validateServerUrl } from '../lib/config';
import { useMe } from '../lib/me';
import { ask } from '../lib/prompt';
import { flush, isMine, unsentCount, useQueue } from '../lib/queue';
import {
	cancelReminders,
	reminderGranted,
	remindersEnabled,
	requestReminderPermission,
	setRemindersEnabled,
} from '../lib/reminders';
import { syncReminders } from '../lib/remindersSync';
import { scannedCount } from '../lib/scanList';
import { useAllSpaces } from '../lib/spaces';

/// Signing out or another server hides the unsent bookings of this account:
/// online they are sent first, the rest only after a confirmation. A scanned list
/// that was not booked goes with the sign-out, so that is asked too.
async function confirmUnsent(): Promise<boolean> {
	if (onlineManager.isOnline()) await flush();
	const count = unsentCount();
	// Closed without an answer: stay signed in, as before.
	if (count && (await ask({ kind: 'unsent', count })) !== true) return false;
	const scanned = scannedCount();
	return (
		!scanned || (await ask({ kind: 'scanLost', count: scanned })) === true
	);
}

export default function Settings() {
	// Edge to edge: room for the Android navigation bar.
	const bottom = useSafeAreaInsets().bottom;
	useLocale();
	const signedIn = Boolean(useSession()?.token);
	const me = useMe(signedIn).data;
	// What waits for a space without a page any more, e.g. after losing access.
	const { spaces, known } = useAllSpaces(signedIn);
	const { pending, failed } = useQueue();
	const lost = known
		? new Set(
				[...pending, ...failed]
					.filter(isMine)
					.map((e) => e.spaceId)
					.filter((id) => !spaces.some((s) => s.id === id))
			)
		: [];
	const [url, setUrl] = useState(serverUrl() ?? '');
	const [error, setError] = useState<string>();
	const [saved, setSaved] = useState(false);
	const [busy, setBusy] = useState(false);
	const [reminders, setReminders] = useState(false);
	const [denied, setDenied] = useState(false);
	const [planned, setPlanned] = useState<string>();

	// On means switched on and allowed by the system.
	useEffect(() => {
		void reminderGranted().then((ok) =>
			setReminders(ok && remindersEnabled())
		);
	}, []);

	// Dev only: what is scheduled on this device.
	useEffect(() => {
		if (!__DEV__) return;
		void Notifications.getAllScheduledNotificationsAsync().then((all) =>
			setPlanned(
				all
					.map((n) => n.identifier)
					.filter((id) => id.startsWith('wirestock-expiry-'))
					.sort()
					.join(' ')
			)
		);
	}, [reminders]);

	async function onReminders(on: boolean) {
		setDenied(false);
		if (on && !(await reminderGranted())) {
			if (!(await requestReminderPermission())) {
				setDenied(true);
				return;
			}
		}
		setRemindersEnabled(on);
		setReminders(on);
		await (on ? syncReminders() : cancelReminders());
		if (__DEV__)
			setPlanned(
				(await Notifications.getAllScheduledNotificationsAsync())
					.map((n) => n.identifier)
					.filter((id) => id.startsWith('wirestock-expiry-'))
					.sort()
					.join(' ')
			);
	}

	async function save() {
		const next = validateServerUrl(url, __DEV__);
		setSaved(false);
		if (!next) return setError(t('settings.serverInvalid'));
		setError(undefined);
		setUrl(next);
		if (next === serverUrl()) return setSaved(true);
		setBusy(true);
		if (getToken() && !(await confirmUnsent())) return setBusy(false);
		// Changing the server signs out, at the old server.
		if (getToken()) await signOut();
		setServerUrl(next);
		setBusy(false);
		router.replace('/connect');
	}

	async function onSignOut() {
		setBusy(true);
		if (!(await confirmUnsent())) return setBusy(false);
		await signOut();
		router.replace('/connect');
	}

	return (
		<ScrollView
			contentContainerClassName="gap-4 p-4"
			contentContainerStyle={{ paddingBottom: 16 + bottom }}
		>
			{signedIn &&
				[...lost].map((id) => <QueueStatus key={id} spaceId={id} />)}
			<Card title={t('settings.server')} headingLevel={2}>
				<View className="gap-3">
					<Field
						label={t('settings.address')}
						helperText={t('settings.serverHelp')}
						error={error}
					>
						<Input
							value={url}
							onChangeText={setUrl}
							autoCapitalize="none"
							autoCorrect={false}
							keyboardType="url"
							size="lg"
							mono
							// JetBrains Mono's contextual ligatures draw "//" apart ("http: //").
							style={{ fontVariant: ['no-contextual'] }}
						/>
					</Field>
					{saved && (
						<Alert status="success">{t('settings.saved')}</Alert>
					)}
					<Button
						variant="outline"
						className="min-h-11 self-start"
						onPress={save}
						loading={busy}
					>
						{t('settings.save')}
					</Button>
				</View>
			</Card>
			{signedIn && (
				<Card title={t('settings.remindersTitle')} headingLevel={2}>
					<View className="gap-3">
						{denied && (
							<Alert
								status="warn"
								title={t('settings.remindersDeniedTitle')}
							>
								{t('settings.remindersDenied')}
							</Alert>
						)}
						<Switch
							checked={reminders}
							onCheckedChange={(on) => void onReminders(on)}
							description={t('settings.remindersText')}
						>
							{t('settings.reminders')}
						</Switch>
						{__DEV__ && (
							<Text variant="muted">
								planned: {planned || '-'}
							</Text>
						)}
					</View>
				</Card>
			)}
			{signedIn && (
				<Card title={t('copy.title')} headingLevel={2}>
					<View className="gap-3">
						<Text variant="muted">{t('copy.settingsText')}</Text>
						<Button
							variant="outline"
							leadingIcon={CloudDownload}
							className="min-h-11 self-start"
							onPress={() => router.push('/offline-copy')}
						>
							{t('copy.open')}
						</Button>
					</View>
				</Card>
			)}
			{signedIn && (
				<Card title={t('settings.account')} headingLevel={2}>
					<View className="gap-3">
						<View className="flex-row items-center gap-3">
							{/* The name follows as text; read it once. */}
							<View
								accessibilityElementsHidden
								importantForAccessibility="no-hide-descendants"
							>
								<Avatar
									name={me?.name}
									size="lg"
									variant="solid"
								/>
							</View>
							<View className="min-w-0 flex-1">
								<Text
									className="font-sans-semibold"
									numberOfLines={1}
								>
									{me?.name}
								</Text>
								<Text variant="muted" numberOfLines={1}>
									{me?.email}
								</Text>
							</View>
						</View>
						<Button
							variant="outline"
							leadingIcon={LogOut}
							className="min-h-11 self-start"
							onPress={onSignOut}
							loading={busy}
						>
							{t('settings.signOut')}
						</Button>
					</View>
				</Card>
			)}
		</ScrollView>
	);
}
