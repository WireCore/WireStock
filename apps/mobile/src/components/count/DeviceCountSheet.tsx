import { newMovementId, todayIso } from '@wirestock/client';
import { Alert, Button, Field, NumberInput } from '@wirecore/wirelayer-native';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { book, type Device } from '../../lib/booking';
import { copyLots, foldCode, useCopy } from '../../lib/copy';
import {
	countItem,
	countOfDevices,
	devicesToCount,
	goodsToCount,
	lastCounted,
	MAX_ROWS,
	rowKey,
} from '../../lib/counts';
import { deviceOf } from '../../lib/devices';
import { byCode, findItems, rowText } from '../../lib/lots';
import { locationPath } from '../../lib/nav';
import { useProduct } from '../../lib/products';
import { useQueue } from '../../lib/queue';
import { loadedAt } from '../../lib/stock';
import { Picker } from '../ui/Picker';
import { Sheet, type SheetNotice } from '../ui/Sheet';
import { Ticks } from '../ui/Ticks';
import { CountPlace } from './CountPlace';
import { enteredText, personOf } from './CountRow';
import type { AtPlace, CountSheetProps } from './CountSheet';

/// Goods without a number where none are known.
const BARE = { expiresOn: null, openedOn: null, lotId: null, lot: null };
/// A longer list says nothing more.
const MAX_NAMED = 20;

/// Counts devices: each that is there is ticked, by hand or by its scan. None is
/// ticked before; those that are not are named before they count as missing.
export function DeviceCountSheet({
	spaceId,
	count,
	stock,
	locations,
	target,
	placeId,
	setPlaceId,
	onClose,
	onSaved,
}: CountSheetProps & AtPlace) {
	const locale = useLocale();
	const { id, choose } = target;
	const loaded = useProduct(spaceId, target.product.id).data;
	const { id: productId, name, baseUnit } = loaded ?? target.product;
	const queue = useQueue();
	const version = useCopy(spaceId)?.version;
	const line = count.lines.find(
		(l) => l.product.id === productId && l.location.id === placeId
	);
	const place =
		line?.location ??
		locations.find((l) => l.id === placeId) ??
		stock.find((r) => r.location.id === placeId)?.location;
	const [last] = line?.entries ?? [];
	const where = { productId, locationId: placeId ?? '' };

	/// Who has it: it cannot lie here.
	const holderOf = (device: Device) =>
		deviceOf(spaceId, device.id, queue)?.assignment?.person.name;
	const issuedText = (device: Device) => {
		const name = holderOf(device);
		return name === undefined
			? undefined
			: t('count.deviceIssued', { code: device.code, name });
	};
	const [scanned] = useState(() =>
		target.device && holderOf(target.device) === undefined
			? [target.device]
			: []
	);
	/// Found here, whatever the stock says.
	const [added, setAdded] = useState<Device[]>(scanned);
	const keysOf = (devices: Device[]) =>
		new Set(devices.map((d) => foldCode(d.code)));
	// By the number: one that only waited here gets another id once it is sent.
	const [ticked, setTicked] = useState<ReadonlySet<string>>(() =>
		keysOf(scanned)
	);
	const [typed, setTyped] = useState<ReadonlyMap<string, number | null>>(
		new Map()
	);
	/// Why one could not be added, or moved here.
	const [refused, setRefused] = useState(
		() => target.device && issuedText(target.device)
	);
	const [touched, setTouched] = useState(false);
	const [asking, setAsking] = useState(false);
	const [failed, setFailed] = useState(false);
	// Handed in meanwhile: the server would refuse it.
	const off = count.status !== 'running';

	const devices = devicesToCount(stock, where, line, added);
	const goods = goodsToCount(stock, where, line, [...typed.keys()]);
	const rows = countOfDevices(devices, ticked, goods, typed);
	const missing = devices.filter((d) => !ticked.has(d.key));
	const today = todayIso(new Date());

	/// Those found here that lie elsewhere in the space by the stock.
	const elsewhere = useMemo(
		() =>
			added.flatMap((d) => {
				const now = deviceOf(spaceId, d.id, queue);
				return now?.row && placeId && now.row.location.id !== placeId
					? [{ ...now, row: now.row }]
					: [];
			}),
		// eslint-disable-next-line react-hooks/exhaustive-deps -- read anew when the copy changed
		[added, spaceId, placeId, queue, version]
	).filter((d) => ticked.has(foldCode(d.lot.code)));
	const listed = new Set(devices.map((d) => d.key));
	/// The known ones that are not on the list.
	const others = useMemo(
		() =>
			version === undefined
				? []
				: copyLots(spaceId, { productId }).filter(
						(l) => l.kind === 'serial'
					),
		[version, spaceId, productId]
	)
		.filter((l) => !listed.has(foldCode(l.code)))
		.sort(byCode);

	const toggle = (key: string) => {
		const next = new Set(ticked);
		if (!next.delete(key)) next.add(key);
		setTicked(next);
		setAsking(false);
		setRefused(undefined);
	};
	function add(device: Device) {
		const text = issuedText(device);
		setRefused(text);
		setAsking(false);
		if (text) return;
		setAdded([...added, device]);
		setTicked(new Set([...ticked, foldCode(device.code)]));
	}
	function moveHere({ lot, product, row }: (typeof elsewhere)[number]) {
		if (!place) return;
		try {
			book(
				{
					movementId: newMovementId(),
					spaceId,
					type: 'move',
					product,
					location: row.location,
					toLocation: { id: place.id, name: place.name },
					quantity: '1',
					devices: [{ id: lot.id, code: lot.code }],
				},
				locale
			);
		} catch {
			setFailed(true);
		}
	}

	const tooMany = rows && rows.length > MAX_ROWS;
	const names = missing.slice(0, MAX_NAMED).map((d) => d.code);
	if (names.length < missing.length) names.push('…');
	const problem = failed
		? t('errors.generic')
		: refused
			? refused
			: !touched
				? undefined
				: !place
					? t('booking.locationMissing')
					: !rows
						? t('count.deviceWhole')
						: tooMany
							? t('count.devicesMax', { max: String(MAX_ROWS) })
							: undefined;
	const unsure = asking && !problem && missing.length > 0;
	const notice: SheetNotice | undefined = problem
		? { status: 'danger', text: problem }
		: unsure
			? {
					status: 'warn',
					text: t('count.devicesNotFound', {
						codes: names.join(', '),
					}),
				}
			: undefined;

	function save(sure = false) {
		setTouched(true);
		setRefused(undefined);
		if (off || !place || !rows || tooMany) return;
		if (missing.length && !sure) return setAsking(true);
		const counted = {
			id,
			spaceId,
			countId: count.id,
			product: { id: productId, name, baseUnit },
			location: { id: place.id, name: place.name },
		};
		try {
			countItem(
				rows.length
					? { ...counted, rows }
					: { ...counted, quantity: '0' },
				stock,
				locale
			);
			onSaved({ name, placeId: place.id });
		} catch {
			setFailed(true);
		}
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={name}
			description={
				choose
					? undefined
					: (locationPath(locations, placeId ?? null) ?? place?.name)
			}
			closeLabel={t('booking.close')}
			notice={notice}
			footer={
				<View className="flex-1 gap-2">
					{/* Not in the place of the other: a double tap is no answer. */}
					{unsure && (
						<Button
							variant="outline"
							size="lg"
							block
							className="h-auto min-h-12 py-2"
							disabled={off}
							onPress={() => save(true)}
						>
							{t('count.devicesSave')}
						</Button>
					)}
					<Button
						size="lg"
						block
						className="h-auto min-h-12 py-2"
						disabled={off}
						onPress={() => save()}
					>
						{t('count.save')}
					</Button>
				</View>
			}
		>
			{/* Lines the fields up with the title, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				{off && <Alert status="warn">{t('count.saveOff')}</Alert>}
				{choose && (
					<CountPlace
						locations={locations}
						locationIds={count.locationIds}
						placeId={place?.id}
						missing={touched}
						onChange={(next) => {
							setPlaceId(next);
							// Other devices are there.
							setAdded(scanned);
							setTicked(keysOf(scanned));
							setTyped(new Map());
							setAsking(false);
							setRefused(undefined);
						}}
					/>
				)}
				{line && last && (
					<Alert status="info">
						{t('count.already', {
							amount: enteredText(last, line, locale),
							name: personOf(last),
							time: loadedAt(Date.parse(last.countedAt), locale),
						})}
					</Alert>
				)}
				{elsewhere.map((d) => (
					<Alert
						key={d.lot.code}
						status="warn"
						actions={
							<Button
								variant="outline"
								className="min-h-11 self-start"
								onPress={() => moveHere(d)}
								accessibilityLabel={`${t('count.deviceMove')}: ${d.lot.code}`}
							>
								{t('count.deviceMove')}
							</Button>
						}
					>
						{t('count.deviceElsewhere', {
							code: d.lot.code,
							place:
								locationPath(locations, d.row.location.id) ??
								d.row.location.name,
						})}
					</Alert>
				))}
				{devices.length > 0 && (
					<>
						<Ticks
							items={devices.map(({ key, code, found }) => ({
								key,
								label: code,
								detail:
									found === undefined
										? undefined
										: t(
												found
													? 'count.deviceFound'
													: 'count.deviceMissing'
											),
							}))}
							ticked={ticked}
							onToggle={toggle}
						/>
						<Alert status="info" variant="simple">
							{t('count.devicesHelp')}
						</Alert>
					</>
				)}
				{place && others.length > 0 && (
					<Picker
						label={t('count.deviceAdd')}
						helperText={t('count.deviceAddHint')}
						items={(search) =>
							findItems(
								others.map((l) => ({
									value: l.id,
									label: l.code,
								})),
								search
							)
						}
						value={null}
						placeholder={t('devices.search')}
						emptyText={t('count.deviceUnknown')}
						onChange={(lotId) => {
							const lot = others.find((l) => l.id === lotId);
							if (lot) add({ id: lot.id, code: lot.code });
						}}
					/>
				)}
				{place &&
					(goods.length ? goods : [{ ...BARE, counted: null }]).map(
						(r) => {
							const key = rowKey(r);
							return (
								<Field
									key={key}
									label={rowText(
										{
											...r,
											lot: r.lot ?? null,
											product: { tracking: 'serial' },
										},
										today,
										locale
									)}
									optional={!goods.length || 'added' in r}
									helperText={
										r.counted === null
											? undefined
											: lastCounted(
													r.counted,
													baseUnit,
													locale
												)
									}
								>
									<NumberInput
										value={typed.get(key) ?? null}
										onValueChange={(value) => {
											setTyped(
												new Map(typed).set(key, value)
											);
											setAsking(false);
										}}
										suffix={
											baseUnit.length <= 12
												? baseUnit
												: undefined
										}
										size="lg"
										allowNegative={false}
										selectOnFocus
									/>
								</Field>
							);
						}
					)}
			</View>
		</Sheet>
	);
}
