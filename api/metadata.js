import endpoint from './mcp.js';

export default function metadata(req, res) {
  req.url = '/.well-known/oauth-protected-resource/mcp';
  return endpoint(req, res);
}
