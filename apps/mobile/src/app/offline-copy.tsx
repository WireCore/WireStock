import { formatQuantity } from '@wirestock/client';
import { useQueries } from '@tanstack/react-query';
import {
	Alert,
	Button,
	Card,
	Spinner,
	Switch,
	Text,
} from '@wirecore/wirelayer-native';
import { Redirect } from 'expo-router';
import { RefreshCw } from 'lucide-react-native';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t, useLocale, type Locale } from '../i18n';
import { useSession } from '../lib/auth';
import { copySize, useKeptSpaces, type SpaceCopy } from '../lib/copy';
import { keepAndSync, removeSpace, syncAll } from '../lib/copySync';
import { useMe } from '../lib/me';
import { useOnline } from '../lib/network';
import { ask } from '../lib/prompt';
import { unsentCount } from '../lib/queue';
import { spacesQuery } from '../lib/spaces';
import { loadedAt } from '../lib/stock';

/// "Aktuell" only when the last sync got through and the phone is online.
function stateText(
	copy: SpaceCopy | undefined,
	online: boolean,
	locale: Locale
): string {
	if (!copy) return t('copy.none');
	if (!copy.complete || !copy.syncedAt)
		return t(copy.syncing ? 'copy.loading' : 'copy.waiting');
	return t(online && !copy.failed ? 'copy.current' : 'copy.asOf', {
		time: loadedAt(copy.syncedAt, locale),
	});
}

const megabytes = (bytes: number, locale: Locale) =>
	formatQuantity(Math.round(bytes / 100_000) / 10, 'MB', locale);

/// Waiting bookings stay in the queue either way, but the person should know.
async function remove(spaceId: string) {
	const count = unsentCount(spaceId);
	if (!count || (await ask({ kind: 'removeCopy', count })) === true)
		removeSpace(spaceId);
}

/// "Offline-Kopie": which spaces are on the device, their state and size.
export default function OfflineCopy() {
	const locale = useLocale();
	const bottom = useSafeAreaInsets().bottom;
	const online = useOnline();
	const signedIn = Boolean(useSession()?.token);
	const kept = useKeptSpaces();
	const orgs = useMe(signedIn).data?.organizations ?? [];
	const lists = useQueries({
		queries: [
			{ ...spacesQuery({ kind: 'personal' }), enabled: signedIn },
			...orgs.map((o) => ({
				...spacesQuery({
					kind: 'organization',
					id: o.organization.id,
				}),
				enabled: signedIn,
			})),
		],
	});
	if (!signedIn) return <Redirect href="/connect" />;
	const spaces = lists.flatMap((l) => l.data ?? []);
	const size = copySize();
	const busy = [...kept.values()].some((c) => c.syncing);
	return (
		<ScrollView
			contentContainerClassName="gap-4 p-4"
			contentContainerStyle={{ paddingBottom: 16 + bottom }}
		>
			<Text className="text-[15px] leading-[22px]">{t('copy.text')}</Text>
			{lists.some((l) => l.isError) && (
				<Alert status="danger">{t('spaces.error')}</Alert>
			)}
			{online && lists.some((l) => l.isPending) && <Spinner />}
			<View>
				{spaces.map((space) => (
					<View
						key={space.id}
						className="min-h-11 border-b border-line py-2.5"
					>
						<Switch
							checked={kept.has(space.id)}
							onCheckedChange={(on) =>
								void (on
									? keepAndSync(space.id)
									: remove(space.id))
							}
							description={stateText(
								kept.get(space.id),
								online,
								locale
							)}
						>
							{space.name}
						</Switch>
					</View>
				))}
			</View>
			<Card title={t('copy.storage')} headingLevel={2}>
				<View className="gap-3">
					{(
						[
							['data', size.data],
							['thumbs', size.thumbs],
						] as const
					).map(([part, bytes]) => (
						<View
							key={part}
							accessible
							className="flex-row justify-between gap-3"
						>
							<Text className="shrink">{t(`copy.${part}`)}</Text>
							<Text variant="muted" className="tabular-nums">
								{megabytes(bytes, locale)}
							</Text>
						</View>
					))}
				</View>
			</Card>
			<Button
				variant="outline"
				size="lg"
				block
				leadingIcon={RefreshCw}
				loading={busy}
				disabled={!online || !kept.size}
				onPress={() => void syncAll()}
			>
				{t('copy.sync')}
			</Button>
		</ScrollView>
	);
}
