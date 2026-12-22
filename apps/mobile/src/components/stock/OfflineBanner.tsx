import { Alert } from '@wirecore/wirelayer-native';
import { t } from '../../i18n';

/// Shown while offline, with the time the shown data was loaded.
export function OfflineBanner({ updatedAt }: { updatedAt?: number }) {
	const time = updatedAt
		? new Intl.DateTimeFormat(undefined, {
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
