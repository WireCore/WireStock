<script setup lang="ts">
	import {
		computed,
		inject,
		nextTick,
		onMounted,
		onUnmounted,
		ref,
		shallowRef,
		watch,
	} from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useQuery, useQueryClient } from '@tanstack/vue-query';
	import { formatQuantity, newMovementId } from '@wirestock/client';
	import {
		Alert,
		Button,
		FileUpload,
		Progress,
		Steps,
		confirm,
	} from '@wirecore/wirelayer-vue';
	import ImportMapping from '../../components/import/ImportMapping.vue';
	import ImportResultView from '../../components/import/ImportResult.vue';
	import ImportReview from '../../components/import/ImportReview.vue';
	import {
		CsvError,
		customKey,
		FIELDS,
		hasNumbers,
		MAX_BYTES,
		numberFormat,
		problemCsv,
		readCsv,
		suggest,
		toRows,
		type CsvFile,
		type ImportField,
		type NumberFormat,
		type Target,
	} from '../../lib/csvImport';
	import { customFieldsQuery } from '../../lib/customFields';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		dropDraft,
		loadDraft,
		saveDraft,
		type ImportDraft,
	} from '../../lib/importDraft';
	import {
		changed,
		download,
		importPreviewQuery,
		importRowsMutation,
		inOrder,
		nextBatch,
		persistently,
		previewRows,
		problemText,
		refusedOf,
		review,
		type ImportResult,
		type ImportRow,
		type Mode,
		type Preview,
		type ReviewRow,
	} from '../../lib/imports';
	import { useLeaveGuard } from '../../lib/leaveGuard';
	import { meDocument } from '../../lib/me';
	import { canBook } from '../../lib/stock';
	import { spaceKey } from './context';

	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const queryClient = useQueryClient();
	const manager = computed(() => space.role.value === 'manager');

	const step = ref<'file' | 'map' | 'check' | 'run'>('file');
	const STEPS = ['file', 'map', 'check'] as const;
	const error = ref<{ title: string; text: string }>();
	const busy = ref(false);
	const textOf = (e: unknown) =>
		e instanceof CsvError ? t(`import.fileErrors.${e.code}`) : errorText(e);
	// The pressed button may be far below the message.
	const notice = ref<HTMLElement>();
	watch(error, async (now) => {
		await nextTick();
		if (!now) return;
		notice.value?.focus();
		notice.value?.scrollIntoView({ block: 'center' });
	});

	// The pressed button goes with its step: the focus follows to the next one.
	const root = ref<HTMLElement>();
	watch(step, async () => {
		await nextTick();
		root.value?.focus();
		root.value?.scrollIntoView({ block: 'nearest' });
	});

	// 1. The file
	const file = shallowRef<CsvFile>();
	const fields = computed(() => {
		const off = new Set<ImportField>();
		const modules = space.modules.value;
		if (!modules.includes('expiry')) off.add('expiresOn').add('openedOn');
		if (!modules.includes('minStock')) off.add('minQuantity');
		if (!modules.includes('units')) off.add('units');
		// A file that has them is not read as if it did not: known batches stay
		// bookable, and what is refused or left out is said.
		const has = suggest(file.value?.header ?? [], FIELDS);
		for (const [field, module] of [
			['batch', 'batches'],
			['serials', 'serials'],
			['price', 'valuation'],
		] as const)
			if (!modules.includes(module) && !has.includes(field))
				off.add(field);
		return FIELDS.filter((f) => !off.has(f));
	});
	const customQuery = {
		queryKey: ['customFields', space.id],
		queryFn: () => gql(customFieldsQuery, { spaceId: space.id }),
	};
	const { data: defined } = useQuery(customQuery);
	const custom = computed(() => defined.value?.customFields ?? []);
	const names = computed(
		() => new Map(custom.value.map((f) => [customKey(f.id), f.name]))
	);
	const mapping = ref<(Target | '')[]>([]);
	const createLocations = ref(true);
	const trackNew = ref(false);
	const locationId = ref('');
	const detected = computed(() =>
		numberFormat(file.value!, mapping.value, custom.value)
	);
	const chosenFormat = ref<NumberFormat | ''>('');
	const format = computed(() => chosenFormat.value || detected.value.format);

	async function read(chosen: File | undefined) {
		if (!chosen) return;
		error.value = undefined;
		try {
			const next = await readCsv(chosen);
			// A column left unmapped because they were not there yet would go
			// unnoticed.
			await queryClient.fetchQuery(customQuery);
			await nextTick();
			file.value = next;
			mapping.value = suggest(next.header, fields.value, custom.value);
			modes.value = new Map();
			stays.value = new Set();
			trackNew.value = false;
			chosenFormat.value = '';
			step.value = 'map';
		} catch (e) {
			error.value = {
				title: t(
					e instanceof CsvError
						? 'import.fileFailed'
						: 'import.checkFailed'
				),
				text: textOf(e),
			};
		}
	}

	// 2. and 3. What would happen
	/// `inOrder`; people see them in the order of the file.
	const sent = shallowRef<ImportRow[]>([]);
	const seen = shallowRef<Preview>();
	/// The choices other than "add", by line.
	const modes = shallowRef(new Map<number, Mode>());
	/// Devices of a place that stay although the file does not have them.
	const stays = shallowRef(new Set<number>());
	function stay(group: number, on: boolean) {
		const next = new Set(stays.value);
		if (on) next.add(group);
		else next.delete(group);
		stays.value = next;
		refused.value = new Map();
	}
	/// Left out by "Start" until the person chooses differently, or it could go
	/// round in circles: without them they may look right again.
	const refused = shallowRef<ReadonlyMap<number, ReviewRow>>(new Map());
	/// What differs from the overview before: the stock, or the lines that count.
	const outdated = ref<'stock' | 'lines'>();
	/// The lines left out of the last check.
	let leftOut = '';
	const rows = computed(() =>
		review(
			seen.value?.rows ?? [],
			new Map(sent.value.map((r) => [r.line, r])),
			modes.value,
			seen.value?.leftover,
			stays.value,
			seen.value?.needs,
			refused.value
		)
	);
	const byLine = <T extends { line: number }>(all: readonly T[]) =>
		[...all].sort((a, b) => a.line - b.line);
	const shown = computed(() => byLine(rows.value));
	const options = () => ({
		createLocations: manager.value && createLocations.value,
		locationId: locationId.value || null,
		numberFormat:
			(hasNumbers(mapping.value, custom.value) && format.value) || null,
		trackNew:
			manager.value &&
			trackNew.value &&
			(mapping.value.includes('batch') ||
				mapping.value.includes('serials')),
	});
	async function preview() {
		const as = new Map(modes.value);
		for (const line of refused.value.keys()) as.set(line, 'skip');
		const asked = previewRows(sent.value, as);
		const { importPreview } = await gql(importPreviewQuery, {
			spaceId: space.id,
			rows: asked,
			...options(),
		});
		leftOut = asked
			.filter((r) => r.mode === 'skip')
			.map((r) => r.line)
			.join();
		return importPreview;
	}
	/// Runs `work` with the buttons off; false when it failed.
	async function guarded(work: () => Promise<void>) {
		error.value = undefined;
		busy.value = true;
		try {
			await work();
		} catch (e) {
			error.value = {
				title: t('import.checkFailed'),
				text: textOf(e),
			};
		} finally {
			busy.value = false;
		}
	}
	const check = () =>
		guarded(async () => {
			sent.value = inOrder(toRows(file.value!, mapping.value));
			refused.value = new Map();
			seen.value = await preview();
			outdated.value = undefined;
			step.value = 'check';
		});
	function choose(lines: number[], mode: Mode) {
		const next = new Map(modes.value);
		for (const line of lines) next.set(line, mode);
		modes.value = next;
		refused.value = new Map();
	}

	const lineCells = () =>
		new Map(file.value!.lines.map(({ line, cells }) => [line, cells]));
	function saveProblems(
		name: string,
		header: string[],
		lines: { cells: string[]; problem: string }[]
	) {
		download(
			`${name.replace(/\.[^.]*$/, '')}-${t('import.errorsFile')}.csv`,
			problemCsv(header, lines, locale.value)
		);
	}
	function saveErrors() {
		const cells = lineCells();
		saveProblems(
			file.value!.name,
			file.value!.header,
			shown.value
				.filter((r) => r.action === 'error')
				.map((r) => ({
					cells: cells.get(r.line)!,
					problem: problemText(r, r.row, names.value),
				}))
		);
	}

	// 4. The import
	const draft = shallowRef<ImportDraft>();
	const results = shallowRef<ImportResult[]>([]);
	const running = ref(false);
	const remembered = ref(true);
	const done = computed(
		() => !!draft.value && results.value.length === draft.value.rows.length
	);
	/// An import of this space that was left or reloaded before its end.
	const unfinished = shallowRef<ImportDraft>();
	const draftKey = async () => {
		const { me } = await queryClient.fetchQuery({
			queryKey: ['me'],
			queryFn: () => gql(meDocument),
			staleTime: Infinity,
		});
		return `${me.id}:${space.id}`;
	};
	onMounted(async () => {
		// Without a store there is nothing to go on with.
		unfinished.value = await draftKey()
			.then(loadDraft)
			.catch(() => undefined);
	});
	async function discard() {
		unfinished.value = undefined;
		await draftKey()
			.then(dropDraft)
			.catch(() => undefined);
	}

	const start = () =>
		guarded(async () => {
			if (
				unfinished.value &&
				!(await confirm({
					title: t('import.replaceTitle'),
					description: t('import.replaceText', {
						name: unfinished.value.fileName,
					}),
					status: 'warn',
					confirmLabel: t('import.replace'),
					cancelLabel: t('import.keep'),
				}))
			)
				return;
			outdated.value = undefined;
			const shownNow = () =>
				JSON.stringify(
					rows.value.map((r) => [r.reason, r.now, r.after])
				);
			const before = shownNow();
			const out = leftOut;
			refused.value = refusedOf(rows.value);
			const fresh = await preview();
			const differs = changed(seen.value!, fresh);
			seen.value = fresh;
			if (differs || shownNow() !== before) {
				outdated.value = leftOut === out ? 'stock' : 'lines';
				return;
			}
			const cells = lineCells();
			const taken = rows.value.filter(
				(r) => r.action !== 'error' && r.mode !== 'skip'
			);
			const bySeen = new Map(fresh.rows.map((r) => [r.line, r]));
			const next: ImportDraft = {
				importId: newMovementId(),
				startedAt: Date.now(),
				fileName: file.value!.name,
				header: file.value!.header,
				rows: taken.map(({ line, row, mode, leftover }) => ({
					row: {
						...row,
						mode,
						...(leftover?.out && { removes: leftover.serials }),
					},
					cells: cells.get(line)!,
					seen: bySeen.get(line)!,
				})),
				skipped: rows.value.length - taken.length,
				...options(),
			};
			remembered.value = await draftKey()
				.then((key) => saveDraft(key, next))
				.then(
					() => true,
					() => false
				);
			go(next);
		});
	function go(next: ImportDraft) {
		draft.value = next;
		results.value = [];
		unfinished.value = undefined;
		step.value = 'run';
		void run();
	}

	let gone = false;
	async function run() {
		const { importId, rows: all, ...rest } = draft.value!;
		// The button that goes on goes with its message.
		if (error.value) root.value?.focus();
		error.value = undefined;
		running.value = true;
		const lines = all.map((r) => r.row);
		try {
			// After a reload from the first line again: the server answers for
			// what it has done already.
			while (results.value.length < all.length && !gone) {
				const at = results.value.length;
				const input = {
					importId,
					spaceId: space.id,
					rows: nextBatch(lines, at),
					createLocations: rest.createLocations,
					locationId: rest.locationId,
					numberFormat: rest.numberFormat,
					...(rest.trackNew && { trackNew: true }),
				};
				const { importRows } = await persistently(
					() => gql(importRowsMutation, { input }),
					() => gone
				);
				results.value = [...results.value, ...importRows];
			}
			if (!gone) await discard();
		} catch (e) {
			error.value = {
				title: t('import.failed'),
				text: t('import.failedText', { reason: errorText(e) }),
			};
		} finally {
			running.value = false;
			// Stock, places, lists and the catalog.
			void queryClient.invalidateQueries();
		}
	}
	function saveFailures() {
		const { fileName, header, rows: all } = draft.value!;
		saveProblems(
			fileName,
			header,
			byLine(results.value.map((r, i) => ({ ...r, sent: all.at(i)! })))
				.filter((r) => r.outcome === 'failed')
				.map((r) => ({
					cells: r.sent.cells,
					problem: problemText(r, r.sent.row, names.value),
				}))
		);
	}
	function again() {
		draft.value = undefined;
		file.value = undefined;
		step.value = 'file';
	}

	onUnmounted(() => (gone = true));
	useLeaveGuard(
		() => running.value,
		() => ({
			title: t('import.leaveTitle'),
			description: t('import.leaveText'),
			status: 'warn',
			confirmLabel: t('import.leave'),
			cancelLabel: t('import.keepOn'),
		})
	);
	const whole = (n: number) => formatQuantity(n, '', locale.value).trim();
	const dateTime = (at: number) =>
		new Intl.DateTimeFormat(locale.value, {
			dateStyle: 'short',
			timeStyle: 'short',
		}).format(at);
</script>

<template>
	<Alert v-if="!canBook(space.role.value)" status="info">{{
		t('import.viewer')
	}}</Alert>
	<div
		v-else
		ref="root"
		tabindex="-1"
		class="ws-touch mt-3 flex min-w-0 flex-col gap-6 outline-none"
	>
		<Steps
			class="max-w-[640px]"
			:label="t('import.steps')"
			:current="step === 'run' ? STEPS.length : STEPS.indexOf(step)"
			:items="STEPS.map((s) => ({ label: t(`import.${s}`) }))"
		/>
		<div v-if="error" ref="notice" tabindex="-1" class="outline-none">
			<Alert status="danger" :title="error.title"
				>{{ error.text }}
				<template v-if="step === 'run'" #actions>
					<Button
						variant="outline"
						size="sm"
						data-testid="import-resume"
						@click="run"
						>{{ t('import.resume') }}</Button
					>
				</template>
			</Alert>
		</div>

		<template v-if="step === 'file'">
			<Alert
				v-if="unfinished"
				status="info"
				:title="t('import.draftTitle')"
				data-testid="import-draft"
				>{{
					t('import.draftText', {
						name: unfinished.fileName,
						date: dateTime(unfinished.startedAt),
					})
				}}
				<template #actions>
					<Button
						variant="outline"
						size="sm"
						data-testid="import-continue"
						@click="go(unfinished)"
						>{{ t('import.resume') }}</Button
					>
					<Button variant="text" size="sm" @click="discard">{{
						t('import.discard')
					}}</Button>
				</template>
			</Alert>
			<FileUpload
				:files="[]"
				:label="t('import.fileLabel')"
				:hint="t('import.fileHint')"
				:dropzone-text="t('import.drop')"
				:trigger-label="t('import.choose')"
				:max-files="1"
				:max-file-size="MAX_BYTES"
				:show-file-list="false"
				data-testid="import-file"
				@files-change="(files) => read(files[0])"
				@files-reject="(all) => read(all[0]?.file)"
			/>
		</template>
		<ImportMapping
			v-else-if="step === 'map' && file"
			v-model:mapping="mapping"
			v-model:create-locations="createLocations"
			v-model:location-id="locationId"
			v-model:format="chosenFormat"
			v-model:track-new="trackNew"
			:detected="detected"
			:file="file"
			:fields="fields"
			:custom="custom"
			:locations="space.locations.value"
			:manager="manager"
			:busy="busy"
			@back="step = 'file'"
			@next="check"
		/>
		<ImportReview
			v-else-if="step === 'check'"
			:rows="shown"
			:names="names"
			:products-left="seen?.productsLeft ?? null"
			:prices-ignored="seen?.pricesIgnored ?? null"
			:outdated="outdated"
			:busy="busy"
			@back="step = 'map'"
			@start="start"
			@errors="saveErrors"
			@choose="choose"
			@stay="stay"
		/>
		<ImportResultView
			v-else-if="draft && done"
			:space-id="space.id"
			:draft="draft"
			:names="names"
			:results="results"
			@again="again"
			@errors="saveFailures"
		/>
		<div v-else-if="draft" class="flex max-w-[640px] flex-col gap-3">
			<h2 class="text-base font-semibold">{{ draft.fileName }}</h2>
			<Progress
				:label="t('import.running')"
				:value="results.length"
				:max="draft.rows.length"
				:value-text="
					() =>
						t('import.progress', {
							done: whole(results.length),
							total: whole(draft!.rows.length),
						})
				"
				show-value
				data-testid="import-progress"
			/>
			<p class="text-sm text-muted">
				{{ remembered ? t('import.stay') : t('import.noDraft') }}
			</p>
		</div>
	</div>
</template>
