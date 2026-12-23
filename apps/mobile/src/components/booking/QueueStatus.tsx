import { Alert, Button, Card, Text } from '@wirecore/wirelayer-native';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { useSession } from '../../lib/auth';
import { serverUrl } from '../../lib/config';
import {
	discard,
	flush,
	retry,
	useQueue,
	type QueueEntry,
} from '../../lib/queue';
import { errorText } from '../../lib/resolveCode';

/// Bookings of this space that wait to be sent, and those the server refused
/// („Prüfen“): send again with the same id, or discard.
export function QueueStatus({ spaceId }: { spaceId: string }) {
	useLocale();
	const account = useSession()?.account;
	const queue = useQueue();
	const mine = (list: QueueEntry[]) =>
		list.filter(
			(e) =>
				e.accountId === account &&
				e.serverUrl === serverUrl() &&
				e.spaceId === spaceId
		);
	const pending = mine(queue.pending);
	const failed = mine(queue.failed);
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
								<Text className="text-sm text-danger">
									{errorText(e.lastError)}
								</Text>
								<View className="flex-row gap-2">
									<Button
										className="h-11"
										onPress={() => {
											retry(e.id);
											void flush();
										}}
										accessibilityLabel={`${t('booking.retry')}: ${e.label}`}
									>
										{t('booking.retry')}
									</Button>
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
