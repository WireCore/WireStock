import { formatQuantity, newMovementId, type Unit } from '@wirestock/client';
import { Button, Field, Text } from '@wirecore/wirelayer-native';
import { Sheet } from '../ui/Sheet';
import { Check } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { t, useLocale } from '../../i18n';
import {
	book,
	inDays,
	unitsOf,
	type BookingKind,
	type ProjectName,
	type Row,
} from '../../lib/booking';
import type { CopyProduct } from '../../lib/copy';
import { lotLabel } from '../../lib/lots';
import { locationRows } from '../../lib/nav';
import { rememberProject } from '../../lib/projects';
import { useSpace } from '../../lib/spaces';
import { ProjectField } from '../project/ProjectField';
import { AmountField, useAmount } from './AmountField';
import { LotFields, useLot } from './LotFields';
import { NewPlace } from './NewPlace';
import { PlaceField, usePlace } from './PlaceField';
import { sourceOf, TakeFields, useTake } from './TakeFields';

type Location = { id: string; name: string; parent: { id: string } | null };

/// Receive a product, or consume, move or empty one row. Mounted once per
/// opening: the movement id belongs to that one booking.
export function BookingSheet({
	spaceId,
	kind,
	product,
	row,
	unitId,
	project: forProject,
	locations,
	onClose,
}: {
	spaceId: string;
	kind: Exclude<BookingKind, 'open'>;
	product: {
		id: string;
		name: string;
		baseUnit: string;
		shelfLifeDays?: number | null;
		units?: Unit[];
		tracking?: CopyProduct['tracking'];
	};
	row?: Row;
	/// The unit of a scanned pack.
	unitId?: string;
	/// The project the material is taken for, when it is opened from there.
	project?: ProjectName;
	locations: Location[];
	onClose: () => void;
}) {
	const locale = useLocale();
	const fg = useResolveClassNames('text-fg').color as string;
	// As a style: a toggled bg class lost the rounded corners on Android.
	const line = useResolveClassNames('bg-line').backgroundColor as string;
	// One booking per opening: a second submit sends the same payload.
	const [{ movementId, suggested }] = useState(() => ({
		movementId: newMovementId(),
		suggested:
			product.shelfLifeDays != null
				? inDays(product.shelfLifeDays)
				: null,
	}));
	const space = useSpace(spaceId).data;
	const entry = useAmount(unitsOf(space, product), {
		unitId,
	});
	const receiving = usePlace(
		spaceId,
		locations,
		kind === 'receive' ? product.id : undefined
	);
	const [toLocationId, setToLocationId] = useState<string | null>(null);
	const lot = useLot(spaceId, kind === 'receive' ? product : null, {
		code: '',
		expiresOn: suggested,
	});
	// A row with a batch counts too, whatever the product is tracked by now.
	const taking = useTake(
		spaceId,
		product.id,
		kind === 'consume' ? row : undefined,
		!!space?.modules.includes('batches') &&
			(product.tracking === 'batch' || row?.lot?.kind === 'batch')
	);
	const [project, setProject] = useState(forProject);
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const targets = useMemo(() => locationRows(locations), [locations]);

	const place = (id: string | null | undefined) => {
		const found = locations.find((l) => l.id === id);
		return found && { id: found.id, name: found.name };
	};
	const booked = kind === 'empty' ? null : entry.amount;
	const quantityBad = kind !== 'empty' && !booked;
	const location = row?.location ?? place(receiving.place?.id);
	const toLocation = place(toLocationId);
	const placeBad =
		!location ||
		(kind === 'move' && (!toLocation || toLocation.id === location.id));
	const onHand = taking
		? taking.take?.rows.reduce((sum, r) => sum + Number(r.quantity), 0)
		: row && Number(row.quantity);
	const amount =
		onHand !== undefined
			? formatQuantity(onHand, product.baseUnit, locale)
			: undefined;
	const change =
		booked && location
			? {
					id: movementId,
					type: kind,
					product,
					location,
					quantity: String(booked.base),
				}
			: null;

	const problem = failed
		? t('errors.generic')
		: !touched
			? undefined
			: quantityBad
				? t('booking.quantityInvalid')
				: placeBad
					? t('booking.locationMissing')
					: taking && !taking.take
						? t('lot.gone')
						: lot.conflictText;

	function submit() {
		setTouched(true);
		if (quantityBad || placeBad || lot.conflict) return;
		if (taking && !taking.take) return;
		try {
			book(
				{
					movementId,
					spaceId,
					type: kind,
					product,
					location,
					...(kind === 'move' && toLocation && { toLocation }),
					...(taking ? sourceOf(taking.take!) : { row }),
					...(booked && {
						quantity: booked.quantity,
						unit: entry.unit,
					}),
					...(kind === 'receive' && lot.input),
					...(project && { project }),
				},
				locale
			);
			if (project) rememberProject(spaceId, project);
			onClose();
		} catch {
			setFailed(true);
		}
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t(`booking.${kind}`)}
			description={
				row
					? [
							product.name,
							row.location.name,
							// With a choice the list says it.
							!taking && lotLabel(row),
						]
							.filter(Boolean)
							.join(', ')
					: product.name
			}
			closeLabel={t('booking.close')}
			notice={problem ? { status: 'danger', text: problem } : undefined}
			footer={
				<Button size="lg" className="flex-1" onPress={submit}>
					{booked && entry.units.length
						? t('booking.bookAmount', {
								amount: formatQuantity(
									booked.base,
									product.baseUnit,
									locale
								),
							})
						: t('booking.book')}
				</Button>
			}
		>
			{/* The sheet body is padded for option lists (px-2); px-3 more lines
			the fields up with the description (px-5). */}
			<View className="gap-4 px-3 py-2">
				{kind === 'empty' ? (
					<Text className="text-base leading-6">
						{t('booking.emptyText', { amount: amount ?? '' })}
					</Text>
				) : (
					<AmountField
						entry={entry}
						baseUnit={product.baseUnit}
						helperText={
							amount
								? t('booking.available', { amount })
								: undefined
						}
						error={
							touched && quantityBad
								? t('booking.quantityInvalid')
								: undefined
						}
					/>
				)}
				{kind === 'receive' && (
					<PlaceField
						spaceId={spaceId}
						locations={locations}
						entry={receiving}
						missing={touched}
					/>
				)}
				{kind === 'move' && row && (
					<Field
						label={t('booking.toLocation')}
						error={
							touched && placeBad
								? t('booking.locationMissing')
								: undefined
						}
					>
						{/* A plain list, not a Tree: no list nested in the sheet's scroll view. */}
						<View
							accessibilityRole="radiogroup"
							accessibilityLabel={t('booking.toLocation')}
						>
							{targets.map((target) => {
								const current = target.id === row.location.id;
								const chosen = target.id === toLocationId;
								return (
									<Pressable
										key={target.id}
										onPress={() =>
											setToLocationId(target.id)
										}
										disabled={current}
										accessibilityRole="radio"
										accessibilityState={{
											checked: chosen,
											disabled: current,
										}}
										className="min-h-11 flex-row items-center gap-3 rounded-lg pr-3"
										style={{
											paddingLeft: 12 + target.depth * 18,
											backgroundColor: chosen
												? line
												: undefined,
										}}
									>
										<Text
											className={`flex-1 text-[15px] ${current ? 'text-muted' : ''}`}
										>
											{current
												? t('booking.current', {
														name: target.label,
													})
												: target.label}
										</Text>
										{chosen && (
											<Check size={18} color={fg} />
										)}
									</Pressable>
								);
							})}
						</View>
						<NewPlace
							spaceId={spaceId}
							onCreated={setToLocationId}
						/>
					</Field>
				)}
				{kind === 'receive' && (
					<LotFields
						lot={lot}
						suggested={suggested}
						description={product.name}
					/>
				)}
				{taking && (
					<TakeFields
						take={taking}
						baseUnit={product.baseUnit}
						change={change}
					/>
				)}
				{kind === 'consume' &&
					(project || space?.modules.includes('projects')) && (
						<ProjectField
							spaceId={spaceId}
							value={project}
							onChange={setProject}
						/>
					)}
			</View>
		</Sheet>
	);
}
