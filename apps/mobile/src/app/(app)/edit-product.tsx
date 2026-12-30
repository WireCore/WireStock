import {
	Alert,
	Button,
	Field,
	Input,
	NumberInput,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale } from '../../i18n';
import type { CopyProduct } from '../../lib/copy';
import { useOnline } from '../../lib/network';
import {
	MAX_DAYS,
	readForm,
	type CopySetting,
	type EditForm,
} from '../../lib/productEdit';
import {
	canEdit,
	saveProduct,
	useProduct,
	useSetting,
} from '../../lib/products';
import { useSpace } from '../../lib/spaces';

/// Edit a product and its minimum stock in the space, also without a network.
export default function EditProduct() {
	useLocale();
	const { spaceId, productId } = useLocalSearchParams<{
		spaceId: string;
		productId: string;
	}>();
	const online = useOnline();
	const space = useSpace(spaceId).data;
	const product = useProduct(spaceId, productId);
	const minStock = !!space?.modules.includes('minStock');
	const setting = useSetting(spaceId, productId, minStock);
	// Without a copy and a network the minimum cannot be edited, the rest can.
	const ready =
		space && (!minStock || setting.data || setting.isError || !online);
	return (
		<KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
			<PageHeader title={t('product.editTitle')} />
			{space && !canEdit(space) ? (
				<View className="p-4">
					<Alert status="warn">{t('product.noEdit')}</Alert>
				</View>
			) : product.data && ready ? (
				<EditFields
					space={space}
					product={product.data}
					setting={minStock ? setting.data : undefined}
					noMinimum={minStock && !setting.data}
					online={online}
				/>
			) : product.isError ? (
				<View className="p-4">
					<Alert status="danger">{t('product.error')}</Alert>
				</View>
			) : (
				<View className="p-4">
					<Spinner />
				</View>
			)}
		</KeyboardAvoidingView>
	);
}

function EditFields({
	space,
	online,
	noMinimum,
	...now
}: {
	space: { id: string; name: string; modules: string[] };
	product: CopyProduct;
	/// Missing while the module is off or it is not known.
	setting?: CopySetting;
	/// The module is on, but the minimum could not be loaded.
	noMinimum: boolean;
	online: boolean;
}) {
	useLocale();
	const bottom = useSafeAreaInsets().bottom;
	// What the form started with, whatever a sync brings meanwhile.
	const [shown] = useState(now);
	const { product, setting } = shown;
	const [form, setForm] = useState<EditForm>({
		name: product.name,
		category: product.category ?? '',
		shelfLifeDays: product.shelfLifeDays,
		openedLifeDays: product.openedLifeDays,
		minQuantity:
			setting?.minQuantity == null ? null : Number(setting.minQuantity),
	});
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const { values, invalid } = readForm(form);
	const set = (change: Partial<EditForm>) =>
		setForm((now) => ({ ...now, ...change }));
	const error = (field: keyof EditForm, text: string) =>
		touched && invalid.includes(field as never) ? text : undefined;

	function submit() {
		setTouched(true);
		if (invalid.length) return;
		try {
			saveProduct(space.id, shown, values);
			router.back();
		} catch {
			setFailed(true);
		}
	}

	return (
		<>
			<ScrollView
				className="flex-1"
				contentContainerClassName="gap-4 p-4"
				keyboardShouldPersistTaps="handled"
			>
				{!online && (
					<Alert status="warn" title={t('net.offline')}>
						{t('product.editOffline')}
					</Alert>
				)}
				<Field
					label={t('product.name')}
					error={error('name', t('errors.validation'))}
				>
					<Input
						value={form.name}
						onChangeText={(name) => set({ name })}
						maxLength={255}
						size="lg"
					/>
				</Field>
				<Field label={t('product.category')}>
					<Input
						value={form.category}
						onChangeText={(category) => set({ category })}
						maxLength={255}
						size="lg"
					/>
				</Field>
				<Field
					label={t('product.shelfLife')}
					error={error(
						'shelfLifeDays',
						t('product.daysInvalid', {
							max: String(MAX_DAYS.shelfLifeDays),
						})
					)}
				>
					<NumberInput
						value={form.shelfLifeDays}
						onValueChange={(shelfLifeDays) =>
							set({ shelfLifeDays })
						}
						max={MAX_DAYS.shelfLifeDays}
						allowNegative={false}
						allowDecimal={false}
						suffix={t('product.daysUnit')}
						size="lg"
					/>
				</Field>
				{space.modules.includes('expiry') && (
					<Field
						label={t('product.openedLife')}
						error={error(
							'openedLifeDays',
							t('product.daysInvalid', {
								max: String(MAX_DAYS.openedLifeDays),
							})
						)}
					>
						<NumberInput
							value={form.openedLifeDays}
							onValueChange={(openedLifeDays) =>
								set({ openedLifeDays })
							}
							max={MAX_DAYS.openedLifeDays}
							allowNegative={false}
							allowDecimal={false}
							suffix={t('product.daysUnit')}
							size="lg"
						/>
					</Field>
				)}
				{setting && (
					<Field
						label={t('product.minStockIn', { space: space.name })}
						error={error('minQuantity', t('product.minInvalid'))}
					>
						<NumberInput
							value={form.minQuantity}
							onValueChange={(minQuantity) =>
								set({ minQuantity })
							}
							allowNegative={false}
							suffix={product.baseUnit}
							size="lg"
						/>
					</Field>
				)}
				{!setting && noMinimum && (
					<Text variant="muted">{t('product.minMissing')}</Text>
				)}
				{failed && <Alert status="danger">{t('errors.generic')}</Alert>}
			</ScrollView>
			<View
				className="border-t border-line px-4 pt-3"
				style={{ paddingBottom: 12 + bottom }}
			>
				<Button size="lg" block onPress={submit}>
					{t('settings.save')}
				</Button>
			</View>
		</>
	);
}
