import { fileURLToPath } from 'node:url';
import nunjucks from 'nunjucks';
import { sendMail } from './mailer.js';

export type Locale = 'de' | 'en';

/// The instance default is German; only `en` is another choice.
export const toLocale = (value: unknown): Locale =>
	value === 'en' ? 'en' : 'de';

export type MailKind =
	| 'email-verification'
	| 'org-invitation'
	| 'instance-invitation'
	| 'space-invitation'
	| 'password-reset'
	| 'expiry-digest'
	| 'overdue-digest'
	| 'expiry-overdue-digest';

const SUBJECTS: Record<MailKind, Record<Locale, string>> = {
	'email-verification': {
		de: 'E-Mail-Adresse bestätigen',
		en: 'Confirm your email address',
	},
	'org-invitation': {
		de: 'Einladung in eine Organisation auf WireStock',
		en: 'You are invited to an organization on WireStock',
	},
	'instance-invitation': {
		de: 'Einladung zu WireStock',
		en: 'You are invited to WireStock',
	},
	'space-invitation': {
		de: 'Ein Bereich auf WireStock wurde mit dir geteilt',
		en: 'A space on WireStock was shared with you',
	},
	'password-reset': {
		de: 'Passwort zurücksetzen',
		en: 'Reset your password',
	},
	'expiry-digest': {
		de: 'Bald ablaufende Artikel auf WireStock',
		en: 'Items expiring soon on WireStock',
	},
	'overdue-digest': {
		de: 'Überfällige Geräte auf WireStock',
		en: 'Overdue devices on WireStock',
	},
	'expiry-overdue-digest': {
		de: 'Bald ablaufende Artikel und überfällige Geräte auf WireStock',
		en: 'Items expiring soon and overdue devices on WireStock',
	},
};

// `autoescape`: links and names are data, not markup.
// Next to this file in src/ and in dist/ (the build copies the templates).
const templates = nunjucks.configure(
	fileURLToPath(new URL('../templates', import.meta.url)),
	{ autoescape: true }
);

export type MailData = {
	link: string;
	organization?: string;
	space?: string;
	inviter?: string;
	/// The digest: items per space, already formatted for the reader.
	spaces?: {
		name: string;
		link: string;
		rows: {
			product: string;
			quantity: string;
			location: string;
			expiresOn: string;
		}[];
	}[];
	/// The digest: devices overdue per space; `person` empty for the reader's own.
	devices?: {
		name: string;
		link?: string | null;
		rows: {
			product: string;
			code: string;
			person: string;
			dueOn: string;
		}[];
	}[];
};

export function renderMail(kind: MailKind, locale: Locale, data: MailData) {
	const template = kind.endsWith('digest') ? 'digest' : kind;
	return {
		// eslint-disable-next-line security/detect-object-injection -- closed unions
		subject: SUBJECTS[kind][locale],
		html: templates.render(`${template}.${locale}.njk`, data),
	};
}

export async function sendTemplatedMail(
	kind: MailKind,
	to: string,
	locale: Locale,
	data: MailData
) {
	const { subject, html } = renderMail(kind, locale, data);
	await sendMail(to, subject, html);
}

/// A failed mail is logged, not thrown: the invitation or account exists, and
/// the link can still be handed on. Only the codes: the error names recipients.
export const logMailError = (error: unknown) => {
	const { code, responseCode } = (error ?? {}) as {
		code?: unknown;
		responseCode?: unknown;
	};
	// eslint-disable-next-line no-console -- no request logger at hand here
	console.error('mail not sent', { code, responseCode });
};
