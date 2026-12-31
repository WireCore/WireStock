<script setup lang="ts">
	import { computed, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { HandHelping, ScanBarcode, Search } from '@lucide/vue';
	import { newMovementId } from '@wirestock/client';
	import {
		keepPreviousData,
		useMutation,
		useQuery,
		useQueryClient,
	} from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		DatePicker,
		Dialog,
		DialogContent,
		Field,
		Input,
		NativeSelect,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		assigneesQuery,
		BOOKED,
		issueDeviceMutation,
		sameName,
		type AssignmentRow,
	} from '../../lib/assignments';
	import { useDebounced } from '../../lib/debounced';
	import {
		devicesQuery,
		isText,
		sameCode,
		splitCodes,
	} from '../../lib/devices';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';
	import {
		locationLabel,
		stockQuery,
		type LocationRow,
	} from '../../lib/stock';
	import type { ProjectName } from '../../lib/projects';
	import type { IssueTarget } from '../../views/space/context';
	import PickList from '../catalog/PickList.vue';
	import ProjectField from '../projects/ProjectField.vue';
	import BarcodeScanner from '../scan/BarcodeScanner.vue';
	import ReturnButton from '../stock/ReturnButton.vue';

	/// Hands one device out: which, to whom, until when.
	const props = defineProps<{
		spaceId: string;
		locations: LocationRow[];
		/// The device it was opened for.
		device?: IssueTarget;
		/// The space has the module `projects`: it can be for one.
		projects?: boolean;
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();
	const id = newMovementId();

	const SHOWN = 20;
	const FREE = 'free';

	type Device = { id: string; code: string; name: string; place: string };
	const placeOf = (location?: { id: string; name: string }) => {
		const known = props.locations.find((l) => l.id === location?.id);
		return known ? locationLabel(known) : (location?.name ?? '');
	};
	const toDevice = (d: IssueTarget): Device => ({
		id: d.lot.id,
		code: d.lot.code,
		name: d.product.name,
		place: placeOf(d.stockItem?.location),
	});
	const lies = (d: Device) =>
		d.place
			? t('assignments.lies', { code: d.code, place: d.place })
			: d.code;

	const device = ref(props.device && toDevice(props.device));
	const search = ref('');
	const term = useDebounced(search);
	// What can be handed out: the devices in stock of this space.
	const { data: stock } = useQuery({
		queryKey: computed(() => ['stock', props.spaceId, 'issue', term.value]),
		queryFn: () =>
			gql(stockQuery, {
				spaceId: props.spaceId,
				lotKind: 'serial',
				search: term.value,
			}),
		enabled: () => !device.value && !!term.value,
		placeholderData: keepPreviousData,
	});
	const found = computed(() =>
		term.value && search.value.trim()
			? (stock.value?.stock ?? [])
					.filter((r) => r.lot && Number(r.quantity) > 0)
					.map((r) => ({
						id: r.lot!.id,
						code: r.lot!.code,
						name: r.product.name,
						place: placeOf(r.location),
					}))
			: []
	);
	/// Why a number cannot be handed out, and who has it.
	const refusal = ref<{ text: string; issued: AssignmentRow[] }>();
	const missing = ref<'' | 'device' | 'person' | 'name'>('');
	const duePast = ref(false);
	const notMember = ref(false);
	function clear() {
		refusal.value = undefined;
		missing.value = '';
		notMember.value = false;
	}
	function pick(next: Device) {
		device.value = next;
		search.value = '';
		scanning.value = false;
		clear();
	}

	const scanning = ref(false);
	let run = 0;
	/// What the refusal on the screen is about.
	let looked = '';
	/// Looks a number up exactly; one that is not here says where it is.
	async function look(text: string) {
		const [code] = splitCodes(text);
		if (!code) return;
		const mine = ++run;
		try {
			const { devices } = await gql(devicesQuery, {
				spaceId: props.spaceId,
				codes: [code],
			});
			if (mine !== run) return;
			const list = devices.devices.filter((d) =>
				sameCode(d.lot.code, code)
			);
			const here = list.filter(
				(d) => d.stockItem?.spaceId === props.spaceId
			);
			if (here.length === 1) return pick(toDevice(here[0]!));
			search.value = looked = code;
			scanning.value = false;
			// Several products can have the same number: the list shows them.
			refusal.value = here.length
				? undefined
				: {
						text: list.length
							? list
									.map((d) =>
										isText(d, props.spaceId, devices.spaces)
									)
									.join(' ')
							: t('assignments.unknown', { code }),
						issued: list.flatMap((d) => d.assignment ?? []),
					};
		} catch (e) {
			if (mine === run)
				refusal.value = { text: errorText(e), issued: [] };
		}
	}
	/// Hand scanners end with Enter: it finds, it never books.
	async function onEnter() {
		if (found.value.length === 1 && term.value === search.value.trim())
			pick(found.value[0]!);
		else await look(search.value);
	}
	watch(search, (text) => {
		if (text === looked) return;
		looked = '';
		run++;
		refusal.value = undefined;
		missing.value = '';
	});
	/// Back in stock: the device it was about is taken.
	function cameBack(a: AssignmentRow, locationId: string) {
		pick({
			id: a.lot.id,
			code: a.lot.code,
			name: a.product.name,
			place: placeOf({ id: locationId, name: '' }),
		});
	}

	const { data: people, error: peopleError } = useQuery({
		queryKey: ['assignees', props.spaceId],
		queryFn: () => gql(assigneesQuery, { spaceId: props.spaceId }),
	});
	const members = computed(() => people.value?.assignees ?? []);
	/// '' none yet, an account, or a free name.
	const person = ref('');
	const name = ref('');
	const twin = computed(() =>
		person.value === FREE
			? members.value.find((m) => sameName(m.name, name.value))
			: undefined
	);
	/// Of the chosen member, also once they are gone from the list.
	const chosen = ref('');
	watch(person, (value) => {
		const member = members.value.find((m) => m.userId === value);
		if (member) chosen.value = member.name;
		missing.value = '';
		notMember.value = false;
	});
	watch(name, () => (missing.value = ''));
	const personItems = computed(() => [
		{ value: '', label: '–' },
		...members.value.map((m) => ({ value: m.userId!, label: m.name })),
		...(person.value &&
		person.value !== FREE &&
		!members.value.some((m) => m.userId === person.value)
			? [{ value: person.value, label: chosen.value }]
			: []),
		{ value: FREE, label: t('assignments.free') },
	]);
	function useFreeName() {
		name.value = chosen.value;
		person.value = FREE;
	}

	const dueOn = ref<string | null>(null);
	watch(dueOn, () => (duePast.value = false));
	const note = ref('');
	const project = ref<ProjectName | null>(null);
	const projectField = ref<{ ready: () => boolean }>();

	function submit() {
		if (book.isPending.value) return;
		missing.value = !device.value
			? 'device'
			: !person.value
				? 'person'
				: person.value === FREE && !name.value.trim()
					? 'name'
					: '';
		if (missing.value || projectField.value?.ready() === false) return;
		book.mutate(device.value!);
	}
	const book = useMutation({
		mutationFn: (d: Device) =>
			gql(issueDeviceMutation, {
				input: {
					id,
					spaceId: props.spaceId,
					lotId: d.id,
					...(person.value === FREE
						? { personName: name.value }
						: { userId: person.value }),
					...(dueOn.value && { dueOn: dueOn.value }),
					...(note.value.trim() && { note: note.value }),
					...(project.value && { projectId: project.value.id }),
				},
			}),
		onSuccess: async ({ issueDevice: a }) => {
			toast({
				type: 'success',
				title: t('assignments.issuedTo', { name: a.person.name }),
				description: `${a.product.name}, ${a.lot.code}`,
			});
			for (const key of BOOKED)
				await queryClient.invalidateQueries({ queryKey: [key] });
			emit('done');
		},
		onError: async (e, d) => {
			const { reason, codes } = e as GqlError;
			duePast.value = reason === 'DUE_PAST';
			notMember.value = reason === 'NOT_A_MEMBER';
			if (duePast.value) return;
			refusal.value = { text: errorText(e), issued: [] };
			if (notMember.value)
				void queryClient.invalidateQueries({ queryKey: ['assignees'] });
			if (!codes) return;
			// It went meanwhile: say where to. Of this product, as others can
			// have the same number.
			const now = await gql(devicesQuery, {
				spaceId: props.spaceId,
				codes: [d.code],
			}).catch(() => null);
			const it = now?.devices.devices.find((x) => x.lot.id === d.id);
			if (it && device.value?.id === d.id)
				refusal.value = {
					text: isText(it, props.spaceId, now!.devices.spaces),
					issued: it.assignment ? [it.assignment] : [],
				};
			void queryClient.invalidateQueries({ queryKey: ['stock'] });
		},
	});
	const personError = computed(() =>
		missing.value === 'person' ? t('assignments.choosePerson') : undefined
	);
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('assignments.issueTitle')"
			:icon="HandHelping"
			size="lg"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				novalidate
				data-testid="issue-form"
				@submit.prevent="submit"
			>
				<Alert
					v-if="refusal"
					status="danger"
					:classes="{ actions: 'shrink' }"
					data-testid="issue-refused"
					>{{ refusal.text }}
					<template
						v-if="refusal.issued.length || notMember"
						#actions
					>
						<ReturnButton
							:issued="refusal.issued"
							@returned="cameBack"
						/>
						<Button
							v-if="notMember"
							type="button"
							variant="outline"
							size="sm"
							data-testid="issue-as-free"
							@click="
								useFreeName();
								refusal = undefined;
							"
							>{{ t('assignments.asFree') }}</Button
						>
					</template></Alert
				>
				<div
					v-if="device"
					class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line px-3 py-2"
					data-testid="issue-chosen"
				>
					<span class="flex min-w-0 flex-col wrap-anywhere">
						<span class="font-semibold">{{ device.name }}</span>
						<span class="text-[13px] text-muted">{{
							lies(device)
						}}</span>
					</span>
					<Button
						type="button"
						variant="text"
						size="sm"
						data-testid="issue-other"
						@click="
							device = undefined;
							clear();
						"
						>{{ t('assignments.otherDevice') }}</Button
					>
				</div>
				<div v-else class="flex flex-col gap-3">
					<div class="flex items-end gap-2">
						<Field
							:label="t('assignments.deviceOrCode')"
							class="min-w-0 flex-1"
							:error="
								missing === 'device'
									? t('assignments.chooseDevice')
									: undefined
							"
							><Input
								v-model="search"
								type="search"
								:leading-icon="Search"
								autocomplete="off"
								data-autofocus
								data-testid="issue-search"
								@keydown.enter.prevent="onEnter"
						/></Field>
						<Button
							type="button"
							variant="outline"
							:leading-icon="ScanBarcode"
							:aria-expanded="scanning"
							data-testid="issue-scan"
							@click="scanning = !scanning"
							>{{
								t(
									scanning
										? 'devices.scanClose'
										: 'devices.scan'
								)
							}}</Button
						>
					</div>
					<BarcodeScanner v-if="scanning" @detected="look" />
					<div
						v-if="found.length"
						class="-mx-2 max-h-64 overflow-y-auto"
					>
						<PickList
							:label="t('assignments.deviceOrCode')"
							:items="
								found.slice(0, SHOWN).map((d) => ({
									key: d.id,
									name: d.name,
									detail: lies(d),
								}))
							"
							@pick="
								(key) => pick(found.find((d) => d.id === key)!)
							"
						/>
						<p
							v-if="found.length > SHOWN"
							class="px-2.5 py-2 text-[13px] text-muted"
						>
							{{ t('devices.showFirst', { n: SHOWN }) }}
						</p>
					</div>
					<p
						v-else-if="stock && term && search.trim() && !refusal"
						class="text-sm text-muted"
						data-testid="issue-none"
					>
						{{ t('assignments.noneHere') }}
					</p>
				</div>
				<Alert v-if="peopleError" status="danger">{{
					errorText(peopleError)
				}}</Alert>
				<Field
					:label="t('assignments.person')"
					:helper-text="t('assignments.personHint')"
					:error="personError"
					><NativeSelect
						v-model="person"
						:items="personItems"
						data-testid="issue-person"
				/></Field>
				<Field
					v-if="person === FREE"
					:label="t('assignments.name')"
					:error="
						missing === 'name'
							? t('assignments.enterName')
							: undefined
					"
					><Input
						v-model="name"
						maxlength="100"
						autocomplete="off"
						data-testid="issue-name"
				/></Field>
				<Alert v-if="twin" status="info" data-testid="issue-twin"
					>{{ t('assignments.isMember', { name: twin.name }) }}
					<template #actions>
						<Button
							type="button"
							variant="outline"
							size="sm"
							data-testid="issue-take-member"
							@click="person = twin.userId!"
							>{{ t('assignments.takeMember') }}</Button
						>
					</template></Alert
				>
				<Field
					:label="t('assignments.dueOn')"
					optional
					:error="duePast ? t('errors.reasons.DUE_PAST') : undefined"
					data-testid="issue-due"
					><DatePicker v-model="dueOn" :locale="locale" clearable
				/></Field>
				<ProjectField
					v-if="projects"
					ref="projectField"
					v-model="project"
					:space-id="spaceId"
				/>
				<Field :label="t('stock.note')" optional
					><Input
						v-model="note"
						maxlength="1000"
						data-testid="issue-note"
				/></Field>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="book.isPending.value"
					data-testid="issue-submit"
					>{{ t('assignments.issue') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
