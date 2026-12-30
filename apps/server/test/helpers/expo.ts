import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { vi } from 'vitest';

export type Message = {
	to: string;
	title: string;
	body: string;
	data: Record<string, unknown>;
};
type Ticket = Record<string, unknown>;
type Answer = { status?: number; body: unknown };

const realFetch = globalThis.fetch;
/// Before any test fakes it.
const realTimeout = globalThis.setTimeout;

/// Long enough for whatever still runs after an answer.
export const quiet = (ms = 250) => new Promise((r) => realTimeout(r, ms));

/// A server that answers like Expo's push service; `fetch` reaches it in
/// place of the real one, and every other outside address fails.
export async function fakeExpo() {
	const requests: {
		path: string;
		authorization?: string;
		body: unknown;
	}[] = [];
	const receipts = new Map<string, unknown>();
	let next = 0;
	const accept = (messages: Message[]): Answer => ({
		body: {
			data: messages.map((): Ticket => ({
				status: 'ok',
				id: `ticket-${++next}`,
			})),
		},
	});
	const state = {
		requests,
		receipts,
		accept,
		/// What a send gets; tests replace it.
		onSend: accept as (messages: Message[]) => Answer | Promise<Answer>,
		sent: () =>
			requests
				.filter((r) => r.path.endsWith('/send'))
				.flatMap((r) => r.body as Message[]),
		reset() {
			requests.length = 0;
			receipts.clear();
			state.onSend = accept;
		},
		close: () => {
			vi.unstubAllGlobals();
			server.closeAllConnections();
			server.close();
		},
	};
	const server = createServer((req, res) => {
		void (async () => {
			let text = '';
			for await (const chunk of req) text += String(chunk);
			const body = JSON.parse(text) as unknown;
			const path = req.url ?? '';
			requests.push({
				path,
				authorization: req.headers.authorization,
				body,
			});
			const answer: Answer = path.endsWith('/send')
				? await state.onSend(body as Message[])
				: {
						body: {
							data: Object.fromEntries(
								(body as { ids: string[] }).ids
									.filter((id) => receipts.has(id))
									.map((id) => [id, receipts.get(id)])
							),
						},
					};
			res.writeHead(answer.status ?? 200, {
				'content-type': 'application/json',
			});
			res.end(JSON.stringify(answer.body));
		})();
	});
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	const { port } = server.address() as AddressInfo;
	vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => {
		const url = new URL(input);
		if (url.origin !== 'https://exp.host') {
			throw new Error(`outside request to ${url.origin}`);
		}
		return realFetch(`http://127.0.0.1:${port}${url.pathname}`, init);
	});
	return state;
}
