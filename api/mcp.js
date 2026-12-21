import { toNodeHandler } from '@modelcontextprotocol/node';
import { remote } from '../src/remote.js';

let handle;
export default async function endpoint(req, res) {
  try {
    handle ??= toNodeHandler({ fetch: remote(process.env) });
    if (req.url.split('?')[0] === '/api/mcp') req.url = '/mcp';
    await handle(req, res, req.body);
  } catch {
    if (!res.headersSent) res.statusCode = 503;
    res.end();
  }
}
