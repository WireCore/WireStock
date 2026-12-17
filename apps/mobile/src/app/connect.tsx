import { Button, Card, Text } from '@wirecore/wirelayer-native';
import { getRandomBytes } from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { View } from 'react-native';
import { createPkcePair } from '../lib/pkce';

// shortcut: spike for Phase 0, replaced by /connect-mobile in Release 1 (BAUPLAN 7.2)
const server = process.env.EXPO_PUBLIC_SERVER_URL as string | undefined;

async function connect(): Promise<string> {
	const { verifier, challenge } = await createPkcePair();
	const state = Array.from(getRandomBytes(16), (b) =>
		b.toString(16).padStart(2, '0')
	).join('');
	// wirestock:// in a dev client, exp:// in Expo Go
	const redirect = Linking.createURL('connect');
	const result = await WebBrowser.openAuthSessionAsync(
		`${server}/spike/connect?challenge=${challenge}&state=${state}&redirect=${encodeURIComponent(redirect)}`,
		redirect
	);
	if (result.type !== 'success') return `Abgebrochen (${result.type})`;
	const url = new URL(result.url);
	if (url.searchParams.get('state') !== state) return 'State stimmt nicht';
	const res = await fetch(`${server}/spike/connect/token`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ code: url.searchParams.get('code'), verifier }),
	});
	const body = (await res.json()) as { token?: string; error?: string };
	return res.ok ? (body.token ?? '') : `Fehler: ${body.error ?? res.status}`;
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
