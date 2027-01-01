import {
	Alert,
	Button,
	Field,
	Input,
	NumberInput,
	Select,
	Spinner,
	Text,
	Textarea,
} from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DateField } from '../../components/booking/DateField';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale } from '../../i18n';
import type { CopyProduct, CustomField } from '../../lib/copy';
import {
	appliesTo,
	fieldHint,
	fieldOptions,
	numberError,
	readCustom,
	savedValue,
	textEdit,
	useFields,
} from '../../lib/customFields';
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
	const fields = useFields(spaceId);
	// Without a copy and a network the minimum and the custom fields cannot be
	// edited, the rest can.
	const ready =
		space &&
		(!minStock || setting.data || setting.isError || !online) &&
		(fields.data || fields.isError || !online);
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
					fields={fields.data}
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
	/// The custom fields; missing while they are not known.
	fields?: CustomField[];
	/// The module is on, but the minimum could not be loaded.
	noMinimum: boolean;
	online: boolean;
}) {
	const locale = useLocale();
	const bottom = useSafeAreaInsets().bottom;
	// What the form started with, whatever a sync brings meanwhile.
	const [shown] = useState(now);
	const { product, setting, fields } = shown;
	const [form, setForm] = useState<EditForm>({
		name: product.name,
		category: product.category ?? '',
		shelfLifeDays: product.shelfLifeDays,
		openedLifeDays: product.openedLifeDays,
		minQuantity:
			setting?.minQuantity == null ? null : Number(setting.minQuantity),
	});
	/// The custom values that were edited.
	const [custom, setCustom] = useState<ReadonlyMap<string, string | null>>(
		new Map()
	);
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const { values, invalid } = readForm(form);
	// The fields follow the category as it is typed.
	const applying = (fields ?? []).filter((f) => appliesTo(f, form.category));
	const edited = readCustom(
		applying,
		form.category,
		product.customFields,
		custom,
		locale
	);
	const tracks =
		product.tracking !== 'none' ||
		space.modules.includes('batches') ||
		space.modules.includes('serials');
	const set = (change: Partial<EditForm>) =>
		setForm((now) => ({ ...now, ...change }));
	const error = (field: keyof EditForm, text: string) =>
		touched && invalid.includes(field as never) ? text : undefined;

	function submit() {
		setTouched(true);
		if (invalid.length || edited.invalid.length) return;
		try {
			saveProduct(space.id, shown, { ...values, ...edited.values });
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
				{applying.length > 0 && (
					<Text variant="title" role="heading" className="pt-2">
						{t('fields.title')}
					</Text>
				)}
				{applying.map((field) => (
					<CustomValue
						key={field.id}
						field={field}
						saved={savedValue(product.customFields, field.id)}
						edited={custom.get(field.id)}
						invalid={touched && edited.invalid.includes(field.id)}
						onChange={(value) =>
							setCustom((now) =>
								new Map(now).set(field.id, value)
							)
						}
					/>
				))}
				{!fields && product.customFields.length > 0 && (
					<Text variant="muted">{t('fields.loadFailed')}</Text>
				)}
				{tracks && (
					<View className="gap-1 pt-2">
						<Text variant="title" role="heading">
							{t('tracking.title')}
						</Text>
						<Text>
							{t('tracking.asks')}:{' '}
							{t(`tracking.${product.tracking}`)}
						</Text>
						<Text variant="muted" className="text-sm">
							{t('tracking.hint')}
						</Text>
					</View>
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

/// The control of a custom field by its type. A required one without a value is
/// marked, but can be saved.
function CustomValue({
	field,
	saved,
	edited,
	invalid,
	onChange,
}: {
	field: CustomField;
	saved: string | null;
	/// Undefined while it was not touched, null when it was cleared.
	edited: string | null | undefined;
	invalid: boolean;
	onChange: (value: string | null) => void;
}) {
	const locale = useLocale();
	const value = edited === undefined ? saved : edited;
	return (
		<Field
			label={field.name}
			required={field.required}
			error={invalid ? numberError(value ?? '', locale) : undefined}
			helperText={fieldHint(field, value)}
		>
			{field.type === 'text' ? (
				<Textarea
					value={value ?? ''}
					onChangeText={(next) => onChange(textEdit(next, saved))}
					maxLength={1000}
					autoResize
					minRows={1}
					maxRows={6}
					submitBehavior={
						saved?.includes('\n') ? 'newline' : 'blurAndSubmit'
					}
					size="lg"
				/>
			) : field.type === 'number' ? (
				// Not NumberInput: its keyboard has no minus (see
				// WIRELAYER-LUECKEN.md).
				<Input
					value={
						edited ??
						(locale === 'de' ? saved?.replace('.', ',') : saved) ??
						''
					}
					onChangeText={onChange}
					keyboardType={
						process.env.EXPO_OS === 'ios'
							? 'numbers-and-punctuation'
							: 'numeric'
					}
					size="lg"
				/>
			) : field.type === 'date' ? (
				<DateField
					label={
						field.required
							? `${field.name}, ${t('fields.required')}`
							: field.name
					}
					value={value}
					onChange={onChange}
				/>
			) : (
				<Select
					items={fieldOptions(field, saved)}
					value={value ?? ''}
					onValueChange={(next) => onChange(next || null)}
					size="lg"
				/>
			)}
		</Field>
	);
}
