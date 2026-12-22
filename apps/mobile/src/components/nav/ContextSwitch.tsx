import { Select } from '@wirecore/wirelayer-native';
import { useFocusEffect } from 'expo-router';
import { useReducer } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t } from '../../i18n';
import { useSession } from '../../lib/auth';
import { loadContext, saveContext, type Choice } from '../../lib/context';
import { useMe } from '../../lib/me';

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

/// Privat and the organisations: segments up to three, a select from four.
/// Segments are local: WireLayer's SegmentedControl items are 32 px high, the
/// app needs 44 px touch targets (see WIRELAYER-LUECKEN.md).
export function ContextSwitch({
	choice,
	choose,
	orgs,
}: ReturnType<typeof useChoice>) {
	if (!orgs.length) return null;
	const value = choice.kind === 'personal' ? 'personal' : choice.id;
	const items = [
		{ value: 'personal', label: t('home.private') },
		...orgs.map((o) => ({ value: o.id, label: o.name })),
	];
	return items.length > 3 ? (
		<Select
			items={items}
			value={value}
			onValueChange={(v) => v && choose(v)}
			aria-label={t('spaces.context')}
			size="lg"
		/>
	) : (
		<View
			role="radiogroup"
			aria-label={t('spaces.context')}
			className="w-full flex-row gap-0.5 rounded-full border border-line-2 p-[3px]"
		>
			{items.map((item) => {
				const checked = item.value === value;
				return (
					<Pressable
						key={item.value}
						role="radio"
						aria-checked={checked}
						onPress={() => choose(item.value)}
						className={`min-h-11 flex-1 items-center justify-center rounded-full px-3 active:opacity-80 ${checked ? 'bg-primary' : ''}`}
					>
						<Text
							numberOfLines={1}
							className={`font-sans-semibold text-[13px] ${checked ? 'text-on-primary' : 'text-muted'}`}
						>
							{item.label}
						</Text>
					</Pressable>
				);
			})}
		</View>
	);
}
