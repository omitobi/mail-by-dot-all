import { createMailer, MailError, publicError, validateMessage } from './mailer.js';

const command = process.argv[2];
if (!command || command === '--help') {
  console.log('Usage: node --env-file=.env src/cli.js verify|send\nSend reads a JSON email object from stdin. Verify sends no email.');
} else {
  let mailer;
  try {
    if (process.argv.length !== 3 || !['verify', 'send'].includes(command)) {
      throw new MailError('USAGE', 'Expected verify or send. Send accepts JSON on stdin, not command-line arguments.');
    }
    let message;
    if (command === 'send') {
      if (process.stdin.isTTY) throw new MailError('INPUT_REQUIRED', 'Pipe a JSON email object to stdin.');
      const chunks = [];
      let size = 0;
      for await (const chunk of process.stdin) {
        size += chunk.length;
        if (size > 4_100_000) throw new MailError('INPUT_TOO_LARGE', 'Email JSON exceeds the 4.1 MB input limit.');
        chunks.push(chunk);
      }
      try { message = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { throw new MailError('INVALID_JSON', 'Send requires one valid JSON email object on stdin.'); }
      message = validateMessage(message);
    }
    mailer = createMailer();
    const result = command === 'verify' ? await mailer.verify() : await mailer.send(message);
    console.log(JSON.stringify(result));
    if (result.status === 'partial') process.exitCode = 2;
  } catch (error) {
    console.error(JSON.stringify({ error: publicError(error) }));
    process.exitCode = 1;
  } finally {
    mailer?.close();
  }
}
