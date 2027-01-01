import { formatQuantity, newMovementId, todayIso } from '@wirestock/client';
import { Alert, Button, Spinner, Text } from '@wirecore/wirelayer-native';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { book, unitsOf, type ProjectName } from '../../lib/booking';
import { rowText } from '../../lib/lots';
import { useProduct } from '../../lib/products';
import {
	projectText,
	returnOf,
	useParts,
	type Material,
	type ProjectPart,
} from '../../lib/projects';
import { useLocations, useSpace } from '../../lib/spaces';
import { AmountField, useAmount } from '../booking/AmountField';
import { PlaceField, usePlace } from '../booking/PlaceField';
import { Choices } from '../ui/Choices';
import { ListRow } from '../ui/ListRow';
import { Sheet } from '../ui/Sheet';

type Product = Material['product'];

/// Brings material back from a project: first what, then how much and where to.
export function ReturnMaterial({
	spaceId,
	project,
	material,
	more,
	onClose,
}: {
	spaceId: string;
	project: ProjectName;
	/// What is out, as far as it was loaded.
	material: Material[];
	/// The button that loads the rest, while there is some.
	more: ReactNode;
	onClose: () => void;
}) {
	const locale = useLocale();
	const [product, setProduct] = useState<Product>();
	if (product)
		return (
			<ReturnSheet
				spaceId={spaceId}
				project={project}
				product={product}
				onBack={() => setProduct(undefined)}
				onClose={onClose}
			/>
		);
	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('project.back')}
			description={projectText(project)}
			closeLabel={t('booking.close')}
			footer={
				<Button
					variant="outline"
					size="lg"
					className="flex-1"
					onPress={onClose}
				>
					{t('booking.close')}
				</Button>
			}
		>
			<View className="py-2">
				{material.map((m) => {
					const quantity = formatQuantity(
						Number(m.quantity),
						m.product.baseUnit,
						locale
					);
					return (
						<ListRow
							key={m.product.id}
							title={m.product.name}
							imageUrl={m.product.imageUrl}
							trailing={
								<Text className="font-medium tabular-nums">
									{quantity}
								</Text>
							}
							accessibilityLabel={`${m.product.name}, ${quantity}`}
							onPress={() => setProduct(m.product)}
						/>
					);
				})}
				{more}
			</View>
		</Sheet>
	);
}

const keyOf = ({ space, lot, expiresOn, openedOn }: ProjectPart) =>
	[space.id, lot?.id, expiresOn, openedOn].join('|');

/// Mounted once per opening: the movement id belongs to that one return.
function ReturnSheet({
	spaceId,
	project,
	product,
	onBack,
	onClose,
}: {
	spaceId: string;
	project: ProjectName;
	product: Product;
	onBack: () => void;
	onClose: () => void;
}) {
	const locale = useLocale();
	const [movementId] = useState(newMovementId);
	const space = useSpace(spaceId).data;
	const known = useProduct(spaceId, product.id).data;
	const locations = useLocations(spaceId).data ?? [];
	const query = useParts(spaceId, project.id, product.id);
	const parts = query.data;
	const [chosen, choose] = useState<string>();
	const only = parts?.length === 1 ? parts[0] : undefined;
	// One that is gone meanwhile is chosen anew, never another one instead.
	const part = chosen ? parts?.find((p) => keyOf(p) === chosen) : only;
	const device = part?.lot?.kind === 'serial';
	const entry = useAmount(unitsOf(space, known));
	const amount = device ? { quantity: '1', base: 1 } : entry.amount;
	const tooMuch = !!part && !!amount && amount.base > Number(part.quantity);
	// Where it goes is for the person to say, it may not be the usual place.
	const to = usePlace(spaceId, locations, undefined);
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const text = (quantity: string) =>
		formatQuantity(Number(quantity), product.baseUnit, locale);
	const today = todayIso(new Date());

	const tooMuchText =
		tooMuch &&
		t(
			Number(part.quantity) === 1
				? 'project.backTooMuchOne'
				: 'project.backTooMuch',
			{ quantity: text(part.quantity) }
		);
	const problem = failed
		? t('errors.generic')
		: !touched || !parts?.length
			? undefined
			: !part
				? t('project.backChoose')
				: !amount
					? t('booking.quantityInvalid')
					: tooMuchText ||
						(to.place ? undefined : t('booking.locationMissing'));

	function submit() {
		setTouched(true);
		if (!part || !amount || tooMuch || !to.place) return;
		try {
			book(
				{
					movementId,
					spaceId,
					type: 'receive',
					product,
					location: { id: to.place.id, name: to.place.name },
					quantity: amount.quantity,
					...(!device && { unit: entry.unit }),
					...returnOf(part),
					project,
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
			title={t('project.back')}
			description={`${product.name}, ${projectText(project)}`}
			closeLabel={t('booking.close')}
			notice={problem ? { status: 'danger', text: problem } : undefined}
			footer={
				<View className="w-full flex-row gap-2">
					<Button
						variant="outline"
						size="lg"
						className="h-auto min-h-12 flex-1 py-2"
						onPress={onBack}
					>
						{t('project.other')}
					</Button>
					<Button
						size="lg"
						className="h-auto min-h-12 flex-1 py-2"
						disabled={!parts?.length}
						onPress={submit}
					>
						{t('booking.book')}
					</Button>
				</View>
			}
		>
			{/* Lines the fields up with the description, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				{!parts &&
					(query.isError ? (
						<Alert status="danger">
							{t('project.materialError')}
						</Alert>
					) : query.fetchStatus === 'paused' ? (
						<Alert status="warn" title={t('net.offline')}>
							{t('project.backOffline')}
						</Alert>
					) : (
						<Spinner />
					))}
				{parts?.length === 0 && (
					<Alert status="warn">{t('project.backNone')}</Alert>
				)}
				{!!parts?.length && (
					<>
						{!(only && part) && (
							<Choices
								label={t('project.backWhat')}
								error={
									(touched || chosen) && !part
										? t('project.backChoose')
										: undefined
								}
								items={parts.map((p) => ({
									key: keyOf(p),
									title: rowText(
										{ ...p, product },
										today,
										locale
									),
									detail: [
										text(p.quantity),
										p.space.id !== spaceId &&
											t('project.backFrom', {
												name: p.space.name,
											}),
									]
										.filter(Boolean)
										.join(', '),
								}))}
								value={chosen}
								onChange={choose}
							/>
						)}
						{!device && (
							<AmountField
								entry={entry}
								baseUnit={product.baseUnit}
								helperText={
									part &&
									t('project.onProject', {
										quantity: text(part.quantity),
									})
								}
								error={
									tooMuchText ||
									(touched && !amount
										? t('booking.quantityInvalid')
										: undefined)
								}
							/>
						)}
						<PlaceField
							spaceId={spaceId}
							locations={locations}
							entry={to}
							missing={touched}
						/>
					</>
				)}
			</View>
		</Sheet>
	);
}
