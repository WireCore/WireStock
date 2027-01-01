import { Button, Text } from '@wirecore/wirelayer-native';
import { useRef, useState } from 'react';
import { Modal, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../../i18n';
import type { Source } from '../../lib/labels';
import { codeGuard } from '../../lib/resolveCode';
import { Scanner } from './Scanner';

/// The camera for a sheet, to scan one after the other: over the whole screen, as
/// Android draws the preview beyond a frame inside of a sheet. What is above and
/// below lies on top of it.
export function ScanView({
	title,
	status,
	onCode,
	onClose,
}: {
	title: string;
	/// How many there are.
	status: string;
	/// Why a code was not taken, or undefined.
	onCode: (raw: string, source: Source) => string | undefined;
	onClose: () => void;
}) {
	const { top, bottom } = useSafeAreaInsets();
	const guard = useRef(codeGuard()).current;
	const [last, setLast] = useState<{ text: string; refused: boolean }>();
	function read(raw: string, source: Source) {
		if (!guard(raw)) return;
		const problem = onCode(raw, source);
		setLast({ text: problem ?? raw.trim(), refused: !!problem });
		// As in the scan mode: a refused one feels different.
		Vibration.vibrate(problem ? [0, 60, 80, 60] : 60);
	}
	return (
		<Modal
			visible
			animationType="slide"
			onRequestClose={onClose}
			statusBarTranslucent
			navigationBarTranslucent
		>
			<View className="flex-1 justify-between bg-bg">
				<View className="absolute inset-0">
					<Scanner plain onCode={read} />
				</View>
				<View
					className="bg-bg px-4 pb-3"
					style={{ paddingTop: top + 12 }}
				>
					<Text variant="title" role="heading">
						{title}
					</Text>
				</View>
				<View
					className="gap-3 rounded-t-[20px] border-t border-line-2 bg-card px-4 pt-4"
					style={{ paddingBottom: bottom + 16 }}
				>
					<View accessibilityLiveRegion="polite" className="gap-1">
						<Text variant="muted">{status}</Text>
						<Text
							className={
								last?.refused
									? 'text-danger'
									: 'font-sans-semibold'
							}
						>
							{last
								? last.refused
									? last.text
									: `✓ ${last.text}`
								: t('scan.hint')}
						</Text>
					</View>
					<Button size="lg" block onPress={onClose}>
						{t('scan.done')}
					</Button>
				</View>
			</View>
		</Modal>
	);
}
