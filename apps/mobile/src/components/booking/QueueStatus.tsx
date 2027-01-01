import { Alert, Button, Card, Text } from '@wirecore/wirelayer-native';
import { router } from 'expo-router';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { useSession } from '../../lib/auth';
import { canResendCount, countRefusal } from '../../lib/counts';
import {
	discard,
	flush,
	isConflict,
	ofSpace,
	refusedField,
	retry,
	retryWithout,
	useQueue,
	type QueueEntry,
} from '../../lib/queue';
import { fieldLabel, valueText } from '../../lib/productEdit';
import { errorText } from '../../lib/resolveCode';

/// Bookings of this space that wait to be sent, and those the server refused
/// („Prüfen“): send again with the same id, or discard. An edit in conflict
/// leads to the page that merges it, one of a merged product to the kept one.
export function QueueStatus({ spaceId }: { spaceId: string }) {
	const locale = useLocale();
	// Another account has other entries.
	useSession();
	const { pending, failed } = ofSpace(spaceId, useQueue());
	return (
		<>
			{pending.length > 0 && (
				<Alert
					status="info"
					title={t('booking.pending', {
						count: String(pending.length),
					})}
				>
					{t('booking.pendingText')}
				</Alert>
			)}
			{failed.length > 0 && (
				<Card
					title={t('booking.review')}
					subtitle={t('booking.reviewText')}
				>
					<View className="gap-4">
						{failed.map((e) => (
							<View key={e.id} className="gap-2">
								<Text className="font-sans-semibold">
									{e.label}
								</Text>
								{e.edit?.fields.map((f) => (
									<Text key={f.field} className="text-sm">
										{fieldLabel(f, undefined)}:{' '}
										{valueText(
											f.field,
											f.mine,
											e.edit!.product.baseUnit,
											locale,
											f.custom
										)}
									</Text>
								))}
								<Text className="text-sm text-danger">
									{reason(e)}
								</Text>
								<View className="flex-row flex-wrap gap-2">
									<NextStep entry={e} spaceId={spaceId} />
									<Button
										className="h-11"
										variant="outline"
										onPress={() => discard(e.id)}
										accessibilityLabel={`${t('booking.discard')}: ${e.label}`}
									>
										{t('booking.discard')}
									</Button>
								</View>
							</View>
						))}
					</View>
				</Card>
			)}
		</>
	);
}

function reason(e: QueueEntry): string {
	if (isConflict(e)) return t('merge.needed');
	if (e.lastError?.code === 'UNIT')
		return t('product.unitChanged', { unit: e.lastError.message });
	const field = refusedField(e);
	if (field)
		return t(
			e.lastError!.reason === 'FIELD_GONE'
				? 'fields.gone'
				: 'fields.refused',
			{ name: fieldLabel(field, undefined) }
		);
	const refusal = countRefusal(e);
	if (refusal) return t(refusal);
	if (e.lastError?.reason === 'NOT_ENOUGH') return t('booking.notEnough');
	if (e.kept) return t('product.merged', { name: e.kept.name });
	return e.kept === null ? t('product.gone') : errorText(e.lastError);
}

/// What helps with a refused entry, next to discarding it: nothing for an edit
/// of a deleted product or in an old unit, and for a count that is refused for
/// good.
function NextStep({ entry, spaceId }: { entry: QueueEntry; spaceId: string }) {
	const { id, kept, edit, label } = entry;
	if (
		kept === null ||
		entry.lastError?.code === 'UNIT' ||
		!canResendCount(entry)
	)
		return null;
	const refused = refusedField(entry);
	const [text, onPress] = isConflict(entry)
		? [
				t('merge.title'),
				() =>
					router.push({
						pathname: '/merge-edit',
						params: { spaceId, productId: edit!.product.id },
					}),
			]
		: kept
			? [
					t('product.openKept', { name: kept.name }),
					() => router.push(`/space/${spaceId}/product/${kept.id}`),
				]
			: [
					t(refused ? 'fields.without' : 'booking.retry'),
					() => {
						if (refused) retryWithout(id, refused.field);
						else retry(id);
						void flush();
					},
				];
	return (
		<Button
			className="h-11"
			onPress={onPress}
			accessibilityLabel={`${text}: ${label}`}
		>
			{text}
		</Button>
	);
}
