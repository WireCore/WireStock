import { Button, EmptyState } from '@wirecore/wirelayer-native';
import { router } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t, useLocale } from '../../i18n';
import { isOff, MORE } from '../../lib/more';
import { useSpace } from '../../lib/spaces';
import { QueueStatus } from '../booking/QueueStatus';
import { PageHeader } from '../ui/PageHeader';
import { OpenSheets } from '../ui/Sheet';

/// Around every page of a module of `MORE`: when the module is switched off,
/// also while the page is open, it says so instead and leads back to the stock.
/// An open sheet stays until it is saved or closed. What waits to be sent stays
/// in the queue.
export function ModulePage({
	spaceId,
	module,
	still,
	children,
}: {
	spaceId: string;
	module: string;
	/// It has something to do with the module off.
	still?: boolean;
	children: ReactNode;
}) {
	useLocale();
	const { bottom } = useSafeAreaInsets();
	const space = useSpace(spaceId).data;
	const [sheets, setSheets] = useState(0);
	const count = useCallback(
		(by: 1 | -1) => setSheets((open) => open + by),
		[]
	);
	if (!isOff(space, module) || still || sheets > 0)
		return <OpenSheets value={count}>{children}</OpenSheets>;
	const { label, icon } = MORE.find((e) => e.module === module)!;
	return (
		<View className="flex-1">
			<PageHeader title={t(label)} subtitle={space?.name} />
			<ScrollView
				contentContainerClassName="grow gap-4 px-4 pt-2"
				contentContainerStyle={{ paddingBottom: bottom + 16 }}
			>
				<QueueStatus spaceId={spaceId} />
				<EmptyState
					className="flex-1 justify-center"
					icon={icon}
					headingLevel={2}
					title={t('more.off', { name: t(label) })}
					description={t('more.offText')}
					actions={
						<Button
							size="lg"
							onPress={() =>
								router.dismissTo(`/space/${spaceId}`)
							}
						>
							{t('more.offBack')}
						</Button>
					}
				/>
			</ScrollView>
		</View>
	);
}
