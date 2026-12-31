<script setup lang="ts">
	import { computed, nextTick, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		ArrowDown,
		ArrowUp,
		ListPlus,
		Pencil,
		Plus,
		Trash2,
	} from '@lucide/vue';
	import {
		Alert,
		Badge,
		Button,
		confirm,
		EmptyState,
		IconButton,
		PageHeader,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import FieldDialog from '../components/fields/FieldDialog.vue';
	import {
		customFieldsQuery,
		customFieldUsageQuery,
		deleteCustomFieldMutation,
		moveCustomFieldMutation,
		type CustomField,
	} from '../lib/customFields';
	import { errorText } from '../lib/errorText';
	import { gql, type GqlError } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import { effectiveRole, spaceQuery } from '../lib/spaces';
	import { vTableRoles } from '../lib/tableRoles';

	/// The custom fields of the catalog this space belongs to.
	const { t } = useI18n();
	const spaceId = String(useRoute().params.id);
	const queryClient = useQueryClient();

	const { data, error: spaceError } = useQuery({
		queryKey: ['space', spaceId],
		queryFn: () => gql(spaceQuery, { id: spaceId }),
	});
	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	const space = computed(() => data.value?.space);
	const manager = computed(() => space.value?.myRole === 'manager');
	const canEdit = computed(
		() => !!space.value && effectiveRole(space.value) === 'manager'
	);
	/// The person's own private catalog.
	const own = computed(
		() =>
			space.value?.owner.kind === 'user' &&
			space.value.owner.id === me.value?.me.id
	);
	const owner = computed(() =>
		own.value ? t('context.personal') : (space.value?.owner.name ?? '')
	);
	const orgRole = computed(
		() =>
			me.value?.me.organizations.find(
				(m) => m.organization.id === space.value?.owner.id
			)?.role
	);

	const { data: list, error: listError } = useQuery({
		queryKey: ['customFields', spaceId],
		queryFn: () => gql(customFieldsQuery, { spaceId }),
		enabled: manager,
	});
	const fields = computed(() => list.value?.customFields ?? []);
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ['customFields'] });

	/// `field` missing: a new one.
	const open = ref<{ field?: CustomField }>();
	const failure = ref('');
	async function failed(e: unknown) {
		failure.value =
			(e as GqlError).code === 'CONFLICT'
				? t('customFields.changed')
				: errorText(e);
		await refresh();
	}

	const root = ref<HTMLElement>();
	const said = ref('');
	const move = useMutation({
		mutationFn: ({ field, down }: { field: CustomField; down: boolean }) =>
			gql(moveCustomFieldMutation, { spaceId, id: field.id, down }),
		onMutate: () => (failure.value = ''),
		onSuccess: async ({ moveCustomField }, { field, down }) => {
			queryClient.setQueryData(['customFields', spaceId], {
				customFields: moveCustomField,
			});
			said.value = t('customFields.movedTo', {
				name: field.name,
				n: moveCustomField.findIndex((f) => f.id === field.id) + 1,
				of: moveCustomField.length,
			});
			await nextTick();
			// The row was moved, or its button is off at the end of the list.
			for (const way of down ? ['down', 'up'] : ['up', 'down']) {
				const button = root.value?.querySelector<HTMLButtonElement>(
					`[data-testid="field-${way}-${field.id}"]`
				);
				if (!button || button.disabled) continue;
				button.focus();
				break;
			}
		},
		onError: failed,
	});
	function start(field: CustomField, down: boolean) {
		if (!move.isPending.value) move.mutate({ field, down });
	}

	const remove = useMutation({
		mutationFn: async (field: CustomField) => {
			const { customFieldUsage } = await gql(customFieldUsageQuery, {
				spaceId,
				id: field.id,
			});
			const ok = await confirm({
				title: t('customFields.deleteTitle', { name: field.name }),
				description: t(
					'customFields.deleteText',
					customFieldUsage.products
				),
				status: 'danger',
				confirmLabel: t('catalog.delete'),
				cancelLabel: t('common.cancel'),
			});
			if (!ok) return;
			await gql(deleteCustomFieldMutation, {
				spaceId,
				id: field.id,
				revision: field.revision,
			});
			await refresh();
		},
		onMutate: () => (failure.value = ''),
		onError: failed,
	});

	const columns = computed<DataTableColumn<CustomField>[]>(() => [
		{
			id: 'name',
			header: t('customFields.field'),
			cellClass: 'font-semibold wrap-anywhere max-sm:pt-3',
		},
		{ id: 'type', header: t('customFields.type') },
		{
			id: 'appliesTo',
			header: t('customFields.appliesTo'),
			cellClass: 'wrap-anywhere',
		},
		{ id: 'required', header: t('customFields.required') },
		...(canEdit.value
			? [
					{
						id: 'actions',
						header: t('customFields.actions'),
						cellClass: 'sm:text-end',
					},
				]
			: []),
	]);
	const stacked = {
		table: 'max-sm:block max-sm:[&>tbody]:block',
		head: 'max-sm:sr-only',
		row: 'max-sm:block max-sm:pb-3 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1',
	};
	const rowId = (f: CustomField) => f.id;
</script>

<template>
	<section ref="root" class="ws-touch flex flex-col gap-7 p-6">
		<Alert v-if="spaceError && !space" status="danger">{{
			errorText(spaceError)
		}}</Alert>
		<Alert v-else-if="data && !space" status="danger">{{
			t('errors.NOT_FOUND')
		}}</Alert>
		<Alert v-else-if="space && !manager" status="info">{{
			t('customFields.managersOnly')
		}}</Alert>
		<template v-else-if="space">
			<PageHeader
				:title="owner"
				:status="orgRole && t(`orgRoles.${orgRole}`)"
				status-variant="outline"
			>
				<template v-if="canEdit && fields.length" #actions>
					<Button
						:leading-icon="Plus"
						data-testid="field-new"
						@click="open = {}"
						>{{ t('customFields.new') }}</Button
					>
				</template>
			</PageHeader>
			<div class="flex flex-col gap-1">
				<h2 class="text-base font-semibold">
					{{ t('customFields.inCatalog') }}
				</h2>
				<p class="text-sm text-muted">
					{{
						own
							? t('customFields.scopeOwn')
							: t('customFields.scope', { owner })
					}}
				</p>
			</div>
			<Alert
				v-if="listError"
				status="danger"
				data-testid="fields-error"
				>{{ errorText(listError) }}</Alert
			>
			<Alert v-if="failure" status="danger" data-testid="field-failure">{{
				failure
			}}</Alert>
			<p role="status" class="sr-only">{{ said }}</p>
			<EmptyState
				v-if="list && !fields.length"
				variant="dashed"
				:icon="ListPlus"
				:heading-level="3"
				:title="t('customFields.empty')"
				:description="t('customFields.emptyText')"
			>
				<template v-if="canEdit" #actions>
					<Button
						:leading-icon="Plus"
						data-testid="field-new"
						@click="open = {}"
						>{{ t('customFields.new') }}</Button
					>
				</template>
			</EmptyState>
			<div v-else-if="list" v-table-roles>
				<DataTable
					:data="fields"
					:columns="columns"
					:caption="t('customFields.inCatalog')"
					:get-row-id="rowId"
					:classes="stacked"
				>
					<template #cell-name="{ row }">
						<span data-testid="field-row">{{ row.name }}</span>
					</template>
					<template #cell-type="{ row }"
						><Badge variant="outline">{{
							t(`customFields.types.${row.type}`)
						}}</Badge></template
					>
					<template #cell-appliesTo="{ row }"
						><span class="text-muted sm:hidden"
							>{{ t('customFields.appliesTo') }}: </span
						>{{
							row.categories.join(', ') || t('customFields.all')
						}}</template
					>
					<template #cell-required="{ row }"
						><span class="text-muted sm:hidden"
							>{{ t('customFields.required') }}: </span
						>{{
							t(
								row.required
									? 'customFields.yes'
									: 'customFields.no'
							)
						}}</template
					>
					<template #cell-actions="{ row }">
						<span class="inline-flex gap-1">
							<IconButton
								variant="text"
								size="sm"
								:icon="ArrowUp"
								:disabled="row === fields[0]"
								:label="
									t('customFields.up', { name: row.name })
								"
								:data-testid="`field-up-${row.id}`"
								@click="start(row, false)"
							/>
							<IconButton
								variant="text"
								size="sm"
								:icon="ArrowDown"
								:disabled="row === fields.at(-1)"
								:label="
									t('customFields.down', { name: row.name })
								"
								:data-testid="`field-down-${row.id}`"
								@click="start(row, true)"
							/>
							<IconButton
								variant="text"
								size="sm"
								:icon="Pencil"
								:label="t('catalog.edit', { name: row.name })"
								:data-testid="`field-edit-${row.id}`"
								@click="open = { field: row }"
							/>
							<IconButton
								variant="text"
								size="sm"
								color="danger"
								:icon="Trash2"
								:label="
									t('customFields.deleteOf', {
										name: row.name,
									})
								"
								:disabled="remove.isPending.value"
								:data-testid="`field-delete-${row.id}`"
								@click="remove.mutate(row)"
							/>
						</span>
					</template>
				</DataTable>
			</div>
			<FieldDialog
				v-if="open"
				:space-id="spaceId"
				:field="open.field"
				@done="open = undefined"
				@cancel="open = undefined"
			/>
		</template>
	</section>
</template>
