import { Button, Field, Input } from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';

/// Types what the camera would read: a code or the link of a label.
export function CodeEntry({
	busy,
	onCode,
	clears,
}: {
	busy: boolean;
	onCode: (code: string) => void;
	/// Empties the field for the next one.
	clears?: boolean;
}) {
	const [code, setCode] = useState('');
	function submit() {
		if (!code.trim()) return;
		onCode(code);
		if (clears) setCode('');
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
						submitBehavior={clears ? 'submit' : undefined}
						onSubmitEditing={submit}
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
				onPress={submit}
			>
				{t(clears ? 'scanMode.add' : 'scan.lookup')}
			</Button>
		</View>
	);
}
