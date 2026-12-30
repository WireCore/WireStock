import { Select } from '@wirecore/wirelayer-native';
import { Pressable, Text, View } from 'react-native';

/// One of a few choices: segments up to three, a select from four.
/// Local: WireLayer's SegmentedControl items are 32 px high, the app needs
/// 44 px touch targets (see WIRELAYER-LUECKEN.md).
export function Segments({
	items,
	value,
	onChange,
	label,
}: {
	items: { value: string; label: string }[];
	value: string;
	onChange: (value: string) => void;
	/// For screen readers.
	label: string;
}) {
	return items.length > 3 ? (
		<Select
			items={items}
			value={value}
			onValueChange={(v) => v !== null && onChange(v)}
			aria-label={label}
			title={label}
			// The select takes '' for no choice.
			placeholder={items.find((i) => i.value === '')?.label}
			size="lg"
		/>
	) : (
		<View
			role="radiogroup"
			aria-label={label}
			className="w-full flex-row gap-0.5 rounded-full border border-line-2 p-[3px]"
		>
			{items.map((item) => {
				const checked = item.value === value;
				return (
					<Pressable
						key={item.value}
						role="radio"
						aria-checked={checked}
						onPress={() => onChange(item.value)}
						className={`min-h-11 flex-1 items-center justify-center rounded-full px-3 active:opacity-80 ${checked ? 'bg-primary' : ''}`}
					>
						<Text
							numberOfLines={1}
							className={`font-sans-semibold text-[13px] ${checked ? 'text-on-primary' : 'text-muted'}`}
						>
							{item.label}
						</Text>
					</Pressable>
				);
			})}
		</View>
	);
}
