import {
	Alert,
	Badge,
	Button,
	EmptyState,
	Progress,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CloudOff, Truck } from 'lucide-react-native';
import { useState } from 'react';
import {
	KeyboardAvoidingView,
	Pressable,
	RefreshControl,
	SectionList,
	View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ModulePage } from '../../components/nav/ModulePage';
import { ArticleScan } from '../../components/order/ArticleScan';
import { ScanButton } from '../../components/order/ScanButton';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale } from '../../i18n';
import { isOff } from '../../lib/more';
import { useOnline } from '../../lib/network';
import {
	openOrders,
	useOrders,
	waitingFor,
	type OpenOrder,
} from '../../lib/orders';
import { useDrafts, type Draft } from '../../lib/receipts';
import { useSpace } from '../../lib/spaces';
import { dateText } from '../../lib/stock';

/// The orders that are on their way. They are made in the web app. What was
/// ordered arrives also with the module off.
export default function OrdersScreen() {
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	const space = useSpace(spaceId).data;
	const { data } = useOrders(spaceId);
	const drafts = useDrafts(spaceId);
	return (
		<ModulePage
			spaceId={spaceId}
			module="orders"
			still={
				drafts.length > 0 ||
				(data ? data.length > 0 : !!space?.hasOrders)
			}
		>
			<Orders />
		</ModulePage>
	);
}

/// An order, or a receipt of one that is no longer open.
type Item = { id: string; order?: OpenOrder; draft?: Draft };

function Orders() {
	useLocale();
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	const space = useSpace(spaceId).data;
	const { data, isError, isRefetching, refetch } = useOrders(spaceId, true);
	const drafts = useDrafts(spaceId);
	const [scanning, setScanning] = useState(false);
	/// Only those that wait for this article.
	const [article, setArticle] = useState<{ id: string; name: string }>();
	const { next, later } = openOrders(
		data && article ? waitingFor(data, article.id) : (data ?? [])
	);
	const itemOf = (order: OpenOrder): Item => ({
		id: order.id,
		order,
		draft: drafts.find((d) => d.orderId === order.id),
	});
	const started = article
		? []
		: drafts.filter((d) => !data?.some((o) => o.id === d.orderId));
	const sections = [
		{
			title: t('orders.startedTitle'),
			data: started.map((draft): Item => ({ id: draft.orderId, draft })),
		},
		{ title: t('orders.next'), data: next.map(itemOf) },
		{ title: t('orders.later'), data: later.map(itemOf) },
	].filter((s) => s.data.length);

	function open(id: string, productId = article?.id) {
		// The camera must not stay on under the next page.
		setScanning(false);
		router.push({
			pathname: '/receipt',
			params: { spaceId, id, ...(productId && { productId }) },
		});
	}

	return (
		<KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
			<PageHeader title={t('orders.title')} subtitle={space?.name} />
			{scanning && data && (
				<ArticleScan
					spaceId={spaceId}
					onFound={({ code, product }) => {
						if (!product)
							return { text: t('orders.unknown', { code }) };
						const [first, ...more] = waitingFor(data, product.id);
						if (!first)
							return {
								text: t('orders.notWaiting', {
									name: product.name,
								}),
							};
						if (!more.length) open(first.id, product.id);
						else {
							setScanning(false);
							setArticle(product);
						}
					}}
				/>
			)}
			<SectionList
				className="flex-1"
				sections={sections}
				keyExtractor={(item) => item.id}
				stickySectionHeadersEnabled={false}
				keyboardShouldPersistTaps="handled"
				contentContainerClassName="grow px-4 pb-4"
				refreshControl={
					<RefreshControl
						refreshing={isRefetching}
						onRefresh={() => void refetch()}
					/>
				}
				ListHeaderComponent={
					<View className="gap-3">
						{isOff(space, 'orders') && (
							<Alert status="info">{t('orders.off')}</Alert>
						)}
						{data && !online && (
							<Alert status="warn" title={t('net.offline')}>
								{t('orders.offline')}
							</Alert>
						)}
						{data && online && isError && (
							<Alert status="danger">{t('orders.error')}</Alert>
						)}
						{article && (
							<Alert
								status="info"
								actions={
									<Button
										variant="outline"
										className="min-h-11 self-start"
										onPress={() => setArticle(undefined)}
									>
										{t('orders.all')}
									</Button>
								}
							>
								{t('orders.waiting', { name: article.name })}
							</Alert>
						)}
					</View>
				}
				renderSectionHeader={({ section }) => (
					<Text variant="label" role="heading" className="pb-2 pt-4">
						{section.title}
					</Text>
				)}
				renderItem={({ item }) => (
					<OrderCard {...item} onPress={() => open(item.id)} />
				)}
				ListEmptyComponent={
					data ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={Truck}
							headingLevel={2}
							title={
								article
									? t('orders.notWaiting', {
											name: article.name,
										})
									: t('orders.none')
							}
							description={
								article ? undefined : t('orders.noneText')
							}
						/>
					) : !online ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={CloudOff}
							headingLevel={2}
							title={t('net.offline')}
							description={t('orders.offline')}
						/>
					) : isError ? (
						<View className="pt-4">
							<Alert status="danger">{t('orders.error')}</Alert>
						</View>
					) : (
						<Spinner />
					)
				}
			/>
			{!!data?.length && (
				<View
					className="border-t border-line px-4 pt-3"
					style={{ paddingBottom: bottom + 12 }}
				>
					<ScanButton scanning={scanning} onChange={setScanning} />
				</View>
			)}
		</KeyboardAvoidingView>
	);
}

function OrderCard({
	order,
	draft,
	onPress,
}: Pick<Item, 'order' | 'draft'> & { onPress: () => void }) {
	const locale = useLocale();
	const name = order?.supplier.name ?? draft?.order.supplier ?? '';
	const number = order ? order.number : draft?.order.number;
	const badge = order?.overdue
		? { variant: 'danger' as const, text: t('orders.overdue') }
		: order?.status === 'partial'
			? { variant: 'warn' as const, text: t('orders.partial') }
			: order && { variant: 'info' as const, text: t('orders.ordered') };
	const progress =
		order &&
		t('orders.progress', {
			received: String(order.receivedCount),
			all: String(order.lineCount),
		});
	const detail = [
		number,
		order &&
			(order.deliveryOn
				? t('orders.expectedOn', {
						date: dateText(order.deliveryOn, locale),
					})
				: t('orders.noDate')),
		order?.receivedCount ? progress : undefined,
	]
		.filter(Boolean)
		.join(', ');
	const receipt = draft && t(draft.sent ? 'orders.unsure' : 'orders.started');
	return (
		<Pressable
			onPress={onPress}
			accessibilityRole="button"
			accessibilityLabel={[name, badge?.text, detail, receipt]
				.filter(Boolean)
				.join(', ')}
			className="mb-3 gap-3 rounded-2xl border border-line-2 bg-card p-4 active:opacity-80"
		>
			<View className="flex-row items-center gap-2">
				<Text className="flex-1 font-sans-semibold text-base">
					{name}
				</Text>
				{badge && <Badge variant={badge.variant}>{badge.text}</Badge>}
			</View>
			<Text className="text-[13px] text-muted">{detail}</Text>
			{receipt && (
				<Badge
					variant={draft.sent ? 'warn' : 'outline'}
					className="self-start"
				>
					{receipt}
				</Badge>
			)}
			{order && (
				<Progress
					value={order.receivedCount}
					max={Math.max(order.lineCount, 1)}
					label={progress}
					hideLabel
					showValue={false}
					size="xs"
				/>
			)}
		</Pressable>
	);
}
