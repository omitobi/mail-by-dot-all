import { createMcpHandler } from '@modelcontextprotocol/server';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createServer } from './tools.js';

const scope = 'gmail:send';

function origin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || ![url.origin, url.origin + '/'].includes(value)) {
    throw new Error('Expected a bare HTTPS origin');
  }
  return url.origin;
}

export function remote(env, key, mailer) {
  const base = origin(env.MCP_ORIGIN);
  const issuer = origin(env.OAUTH_ISSUER) + '/';
  const subject = env.OAUTH_OWNER_SUB?.trim();
  if (!subject) throw new Error('Set the OAuth owner subject');
  const audience = base + '/mcp';
  const metadata = base + '/.well-known/oauth-protected-resource/mcp';
  const keys = key ?? createRemoteJWKSet(new URL('.well-known/jwks.json', issuer));
  const handler = createMcpHandler(() => createServer(mailer, scope));
  return async request => {
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'].includes(path)) {
      return Response.json({ resource: audience, authorization_servers: [issuer],
        scopes_supported: [scope], bearer_methods_supported: ['header'] });
    }
    if (path !== '/mcp') return new Response(null, { status: 404 });
    const from = request.headers.get('origin');
    if (from && ![base, 'https://chatgpt.com'].includes(from)) return new Response(null, { status: 403 });
    const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    const challenge = 'Bearer resource_metadata="' + metadata + '", scope="' + scope + '"';
    let claims;
    try {
      if (!token) throw new Error();
      ({ payload: claims } = await jwtVerify(token, keys, {
        issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'sub'],
      }));
    } catch {
      return new Response(null, { status: 401, headers: { 'WWW-Authenticate': challenge } });
    }
    if (claims.sub !== subject || typeof claims.scope !== 'string' || !claims.scope.split(' ').includes(scope)) {
      return new Response(null, { status: 403, headers: { 'WWW-Authenticate': challenge + ', error="insufficient_scope"' } });
    }
    return handler.fetch(request);
  };
}
