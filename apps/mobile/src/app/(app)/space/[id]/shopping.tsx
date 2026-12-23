import { formatQuantity, parseQuantity } from '@wirestock/client';
import {
	Alert,
	Button,
	Card,
	Collapse,
	EmptyState,
	Field,
	Input,
	Select,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { QueueStatus } from '../../../../components/booking/QueueStatus';
import { SpaceHeader } from '../../../../components/nav/SpaceHeader';
import { CheckSheet } from '../../../../components/shopping/CheckSheet';
import { t, useLocale } from '../../../../i18n';
import { useOnline } from '../../../../lib/network';
import { UNITS, canCreate } from '../../../../lib/products';
import {
	addItem,
	splitItems,
	type ShoppingRow,
} from '../../../../lib/shopping';
import { useLocations, useShopping, useSpace } from '../../../../lib/spaces';

const line = (r: ShoppingRow, locale: string) =>
	r.quantity
		? `${r.name} ${formatQuantity(Number(r.quantity), r.product?.baseUnit ?? r.unit ?? '', locale).trimEnd()}`
		: r.name;

/// The open items of the space's shopping list; the checked ones collapse.
export default function ShoppingScreen() {
	const locale = useLocale();
	const { id } = useLocalSearchParams<{ id: string }>();
	const online = useOnline();
	const space = useSpace(id).data;
	const list = useShopping(id);
	const locations = useLocations(id).data ?? [];
	const writable = canCreate(space);
	const [name, setName] = useState('');
	const [quantity, setQuantity] = useState('');
	const [unit, setUnit] = useState('');
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const [checking, setChecking] = useState<ShoppingRow>();
	const [showDone, setShowDone] = useState(false);
	const { open, done } = splitItems(list.data ?? []);
	const q = quantity.trim() ? parseQuantity(quantity) : null;
	const quantityBad = !!quantity.trim() && (q === null || Number(q) <= 0);

	function add() {
		setTouched(true);
		if (!name.trim() || quantityBad) return;
		try {
			addItem(id, {
				name: name.trim(),
				...(q && { quantity: q }),
				...(unit.trim() && { unit: unit.trim() }),
			});
		} catch {
			return setFailed(true);
		}
		setFailed(false);
		setName('');
		setQuantity('');
		setUnit('');
		setTouched(false);
	}

	return (
		<View className="flex-1">
			<SpaceHeader title={t('shopping.title')} />
			<ScrollView contentContainerClassName="gap-3 p-4">
				<QueueStatus spaceId={id} />
				{writable && (
					<View className="gap-3">
						<Field
							label={t('shopping.name')}
							error={
								touched && !name.trim()
									? t('shopping.nameMissing')
									: undefined
							}
						>
							<Input value={name} onChangeText={setName} />
						</Field>
						<Field
							label={t('shopping.quantity')}
							error={
								touched && quantityBad
									? t('shopping.quantityInvalid')
									: undefined
							}
						>
							<Input
								value={quantity}
								onChangeText={setQuantity}
								keyboardType="decimal-pad"
							/>
						</Field>
						<Field label={t('shopping.unit')}>
							<Select
								items={[
									{ value: '', label: t('shopping.noUnit') },
									...UNITS.map((u) => ({
										value: u,
										label: u,
									})),
								]}
								value={unit}
								onValueChange={(v) => setUnit(v ?? '')}
								title={t('shopping.unit')}
							/>
						</Field>
						<Button
							onPress={add}
							accessibilityLabel={t('shopping.add')}
						>
							{t('shopping.add')}
						</Button>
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
				{list.data && !open.length && (
					<EmptyState
						title={t('shopping.none')}
						description={t('shopping.noneText')}
					/>
				)}
				{open.map((row) => (
					<Card key={row.id} title={line(row, locale)}>
						{writable && (
							<Button
								size="sm"
								variant="outline"
								onPress={() => setChecking(row)}
								accessibilityLabel={`${t('shopping.checkOff')}: ${row.name}`}
							>
								{t('shopping.checkOff')}
							</Button>
						)}
					</Card>
				))}
				{done.length > 0 && (
					<>
						<Button
							variant="outline"
							onPress={() => setShowDone(!showDone)}
							aria-expanded={showDone}
							accessibilityLabel={t('shopping.checked', {
								count: String(done.length),
							})}
						>
							{t('shopping.checked', {
								count: String(done.length),
							})}
						</Button>
						<Collapse open={showDone}>
							{done.map((row) => (
								<Text key={row.id}>{line(row, locale)}</Text>
							))}
						</Collapse>
					</>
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
