import {
	fonts,
	LocaleProvider,
	registerLocale,
	setAppearance,
	useColorScheme,
} from '@wirecore/wirelayer-native';
import { de } from '@wirecore/wirelayer-native/locales/de';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { getRandomValues } from 'expo-crypto';
import { useFonts } from 'expo-font';
import { getLocales } from 'expo-localization';
import * as Notifications from 'expo-notifications';
import {
	DarkTheme,
	DefaultTheme,
	router,
	Stack,
	ThemeProvider,
	usePathname,
} from 'expo-router';
import { useEffect, useState } from 'react';
import { useResolveClassNames } from 'uniwind';
import '../../global.css';
import { PromptDrawer } from '../components/ui/PromptDrawer';
import { pickLocale, setLocale, t, useLocale } from '../i18n';
import { setAccount, useSession, loadSession } from '../lib/auth';
import { openCopy } from '../lib/copy';
import { instanceQuery, serverTooNew, serverTooOld } from '../lib/config';
import { useMe } from '../lib/me';
import { useOnline, useSync } from '../lib/network';
import {
	openedByTap,
	showsNow,
	tapHandled,
	tapTarget,
	usePush,
} from '../lib/push';
import { persistFor, queryClient } from '../lib/queryClient';
import { setChannels } from '../lib/reminders';
import { useReminders } from '../lib/remindersSync';
import { finishBookings } from '../lib/scanList';

// Hermes has no Web Crypto; newMovementId (UUIDv7) needs getRandomValues.
globalThis.crypto ??= { getRandomValues } as unknown as Crypto;

// WireLayer's own labels (close, clear, increase); English is built in.
registerLocale('de', de);

// Reminders and wanted server messages also show while the app is open.
Notifications.setNotificationHandler({
	handleNotification: async ({ request }) => ({
		shouldShowBanner: showsNow(request),
		shouldShowList: showsNow(request),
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
		openCopy(account);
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
	const theme = useNavTheme();
	const online = useOnline();
	useReminders(session?.account ?? null);
	useEffect(() => {
		if (!session?.account) return;
		try {
			finishBookings(locale);
		} catch {
			// E.g. a full disk: the scan mode does it before the next booking.
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [session?.account]);
	const instance = useQuery({
		...instanceQuery(),
		// Until it is new enough: bookings wait for that.
		refetchInterval: ({ state }) =>
			state.data && !serverTooOld(state.data.apiRevision)
				? false
				: 30_000,
	});
	useSync(
		online,
		session?.account ?? null,
		!!instance.data && !serverTooOld(instance.data.apiRevision)
	);

	usePush(session?.account ?? null, !!instance.data?.push, online);
	const tap = Notifications.useLastNotificationResponse();
	useEffect(() => {
		if (!tap) return;
		openedByTap();
		let current = true;
		void tapTarget(tap.notification.request).then((target) => {
			// Null: not a server message, or it waits for the sign-in.
			if (!current || !target) return;
			tapHandled(tap.notification.request.identifier);
			if (target === '/') return router.dismissTo('/');
			// The stock below it, so Back does not leave the space. Not by
			// `withAnchor`: it opens the stock page without the id.
			router.dismissTo(target.slice(0, target.lastIndexOf('/')));
			router.navigate(target);
		});
		return () => {
			current = false;
		};
	}, [tap, session?.token, session?.account]);

	// Signed out the device language again, not the last account's.
	const accountLocale = session?.token ? me?.locale : null;
	useEffect(
		() =>
			setLocale(pickLocale(accountLocale, getLocales()[0]?.languageTag)),
		[accountLocale]
	);
	useEffect(() => void setChannels(), [locale]);
	useEffect(() => {
		if (me && me.id !== session?.account) setAccount(me.id);
	}, [me, session?.account]);

	// A newer or an older server than this app: only the notice and the
	// settings (other server, sign out) stay reachable.
	const tooNew = serverTooNew(instance.data?.apiVersion);
	const tooOld = !!instance.data && serverTooOld(instance.data.apiRevision);
	const pathname = usePathname();
	useEffect(() => {
		if (
			(tooNew || tooOld) &&
			pathname !== '/update' &&
			pathname !== '/settings'
		)
			router.replace(tooNew ? '/update' : '/update?server=old');
	}, [tooNew, tooOld, pathname]);

	return (
		<LocaleProvider locale={locale}>
			<ThemeProvider value={theme}>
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
						name="update"
						options={{ headerShown: false }}
					/>
					<Stack.Screen
						name="settings"
						options={{ title: t('settings.title') }}
					/>
					<Stack.Screen
						name="notifications"
						options={{ title: t('notifications.title') }}
					/>
					<Stack.Screen
						name="offline-copy"
						options={{ title: t('copy.title') }}
					/>
				</Stack>
				<PromptDrawer />
			</ThemeProvider>
		</LocaleProvider>
	);
}

/// The navigation's screen and header colours from the WireLayer tokens;
/// otherwise every screen keeps React Navigation's light background.
function useNavTheme() {
	const base = useColorScheme() === 'dark' ? DarkTheme : DefaultTheme;
	const background = useResolveClassNames('bg-bg').backgroundColor as string;
	const text = useResolveClassNames('text-fg').color as string;
	const border = useResolveClassNames('border-line').borderColor as string;
	return {
		...base,
		colors: {
			...base.colors,
			primary: text,
			background,
			card: background,
			text,
			border,
		},
	};
}
