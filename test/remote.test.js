import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { remote } from '../src/remote.js';

const { publicKey, privateKey } = await generateKeyPair('RS256');
const base = 'https://mail.example.com';
const issuer = 'https://login.example.com/';
const env = { MCP_ORIGIN: base, OAUTH_ISSUER: issuer, OAUTH_OWNER_SUB: 'owner' };
const payload = { iss: issuer, sub: 'owner', aud: base + '/mcp', scope: 'gmail:send',
  exp: Math.floor(Date.now()/1000) + 60 };
function sign(changes) {
  return new SignJWT({ ...payload, ...changes }).setProtectedHeader({ alg: 'RS256' }).sign(privateKey);
}
const message = { to: 'recipient@example.org', subject: 'Test', text: 'Offline' };
function call(token, method = 'tools/call', params = {name: 'gmail_send_email', arguments: message}) {
  return new Request(base + '/mcp', { method: 'POST', headers: {
    'content-type': 'application/json', accept: 'application/json, text/event-stream',
    ...(token ? { authorization: 'Bearer ' + token } : {}),
  }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
}

test('discovery and bearer challenge work while unauthorized callers cannot reach SMTP', async () => {
  assert.throws(() => remote({ ...env, OAUTH_OWNER_SUB: '' }));
  const handle = remote(env, publicKey, () => assert.fail('Unexpected mail access'));
  const info = await handle(new Request(base + '/.well-known/oauth-protected-resource/mcp'));
  assert.equal((await info.json()).resource, payload.aud);
  const challenge = await handle(call());
  assert.equal(challenge.status, 401);
  assert.match(challenge.headers.get('www-authenticate'), /oauth-protected-resource/);
  for (const changes of [{ exp: 1 }, { iss: 'https://other.example.com/' }, { aud: 'other' }]) {
    assert.equal((await handle(call(await sign(changes)))).status, 401);
  }
  for (const changes of [{ scope: 'other' }, { sub: 'other' }]) {
    assert.equal((await handle(call(await sign(changes)))).status, 403);
  }
  const evil = call(await sign());
  evil.headers.set('origin', 'https://other.example.com');
  assert.equal((await handle(evil)).status, 403);
});

test('owner can discover tools and submit an email once using a fake mailer', async () => {
  const calls = [];
  const handle = remote(env, publicKey, () => ({
    send: async data => { calls.push(data); return { status: 'accepted' }; }, close() {},
  }));
  const token = await sign();
  const list = await handle(call(token, 'tools/list', {}));
  assert.match(await list.text(), /gmail_send_email/);
  const response = await handle(call(token));
  assert.equal(response.status, 200);
  assert.match(await response.text(), /accepted/);
  assert.deepEqual(calls, [message]);
});

test('one hosted endpoint isolates read-only, send-only and combined grants', async () => {
  const calls = [];
  const handle = remote(env, publicKey, () => { calls.push('send'); }, async (op, input) => {
    calls.push([op, input.unread]);
    return { messages: [] };
  });
  const read = await sign({ scope: 'gmail:read' });
  const send = await sign();
  const both = await sign({ scope: 'gmail:send gmail:read' });
  const search = token => call(token, 'tools/call', {name:'gmail_search_emails', arguments:{unread:true}});
  const tools = async token => (await handle(call(token, 'tools/list', {}))).text();
  assert.match(await tools(both), /gmail_send_email/);
  assert.match(await tools(both), /gmail_search_emails/);
  assert.doesNotMatch(await tools(read), /gmail_send_email/);
  assert.doesNotMatch(await tools(send), /gmail_search_emails/);
  await (await handle(call(read))).text();
  await (await handle(search(send))).text();
  assert.deepEqual(calls, []);
  assert.match(await (await handle(search(read))).text(), /messages/);
  assert.deepEqual(calls, [['search',true]]);
});
