import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer } from './tools.js';

serveStdio(() => createServer(), {
  onerror: () => console.error('MCP transport error. No SMTP credentials are logged.'),
});
