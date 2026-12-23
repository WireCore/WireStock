<script setup lang="ts">
	import { computed } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { House, Link, Warehouse } from '@lucide/vue';
	import {
		Alert,
		Badge,
		Button,
		Card,
		PageHeader,
		Spinner,
	} from '@wirecore/wirelayer-vue';
	import SpaceCreateForm from '../components/spaces/SpaceCreateForm.vue';
	import {
		ownsSpace,
		useCanCreateSpace,
		useContextSpaces,
	} from '../lib/spaces';
	import { useSessionStore } from '../stores/session';

	const { t } = useI18n();
	const session = useSessionStore();
	const { me, meError, noPrivate, canCreate } = useCanCreateSpace();
	const { organizationId, data, error } = useContextSpaces();

	// Own spaces (privately or as organisation owner/admin) first, then the
	// ones a grant or team gives access to.
	const groups = computed(() => {
		const user = me.value?.me;
		const spaces = data.value?.spaces ?? [];
		if (!user) return [];
		return [
			{
				key: 'mine',
				spaces: spaces.filter((s) => ownsSpace(s, user)),
			},
			{
				key: 'shared',
				spaces: spaces.filter((s) => !ownsSpace(s, user)),
			},
		].filter((g) => g.spaces.length);
	});
</script>

<template>
	<section class="flex flex-col gap-7 p-6">
		<PageHeader :title="t('spaces.title')" />
		<Alert
			v-if="noPrivate"
			status="info"
			:title="t('wirecloud.noPrivateTitle')"
		>
			{{ t('wirecloud.noPrivate') }}
			<template v-if="session.instance?.wirecloudUrl" #actions>
				<Button
					as-child
					variant="outline"
					size="sm"
					:leading-icon="Link"
					><a :href="session.instance.wirecloudUrl">{{
						t('wirecloud.manage')
					}}</a></Button
				>
			</template>
		</Alert>
		<div :class="canCreate ? 'ws-two' : undefined">
			<div class="flex min-w-0 flex-col gap-9">
				<Alert v-if="error || meError" status="danger">{{
					t('errors.generic')
				}}</Alert>
				<Spinner
					v-else-if="!data || !me"
					:label="t('spaces.loading')"
				/>
				<p v-else-if="!data.spaces.length">
					{{ t('spaces.empty') }}
				</p>
				<section
					v-for="group in groups"
					:key="group.key"
					class="flex flex-col gap-3"
					:data-testid="`spaces-${group.key}`"
				>
					<h2 class="text-base font-semibold">
						{{ t(`spaces.${group.key}`) }}
					</h2>
					<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
						<Card
							v-for="space in group.spaces"
							:key="space.id"
							as-child
							interactive
						>
							<RouterLink
								:to="{
									name: 'space',
									params: { id: space.id },
								}"
								class="flex flex-col gap-5"
							>
								<span class="flex min-w-0 items-center gap-3.5">
									<span class="ws-tile size-11">
										<component
											:is="
												space.mode === 'business'
													? Warehouse
													: House
											"
											class="size-5"
											aria-hidden="true"
										/>
									</span>
									<span class="flex min-w-0 flex-col">
										<strong
											class="truncate font-semibold"
											>{{ space.name }}</strong
										>
										<span class="text-muted text-sm">{{
											group.key === 'shared'
												? t('spaces.modeBy', {
														mode: t(
															`spaces.${space.mode}`
														),
														owner: space.owner.name,
													})
												: t(`spaces.${space.mode}`)
										}}</span>
									</span>
								</span>
								<span class="flex items-center gap-2">
									<Badge
										v-if="space.readOnlyReason"
										variant="warn"
										>{{ t('spaces.readOnly') }}</Badge
									>
									<Badge variant="outline">{{
										t(`roles.${space.myRole}`)
									}}</Badge>
								</span>
							</RouterLink>
						</Card>
					</div>
				</section>
			</div>
			<SpaceCreateForm
				v-if="canCreate"
				:organization-id="organizationId"
			/>
		</div>
	</section>
</template>
