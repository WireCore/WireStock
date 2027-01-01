import { newMovementId } from '@wirestock/client';
import { Alert, Button, Field, Input } from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import {
	MAX_NOTE,
	returnDevice,
	type ShownAssignment,
} from '../../lib/devices';
import { useLocations } from '../../lib/spaces';
import { PlaceField, usePlace } from '../booking/PlaceField';
import { Sheet } from '../ui/Sheet';

/// Takes a device back into the space it was handed out from. Mounted once per
/// opening: the movement id belongs to that one return.
export function ReturnSheet({
	spaceId,
	assignment,
	onClose,
}: {
	spaceId: string;
	assignment: ShownAssignment;
	onClose: () => void;
}) {
	const [id] = useState(newMovementId);
	const locations = useLocations(spaceId).data;
	const receiving = usePlace(spaceId, locations ?? [], undefined);
	const { from, lot, product, person } = assignment;
	// Without the list it may still be there; the server says so.
	const old = locations
		? locations.find((l) => l.id === from?.id)
		: from && { ...from, parent: null };
	const place = receiving.place ?? old ?? undefined;
	const [note, setNote] = useState('');
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const problem = failed
		? t('errors.generic')
		: touched && !place
			? t('booking.locationMissing')
			: undefined;

	function submit() {
		setTouched(true);
		if (!place) return;
		try {
			returnDevice({
				id,
				spaceId,
				assignment,
				location: { id: place.id, name: place.name },
				note,
			});
			onClose();
		} catch {
			setFailed(true);
		}
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('device.return')}
			description={[
				product.name,
				t('device.serial', { code: lot.code }),
				person.name,
			].join(', ')}
			closeLabel={t('booking.close')}
			notice={problem ? { status: 'danger', text: problem } : undefined}
			footer={
				<Button
					size="lg"
					className="h-auto min-h-12 flex-1 py-2"
					onPress={submit}
				>
					{t('device.returnBook')}
				</Button>
			}
		>
			{/* Lines the fields up with the description, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				{!place && <Alert status="warn">{t('device.placeGone')}</Alert>}
				<PlaceField
					spaceId={spaceId}
					locations={locations ?? (place ? [place] : [])}
					entry={{ ...receiving, place }}
					missing={touched}
					label={t('device.backTo')}
				/>
				<Field
					label={t('device.note')}
					helperText={t('device.noteHint')}
					optional
				>
					<Input
						value={note}
						onChangeText={setNote}
						maxLength={MAX_NOTE}
						multiline
						size="lg"
					/>
				</Field>
			</View>
		</Sheet>
	);
}
