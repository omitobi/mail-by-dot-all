import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { createMailer, messageSchema, publicError } from './mailer.js';

serveStdio(() => {
  const server = new McpServer({ name: 'gmail-smtp', version: '1.0.0' });

  async function run(operation, input) {
    let mailer;
    try {
      mailer = createMailer();
      const result = await mailer[operation](input);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: publicError(error) }) }] };
    } finally { mailer?.close(); }
  }

  server.registerTool('gmail_verify_connection', {
    description: 'Check configured Gmail SMTP authentication without sending an email. Never request credentials in chat.',
    inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, () => run('verify'));

  server.registerTool('gmail_send_email', {
    description: 'Send a real email from the configured Gmail account. Use only for user-authorized recipient and content. SMTP acceptance does not prove delivery. Never automatically retry failures or resend to accepted recipients after a partial result. Credentials are managed locally and are not tool arguments.',
    inputSchema: messageSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, input => run('send', input));

  return server;
}, { onerror: () => console.error('MCP transport error. No SMTP credentials are logged.') });
