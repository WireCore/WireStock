import { Alert, Button, Text } from '@wirecore/wirelayer-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Linking, View } from 'react-native';
import { t } from '../../i18n';

/// The camera with the supported code types; asks for permission first and
/// explains why. Without permission the manual entry next to it still works.
export function Scanner({
	paused,
	onCode,
}: {
	paused: boolean;
	onCode: (code: string) => void;
}) {
	const [permission, request] = useCameraPermissions();
	if (!permission) return null;
	if (!permission.granted)
		return (
			<View className="gap-3">
				<Alert status={permission.canAskAgain ? 'info' : 'warn'}>
					{t(
						permission.canAskAgain
							? 'scan.permission'
							: 'scan.denied'
					)}
				</Alert>
				{permission.canAskAgain ? (
					<Button onPress={() => void request()}>
						{t('scan.allow')}
					</Button>
				) : (
					<Button
						variant="outline"
						onPress={() => void Linking.openSettings()}
					>
						{t('scan.settings')}
					</Button>
				)}
			</View>
		);
	return (
		<View className="gap-2">
			<CameraView
				style={{ height: 260, borderRadius: 12, overflow: 'hidden' }}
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
			<Text>{t('scan.hint')}</Text>
		</View>
	);
}
