import {
	Alert,
	Badge,
	Card,
	EmptyState,
	IconButton,
	SegmentedControl,
	Spinner,
} from '@wirecore/wirelayer-native';
import { router, Stack } from 'expo-router';
import { Settings } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { OfflineBanner } from '../../components/stock/OfflineBanner';
import { t, useLocale } from '../../i18n';
import { useSession } from '../../lib/auth';
import {
	groupSpaces,
	loadContext,
	loadLastSpace,
	saveContext,
	type Choice,
} from '../../lib/context';
import { useMe } from '../../lib/me';
import { useOnline } from '../../lib/network';
import { useSpaces } from '../../lib/spaces';

/// Per launch: the remembered space opens once, going back shows the list.
let reopened = false;

export default function Home() {
	useLocale();
	const online = useOnline();
	const account = useSession()?.account ?? null;
	const me = useMe().data;
	const orgs = me?.organizations.map((m) => m.organization) ?? [];
	const [chosen, setChosen] = useState<Choice>();
	const choice =
		chosen ??
		(account
			? loadContext(
					account,
					orgs.map((o) => o.id)
				)
			: { kind: 'personal' });
	const spaces = useSpaces(choice);

	const opened = useRef(false);
	useEffect(() => {
		const last = account && loadLastSpace(account);
		if (
			reopened ||
			opened.current ||
			!last ||
			!spaces.data?.some((s) => s.id === last)
		)
			return;
		opened.current = reopened = true;
		router.push(`/space/${last}`);
	}, [account, spaces.data]);

	function choose(value: string) {
		const next: Choice =
			value === 'personal'
				? { kind: 'personal' }
				: { kind: 'organization', id: value };
		setChosen(next);
		if (account) saveContext(account, next);
	}

	return (
		<ScrollView
			contentContainerClassName="gap-4 p-4"
			refreshControl={
				<RefreshControl
					refreshing={spaces.isRefetching}
					onRefresh={() => void spaces.refetch()}
				/>
			}
		>
			<Stack.Screen
				options={{
					title: t('home.title'),
					headerRight: () => (
						<IconButton
							icon={Settings}
							label={t('settings.open')}
							variant="text"
							onPress={() => router.push('/settings')}
						/>
					),
				}}
			/>
			{!online && <OfflineBanner updatedAt={spaces.dataUpdatedAt} />}
			{orgs.length > 0 && (
				<SegmentedControl
					label={t('spaces.context')}
					value={choice.kind === 'personal' ? 'personal' : choice.id}
					onValueChange={choose}
					items={[
						{ value: 'personal', label: t('home.private') },
						...orgs.map((o) => ({ value: o.id, label: o.name })),
					]}
				/>
			)}
			{spaces.isPending && online && <Spinner />}
			{spaces.isError && (
				<Alert status="danger">{t('spaces.error')}</Alert>
			)}
			{spaces.data?.length === 0 && (
				<EmptyState
					title={t('spaces.none')}
					description={t('spaces.noneText')}
				/>
			)}
			{groupSpaces(spaces.data ?? []).map((group) => (
				<View key={group.owner} className="gap-2">
					{group.spaces.map((space) => (
						<Card
							key={space.id}
							title={space.name}
							subtitle={group.owner}
							accessibilityLabel={space.name}
							onPress={() => router.push(`/space/${space.id}`)}
						>
							{space.readOnlyReason && (
								<Badge variant="outline">
									{t('spaces.readOnly')}
								</Badge>
							)}
						</Card>
					))}
				</View>
			))}
		</ScrollView>
	);
}
