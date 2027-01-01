import { Field, Input, Text } from '@wirecore/wirelayer-native';
import { Check, ChevronDown, Search, X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { t } from '../../i18n';
import { Sheet } from './Sheet';

/// More are found by a search.
const MAX_ITEMS = 50;

type Item = { value: string; label: string };

/// A field that opens a sheet to search and choose in. WireLayer's Combobox
/// opens a sheet as low as its list, which lies behind the keyboard; this one is
/// always tall, so that the search and the first choices are above it.
export function Picker({
	label,
	helperText,
	error,
	optional,
	items,
	value,
	placeholder,
	emptyText,
	maxLength,
	onChange,
	onTyped,
	onClear,
	clearLabel,
}: {
	label: string;
	helperText?: string;
	error?: string;
	optional?: boolean;
	/// What is offered for a search; all without one.
	items: (search: string) => Item[];
	/// What the field shows.
	value: string | null;
	placeholder: string;
	emptyText: string;
	maxLength?: number;
	onChange: (value: string) => void;
	/// Takes any text: what was typed counts on enter, and when the sheet is
	/// closed with nothing chosen before.
	onTyped?: (text: string) => void;
	onClear?: () => void;
	clearLabel?: string;
}) {
	const muted = useResolveClassNames('text-muted').color as string;
	const fg = useResolveClassNames('text-fg').color as string;
	const line = useResolveClassNames('bg-line').backgroundColor as string;
	const { height } = useWindowDimensions();
	// undefined: the sheet is closed.
	const [search, setSearch] = useState<string>();
	const found = search === undefined ? [] : items(search);
	/// `entered`: the text of the enter, which may be ahead of `search`.
	const close = (entered?: string) => {
		const typed = (entered ?? search)?.trim();
		if (typed && (entered !== undefined || !value)) onTyped?.(typed);
		setSearch(undefined);
	};
	return (
		<>
			<Field
				label={label}
				helperText={helperText}
				error={error}
				optional={optional}
			>
				<View className="flex-row items-center gap-2">
					<Pressable
						onPress={() => setSearch('')}
						accessibilityRole="button"
						accessibilityLabel={`${label}: ${value ?? placeholder}`}
						accessibilityHint={error ?? helperText}
						className={`min-h-12 flex-1 flex-row items-center gap-2.5 rounded-[10px] border bg-bg py-1.5 pr-2.5 pl-4 ${error ? 'border-danger' : 'border-line-strong'}`}
					>
						<Text
							className={`flex-1 text-base ${value ? '' : 'text-muted'}`}
						>
							{value ?? placeholder}
						</Text>
						<ChevronDown size={18} color={muted} />
					</Pressable>
					{onClear && value && (
						<Pressable
							onPress={onClear}
							accessibilityRole="button"
							accessibilityLabel={clearLabel}
							className="size-12 items-center justify-center rounded-lg active:opacity-60"
						>
							<X size={20} color={muted} />
						</Pressable>
					)}
				</View>
			</Field>
			{search !== undefined && (
				<Sheet
					open
					onOpenChange={(open) => !open && close()}
					title={label}
					size="xl"
					closeLabel={t('booking.close')}
				>
					{/* Lines it up with the title, see BookingSheet. The room
					below lets the last choices scroll out from behind the
					keyboard. */}
					<View
						className="gap-2 px-3 py-2"
						style={{ paddingBottom: height / 2 }}
					>
						<Input
							autoFocus
							size="lg"
							leadingIcon={Search}
							aria-label={placeholder}
							placeholder={placeholder}
							value={search}
							// Reported after the enter it must not open the sheet again.
							onChangeText={(text) =>
								setSearch((now) =>
									now === undefined ? now : text
								)
							}
							onSubmitEditing={(e) =>
								onTyped && close(e.nativeEvent.text)
							}
							maxLength={maxLength}
							clearable
							autoCorrect={false}
							autoCapitalize="none"
						/>
						<View
							accessibilityRole="radiogroup"
							accessibilityLabel={label}
						>
							{found.slice(0, MAX_ITEMS).map((item) => {
								const checked = item.label === value;
								return (
									<Pressable
										key={item.value}
										onPress={() => {
											onChange(item.value);
											setSearch(undefined);
										}}
										accessibilityRole="radio"
										accessibilityState={{ checked }}
										accessibilityLabel={item.label}
										className="min-h-12 flex-row items-center gap-3 rounded-lg px-3 py-1.5 active:opacity-60"
										// As a style, see BookingSheet.
										style={{
											backgroundColor: checked
												? line
												: undefined,
										}}
									>
										<Text className="flex-1">
											{item.label}
										</Text>
										{checked && (
											<Check size={18} color={fg} />
										)}
									</Pressable>
								);
							})}
						</View>
						{(!found.length || found.length > MAX_ITEMS) && (
							<Text variant="muted" className="px-3">
								{found.length
									? t('project.takeFirst', {
											count: String(MAX_ITEMS),
										})
									: emptyText}
							</Text>
						)}
					</View>
				</Sheet>
			)}
		</>
	);
}
