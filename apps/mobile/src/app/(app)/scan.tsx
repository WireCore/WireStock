import { Alert, Button, Field, Input } from '@wirecore/wirelayer-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, Vibration, View } from 'react-native';
import { Scanner } from '../../components/scan/Scanner';
import { t, useLocale } from '../../i18n';
import { useOnline } from '../../lib/network';
import { canCreate } from '../../lib/products';
import {
	codeGuard,
	errorText,
	resolveCode,
	type Resolved,
} from '../../lib/resolveCode';
import { useSpace } from '../../lib/spaces';

export default function ScanScreen() {
	useLocale();
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	const online = useOnline();
	const space = useSpace(spaceId).data;
	const [manual, setManual] = useState('');
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<string>();
	const guard = useRef(codeGuard()).current;
	// Set synchronously: the camera fires faster than state updates.
	const working = useRef(false);

	async function lookup(raw: string) {
		const code = raw.trim();
		if (!code || working.current) return;
		working.current = true;
		setBusy(true);
		setMessage(undefined);
		try {
			const found = await resolveCode(spaceId, code, online);
			open(found, code);
		} catch (error) {
			setMessage(errorText(error));
		} finally {
			working.current = false;
			setBusy(false);
		}
	}

	function open(found: Resolved, code: string) {
		if (found.kind === 'product')
			return router.replace(
				`/space/${spaceId}/product/${found.product.id}`
			);
		if (found.kind === 'offline') return setMessage(t('scan.offline'));
		if (found.kind === 'hidden') return setMessage(t('scan.hidden'));
		if (!canCreate(space))
			return setMessage(
				t(
					space?.readOnlyReason
						? 'scan.readOnlyUnknown'
						: 'scan.noAccess'
				)
			);
		router.replace({
			pathname: '/new-product',
			params: {
				spaceId,
				code,
				...(found.kind === 'suggestion' && {
					name: found.wcpd.name,
					wcpdProductId: found.wcpd.wcpdProductId,
				}),
			},
		});
	}

	function onCamera(code: string) {
		if (working.current || !guard(code)) return;
		Vibration.vibrate(60);
		void lookup(code);
	}

	return (
		<ScrollView
			contentContainerClassName="gap-4 p-4"
			keyboardShouldPersistTaps="handled"
		>
			<Stack.Screen options={{ title: t('scan.title') }} />
			<Scanner paused={busy} onCode={onCamera} />
			{message && <Alert status="warn">{message}</Alert>}
			<View className="gap-3">
				<Field
					label={t('scan.manualLabel')}
					helperText={t('scan.manualHelp')}
				>
					<Input
						value={manual}
						onChangeText={setManual}
						autoCapitalize="none"
						autoCorrect={false}
						returnKeyType="search"
						onSubmitEditing={() => void lookup(manual)}
						mono
					/>
				</Field>
				<Button
					variant="outline"
					loading={busy}
					disabled={!manual.trim()}
					onPress={() => void lookup(manual)}
					accessibilityLabel={t('scan.manual')}
				>
					{t('scan.lookup')}
				</Button>
			</View>
		</ScrollView>
	);
}
