import {
	Alert,
	Button,
	EmptyState,
	IconButton,
	Progress,
	SearchField,
	Text,
} from '@wirecore/wirelayer-native';
import { newMovementId } from '@wirestock/client';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import {
	Check,
	ClipboardList,
	Keyboard,
	ScanBarcode,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
	KeyboardAvoidingView,
	Pressable,
	SectionList,
	Vibration,
	View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';
import { QueueStatus } from '../../components/booking/QueueStatus';
import { CountRow } from '../../components/count/CountRow';
import {
	CountSheet,
	type CountTarget,
} from '../../components/count/CountSheet';
import { NoCount } from '../../components/count/NoCount';
import { useCountRefresh } from '../../components/count/useCountRefresh';
import { CodeEntry } from '../../components/scan/CodeEntry';
import { ProductForm } from '../../components/scan/ProductForm';
import { Scanner } from '../../components/scan/Scanner';
import { ListRow } from '../../components/ui/ListRow';
import { ModulePage } from '../../components/nav/ModulePage';
import { PageHeader } from '../../components/ui/PageHeader';
import { Sheet } from '../../components/ui/Sheet';
import { t, useLocale } from '../../i18n';
import { fold } from '../../lib/copy';
import {
	canCount,
	linesByPlace,
	presetPlace,
	progressOf,
	scanToCount,
	useCounts,
	useFoundProducts,
	type CountScan,
	type ShownLine,
} from '../../lib/counts';
import type { Notice, Source } from '../../lib/labels';
import { locationPath, locationRows } from '../../lib/nav';
import { useOnline } from '../../lib/network';
import { canCreate, UNITS, useCreateProduct } from '../../lib/products';
import { ofSpace, useQueue } from '../../lib/queue';
import { codeGuard, codeHandover } from '../../lib/resolveCode';
import { useLocations, useSpace } from '../../lib/spaces';

/// A scan that opens nothing feels different, as in the scan mode.
const REFUSED = [0, 60, 80, 60];

type Unknown = Extract<CountScan, { kind: 'new' }>;

/// Counts at the shelf: scan the next product or tap it. Everything goes through
/// the queue, so it works without a network.
export default function CountScreen() {
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	return (
		<ModulePage spaceId={spaceId} module="inventory">
			<Count />
		</ModulePage>
	);
}

function Count() {
	useLocale();
	const { spaceId, id } = useLocalSearchParams<{
		spaceId: string;
		id: string;
	}>();
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	const space = useSpace(spaceId).data;
	const locations = useLocations(spaceId).data ?? [];
	const counts = useCounts(spaceId);
	const count = counts.data?.find((c) => c.id === id);
	const { failed: refused } = ofSpace(spaceId, useQueue());
	const [scanning, setScanning] = useState<'camera' | 'typed'>();
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>();
	const [saved, setSaved] = useState<string>();
	/// The place whose label was scanned: what follows is counted there.
	const [held, setHeld] = useState<{ id: string; name: string }>();
	const [lastPlace, setLastPlace] = useState<string>();
	const [target, setTarget] = useState<CountTarget>();
	const [unknown, setUnknown] = useState<Unknown>();
	const [search, setSearch] = useState('');
	const [debounced, setDebounced] = useState('');
	const found = useFoundProducts(spaceId, debounced.trim());
	const guard = useRef(codeGuard()).current;
	// Set synchronously: the camera fires faster than state updates.
	const working = useRef(false);
	const success = useResolveClassNames('text-success').color as string;
	const onAccent = useResolveClassNames('text-on-accent').color as string;

	const navigation = useNavigation();
	// For the answer of a scan, which may come after a tap opened a sheet.
	const sheetOpen = useRef(false);
	/// The sheet of devices is open, which has a camera of its own.
	const [devices, setDevices] = useState(false);
	/// What was read for that sheet: it may still be in front of the camera.
	const seen = useRef(codeHandover()).current;
	const last = useRef<string>(undefined);

	useCountRefresh(spaceId);
	useEffect(() => {
		sheetOpen.current = !!target || !!unknown;
	}, [target, unknown]);
	useEffect(() => {
		const timer = setTimeout(() => setDebounced(search), 300);
		return () => clearTimeout(timer);
	}, [search]);

	if (!count)
		return (
			<NoCount
				title={t('count.title')}
				spaceId={spaceId}
				counts={counts}
			/>
		);

	const writable = canCount(space, count);
	const { counted, total } = progressOf(count);
	const progress = t('count.progress', {
		counted: String(counted),
		total: String(total),
	});
	const wanted = fold(search.trim());
	const sections = linesByPlace(
		wanted
			? count.lines.filter((l) => fold(l.product.name).includes(wanted))
			: count.lines,
		locationRows(locations).map((l) => l.id)
	);
	const listed = new Set(
		count.lines.map((l) => `${l.location.id}:${l.product.id}`)
	);
	// Those that a place of the count does not list.
	const others =
		writable && wanted
			? found.filter((p) =>
					count.locationIds.some((l) => !listed.has(`${l}:${p.id}`))
				)
			: [];

	/// Opens the count of a product that was scanned or searched.
	function open(
		product: CountTarget['product'],
		{
			unitId,
			device,
			unlisted,
		}: {
			unitId?: string;
			device?: CountTarget['device'];
			unlisted?: boolean;
		} = {}
	) {
		setTarget({
			id: newMovementId(),
			product,
			unitId,
			device,
			placeId: presetPlace(count!, product.id, {
				held: held?.id,
				last: lastPlace,
				unlisted,
			}),
			...(count!.locationIds.length > 1 && { choose: true }),
		});
	}

	/// Whether it was a hit.
	async function scan(content: string, source: Source): Promise<boolean> {
		if (!space || !content.trim() || working.current) return false;
		working.current = true;
		setBusy(true);
		setNotice(undefined);
		setSaved(undefined);
		const outcome = await scanToCount(
			spaceId,
			space,
			count!,
			content,
			online,
			source
		);
		working.current = false;
		setBusy(false);
		// The person went on by hand: not over what they do now.
		if (sheetOpen.current || !navigation.isFocused()) return false;
		if (outcome.kind === 'notice') {
			Vibration.vibrate(REFUSED);
			setNotice(outcome.notice);
			return false;
		}
		Vibration.vibrate(60);
		if (outcome.kind === 'place') setHeld(outcome.place);
		else if (outcome.kind === 'new') setUnknown(outcome);
		else
			open(outcome.product, {
				unitId: outcome.unit?.id,
				device: outcome.device,
			});
		return true;
	}

	function closeTarget() {
		setTarget(undefined);
		if (!devices) return;
		setDevices(false);
		// The camera starts anew, and the guard has not seen them meanwhile.
		if (last.current) seen.add(last.current);
		seen.close();
	}

	function onCamera(code: string, source: Source) {
		// The guard first: it has to see every report.
		if (!guard(code) || target || unknown) return;
		if (seen.has(code)) return;
		last.current = code;
		void scan(code, source);
	}

	return (
		<KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
			<PageHeader
				title={t('count.title')}
				subtitle={space?.name}
				actions={
					writable &&
					scanning && (
						<IconButton
							icon={scanning === 'typed' ? ScanBarcode : Keyboard}
							label={t(
								scanning === 'typed'
									? 'scanMode.camera'
									: 'scan.manual'
							)}
							variant="text"
							size="lg"
							onPress={() =>
								setScanning(
									scanning === 'typed' ? 'camera' : 'typed'
								)
							}
						/>
					)
				}
			/>
			<View className="gap-2.5 px-4 py-2">
				<View className="flex-row justify-between gap-3">
					<Text
						className="min-w-0 flex-1 font-sans-semibold"
						numberOfLines={2}
					>
						{count.name}
					</Text>
					<Text variant="muted">{progress}</Text>
				</View>
				<Progress
					value={counted}
					max={Math.max(total, 1)}
					label={progress}
					hideLabel
					showValue={false}
					size="xs"
				/>
			</View>
			{writable && scanning && (
				<>
					{scanning === 'typed' ? (
						<View className="px-4 pb-1">
							<CodeEntry
								busy={busy}
								many
								onCode={(code) => scan(code, 'typed')}
							/>
						</View>
					) : devices ? (
						<View className="h-48" />
					) : (
						<Scanner compact onCode={onCamera} />
					)}
					<View
						className="min-h-11 flex-row items-center gap-2 px-4 py-2"
						accessibilityLiveRegion="polite"
					>
						{saved && <Check size={18} color={success} />}
						<Text
							className={
								saved
									? 'shrink font-sans-semibold'
									: 'text-muted'
							}
							numberOfLines={1}
						>
							{busy
								? t('scan.looking')
								: (saved ?? t('scan.hint'))}
						</Text>
					</View>
				</>
			)}
			{writable && (notice || held) && (
				<View className="gap-2 px-4 pb-2">
					{notice && (
						<Alert
							status="warn"
							title={notice.title && t(notice.title)}
						>
							{notice.text}
						</Alert>
					)}
					{held && (
						<Alert
							status="info"
							actions={
								<Button
									variant="outline"
									className="min-h-11 self-start"
									onPress={() => setHeld(undefined)}
								>
									{t('count.placeRelease')}
								</Button>
							}
						>
							{t('count.placeHeld', { place: held.name })}
						</Alert>
					)}
				</View>
			)}
			<SectionList
				className="flex-1"
				sections={sections}
				keyExtractor={(line: ShownLine) => line.id}
				stickySectionHeadersEnabled={false}
				keyboardShouldPersistTaps="handled"
				contentContainerClassName="grow px-4 pb-4"
				contentContainerStyle={
					writable ? undefined : { paddingBottom: bottom + 16 }
				}
				renderSectionHeader={({
					section,
				}: {
					section: (typeof sections)[number];
				}) =>
					count.locationIds.length > 1 ? (
						<Text
							variant="label"
							role="heading"
							className="pb-1 pt-4"
						>
							{locationPath(locations, section.placeId) ??
								section.data[0]?.location.name}
						</Text>
					) : null
				}
				renderItem={({ item }: { item: ShownLine }) => (
					<CountRow
						line={item}
						onPress={
							writable
								? () =>
										setTarget({
											id: newMovementId(),
											product: item.product,
											placeId: item.location.id,
										})
								: undefined
						}
					/>
				)}
				ListHeaderComponent={
					<View className="gap-3 py-1">
						{refused.length > 0 && (
							<QueueStatus spaceId={spaceId} />
						)}
						{count.status === 'submitted' ? (
							<Alert status="info">
								{t('count.submittedText')}
							</Alert>
						) : (
							space &&
							!canCreate(space) && (
								<Alert status="info">
									{t(
										space.readOnlyReason
											? 'count.readOnly'
											: 'count.viewer'
									)}
								</Alert>
							)
						)}
						<SearchField
							value={search}
							onValueChange={setSearch}
							label={t('count.search')}
							placeholder={t('count.search')}
							size="lg"
						/>
					</View>
				}
				ListFooterComponent={
					others.length > 0 ? (
						<View className="pt-4">
							<Text variant="label" role="heading">
								{t('count.notListed')}
							</Text>
							<Text variant="muted" className="pb-1">
								{t('count.notListedText')}
							</Text>
							<View className="-mx-4">
								{others.map((p) => (
									<ListRow
										key={p.id}
										title={p.name}
										subtitle={p.category ?? undefined}
										imageUrl={p.imageUrl}
										onPress={() =>
											open(p, { unlisted: true })
										}
									/>
								))}
							</View>
						</View>
					) : undefined
				}
				ListEmptyComponent={
					others.length ? undefined : (
						<EmptyState
							className="flex-1 justify-center"
							icon={ClipboardList}
							headingLevel={2}
							title={t(wanted ? 'count.noMatch' : 'count.empty')}
							description={
								writable && !wanted
									? t('count.emptyText')
									: undefined
							}
						/>
					)
				}
			/>
			{writable && (
				<View
					className="gap-2 border-t border-line px-4 pt-3"
					style={{ paddingBottom: bottom + 12 }}
				>
					{scanning ? (
						<Button
							variant="outline"
							size="lg"
							className="h-auto min-h-12 py-2"
							block
							onPress={() => {
								setScanning(undefined);
								setNotice(undefined);
								setSaved(undefined);
							}}
						>
							{t('count.stopScan')}
						</Button>
					) : (
						// Local: WireLayer's Button has no accent colour.
						<Pressable
							accessibilityRole="button"
							onPress={() => setScanning('camera')}
							className="min-h-12 flex-row items-center justify-center gap-2 rounded-full bg-accent px-5 active:opacity-80"
						>
							<ScanBarcode size={20} color={onAccent} />
							<Text className="shrink text-center font-sans-semibold text-base text-on-accent">
								{t('count.scan')}
							</Text>
						</Pressable>
					)}
					<Button
						variant="outline"
						size="lg"
						block
						className="h-auto min-h-12 py-2"
						onPress={() =>
							router.push({
								pathname: '/count-end',
								params: { spaceId, id },
							})
						}
					>
						{t('count.finish')}
					</Button>
				</View>
			)}
			{target && space && (
				<CountSheet
					key={target.id}
					spaceId={spaceId}
					space={space}
					count={count}
					stock={counts.stock}
					locations={locations}
					target={target}
					onDevices={() => setDevices(true)}
					onRead={(code) => seen.add(code)}
					onClose={closeTarget}
					onSaved={({ name, placeId }) => {
						closeTarget();
						setLastPlace(placeId);
						setSaved(`${t('count.counted')}: ${name}`);
					}}
				/>
			)}
			{unknown && (
				<NewProduct
					spaceId={spaceId}
					unknown={unknown}
					onCreated={(product) => {
						setUnknown(undefined);
						open(product);
					}}
					onClose={() => setUnknown(undefined)}
				/>
			)}
		</KeyboardAvoidingView>
	);
}

/// Names a code that nobody knows, to count it then.
function NewProduct({
	spaceId,
	unknown: { code, suggestion },
	onCreated,
	onClose,
}: {
	spaceId: string;
	unknown: Unknown;
	onCreated: (product: CountTarget['product']) => void;
	onClose: () => void;
}) {
	const create = useCreateProduct(spaceId);
	const space = useSpace(spaceId).data;
	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('product.newTitle')}
			description={code}
			closeLabel={t('booking.close')}
		>
			<View className="px-3 py-2">
				<ProductForm
					space={space}
					initial={{
						name: suggestion?.name ?? '',
						baseUnit: UNITS[0],
						code,
					}}
					suggested={!!suggestion}
					busy={create.isPending}
					error={create.error}
					onSubmit={(draft) =>
						create.mutate(
							{
								...draft,
								wcpdProductId:
									suggestion?.wcpdProductId ?? null,
							},
							// Not once the sheet was closed.
							{ onSuccess: onCreated }
						)
					}
				/>
			</View>
		</Sheet>
	);
}
