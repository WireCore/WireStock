import { Card, Text } from '@wirecore/wirelayer-native';
import { formatQuantity } from '@wirestock/client';
import { View } from 'react-native';

// shortcut: spike screen that proves Metro resolves WireLayer and @wirestock/client, replaced in Release 1.
export default function Index() {
	return (
		<View className="flex-1 justify-center p-4">
			<Card title="WireStock">
				<Text>{formatQuantity(2, 'Stück', 'de-DE')}</Text>
			</Card>
		</View>
	);
}
