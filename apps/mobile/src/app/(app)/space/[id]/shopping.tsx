import { formatQuantity } from '@wirestock/client';
import {
	Alert,
	Button,
	Collapse,
	EmptyState,
	Field,
	IconButton,
	Input,
	NumberInput,
	Select,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { useLocalSearchParams } from 'expo-router';
import {
	Check,
	ChevronDown,
	ChevronRight,
	Plus,
	ShoppingCart,
} from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { QueueStatus } from '../../../../components/booking/QueueStatus';
import { SpaceHeader } from '../../../../components/nav/SpaceHeader';
import { CheckSheet } from '../../../../components/shopping/CheckSheet';
import { t, useLocale } from '../../../../i18n';
import { toQuantity } from '../../../../lib/booking';
import { useEntry } from '../../../../lib/entry';
import { useOnline } from '../../../../lib/network';
import { UNITS, canCreate } from '../../../../lib/products';
import { useQueue } from '../../../../lib/queue';
import {
	addItem,
	markedLines,
	removedLines,
	splitItems,
	type ShoppingRow,
} from '../../../../lib/shopping';
import { useLocations, useShopping, useSpace } from '../../../../lib/spaces';

/// "1,5 kg"; empty without a quantity.
const amount = (r: ShoppingRow, locale: string) =>
	r.quantity
		? formatQuantity(
				Number(r.quantity),
				r.product?.baseUnit ?? r.unit ?? '',
				locale
			).trimEnd()
		: '';

/// The open items of the space's shopping list; the checked ones collapse.
export default function ShoppingScreen() {
	const locale = useLocale();
	const { id } = useLocalSearchParams<{ id: string }>();
	const online = useOnline();
	const space = useSpace(id).data;
	const list = useShopping(id);
	const locations = useLocations(id).data ?? [];
	const writable = canCreate(space);
	const entry = useEntry();
	const name = entry.text;
	const [quantity, setQuantity] = useState<number | null>(null);
	const [unit, setUnit] = useState('');
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const [checking, setChecking] = useState<ShoppingRow>();
	const [showDone, setShowDone] = useState(false);
	const queue = useQueue();
	const removed = removedLines(queue);
	const { open, done } = splitItems(
		(list.data ?? []).filter((r) => !removed.has(r.id))
	);
	const marked = markedLines(id, queue, open);
	const onSuccess = useResolveClassNames('text-on-success').color as string;

	// Empty is a line without a quantity; 0 is a typo.
	const q = toQuantity(quantity);
	const quantityBad = quantity !== null && q === null;

	function add(name: string) {
		setTouched(true);
		if (!name.trim() || quantityBad) return entry.giveBack(name);
		try {
			addItem(id, {
				name: name.trim(),
				...(q && { quantity: q }),
				...(unit && { unit }),
			});
		} catch {
			entry.giveBack(name);
			return setFailed(true);
		}
		setFailed(false);
		setQuantity(null);
		setUnit('');
		setTouched(false);
	}

	return (
		<View className="flex-1">
			<SpaceHeader title={t('shopping.title')} />
			<ScrollView
				contentContainerClassName="grow gap-3 p-4"
				keyboardShouldPersistTaps="handled"
			>
				<QueueStatus spaceId={id} />
				{writable && (
					<View className="gap-2">
						<Field
							label={t('shopping.name')}
							error={
								touched && !name.trim()
									? t('shopping.nameMissing')
									: undefined
							}
						>
							<Input
								value={entry.value}
								onChangeText={entry.change}
								size="lg"
								returnKeyType="done"
								onSubmitEditing={({ nativeEvent }) => {
									const name = entry.submit(nativeEvent.text);
									// A second enter on the same text is nothing.
									if (name || !nativeEvent.text) add(name);
								}}
							/>
						</Field>
						<View className="flex-row items-end gap-2">
							<Field
								label={t('shopping.quantity')}
								className="flex-1"
								invalid={touched && quantityBad}
							>
								<NumberInput
									value={quantity}
									onValueChange={setQuantity}
									size="lg"
									stepper={false}
									allowNegative={false}
								/>
							</Field>
							<Field
								label={t('shopping.unit')}
								className="flex-1"
							>
								<Select
									items={[
										{
											value: '',
											label: t('shopping.noUnit'),
										},
										...UNITS.map((u) => ({
											value: u,
											label: u,
										})),
									]}
									value={unit}
									onValueChange={(v) => setUnit(v ?? '')}
									title={t('shopping.unit')}
									placeholder={t('shopping.noUnit')}
									size="lg"
								/>
							</Field>
							<IconButton
								icon={Plus}
								label={t('shopping.add')}
								variant="primary"
								size="lg"
								onPress={() => add(entry.take())}
							/>
						</View>
						{/* Below the row, so the three controls stay aligned. */}
						{touched && quantityBad && (
							<Text role="alert" className="text-sm text-danger">
								{t('shopping.quantityInvalid')}
							</Text>
						)}
						{failed && (
							<Alert status="danger">{t('errors.generic')}</Alert>
						)}
					</View>
				)}
				{list.isPending &&
					(online ? (
						<Spinner />
					) : (
						<Alert status="warn">{t('net.noData')}</Alert>
					))}
				{list.isError && !list.data && (
					<Alert status="danger">{t('shopping.error')}</Alert>
				)}
				{list.data && !open.length && !marked.length && (
					<EmptyState
						className="flex-1 justify-center"
						icon={ShoppingCart}
						headingLevel={2}
						title={t('shopping.none')}
						description={t('shopping.noneText')}
					/>
				)}
				{open.length > 0 && (
					<View>
						{open.map((row) => {
							const qty = amount(row, locale);
							const via =
								row.clientName &&
								t('shopping.via', { client: row.clientName });
							const content = (
								<>
									<View className="size-6 rounded-full border-[1.5px] border-line-strong" />
									<View className="flex-1 py-1">
										<Text className="font-sans-semibold text-base">
											{row.name}
										</Text>
										{via && (
											<Text
												numberOfLines={1}
												className="text-[13px] text-muted"
											>
												{via}
											</Text>
										)}
									</View>
									<Text className="text-[15px] text-muted tabular-nums">
										{qty}
									</Text>
								</>
							);
							const line =
								'min-h-14 flex-row items-center gap-3.5 border-b border-line';
							const label = [
								[row.name, qty].filter(Boolean).join(' '),
								via,
							]
								.filter(Boolean)
								.join(', ');
							return writable ? (
								<Pressable
									key={row.id}
									onPress={() => setChecking(row)}
									accessibilityRole="button"
									accessibilityLabel={`${t('shopping.checkOff')}: ${label}`}
									className={line}
								>
									{content}
								</Pressable>
							) : (
								<View
									key={row.id}
									accessible
									accessibilityLabel={label}
									className={line}
								>
									{content}
								</View>
							);
						})}
					</View>
				)}
				{marked.length > 0 && (
					<View>
						{marked.map((line) => (
							<View
								key={line.id}
								accessible
								accessibilityLabel={`${line.name}, ${t('shopping.waiting')}`}
								className="min-h-14 flex-row items-center gap-3.5 border-b border-line"
							>
								<Text className="flex-1 font-sans-semibold text-base">
									{line.name}
								</Text>
								<Text variant="muted">
									{t('shopping.waiting')}
								</Text>
							</View>
						))}
					</View>
				)}
				{done.length > 0 && (
					<View>
						<Button
							variant="text"
							leadingIcon={showDone ? ChevronDown : ChevronRight}
							className="-ml-3 min-h-11 self-start"
							onPress={() => setShowDone(!showDone)}
							aria-expanded={showDone}
						>
							{t('shopping.checked', {
								count: String(done.length),
							})}
						</Button>
						<Collapse open={showDone}>
							{done.map((row) => {
								const qty = amount(row, locale);
								return (
									<View
										key={row.id}
										accessible
										accessibilityLabel={t(
											'shopping.doneItem',
											{
												name: [row.name, qty]
													.filter(Boolean)
													.join(' '),
											}
										)}
										className="min-h-12 flex-row items-center gap-3.5"
									>
										<View className="size-6 items-center justify-center rounded-full bg-success">
											<Check
												size={14}
												color={onSuccess}
											/>
										</View>
										<Text className="flex-1 text-base text-muted line-through">
											{row.name}
										</Text>
										<Text className="text-[15px] text-muted tabular-nums">
											{qty}
										</Text>
									</View>
								);
							})}
						</Collapse>
					</View>
				)}
				{checking && (
					<CheckSheet
						spaceId={id}
						row={checking}
						locations={locations}
						onClose={() => setChecking(undefined)}
					/>
				)}
			</ScrollView>
		</View>
	);
}
