import { newMovementId } from '@wirestock/client';
import { Alert, Button, Field, Switch } from '@wirecore/wirelayer-native';
import { Sheet } from '../ui/Sheet';
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { inDays, unitInput, unitsOf } from '../../lib/booking';
import { checkItem, type ShoppingRow } from '../../lib/shopping';
import { useSpace } from '../../lib/spaces';
import { AmountField, useAmount } from '../booking/AmountField';
import { DateField } from '../booking/DateField';
import { PlaceField, usePlace } from '../booking/PlaceField';

type Location = { id: string; name: string; parent: { id: string } | null };

/// Check an item off, optionally receiving it into the stock. Mounted once
/// per opening: the movement id belongs to that one receipt.
export function CheckSheet({
	spaceId,
	row,
	locations,
	onClose,
}: {
	spaceId: string;
	row: ShoppingRow;
	locations: Location[];
	onClose: () => void;
}) {
	const [movementId] = useState(newMovementId);
	const [receive, setReceive] = useState(false);
	// The line's amount is in base units.
	const entry = useAmount(unitsOf(useSpace(spaceId).data, row.product), {
		initial: Number(row.quantity ?? 1),
		follows: row.quantity != null,
	});
	const { amount, unit } = entry;
	const receiving = usePlace(spaceId, locations, row.product?.id);
	// As in the receive sheet: suggested from the product's shelf life.
	const [suggested] = useState(() =>
		row.product?.shelfLifeDays != null
			? inDays(row.product.shelfLifeDays)
			: null
	);
	const [expiresOn, setExpiresOn] = useState(suggested);
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);

	function submit() {
		try {
			if (receive) {
				setTouched(true);
				const { place } = receiving;
				if (!amount || !place) return;
				checkItem(
					spaceId,
					row,
					{
						movementId,
						locationId: place.id,
						quantity: amount.quantity,
						...unitInput(unit),
						...(expiresOn && { expiresOn }),
					},
					{ id: place.id, name: place.name }
				);
			} else checkItem(spaceId, row);
			onClose();
		} catch {
			setFailed(true);
		}
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('shopping.checkOff')}
			description={row.name}
			closeLabel={t('booking.close')}
			footer={
				<Button
					size="lg"
					className="flex-1"
					leadingIcon={Check}
					onPress={submit}
				>
					{t('shopping.checkOff')}
				</Button>
			}
		>
			{/* Lines the fields up with the description, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				<Switch
					checked={receive}
					onCheckedChange={setReceive}
					description={t('shopping.receiveText')}
				>
					{t('shopping.receive')}
				</Switch>
				{receive && (
					<>
						<AmountField
							entry={entry}
							baseUnit={
								row.product?.baseUnit ?? row.unit ?? undefined
							}
							error={
								touched && !amount
									? t('shopping.quantityInvalid')
									: undefined
							}
						/>
						<PlaceField
							spaceId={spaceId}
							locations={locations}
							entry={receiving}
							missing={touched}
						/>
						<Field
							label={t('booking.bestBefore')}
							helperText={
								suggested && expiresOn === suggested
									? t('booking.suggested')
									: undefined
							}
						>
							<DateField
								label={t('booking.bestBefore')}
								description={row.name}
								value={expiresOn}
								onChange={setExpiresOn}
							/>
						</Field>
					</>
				)}
				{failed && <Alert status="danger">{t('errors.generic')}</Alert>}
			</View>
		</Sheet>
	);
}
