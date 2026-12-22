import { Button, Card, Text } from '@wirecore/wirelayer-native';
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import { getRandomBytes } from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { createPkcePair } from '../lib/pkce';

// shortcut: one server from the build environment, the server choice comes in Release 1c.
const server = (
	process.env.EXPO_PUBLIC_SERVER_URL as string | undefined
)?.replace(/\/+$/, '');

/// Where the app keeps its bearer token.
const TOKEN_KEY = 'wirestock.token';

/// Signs the app in through the web app (`/connect-mobile`, PKCE S256) and
/// stores the session token; the result to show.
async function connect(): Promise<string> {
	if (!server) return 'EXPO_PUBLIC_SERVER_URL fehlt';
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
	if (result.type !== 'success') return 'Abgebrochen';
	const { code, state: returned } =
		Linking.parse(result.url).queryParams ?? {};
	if (returned !== state || typeof code !== 'string' || !code) {
		return 'Ungültige Antwort';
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
	if (!res.ok || !body.token) return `Fehler: ${body.code ?? res.status}`;
	await SecureStore.setItemAsync(TOKEN_KEY, body.token);
	return 'Verbunden';
}

/// The name in the web app's list of connected devices.
function deviceLabel(): string {
	const model =
		Platform.OS === 'android' ? Platform.constants.Model : undefined;
	return (model || (Platform.OS === 'ios' ? 'iOS' : 'Android')).slice(0, 64);
}

export default function Connect() {
	const [result, setResult] = useState('');
	return (
		<View className="flex-1 justify-center p-4">
			<Card title="Verbinden">
				<Button
					onPress={() =>
						connect().then(setResult, (e) => setResult(String(e)))
					}
				>
					Verbinden
				</Button>
				<Text>{result}</Text>
			</Card>
		</View>
	);
}
