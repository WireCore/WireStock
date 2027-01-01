import { formatQuantity } from '@wirestock/client';
import { Alert, Badge, Button, Text } from '@wirecore/wirelayer-native';
import { useMutation } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { SectionList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QueueStatus } from '../../components/booking/QueueStatus';
import { NoCount } from '../../components/count/NoCount';
import { useCountRefresh } from '../../components/count/useCountRefresh';
import { ModulePage } from '../../components/nav/ModulePage';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale } from '../../i18n';
import {
	canCount,
	differenceOf,
	differs,
	handIn,
	isCounted,
	progressOf,
	useCounts,
	type ShownLine,
} from '../../lib/counts';
import { useOnline } from '../../lib/network';
import { ofSpace, useQueue } from '../../lib/queue';
import { useSpace } from '../../lib/spaces';

/// The differences and what is still open, before a count goes to the manager.
export default function CountEndScreen() {
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	return (
		<ModulePage spaceId={spaceId} module="inventory">
			<CountEnd />
		</ModulePage>
	);
}

function CountEnd() {
	const locale = useLocale();
	const { spaceId, id } = useLocalSearchParams<{
		spaceId: string;
		id: string;
	}>();
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	const space = useSpace(spaceId).data;
	const counts = useCounts(spaceId);
	const count = counts.data?.find((c) => c.id === id);
	useCountRefresh(spaceId);
	const { failed: refused } = ofSpace(spaceId, useQueue());
	const submit = useMutation({
		// It says itself what an offline attempt means.
		networkMode: 'always',
		mutationFn: () => handIn(spaceId, count!, online),
		onSuccess: (problem) => {
			if (!problem)
				router.dismissTo({ pathname: '/counts', params: { spaceId } });
		},
	});

	if (!count)
		return (
			<NoCount
				title={t('count.finish')}
				spaceId={spaceId}
				counts={counts}
			/>
		);

	const { counted, differences, withheld } = progressOf(count);
	const waiting = count.lines.filter((l) => l.waiting).length;
	const open = count.lines.filter((l) => !isCounted(l));
	const sections = [
		{ key: 'different', data: count.lines.filter(differs) },
		{ key: 'open', data: open },
	].filter((s) => s.data.length);
	const amount = (n: number, { product }: ShownLine) =>
		formatQuantity(n, product.baseUnit, locale);
	const problem = submit.isError ? 'errors.generic' : submit.data;
	return (
		<View className="flex-1">
			<PageHeader title={t('count.finish')} subtitle={count.name} />
			<SectionList
				className="flex-1"
				sections={sections}
				keyExtractor={(line: ShownLine) => line.id}
				stickySectionHeadersEnabled={false}
				contentContainerClassName="px-4 pb-4"
				ListHeaderComponent={
					<View className="gap-3 py-2">
						{count.status === 'submitted' && (
							<Alert status="info">
								{t('count.submittedText')}
							</Alert>
						)}
						<Alert
							status="info"
							title={
								counted
									? t('count.summary', {
											count: String(counted),
											differences:
												differences === 0
													? t('count.noDifference')
													: differences === 1
														? t(
																'count.oneDifference'
															)
														: t(
																'count.differences',
																{
																	count: String(
																		differences
																	),
																}
															),
										})
									: t('count.nothing')
							}
						>
							{t('count.summaryText')}
						</Alert>
						{withheld > 0 && (
							<Alert
								status="warn"
								title={t('count.withheld', {
									count: String(withheld),
								})}
							>
								{t('count.withheldText')}
							</Alert>
						)}
						{waiting > 0 && (
							<Alert
								status="info"
								title={t('count.unsent', {
									count: String(waiting),
								})}
							>
								{t('count.unsentText')}
							</Alert>
						)}
						{refused.length > 0 && (
							<QueueStatus spaceId={spaceId} />
						)}
					</View>
				}
				renderSectionHeader={({
					section,
				}: {
					section: (typeof sections)[number];
				}) => (
					<View className="pb-1 pt-4">
						<Text variant="label" role="heading">
							{section.key === 'open'
								? t('count.openLines', {
										count: String(open.length),
									})
								: t('count.differenceTitle')}
						</Text>
						{section.key === 'open' && (
							<Text variant="muted">{t('count.openText')}</Text>
						)}
					</View>
				)}
				renderItem={({ item }: { item: ShownLine }) => (
					<View
						accessible
						className="min-h-16 flex-row items-center gap-3 border-b border-line py-2"
					>
						<View className="min-w-0 flex-1">
							<Text
								className="font-sans-semibold"
								numberOfLines={2}
							>
								{item.product.name}
							</Text>
							<Text className="text-[13px] text-muted">
								{[
									isCounted(item) &&
										t('count.difference', {
											expected: amount(
												Number(item.expected),
												item
											),
											counted: amount(
												Number(item.counted),
												item
											),
										}),
									count.locationIds.length > 1 &&
										item.location.name,
								]
									.filter(Boolean)
									.join(' · ')}
							</Text>
							{item.withheld && (
								<Text className="text-[13px] text-warn">
									{t('count.withheldLine')}
								</Text>
							)}
						</View>
						{isCounted(item) && (
							<Badge variant="warn">
								{`${differenceOf(item) > 0 ? '+' : ''}${formatQuantity(differenceOf(item), '', locale).trim()}`}
							</Badge>
						)}
					</View>
				)}
			/>
			<View
				className="gap-2 border-t border-line px-4 pt-3"
				style={{ paddingBottom: bottom + 12 }}
			>
				{(!online || problem) && (
					<Alert status="warn" variant="simple">
						{t(!online ? 'count.handInOffline' : problem!)}
					</Alert>
				)}
				{canCount(space, count) && (
					<Button
						size="lg"
						className="h-auto min-h-12 py-2"
						block
						disabled={!online || !counted}
						loading={submit.isPending}
						onPress={() => submit.mutate()}
					>
						{t('count.handIn')}
					</Button>
				)}
				<Button
					variant="outline"
					size="lg"
					className="h-auto min-h-12 py-2"
					block
					onPress={() => router.back()}
				>
					{t('count.goOn')}
				</Button>
			</View>
		</View>
	);
}
