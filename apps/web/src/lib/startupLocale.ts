/// The instance default language applies only while nobody is signed in; a
/// signed-in user keeps the language `session.load` took from their account.
export const startupLocale = (
	status: 'anonymous' | 'needs2fa' | 'ready',
	instanceLocale: string | undefined
): 'de' | 'en' | null =>
	status !== 'ready' && (instanceLocale === 'de' || instanceLocale === 'en')
		? instanceLocale
		: null;
