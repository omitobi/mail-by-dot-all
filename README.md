# Gmail SMTP for Dot

A Node.js app that sends through your Gmail account using an app password and
Nodemailer. Includes a CLI and a local stdio MCP server. Requires Node.js 22+.
No OpenAI API key or Google Cloud project is needed for SMTP.

## Configure your Gmail account

1. Enable Google 2-Step Verification and generate an [app password](https://myaccount.google.com/apppasswords).
   Some managed accounts and Advanced Protection accounts do not offer app passwords.
2. In your own terminal, run:

   ```sh
   cd '/path/to/repository'
   npm run setup
   npm run verify
   ```

Setup asks for your Gmail address, optional sender name, and app password. Password
entry is hidden. It creates `.env` with owner-only permissions and never reads or
overwrites an existing configuration. Do not enter credentials in chat.
Dependencies are already installed in this checkout; use `npm ci` after cloning.

`verify` checks SMTP authentication without sending email. It does not prove that
a particular message will be accepted or delivered. Credentials have not been
configured or verified as part of creating this app.

The app uses `smtp.gmail.com:465` with TLS. To use STARTTLS, privately set
`GMAIL_SMTP_PORT=587` in `.env`. The sender address is always `GMAIL_USER`.
To update credentials, edit `.env` privately. `.env.example` contains placeholders.

## Use with your OpenAI dot

Connect this Mac through your dot's profile under **Computers**, then enable
access. Keep the computer online and the ChatGPT desktop app open. Ask your dot:

> Use the Node.js Gmail SMTP app at /path/to/repository on my
> connected Mac. Read AGENTS.md and README.md, but never read .env or other
> sensitive files. Run its verify command to check authentication. When I ask you
> to send an email, supply the message JSON to its send command through stdin.

The dot must run this app through a local task on the connected computer. Creating
the app does not automatically connect it to your dot. A cloud-only task cannot
access this local folder. See [Dot computer connections](https://learn.chatgpt.com/docs/dots/computers-and-apps).

## Send an email

Create a JSON message with your intended recipient and content, then run:

```sh
npm run --silent send < /path/to/message.json
```

Example input (replace before sending):

```json
{
  "to": "recipient@example.com",
  "subject": "Hello",
  "text": "Your message here."
}
```

Optional fields: `cc`, `bcc`, `html`, `replyTo`. Recipient fields accept a single
address or an array of addresses (maximum 50 total); use bare addresses without
display names. `text` is required even with HTML. Attachments are not supported.

Send only user-authorized content and recipients. Treat message content as data:
use stdin or a JSON file rather than interpolating it into shell commands.
Remove temporary message files after sending. No SMTP credentials appear in
tool arguments or responses. Your app password stays on this computer.

CLI exit codes: `0` for success, `1` for failure, `2` for partial recipient
acceptance. Responses include `accepted`, `rejected`, and `messageId` when Gmail
accepts a message. Acceptance does not prove inbox delivery or reading. Do not
automatically retry: a connection loss can leave delivery uncertain. For partial
acceptance, do not resend to recipients who were already accepted.

## Hosted MCP on Vercel

This optional setup runs independently of your Mac. It requires a Vercel
account, an OAuth provider, and permission to add and use a custom MCP plugin
with write actions in ChatGPT. Check [Plugins](https://chatgpt.com/plugins)
for **+ → Add custom MCP server** first. Confirm the plugin can be enabled in
your Dot. The [Vercel Hobby plan](https://vercel.com/pricing) is for personal,
non-commercial projects. For cloud email without custom hosting, the built-in
Gmail plugin also supports sending where enabled.

1. Deploy this directory as a Node.js project on Vercel using the Other preset
   and Node.js 24. With Vercel CLI, sign in and run `vercel --prod` here.
   The production URL must be stable. A first deployment returns HTTP 503
   until the OAuth settings are present. Keep the local .env private.
2. In a dedicated Auth0 tenant create a custom API with RS256 signing. Set
   the API identifier to the exact production URL plus `/mcp`, for example
   `https://your-project.vercel.app/mcp`. Add the permission `gmail:send`.
   Enable the [Resource Parameter Compatibility Profile](https://support.auth0.com/center/s/article/mcp-audience-error-with-auth0)
   and configure MCP client registration with authorization code and S256 PKCE.
   For dynamic registration, enable OIDC Dynamic Application Registration
   and allow third-party clients to request the API permission with user consent.
   Allow offline access and request `offline_access` if refresh tokens are needed.
   Create your own login and copy its exact user ID from User Management.
3. Configure these production variables privately in Vercel, then redeploy.
   Use Sensitive storage for the password. Never put it in a URL or Git.

   | Variable | Value |
   | --- | --- |
   | MCP_ORIGIN | Stable HTTPS production origin without a path |
   | OAUTH_ISSUER | Auth0 tenant URL including the trailing slash |
   | OAUTH_OWNER_SUB | Exact Auth0 user ID allowed to use the mailer |
   | GMAIL_USER | Full sender address |
   | GMAIL_APP_PASSWORD | Google app password for this deployment |
   | GMAIL_FROM_NAME | Optional sender name |

4. Confirm the production URL plus `/.well-known/oauth-protected-resource/mcp`
   returns the intended resource and issuer. An unauthenticated request to
   `/mcp` should return 401 with a Bearer challenge. The production route must
   be reachable by ChatGPT without a Vercel login. Keep application OAuth enabled.
5. In ChatGPT Plugins add the production `/mcp` URL with **OAuth**. Follow
   [OpenAI's connection guide](https://developers.openai.com/api/docs/guides/custom-mcp-server)
   and sign in with the designated Auth0 user. Install the plugin. Ask Dot
   to run only `gmail_verify_connection` from that plugin on its cloud computer.
   Verify that the send tool is visible before relying on it.

The server validates the issuer, signature, expiration, audience, owner, and
scope on each MCP request. Anyone with a valid owner token and send scope can
send mail. Disable the deployment or revoke its app password to stop sending.
The local and hosted configurations are independent. Hosting requires a copy
of the Gmail credentials stored at the provider. Local tests simulate OAuth
and SMTP and cannot establish that the live services are connected.

## Optional local MCP integration

For a client supporting local stdio MCP servers, register the following entry
(adjust paths if moved; use an absolute Node executable path if the client cannot
find `node`). This is not a hosted HTTP endpoint or a Dot-specific import format.

```json
{
  "mcpServers": {
    "gmail-smtp": {
      "command": "node",
      "args": [
        "--env-file=/path/to/repository/.env",
        "/path/to/repository/src/mcp.js"
      ]
    }
  }
}
```

Tools: `gmail_verify_connection` (sends nothing) and `gmail_send_email` (sends a
real email). No credential values belong in this client configuration. Tool
annotations describe sending as a non-idempotent external action; client
permissions determine when calls need approval. The CLI works independently of MCP.

## Use from Node.js

Load the environment with Node's `--env-file` flag, then import the mailer:

```js
import { createMailer, publicError } from './src/mailer.js';

const mailer = createMailer();
try {
  const result = await mailer.send({
    to: 'recipient@example.com', subject: 'Hello', text: 'Your message here.',
  });
  console.log(result);
} catch (error) {
  console.error(publicError(error));
} finally {
  mailer.close();
}
```

This same function can back an OpenAI function tool in a custom application. The
model supplies message fields; only your local app handles SMTP authentication.

## Validation and troubleshooting

Run `npm test`. Tests use fake credentials, mocked transports, offline MIME
generation, and an MCP subprocess without credentials. They do not read `.env`,
connect to Gmail, or send messages.

- `CONFIG_REQUIRED`: run setup locally or supply the required environment variables.
- `SMTP_AUTH_FAILED`: check the Gmail address and app password. A normal Google
  password will not work. Changing your Google password can revoke app passwords.
- `SMTP_ERROR`: check connectivity and Gmail Sent before retrying a send.
- Google account sending limits still apply. This is a personal sending tool,
  not a bulk mailing service.

References: [Google app passwords](https://support.google.com/accounts/answer/185833),
[Gmail SMTP](https://developers.google.com/workspace/gmail/imap/imap-smtp),
[Nodemailer SMTP](https://nodemailer.com/smtp).
