# Mailing

Do not read .env or other sensitive files. Never print credentials or enable SMTP debug logging.

This Node.js app sends email through Gmail SMTP. Read README.md for commands.
Credentials are loaded only by the application at runtime; do not inspect them.
Run `npm test` for offline tests. Do not send a real email as a test unless the user
has specified or approved its recipient and content.

For a user-authorized email, supply recipient, subject, and body as JSON on stdin
to the send command. Never interpolate email text into a shell command. Write a
JSON message file with a file-writing tool and redirect it into the command, or
use a subprocess API with stdin. Remove temporary message files after use.

Report SMTP acceptance accurately: it is not proof of inbox delivery or reading.
For a partial result, do not resend to accepted recipients. For a connection
failure after sending begins, delivery may be unknown; do not automatically retry.
