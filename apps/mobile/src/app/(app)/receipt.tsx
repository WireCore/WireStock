import { newMovementId } from '@wirestock/client';
import {
	Alert,
	Button,
	EmptyState,
	Field,
	Input,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Check, CloudOff } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
	FlatList,
	KeyboardAvoidingView,
	RefreshControl,
	ScrollView,
	View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArticleScan } from '../../components/order/ArticleScan';
import { LineRow, LineSheet } from '../../components/order/ReceiptLine';
import { ScanButton } from '../../components/order/ScanButton';
import { PageHeader } from '../../components/ui/PageHeader';
import { NoticeBox, type SheetNotice } from '../../components/ui/Sheet';
import { t, useLocale } from '../../i18n';
import type { GqlError } from '../../lib/api';
import { ordersKey } from '../../lib/context';
import { useOnline } from '../../lib/network';
import { useOrder, type Order } from '../../lib/orders';
import { canCreate } from '../../lib/products';
import { queryClient } from '../../lib/queryClient';
import {
	arrivedRows,
	bookReceipt,
	changedText,
	draftOf,
	dropDraft,
	editDraft,
	formOf,
	inputOf,
	newRow,
	openText,
	otherSerials,
	overLines,
	refusalOfRow,
	restsOf,
	rowProblem,
	seenBy,
	storedDraft,
	useDrafts,
	withAllRows,
	withRow,
	type Draft,
	type ReceiptRow,
} from '../../lib/receipts';
import { codeHandover, errorText } from '../../lib/resolveCode';
import { useLocations, useSpace } from '../../lib/spaces';

/// A longer list says nothing more.
const MAX_NAMED = 20;
const named = (list: string[], by = ', ') =>
	[
		...list.slice(0, MAX_NAMED),
		...(list.length > MAX_NAMED ? ['…'] : []),
	].join(by);

/// Books in what came of an order, at the shelf: all lines or none. Also with the
/// module off, as the goods are here, so there is no `ModulePage` around it. What
/// was entered stays on the device until it is booked, so leaving asks nothing.
export default function ReceiptScreen() {
	const locale = useLocale();
	const {
		spaceId,
		id: orderId,
		productId,
	} = useLocalSearchParams<{
		spaceId: string;
		id: string;
		/// Scanned on the list: its line opens.
		productId?: string;
	}>();
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	const space = useSpace(spaceId).data;
	const places = useLocations(spaceId).data;
	const writable = canCreate(space);

	const [openedAt] = useState(Date.now);
	const query = useOrder(spaceId, orderId);
	// Not one that was loaded before: somebody may have booked since.
	const order = query.dataUpdatedAt >= openedAt ? query.data : undefined;
	const stored = useDrafts(spaceId).find((d) => d.orderId === orderId);
	// One for the page and its retries, so that it is booked once.
	const [id, setId] = useState(() => stored?.id ?? newMovementId());
	// Opened twice by a double tap: what the other page began is this one, too.
	if (stored && stored.id !== id) setId(stored.id);
	/// What the page began with: what was seen stays when the order changes.
	const [first, setFirst] = useState<Draft>();
	if (order && !first) setFirst(withAllRows(draftOf(id, order), order));
	// What was sent stays as it is, also when a line is open again.
	const draft =
		order &&
		(stored?.sent
			? stored
			: withAllRows(stored ?? first ?? draftOf(id, order), order));
	const form = draft && formOf(draft);

	const [wanted, setWanted] = useState(productId);
	/// The line whose sheet is open.
	const [target, setTarget] = useState<string>();
	const [scanning, setScanning] = useState(false);
	const [seen] = useState(() => codeHandover());
	const [booking, setBooking] = useState(false);
	// Set synchronously: a double tap comes faster than state updates.
	const sending = useRef(false);
	/// A press found lines to look at.
	const [checked, setChecked] = useState(false);
	/// What a press found; gone with the next change of the form.
	const [said, setSaid] = useState<SheetNotice & { form: string }>();
	/// The form for which more than is open was asked about.
	const [asking, setAsking] = useState<{ form: string; text: string }>();
	const [refused, setRefused] = useState<GqlError>();
	/// What was stored before the open sheet kept its serial numbers.
	const [before, setBefore] = useState<{ draft?: Draft }>();

	const placed = order?.status !== 'draft' && order?.status !== 'cancelled';
	/// The line of an article, rather one of which something is open.
	const lineOf = (product: string) => {
		const lines =
			order?.lines.filter((l) => l.productId === product && !l.gone) ??
			[];
		return lines.find((l) => Number(l.open)) ?? lines[0];
	};
	if (order && space && wanted) {
		setWanted(undefined);
		if (writable && placed) setTarget(lineOf(wanted)?.id);
	}

	const title = t('receipt.title');
	if (!order || !draft) {
		const gone = (query.error as GqlError | null)?.code === 'NOT_FOUND';
		return (
			<View className="flex-1">
				<PageHeader title={title} subtitle={space?.name} />
				<ScrollView
					contentContainerClassName="grow gap-4 px-4 pt-2"
					contentContainerStyle={{ paddingBottom: bottom + 16 }}
					refreshControl={
						<RefreshControl
							refreshing={query.isRefetching}
							onRefresh={() => void query.refetch()}
						/>
					}
				>
					{!online ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={CloudOff}
							headingLevel={2}
							title={t('net.offline')}
							description={t('orders.offline')}
						/>
					) : query.isError ? (
						<>
							<Alert status="danger">
								{gone
									? t('errors.notFound')
									: t('receipt.error')}
							</Alert>
							{stored && (
								<Text variant="muted">{t('receipt.kept')}</Text>
							)}
							<Button
								variant="outline"
								size="lg"
								onPress={() => void query.refetch()}
							>
								{t('net.reload')}
							</Button>
							{stored && gone && (
								<Discard
									unsure={!!stored.sent}
									onDiscard={() => {
										dropDraft(spaceId, orderId);
										router.back();
									}}
								/>
							)}
						</>
					) : (
						<Spinner />
					)}
				</ScrollView>
			</View>
		);
	}
	if (order.receipts.some((r) => r.id === id))
		return (
			<Done
				spaceId={spaceId}
				order={order}
				late={
					stored?.mixed
						? t('receipt.mixedText')
						: stored?.stored ||
							  (stored?.sent && stored.sent.form !== form)
							? t('receipt.storedText')
							: undefined
				}
			/>
		);

	const arrived = arrivedRows(draft, order);
	const rests = restsOf(draft, order, locale);
	// Not while the answer is still to come.
	const waiting = !booking && !!draft.sent;
	const again = draft.sent?.form === form;
	const question = asking?.form === form ? asking : undefined;
	const found =
		said?.form === form
			? said
			: question
				? { status: 'warn' as const, text: question.text }
				: waiting
					? { status: 'warn' as const, text: t('receipt.unsure') }
					: undefined;
	// Also why the button is off.
	const notice: SheetNotice | undefined = online
		? found
		: {
				status: found?.status ?? 'warn',
				text: [found?.text, t('receipt.offline')]
					.filter(Boolean)
					.join(' '),
			};
	const line = order.lines.find((l) => l.id === target);
	const row =
		line && (draft.rows.find((r) => r.lineId === line.id) ?? newRow(line));

	const say = (of: Draft, text: string, status: SheetNotice['status']) =>
		setSaid({ form: formOf(of), text, status });
	const change = (row: ReceiptRow) => {
		if (refused?.lineId === row.lineId) setRefused(undefined);
		editDraft(spaceId, withRow(draft, row, places));
	};
	const leave = () => {
		setBefore(undefined);
		setTarget(undefined);
		seen.close();
	};
	/// Without "Übernehmen": what the sheet kept goes, too.
	const close = () => {
		if (before?.draft) editDraft(spaceId, before.draft);
		else if (before) dropDraft(spaceId, orderId);
		leave();
	};
	/// Scanned numbers are not lost with a killed app.
	function keepSerials(row: ReceiptRow, serials: string[] | null) {
		if (!draft || JSON.stringify(serials) === JSON.stringify(row.serials))
			return;
		if (!before) setBefore({ draft: stored });
		editDraft(spaceId, withRow(draft, { ...row, serials }, places));
	}
	/// Names what is open now; true when it was another amount before.
	function tellChanged(of: Draft, now: Order): boolean {
		const items = changedText(of, now, locale);
		if (!items) return false;
		// Said once: the next press is meant.
		editDraft(spaceId, seenBy(of, now));
		say(of, t('receipt.changed', { items }), 'warn');
		return true;
	}
	const askOver = (of: Draft, now: Order) =>
		setAsking({
			form: formOf(of),
			text: t('receipt.over', {
				items: named(
					overLines(of, now, locale).map((o) => o.text),
					'; '
				),
			}),
		});

	/// `sure`: more than is open was confirmed.
	async function submit(sure = false) {
		if (!order || !draft || !online || sending.current) return;
		setSaid(undefined);
		setAsking(undefined);
		// Sent without an answer: exactly the same once more.
		let input = again ? draft.sent?.input : undefined;
		if (!input) {
			const wrong = order.lines.filter((l) => {
				const row = draft.rows.find((r) => r.lineId === l.id);
				return (
					row &&
					rowProblem(
						spaceId,
						space,
						l,
						row,
						places,
						locale,
						otherSerials(draft, order, l)
					)
				);
			});
			setChecked(wrong.length > 0);
			if (wrong.length)
				return say(
					draft,
					t('receipt.check', {
						names: named(wrong.map((l) => l.name)),
					}),
					'danger'
				);
			if (!arrived.length)
				return say(draft, t('receipt.nothing'), 'danger');
			if (tellChanged(draft, order)) return;
			if (!sure && overLines(draft, order, locale).length)
				return askOver(draft, order);
			input = inputOf(
				draft,
				order,
				space,
				sure ? overLines(draft, order, locale).map((o) => o.id) : []
			);
		}
		sending.current = true;
		setBooking(true);
		setScanning(false);
		try {
			const outcome = await bookReceipt(spaceId, order, draft, input);
			setRefused(undefined);
			// The page says so by itself.
			if (outcome.kind !== 'refused') return;
			const { error } = outcome;
			const of = storedDraft(spaceId, orderId) ?? draft;
			const now =
				queryClient.getQueryData<Order>(
					ordersKey(spaceId, 'one', orderId)
				) ?? order;
			const refusedLine = now.lines.find((l) => l.id === error.lineId);
			const row = of.rows.find((r) => r.lineId === error.lineId);
			if (refusedLine && row) {
				setRefused(error);
				say(
					of,
					t('receipt.refused', {
						name: refusedLine.name,
						text: refusalOfRow(row, error, locale).text,
					}),
					'danger'
				);
			} else if (error.reason === 'RECEIPT_STORED')
				say(
					of,
					t(of.mixed ? 'receipt.mixedText' : 'receipt.storedText'),
					'warn'
				);
			else if (error.lines && tellChanged(of, now)) return;
			else if (error.reason === 'RECEIPT_OVER') askOver(of, now);
			// An earlier try may still be booked.
			else if (of.sent)
				say(of, `${errorText(error)} ${t('receipt.unsure')}`, 'warn');
			else
				say(
					of,
					t('receipt.refusedAll', {
						text:
							error.reason === 'ORDER_NOT_PLACED'
								? t('receipt.notPlaced')
								: errorText(error),
					}),
					'danger'
				);
		} catch {
			// E.g. a full disk: nothing was sent.
			say(draft, t('errors.generic'), 'danger');
		} finally {
			sending.current = false;
			setBooking(false);
		}
	}

	// Not while it may be booked and can be sent again: another one would be a second
	// receipt.
	const discard =
		stored && (!stored.sent || !placed || (space && !writable)) ? (
			<Discard
				unsure={!!stored.sent}
				disabled={booking}
				onDiscard={() => {
					dropDraft(spaceId, orderId);
					// Anew from what is open now.
					setFirst(undefined);
					setRefused(undefined);
				}}
			/>
		) : undefined;

	return (
		<KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
			<PageHeader title={title} subtitle={space?.name} />
			{scanning && (
				<ArticleScan
					spaceId={spaceId}
					paused={!!line}
					seen={seen}
					onFound={({ code, product }) => {
						const hit = product && lineOf(product.id);
						if (!hit)
							return {
								text: product
									? t('receipt.notOrdered', {
											name: product.name,
										})
									: t('receipt.notHere', { code }),
							};
						// Still in front of the camera when the sheet closes.
						seen.add(code);
						setTarget(hit.id);
					}}
				/>
			)}
			<FlatList
				className="flex-1"
				data={order.lines}
				keyExtractor={(l) => l.id}
				keyboardShouldPersistTaps="handled"
				contentContainerClassName="px-4 pb-4"
				contentContainerStyle={
					writable && placed
						? undefined
						: { paddingBottom: bottom + 16 }
				}
				refreshControl={
					<RefreshControl
						refreshing={query.isRefetching}
						onRefresh={() => void query.refetch()}
					/>
				}
				ListHeaderComponent={
					<View className="gap-3 pb-2 pt-2">
						<View>
							<Text className="font-sans-semibold text-base">
								{order.supplier.name}
							</Text>
							{order.number && (
								<Text className="text-[13px] text-muted">
									{t('receipt.order', {
										number: order.number,
									})}
								</Text>
							)}
						</View>
						{!placed ? (
							<Alert status="warn">
								{t('receipt.notPlaced')}
							</Alert>
						) : space && !writable ? (
							<Alert status="info">
								{t(
									space.readOnlyReason
										? 'receipt.readOnly'
										: 'receipt.viewer'
								)}
							</Alert>
						) : (
							!order.lines.some((l) => Number(l.open)) && (
								<Alert status="info">
									{t('receipt.noneOpen')}
								</Alert>
							)
						)}
					</View>
				}
				renderItem={({ item }) => (
					<LineRow
						spaceId={spaceId}
						space={space}
						line={item}
						row={
							writable
								? draft.rows.find((r) => r.lineId === item.id)
								: undefined
						}
						places={places}
						others={otherSerials(draft, order, item)}
						refusal={
							refused?.lineId === item.id ? refused : undefined
						}
						checked={checked}
						disabled={booking}
						onChange={change}
						onPress={
							writable && placed
								? () => setTarget(item.id)
								: undefined
						}
					/>
				)}
				ListFooterComponent={
					writable ? (
						<View className="gap-4 pt-4">
							{placed && (
								<Field label={t('receipt.note')} optional>
									<Input
										value={draft.note}
										onChangeText={(note) =>
											editDraft(spaceId, {
												...draft,
												note,
											})
										}
										maxLength={255}
										autoCapitalize="none"
										autoCorrect={false}
										disabled={booking}
										size="lg"
									/>
								</Field>
							)}
							{placed && rests.length > 0 && (
								<Alert
									status="info"
									title={t('receipt.rests', {
										items: named(rests),
									})}
								>
									{t('receipt.restsText')}
								</Alert>
							)}
							{discard}
						</View>
					) : (
						discard
					)
				}
			/>
			{writable && placed && (
				<View
					className="gap-2 border-t border-line px-4 pt-3"
					style={{ paddingBottom: bottom + 12 }}
				>
					<NoticeBox notice={notice} />
					{/* Not in the place of the other: a double tap is no answer. */}
					{question && (
						<Button
							variant="outline"
							size="lg"
							className="h-auto min-h-12 py-2"
							block
							disabled={!online}
							onPress={() => void submit(true)}
						>
							{t('receipt.overYes')}
						</Button>
					)}
					<Button
						size="lg"
						className="h-auto min-h-12 py-2"
						block
						disabled={!online}
						loading={booking}
						onPress={() => void submit()}
					>
						{waiting && again
							? t('receipt.again')
							: !arrived.length
								? t('receipt.book')
								: arrived.length === 1
									? t('receipt.bookOne')
									: t('receipt.bookMany', {
											count: String(arrived.length),
										})}
					</Button>
					<ScanButton scanning={scanning} onChange={setScanning} />
				</View>
			)}
			{line && row && writable && (
				<LineSheet
					key={line.id}
					spaceId={spaceId}
					line={line}
					row={row}
					places={places}
					refusal={refused?.lineId === line.id ? refused : undefined}
					onRead={(code) => seen.add(code)}
					onSerials={(serials) => keepSerials(row, serials)}
					onApply={(next) => {
						change(next);
						leave();
					}}
					onClose={close}
				/>
			)}
		</KeyboardAvoidingView>
	);
}

/// Deletes what was typed, after a question.
function Discard({
	unsure,
	disabled,
	onDiscard,
}: {
	/// It was sent without an answer.
	unsure: boolean;
	disabled?: boolean;
	onDiscard: () => void;
}) {
	const [asking, setAsking] = useState(false);
	return asking ? (
		<Alert
			status="warn"
			actions={
				<View className="flex-row flex-wrap gap-2">
					<Button
						variant="outline"
						className="min-h-11"
						onPress={() => setAsking(false)}
					>
						{t('sheet.stay')}
					</Button>
					<Button
						variant="outline"
						className="min-h-11"
						disabled={disabled}
						onPress={() => {
							setAsking(false);
							onDiscard();
						}}
					>
						{t('booking.discard')}
					</Button>
				</View>
			}
		>
			{t(unsure ? 'receipt.discardUnsure' : 'receipt.discardAsk')}
		</Alert>
	) : (
		<Button
			variant="text"
			className="min-h-11 self-start"
			onPress={() => setAsking(true)}
		>
			{t('receipt.discard')}
		</Button>
	);
}

/// It is booked, whether the answer came or the order names it now. There is no
/// form any more: a second press would be a second receipt.
function Done({
	spaceId,
	order,
	late,
}: {
	spaceId: string;
	order: Order;
	/// What to know when the form was changed after it was sent.
	late: string | undefined;
}) {
	const locale = useLocale();
	const { bottom } = useSafeAreaInsets();
	// What was typed goes now, and with it how this is known.
	const [text] = useState(late);
	useEffect(() => dropDraft(spaceId, order.id), [spaceId, order.id]);
	const open = order.lines
		.filter((l) => Number(l.open))
		.map((l) => `${openText(l, locale)} ${l.name}`);
	return (
		<View className="flex-1">
			<PageHeader
				title={t('receipt.title')}
				subtitle={order.supplier.name}
			/>
			<ScrollView
				contentContainerClassName="grow justify-center gap-4 px-4 pt-2"
				contentContainerStyle={{ paddingBottom: bottom + 16 }}
			>
				<EmptyState
					icon={Check}
					headingLevel={2}
					title={t(text ? 'receipt.stored' : 'receipt.done')}
					description={text}
				/>
				{open.length ? (
					<Alert
						status="info"
						title={t('receipt.rests', { items: named(open) })}
					>
						{t('receipt.restsText')}
					</Alert>
				) : (
					<Alert status="success">{t('receipt.doneAll')}</Alert>
				)}
				<Button
					size="lg"
					className="h-auto min-h-12 py-2"
					block
					onPress={() =>
						router.dismissTo({
							pathname: '/orders',
							params: { spaceId },
						})
					}
				>
					{t('receipt.toOrders')}
				</Button>
				<Button
					variant="outline"
					size="lg"
					className="h-auto min-h-12 py-2"
					block
					onPress={() => router.dismissTo(`/space/${spaceId}`)}
				>
					{t('scan.toStock')}
				</Button>
			</ScrollView>
		</View>
	);
}
