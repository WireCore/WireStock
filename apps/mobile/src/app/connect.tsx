import { Alert, Button, IconButton, Text } from '@wirecore/wirelayer-native';
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import { getRandomBytes } from 'expo-crypto';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Settings } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { Logo } from '../components/ui/Logo';
import { t, useLocale } from '../i18n';
import { setToken } from '../lib/auth';
import { serverUrl } from '../lib/config';
import { createPkcePair } from '../lib/pkce';

/// Signs the app in through the web app (`/connect-mobile`, PKCE S256) and
/// stores the session token; an error text, or null when connected.
async function connect(server: string): Promise<string | null> {
	const { verifier, challenge } = await createPkcePair();
	const state = Array.from(getRandomBytes(16), (b) =>
		b.toString(16).padStart(2, '0')
	).join('');
	// wirestock://connect in a build, exp://…/--/connect in Expo Go. Expo Go 58
	// reports a bare environment, so createURL would give wirestock:// there.
	const redirect = isRunningInExpoGo()
		? `exp://${Constants.expoConfig?.hostUri}/--/connect`
		: Linking.createURL('connect');
	const query = Object.entries({ challenge, state, redirect })
		.map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
		.join('&');
	const result = await WebBrowser.openAuthSessionAsync(
		`${server}/connect-mobile?${query}`,
		redirect
	);
	if (result.type !== 'success') return t('connect.cancelled');
	const { code, state: returned } =
		Linking.parse(result.url).queryParams ?? {};
	if (returned !== state || typeof code !== 'string' || !code) {
		return t('connect.invalid');
	}
	const res = await fetch(`${server}/api/v1/mobile/token`, {
		method: 'POST',
		credentials: 'omit',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ code, verifier, label: deviceLabel() }),
	});
	const body = (await res.json().catch(() => ({}))) as {
		token?: string;
		code?: string;
	};
	if (!res.ok || !body.token) {
		return t('connect.failed', { code: body.code ?? String(res.status) });
	}
	await setToken(body.token);
	return null;
}

/// The name in the web app's list of connected devices.
function deviceLabel(): string {
	const model =
		Platform.OS === 'android' ? Platform.constants.Model : undefined;
	return (model || (Platform.OS === 'ios' ? 'iOS' : 'Android')).slice(0, 64);
}

export default function Connect() {
	useLocale();
	const server = serverUrl();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function onConnect() {
		if (!server) return;
		setBusy(true);
		setError(null);
		// A thrown fetch: the server was not reached.
		const failed = await connect(server).catch(() =>
			t('connect.unreachable')
		);
		setBusy(false);
		if (failed) setError(failed);
		else router.replace('/');
	}

	return (
		<View className="flex-1 justify-end gap-5 px-6 pb-9">
			<View className="flex-1 items-center justify-center">
				<Logo size={error ? 132 : 176} />
			</View>
			{error && (
				<Alert status="danger" title={t('connect.failedTitle')}>
					{error}
				</Alert>
			)}
			<Text
				role="heading"
				className="font-sans-semibold text-[32px] leading-9 tracking-[-1.4px]"
			>
				{t('connect.title')}
			</Text>
			<Text variant="muted" className="text-base leading-6">
				{t('connect.text')}
			</Text>
			<Button
				size="lg"
				onPress={onConnect}
				loading={busy}
				disabled={!server}
				block
			>
				{t('connect.button')}
			</Button>
			<Text variant="muted" className="text-center text-[13px]">
				{server
					? t('connect.server', { server })
					: t('connect.noServer')}
			</Text>
			{/* Last, so it stays above the content. */}
			<View className="absolute top-12 right-2">
				<IconButton
					icon={Settings}
					label={t('settings.open')}
					variant="text"
					size="lg"
					onPress={() => router.push('/settings')}
				/>
			</View>
		</View>
	);
}
