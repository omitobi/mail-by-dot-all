import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

test('MCP handshake, tool discovery, validation, and safe missing-config response', { timeout: 10_000 }, async t => {
  // Deliberately pass no inherited environment and no --env-file; no Gmail connection can be made.
  const child = spawn(process.execPath, ['src/mcp.js'], { env: {}, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = createInterface({ input: child.stdout });
  const waiting = new Map();
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  lines.on('line', line => {
    const response = JSON.parse(line);
    if (response.id !== undefined) {
      waiting.get(response.id)?.(response);
      waiting.delete(response.id);
    }
  });
  t.after(() => { lines.close(); child.kill(); });
  let id = 0;
  const request = (method, params) => new Promise(resolve => {
    id++;
    waiting.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const init = await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'offline-test', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'gmail-smtp');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const list = await request('tools/list', {});
  assert.deepEqual(list.result.tools.map(tool => tool.name).sort(), ['gmail_send_email', 'gmail_verify_connection']);
  const send = list.result.tools.find(tool => tool.name === 'gmail_send_email');
  assert.equal(send.annotations.idempotentHint, false);
  assert.equal(send.inputSchema.additionalProperties, false);
  const verify = await request('tools/call', { name: 'gmail_verify_connection', arguments: {} });
  assert.equal(verify.result.isError, true);
  assert.equal(JSON.parse(verify.result.content[0].text).error.code, 'CONFIG_REQUIRED');
  const invalid = await request('tools/call', { name: 'gmail_send_email', arguments: { to: 'invalid', subject: 'Hi', text: 'Hello' } });
  assert.ok(invalid.error || invalid.result.isError);
  assert.equal(stderr, '');
});
