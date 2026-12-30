import {
	Alert,
	Button,
	Spinner,
	Switch,
	Text,
} from '@wirecore/wirelayer-native';
import { useQuery } from '@tanstack/react-query';
import { Redirect } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useEffect, useState, type ReactNode } from 'react';
import { AppState, Linking, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t, useLocale } from '../i18n';
import { useSession } from '../lib/auth';
import { instanceQuery } from '../lib/config';
import { loadLastSpace } from '../lib/context';
import { useOnline } from '../lib/network';
import {
	canPush,
	serverPart,
	switchDevice,
	switchKind,
	testMessage,
	usePushHere,
	usePushPreferences,
	type PushKind,
	type Switched,
} from '../lib/push';
import {
	cancelReminders,
	reminderGranted,
	remindersEnabled,
	requestReminderPermission,
	setRemindersEnabled,
} from '../lib/reminders';
import { syncReminders } from '../lib/remindersSync';

const KINDS: PushKind[] = ['shopping', 'minStock'];

function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<View className="gap-1">
			<Text variant="label" role="heading">
				{title}
			</Text>
			{children}
		</View>
	);
}

/// "Benachrichtigungen": what this device plans itself and what the server sends.
export default function NotificationsScreen() {
	useLocale();
	const bottom = useSafeAreaInsets().bottom;
	const online = useOnline();
	const session = useSession();
	const signedIn = Boolean(session?.token);
	const [granted, setGranted] = useState(false);
	const [reminders, setReminders] = useState(remindersEnabled);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<'denied' | 'failed'>();
	const [planned, setPlanned] = useState<string>();
	const instance = useQuery(instanceQuery());
	const preferences = usePushPreferences(
		signedIn && canPush() && !!instance.data?.push
	);
	const here = usePushHere();
	const part = serverPart(instance, preferences, online);

	// Again when the person comes back from the system settings.
	useEffect(() => {
		const check = () =>
			void reminderGranted().then((ok) => {
				setGranted(ok);
				if (ok) setProblem((p) => (p === 'denied' ? undefined : p));
			});
		check();
		const sub = AppState.addEventListener('change', (state) => {
			if (state === 'active') check();
		});
		return () => sub.remove();
	}, []);

	// Dev only: what is scheduled on this device.
	useEffect(() => {
		if (!__DEV__ || busy) return;
		void Notifications.getAllScheduledNotificationsAsync().then((all) =>
			setPlanned(
				all
					.map((n) => n.identifier)
					.filter((id) => id.startsWith('wirestock-expiry-'))
					.sort()
					.join(' ')
			)
		);
	}, [reminders, busy]);

	if (!signedIn) return <Redirect href="/connect" />;

	/// One switch at a time; afterwards the permission may be another.
	async function change(work: () => Promise<typeof problem>) {
		setBusy(true);
		setProblem(undefined);
		try {
			setProblem(await work());
			setGranted(await reminderGranted());
		} finally {
			setBusy(false);
		}
	}

	const onReminders = (on: boolean) =>
		change(async () => {
			if (
				on &&
				!(await reminderGranted()) &&
				!(await requestReminderPermission())
			)
				return 'denied';
			setRemindersEnabled(on);
			setReminders(on);
			await (on ? syncReminders() : cancelReminders());
		});

	const onPush = (work: () => Promise<Switched>) =>
		change(async () => {
			const result = await work();
			return result === 'done' ? undefined : result;
		});

	const space = session?.account && loadLastSpace(session.account);

	return (
		<ScrollView
			contentContainerClassName="gap-4 p-4"
			contentContainerStyle={{ paddingBottom: 16 + bottom }}
		>
			{problem === 'denied' && (
				<Alert
					status="warn"
					title={t('notifications.deniedTitle')}
					actions={
						<Button
							variant="outline"
							className="min-h-11 self-start"
							onPress={() => void Linking.openSettings()}
						>
							{t('notifications.system')}
						</Button>
					}
				>
					{t('notifications.denied')}
				</Alert>
			)}
			{problem === 'failed' && (
				<Alert status="danger">{t('push.failed')}</Alert>
			)}
			<Section title={t('notifications.device')}>
				<View className="min-h-11 border-b border-line py-2.5">
					<Switch
						// On means switched on and allowed by the system.
						checked={granted && reminders}
						disabled={busy}
						onCheckedChange={(on) => void onReminders(on)}
						description={t('notifications.expiringText')}
					>
						{t('notifications.expiring')}
					</Switch>
				</View>
			</Section>
			<Section title={t('push.title')}>
				{part === 'loading' && <Spinner />}
				{part === 'off' && <Text variant="muted">{t('push.off')}</Text>}
				{part === 'error' && (
					<Text variant="muted">{t('push.unknown')}</Text>
				)}
				{part === 'ready' && (
					<>
						<View className="min-h-11 border-b border-line py-2.5">
							<Switch
								checked={granted && here}
								disabled={busy}
								onCheckedChange={(on) =>
									void onPush(() => switchDevice(on))
								}
								description={t('push.deviceText')}
							>
								{t('push.device')}
							</Switch>
						</View>
						<Text variant="muted" role="heading" className="pt-3">
							{t('push.account')}
						</Text>
						{KINDS.map((kind) => (
							<View
								key={kind}
								className="min-h-11 border-b border-line py-2.5"
							>
								<Switch
									checked={
										// eslint-disable-next-line security/detect-object-injection -- own kinds
										!!preferences.data?.[kind]
									}
									disabled={busy}
									onCheckedChange={(on) =>
										void onPush(() => switchKind(kind, on))
									}
									description={t(`push.${kind}Text`)}
								>
									{t(`push.${kind}`)}
								</Switch>
							</View>
						))}
					</>
				)}
			</Section>
			{part === 'ready' && (
				<Alert status="info" title={t('push.privateTitle')}>
					{t('push.private')}
				</Alert>
			)}
			{__DEV__ && (
				<View className="gap-2">
					<Text variant="muted">planned: {planned || '-'}</Text>
					{space &&
						KINDS.map((kind) => (
							<Button
								key={kind}
								variant="outline"
								className="min-h-11 self-start"
								onPress={() => void testMessage(kind, space)}
							>
								{`test ${kind} (10 s)`}
							</Button>
						))}
				</View>
			)}
		</ScrollView>
	);
}
