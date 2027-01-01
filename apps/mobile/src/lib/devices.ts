import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { t, type Locale } from '../i18n';
import { gql } from './api';
import { todayIn, type Device, type Row } from './booking';
import { assignmentsKey, deviceKey } from './context';
import {
	copyAssignments,
	copyLots,
	copyProduct,
	copyStock,
	foldCode,
	readableCopy,
	useCopy,
	type CopyAssignment,
} from './copy';
import { syncSpace } from './copySync';
import {
	assigneesQuery,
	assignmentsDocument,
	deviceDocument,
	type DeviceAnswer,
} from './deviceData';
import {
	enqueue,
	flush,
	isMine,
	NEW,
	queueState,
	useQueue,
	waitingCode,
	waitingLotId,
	type QueueEntry,
} from './queue';
import { withWaiting } from './shownStock';
import { dateText } from './stock';

export type Person = { userId: string | null; name: string };
/// A device that is out. `waiting`: its hand-out was not sent yet.
export type ShownAssignment = CopyAssignment & { waiting?: true };

/// As the server takes them.
export const MAX_SERIALS = 200;
const MAX_CODE = 64;
export const MAX_NOTE = 1000;
export const MAX_NAME = 100;

type IssueInput = {
	id: string;
	lotId: string;
	dueOn?: string;
	note?: string;
	occurredAt: string;
};

const mine = (spaceId: string, { pending } = queueState()) =>
	pending.filter((e) => e.spaceId === spaceId && isMine(e));

/// The devices that are out (`known`: of the copy or the server) with the
/// hand-outs and returns that wait, the earliest return date first.
export function assignmentsOf(
	spaceId: string,
	known: CopyAssignment[],
	queue = queueState()
): ShownAssignment[] {
	const waiting = mine(spaceId, queue);
	const back = new Set(
		waiting
			.filter((e) => e.mutation === 'returnDevice')
			.map((e) => (e.variables.input as ReturnInput).assignmentId)
	);
	const ids = new Set(known.map((a) => a.id));
	const added = waiting
		.filter((e) => e.mutation === 'issueDevice' && !ids.has(e.id))
		.map((e): ShownAssignment => {
			const { dueOn, note, occurredAt } = e.variables.input as IssueInput;
			const { product, location, lot, devices, person, project } =
				e.names!;
			const [{ id, code }] = devices as [Device];
			return {
				id: e.id,
				lot: { id, code, expiresOn: lot?.expiresOn ?? null },
				product,
				person: person!,
				dueOn: dueOn ?? null,
				note: note ?? null,
				project: project ?? null,
				issuedAt: occurredAt,
				from: location,
				waiting: true,
			};
		});
	return [...known, ...added]
		.filter((a) => !back.has(a.id))
		.sort(
			(a, b) =>
				(a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999') ||
				a.issuedAt.localeCompare(b.issuedAt)
		);
}

export type ShownDevice = {
	lot: Device & { expiresOn: string | null };
	product: Row['product'];
	/// `elsewhere`: in stock in another space. `gone`: not in stock here, and not
	/// handed out from here.
	status: 'available' | 'issued' | 'elsewhere' | 'gone';
	/// Where it lies, when it is in stock here.
	row?: Row;
	assignment?: ShownAssignment;
	/// A booking about it was not sent yet.
	waiting: boolean;
};

const input = (e: QueueEntry) =>
	e.variables.input as {
		lotCodes?: string[];
		receive?: { lotCodes?: string[] };
	};
const serialsOf = (e: QueueEntry) =>
	input(e)?.lotCodes ?? input(e)?.receive?.lotCodes ?? [];

/// The receipt of a number that waits to be sent.
function receiptOf(
	spaceId: string,
	is: (code: string, productId: string) => boolean
) {
	for (const e of mine(spaceId)) {
		const id = e.names?.product.id;
		const code = id && serialsOf(e).find((c) => is(c, id));
		if (code && e.names) return { code, product: e.names.product };
	}
	return null;
}

/// A device from what the copy or the server has of it, and what waits here.
function shown(
	spaceId: string,
	lot: ShownDevice['lot'],
	product: Row['product'],
	rows: Row[],
	known: CopyAssignment[],
	queue = queueState()
): ShownDevice {
	const ids = new Set([lot.id, waitingLotId(product.id, lot.code)]);
	const assignment = assignmentsOf(spaceId, known, queue).find((a) =>
		ids.has(a.lot.id)
	);
	const row = withWaiting(rows, spaceId, queue).find(
		(r) => r.lotId && ids.has(r.lotId) && Number(r.quantity) > 0
	);
	return {
		lot,
		product,
		status: assignment ? 'issued' : row ? 'available' : 'gone',
		...(assignment ? { assignment } : row && { row }),
		waiting: mine(spaceId, queue).some(
			(e) =>
				e.names?.devices?.some((d) => ids.has(d.id)) ||
				(e.names?.product.id === product.id &&
					serialsOf(e).some(
						(c) => foldCode(c) === foldCode(lot.code)
					))
		),
	};
}

/// A device as the copy has it, with what waits. One that only waits here keeps
/// its page when its receipt is sent. Null: the copy does not know it.
export function deviceOf(
	spaceId: string,
	lotId: string,
	queue = queueState()
): ShownDevice | null {
	const waits = lotId.startsWith(NEW);
	const [lot] = copyLots(
		spaceId,
		waits ? { code: waitingCode(lotId) } : { id: lotId }
	).filter(
		(l) =>
			l.kind === 'serial' &&
			(!waits || waitingLotId(l.productId, l.code) === lotId)
	);
	if (!lot) {
		const receipt =
			waits &&
			receiptOf(spaceId, (code, id) => waitingLotId(id, code) === lotId);
		if (!receipt) return null;
		const { code, product } = receipt;
		return shown(
			spaceId,
			{ id: lotId, code, expiresOn: null },
			product,
			[],
			[],
			queue
		);
	}
	const product = copyProduct(spaceId, lot.productId);
	if (!product) return null;
	return shown(
		spaceId,
		lot,
		product,
		copyStock(spaceId, { productId: lot.productId }).filter(
			(r) => r.lotId === lot.id
		),
		copyAssignments(spaceId).filter((a) => a.lot.id === lot.id),
		queue
	);
}

/// The device with a number, as the copy or a waiting receipt has it, of any or
/// one article. Articles may share one: then the one that is here or out comes
/// first. A copy that is still loading does not know where its devices are.
export function findDevice(
	spaceId: string,
	code: string,
	productId?: string
): (Device & { product: Row['product'] }) | null {
	const known = readableCopy(spaceId)
		? copyLots(spaceId, { code, productId })
				.filter((l) => l.kind === 'serial')
				.map(({ id, code, productId, status }) => ({
					id,
					code,
					productId,
					rank: ['available', 'issued', 'gone'].indexOf(status),
				}))
		: [];
	const receipt = receiptOf(
		spaceId,
		(c, id) =>
			foldCode(c) === foldCode(code) &&
			(!productId || id === productId) &&
			!known.some((l) => l.productId === id)
	);
	const [lot] = known.sort((a, b) => a.rank - b.rank);
	const product =
		lot &&
		(!receipt || lot.rank < 2) &&
		copyProduct(spaceId, lot.productId);
	if (product) return { id: lot.id, code: lot.code, product };
	return (
		receipt && {
			...receipt,
			id: waitingLotId(receipt.product.id, receipt.code),
		}
	);
}

/// Days since the return date in the time zone of the space, 0 while it is not
/// overdue.
export function overdueDays(
	dueOn: string | null,
	timeZone?: string,
	now = new Date()
): number {
	if (!dueOn) return 0;
	const days =
		Date.parse(todayIn(timeZone, now)) - Date.parse(dueOn.slice(0, 10));
	return Math.max(0, days / 86_400_000);
}

/// The server refuses a return date before today.
export const duePast = (
	dueOn: string | null,
	timeZone?: string,
	now = new Date()
) => overdueDays(dueOn, timeZone, now) > 0;

/// "seit 3 Tagen fällig", "bis 12.01.2027" or "ohne Datum".
export function dueOf(
	dueOn: string | null,
	timeZone: string | undefined,
	locale: Locale,
	now = new Date()
): { late: boolean; text: string } {
	const days = overdueDays(dueOn, timeZone, now);
	return {
		late: days > 0,
		text: !dueOn
			? t('device.noDue')
			: days === 1
				? t('device.overdueOne')
				: days
					? t('device.overdue', { count: String(days) })
					: t('device.until', { date: dateText(dueOn, locale) }),
	};
}

/// Several numbers in one paste or code: one per line or comma.
export const splitCodes = (text: string) =>
	text
		.split(/[\r\n\t,;]+/)
		.map((c) => c.trim())
		.filter(Boolean);

/// The list of a receipt with more numbers: one for a scan, whatever is in it.
/// `problem` says what was left out; the same list when nothing came. `full`:
/// there is no room for all of them, so none was taken.
export function addSerials(
	list: string[],
	more: string[]
): { list: string[]; problem?: string; full?: true } {
	const known = new Set(list.map(foldCode));
	const added: string[] = [];
	const twice: string[] = [];
	const long: string[] = [];
	for (const code of more.map((c) => c.trim()).filter(Boolean)) {
		if (code.length > MAX_CODE) long.push(code);
		else if (known.has(foldCode(code))) twice.push(code);
		else {
			known.add(foldCode(code));
			added.push(code);
		}
	}
	if (list.length + added.length > MAX_SERIALS)
		return {
			list,
			problem: t('serials.tooMany', { max: String(MAX_SERIALS) }),
			full: true,
		};
	const problem = long.length
		? t('serials.tooLong', {
				codes: long.join(', '),
				max: String(MAX_CODE),
			})
		: twice.length
			? t('serials.twice', { codes: twice.join(', ') })
			: undefined;
	return {
		list: added.length ? [...list, ...added] : list,
		...(problem && { problem }),
	};
}

/// Which of the numbers are in stock or handed out here: the server takes none
/// of them, and then nothing of the receipt.
export function takenSerials(
	spaceId: string,
	productId: string,
	codes: string[]
): { inStock: string[]; issued: string[] } {
	if (!codes.length) return { inStock: [], issued: [] };
	const of = (list: { code?: string }[]) =>
		new Set(list.map((l) => foldCode(l.code ?? '')));
	const issued = of(
		assignmentsOf(spaceId, copyAssignments(spaceId))
			.filter((a) => a.product.id === productId)
			.map((a) => a.lot)
	);
	const inStock = of(
		withWaiting(copyStock(spaceId, { productId }), spaceId, queueState())
			.filter((r) => r.lot && Number(r.quantity) > 0)
			.map((r) => r.lot!)
	);
	return {
		inStock: codes.filter(
			(c) => inStock.has(foldCode(c)) && !issued.has(foldCode(c))
		),
		issued: codes.filter((c) => issued.has(foldCode(c))),
	};
}

const nameKey = (name: string) =>
	name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const FREE = 'name:';

/// Whom a device can go to: the members `search` finds, and what was typed as a
/// free name, which is never taken for a member.
export function personItems(members: Person[], search: string) {
	const typed = search.trim();
	return [
		...members
			.filter((m) => nameKey(m.name).includes(nameKey(typed)))
			.map((m) => ({ value: m.userId!, label: m.name })),
		...(typed
			? [
					{
						value: FREE + typed,
						label: t('device.freeName', { name: typed }),
					},
				]
			: []),
	];
}

/// The person of a choice of `personItems`.
export const personOf = (
	members: Person[],
	value: string
): Person | undefined =>
	value.startsWith(FREE)
		? { userId: null, name: value.slice(FREE.length) }
		: members.find((m) => m.userId === value);

/// The member a free name could be meant for: the person has to say.
export const sameMember = (members: Person[], person: Person | undefined) =>
	person && !person.userId
		? members.find((m) => nameKey(m.name) === nameKey(person.name))
		: undefined;

const numberOf = (product: { name: string }, code: string) =>
	`${product.name} ${code}`;

/// Queues the hand-out of a device and sends it. The same `id` again (a double
/// tap) hands it out once.
export function issueDevice({
	id,
	spaceId,
	device: { lot, product, row },
	person,
	dueOn,
	project,
}: {
	id: string;
	spaceId: string;
	device: Pick<ShownDevice, 'lot' | 'product' | 'row'>;
	person: Person;
	dueOn?: string | null;
	project?: CopyAssignment['project'];
}): void {
	const { code, expiresOn } = lot;
	enqueue({
		id,
		spaceId,
		mutation: 'issueDevice',
		variables: {
			input: {
				id,
				spaceId,
				lotId: lot.id,
				...(person.userId
					? { userId: person.userId }
					: { personName: person.name.trim() }),
				...(dueOn && { dueOn }),
				...(project && { projectId: project.id }),
				occurredAt: new Date().toISOString(),
			},
		},
		names: {
			product,
			location: row!.location,
			lot: { kind: 'serial', code, expiresOn },
			devices: [{ id: lot.id, code }],
			person,
			...(project && { project }),
		},
		label: [
			t('device.issue'),
			numberOf(product, code),
			person.name.trim(),
		].join(' · '),
	});
	void flush();
}

type ReturnInput = { assignmentId: string };

/// Queues the return of a device and sends it. The hand-out it is of may still
/// wait: both have the same id.
export function returnDevice({
	id,
	spaceId,
	assignment: { id: assignmentId, lot, product, person },
	location,
	note,
}: {
	id: string;
	spaceId: string;
	assignment: CopyAssignment;
	location: Row['location'];
	note?: string;
}): void {
	const { code, expiresOn } = lot;
	enqueue({
		id,
		spaceId,
		mutation: 'returnDevice',
		variables: {
			input: {
				movementId: id,
				spaceId,
				assignmentId,
				locationId: location.id,
				...(note?.trim() && { note: note.trim() }),
				occurredAt: new Date().toISOString(),
			},
		},
		names: {
			product,
			location,
			lot: { kind: 'serial', code, expiresOn },
			devices: [{ id: lot.id, code }],
			person,
		},
		label: [
			t('device.return'),
			numberOf(product, code),
			person.name,
			location.name,
		].join(' · '),
	});
	void flush();
}

/// The devices of a space that are out, from the copy when there is one;
/// undefined until they are known.
export function useAssignments(spaceId: string, enabled = true) {
	const copy = useCopy(spaceId);
	const version = copy?.version;
	const queue = useQueue();
	const query = useQuery({
		queryKey: assignmentsKey(spaceId),
		queryFn: async () =>
			(await gql(assignmentsDocument, { spaceId })).assignments
				.assignments,
		enabled: enabled && !copy,
	});
	const data = useMemo(() => {
		const known =
			version === undefined ? query.data : copyAssignments(spaceId);
		return known && assignmentsOf(spaceId, known, queue);
	}, [version, spaceId, query.data, queue]);
	return {
		data,
		isError: !data && query.isError,
		isRefetching: copy ? copy.syncing : query.isRefetching,
		refetch: () => void (copy ? syncSpace(spaceId) : query.refetch()),
	};
}

/// Who can get a device; undefined when it was never loaded.
export const useAssignees = (spaceId: string, enabled = true) =>
	useQuery({ ...assigneesQuery(spaceId), enabled }).data;

/// Who had a device last, and when it came back.
function lastOf({ lotTrace }: DeviceAnswer) {
	const back = lotTrace.steps.findLast((s) => s.movement.type === 'return');
	return (
		back?.movement.assignment && {
			name: back.movement.assignment.person.name,
			at: back.movement.occurredAt,
		}
	);
}

/// A device for its page: the copy with what waits. The server alone knows
/// whether it is in another space and who had it last; without a booking that
/// waits, its answer counts where the copy has nothing.
export function useDevice(spaceId: string, lotId: string) {
	const version = useCopy(spaceId)?.version;
	const queue = useQueue();
	const local = useMemo(
		() => (version === undefined ? null : deviceOf(spaceId, lotId, queue)),
		[version, spaceId, lotId, queue]
	);
	const id = local?.lot.id ?? lotId;
	const query = useQuery({
		queryKey: deviceKey(spaceId, id, version ?? 0),
		queryFn: () => gql(deviceDocument, { spaceId, lotId: id }),
		enabled: !id.startsWith(NEW),
		placeholderData: (before, last) =>
			last?.queryKey[2] === id ? before : undefined,
		// Every sync asks anew.
		gcTime: 60_000,
	});
	const answer = query.data;
	// An older answer may have it where it was before.
	const fresh = !query.isPlaceholderData && answer?.device;
	const device = useMemo((): ShownDevice | null => {
		if (!fresh || (local && (local.status !== 'gone' || local.waiting)))
			return local;
		const { lot, product, status, stockItem, assignment } = fresh;
		const here = stockItem?.spaceId === spaceId;
		const own = assignment?.spaceId === spaceId;
		const known = shown(
			spaceId,
			lot,
			product,
			here ? [stockItem] : [],
			own ? [assignment] : [],
			queue
		);
		if (known.status !== 'gone' || here || own) return known;
		return {
			...known,
			status: status === 'available' ? 'elsewhere' : status,
		};
	}, [local, fresh, spaceId, queue]);
	const assignment = answer?.device.assignment;
	return {
		device,
		last: answer && lastOf(answer),
		/// Where it is in another space the person may read.
		there: answer?.device.stockItem,
		/// The space it was handed out from, when that is another one.
		issuedIn:
			assignment && assignment.spaceId !== spaceId
				? { spaceId: assignment.spaceId, person: assignment.person }
				: undefined,
		/// Offline nothing is on its way.
		isPending: !device && query.isLoading,
		error: device ? null : query.error,
	};
}
