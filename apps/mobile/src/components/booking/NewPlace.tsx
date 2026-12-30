import {
	Alert,
	Button,
	Field,
	Input,
	Select,
	Switch,
} from '@wirecore/wirelayer-native';
import { MapPinPlus } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { GqlError } from '../../lib/api';
import { locationPath, locationRows } from '../../lib/nav';
import { useOnline } from '../../lib/network';
import { PLACE_TYPES, useCreatePlace, type PlaceType } from '../../lib/places';
import { canEdit } from '../../lib/products';
import { errorText } from '../../lib/resolveCode';
import { useLocations, useSpace } from '../../lib/spaces';
import { Sheet } from '../ui/Sheet';

/// "Neuer Ort" where a place is picked, for those who may create one; the new
/// place is handed over to be chosen.
export function NewPlace({
	spaceId,
	onCreated,
	onOpenChange,
}: {
	spaceId: string;
	onCreated: (id: string) => void;
	onOpenChange?: (open: boolean) => void;
}) {
	const space = useSpace(spaceId).data;
	const [open, set] = useState(false);
	const setOpen = (next: boolean) => {
		set(next);
		onOpenChange?.(next);
	};
	if (!canEdit(space)) return null;
	return (
		<>
			<Button
				variant="text"
				leadingIcon={MapPinPlus}
				className="min-h-11 self-start"
				onPress={() => setOpen(true)}
			>
				{t('place.new')}
			</Button>
			{open && (
				<NewPlaceSheet
					spaceId={spaceId}
					spaceName={space?.name}
					onCreated={(id) => {
						setOpen(false);
						onCreated(id);
					}}
					onClose={() => setOpen(false)}
				/>
			)}
		</>
	);
}

function NewPlaceSheet({
	spaceId,
	spaceName,
	onCreated,
	onClose,
}: {
	spaceId: string;
	spaceName?: string;
	onCreated: (id: string) => void;
	onClose: () => void;
}) {
	const online = useOnline();
	const locations = useLocations(spaceId).data ?? [];
	const [name, setName] = useState('');
	const [type, setType] = useState<PlaceType>('room');
	const [parentId, setParentId] = useState('');
	const [movable, setMovable] = useState(false);
	const [touched, setTouched] = useState(false);
	const create = useCreatePlace();

	function submit() {
		setTouched(true);
		if (!name.trim() || create.isPending) return;
		create.mutate(
			{
				spaceId,
				name: name.trim(),
				type,
				parentId: parentId || null,
				movable,
			},
			{ onSuccess: (place) => onCreated(place.id) }
		);
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('place.new')}
			description={spaceName}
			closeLabel={t('booking.close')}
			footer={
				<Button
					size="lg"
					className="flex-1"
					disabled={!online}
					loading={create.isPending}
					onPress={submit}
				>
					{t('place.create')}
				</Button>
			}
		>
			{/* Lines the fields up with the description, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				{!online && (
					<Alert status="warn" title={t('net.offline')}>
						{t('place.offline')}
					</Alert>
				)}
				{create.isError && (
					<Alert status="danger">
						{create.error instanceof GqlError
							? errorText(create.error)
							: t('place.noAnswer')}
					</Alert>
				)}
				<Field
					label={t('place.name')}
					error={
						touched && !name.trim()
							? t('place.nameInvalid')
							: undefined
					}
				>
					<Input
						value={name}
						onChangeText={setName}
						maxLength={255}
						size="lg"
					/>
				</Field>
				<Field label={t('place.type')}>
					<Select
						items={PLACE_TYPES.map((value) => ({
							value,
							label: t(`place.${value}`),
						}))}
						value={type}
						onValueChange={(next) => next && setType(next)}
						title={t('place.type')}
						size="lg"
					/>
				</Field>
				<Field label={t('place.parent')}>
					<Select
						items={[
							{ value: '', label: t('place.top') },
							...locationRows(locations).map(({ id, label }) => ({
								value: id,
								label: locationPath(locations, id) ?? label,
							})),
						]}
						value={parentId}
						onValueChange={(next) => setParentId(next ?? '')}
						title={t('place.parent')}
						placeholder={t('place.top')}
						size="lg"
					/>
				</Field>
				<Switch
					checked={movable}
					onCheckedChange={setMovable}
					description={t('place.movableText')}
				>
					{t('place.movable')}
				</Switch>
			</View>
		</Sheet>
	);
}
