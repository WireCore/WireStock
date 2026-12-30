import { newMovementId } from '@wirestock/client';
import { Alert, Button, Text } from '@wirecore/wirelayer-native';
import { ScanBarcode } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { GqlError } from '../../lib/api';
import { parentText, placeText, type LabelledPlace } from '../../lib/labels';
import { useOnline } from '../../lib/network';
import { useMoveContainer } from '../../lib/places';
import { errorText } from '../../lib/resolveCode';
import { useStock } from '../../lib/shownStock';
import { Sheet } from '../ui/Sheet';

/// Confirms where a container goes. Mounted once per target: the movement id
/// belongs to that one move, also when it is sent again.
export function MoveSheet({
	container,
	target,
	onMoved,
	onOther,
	onClose,
}: {
	container: LabelledPlace;
	target: LabelledPlace;
	onMoved: () => void;
	/// Another target.
	onOther: () => void;
	onClose: () => void;
}) {
	const online = useOnline();
	const [movementId] = useState(newMovementId);
	const move = useMoveContainer(onMoved);
	const stock = useStock(container.spaceId, {
		locationId: container.id,
		search: '',
		expiringWithinDays: null,
	}).data;
	const refused = move.error instanceof GqlError ? move.error : null;
	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('label.moveTitle')}
			description={
				stock
					? t('label.moveContent', {
							name: container.name,
							count: String(
								new Set(stock.map((r) => r.product.id)).size
							),
						})
					: container.name
			}
			closeLabel={t('booking.close')}
			footer={
				<View className="w-full gap-2">
					<Button
						size="lg"
						block
						disabled={!online}
						loading={move.isPending}
						onPress={() =>
							!move.isPending &&
							move.mutate({
								spaceId: container.spaceId,
								id: container.id,
								movementId,
								toParentId: target.id,
							})
						}
					>
						{t('label.move')}
					</Button>
					<Button
						variant="outline"
						size="lg"
						block
						leadingIcon={ScanBarcode}
						disabled={move.isPending}
						onPress={onOther}
					>
						{t('label.otherTarget')}
					</Button>
				</View>
			}
		>
			<View className="gap-4 px-3 py-2">
				{!online && (
					<Alert status="warn" title={t('net.offline')}>
						{t('label.moveOffline')}
					</Alert>
				)}
				{move.isError && (
					<Alert status="danger">
						{!refused
							? t('label.moveNoAnswer')
							: refused.code === 'VALIDATION'
								? target.path.some((p) => p.id === container.id)
									? t('label.moveInside', {
											name: container.name,
											target: target.name,
										})
									: t('label.moveRefused')
								: errorText(refused)}
					</Alert>
				)}
				<View className="gap-1">
					<Text variant="muted">{t('label.from')}</Text>
					<Text className="font-sans-semibold text-base">
						{parentText(container) ?? t('place.top')}
					</Text>
				</View>
				<View className="gap-1">
					<Text variant="muted">{t('label.to')}</Text>
					<Text variant="title" className="text-[22px] leading-7">
						{placeText(target)}
					</Text>
				</View>
			</View>
		</Sheet>
	);
}
