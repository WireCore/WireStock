import { Alert, Button, IconButton, Text } from '@wirecore/wirelayer-native';
import { formatQuantity, formatUnits } from '@wirestock/client';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { Check, Keyboard, ScanBarcode } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
	KeyboardAvoidingView,
	ScrollView,
	Vibration,
	View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';
import { PlaceField } from '../../components/booking/PlaceField';
import { CodeEntry } from '../../components/scan/CodeEntry';
import { LineRow, LineSheet } from '../../components/scan/ScanLines';
import { Scanner } from '../../components/scan/Scanner';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale } from '../../i18n';
import type { Notice, Source } from '../../lib/labels';
import { useOnline } from '../../lib/network';
import { placesNow } from '../../lib/places';
import { canCreate } from '../../lib/products';
import { ask, usePrompt } from '../../lib/prompt';
import { ofSpace, useQueue } from '../../lib/queue';
import { codeGuard } from '../../lib/resolveCode';
import {
	bookScanList,
	checkLines,
	clearLines,
	heldPlace,
	isReady,
	scanInto,
	setScanPlace,
	useScanList,
	wantsSerials,
} from '../../lib/scanList';
import { useLocations, useSpace } from '../../lib/spaces';

/// A failed scan feels different from a counted one.
const REFUSED = [0, 60, 80, 60];

/// Scans one item after the other for one place and books them together. The
/// list is on the device until it is booked or thrown away.
export default function ScanMode() {
	const locale = useLocale();
	const { spaceId, placeId, placeName } = useLocalSearchParams<{
		spaceId: string;
		/// Opened for this place, from its label.
		placeId?: string;
		placeName?: string;
	}>();
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	const space = useSpace(spaceId).data;
	const locations = useLocations(spaceId).data;
	const { place: chosen, lines } = useScanList(spaceId);
	// A place that was deleted since is none; without the list it may be there.
	const place = locations
		? locations.find((l) => l.id === chosen?.id)
		: chosen
			? { ...chosen, parent: null }
			: undefined;
	const [looking, setLooking] = useState(0);
	const [typing, setTyping] = useState(false);
	const [touched, setTouched] = useState(false);
	const [notice, setNotice] = useState<Notice | null>(() => {
		const held = heldPlace(spaceId);
		return placeId && held && held.id !== placeId
			? { text: t('scanMode.placeKept', { place: held.name }) }
			: null;
	});
	const [last, setLast] = useState<string>();
	const [booked, setBooked] = useState(0);
	const [failed, setFailed] = useState(false);
	const [leaving, setLeaving] = useState(false);
	const [editing, setEditing] = useState<string>();
	const [booking, setBooking] = useState(false);
	const [creating, setCreating] = useState(false);
	const asked = usePrompt() !== null;
	const { pending, failed: refused } = ofSpace(spaceId, useQueue());
	const guard = useRef(codeGuard()).current;
	/// The code of a box whose serial number was just scanned in the sheet: it is
	/// still in front of the camera, and no further piece.
	const seen = useRef<{ code: string | null; until: number }>(undefined);
	const success = useResolveClassNames('text-success').color as string;

	useEffect(() => {
		if (placeId && placeName && !heldPlace(spaceId))
			setScanPlace(spaceId, { id: placeId, name: placeName });
	}, [spaceId, placeId, placeName]);
	// What changed since the list was left; asked again before booking.
	useEffect(() => {
		void checkLines(spaceId, online).catch(() => undefined);
	}, [spaceId, online]);

	usePreventRemove(lines.length > 0 && !leaving, ({ repeat }) => {
		void ask({ kind: 'scanList', count: lines.length }).then((drop) => {
			// Closed without an answer: stay here.
			if (drop === null) return;
			if (drop) clearLines(spaceId);
			setLeaving(true);
			repeat();
		});
	});

	/// Whether it was counted.
	async function scan(content: string, source: Source): Promise<boolean> {
		if (!space) return false;
		setNotice(null);
		setBooked(0);
		setLooking((n) => n + 1);
		const outcome = await scanInto(spaceId, space, content, online, source);
		setLooking((n) => n - 1);
		if (!outcome) return false;
		if (outcome.kind === 'notice') {
			Vibration.vibrate(REFUSED);
			setLast(undefined);
			setNotice(outcome.notice);
			return false;
		}
		Vibration.vibrate(60);
		if (outcome.kind === 'place') {
			setLast(outcome.place.name);
			return true;
		}
		const { product, suggestion, code, unit, quantity } = outcome.line;
		const name = product?.name ?? suggestion?.name ?? code ?? '';
		const amount = unit
			? formatUnits(quantity, unit.name, locale)
			: formatQuantity(quantity, product?.baseUnit ?? '', locale);
		setLast(`${name} · ${amount.trimEnd()}`);
		return true;
	}

	function onCamera(code: string, source: Source) {
		// The guard first: it has to see every report. Behind a sheet or a
		// question nothing counts.
		// shortcut: the picker of an existing place does not tell that it is open,
		// so scans count behind it; ignore them once WireLayer says so.
		if (!guard(code) || editing || creating || asked || booking) return;
		if (code === seen.current?.code && Date.now() < seen.current.until)
			return;
		void scan(code, source);
	}

	async function book() {
		setTouched(true);
		if (!place || booking) return;
		setBooking(true);
		try {
			const count = await bookScanList(spaceId, locale, online);
			if (!count) return;
			setTouched(false);
			setLast(undefined);
			setNotice(null);
			setFailed(false);
			setBooked(count);
		} catch {
			setFailed(true);
		} finally {
			setBooking(false);
		}
	}

	const unready = lines.some((l) => !isReady(l));
	const line = lines.find((l) => l.id === editing);
	const writable = canCreate(space);
	return (
		<KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
			<PageHeader
				title={t('scanMode.title')}
				subtitle={space?.name}
				actions={
					writable && (
						<IconButton
							icon={typing ? ScanBarcode : Keyboard}
							label={t(
								typing ? 'scanMode.camera' : 'scan.manual'
							)}
							variant="text"
							size="lg"
							onPress={() => setTyping(!typing)}
						/>
					)
				}
			/>
			{space && !writable ? (
				<View className="p-4">
					<Alert status="warn">
						{t(
							space.readOnlyReason
								? 'scanMode.readOnly'
								: 'errors.forbidden'
						)}
					</Alert>
				</View>
			) : (
				<>
					{typing ? (
						<View className="px-4 pb-3">
							<CodeEntry
								busy={false}
								many
								onCode={(code) => scan(code, 'typed')}
							/>
						</View>
					) : line?.product?.tracking === 'serial' ? (
						// Android has one camera at a time: the sheet takes it.
						<View className="h-48 bg-bg-2" />
					) : (
						<Scanner compact onCode={onCamera} />
					)}
					<View
						className="min-h-11 flex-row items-center gap-2 px-4 py-2"
						accessibilityLiveRegion="polite"
					>
						{looking > 0 ? (
							<Text variant="muted">{t('scan.looking')}</Text>
						) : last ? (
							<>
								<Check size={18} color={success} />
								<Text
									className="shrink font-sans-semibold"
									numberOfLines={1}
								>
									{last}
								</Text>
							</>
						) : (
							<Text variant="muted">{t('scanMode.hint')}</Text>
						)}
					</View>
					{/* Not in the list, which may be scrolled away from it. */}
					{notice && (
						<View className="px-4 pb-3">
							<Alert
								status="warn"
								title={notice.title && t(notice.title)}
								actions={
									notice.device && (
										<Button
											variant="outline"
											className="min-h-11 self-start"
											onPress={() =>
												router.push({
													pathname: '/device',
													params: {
														spaceId,
														lotId: notice.device!,
													},
												})
											}
										>
											{t('device.open')}
										</Button>
									)
								}
							>
								{notice.text}
							</Alert>
						</View>
					)}
					<ScrollView
						className="flex-1"
						contentContainerClassName="gap-4 px-4 pb-4"
						keyboardShouldPersistTaps="handled"
					>
						{booked > 0 && (
							<Alert
								status="success"
								actions={
									<Button
										variant="outline"
										className="min-h-11 self-start"
										onPress={() =>
											router.replace({
												pathname: '/space/[id]',
												params: {
													id: spaceId,
													placeId: chosen?.id,
												},
											})
										}
									>
										{t('scan.toStock')}
									</Button>
								}
							>
								{t(
									pending.length || refused.length
										? 'scanMode.bookedUnsent'
										: 'scanMode.booked',
									{ count: String(booked) }
								)}
							</Alert>
						)}
						<PlaceField
							spaceId={spaceId}
							locations={locations ?? []}
							label={t('scanMode.place')}
							missing={touched && !place}
							onCreating={setCreating}
							entry={{
								place,
								isDefault: false,
								choose: (id) => {
									// One just created is not in `locations` yet.
									const next = placesNow(spaceId)?.find(
										(l) => l.id === id
									);
									if (next)
										setScanPlace(spaceId, {
											id: next.id,
											name: next.name,
										});
								},
							}}
						/>
						{lines.length > 0 && (
							<View>
								<Text variant="label" role="heading">
									{t('scanMode.count', {
										count: String(lines.length),
									})}
								</Text>
								{lines.map((l) => (
									<LineRow
										key={l.id}
										spaceId={spaceId}
										line={l}
										space={space}
										onPress={() => setEditing(l.id)}
									/>
								))}
							</View>
						)}
					</ScrollView>
					<View
						className="gap-2 border-t border-line px-4 pt-3"
						style={{ paddingBottom: bottom + 12 }}
					>
						{failed && (
							<Alert status="danger" variant="simple">
								{t('errors.generic')}
							</Alert>
						)}
						{touched && lines.length > 0 && (!place || unready) && (
							<Alert status="danger" variant="simple">
								{t(
									!place
										? 'booking.locationMissing'
										: lines.some((l) => !l.product)
											? 'scanMode.namesMissing'
											: lines.every(
														(l) =>
															isReady(l) ||
															wantsSerials(l)
												  )
												? 'scanMode.serialsMissing'
												: 'scanMode.looksMissing'
								)}
							</Alert>
						)}
						<Button
							size="lg"
							block
							disabled={!lines.length || looking > 0}
							loading={booking}
							onPress={() => void book()}
						>
							{t('scanMode.book', {
								count: String(lines.length),
							})}
						</Button>
					</View>
				</>
			)}
			{line && space && (
				<LineSheet
					key={line.id}
					spaceId={spaceId}
					space={space}
					line={line}
					online={online}
					onClose={() => {
						seen.current = {
							code: line.code,
							until: Date.now() + 3000,
						};
						// Not another one that was opened since.
						setEditing((open) =>
							open === line.id ? undefined : open
						);
					}}
				/>
			)}
		</KeyboardAvoidingView>
	);
}
