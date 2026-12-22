import { parseQuantity, newMovementId } from '@wirestock/client';
import {
	Alert,
	Button,
	DatePicker,
	Drawer,
	Field,
	Input,
	Switch,
	TreeSelect,
} from '@wirecore/wirelayer-native';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { checkItem, type ShoppingRow } from '../../lib/shopping';
import { locationTree } from '../../lib/stock';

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
	const [quantity, setQuantity] = useState(row.quantity ?? '1');
	const [locationId, setLocationId] = useState<string | null>(null);
	const [expiresOn, setExpiresOn] = useState<string | null>(null);
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const tree = useMemo(() => locationTree(locations), [locations]);
	const q = parseQuantity(quantity);
	const quantityBad = q === null || Number(q) <= 0;

	function submit() {
		try {
			if (receive) {
				setTouched(true);
				if (quantityBad || !locationId) return;
				checkItem(spaceId, row, {
					movementId,
					locationId,
					quantity: q,
					...(expiresOn && { expiresOn }),
				});
			} else checkItem(spaceId, row);
			onClose();
		} catch {
			setFailed(true);
		}
	}

	return (
		<Drawer
			open
			onOpenChange={(open) => !open && onClose()}
			title={`${t('shopping.checkOff')} – ${row.name}`}
			closeLabel={t('booking.close')}
			footer={
				<Button
					onPress={submit}
					accessibilityLabel={t('shopping.checkOff')}
				>
					{t('shopping.checkOff')}
				</Button>
			}
		>
			<View className="gap-4">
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
							label={
								row.product
									? t('booking.quantity', {
											unit: row.product.baseUnit,
										})
									: t('shopping.amount')
							}
							error={
								touched && quantityBad
									? t('shopping.quantityInvalid')
									: undefined
							}
						>
							<Input
								value={quantity}
								onChangeText={setQuantity}
								keyboardType="decimal-pad"
								selectTextOnFocus
							/>
						</Field>
						<Field label={t('booking.bestBefore')}>
							<DatePicker
								value={expiresOn}
								onValueChange={setExpiresOn}
								clearable
								closeLabel={t('booking.close')}
							/>
						</Field>
					</>
				)}
				{failed && <Alert status="danger">{t('errors.generic')}</Alert>}
			</View>
		</Drawer>
	);
}
