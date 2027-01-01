import { Checkbox, Input, Text } from '@wirecore/wirelayer-native';
import { Search } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { findItems } from '../../lib/lots';

/// More are found by a search.
const MAX_ITEMS = 200;

/// Devices to tick, by their number, with a search when there are many.
export function Ticks({
	items,
	ticked,
	onToggle,
}: {
	items: { key: string; label: string; detail?: string }[];
	ticked: ReadonlySet<string>;
	onToggle: (key: string) => void;
}) {
	const [search, setSearch] = useState('');
	const found = search.trim() ? findItems(items, search) : items;
	return (
		<View className="gap-2">
			<View className="flex-row justify-between gap-3">
				<Text variant="label" role="heading">
					{t('devices.title')}
				</Text>
				<Text variant="muted" accessibilityLiveRegion="polite">
					{t('devices.ticked', {
						count: String(
							items.filter((i) => ticked.has(i.key)).length
						),
						all: String(items.length),
					})}
				</Text>
			</View>
			{items.length > 8 && (
				<Input
					size="lg"
					leadingIcon={Search}
					aria-label={t('devices.search')}
					placeholder={t('devices.search')}
					value={search}
					onChangeText={setSearch}
					clearable
					autoCorrect={false}
					autoCapitalize="none"
				/>
			)}
			{found.slice(0, MAX_ITEMS).map(({ key, label, detail }) => (
				<Checkbox
					key={key}
					checked={ticked.has(key)}
					onCheckedChange={() => onToggle(key)}
					accessibilityLabel={[label, detail]
						.filter(Boolean)
						.join(', ')}
					className="min-h-12 items-center"
				>
					<View className="flex-1">
						<Text className="font-mono">{label}</Text>
						{!!detail && (
							<Text className="text-[13px] text-muted">
								{detail}
							</Text>
						)}
					</View>
				</Checkbox>
			))}
			{(!found.length || found.length > MAX_ITEMS) && (
				<Text variant="muted">
					{found.length
						? t('project.takeFirst', { count: String(MAX_ITEMS) })
						: t('devices.noMatch')}
				</Text>
			)}
		</View>
	);
}
