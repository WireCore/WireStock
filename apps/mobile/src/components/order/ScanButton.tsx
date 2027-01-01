import { Button, Text } from '@wirecore/wirelayer-native';
import { ScanBarcode } from 'lucide-react-native';
import { Pressable } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { t } from '../../i18n';

/// Opens `ArticleScan`, and ends it.
export function ScanButton({
	scanning,
	onChange,
}: {
	scanning: boolean;
	onChange: (scanning: boolean) => void;
}) {
	const onAccent = useResolveClassNames('text-on-accent').color as string;
	return scanning ? (
		<Button
			variant="outline"
			size="lg"
			className="h-auto min-h-12 py-2"
			block
			onPress={() => onChange(false)}
		>
			{t('count.stopScan')}
		</Button>
	) : (
		// Local: WireLayer's Button has no accent colour.
		<Pressable
			accessibilityRole="button"
			onPress={() => onChange(true)}
			className="min-h-12 flex-row items-center justify-center gap-2 rounded-full bg-accent px-5 py-2 active:opacity-80"
		>
			<ScanBarcode size={20} color={onAccent} />
			<Text className="shrink text-center font-sans-semibold text-base text-on-accent">
				{t('receipt.scan')}
			</Text>
		</Pressable>
	);
}
