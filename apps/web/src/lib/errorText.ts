import { i18n } from '../i18n';

/// A readable message for a `GqlError`, `ApiError` or better-auth error
/// (all carry a stable `code`).
export function errorText(error: unknown): string {
	const code = (error as { code?: string } | null)?.code;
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
