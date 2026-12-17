import { fonts, setAppearance } from '@wirecore/wirelayer-native';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { useEffect } from 'react';
import '../../global.css';

export default function RootLayout() {
	// The fonts ship with the package; render once they are loaded.
	const [loaded] = useFonts(fonts);

	useEffect(() => setAppearance({ theme: 'wirecore', mode: 'system' }), []);

	if (!loaded) return null;

	return <Stack />;
}
