import { Button, Text } from '@wirecore/wirelayer-native';
import { Sheet } from './Sheet';
import { Bell } from 'lucide-react-native';
import { View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { t, useLocale } from '../../i18n';
import { answer, usePrompt } from '../../lib/prompt';

/// The open question of lib/prompt as a bottom drawer: the reminder
/// permission, the sign-out with unsent bookings or the removal of an offline
/// copy with some. Closing it answers null.
export function PromptDrawer() {
	useLocale();
	const prompt = usePrompt();
	const fg = useResolveClassNames('text-fg').color as string;
	if (!prompt) return null;
	const reminders = prompt.kind === 'reminders';
	const [yes, no] = reminders
		? [t('reminders.allow'), t('reminders.later')]
		: [
				t(
					prompt.kind === 'removeCopy'
						? 'copy.removeContinue'
						: 'settings.unsentContinue'
				),
				t('settings.unsentCancel'),
			];
	return (
		<Sheet
			open
			onOpenChange={(open) => !open && answer(null)}
			title={
				reminders
					? t('reminders.askTitle')
					: t('booking.pending', { count: String(prompt.count) })
			}
			closeLabel={t('booking.close')}
			footer={
				<View className="w-full gap-2">
					{reminders ? (
						<>
							<Button
								size="lg"
								block
								onPress={() => answer(true)}
							>
								{yes}
							</Button>
							<Button
								variant="text"
								size="lg"
								block
								onPress={() => answer(false)}
							>
								{no}
							</Button>
						</>
					) : (
						<>
							{/* Staying is the default; signing out or removing is second. */}
							<Button
								size="lg"
								block
								onPress={() => answer(false)}
							>
								{no}
							</Button>
							<Button
								variant="outline"
								size="lg"
								block
								onPress={() => answer(true)}
							>
								{yes}
							</Button>
						</>
					)}
				</View>
			}
		>
			{reminders ? (
				// px-3: lined up with the title, see BookingSheet.
				<View className="gap-3.5 px-3 py-2">
					<View
						className="size-[52px] items-center justify-center rounded-xl bg-bg-2"
						accessibilityElementsHidden
						importantForAccessibility="no-hide-descendants"
					>
						<Bell size={24} color={fg} />
					</View>
					<Text className="text-base leading-6">
						{t('reminders.askText')}
					</Text>
				</View>
			) : (
				<Text className="px-3 py-2 text-base leading-6">
					{t(
						prompt.kind === 'removeCopy'
							? 'copy.removeText'
							: 'settings.unsentText'
					)}
				</Text>
			)}
		</Sheet>
	);
}
