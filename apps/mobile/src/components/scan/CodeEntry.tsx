import { Button, Field, Input } from '@wirecore/wirelayer-native';
import { useEffect, useRef, type ComponentRef } from 'react';
import { View, type TextInput } from 'react-native';
import { t, type TextKey } from '../../i18n';
import { useEntry } from '../../lib/entry';

/// Types what the camera would read: a code or the link of a label. A hit empties
/// the field for the next one, a miss gives the text back.
export function CodeEntry({
	busy,
	onCode,
	many,
	action = many ? 'scanMode.add' : 'scan.lookup',
}: {
	/// One code is looked up after the other. Undefined: all at once.
	busy?: boolean;
	/// Whether it was a hit.
	onCode: (code: string) => Promise<boolean>;
	/// For one after the other: the keyboard stays.
	many?: boolean;
	/// On the button.
	action?: TextKey;
}) {
	const { text, change, submit, giveBack } = useEntry();
	// One that waited for its turn goes to the page as it is then.
	const latest = useRef(onCode);
	useEffect(() => void (latest.current = onCode));
	const field = useRef<ComponentRef<typeof TextInput>>(null);
	const turn = useRef<Promise<unknown>>(Promise.resolve());
	async function enter(raw: string) {
		const code = submit(raw);
		if (!code.trim()) return;
		const look = () => latest.current(code);
		const hit = busy === undefined ? look() : turn.current.then(look);
		turn.current = hit.catch(() => undefined);
		if ((await hit) || !giveBack(code) || !many) return;
		// Selected, so that the next scan replaces it instead of joining it.
		requestAnimationFrame(() =>
			field.current?.setSelection(0, code.length)
		);
	}
	return (
		<View className="flex-row items-end gap-2">
			<View className="min-w-0 flex-1">
				<Field label={t('scan.manual')}>
					<Input
						ref={field}
						value={text}
						onChangeText={change}
						placeholder={t('scan.manualHelp')}
						autoCapitalize="none"
						autoCorrect={false}
						returnKeyType="search"
						submitBehavior={many ? 'submit' : undefined}
						onSubmitEditing={(e) => void enter(e.nativeEvent.text)}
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
				disabled={!text.trim()}
				onPress={() => void enter(text)}
			>
				{t(action)}
			</Button>
		</View>
	);
}
