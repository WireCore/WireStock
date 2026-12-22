import {
	fonts,
	LocaleProvider,
	setAppearance,
	Text,
} from '@wirecore/wirelayer-native';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { getRandomValues } from 'expo-crypto';
import { useFonts } from 'expo-font';
import { getLocales } from 'expo-localization';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import '../../global.css';
import { pickLocale, setLocale, t, useLocale } from '../i18n';
import { setAccount, useSession, loadSession } from '../lib/auth';
import { serverTooNew, serverUrl } from '../lib/config';
import { useMe } from '../lib/me';
import { persistFor, queryClient } from '../lib/queryClient';

// Hermes has no Web Crypto; newMovementId (UUIDv7) needs getRandomValues.
globalThis.crypto ??= { getRandomValues } as unknown as Crypto;

export default function RootLayout() {
	// The fonts ship with the package; render once they are loaded.
	const [loaded] = useFonts(fonts);
	const account = useSession()?.account;
	const [restored, setRestored] = useState(false);

	useEffect(() => setAppearance({ theme: 'wirecore', mode: 'system' }), []);
	useEffect(() => void loadSession(), []);
	// The last loaded data of this account, before the first screen.
	useEffect(() => {
		if (account === undefined) return;
		void persistFor(account).finally(() => setRestored(true));
	}, [account]);

	if (!loaded || !restored) return null;

	return (
		<QueryClientProvider client={queryClient}>
			<Root />
		</QueryClientProvider>
	);
}

function Root() {
	const session = useSession();
	const locale = useLocale();
	const me = useMe(Boolean(session?.token)).data;
	const server = serverUrl();
	const instance = useQuery({
		queryKey: ['instance', server],
		queryFn: async () => {
			const res = await fetch(`${server}/api/v1/instance`, {
				credentials: 'omit',
			});
			return (await res.json()) as { apiVersion?: number };
		},
		enabled: Boolean(server),
	});

	// Signed out the device language again, not the last account's.
	const accountLocale = session?.token ? me?.locale : null;
	useEffect(
		() =>
			setLocale(pickLocale(accountLocale, getLocales()[0]?.languageTag)),
		[accountLocale]
	);
	useEffect(() => {
		if (me && me.id !== session?.account) setAccount(me.id);
	}, [me, session?.account]);

	return (
		<LocaleProvider locale={locale}>
			{serverTooNew(instance.data?.apiVersion) ? (
				<View className="flex-1 justify-center gap-2 p-6">
					<Text variant="title">{t('update.title')}</Text>
					<Text>{t('update.text')}</Text>
				</View>
			) : (
				<Stack>
					<Stack.Screen
						name="(app)"
						options={{ headerShown: false }}
					/>
					<Stack.Screen
						name="connect"
						options={{ headerShown: false }}
					/>
					<Stack.Screen
						name="settings"
						options={{ title: t('settings.title') }}
					/>
				</Stack>
			)}
		</LocaleProvider>
	);
}
