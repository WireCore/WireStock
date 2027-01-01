import { ClipboardList, Hammer, type LucideIcon } from 'lucide-react-native';
import { t, type TextKey } from '../i18n';
import { useOpenCounts } from './counts';
import { useProjects } from './projects';

/// A page of a module under „Mehr“.
export type MoreEntry = {
	module: string;
	label: TextKey;
	icon: LucideIcon;
	/// Opened with the `spaceId`.
	pathname: '/counts' | '/projects';
	/// A hook: the short state below the name, undefined while nothing is to be
	/// told or known.
	useStatus: (spaceId: string) => string | undefined;
};

/// The pages in their order. A module gets its entry here together with its
/// page, and nowhere else.
export const MORE: readonly MoreEntry[] = [
	{
		module: 'inventory',
		label: 'count.title',
		icon: ClipboardList,
		pathname: '/counts',
		useStatus: (spaceId) => {
			const open = useOpenCounts(spaceId).data;
			if (!open) return undefined;
			if (!open.length) return t('count.none');
			const running = open.filter((c) => c.status === 'running').length;
			if (!running) return t('count.submitted');
			return running === 1
				? t('more.running')
				: t('more.runningMany', { count: String(running) });
		},
	},
	{
		module: 'projects',
		label: 'project.title',
		icon: Hammer,
		pathname: '/projects',
		useStatus: (spaceId) => {
			const running = useProjects(spaceId).data?.filter(
				(p) => p.status === 'running'
			).length;
			if (running === undefined) return undefined;
			if (!running) return t('project.none');
			return running === 1
				? t('more.running')
				: t('more.runningMany', { count: String(running) });
		},
	},
];

/// Whether a module is switched off in a space; not while that is not known.
/// Pages ask through `ModulePage`.
export const isOff = (
	space: { modules: string[] } | null | undefined,
	module: string
) => !!space && !space.modules.includes(module);

/// What „Mehr“ lists in a space; without any the tab is not shown. A private
/// space with stock counts alone looks as it always did: they are opened from
/// the stock.
export function moreEntries(
	space: { mode: string; modules: string[] } | null | undefined
): MoreEntry[] {
	const entries = MORE.filter((e) => space?.modules.includes(e.module));
	return space?.mode === 'household' &&
		entries.every((e) => e.module === 'inventory')
		? []
		: entries;
}
