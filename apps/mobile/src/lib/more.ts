import {
	ClipboardList,
	Hammer,
	HandHelping,
	type LucideIcon,
} from 'lucide-react-native';
import { t, type TextKey } from '../i18n';
import { useOpenCounts } from './counts';
import { overdueDays, useAssignments } from './devices';
import { useProjects } from './projects';
import { useSpace } from './spaces';

/// A page of a module under „Mehr“.
export type MoreEntry = {
	module: string;
	label: TextKey;
	icon: LucideIcon;
	/// Opened with the `spaceId`.
	pathname: '/counts' | '/projects' | '/assignments';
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
	{
		module: 'assignments',
		label: 'out.title',
		icon: HandHelping,
		pathname: '/assignments',
		useStatus: (spaceId) => {
			const out = useAssignments(spaceId).data;
			const timeZone = useSpace(spaceId).data?.timezone;
			if (!out) return undefined;
			if (!out.length) return t('out.none');
			const overdue = out.filter(
				(a) => overdueDays(a.dueOn, timeZone) > 0
			).length;
			return overdue
				? t('out.overdue', { count: String(overdue) })
				: t('out.count', { count: String(out.length) });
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
/// the stock. `out`: devices are handed out, which come back also with the module
/// off.
export function moreEntries(
	space: { mode: string; modules: string[] } | null | undefined,
	out = false
): MoreEntry[] {
	const entries = MORE.filter(
		(e) =>
			space?.modules.includes(e.module) ||
			(out && e.module === 'assignments')
	);
	return space?.mode === 'household' &&
		entries.every((e) => e.module === 'inventory')
		? []
		: entries;
}

/// `moreEntries` for screens.
export function useMoreEntries(spaceId: string): MoreEntry[] {
	const space = useSpace(spaceId).data;
	return moreEntries(space, !!useAssignments(spaceId).data?.length);
}
