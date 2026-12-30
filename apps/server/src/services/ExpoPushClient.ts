import { env } from '../lib/env.js';

const URL_BASE = 'https://exp.host/--/api/v2/push';
/// The most Expo takes in one request.
const MAX_MESSAGES = 100;
const MAX_RECEIPTS = 1000;

export type PushMessage = {
	to: string;
	title: string;
	body: string;
	data: { kind: string; spaceId: string };
	/// Seconds the message waits for a phone that is off.
	ttl: number;
	priority: 'high';
};

/// The answer to one message: a ticket at once, a receipt later.
export type PushResult = {
	status?: string;
	id?: string;
	details?: { error?: string };
};
type Answer<T> = { data?: T; errors?: { code?: string }[] };

/// Expo's texts name tokens: only its codes are worth a log line.
const word = (value: unknown) =>
	typeof value === 'string' && /^\w{1,64}$/.test(value) ? value : 'unknown';

export function logPush(what: string, reason: unknown): void {
	// eslint-disable-next-line no-console -- no request logger here
	console.error(`push: ${what} (${word(reason)})`);
}

/// The answer; throws when asking again can help (429, 5xx, no connection).
async function post<T>(path: string, body: unknown): Promise<Answer<T>> {
	const res = await fetch(`${URL_BASE}/${path}`, {
		method: 'POST',
		headers: {
			accept: 'application/json',
			'content-type': 'application/json',
			...(env.EXPO_ACCESS_TOKEN && {
				authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}`,
			}),
		},
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(10_000),
	});
	if (res.status === 429 || res.status >= 500) {
		await res.body?.cancel();
		throw Object.assign(new Error(), { name: `HTTP_${res.status}` });
	}
	// Accepted or refused already: a broken body is no reason to ask again.
	const answer = (await res.json().catch(() => null)) as Answer<T> | null;
	if (res.ok && answer?.data) return answer;
	return { errors: answer?.errors ?? [{ code: `HTTP_${res.status}` }] };
}

/// Sends the messages in batches. `onDone` gets each one Expo answered, also
/// when a later batch throws.
export async function sendMessages(
	messages: PushMessage[],
	onDone: (message: PushMessage, ticket?: PushResult) => void
): Promise<void> {
	for (let i = 0; i < messages.length; i += MAX_MESSAGES) {
		await sendBatch(messages.slice(i, i + MAX_MESSAGES), onDone);
	}
}

async function sendBatch(
	batch: PushMessage[],
	onDone: Parameters<typeof sendMessages>[1]
): Promise<void> {
	const { data, errors } = await post<PushResult[]>('send', batch);
	const code = errors?.[0]?.code;
	// Someone registered an app of another Expo project, which refuses the
	// whole batch: halves, until each is of one project.
	if (code === 'PUSH_TOO_MANY_EXPERIENCE_IDS' && batch.length > 1) {
		const half = Math.ceil(batch.length / 2);
		await sendBatch(batch.slice(0, half), onDone);
		await sendBatch(batch.slice(half), onDone);
		return;
	}
	if (code) logPush('refused', code);
	batch.forEach((message, i) => onDone(message, data?.at(i)));
}

/// The receipts Expo has of these tickets, by ticket id.
export async function fetchReceipts(ids: string[]) {
	const receipts: [string, PushResult][] = [];
	for (let i = 0; i < ids.length; i += MAX_RECEIPTS) {
		const { data, errors } = await post<Record<string, PushResult>>(
			'getReceipts',
			{ ids: ids.slice(i, i + MAX_RECEIPTS) }
		);
		if (errors) logPush('receipts refused', errors[0]?.code);
		receipts.push(...Object.entries(data ?? {}));
	}
	return receipts;
}
