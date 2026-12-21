import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { createMailer, messageSchema, publicError } from './mailer.js';

export function createServer(makeMailer = createMailer, scope) {
  const security = scope ? { securitySchemes: [{ type: 'oauth2', scopes: [scope] }] } : {};
  const server = new McpServer({ name: 'gmail-smtp', version: '1.0.0' });

  async function run(operation, input) {
    let mailer;
    try {
      mailer = makeMailer();
      const result = await mailer[operation](input);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: publicError(error) }) }] };
    } finally { mailer?.close(); }
  }

  server.registerTool('gmail_verify_connection', {
    _meta: security,
    description: 'Check configured Gmail SMTP authentication without sending an email. Never request credentials in chat.',
    inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, () => run('verify'));

  server.registerTool('gmail_send_email', {
    _meta: security,
    description: 'Send a real email from the configured Gmail account. Use only for user-authorized recipient and content. SMTP acceptance does not prove delivery. Never automatically retry failures or resend to accepted recipients after a partial result. Credentials are managed by the server and are not tool arguments.',
    inputSchema: messageSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, input => run('send', input));

  return server;
}
