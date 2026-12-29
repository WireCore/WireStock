<script setup lang="ts">
	import { computed, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Link, Search } from '@lucide/vue';
	import {
		Alert,
		Button,
		Checkbox,
		confirm,
		Dialog,
		DialogContent,
		Field,
		Input,
		Spinner,
	} from '@wirecore/wirelayer-vue';
	import PickList from './PickList.vue';
	import {
		linkProductMutation,
		productDatabaseQuery,
		type ProductRow,
	} from '../../lib/catalog';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { productByCodeQuery } from '../../lib/stock';

	const props = defineProps<{
		spaceId: string;
		product: { id: string; name: string };
		/// Neither a code nor a link yet: the name was typed in.
		freeName: boolean;
	}>();
	const emit = defineEmits<{
		linked: [product: ProductRow];
		/// Another product has the code: merge with that one instead.
		merge: [otherId: string];
		cancel: [];
	}>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	const search = ref(props.product.name);
	const term = useDebounced(search);
	const chosen = ref('');
	const takeName = ref(false);
	/// The product that has the code already.
	const taken = ref<{ id: string; name: string; code: string }>();
	watch([term, chosen], () => {
		taken.value = undefined;
		link.reset();
	});
	watch(term, () => (chosen.value = ''));

	const {
		data,
		error: searchError,
		isFetching,
	} = useQuery({
		queryKey: computed(() => [
			'productDatabase',
			props.spaceId,
			term.value,
			'known',
		]),
		queryFn: () =>
			gql(productDatabaseQuery, {
				spaceId: props.spaceId,
				search: term.value,
				includeKnown: true,
			}),
		enabled: () => term.value.length >= 3,
		retry: false,
	});
	const hits = computed(() =>
		term.value.length >= 3 ? (data.value?.searchProductDatabase ?? []) : []
	);
	const items = computed(() =>
		hits.value.map((h) => ({
			key: h.wcpdProductId,
			name: h.name,
			detail: [h.manufacturer, h.gtin].filter(Boolean).join(', '),
			imageUrl: h.imageUrl,
		}))
	);

	const link = useMutation({
		mutationFn: async () => {
			const hit = hits.value.find(
				(h) => h.wcpdProductId === chosen.value
			)!;
			const run = (replace: boolean) =>
				gql(linkProductMutation, {
					spaceId: props.spaceId,
					id: props.product.id,
					input: {
						gtin: hit.gtin,
						wcpdProductId: hit.wcpdProductId,
						takeName: takeName.value,
						replace,
					},
				});
			try {
				return await run(false);
			} catch (e) {
				const { reason } = e as { reason?: string };
				if (reason === 'ALREADY_LINKED') {
					const ok = await confirm({
						title: t('link.replaceTitle'),
						description: t('link.replaceText', {
							name: props.product.name,
							hit: hit.name,
						}),
						confirmLabel: t('link.replace'),
						cancelLabel: t('common.cancel'),
					});
					return ok ? run(true) : null;
				}
				if (reason !== 'CODE_TAKEN') throw e;
				const { productByCode } = await gql(productByCodeQuery, {
					spaceId: props.spaceId,
					code: hit.gtin,
				});
				if (!productByCode) throw e;
				taken.value = { ...productByCode, code: hit.gtin };
				return null;
			}
		},
		onSuccess: async (d) => {
			if (!d) return;
			emit('linked', d.linkProductToWcpd);
			await queryClient.invalidateQueries();
		},
	});
	const error = computed(() => link.error.value ?? searchError.value);
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('link.title')"
			:description="
				t(freeName ? 'link.freeName' : 'link.text', {
					name: product.name,
				})
			"
			:icon="Link"
			size="lg"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				@submit.prevent="link.mutate()"
			>
				<Alert v-if="error" status="danger">{{
					errorText(error)
				}}</Alert>
				<Alert
					v-if="taken"
					status="warn"
					:title="
						t('link.taken', { code: taken.code, name: taken.name })
					"
					data-testid="link-taken"
				>
					{{ t('link.takenText') }}
					<template #actions>
						<Button
							type="button"
							variant="outline"
							size="sm"
							data-testid="link-merge"
							@click="emit('merge', taken.id)"
							>{{ t('merge.action') }}</Button
						>
					</template>
				</Alert>
				<Field :label="t('link.search')"
					><Input
						v-model="search"
						:leading-icon="Search"
						data-testid="link-search"
						data-autofocus
						@keydown.enter.prevent
				/></Field>
				<Spinner
					v-if="isFetching"
					size="sm"
					:label="t('stock.searching')"
				/>
				<p
					v-else-if="!items.length && !searchError"
					class="text-sm text-muted"
					data-testid="link-none"
				>
					{{ t(term.length < 3 ? 'link.tooShort' : 'link.none') }}
				</p>
				<PickList
					:items="items"
					:selected="chosen"
					:label="t('stock.results')"
					@pick="chosen = $event"
				/>
				<Checkbox
					v-model:checked="takeName"
					:classes="{ base: 'max-sm:min-h-11 items-center' }"
					data-testid="link-name"
					>{{ t('link.takeName') }}</Checkbox
				>
				<p class="text-[13px] text-muted">{{ t('link.hint') }}</p>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="!chosen || !!taken || link.isPending.value"
					data-testid="link-confirm"
					>{{ t('link.action') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
