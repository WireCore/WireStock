import {
	Alert,
	Badge,
	EmptyState,
	SearchField,
	Spinner,
} from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CloudOff, Hammer } from 'lucide-react-native';
import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QueueStatus } from '../../components/booking/QueueStatus';
import { ModulePage } from '../../components/nav/ModulePage';
import { ListRow } from '../../components/ui/ListRow';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale } from '../../i18n';
import { useOnline } from '../../lib/network';
import { PROJECT_BADGE, useProjects } from '../../lib/projects';
import { useSpace } from '../../lib/spaces';
import { useDebounced } from '../../lib/useDebounced';

/// The planned and running projects of a space. They are made in the web app.
export default function ProjectsScreen() {
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	return (
		<ModulePage spaceId={spaceId} module="projects">
			<Projects />
		</ModulePage>
	);
}

function Projects() {
	useLocale();
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	const space = useSpace(spaceId).data;
	const [search, setSearch] = useState('');
	const { data, isError, isRefetching, refetch } = useProjects(
		spaceId,
		useDebounced(search)
	);
	return (
		<View className="flex-1">
			<PageHeader title={t('project.title')} subtitle={space?.name} />
			<View className="px-4 pb-2">
				<SearchField
					value={search}
					onValueChange={setSearch}
					label={t('project.search')}
					placeholder={t('project.search')}
				/>
			</View>
			<FlatList
				data={data ?? []}
				keyExtractor={(p) => p.id}
				keyboardShouldPersistTaps="handled"
				contentContainerStyle={{
					flexGrow: 1,
					paddingBottom: bottom + 16,
				}}
				refreshControl={
					<RefreshControl
						refreshing={isRefetching}
						onRefresh={refetch}
					/>
				}
				ListHeaderComponent={
					<View className="gap-4 px-4">
						<QueueStatus spaceId={spaceId} />
					</View>
				}
				renderItem={({ item: p }) => {
					const state = t(`project.${p.status}`);
					const detail = [p.customer, p.number]
						.filter(Boolean)
						.join(', ');
					return (
						<ListRow
							icon={Hammer}
							title={p.name}
							subtitle={detail}
							trailing={
								<Badge variant={PROJECT_BADGE[p.status]}>
									{state}
								</Badge>
							}
							accessibilityLabel={[p.name, detail, state]
								.filter(Boolean)
								.join(', ')}
							onPress={() =>
								router.push({
									pathname: '/project',
									params: { spaceId, id: p.id },
								})
							}
						/>
					);
				}}
				ListEmptyComponent={
					data ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={Hammer}
							headingLevel={2}
							title={
								search.trim()
									? t('project.noMatch', {
											search: search.trim(),
										})
									: t('project.none')
							}
							description={
								search.trim()
									? undefined
									: t('project.noneText')
							}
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
						<View className="p-4">
							<Alert status="danger">{t('project.error')}</Alert>
						</View>
					) : (
						<Spinner />
					)
				}
			/>
		</View>
	);
}
