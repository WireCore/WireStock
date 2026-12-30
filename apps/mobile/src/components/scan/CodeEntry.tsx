import { Button, Field, Input } from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';

/// Types what the camera would read: a code or the link of a label. A hit empties
/// the field for the next one, a miss gives the text back.
export function CodeEntry({
	busy,
	onCode,
	many,
}: {
	busy: boolean;
	/// Whether it was a hit.
	onCode: (code: string) => Promise<boolean>;
	/// For one after the other: the keyboard stays.
	many?: boolean;
}) {
	const [code, setCode] = useState('');
	async function submit() {
		if (!code.trim() || busy) return;
		setCode('');
		// Unless the next one is being typed already.
		if (!(await onCode(code))) setCode((now) => now || code);
	}
	return (
		<View className="flex-row items-end gap-2">
			<View className="min-w-0 flex-1">
				<Field label={t('scan.manual')}>
					<Input
						value={code}
						onChangeText={setCode}
						placeholder={t('scan.manualHelp')}
						autoCapitalize="none"
						autoCorrect={false}
						returnKeyType="search"
						submitBehavior={many ? 'submit' : undefined}
						onSubmitEditing={() => void submit()}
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
				disabled={!code.trim()}
				onPress={() => void submit()}
			>
				{t(many ? 'scanMode.add' : 'scan.lookup')}
			</Button>
		</View>
	);
}
