import { Text } from '@wirecore/wirelayer-native';
import { Sheet } from '../ui/Sheet';
import { router } from 'expo-router';
import { Check, House } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { t } from '../../i18n';
import { groupSpaces } from '../../lib/context';
import { placeRows } from '../../lib/nav';
import { useLocations, useSpaces } from '../../lib/spaces';
import { NewPlace } from '../booking/NewPlace';
import { ContextSwitch, useChoice } from './ContextSwitch';

/// Sheet "Bereich und Ort": the context and one list of its spaces with the
/// current space's locations. A space opens it, a location filters the stock,
/// the current space shows all places again.
export function PlacePicker({
	spaceId,
	locationId,
	onLocation,
	onClose,
}: {
	spaceId: string;
	locationId: string | null;
	onLocation: (id: string | null) => void;
	onClose: () => void;
}) {
	const context = useChoice();
	const spaces = groupSpaces(useSpaces(context.choice).data ?? []).flatMap(
		(g) => g.spaces
	);
	const rows = placeRows(spaces, spaceId, useLocations(spaceId).data ?? []);
	const muted = useResolveClassNames('text-muted').color as string;
	const fg = useResolveClassNames('text-fg').color as string;
	const selected = locationId ?? spaceId;

	function pick(row: (typeof rows)[number]) {
		if (row.id === spaceId) return onLocation(null);
		if (!row.space) return onLocation(row.id);
		onClose();
		router.replace(`/space/${row.id}`);
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('nav.picker')}
		>
			<View className="gap-4">
				<ContextSwitch {...context} />
				<View>
					{rows.map((row) => {
						const current = row.id === selected;
						return (
							<Pressable
								key={row.id}
								onPress={() => pick(row)}
								accessibilityRole="button"
								accessibilityState={{ selected: current }}
								className="min-h-11 flex-row items-center gap-3 pr-3"
								style={{ paddingLeft: 12 + row.depth * 18 }}
							>
								{/* Mounted with its colour, like the bottom bar:
								a background added to a live view kept square
								corners on Android. */}
								{current && (
									<View className="absolute inset-0 rounded-lg bg-line" />
								)}
								{row.space && <House size={18} color={muted} />}
								<Text
									variant={row.space ? 'title' : 'body'}
									className="flex-1 text-[15px]"
								>
									{row.label}
								</Text>
								{current && <Check size={18} color={fg} />}
							</Pressable>
						);
					})}
				</View>
				<NewPlace spaceId={spaceId} onCreated={onLocation} />
			</View>
		</Sheet>
	);
}
