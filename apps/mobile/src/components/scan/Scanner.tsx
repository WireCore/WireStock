import { Button, EmptyState, Text } from '@wirecore/wirelayer-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Camera } from 'lucide-react-native';
import { Linking, View } from 'react-native';
import { t } from '../../i18n';

/// The camera over the free height with a frame and the supported code types;
/// asks for permission first and explains why. Without permission the manual
/// entry below it still works.
export function Scanner({
	paused,
	onCode,
}: {
	paused: boolean;
	onCode: (code: string) => void;
}) {
	const [permission, request] = useCameraPermissions();
	if (!permission) return <View className="flex-1" />;
	if (!permission.granted)
		return permission.canAskAgain ? (
			<EmptyState
				className="flex-1 justify-center px-5"
				icon={Camera}
				headingLevel={2}
				title={t('scan.allow')}
				description={t('scan.permission')}
				actions={
					<Button size="lg" block onPress={() => void request()}>
						{t('scan.allow')}
					</Button>
				}
			/>
		) : (
			<EmptyState
				className="flex-1 justify-center px-5"
				icon={Camera}
				headingLevel={2}
				title={t('scan.deniedTitle')}
				description={t('scan.denied')}
				actions={
					<Button
						variant="outline"
						size="lg"
						block
						onPress={() => void Linking.openSettings()}
					>
						{t('scan.settings')}
					</Button>
				}
			/>
		);
	return (
		<View className="flex-1">
			<View className="flex-1 overflow-hidden">
				<CameraView
					style={{ flex: 1 }}
					facing="back"
					barcodeScannerSettings={{
						barcodeTypes: [
							'ean13',
							'ean8',
							'upc_a',
							'upc_e',
							'code128',
							'qr',
						],
					}}
					onBarcodeScanned={
						paused ? undefined : ({ data }) => onCode(data)
					}
					accessibilityLabel={t('scan.hint')}
				/>
				{/* The frame where the code belongs; not a crop, the whole picture is read. */}
				<View className="pointer-events-none absolute inset-0 items-center justify-center">
					<View className="h-40 w-64 rounded-2xl border-2 border-white/80" />
				</View>
			</View>
			<Text className="px-4 py-3 text-center">{t('scan.hint')}</Text>
		</View>
	);
}
