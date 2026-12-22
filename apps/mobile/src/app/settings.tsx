import {
	Alert,
	Button,
	Card,
	Field,
	Input,
	Text,
} from '@wirecore/wirelayer-native';
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { t, useLocale } from '../i18n';
import { getToken, signOut, useSession } from '../lib/auth';
import { serverUrl, setServerUrl, validateServerUrl } from '../lib/config';
import { useMe } from '../lib/me';

export default function Settings() {
	useLocale();
	const signedIn = Boolean(useSession()?.token);
	const me = useMe(signedIn).data;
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
		// Changing the server signs out, at the old server.
		if (getToken()) await signOut();
		setServerUrl(next);
		setBusy(false);
		router.replace('/connect');
	}

	async function onSignOut() {
		setBusy(true);
		await signOut();
		router.replace('/connect');
	}

	return (
		<ScrollView contentContainerClassName="gap-4 p-4">
			<Card title={t('settings.server')}>
				<View className="gap-3">
					<Field
						label={t('settings.server')}
						helperText={t('settings.serverHelp')}
						error={error}
					>
						<Input
							value={url}
							onChangeText={setUrl}
							autoCapitalize="none"
							autoCorrect={false}
							keyboardType="url"
							mono
						/>
					</Field>
					{saved && (
						<Alert status="success">{t('settings.saved')}</Alert>
					)}
					<Button onPress={save} loading={busy}>
						{t('settings.save')}
					</Button>
				</View>
			</Card>
			{signedIn && (
				<Card title={t('settings.account')}>
					<View className="gap-3">
						<Text>{me?.name}</Text>
						<Text variant="muted">{me?.email}</Text>
						<Button
							variant="outline"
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
