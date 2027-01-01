import { Text } from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { ScrollView, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { SpaceHeader } from '../../../../components/nav/SpaceHeader';
import { ListRow } from '../../../../components/ui/ListRow';
import { t, useLocale } from '../../../../i18n';
import { useMoreEntries, type MoreEntry } from '../../../../lib/more';
import { useSpace } from '../../../../lib/spaces';

/// The pages of the modules that are on in the space, and of what is still out.
export default function MoreScreen() {
	useLocale();
	const { id } = useLocalSearchParams<{ id: string }>();
	const space = useSpace(id).data;
	const entries = useMoreEntries(id);
	return (
		<View className="flex-1">
			<SpaceHeader title={t('nav.more')} />
			<ScrollView contentContainerClassName="pb-4">
				{entries.map((entry) => (
					<Entry key={entry.module} spaceId={id} entry={entry} />
				))}
				{space && (
					<Text variant="muted" className="px-4 pt-4 text-sm">
						{t(entries.length ? 'more.hint' : 'more.none')}
					</Text>
				)}
			</ScrollView>
		</View>
	);
}

function Entry({ spaceId, entry }: { spaceId: string; entry: MoreEntry }) {
	const status = entry.useStatus(spaceId);
	const muted = useResolveClassNames('text-muted').color as string;
	const label = t(entry.label);
	return (
		<ListRow
			icon={entry.icon}
			title={label}
			subtitle={status}
			trailing={<ChevronRight size={20} color={muted} />}
			accessibilityLabel={status ? `${label}, ${status}` : label}
			onPress={() =>
				router.push({ pathname: entry.pathname, params: { spaceId } })
			}
		/>
	);
}
