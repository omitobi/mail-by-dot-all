import nodemailer from 'nodemailer';
import { z } from 'zod';

export class MailError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const address = z.email().max(254);
const recipients = z.union([address, z.array(address).min(1).max(50)]);
const header = z.string().trim().min(1).max(998).regex(/^[^\r\n\x00]*$/);
export const messageSchema = z.strictObject({
  to: recipients.describe('One email address or an array of addresses; no display names.'),
  cc: recipients.optional(),
  bcc: recipients.optional(),
  subject: header,
  text: z.string().min(1).max(500_000).describe('Plain-text email body.'),
  html: z.string().min(1).max(500_000).optional(),
  replyTo: address.optional(),
}).refine(value => [value.to, value.cc, value.bcc].flat().filter(Boolean).length <= 50,
  { message: 'Maximum 50 recipients across to, cc, and bcc.' });

export function validateMessage(input) {
  const parsed = messageSchema.safeParse(input);
  if (!parsed.success) {
    throw new MailError('INVALID_MESSAGE',
      'Invalid email: use valid addresses (maximum 50), a single-line subject, and a nonempty text body. Only to, cc, bcc, subject, text, html, and replyTo are allowed.');
  }
  return parsed.data;
}

export function readConfig(env = process.env) {
  const user = env.GMAIL_USER?.trim();
  const pass = env.GMAIL_APP_PASSWORD?.replace(/\s/g, '');
  const port = Number(env.GMAIL_SMTP_PORT || '465');
  const name = env.GMAIL_FROM_NAME?.trim() || '';
  if (!address.safeParse(user).success || !pass || !/^[a-zA-Z0-9]{16}$/.test(pass)) {
    throw new MailError('CONFIG_REQUIRED',
      'Set GMAIL_USER and a 16-character GMAIL_APP_PASSWORD locally with npm run setup. Do not paste credentials into chat.');
  }
  if (![465, 587].includes(port)) {
    throw new MailError('INVALID_CONFIG', 'GMAIL_SMTP_PORT must be 465 or 587.');
  }
  if (name.length > 200 || /[\r\n\x00]/.test(name)) {
    throw new MailError('INVALID_CONFIG', 'GMAIL_FROM_NAME must be a single line of at most 200 characters.');
  }
  return { user, pass, port, name };
}

export function publicError(error) {
  if (error instanceof MailError) return { code: error.code, message: error.message };
  if (error?.code === 'EAUTH') {
    return { code: 'SMTP_AUTH_FAILED', message: 'Gmail authentication failed. Check your email, app password, and 2-Step Verification.' };
  }
  if (error?.code === 'EENVELOPE') {
    return { code: 'RECIPIENTS_REJECTED', message: 'Gmail rejected the sender or recipients; no recipients were accepted for this message.' };
  }
  return {
    code: 'SMTP_ERROR',
    message: 'The SMTP operation failed. If this was a send, delivery may be unknown. Check Gmail Sent before retrying; do not retry automatically.',
  };
}

export function createMailer(env = process.env, transportFactory = nodemailer.createTransport) {
  const config = readConfig(env);
  const transport = transportFactory({
    host: 'smtp.gmail.com',
    port: config.port,
    secure: config.port === 465,
    requireTLS: true,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
    debug: false,
  });
  return {
    async verify() {
      await transport.verify();
      return { status: 'connected', message: 'Gmail SMTP authentication succeeded. No email was sent.' };
    },
    async send(input) {
      const message = validateMessage(input);
      const result = await transport.sendMail({
        ...message,
        from: { name: config.name, address: config.user },
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      const accepted = result.accepted || [];
      const rejected = result.rejected || [];
      if (!accepted.length) {
        throw new MailError('NO_RECIPIENTS_ACCEPTED', 'Gmail did not accept any recipients.');
      }
      return {
        status: rejected.length ? 'partial' : 'accepted',
        messageId: result.messageId,
        accepted,
        rejected,
        message: 'SMTP acceptance is not proof of inbox delivery or reading. Do not resend to accepted recipients.',
      };
    },
    close() { transport.close(); },
  };
}
