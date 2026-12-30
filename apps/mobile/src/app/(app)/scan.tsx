import {
	Alert,
	Button,
	Field,
	IconButton,
	Input,
	Text,
} from '@wirecore/wirelayer-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react-native';
import { KeyboardAvoidingView, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Scanner } from '../../components/scan/Scanner';
import { t, useLocale, type TextKey } from '../../i18n';
import { useOnline } from '../../lib/network';
import {
	codeGuard,
	errorText,
	resolveCode,
	scanNotice,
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
	const { top, bottom } = useSafeAreaInsets();
	// An API error has no title; offline points to the stock.
	const [message, setMessage] = useState<{
		title?: TextKey;
		text: string;
		toStock?: true;
	}>();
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
			setMessage({ text: errorText(error) });
		} finally {
			working.current = false;
			setBusy(false);
		}
	}

	function open(found: Resolved, code: string) {
		if (found.kind === 'product')
			return router.replace({
				pathname: '/space/[id]/product/[productId]',
				params: {
					id: spaceId,
					productId: found.product.id,
					// The code of a pack: the sheets start with its unit.
					...(found.unit && { unitId: found.unit.id }),
				},
			});
		const notice = scanNotice(found, space);
		if (notice) return setMessage({ ...notice, text: t(notice.text) });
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
		// Full screen without a stack header: the padding lifts the code entry
		// exactly above the keyboard.
		<KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
			<Stack.Screen options={{ headerShown: false }} />
			<View
				className="flex-row items-center gap-1 px-4 pb-1"
				style={{ paddingTop: top + 8 }}
			>
				<IconButton
					icon={ChevronLeft}
					label={t('product.back')}
					variant="text"
					size="lg"
					className="-ml-3"
					onPress={() => router.back()}
				/>
				<Text
					variant="title"
					role="heading"
					numberOfLines={1}
					className="shrink text-xl leading-8"
				>
					{t('scan.title')}
				</Text>
			</View>
			<Scanner paused={busy} onCode={onCamera} />
			{message && (
				<View className="px-4 pb-3">
					<Alert
						status="warn"
						title={message.title && t(message.title)}
						actions={
							message.toStock && (
								<Button
									variant="outline"
									className="min-h-11 self-start"
									onPress={() =>
										router.dismissTo(`/space/${spaceId}`)
									}
								>
									{t('scan.toStock')}
								</Button>
							)
						}
					>
						{message.text}
					</Alert>
				</View>
			)}
			<View
				className="flex-row items-end gap-2 rounded-t-[20px] border-t border-line-2 bg-card px-4 pt-5"
				style={{ paddingBottom: bottom + 20 }}
			>
				<View className="min-w-0 flex-1">
					<Field label={t('scan.manual')}>
						<Input
							value={manual}
							onChangeText={setManual}
							placeholder={t('scan.manualHelp')}
							autoCapitalize="none"
							autoCorrect={false}
							returnKeyType="search"
							onSubmitEditing={() => void lookup(manual)}
							size="lg"
							mono
							// JetBrains Mono's contextual ligatures draw "//" apart ("http: //").
							style={{ fontVariant: ['no-contextual'] }}
						/>
					</Field>
				</View>
				<Button
					variant="outline"
					size="lg"
					loading={busy}
					disabled={!manual.trim()}
					onPress={() => void lookup(manual)}
				>
					{t('scan.lookup')}
				</Button>
			</View>
		</KeyboardAvoidingView>
	);
}
