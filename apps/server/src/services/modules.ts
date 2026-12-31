import type { Prisma } from '../generated/prisma/client.js';
import { env } from '../lib/env.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

/// Every module a space can switch on.
export const MODULES = [
	'expiry',
	'shopping',
	'minStock',
	'units',
	'inventory',
	'batches',
	'serials',
	'orders',
	'projects',
	'assignments',
	'valuation',
] as const;
export type Module = (typeof MODULES)[number];

type Db = Prisma.TransactionClient;

/// What `withModules` needs of a space.
export const moduleSelect = {
	modules: true,
	ownerUserId: true,
	organizationId: true,
} satisfies Prisma.SpaceSelect;

type Stored = Prisma.SpaceGetPayload<{ select: typeof moduleSelect }>;

const ownerOf = (s: Stored) =>
	s.organizationId ? `o:${s.organizationId}` : `u:${s.ownerUserId}`;

/// Replaces the stored list by the ACTIVE modules: switched on and allowed by
/// the owner's plan (`limits.modules`; no plan, no list of names, the flag off and local
/// mode allow all), `assignments` only with `serials`. `lockedModules` are those
/// the plan lacks, `pausedModules` those switched on but not active. One plan
/// query for all spaces.
export async function withModules<S extends Stored>(db: Db, spaces: S[]) {
	const plans =
		env.AUTH_MODE === 'wirecloud' && env.WIRECLOUD_PLAN_LIMITS
			? await db.planLimit.findMany({
					where: {
						ownerKey: { in: [...new Set(spaces.map(ownerOf))] },
					},
				})
			: [];
	const lists = new Map(
		plans.map((p) => [
			p.ownerKey,
			(p.limits as Record<string, unknown> | null)?.modules,
		])
	);
	return spaces.map((space) => {
		const allowed = lists.get(ownerOf(space));
		const lockedModules: string[] =
			Array.isArray(allowed) &&
			(!allowed.length || allowed.some((m) => typeof m === 'string'))
				? MODULES.filter((m) => !allowed.includes(m))
				: [];
		const stored = storedModules(space);
		const open = stored.filter((m) => !lockedModules.includes(m));
		const modules = open.filter(
			(m) => m !== 'assignments' || open.includes('serials')
		);
		return {
			...space,
			modules,
			lockedModules,
			pausedModules: stored.filter((m) => !modules.includes(m)),
		};
	});
}

const storedModules = ({ modules }: Pick<Stored, 'modules'>) =>
	Array.isArray(modules) ? (modules as string[]) : [];

/// The active modules of a space (the space must exist).
export async function activeModules(db: Db, spaceId: string) {
	const space = await db.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: moduleSelect,
	});
	const [view] = await withModules(db, [space]);
	return view!.modules;
}

/// Refuses like `assertModule`, unless the module was active at `at`: the
/// switches are recorded, of the plan only when it changed last.
export async function assertModuleAt(
	db: Db,
	spaceId: string,
	module: Module,
	at: Date
) {
	const space = await db.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: moduleSelect,
	});
	const changes = await db.auditEvent.findMany({
		where: { scope: `s:${spaceId}`, targetKind: 'space', at: { gt: at } },
		orderBy: { id: 'asc' },
		select: { before: true },
	});
	const then = changes
		.map((c) => c.before as Pick<Stored, 'modules'> | null)
		.find((b) => b?.modules);
	const [view] = await withModules(db, [{ ...space, ...then }]);
	const { modules, lockedModules } = view!;
	if (modules.includes(module)) return;
	const needed =
		module === 'assignments' ? ['serials', 'assignments'] : [module];
	const on = needed.every((m) => storedModules(then ?? space).includes(m));
	const lost =
		on &&
		lockedModules.length > 0 &&
		(await db.planLimit.count({
			where: { ownerKey: ownerOf(space), updatedAt: { gt: at } },
		}));
	if (!lost) await assertModule(db, spaceId, module);
}

/// Refuses (`VALIDATION`, reason MODULE_OFF) while the module is not active.
export async function assertModule(db: Db, spaceId: string, module: Module) {
	if (!(await activeModules(db, spaceId)).includes(module)) {
		throw new HttpError(400, ErrorCodes.VALIDATION, 'MODULE_OFF');
	}
}

/// The list to store when a client sends `wanted`. `paused` are the paused
/// modules to keep. Without it (clients that do not know them) those paused now
/// stay on, but `assignments` goes off with `serials`: the client never saw it.
export async function nextModules(
	db: Db,
	space: Stored,
	wanted: string[],
	paused?: string[] | null
) {
	const [view] = await withModules(db, [space]);
	const { modules, lockedModules, pausedModules } = view!;
	const dropsSerials =
		modules.includes('serials') && !wanted.includes('serials');
	const stored = storedModules(space);
	const kept = paused
		? stored.filter((m) => paused.includes(m))
		: pausedModules.filter((m) => m !== 'assignments' || !dropsSerials);
	const next = [...new Set([...wanted, ...kept])];
	const added = next.filter((m) => !stored.includes(m));
	if (added.some((m) => !(MODULES as readonly string[]).includes(m))) {
		throw new HttpError(400, ErrorCodes.VALIDATION);
	}
	const locked = added.find((m) => lockedModules.includes(m));
	if (locked) {
		throw new HttpError(409, ErrorCodes.WIRECLOUD_LIMIT, undefined, {
			limit: 'modules',
			module: locked,
		});
	}
	// Old data without `serials` must not block the other settings.
	const lacksSerials = (list: string[]) =>
		list.includes('assignments') && !list.includes('serials');
	if (
		(lacksSerials(next) && !lacksSerials(stored)) ||
		(added.includes('assignments') && lockedModules.includes('serials'))
	) {
		throw new HttpError(400, ErrorCodes.VALIDATION, 'NEEDS_SERIALS');
	}
	return next;
}
