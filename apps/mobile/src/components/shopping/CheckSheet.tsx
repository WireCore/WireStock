import { newMovementId } from '@wirestock/client';
import {
	Alert,
	Button,
	Field,
	NumberInput,
	Switch,
	TreeSelect,
} from '@wirecore/wirelayer-native';
import { Sheet } from '../ui/Sheet';
import { Check } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { inDays, toQuantity } from '../../lib/booking';
import { checkItem, type ShoppingRow } from '../../lib/shopping';
import { locationTree } from '../../lib/stock';
import { DateField } from '../booking/DateField';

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
	const [quantity, setQuantity] = useState<number | null>(
		Number(row.quantity ?? 1)
	);
	const [locationId, setLocationId] = useState<string | null>(null);
	// As in the receive sheet: suggested from the product's shelf life.
	const [suggested] = useState(() =>
		row.product?.shelfLifeDays != null
			? inDays(row.product.shelfLifeDays)
			: null
	);
	const [expiresOn, setExpiresOn] = useState(suggested);
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const tree = useMemo(() => locationTree(locations), [locations]);
	const q = toQuantity(quantity);
	const quantityBad = q === null;

	function submit() {
		try {
			if (receive) {
				setTouched(true);
				if (q === null || !locationId) return;
				checkItem(
					spaceId,
					row,
					{
						movementId,
						locationId,
						quantity: q,
						...(expiresOn && { expiresOn }),
					},
					locations.find((l) => l.id === locationId)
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
						<Field
							label={t('booking.location')}
							error={
								touched && !locationId
									? t('booking.locationMissing')
									: undefined
							}
						>
							<TreeSelect
								items={tree}
								value={locationId}
								onValueChange={setLocationId}
								placeholder={t('booking.location')}
							/>
						</Field>
						<Field
							label={t('booking.quantity')}
							error={
								touched && quantityBad
									? t('shopping.quantityInvalid')
									: undefined
							}
						>
							<NumberInput
								value={quantity}
								onValueChange={setQuantity}
								suffix={
									row.product?.baseUnit ??
									row.unit ??
									undefined
								}
								size="lg"
								allowNegative={false}
								selectOnFocus
							/>
						</Field>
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
