import { formatQuantity, newMovementId } from '@wirestock/client';
import { Alert, Button, Field, NumberInput } from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import {
	book,
	openedUntil,
	todayIn,
	unitsOf,
	type Row,
} from '../../lib/booking';
import type { CopyProduct } from '../../lib/copy';
import { lotLabel } from '../../lib/lots';
import { MAX_DAYS } from '../../lib/productEdit';
import { useSpace } from '../../lib/spaces';
import { expiryOf } from '../../lib/stock';
import { Sheet } from '../ui/Sheet';
import { AmountField, useAmount } from './AmountField';
import { DateField } from './DateField';

/// Marks an amount of an unopened row as opened. Mounted once per opening: the
/// movement id belongs to that one booking.
export function OpenSheet({
	spaceId,
	product,
	row,
	onClose,
}: {
	spaceId: string;
	product: Row['product'] &
		Partial<Pick<CopyProduct, 'openedLifeDays' | 'units'>>;
	row: Row;
	onClose: () => void;
}) {
	const locale = useLocale();
	const space = useSpace(spaceId).data;
	const suggested = product.openedLifeDays ?? null;
	const onHand = Number(row.quantity);
	const [{ movementId, today }] = useState(() => ({
		movementId: newMovementId(),
		today: todayIn(space?.timezone),
	}));
	const [openedOn, setOpenedOn] = useState(today);
	const [days, setDays] = useState(suggested);
	const entry = useAmount(unitsOf(space, product), {
		initial: Math.min(1, onHand),
	});
	const { amount, unit } = entry;
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);

	const daysBad =
		days !== null &&
		!(
			Number.isInteger(days) &&
			days >= 0 &&
			days <= MAX_DAYS.openedLifeDays
		);
	const own = expiryOf(row);
	const until = openedUntil(own, openedOn, daysBad ? null : days);
	const kept = days !== null && !!until && until === own?.slice(0, 10);
	const tooMuch = !!amount && amount.base > onHand;
	const dateText =
		until &&
		new Intl.DateTimeFormat(locale, {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			timeZone: 'UTC',
		}).format(new Date(until));

	function submit() {
		setTouched(true);
		if (!amount || tooMuch || daysBad) return;
		try {
			book(
				{
					movementId,
					spaceId,
					type: 'open',
					product,
					location: row.location,
					row,
					quantity: amount.quantity,
					unit,
					openedOn,
					expiresOn: until,
				},
				locale
			);
			onClose();
		} catch {
			setFailed(true);
		}
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('booking.open')}
			description={[product.name, row.location.name, lotLabel(row)]
				.filter(Boolean)
				.join(', ')}
			closeLabel={t('booking.close')}
			footer={
				<Button size="lg" className="flex-1" onPress={submit}>
					{t('settings.save')}
				</Button>
			}
		>
			{/* Lines the fields up with the description, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				<Field label={t('booking.openedOn')}>
					<DateField
						label={t('booking.openedOn')}
						description={product.name}
						value={openedOn}
						onChange={(day) => day && setOpenedOn(day)}
						max={today}
						required
					/>
				</Field>
				<Field
					label={t('booking.keeps')}
					helperText={
						[
							days !== null &&
								days === suggested &&
								t('booking.openSuggested'),
							dateText &&
								t(
									days === null
										? 'booking.openSameDate'
										: kept
											? 'booking.openEarlierDate'
											: 'booking.openNewDate',
									{ date: dateText }
								),
						]
							.filter(Boolean)
							.join(' ') || undefined
					}
					error={
						touched && daysBad
							? t('product.daysInvalid', {
									max: String(MAX_DAYS.openedLifeDays),
								})
							: undefined
					}
				>
					<NumberInput
						value={days}
						onValueChange={setDays}
						max={MAX_DAYS.openedLifeDays}
						allowNegative={false}
						allowDecimal={false}
						suffix={t('product.daysUnit')}
						size="lg"
					/>
				</Field>
				<AmountField
					entry={entry}
					baseUnit={product.baseUnit}
					error={
						tooMuch
							? t('booking.openTooMuch', {
									amount: formatQuantity(
										onHand,
										product.baseUnit,
										locale
									),
								})
							: touched && !amount
								? t('booking.quantityInvalid')
								: undefined
					}
				/>
				{failed && <Alert status="danger">{t('errors.generic')}</Alert>}
			</View>
		</Sheet>
	);
}
