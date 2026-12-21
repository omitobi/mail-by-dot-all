import { createMcpHandler } from '@modelcontextprotocol/server';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createServer } from './tools.js';
import { inbox } from './imap.js';

const scopes = ['gmail:send', 'gmail:read'];

function origin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || ![url.origin, url.origin + '/'].includes(value)) {
    throw new Error('Expected a bare HTTPS origin');
  }
  return url.origin;
}

export function remote(env, key, mailer, access = (op, input) => inbox(op, input, env)) {
  const base = origin(env.MCP_ORIGIN);
  const issuer = origin(env.OAUTH_ISSUER) + '/';
  const subject = env.OAUTH_OWNER_SUB?.trim();
  if (!subject) throw new Error('Set the OAuth owner subject');
  const audience = base + '/mcp';
  const metadata = base + '/.well-known/oauth-protected-resource/mcp';
  const keys = key ?? createRemoteJWKSet(new URL('.well-known/jwks.json', issuer));
  // Isolate tool discovery and invocation for each of the three possible grants.
  const handlers = new Map();
  return async request => {
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'].includes(path)) {
      return Response.json({ resource: audience, authorization_servers: [issuer],
        scopes_supported: scopes, bearer_methods_supported: ['header'] });
    }
    if (path !== '/mcp') return new Response(null, { status: 404 });
    const from = request.headers.get('origin');
    if (from && ![base, 'https://chatgpt.com'].includes(from)) return new Response(null, { status: 403 });
    const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    const challenge = 'Bearer resource_metadata="' + metadata + '", scope="' + scopes.join(' ') + '"';
    let claims;
    try {
      if (!token) throw new Error();
      ({ payload: claims } = await jwtVerify(token, keys, {
        issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'sub'],
      }));
    } catch {
      return new Response(null, { status: 401, headers: { 'WWW-Authenticate': challenge } });
    }
    const grants = scopes.filter(scope => typeof claims.scope === 'string' && claims.scope.split(' ').includes(scope));
    if (claims.sub !== subject || !grants.length) {
      return new Response(null, { status: 403, headers: { 'WWW-Authenticate': challenge + ', error="insufficient_scope"' } });
    }
    const id = grants.join(' ');
    if (!handlers.has(id)) handlers.set(id, createMcpHandler(() => createServer({ makeMailer: mailer, grants, access })));
    return handlers.get(id).fetch(request);
  };
}
