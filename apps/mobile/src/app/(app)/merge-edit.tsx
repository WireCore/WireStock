import { useQuery } from '@tanstack/react-query';
import {
	Alert,
	Button,
	RadioCard,
	RadioGroup,
	Text,
} from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Cloud, Smartphone } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale } from '../../i18n';
import { gql } from '../../lib/api';
import { useFields } from '../../lib/customFields';
import {
	definitionOf,
	fieldLabel,
	isGone,
	lastChange,
	productChangesDocument,
	valueText,
	type Field,
} from '../../lib/productEdit';
import { productKey } from '../../lib/context';
import { conflictsOf, decide, flush, useQueue } from '../../lib/queue';
import { useSpace } from '../../lib/spaces';
import { loadedAt } from '../../lib/stock';

/// Decide about the fields of a product that were changed differently here and
/// on the server.
export default function MergeEdit() {
	const locale = useLocale();
	const bottom = useSafeAreaInsets().bottom;
	const { spaceId, productId } = useLocalSearchParams<{
		spaceId: string;
		productId: string;
	}>();
	const space = useSpace(spaceId).data;
	const custom = useFields(spaceId).data;
	// The product's own fields and those of the space, each with its revision.
	const entries = conflictsOf(spaceId, productId, useQueue());
	const fields = entries.flatMap((e) =>
		e.edit.fields.map((f) => ({
			...f,
			// A decision counts for the values it was made about.
			key: `${f.field}:${f.before}:${f.mine}`,
		}))
	);
	const gone = fields.filter((f) => isGone(f, custom));
	const open = fields.filter((f) => !gone.includes(f));
	const changes = useQuery({
		queryKey: [...productKey(spaceId, productId), 'changes'],
		queryFn: () => gql(productChangesDocument, { spaceId, id: productId }),
		enabled: fields.length > 0,
	}).data;
	const [choices, setChoices] = useState<ReadonlyMap<string, string>>(
		new Map()
	);
	const [failed, setFailed] = useState(false);
	const last = new Map(fields.map((f) => [f.field, lastChange(f, changes)]));
	const people = new Set([...last.values()].map((l) => l?.person));
	const [person] = people.size === 1 ? people : [];
	const product = entries[0]?.edit.product;

	function apply() {
		const mine = open
			.filter((f) => choices.get(f.key) === 'mine')
			.map((f): Field => f.field);
		try {
			for (const e of entries) decide(e.id, mine);
			void flush();
			router.back();
		} catch {
			setFailed(true);
		}
	}

	return (
		<View className="flex-1">
			<PageHeader title={t('merge.title')} />
			<ScrollView
				className="flex-1"
				contentContainerClassName="gap-4 p-4"
			>
				<Text className="text-[15px] leading-[22px]">
					{!product
						? t('merge.none')
						: person
							? t('merge.textBy', { person, name: product.name })
							: t('merge.text', { name: product.name })}
				</Text>
				{product &&
					open.map((f) => {
						const change = last.get(f.field);
						const by = change?.person ?? t('merge.server');
						const definition =
							definitionOf(f.field, custom) ?? f.custom;
						return (
							<RadioGroup
								key={f.key}
								label={
									f.field === 'minQuantity' && space
										? t('product.minStockIn', {
												space: space.name,
											})
										: fieldLabel(f, custom)
								}
								required
								orientation="vertical"
								value={choices.get(f.key) ?? null}
								onValueChange={(choice) =>
									setChoices(
										new Map(choices).set(f.key, choice)
									)
								}
							>
								<RadioCard
									value="mine"
									icon={Smartphone}
									title={valueText(
										f.field,
										f.mine,
										product.baseUnit,
										locale,
										definition
									)}
									description={t('merge.mine')}
								/>
								<RadioCard
									value="server"
									icon={Cloud}
									title={valueText(
										f.field,
										f.before,
										product.baseUnit,
										locale,
										definition
									)}
									description={
										change
											? `${by}, ${loadedAt(Date.parse(change.at), locale)}`
											: by
									}
								/>
							</RadioGroup>
						);
					})}
				{gone.map((f) => (
					<Alert key={f.key} status="warn">
						{`${t('fields.gone', { name: fieldLabel(f, custom) })} ${t('merge.mine')}: ${valueText(f.field, f.mine, product!.baseUnit, locale, f.custom)}`}
					</Alert>
				))}
				{product && (
					<Text variant="muted" className="text-[13px]">
						{t('merge.rest')}
					</Text>
				)}
				{failed && <Alert status="danger">{t('errors.generic')}</Alert>}
			</ScrollView>
			{product && (
				<View
					className="border-t border-line px-4 pt-3"
					style={{ paddingBottom: 12 + bottom }}
				>
					<Button
						size="lg"
						className="h-auto min-h-12 py-2"
						block
						disabled={open.some((f) => !choices.has(f.key))}
						onPress={apply}
					>
						{t(gone.length ? 'fields.without' : 'booking.apply')}
					</Button>
				</View>
			)}
		</View>
	);
}
