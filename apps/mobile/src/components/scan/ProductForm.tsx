import {
	Alert,
	Button,
	Field,
	Input,
	Select,
	Switch,
} from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { errorText } from '../../lib/resolveCode';
import { canEdit, UNITS } from '../../lib/products';

export type ProductDraft = {
	name: string;
	baseUnit: string;
	code: string;
	tracking: 'none' | 'batch';
};

/// Name (prefilled from the WCPD suggestion), unit and optional code; a
/// scanned code without a suggestion says it is new to the product database.
export function ProductForm({
	space,
	initial,
	suggested,
	busy,
	error,
	onSubmit,
}: {
	space:
		| (Parameters<typeof canEdit>[0] & { modules: string[] })
		| null
		| undefined;
	initial: Omit<ProductDraft, 'tracking'>;
	suggested: boolean;
	busy: boolean;
	error: unknown;
	onSubmit: (draft: ProductDraft) => void;
}) {
	const [name, setName] = useState(initial.name);
	const [baseUnit, setBaseUnit] = useState(initial.baseUnit);
	const [code, setCode] = useState(initial.code);
	const [byBatch, setByBatch] = useState(false);
	const [touched, setTouched] = useState(false);
	const clean = name.trim();
	return (
		<View className="gap-4">
			{suggested && (
				<Alert status="info" title={t('product.suggestedTitle')}>
					{t('product.suggested')}
				</Alert>
			)}
			<Field
				label={t('product.name')}
				error={touched && !clean ? t('errors.validation') : undefined}
			>
				<Input
					value={name}
					onChangeText={setName}
					placeholder={t('product.namePlaceholder')}
					maxLength={255}
					size="lg"
				/>
			</Field>
			<Field label={t('product.unit')}>
				<Select
					items={UNITS.map((u) => ({ value: u, label: u }))}
					value={baseUnit}
					onValueChange={(v) => v && setBaseUnit(v)}
					title={t('product.unit')}
					size="lg"
				/>
			</Field>
			<Field
				label={t('product.code')}
				optional
				helperText={
					!suggested && initial.code
						? t('product.codeNew')
						: undefined
				}
			>
				<Input
					value={code}
					onChangeText={setCode}
					autoCapitalize="none"
					autoCorrect={false}
					maxLength={64}
					size="lg"
					mono
					// JetBrains Mono's contextual ligatures draw "//" apart ("http: //").
					style={{ fontVariant: ['no-contextual'] }}
				/>
			</Field>
			{/* As on the server: only a manager sets it, in a space with the module. */}
			{canEdit(space) && space?.modules.includes('batches') && (
				<Switch
					checked={byBatch}
					onCheckedChange={setByBatch}
					description={t('product.byBatchText')}
				>
					{t('product.byBatch')}
				</Switch>
			)}
			{error != null && <Alert status="danger">{errorText(error)}</Alert>}
			<Button
				size="lg"
				block
				loading={busy}
				onPress={() => {
					setTouched(true);
					if (clean)
						onSubmit({
							name: clean,
							baseUnit,
							code: code.trim(),
							tracking: byBatch ? 'batch' : 'none',
						});
				}}
			>
				{t('product.create')}
			</Button>
		</View>
	);
}
