/// Browser and system of a user agent, e.g. { browser: 'Firefox', system:
/// 'Windows', phone: false }; phone for Android and iOS; null for what it does
/// not know (the label is shown as is).
export function readUserAgent(
	userAgent: string
): { browser: string; system?: string; phone: boolean } | null {
	// Order matters: Edge and Opera also say Chrome, Chrome also says Safari,
	// Android also says Linux, iOS also says Mac OS X.
	const browser = (
		[
			[/Edg(e|A|iOS)?\//, 'Edge'],
			[/OPR\/|Opera/, 'Opera'],
			[/Firefox\/|FxiOS\//, 'Firefox'],
			[/Chrome\/|CriOS\//, 'Chrome'],
			[/Safari\//, 'Safari'],
		] as const
	).find(([pattern]) => pattern.test(userAgent))?.[1];
	if (!browser) return null;
	const system = (
		[
			[/Windows/, 'Windows'],
			[/Android/, 'Android'],
			[/iPhone|iPad|iPod/, 'iOS'],
			[/Mac OS X|Macintosh/, 'macOS'],
			[/CrOS/, 'ChromeOS'],
			[/Linux/, 'Linux'],
		] as const
	).find(([pattern]) => pattern.test(userAgent))?.[1];
	return { browser, system, phone: system === 'Android' || system === 'iOS' };
}
