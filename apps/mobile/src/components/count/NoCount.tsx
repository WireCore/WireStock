import { Alert, EmptyState, Spinner } from '@wirecore/wirelayer-native';
import { ClipboardList, CloudOff } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../../i18n';
import { refreshCounts, type useCounts } from '../../lib/counts';
import { useOnline } from '../../lib/network';
import { QueueStatus } from '../booking/QueueStatus';
import { PageHeader } from '../ui/PageHeader';

/// Instead of a count that is not there: still loading, not loaded, or closed
/// meanwhile, and then what happened to amounts the server did not take.
export function NoCount({
	title,
	spaceId,
	counts: { data, isError },
}: {
	title: string;
	spaceId: string;
	counts: Pick<ReturnType<typeof useCounts>, 'data' | 'isError'>;
}) {
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	// The known list may be older than a count that was just started.
	const [asked, setAsked] = useState(false);
	useEffect(() => {
		void refreshCounts(spaceId).finally(() => setAsked(true));
	}, [spaceId]);
	return (
		<View className="flex-1">
			<PageHeader title={title} />
			<ScrollView
				contentContainerClassName="grow gap-4 px-4 pt-2"
				contentContainerStyle={{ paddingBottom: bottom + 16 }}
			>
				<QueueStatus spaceId={spaceId} />
				{!asked ? (
					<Spinner />
				) : data ? (
					<EmptyState
						className="flex-1 justify-center"
						icon={ClipboardList}
						headingLevel={2}
						title={t('count.gone')}
					/>
				) : !online ? (
					<EmptyState
						className="flex-1 justify-center"
						icon={CloudOff}
						headingLevel={2}
						title={t('net.offline')}
						description={t('net.neverLoaded')}
					/>
				) : isError ? (
					<Alert status="danger">{t('count.error')}</Alert>
				) : (
					<Spinner />
				)}
			</ScrollView>
		</View>
	);
}
