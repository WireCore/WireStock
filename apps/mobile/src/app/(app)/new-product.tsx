import { Alert } from '@wirecore/wirelayer-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ProductForm } from '../../components/scan/ProductForm';
import { t, useLocale } from '../../i18n';
import { productKey } from '../../lib/context';
import { canCreate, UNITS, useCreateProduct } from '../../lib/products';
import { useSpace } from '../../lib/spaces';
import { queryClient } from '../../lib/queryClient';

/// Create a product: from a scanned code (name from WCPD) or free text.
export default function NewProduct() {
	// Edge to edge: room for the Android navigation bar.
	const bottom = useSafeAreaInsets().bottom;
	useLocale();
	const { spaceId, code, name, wcpdProductId } = useLocalSearchParams<{
		spaceId: string;
		code?: string;
		name?: string;
		wcpdProductId?: string;
	}>();
	const space = useSpace(spaceId).data;
	const create = useCreateProduct(spaceId);
	return (
		<ScrollView
			contentContainerClassName="gap-4 p-4"
			contentContainerStyle={{ paddingBottom: 16 + bottom }}
			keyboardShouldPersistTaps="handled"
		>
			<Stack.Screen options={{ title: t('product.newTitle') }} />
			{space && !canCreate(space) ? (
				<Alert status="warn">
					{t(
						space.readOnlyReason
							? 'scan.readOnlyUnknown'
							: 'scan.noAccess'
					)}
				</Alert>
			) : (
				<ProductForm
					initial={{
						name: name ?? '',
						baseUnit: UNITS[0],
						code: code ?? '',
					}}
					suggested={!!wcpdProductId}
					busy={create.isPending}
					error={create.error}
					onSubmit={(draft) =>
						create.mutate(
							{ ...draft, wcpdProductId: wcpdProductId ?? null },
							{
								onSuccess: (product) => {
									queryClient.setQueryData(
										productKey(spaceId, product.id),
										product
									);
									router.replace(
										`/space/${spaceId}/product/${product.id}`
									);
								},
							}
						)
					}
				/>
			)}
		</ScrollView>
	);
}
