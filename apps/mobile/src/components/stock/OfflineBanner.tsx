import { Alert } from '@wirecore/wirelayer-native';
import { t, useLocale } from '../../i18n';

/// Shown while offline, with the time the shown data was loaded ("heute,
/// 18:42" on the same day).
export function OfflineBanner({ updatedAt }: { updatedAt?: number }) {
	const locale = useLocale();
	const today =
		!!updatedAt &&
		new Date(updatedAt).toDateString() === new Date().toDateString();
	const time = updatedAt
		? today
			? `${t('net.today')}, ${new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(updatedAt)}`
			: new Intl.DateTimeFormat(locale, {
					dateStyle: 'short',
					timeStyle: 'short',
				}).format(updatedAt)
		: null;
	return (
		<Alert status="warn" title={t('net.offline')}>
			{time ? t('net.asOf', { time }) : t('net.offlineText')}
		</Alert>
	);
}
