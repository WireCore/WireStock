/// An error of the REST API with its stable `{ code }`.
export class ApiError extends Error {
	constructor(readonly code: string) {
		super(code);
	}
}

/// JSON request to the REST API; `204` gives `undefined`.
export async function api<T = undefined>(
	path: string,
	method = 'GET',
	body?: unknown
): Promise<T> {
	const response = await fetch(path, {
		method,
		credentials: 'include',
		headers:
			body === undefined ? {} : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	if (!response.ok) {
		const failure = (await response.json().catch(() => ({}))) as {
			code?: string;
		};
		throw new ApiError(failure.code ?? 'INTERNAL');
	}
	return response.status === 204
		? (undefined as T)
		: ((await response.json()) as T);
}
