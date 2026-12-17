import { AsyncLocalStorage } from 'node:async_hooks';
import { passkey } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError } from 'better-auth/api';
import { bearer, organization, twoFactor } from 'better-auth/plugins';
import prisma from '../database.js';
import {
	decideRole,
	grantInvitedSpace,
	registrationScope,
} from '../services/InstanceService.js';
import { publicUrl } from '../services/InviteService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { env } from './env.js';
import { logMailError, sendTemplatedMail, toLocale } from './mails.js';

/// The client better-auth talks to: during a sign-up the transaction of
/// `inRegistration` (which holds the registration lock), otherwise the plain
/// client, so the role decision and the account land in one commit.
const scopedClient = new Proxy(prisma, {
	get(target, property): unknown {
		const client = registrationScope.getStore()?.tx ?? target;
		const value = Reflect.get(client, property) as unknown;
		return typeof value === 'function'
			? (value as (...args: unknown[]) => unknown).bind(client)
			: value;
	},
});

/// Open while an admin asks for a reset link: `sendResetPassword` puts it here.
const resetLinks = new AsyncLocalStorage<{ link?: string }>();

const smtp = Boolean(env.SMTP_HOST);
const origin = new URL(env.PUBLIC_URL);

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
	databaseHooks: {
		user: {
			create: {
				// The registration rule. Runs inside `inRegistration`; without
				// it nothing may create an account.
				before: async (user) => {
					const scope = registrationScope.getStore();
					try {
						const role = scope
							? await decideRole(scope, user.email)
							: refuse();
						return {
							data: {
								...user,
								role,
								locale: toLocale(
									(user as { locale?: unknown }).locale
								),
							},
						};
					} catch (error) {
						if (error instanceof HttpError) {
							throw new APIError('FORBIDDEN', {
								code: error.code,
								message: error.code,
							});
						}
						throw error;
					}
				},
				// Still inside `inRegistration`: a failure here undoes the sign-up.
				after: async (user) => grantInvitedSpace(user.id),
			},
		},
	},
	emailAndPassword: {
		enabled: true,
		// Without SMTP nobody can confirm an address (D40).
		requireEmailVerification: smtp,
		revokeSessionsOnPasswordReset: true,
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
			// The admin still has the link; a self-service request sees the error.
			await (scope ? sending.catch(logMailError) : sending);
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
		passkey({
			rpID: origin.hostname,
			rpName: 'WireStock',
			origin: origin.origin,
		}),
		organization({
			teams: { enabled: true },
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
						link: publicUrl(`/accept-invitation/${id}`),
						organization: organization.name,
						inviter: inviter.user.name,
					}
				).catch(logMailError);
			},
		}),
	],
});

function refuse(): never {
	throw new HttpError(403, ErrorCodes.REGISTRATION_CLOSED);
}

/// A password reset link for the account with `email`, valid for one hour
/// (better-auth's default); mailed as well with SMTP.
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
