import { Alert } from '@wirecore/wirelayer-native';
import { t, useLocale } from '../../i18n';
import { loadedAt } from '../../lib/stock';

/// Shown while offline, with the time the shown data was loaded.
export function OfflineBanner({ updatedAt }: { updatedAt?: number }) {
	const locale = useLocale();
	return (
		<Alert status="warn" title={t('net.offline')}>
			{updatedAt
				? t('net.asOf', { time: loadedAt(updatedAt, locale) })
				: t('net.offlineText')}
		</Alert>
	);
}
