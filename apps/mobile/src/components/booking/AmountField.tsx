import {
	formatQuantity,
	formatUnits,
	inUnit,
	type Unit,
} from '@wirestock/client';
import { Field, NumberInput } from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { t, useLocale } from '../../i18n';
import { readAmount } from '../../lib/booking';
import { Segments } from '../ui/Segments';

/// A longer name leaves no room for the amount beside it.
const MAX_SUFFIX = 12;

/// The amount of a sheet and the unit it is entered in. A chosen unit keeps the
/// name and factor that were shown, whatever a sync brings meanwhile.
/// `follows`: the initial amount is one in base units and is converted when the
/// unit changes, until one is typed. `read`: what counts as a valid amount.
export function useAmount(
	units: Unit[],
	{
		unitId,
		initial = 1,
		follows = false,
		read = readAmount,
	}: {
		unitId?: string;
		initial?: number | null;
		follows?: boolean;
		read?: typeof readAmount;
	} = {}
) {
	// undefined: nothing chosen yet, the scanned unit may still come.
	const [chosen, setChosen] = useState<Unit | null>();
	const [value, setValue] = useState<number | null>(initial);
	const [typed, setTyped] = useState(false);
	const choose = (id: string | undefined) => {
		const next = units.find((u) => u.id === id);
		setChosen(next ?? null);
		if (follows && !typed && initial !== null)
			setValue(next ? inUnit(initial, next.factor) : initial);
	};
	// Not under an amount that was typed already.
	if (chosen === undefined && !typed && units.some((u) => u.id === unitId))
		choose(unitId);
	const unit = chosen ?? undefined;
	return {
		units,
		unit,
		choose,
		value,
		setValue: (next: number | null) => {
			setTyped(true);
			setValue(next);
		},
		/// As it is sent, and in base units; null when it is not valid.
		amount: read(value, unit),
	};
}

/// The choice of the unit, where there is one.
export function UnitField({
	entry: { units, unit, choose },
	baseUnit,
}: {
	entry: Pick<ReturnType<typeof useAmount>, 'units' | 'unit' | 'choose'>;
	baseUnit?: string;
}) {
	return units.length > 0 ? (
		<Field label={t('booking.unit')}>
			<Segments
				items={[
					{ value: '', label: baseUnit ?? '' },
					...units.map((u) => ({ value: u.id, label: u.name })),
				]}
				value={unit?.id ?? ''}
				onChange={choose}
				label={t('booking.unit')}
			/>
		</Field>
	) : null;
}

/// The choice of the unit, where there is one, and the amount with what it is
/// in base units.
export function AmountField({
	entry,
	baseUnit,
	helperText,
	error,
}: {
	entry: ReturnType<typeof useAmount>;
	baseUnit?: string;
	helperText?: string;
	error?: string;
}) {
	const locale = useLocale();
	const { unit, value, setValue, amount } = entry;
	const name = unit?.name ?? baseUnit;
	const sum =
		unit &&
		amount &&
		t('booking.unitSum', {
			entered: formatUnits(Number(amount.quantity), unit.name, locale),
			base: formatQuantity(amount.base, baseUnit ?? '', locale),
		});
	return (
		<>
			<UnitField entry={entry} baseUnit={baseUnit} />
			<Field
				label={t('booking.quantity')}
				helperText={
					[sum, helperText].filter(Boolean).join(' ') || undefined
				}
				error={error}
			>
				<NumberInput
					value={value}
					onValueChange={setValue}
					suffix={
						name && name.length <= MAX_SUFFIX ? name : undefined
					}
					size="lg"
					allowNegative={false}
					selectOnFocus
				/>
			</Field>
		</>
	);
}
