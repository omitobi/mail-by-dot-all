import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer } from './tools.js';

const readOnly = process.argv.includes('--read-only');
serveStdio(() => createServer({ readOnly }), {
  onerror: () => console.error('MCP transport error. No SMTP credentials are logged.'),
});
