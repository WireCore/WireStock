import { AsyncLocalStorage } from 'node:async_hooks';
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { mcp } from '@better-auth/mcp';
import { passkey } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { bearer, organization, twoFactor } from 'better-auth/plugins';
import prisma from '../database.js';
import { orgScope } from '../services/AccessAudit.js';
import {
	CHAT_SCOPE,
	CHAT_WRITE_SCOPE,
	endChatClients,
} from '../services/ChatClientService.js';
import {
	grantInvitation,
	registrationScope,
} from '../services/InstanceService.js';
import { publicUrl } from '../services/InviteService.js';
import { ErrorCodes } from '../utils/ErrorCodes.js';
import { ssoAttempt, wirecloudSso } from '../wirecloud/provider.js';
import { env } from './env.js';
import { logMailError, sendTemplatedMail, toLocale } from './mails.js';

/// The client better-auth talks to: during a sign-up the transaction of
/// `inRegistration` (which holds the registration lock), so the role decision
/// and the account land in one commit; during a change of an organization's
/// people that of `inOrgChange`; otherwise the plain client.
const scopedClient = new Proxy(prisma, {
	get(target, property): unknown {
		const client =
			registrationScope.getStore()?.tx ??
			orgScope.getStore()?.tx ??
			target;
		const value = Reflect.get(client, property) as unknown;
		return typeof value === 'function'
			? (value as (...args: unknown[]) => unknown).bind(client)
			: value;
	},
});

/// Open while an admin asks for a reset link: `sendResetPassword` puts it here.
const resetLinks = new AsyncLocalStorage<{ link?: string }>();

const smtp = Boolean(env.SMTP_HOST);

/// The mails pick their template by the locale; the column is short.
function assertLocale(locale: unknown): void {
	if (locale !== undefined && locale !== 'de' && locale !== 'en') {
		throw new APIError('BAD_REQUEST', {
			code: ErrorCodes.VALIDATION,
			message: 'locale must be de or en',
		});
	}
}
const origin = new URL(env.PUBLIC_URL);
const wirecloud = env.AUTH_MODE === 'wirecloud';

/// Organisations, members, roles, teams and invitations are WireCloud's: in
/// `wirecloud` mode the plugin's own endpoints refuse them (its hooks, so no
/// route list to keep in sync). WireCloud's contract writes with Prisma and
/// never passes here. Read at call time: local mode is untouched.
function refuseInWireCloud(): Promise<void> {
	if (env.AUTH_MODE === 'wirecloud') {
		throw new APIError('FORBIDDEN', {
			code: ErrorCodes.FORBIDDEN,
			message: ErrorCodes.FORBIDDEN,
			reason: 'WIRECLOUD',
		});
	}
	return Promise.resolve();
}

/// "Sign out everywhere" and its kind: they end the chat clients too.
const ENDS_CHAT_CLIENTS = ['/revoke-sessions', '/revoke-other-sessions'];

/// The authorization server for chat clients. Its tokens are random strings
/// looked up on every call (`checkChatToken`), so ending one works at once and
/// there is no signing key to protect. Only the endpoints of `mcp.route.ts`
/// are reachable.
const chatClients = () => [
	mcp({
		resource: publicUrl('/mcp'),
		loginPage: '/connect-chat',
		consentPage: '/connect-chat',
		// Also with `MCP_WRITE=off`: else a client that has the right could not
		// refresh any more. The routes hide it, and it counts for nothing then.
		scopes: [CHAT_SCOPE, CHAT_WRITE_SCOPE, 'offline_access'],
		grantTypes: ['authorization_code', 'refresh_token'],
		advertisedMetadata: { token_endpoint_auth_methods_supported: ['none'] },
		disableJwtPlugin: true,
		codeExpiresIn: 300,
		accessTokenExpiresIn: 900,
		refreshTokenExpiresIn: 30 * 86_400,
		// The package's default: whoever repeats a refresh within it gets the
		// same answer again (one may get lost); later it counts as theft.
		refreshTokenReuseInterval: 30,
		// Everybody on claude.ai comes from a few addresses.
		rateLimit: {
			token: { window: 60, max: 120 },
			revoke: { window: 60, max: 120 },
		},
	}),
	// A client is known by the URL of its own description; nobody registers.
	cimd({
		fetchClientMetadataResource,
		metadataProfile: 'mcp-2026-07-28',
		originBoundFields: ['redirect_uris', 'post_logout_redirect_uris'],
		metadataStaleIfError: '24h',
		// Higher than what one account and address can cause (`chatAsk`, and
		// the token limit above), so that nobody uses it up for all.
		metadataFetchPolicy: {
			maximumFetchesPerMinute: 1200,
			maximumConcurrentFetches: 64,
		},
	}),
];

/// `wirecloud` mode: the account row keeps no ID token.
const withoutIdToken = <T extends { idToken?: string | null }>(account: T) =>
	Promise.resolve({
		data: wirecloud ? { ...account, idToken: null } : account,
	});

export const auth = betterAuth({
	secret: env.BETTER_AUTH_SECRET,
	baseURL: env.PUBLIC_URL,
	database: prismaAdapter(scopedClient, { provider: 'mysql' }),
	user: {
		additionalFields: {
			// Set by the registration rule only, never by the client.
			role: { type: 'string', required: false, input: false },
			locale: {
				type: 'string',
				required: false,
				input: true,
				defaultValue: 'de',
			},
		},
	},
	session: {
		additionalFields: {
			// Set by `createMobileSession` only; the column defaults to `web`.
			clientKind: { type: 'string', required: false, input: false },
			deviceLabel: { type: 'string', required: false, input: false },
		},
	},
	// Explicit: better-auth skips its origin check under NODE_ENV=test. The
	// prefix keeps the cookie apart from WireCloud's on the same host.
	advanced: { disableOriginCheck: false, cookiePrefix: 'wirestock' },
	// The SSO plugin fetches discovery, token and keys only from WireCloud.
	trustedOrigins: wirecloud
		? [new URL(env.WIRECLOUD_ISSUER ?? '').origin]
		: [],
	account: {
		// Never link a WireCloud account to another account by its e-mail.
		accountLinking: { disableImplicitLinking: wirecloud },
		encryptOAuthTokens: wirecloud,
	},
	hooks: {
		// The plugin has no hook for leaving an organisation.
		before: createAuthMiddleware((ctx) => {
			if (ctx.path === '/organization/leave') return refuseInWireCloud();
			return Promise.resolve();
		}),
		after: createAuthMiddleware(async (ctx) => {
			const userId = ctx.context.session?.user.id;
			const body = ctx.body as { revokeOtherSessions?: unknown } | null;
			if (
				userId &&
				!(ctx.context.returned instanceof Error) &&
				(ENDS_CHAT_CLIENTS.includes(ctx.path) ||
					(ctx.path === '/change-password' &&
						body?.revokeOtherSessions === true))
			) {
				await endChatClients(prisma, [userId]);
			}
		}),
	},
	databaseHooks: {
		// The ID token (with the contract and the e-mail) is read in the
		// callback and never kept; better-auth stores it unencrypted.
		account: {
			create: { before: (account) => withoutIdToken(account) },
			update: { before: (account) => withoutIdToken(account) },
		},
		user: {
			update: {
				before: (data) => {
					assertLocale((data as { locale?: unknown }).locale);
					return Promise.resolve({ data });
				},
			},
			create: {
				// Fail-closed guard: only the address `inRegistration` decided
				// on gets an account (in `wirecloud` mode only the SSO
				// callback); nothing else may create one.
				before: (user) => {
					if (wirecloud) {
						if (!ssoAttempt.getStore()) {
							throw new APIError('FORBIDDEN', {
								code: ErrorCodes.REGISTRATION_CLOSED,
								message: ErrorCodes.REGISTRATION_CLOSED,
							});
						}
						// An OIDC `locale` claim may come along: only de or en.
						const locale = (user as { locale?: unknown }).locale;
						return Promise.resolve({
							data: { ...user, locale: toLocale(locale) },
						});
					}
					const scope = registrationScope.getStore();
					if (
						!scope?.decision ||
						scope.decision.email !== user.email.toLowerCase()
					) {
						throw new APIError('FORBIDDEN', {
							code: ErrorCodes.REGISTRATION_CLOSED,
							message: ErrorCodes.REGISTRATION_CLOSED,
						});
					}
					const locale = (user as { locale?: unknown }).locale;
					assertLocale(locale);
					scope.created = true;
					return Promise.resolve({
						data: {
							...user,
							role: scope.decision.role,
							locale: toLocale(locale),
						},
					});
				},
				// Still inside `inRegistration`: a failure here undoes the sign-up.
				after: async (user) => {
					const attempt = ssoAttempt.getStore();
					if (attempt) attempt.userId = user.id;
					await grantInvitation(user.id);
				},
			},
		},
		session: {
			create: {
				// An `mfa_required` sign-in removes exactly this session.
				after: (session) => {
					const attempt = ssoAttempt.getStore();
					if (attempt) attempt.sessionId = session.id;
					return Promise.resolve();
				},
			},
		},
	},
	emailAndPassword: {
		enabled: !wirecloud,
		// Without SMTP nobody can confirm an address (D40).
		requireEmailVerification: smtp,
		revokeSessionsOnPasswordReset: true,
		onPasswordReset: ({ user }) => endChatClients(prisma, [user.id]),
		resetPasswordTokenExpiresIn: 3600,
		// For the admin's link (`createResetLink`) and, with SMTP, the mail.
		sendResetPassword: async ({ user, token }) => {
			const link = publicUrl(`/reset-password?token=${token}`);
			const scope = resetLinks.getStore();
			if (scope) scope.link = link;
			if (!smtp) return;
			const sending = sendTemplatedMail(
				'password-reset',
				user.email,
				toLocale((user as { locale?: unknown }).locale),
				{ link }
			);
			// `logMailError` keeps the recipient out of the log. Self-service
			// does not wait: the answer's timing would reveal the account.
			const sent = sending.catch(logMailError);
			// The admin's link waits for its mail.
			if (scope) await sent;
		},
	},
	emailVerification: {
		sendOnSignUp: smtp,
		// Not awaited: the sign-up holds the registration lock, a slow mail
		// server must neither delay nor fail it.
		sendVerificationEmail: ({ user, url }) => {
			sendTemplatedMail(
				'email-verification',
				user.email,
				toLocale((user as { locale?: unknown }).locale),
				{ link: url }
			).catch(logMailError);
			return Promise.resolve();
		},
	},
	plugins: [
		// Only the signed token from `set-auth-token` is accepted.
		bearer({ requireSignature: true }),
		twoFactor({ issuer: 'WireStock' }),
		organization({
			teams: { enabled: true },
			organizationHooks: {
				beforeCreateOrganization: refuseInWireCloud,
				beforeUpdateOrganization: refuseInWireCloud,
				beforeAddMember: refuseInWireCloud,
				beforeRemoveMember: refuseInWireCloud,
				beforeUpdateMemberRole: refuseInWireCloud,
				beforeCreateInvitation: refuseInWireCloud,
				beforeAcceptInvitation: refuseInWireCloud,
				beforeCancelInvitation: refuseInWireCloud,
				beforeRejectInvitation: refuseInWireCloud,
				beforeCreateTeam: refuseInWireCloud,
				beforeUpdateTeam: refuseInWireCloud,
				beforeDeleteTeam: refuseInWireCloud,
				beforeAddTeamMember: refuseInWireCloud,
				beforeRemoveTeamMember: refuseInWireCloud,
				// The DB restricts it too; this gives the stable code.
				beforeDeleteOrganization: async ({ organization }) => {
					await refuseInWireCloud();
					const spaces = await prisma.space.count({
						where: { organizationId: organization.id },
					});
					if (spaces > 0) {
						throw new APIError('FORBIDDEN', {
							code: ErrorCodes.FORBIDDEN,
							message:
								'Delete or move the spaces of this organization first',
						});
					}
					// The catalog would block the delete (Restrict) after
					// better-auth already removed the members, without a transaction.
					// shortcut: the S3 objects of the files stay, until a cleanup job removes orphans.
					await prisma.$transaction([
						prisma.product.deleteMany({
							where: { organizationId: organization.id },
						}),
						prisma.supplier.deleteMany({
							where: { organizationId: organization.id },
						}),
						prisma.customFieldDefinition.deleteMany({
							where: { organizationId: organization.id },
						}),
						prisma.project.deleteMany({
							where: { organizationId: organization.id },
						}),
						prisma.file.deleteMany({
							where: { ownerKey: `o:${organization.id}` },
						}),
						prisma.auditEvent.deleteMany({
							where: { scope: `o:${organization.id}` },
						}),
						prisma.orderCounter.deleteMany({
							where: { ownerKey: `o:${organization.id}` },
						}),
					]);
				},
			},
			// Without SMTP nothing is sent: the web app shows the link to copy.
			sendInvitationEmail: async ({
				id,
				email,
				organization,
				inviter,
			}) => {
				if (!smtp) return;
				const invitee = await prisma.user.findUnique({
					where: { email },
					select: { locale: true },
				});
				await sendTemplatedMail(
					'org-invitation',
					email,
					toLocale(
						invitee?.locale ??
							(inviter.user as { locale?: unknown }).locale
					),
					{
						link: publicUrl(`/org-invite/${id}`),
						organization: organization.name,
						inviter: inviter.user.name,
					}
				).catch(logMailError);
			},
		}),
		// Passkeys are a local sign-in: in `wirecloud` mode WireCloud signs in.
		...(wirecloud
			? [wirecloudSso()]
			: [
					passkey({
						rpID: origin.hostname,
						rpName: 'WireStock',
						origin: origin.origin,
					}),
				]),
		...(env.MCP ? chatClients() : []),
	],
});

/// The session of a request (cookie or bearer). A cookie request does not
/// extend it: its Set-Cookie would be lost here, so only the web app's own
/// get-session extends a cookie session (and its cookie). Bearer sessions
/// (the app) extend here.
export function sessionOf(headers: Headers) {
	return auth.api.getSession({
		headers,
		query: { disableRefresh: !headers.has('authorization') },
	});
}

/// A password reset link for the account with `email`, valid for one hour
/// (`resetPasswordTokenExpiresIn`); mailed as well with SMTP.
export async function createResetLink(email: string): Promise<string> {
	const scope: { link?: string } = {};
	await resetLinks.run(scope, () =>
		auth.api.requestPasswordReset({
			body: { email, redirectTo: publicUrl('/reset-password') },
		})
	);
	if (!scope.link) throw new Error('better-auth produced no reset link');
	return scope.link;
}
