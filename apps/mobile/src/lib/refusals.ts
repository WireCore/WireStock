import { t, type Locale } from '../i18n';
import type { QueueEntry } from './queue';
import { dateText } from './stock';

type Input = {
	type?: string;
	lotCode?: string;
	lotId?: string;
	expiresOn?: string;
	openedOn?: string;
	projectId?: string;
	takenFromSpaceId?: string;
};
type Patch = { [K in keyof Input]?: Input[K] | undefined };

/// The booking of an entry, also the receipt of a checked off shopping item.
export const bookingOf = ({ mutation, variables }: QueueEntry) => {
	const input = variables.input as Input & { receive?: Input };
	return mutation === 'book'
		? input
		: mutation === 'checkShopping'
			? input.receive
			: undefined;
};

/// The same booking, with its id, time and amount, in other words. The names of
/// a batch or project go with them.
export function withPatch(
	entry: QueueEntry,
	patch: Patch,
	names: Partial<NonNullable<QueueEntry['names']>> = {}
): QueueEntry {
	const { mutation, variables } = entry;
	// Undefined is left out of the stored entry.
	const input = variables.input as { receive?: object };
	return {
		...entry,
		variables: {
			...variables,
			input:
				mutation === 'checkShopping'
					? { ...input, receive: { ...input.receive, ...patch } }
					: { ...input, ...patch },
		},
		...(entry.names && { names: { ...entry.names, ...names } }),
	};
}

export type Way = { label: string; change: (e: QueueEntry) => QueueEntry };

/// Why the server refused a batch or project, and what helps; the amount stays.
/// `edit`: what can be entered anew. `again`: the same one may pass later.
/// Undefined for every other refusal.
export function refusalOf(
	entry: QueueEntry,
	locale: Locale
):
	| { text: string; ways: Way[]; edit?: 'lot' | 'project'; again: boolean }
	| undefined {
	const b = bookingOf(entry);
	if (!b || entry.lastError?.code !== 'VALIDATION') return undefined;
	const { reason, expiresOn } = entry.lastError;
	const withoutLot: Way = {
		label: t('refused.withoutLot'),
		change: (e) => {
			// A return that became a receipt left its date to the batch.
			const date = bookingOf(e)?.expiresOn ?? e.names?.lot?.expiresOn;
			return withPatch(
				e,
				{ lotCode: undefined, expiresOn: date ?? undefined },
				{ lot: undefined }
			);
		},
	};
	// A return names what it was taken as, a receipt must not.
	const back = b.type === 'receive';
	const withoutProject: Way = back
		? { label: t('refused.storeWithout'), change: asReceipt }
		: {
				label: t('refused.withoutProject'),
				change: (e) =>
					withPatch(
						e,
						{ projectId: undefined },
						{ project: undefined }
					),
			};
	switch (reason) {
		case 'LOT_DATE':
			return {
				text: expiresOn
					? t('lot.dateDiffers', {
							code: b.lotCode ?? entry.names?.lot?.code ?? '',
							date: dateText(expiresOn, locale),
						})
					: t('refused.lotDate'),
				ways: [
					...(expiresOn
						? [
								{
									label: t('lot.dateTake', {
										date: dateText(expiresOn, locale),
									}),
									change: (e: QueueEntry) =>
										withPatch(e, { expiresOn }),
								},
							]
						: []),
					withoutLot,
				],
				edit: 'lot',
				again: false,
			};
		case 'NOT_TRACKED':
			return {
				text: t('refused.notTracked'),
				ways: [withoutLot],
				again: false,
			};
		case 'MODULE_OFF':
			return b.projectId
				? {
						text: t('refused.projectsOff'),
						ways: [withoutProject],
						again: true,
					}
				: {
						text: t('refused.lotsOff'),
						ways: [withoutLot],
						edit: 'lot',
						again: true,
					};
		case 'PROJECT_CLOSED':
		case 'PROJECT_GONE':
			return {
				text: t(
					reason === 'PROJECT_CLOSED'
						? 'refused.projectClosed'
						: 'refused.projectGone'
				),
				ways: [withoutProject],
				// Material is brought back from the project it is on.
				...(!back && { edit: 'project' as const }),
				again: reason === 'PROJECT_CLOSED',
			};
		case 'NOT_ON_PROJECT':
			return {
				text: t('refused.notOnProject'),
				ways: [withoutProject],
				again: true,
			};
		default:
			return undefined;
	}
}

/// A return as a receipt of its own: it names a batch by its code, which brings
/// the date; the one it had goes along for when the batch is refused too. A
/// device comes back without its number and is marked.
function asReceipt(e: QueueEntry): QueueEntry {
	const lot = e.names?.lot;
	const date = bookingOf(e)?.expiresOn ?? lot?.expiresOn ?? undefined;
	const batch = lot?.kind === 'batch';
	return withPatch(
		e,
		{
			projectId: undefined,
			takenFromSpaceId: undefined,
			openedOn: undefined,
			lotId: undefined,
			expiresOn: batch ? undefined : date,
			...(batch && { lotCode: lot.code }),
		},
		{
			project: undefined,
			lot: batch ? { ...lot, expiresOn: date ?? null } : undefined,
		}
	);
}
