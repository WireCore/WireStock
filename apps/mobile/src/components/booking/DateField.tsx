import { Button, Calendar, Text } from '@wirecore/wirelayer-native';
import { Sheet } from '../ui/Sheet';
import { CalendarDays } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { t, useLocale } from '../../i18n';

/// A date, such as a best-before one: the field opens a calendar sheet that takes the day
/// with "Übernehmen" or clears it with "Kein Datum". WireLayer's DatePicker
/// picks on the first tap and has no confirm step.
export function DateField({
	label,
	description,
	value,
	onChange,
	min,
	max,
	required,
}: {
	label: string;
	/// Under the sheet's title, e.g. the product.
	description?: string;
	/// `YYYY-MM-DD` or null.
	value: string | null;
	onChange: (value: string | null) => void;
	/// The first and the latest day.
	min?: string;
	max?: string;
	/// Always a date: without the button that clears it.
	required?: boolean;
}) {
	const locale = useLocale();
	const muted = useResolveClassNames('text-muted').color as string;
	// undefined: the sheet is closed.
	const [draft, setDraft] = useState<string | null>();
	const text = value
		? new Intl.DateTimeFormat(locale, {
				day: '2-digit',
				month: '2-digit',
				year: 'numeric',
				timeZone: 'UTC',
			}).format(new Date(value))
		: null;
	const close = (next?: string | null) => {
		if (next !== undefined) onChange(next);
		setDraft(undefined);
	};
	return (
		<>
			<Pressable
				onPress={() => setDraft(value)}
				accessibilityRole="button"
				accessibilityLabel={`${label}: ${text ?? t('booking.noDate')}`}
				accessibilityHint={t('booking.openCalendar')}
				className="h-12 w-full flex-row items-center gap-2.5 rounded-[10px] border border-line-strong bg-bg pr-2.5 pl-4"
			>
				<Text
					className={`flex-1 text-base ${text ? 'tabular-nums' : 'text-muted'}`}
				>
					{text ?? t('booking.noDate')}
				</Text>
				<CalendarDays size={18} color={muted} />
			</Pressable>
			{draft !== undefined && (
				<Sheet
					open
					onOpenChange={(open) => !open && close()}
					title={label}
					description={description}
					closeLabel={t('booking.close')}
					footer={
						<View className="w-full flex-row gap-2">
							{!required && (
								<Button
									variant="outline"
									size="lg"
									className="flex-1"
									onPress={() => close(null)}
								>
									{t('booking.noDate')}
								</Button>
							)}
							<Button
								size="lg"
								className="flex-1"
								onPress={() => close(draft)}
							>
								{t('booking.apply')}
							</Button>
						</View>
					}
				>
					{/* Lines it up with the description, see BookingSheet. */}
					<View className="px-3 py-2">
						<Calendar
							value={draft}
							onValueChange={setDraft}
							min={min}
							max={max}
						/>
					</View>
				</Sheet>
			)}
		</>
	);
}
