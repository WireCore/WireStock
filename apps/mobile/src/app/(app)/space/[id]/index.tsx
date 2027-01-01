import { todayIso } from '@wirestock/client';
import {
	Alert,
	Button,
	EmptyState,
	IconButton,
	SearchField,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
	ClipboardList,
	CloudOff,
	Package,
	Plus,
	ScanBarcode,
	Search,
} from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, SectionList, View } from 'react-native';
import { QueueStatus } from '../../../../components/booking/QueueStatus';
import { PlacePicker } from '../../../../components/nav/PlacePicker';
import { SpaceHeader } from '../../../../components/nav/SpaceHeader';
import { OfflineBanner } from '../../../../components/stock/OfflineBanner';
import { StockRow } from '../../../../components/stock/StockRow';
import { t, useLocale } from '../../../../i18n';
import { useSession } from '../../../../lib/auth';
import { saveLastSpace } from '../../../../lib/context';
import { useOpenCounts } from '../../../../lib/counts';
import { useMoreEntries } from '../../../../lib/more';
import { locationPath } from '../../../../lib/nav';
import { useOnline } from '../../../../lib/network';
import { canCreate } from '../../../../lib/products';
import { ofSpace, useQueue } from '../../../../lib/queue';
import type { Row } from '../../../../lib/booking';
import { useStock } from '../../../../lib/shownStock';
import { stockEmptyKind, stockSections } from '../../../../lib/stock';
import { useExpiryDays, useLocations, useSpace } from '../../../../lib/spaces';

export default function SpaceScreen() {
	useLocale();
	// `placeId`: opened for one place, e.g. from its label. `gone`: opened
	// instead of this space.
	const { id, placeId, gone } = useLocalSearchParams<{
		id: string;
		placeId?: string;
		gone?: string;
	}>();
	const online = useOnline();
	const account = useSession()?.account;
	const space = useSpace(id).data;
	const [search, setSearch] = useState('');
	const [debounced, setDebounced] = useState('');
	const [locationId, setLocationId] = useState<string | null>(
		placeId ?? null
	);
	const [picking, setPicking] = useState(false);
	const { pending, failed } = ofSpace(gone ?? '', useQueue());
	// The note is for the moment the space opens: not any more after another
	// page or place.
	const [told, setTold] = useState<string>();
	useFocusEffect(useCallback(() => () => setTold(gone), [gone]));
	const locations = useLocations(id).data;
	const settingsDays = useExpiryDays().data ?? 3;
	// Without the expiry module: one list, no expiry labels; while the space
	// loads the split stays on, so the list does not jump.
	const expiryDays =
		space && !space.modules.includes('expiry') ? null : settingsDays;
	const query = debounced.trim();
	const stock = useStock(id, {
		locationId,
		search: query,
		expiringWithinDays: null,
	});
	const writable = canCreate(space);
	// Else „Mehr“ has them.
	const more = useMoreEntries(id).length > 0;
	const inventory = !!space?.modules.includes('inventory') && !more;
	const openCounts = useOpenCounts(id, inventory).data?.length;
	const sections = stockSections(
		stock.data ?? [],
		todayIso(new Date()),
		expiryDays
	);
	const empty = stockEmptyKind(stock.data, online, !!query || !!locationId);

	const newProduct = () =>
		router.push({ pathname: '/new-product', params: { spaceId: id } });

	useEffect(() => {
		if (account) saveLastSpace(account, id);
	}, [account, id]);
	useEffect(() => {
		const timer = setTimeout(() => setDebounced(search), 300);
		return () => clearTimeout(timer);
	}, [search]);

	return (
		<View className="flex-1">
			<SpaceHeader
				title={space?.name ?? t('home.title')}
				subtitle={
					locationPath(locations ?? [], locationId) ??
					t('nav.allPlaces')
				}
				onPress={() => setPicking(true)}
			/>
			<SectionList
				sections={sections}
				keyExtractor={(row: Row) => row.id}
				stickySectionHeadersEnabled={false}
				contentContainerClassName="grow"
				renderSectionHeader={({
					section,
				}: {
					section: (typeof sections)[number];
				}) =>
					// The single list (no split) has no header.
					section.key === 'all' ? null : (
						<Text
							variant="label"
							role="heading"
							className="px-4 pb-1 pt-4"
						>
							{t(`stock.${section.key}`)}
						</Text>
					)
				}
				renderItem={({ item }: { item: Row }) => (
					<StockRow
						row={item}
						expiryDays={expiryDays}
						onPress={() =>
							router.push(
								`/space/${id}/product/${item.product.id}`
							)
						}
					/>
				)}
				refreshControl={
					<RefreshControl
						refreshing={stock.isRefetching}
						onRefresh={stock.refetch}
					/>
				}
				ListHeaderComponent={
					<View className="gap-3 px-4 py-2">
						{!online && empty !== 'offline' && (
							<OfflineBanner updatedAt={stock.updatedAt} />
						)}
						{gone && gone !== told && (
							<Alert status="info">
								{[
									t('spaces.gone'),
									pending.length + failed.length > 0 &&
										t('spaces.goneWaiting'),
								]
									.filter(Boolean)
									.join(' ')}
							</Alert>
						)}
						<QueueStatus spaceId={id} />
						{space?.readOnlyReason && (
							<Alert
								status="warn"
								title={t('spaces.readOnlyTitle')}
							>
								{t(
									space.readOnlyReason === 'SUSPENDED'
										? 'spaces.readOnlySuspended'
										: 'spaces.readOnlyPrivate'
								)}
							</Alert>
						)}
						{empty !== 'offline' && (
							<View className="flex-row items-center gap-2">
								<View className="flex-1">
									<SearchField
										value={search}
										onValueChange={setSearch}
										label={t('stock.search')}
										placeholder={t('stock.search')}
									/>
								</View>
								{writable && (
									<IconButton
										icon={Plus}
										label={t('product.new')}
										variant="outline"
										size="lg"
										onPress={newProduct}
									/>
								)}
							</View>
						)}
						{inventory && !!openCounts && (
							<Button
								variant="outline"
								size="lg"
								block
								leadingIcon={ClipboardList}
								onPress={() =>
									router.push({
										pathname: '/counts',
										params: { spaceId: id },
									})
								}
							>
								{t('count.open', { count: String(openCounts) })}
							</Button>
						)}
						{stock.isPending && online && <Spinner />}
						{stock.isError && (
							<Alert status="danger">{t('stock.error')}</Alert>
						)}
					</View>
				}
				ListEmptyComponent={
					empty === 'offline' ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={CloudOff}
							headingLevel={2}
							title={t('net.offline')}
							description={t('net.neverLoaded')}
							actions={
								<Button
									variant="outline"
									size="lg"
									block
									onPress={stock.refetch}
								>
									{t('net.reload')}
								</Button>
							}
						/>
					) : empty === 'offlineMiss' ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={CloudOff}
							headingLevel={2}
							title={t('net.noCache')}
						/>
					) : empty === 'noMatch' ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={Search}
							headingLevel={2}
							title={
								query
									? t('stock.noMatch', { search: query })
									: t('stock.none')
							}
							description={t('stock.noneText')}
						/>
					) : empty === 'empty' ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={Package}
							headingLevel={2}
							title={t('stock.empty')}
							description={
								writable ? t('stock.emptyText') : undefined
							}
							actions={
								writable && (
									<View className="w-full gap-2">
										<Button
											size="lg"
											block
											leadingIcon={ScanBarcode}
											onPress={() =>
												router.push({
													pathname: '/scan',
													params: { spaceId: id },
												})
											}
										>
											{t('scan.title')}
										</Button>
										<Button
											variant="outline"
											size="lg"
											block
											onPress={newProduct}
										>
											{t('product.new')}
										</Button>
									</View>
								)
							}
						/>
					) : undefined
				}
			/>
			{picking && (
				<PlacePicker
					spaceId={id}
					locationId={locationId}
					onLocation={(next) => {
						setLocationId(next);
						setTold(gone);
						setPicking(false);
					}}
					onClose={() => setPicking(false)}
				/>
			)}
		</View>
	);
}
