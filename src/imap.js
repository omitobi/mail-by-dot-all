import { ImapFlow } from 'imapflow';
import { convert } from 'html-to-text';
import { z } from 'zod';
import { MailError, readConfig } from './mailer.js';

const term = z.string().min(1).max(1024).regex(/^[^\x00-\x1f\x7f]+$/);
const folder = term.default('INBOX');
const uid = z.int().positive().max(4294967295);
const metadata = { uid: true, flags: true, envelope: true, internalDate: true };
const byUid = { uid: true };

export const schemas = {
  folders: z.strictObject({}),
  search: z.strictObject({
    folder, from: term.optional(), to: term.optional(), subject: term.optional(),
    text: term.optional(), unread: z.boolean().optional(), flagged: z.boolean().optional(),
    since: z.iso.date().optional().describe('Inclusive received date, YYYY-MM-DD'),
    before: z.iso.date().optional().describe('Exclusive received date, YYYY-MM-DD'),
    query: term.optional().describe('Gmail search syntax within this folder'),
    hasAttachment: z.boolean().optional(),
    beforeUid: uid.optional().describe('Use nextBeforeUid from the previous page'),
    limit: z.int().min(1).max(50).default(10),
  }).refine(v => !v.since || !v.before || v.since < v.before),
  read: z.strictObject({ folder, uid, uidValidity: z.string().regex(/^[1-9]\d{0,9}$/)
    .describe('Copy uidValidity from the search result for this folder') }),
};

function criteria({ query, unread, hasAttachment, beforeUid, folder, limit, ...filters }) {
  if (unread !== undefined) filters.seen = !unread;
  if (beforeUid > 1) filters.uid = '1:' + (beforeUid - 1);
  if (query) filters.gmraw = query;
  if (hasAttachment !== undefined) {
    const attachment = { gmraw: 'has:attachment' };
    if (!hasAttachment) filters.not = attachment;
    else if (query) filters.gmraw = '(' + query + ') has:attachment';
    else filters.gmraw = attachment.gmraw;
  }
  return Object.keys(filters).length ? filters : { all: true };
}

function summary(message) {
  const { from, to, subject, messageId } = message.envelope ?? {};
  return { uid: message.uid, from, to, subject, messageId, received: message.internalDate,
    unread: message.flags ? !message.flags.has('\\Seen') : null };
}

function bodyPart(node) {
  if (!node || node.disposition === 'attachment' || node.dispositionParameters?.filename ||
      node.parameters?.name) return;
  if (['text/plain', 'text/html'].includes(node.type)) return node;
  if (!node.type.startsWith('multipart/')) return;
  const parts = (node.childNodes ?? []).map(bodyPart).filter(Boolean);
  return parts.find(p => p.type === 'text/plain') ?? parts[0];
}

async function read(client, id) {
  const message = await client.fetchOne(id, { ...metadata, bodyStructure: true }, byUid);
  if (!message || message.uid !== id) throw new MailError('NOT_FOUND', 'Message unavailable. Search again.');
  const part = bodyPart(message.bodyStructure);
  if (!part) return { ...summary(message), text: '', bodyAvailable: false };
  // ImapFlow fetches MIME sections with BODY.PEEK and decodes the transfer encoding and charset.
  const maxBytes = 256 * 1024;
  const { content } = await client.download(id, part.part || 'TEXT', { uid: true, maxBytes: maxBytes + 1 });
  if (!content) throw new MailError('NOT_FOUND', 'Message body unavailable. Search again.');
  const chunks = [];
  for await (const chunk of content) chunks.push(Buffer.from(chunk));
  const bytes = Buffer.concat(chunks);
  let text = bytes.subarray(0, maxBytes).toString('utf8');
  if (part.type === 'text/html') text = convert(text, { wordwrap: false,
    selectors: [{ selector: 'img', format: 'skip' }] });
  return { ...summary(message), bodyAvailable: true, text: text.slice(0, 50000),
    truncated: bytes.length > maxBytes || text.length > 50000 };
}

export async function inbox(operation, input, env = process.env, makeClient = opts => new ImapFlow(opts)) {
  const parsed = schemas[operation].safeParse(input);
  if (!parsed.success) throw new MailError('INVALID_INPUT', 'Invalid mailbox request. Check filters, dates, folder, UID and UID validity.');
  const params = parsed.data;
  const { user, pass } = readConfig(env);
  const client = makeClient({ host: 'imap.gmail.com', port: 993, secure: true,
    auth: { user, pass }, tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    logger: false, disableAutoIdle: true, connectionTimeout: 15000, socketTimeout: 30000 });
  client.on('error', () => client.close());
  try {
    await client.connect();
    if (operation === 'folders') {
      const folders = await client.list();
      return { folders: folders.filter(f => !f.flags.has('\\Noselect')).map(f => ({
        folder: f.path, specialUse: f.specialUse || undefined,
      })) };
    }
    const box = await client.mailboxOpen(params.folder, { readOnly: true });
    if (!box?.readOnly || !box.uidValidity) throw new MailError('READ_ONLY_REQUIRED', 'Cannot confirm read-only access.');
    const ref = { folder: params.folder, uidValidity: String(box.uidValidity) };
    if (operation === 'read') {
      if (params.uidValidity !== ref.uidValidity) throw new MailError('STALE_UID', 'Folder identifiers changed. Search again.');
      return { ...ref, ...await read(client, params.uid) };
    }
    const ids = params.beforeUid === 1 ? [] : await client.search(criteria(params), byUid);
    if (!Array.isArray(ids)) throw new Error();
    const page = ids.sort((a,b) => b - a).slice(0, params.limit);
    const messages = page.length ? await client.fetchAll(page, metadata, byUid) : [];
    return { ...ref, messages: messages.sort((a,b) => b.uid - a.uid).map(summary),
      nextBeforeUid: ids.length > page.length ? page.at(-1) : null };
  } catch (error) {
    if (error instanceof MailError) throw error;
    if (error.authenticationFailed) throw new MailError('IMAP_AUTH_FAILED', 'Check the Gmail app password and IMAP access.');
    throw new MailError('IMAP_ERROR', 'Could not read Gmail. Check IMAP access, connection, folder and filters.');
  } finally {
    client.close();
  }
}
