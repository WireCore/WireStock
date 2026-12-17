import { Button, Card, Text } from '@wirecore/wirelayer-native';
import { formatQuantity } from '@wirestock/client';
import { Link } from 'expo-router';
import { View } from 'react-native';

// shortcut: spike screen that proves Metro resolves WireLayer and @wirestock/client, replaced in Release 1.
export default function Index() {
	return (
		<View className="flex-1 justify-center p-4">
			<Card title="WireStock">
				<Text>{formatQuantity(2, 'Stück', 'de-DE')}</Text>
				<Link href="/connect" asChild>
					<Button>Verbinden</Button>
				</Link>
			</Card>
		</View>
	);
}
