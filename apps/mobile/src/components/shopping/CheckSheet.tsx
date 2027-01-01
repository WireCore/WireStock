import { newMovementId } from '@wirestock/client';
import { Button, Switch } from '@wirecore/wirelayer-native';
import { Sheet } from '../ui/Sheet';
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { inDays, unitInput, unitsOf } from '../../lib/booking';
import { checkItem, type ShoppingRow } from '../../lib/shopping';
import { useSpace } from '../../lib/spaces';
import { AmountField, useAmount } from '../booking/AmountField';
import { LotFields, useLot } from '../booking/LotFields';
import { PlaceField, usePlace } from '../booking/PlaceField';
import { SerialFields, useSerials } from '../device/SerialFields';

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
	const { unit } = entry;
	const serials = useSerials(spaceId, row.product);
	const amount =
		// The server takes only whole devices.
		row.product?.tracking === 'serial' &&
		!Number.isInteger(entry.amount?.base)
			? null
			: entry.amount;
	const receiving = usePlace(spaceId, locations, row.product?.id);
	// As in the receive sheet: suggested from the product's shelf life.
	const [suggested] = useState(() =>
		row.product?.shelfLifeDays != null
			? inDays(row.product.shelfLifeDays)
			: null
	);
	const lot = useLot(spaceId, row.product, {
		code: '',
		expiresOn: suggested,
	});
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);

	const problem = failed
		? t('errors.generic')
		: !receive || !touched
			? undefined
			: !amount && !serials.active
				? t('shopping.quantityInvalid')
				: !receiving.place
					? t('booking.locationMissing')
					: (lot.conflictText ??
						(serials.active ? serials.problem : undefined));

	function submit() {
		try {
			if (receive) {
				setTouched(true);
				const { place } = receiving;
				if (!place || lot.conflict) return;
				const lotCodes = serials.active ? serials.take() : undefined;
				if (serials.active ? !lotCodes : !amount) return;
				checkItem(
					spaceId,
					row,
					{
						movementId,
						locationId: place.id,
						...(lotCodes
							? { quantity: String(lotCodes.length), lotCodes }
							: {
									quantity: amount!.quantity,
									...unitInput(unit),
								}),
						...(lot.entry.expiresOn && {
							expiresOn: lot.entry.expiresOn,
						}),
						...(lot.input.lotCode && {
							lotCode: lot.input.lotCode,
						}),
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
			notice={problem ? { status: 'danger', text: problem } : undefined}
			unsaved={
				receive && serials.changed ? t('serials.unsaved') : undefined
			}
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
						{!serials.active && (
							<AmountField
								entry={entry}
								baseUnit={
									row.product?.baseUnit ??
									row.unit ??
									undefined
								}
								error={
									touched && !amount
										? t('shopping.quantityInvalid')
										: undefined
								}
							/>
						)}
						{serials.asked && <SerialFields serials={serials} />}
						<PlaceField
							spaceId={spaceId}
							locations={locations}
							entry={receiving}
							missing={touched}
						/>
						<LotFields
							lot={lot}
							suggested={suggested}
							description={row.name}
						/>
					</>
				)}
			</View>
		</Sheet>
	);
}
