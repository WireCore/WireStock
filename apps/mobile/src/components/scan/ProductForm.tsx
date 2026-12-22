import {
	Alert,
	Button,
	Field,
	Input,
	Select,
} from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { errorText } from '../../lib/resolveCode';
import { UNITS } from '../../lib/products';

export type ProductDraft = {
	name: string;
	baseUnit: string;
	code: string;
};

/// Name (prefilled from the WCPD suggestion), unit and optional code.
export function ProductForm({
	initial,
	suggested,
	busy,
	error,
	onSubmit,
}: {
	initial: ProductDraft;
	suggested: boolean;
	busy: boolean;
	error: unknown;
	onSubmit: (draft: ProductDraft) => void;
}) {
	const [name, setName] = useState(initial.name);
	const [baseUnit, setBaseUnit] = useState(initial.baseUnit);
	const [code, setCode] = useState(initial.code);
	const [touched, setTouched] = useState(false);
	const clean = name.trim();
	return (
		<View className="gap-4">
			{suggested && <Alert status="info">{t('product.suggested')}</Alert>}
			<Field
				label={t('product.name')}
				error={touched && !clean ? t('errors.validation') : undefined}
			>
				<Input value={name} onChangeText={setName} maxLength={255} />
			</Field>
			<Field label={t('product.unit')}>
				<Select
					items={UNITS.map((u) => ({ value: u, label: u }))}
					value={baseUnit}
					onValueChange={(v) => v && setBaseUnit(v)}
					title={t('product.unit')}
				/>
			</Field>
			<Field label={t('product.code')}>
				<Input
					value={code}
					onChangeText={setCode}
					autoCapitalize="none"
					autoCorrect={false}
					maxLength={64}
					mono
				/>
			</Field>
			{error != null && <Alert status="danger">{errorText(error)}</Alert>}
			<Button
				loading={busy}
				onPress={() => {
					setTouched(true);
					if (clean)
						onSubmit({ name: clean, baseUnit, code: code.trim() });
				}}
			>
				{t('product.create')}
			</Button>
		</View>
	);
}
