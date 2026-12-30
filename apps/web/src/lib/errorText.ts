import { i18n } from '../i18n';

/// A readable message for a `GqlError`, `ApiError` or better-auth error
/// (all carry a stable `code`).
export function errorText(error: unknown): string {
	const { code, reason, limit, max, count } = (error ?? {}) as {
		code?: string;
		reason?: string;
		limit?: string;
		max?: number;
		count?: { name: string };
	};
	// A plan limit names what is full and the maximum.
	if (code === 'WC-LIM' && limit && i18n.global.te(`errors.limits.${limit}`))
		return i18n.global.t(`errors.limits.${limit}`, { max });
	// With the count that is in the way, where the caller may know it.
	const named = `errors.reasons.${reason}_NAMED`;
	if (count && i18n.global.te(named))
		return i18n.global.t(named, { name: count.name });
	if (reason && i18n.global.te(`errors.reasons.${reason}`))
		return i18n.global.t(`errors.reasons.${reason}`, {
			name: count?.name,
		});
	return code && i18n.global.te(`errors.${code}`)
		? i18n.global.t(`errors.${code}`)
		: i18n.global.t('errors.generic');
}

/// Unwraps a better-auth result: the data, or the error (which carries `code`).
export async function ok<T>(
	call: Promise<{ data: T | null; error: { code?: string } | null }>
): Promise<T> {
	const { data, error } = await call;
	if (error) throw Object.assign(new Error(error.code), { code: error.code });
	return data as T;
}
