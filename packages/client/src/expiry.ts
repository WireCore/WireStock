/// The local calendar date of `now` as YYYY-MM-DD.
export function todayIso(now: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// Calendar dates as UTC days, so they never shift with the time zone.
const dayNumber = (iso: string) => Date.parse(iso.slice(0, 10)) / 86_400_000;

/// Best-before state: past (expired), within `warnDays` (soon), later (ok), none (null).
export function expiryState(
	expiresOn: string | null,
	today: string,
	warnDays: number
): 'expired' | 'soon' | 'ok' | null {
	if (!expiresOn) return null;
	const diff = dayNumber(expiresOn) - dayNumber(today);
	if (diff < 0) return 'expired';
	return diff <= warnDays ? 'soon' : 'ok';
}

/// "seit 2 Tagen abgelaufen", "heute", "morgen", "in 3 Tagen" (and English).
export function relativeDays(
	expiresOn: string,
	today: string,
	locale: 'de' | 'en'
): string {
	const diff = dayNumber(expiresOn) - dayNumber(today);
	const de = locale === 'de';
	if (diff === 0) return de ? 'heute' : 'today';
	if (diff === 1) return de ? 'morgen' : 'tomorrow';
	if (diff === -1)
		return de ? 'seit gestern abgelaufen' : 'expired yesterday';
	if (diff > 1) return de ? `in ${diff} Tagen` : `in ${diff} days`;
	return de ? `seit ${-diff} Tagen abgelaufen` : `expired ${-diff} days ago`;
}

/// App short date without any "MHD"/"abgelaufen" word: de "23.12." (this year)
/// or "30.04.27"; en "12/23" or "04/30/27".
export function formatShortExpiry(
	expiresOn: string,
	today: string,
	locale: 'de' | 'en'
): string {
	const [y, m, d] = expiresOn.slice(0, 10).split('-');
	const sameYear = y === today.slice(0, 4);
	const yy = y!.slice(2);
	if (locale === 'de') return sameYear ? `${d}.${m}.` : `${d}.${m}.${yy}`;
	return sameYear ? `${m}/${d}` : `${m}/${d}/${yy}`;
}
