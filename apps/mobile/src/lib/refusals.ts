import { t, type Locale, type TextKey } from '../i18n';
import type { QueueEntry } from './queue';
import { amountText } from './booking';
import { foldCode } from './copy';
import { dateText } from './stock';

type Input = {
	type?: string;
	lotCode?: string;
	lotId?: string;
	lotCodes?: string[];
	lotIds?: string[];
	quantity?: string;
	locationId?: string;
	userId?: string;
	personName?: string;
	dueOn?: string;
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

/// A refused return to another place, which its label names too.
export const withPlace = (
	entry: QueueEntry,
	location: { id: string; name: string }
): QueueEntry => ({
	...withPatch(entry, { locationId: location.id }, { location }),
	label: [...entry.label.split(' · ').slice(0, -1), location.name].join(
		' · '
	),
});

export type Way = { label: string; change: (e: QueueEntry) => QueueEntry };

/// Why the server refused a batch, device or project, and what helps; the amount
/// stays. `edit`: what can be entered anew. `again`: the same one may pass later.
/// `device`: whose page says more.
export type Refusal = {
	text: string;
	ways: Way[];
	edit?: 'lot' | 'project' | 'place';
	again: boolean;
	device?: string;
};

/// Undefined for every refusal that needs no words of its own.
export function refusalOf(
	entry: QueueEntry,
	locale: Locale
): Refusal | undefined {
	if (entry.mutation === 'issueDevice' || entry.mutation === 'returnDevice')
		return deviceRefusal(entry);
	const b = bookingOf(entry);
	if (!b || entry.lastError?.code !== 'VALIDATION') return undefined;
	const { reason, expiresOn } = entry.lastError;
	const { devices, lot } = entry.names ?? {};
	const numbers =
		b.lotCodes ??
		devices?.map((d) => d.code) ??
		// What comes back from a project.
		(lot?.kind === 'serial' ? [lot.code] : undefined);
	if (numbers) {
		const refusal = numbersRefusal(entry, numbers, locale);
		if (refusal) return refusal;
	}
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
/// device keeps its number, so that one that is back already is refused.
function asReceipt(e: QueueEntry): QueueEntry {
	const lot = e.names?.lot;
	const date = bookingOf(e)?.expiresOn ?? lot?.expiresOn ?? undefined;
	const batch = lot?.kind === 'batch';
	const serial = lot?.kind === 'serial';
	return withPatch(
		e,
		{
			projectId: undefined,
			takenFromSpaceId: undefined,
			openedOn: undefined,
			lotId: undefined,
			expiresOn: batch || serial ? undefined : date,
			...(batch && { lotCode: lot.code }),
			...(serial && { lotCodes: [lot.code] }),
		},
		{
			project: undefined,
			lot: batch ? { ...lot, expiresOn: date ?? null } : undefined,
		}
	);
}

/// A booking without some of its serial numbers.
function without(e: QueueEntry, codes: string[], locale: Locale): QueueEntry {
	const gone = new Set(codes.map(foldCode));
	const b = bookingOf(e)!;
	const stays = (code: string) => !gone.has(foldCode(code));
	const devices = e.names?.devices?.filter((d) => stays(d.code));
	const lotCodes = b.lotCodes?.filter(stays);
	const quantity = String((lotCodes ?? devices)!.length);
	const next = withPatch(
		e,
		{
			quantity,
			...(lotCodes && { lotCodes }),
			// By place: the ids may be those that waited here.
			...(b.lotIds && {
				lotIds: b.lotIds.filter((_, i) =>
					stays(e.names!.devices!.at(i)!.code)
				),
			}),
		},
		{ devices }
	);
	const product = e.names?.product;
	return e.mutation === 'book' && product
		? {
				...next,
				label: [
					...e.label.split(' · ').slice(0, -1),
					amountText(quantity, undefined, product.baseUnit, locale),
				].join(' · '),
			}
		: next;
}

/// What is said of a reason about serial numbers, whatever was booked.
const SERIAL_TEXT = new Map<string | undefined, TextKey>([
	['SERIAL_IN_STOCK', 'refused.serialInStock'],
	['SERIAL_ISSUED', 'refused.serialIssued'],
	['SERIAL_NOT_IN_STOCK', 'refused.serialNotInStock'],
	['SERIAL_IN_OTHER_SPACE', 'refused.serialElsewhere'],
	['DEVICE_UNSENT', 'refused.deviceUnsent'],
]);
const serialText = (
	{ reason, codes }: NonNullable<QueueEntry['lastError']>,
	all: string[]
) => {
	const key = SERIAL_TEXT.get(reason);
	return key && t(key, { codes: (codes?.length ? codes : all).join(', ') });
};

/// Why a booking of devices was refused: all of them go or none, so the others
/// go without those it is about.
function numbersRefusal(
	e: QueueEntry,
	numbers: string[],
	locale: Locale
): Refusal | undefined {
	const { reason, codes = [] } = e.lastError!;
	const text = serialText(e.lastError!, numbers);
	const left = numbers.filter(
		(n) => !codes.some((c) => foldCode(c) === foldCode(n))
	);
	if (text)
		return {
			text,
			ways:
				codes.length && left.length
					? [
							{
								label: t('refused.withoutThese'),
								change: (e) => without(e, codes, locale),
							},
						]
					: [],
			again: true,
			...(numbers.length === 1 && {
				device: e.names?.devices?.[0]?.id ?? bookingOf(e)!.lotId,
			}),
		};
	const withoutNumbers: Way = {
		label: t('refused.withoutSerials'),
		change: (e) => withPatch(e, { lotCodes: undefined }),
	};
	const { lotCodes, projectId } = bookingOf(e)!;
	if (!lotCodes) return undefined;
	if (reason === 'MODULE_OFF' && !projectId)
		return {
			text: t('refused.serialsOff'),
			ways: [withoutNumbers],
			again: true,
		};
	if (reason === 'NOT_TRACKED')
		return {
			text: t('refused.notSerial'),
			ways: [withoutNumbers],
			again: false,
		};
	return reason === 'LOT_DATE'
		? {
				text: t('refused.serialDate'),
				ways: [
					{
						label: t('refused.withoutDate'),
						change: (e) => withPatch(e, { expiresOn: undefined }),
					},
				],
				again: false,
			}
		: undefined;
}

/// Why a hand-out or a return was refused.
function deviceRefusal(e: QueueEntry): Refusal | undefined {
	if (!e.lastError) return undefined;
	const { code, reason } = e.lastError;
	const [{ id, code: number }] = e.names!.devices as [
		{ id: string; code: string },
	];
	const person = e.names!.person!.name;
	const refusal = (text: string, more: Partial<Refusal> = {}): Refusal => ({
		text,
		ways: [],
		again: true,
		device: id,
		...more,
	});
	if (code === 'NOT_FOUND')
		return refusal(
			t(
				e.mutation === 'returnDevice'
					? 'refused.issueMissing'
					: 'refused.deviceGone',
				{ code: number }
			)
		);
	if (code !== 'VALIDATION') return undefined;
	const text = serialText(e.lastError, [number]);
	if (text) return refusal(text);
	const { projectId } = e.variables.input as Input;
	switch (reason) {
		case 'ALREADY_RETURNED':
			return refusal(t('refused.returned', { code: number }), {
				again: false,
			});
		case 'LOCATION_GONE':
			return refusal(t('refused.placeGone'), {
				edit: 'place',
				again: false,
			});
		case 'NOT_A_MEMBER':
			return refusal(t('refused.notMember', { name: person }), {
				ways: [
					{
						label: t('device.asName'),
						change: (e) =>
							withPatch(
								e,
								{ userId: undefined, personName: person },
								{ person: { userId: null, name: person } }
							),
					},
				],
			});
		case 'DUE_PAST':
			return refusal(t('device.duePast'), {
				ways: [
					{
						label: t('refused.withoutDate'),
						change: (e) => withPatch(e, { dueOn: undefined }),
					},
				],
				again: false,
			});
		case 'PROJECT_CLOSED':
		case 'PROJECT_GONE':
		case 'MODULE_OFF':
			return refusal(
				t(
					reason === 'PROJECT_CLOSED'
						? 'refused.projectClosed'
						: reason === 'PROJECT_GONE'
							? 'refused.projectGone'
							: projectId
								? 'refused.issueOffProject'
								: 'refused.issueOff'
				),
				projectId
					? {
							ways: [
								{
									label: t('refused.withoutProject'),
									change: (e) =>
										withPatch(
											e,
											{ projectId: undefined },
											{ project: undefined }
										),
								},
							],
							edit: 'project',
						}
					: {}
			);
		default:
			return undefined;
	}
}
