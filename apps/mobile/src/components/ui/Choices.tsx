import { Field, Text } from '@wirecore/wirelayer-native';
import { Check } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

/// One of several things in two lines each, within a sheet.
export function Choices({
	label,
	error,
	items,
	value,
	onChange,
}: {
	label: string;
	error?: string;
	items: { key: string; title: string; detail: string }[];
	value: string | undefined;
	onChange: (key: string) => void;
}) {
	const fg = useResolveClassNames('text-fg').color as string;
	const line = useResolveClassNames('bg-line').backgroundColor as string;
	return (
		<Field label={label} error={error}>
			<View accessibilityRole="radiogroup" accessibilityLabel={label}>
				{items.map(({ key, title, detail }) => {
					const checked = key === value;
					return (
						<Pressable
							key={key}
							onPress={() => onChange(key)}
							accessibilityRole="radio"
							accessibilityState={{ checked }}
							accessibilityLabel={`${title}, ${detail}`}
							className="min-h-12 flex-row items-center gap-3 rounded-lg px-3 py-1.5"
							// As a style, see BookingSheet.
							style={{
								backgroundColor: checked ? line : undefined,
							}}
						>
							<View className="flex-1">
								<Text>{title}</Text>
								<Text className="text-[13px] text-muted">
									{detail}
								</Text>
							</View>
							{checked && <Check size={18} color={fg} />}
						</Pressable>
					);
				})}
			</View>
		</Field>
	);
}
