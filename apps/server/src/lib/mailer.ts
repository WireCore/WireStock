import nodemailer, { type Transporter } from 'nodemailer';
import { env } from './env.js';

let transport: Transporter | undefined;

/// Sends one mail through `SMTP_*`. Only called when `SMTP_HOST` is set.
export async function sendMail(to: string, subject: string, html: string) {
	transport ??= nodemailer.createTransport({
		host: env.SMTP_HOST,
		port: Number(env.SMTP_PORT ?? 587),
		secure: env.SMTP_PORT === '465',
		auth: env.SMTP_USER
			? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }
			: undefined,
		// nodemailer waits minutes by default; a dead host must not hang a request.
		connectionTimeout: 10_000,
		greetingTimeout: 10_000,
		socketTimeout: 10_000,
	});
	await transport.sendMail({
		from: env.SMTP_FROM ?? 'WireStock <noreply@localhost>',
		to,
		subject,
		html,
	});
}
