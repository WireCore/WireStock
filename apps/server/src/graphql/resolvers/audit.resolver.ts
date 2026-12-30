import { fileLocale } from '../../routes/export.route.js';
import * as AuditService from '../../services/AuditService.js';
import { auditWords } from '../../services/AuditWords.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import { auditView } from '../policies/audit.policy.js';

type Page = { view: AuditService.AuditView; first: boolean };

export const auditResolvers = {
	AuditPage: {
		since: ({ view }: Page) => AuditService.auditSince(view.spaceId),
		// Grouped over the whole log: not again with every page.
		people: ({ view, first }: Page) =>
			first ? AuditService.auditPeople(view) : [],
	},
	Query: {
		auditLog: async (
			_: unknown,
			{
				spaceId,
				filter,
				cursor,
			}: {
				spaceId: string;
				filter?: AuditService.AuditFilter | null;
				cursor?: string | null;
			},
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const view = await auditView(ctx, spaceId);
			const page = await withHttpErrors(
				AuditService.auditPage(view, filter ?? {}, cursor)
			);
			return {
				view,
				first: !cursor,
				cursor: page.cursor,
				entries: page.entries.map((entry) => ({
					id: String(entry.id),
					at: entry.at,
					area: entry.area,
					personId: entry.personId,
					...auditWords(entry, fileLocale(user)),
				})),
			};
		},
	},
};
