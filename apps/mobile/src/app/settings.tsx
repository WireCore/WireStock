import {
	Alert,
	Avatar,
	Button,
	Card,
	Field,
	Input,
	Text,
} from '@wirecore/wirelayer-native';
import { onlineManager } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Bell, CloudDownload, LogOut } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QueueStatus } from '../components/booking/QueueStatus';
import { t, useLocale } from '../i18n';
import { getToken, signOut, useSession } from '../lib/auth';
import { serverUrl, setServerUrl, validateServerUrl } from '../lib/config';
import { useMe } from '../lib/me';
import { ask } from '../lib/prompt';
import { flush, isMine, unsentCount, useQueue } from '../lib/queue';
import { draftCount } from '../lib/receipts';
import { scannedCount } from '../lib/scanList';
import { useAllSpaces } from '../lib/spaces';

/// Signing out or another server hides the unsent bookings of this account:
/// online they are sent first, the rest only after a confirmation. A scanned list
/// and a goods receipt that were not booked go with the sign-out, so that is asked
/// too.
async function confirmUnsent(): Promise<boolean> {
	if (onlineManager.isOnline()) await flush();
	const count = unsentCount();
	// Closed without an answer: stay signed in, as before.
	if (count && (await ask({ kind: 'unsent', count })) !== true) return false;
	const scanned = scannedCount();
	if (scanned && (await ask({ kind: 'scanLost', count: scanned })) !== true)
		return false;
	const receipts = draftCount();
	return (
		!receipts ||
		(await ask({ kind: 'receiptLost', count: receipts })) === true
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
				<Card title={t('notifications.title')} headingLevel={2}>
					<View className="gap-3">
						<Text variant="muted">{t('notifications.text')}</Text>
						<Button
							variant="outline"
							leadingIcon={Bell}
							className="min-h-11 self-start"
							onPress={() => router.push('/notifications')}
						>
							{t('notifications.open')}
						</Button>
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
