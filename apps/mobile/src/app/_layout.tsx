import {
	fonts,
	LocaleProvider,
	setAppearance,
} from '@wirecore/wirelayer-native';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { getRandomValues } from 'expo-crypto';
import { useFonts } from 'expo-font';
import { getLocales } from 'expo-localization';
import * as Notifications from 'expo-notifications';
import { router, Stack, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import '../../global.css';
import { pickLocale, setLocale, t, useLocale } from '../i18n';
import { setAccount, useSession, loadSession } from '../lib/auth';
import { serverTooNew, serverUrl } from '../lib/config';
import { useMe } from '../lib/me';
import { useOnline, useQueueFlush } from '../lib/network';
import { persistFor, queryClient } from '../lib/queryClient';
import { useReminders } from '../lib/remindersSync';

// Hermes has no Web Crypto; newMovementId (UUIDv7) needs getRandomValues.
globalThis.crypto ??= { getRandomValues } as unknown as Crypto;

// A reminder also shows while the app is open.
Notifications.setNotificationHandler({
	handleNotification: async () => ({
		shouldShowBanner: true,
		shouldShowList: true,
		shouldPlaySound: false,
		shouldSetBadge: false,
	}),
});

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
	const online = useOnline();
	useQueueFlush(online, session?.account ?? null);
	useReminders(session?.account ?? null);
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

	// A newer server: only the update notice and the settings (other server,
	// sign out) stay reachable.
	const tooNew = serverTooNew(instance.data?.apiVersion);
	const pathname = usePathname();
	useEffect(() => {
		if (tooNew && pathname !== '/update' && pathname !== '/settings')
			router.replace('/update');
	}, [tooNew, pathname]);

	return (
		<LocaleProvider locale={locale}>
			<Stack>
				<Stack.Screen name="(app)" options={{ headerShown: false }} />
				<Stack.Screen name="connect" options={{ headerShown: false }} />
				<Stack.Screen name="update" options={{ headerShown: false }} />
				<Stack.Screen
					name="settings"
					options={{ title: t('settings.title') }}
				/>
			</Stack>
		</LocaleProvider>
	);
}
