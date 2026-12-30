import { useFocusEffect } from 'expo-router';
import { useReducer } from 'react';
import { t } from '../../i18n';
import { useSession } from '../../lib/auth';
import { loadContext, saveContext, type Choice } from '../../lib/context';
import { useMe } from '../../lib/me';
import { Segments } from '../ui/Segments';

/// The saved context of the account (Privat or an organisation); read again
/// on focus, so the list and the picker show the same one.
export function useChoice() {
	const account = useSession()?.account ?? null;
	const orgs = useMe().data?.organizations.map((m) => m.organization) ?? [];
	const [, refresh] = useReducer((n: number) => n + 1, 0);
	// The dispatch is stable, so it serves as the memoized effect.
	useFocusEffect(refresh);
	const choice: Choice = account
		? loadContext(
				account,
				orgs.map((o) => o.id)
			)
		: { kind: 'personal' };
	function choose(value: string) {
		if (!account) return;
		saveContext(
			account,
			value === 'personal'
				? { kind: 'personal' }
				: { kind: 'organization', id: value }
		);
		refresh();
	}
	return { choice, choose, orgs };
}

/// Privat and the organisations.
export function ContextSwitch({
	choice,
	choose,
	orgs,
}: ReturnType<typeof useChoice>) {
	if (!orgs.length) return null;
	return (
		<Segments
			items={[
				{ value: 'personal', label: t('home.private') },
				...orgs.map((o) => ({ value: o.id, label: o.name })),
			]}
			value={choice.kind === 'personal' ? 'personal' : choice.id}
			onChange={choose}
			label={t('spaces.context')}
		/>
	);
}
