import { formatQuantity } from '@wirestock/client';
import {
	Alert,
	Badge,
	Button,
	EmptyState,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { useLocalSearchParams } from 'expo-router';
import { CloudOff, Hammer } from 'lucide-react-native';
import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QueueStatus } from '../../components/booking/QueueStatus';
import { ModulePage } from '../../components/nav/ModulePage';
import { ReturnMaterial } from '../../components/project/ReturnMaterial';
import { TakeMaterial } from '../../components/project/TakeMaterial';
import { ListRow } from '../../components/ui/ListRow';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale, type Locale } from '../../i18n';
import type { ProjectName } from '../../lib/booking';
import { useOnline } from '../../lib/network';
import { canCreate } from '../../lib/products';
import {
	PROJECT_BADGE,
	useMaterial,
	useProject,
	type Material,
} from '../../lib/projects';
import { errorText } from '../../lib/resolveCode';
import { useSpace } from '../../lib/spaces';

/// A project with the material on it: take some for it, or bring some back.
export default function ProjectScreen() {
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	return (
		<ModulePage spaceId={spaceId} module="projects">
			<Project />
		</ModulePage>
	);
}

/// "18.12., Milan Ott".
const takenText = (
	{ lastWithdrawal }: Material,
	locale: Locale
): string | undefined =>
	lastWithdrawal
		? [
				new Intl.DateTimeFormat(locale, {
					day: '2-digit',
					month: '2-digit',
				}).format(new Date(lastWithdrawal.at)),
				lastWithdrawal.user?.name,
			]
				.filter(Boolean)
				.join(', ')
		: undefined;

function Project() {
	const locale = useLocale();
	const { spaceId, id } = useLocalSearchParams<{
		spaceId: string;
		id: string;
	}>();
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	const space = useSpace(spaceId).data;
	const { data: project, error } = useProject(spaceId, id);
	const query = useMaterial(spaceId, id);
	const pages = query.data?.pages;
	const material = pages?.flatMap((p) => p.material);
	const out = material?.filter((m) => !m.gone && Number(m.quantity) > 0);
	// With the project it was opened for: one closed meanwhile leaves the copy.
	const [sheet, setSheet] = useState<{
		kind: 'take' | 'back';
		project: ProjectName;
	}>();
	const writable = canCreate(space);
	const closed = project?.status === 'closed';
	const named = project && {
		id: project.id,
		name: project.name,
		number: project.number,
	};
	const more = query.hasNextPage && (
		<Button
			variant="outline"
			className="mx-4 mt-3 min-h-11 self-start"
			loading={query.isFetchingNextPage}
			onPress={() => void query.fetchNextPage()}
		>
			{t('project.more')}
		</Button>
	);
	// What is out may all be on a later page.
	const back = !!out?.length || !!more;
	return (
		<View className="flex-1">
			<PageHeader
				title={project?.name ?? t('project.one')}
				subtitle={
					[project?.customer, project?.number]
						.filter(Boolean)
						.join(', ') || space?.name
				}
			/>
			<ScrollView
				contentContainerClassName="grow gap-4 pb-4 pt-2"
				refreshControl={
					<RefreshControl
						refreshing={query.isRefetching}
						onRefresh={() => void query.refetch()}
					/>
				}
			>
				<View className="gap-4 px-4">
					{project && (
						<Badge
							variant={PROJECT_BADGE[project.status]}
							className="self-start"
						>
							{t(`project.${project.status}`)}
						</Badge>
					)}
					{!!project?.note && <Text>{project.note}</Text>}
					{closed && (
						<Alert status="info">{t('project.closedText')}</Alert>
					)}
					{!project && error && (
						<Alert status="danger">{errorText(error)}</Alert>
					)}
					<QueueStatus spaceId={spaceId} />
				</View>
				<View>
					<Text variant="label" role="heading" className="px-4 pb-1">
						{t('project.material')}
					</Text>
					{material?.map((m) => {
						const name = m.gone
							? `${m.product.name} (${t('project.unknown')})`
							: m.product.name;
						const quantity = formatQuantity(
							Number(m.quantity),
							m.product.baseUnit,
							locale
						);
						const taken = takenText(m, locale);
						return (
							<ListRow
								key={m.product.id}
								title={name}
								subtitle={taken}
								imageUrl={m.product.imageUrl}
								trailing={
									<Text className="font-medium tabular-nums">
										{quantity}
									</Text>
								}
								accessibilityLabel={[name, taken, quantity]
									.filter(Boolean)
									.join(', ')}
							/>
						);
					})}
					{more}
					{material?.length === 0 && (
						<EmptyState
							size="sm"
							icon={Hammer}
							title={t('project.materialNone')}
						/>
					)}
					{pages?.some((p) => p.elsewhere) && (
						<Text variant="muted" className="px-4 pt-3 text-sm">
							{t('project.elsewhere')}
						</Text>
					)}
					{!online ? (
						<EmptyState
							size="sm"
							icon={CloudOff}
							title={t('net.offline')}
							description={t('project.materialOffline')}
						/>
					) : query.isError ? (
						<View className="px-4 pt-2">
							<Alert status="danger">
								{t('project.materialError')}
							</Alert>
						</View>
					) : (
						!material && <Spinner />
					)}
				</View>
			</ScrollView>
			{writable && named && (
				<View
					className="gap-2 border-t border-line px-4 pt-3"
					style={{ paddingBottom: bottom + 12 }}
				>
					{!closed && (
						<Button
							size="lg"
							className="h-auto min-h-12 py-2"
							block
							onPress={() =>
								setSheet({ kind: 'take', project: named })
							}
						>
							{t('project.take')}
						</Button>
					)}
					{back && (
						<Button
							variant="outline"
							size="lg"
							className="h-auto min-h-12 py-2"
							block
							disabled={!online}
							onPress={() =>
								setSheet({ kind: 'back', project: named })
							}
						>
							{t('project.back')}
						</Button>
					)}
					{back && !online && (
						<Text variant="muted" className="text-sm">
							{t('project.backOffline')}
						</Text>
					)}
				</View>
			)}
			{sheet?.kind === 'take' && (
				<TakeMaterial
					spaceId={spaceId}
					project={sheet.project}
					onClose={() => setSheet(undefined)}
				/>
			)}
			{sheet?.kind === 'back' && (
				<ReturnMaterial
					spaceId={spaceId}
					project={sheet.project}
					material={out ?? []}
					more={more}
					onClose={() => setSheet(undefined)}
				/>
			)}
		</View>
	);
}
