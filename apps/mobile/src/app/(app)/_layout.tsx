import { Redirect, Stack } from 'expo-router';
import { useSession } from '../../lib/auth';

/// Signed-in screens; without a token the connect screen.
export default function AppLayout() {
	if (!useSession()?.token) return <Redirect href="/connect" />;
	return (
		<Stack>
			<Stack.Screen name="index" options={{ headerShown: false }} />
			<Stack.Screen name="space/[id]" options={{ headerShown: false }} />
		</Stack>
	);
}
