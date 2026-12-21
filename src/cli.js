import { createMailer, MailError, publicError, validateMessage } from './mailer.js';
import { inbox, schemas } from './imap.js';

const command = process.argv[2];
if (!command || command === '--help') {
  console.log('Usage: node --env-file=.env src/cli.js verify|send|search|read|folders\nSend, search and read accept JSON on stdin.');
} else {
  let mailer;
  try {
    if (process.argv.length !== 3 || !['verify', 'send', ...Object.keys(schemas)].includes(command)) {
      throw new MailError('USAGE', 'Expected verify, send, search, read or folders. Supply JSON on stdin.');
    }
    let message = {};
    if (['send', 'search', 'read'].includes(command)) {
      if (process.stdin.isTTY) throw new MailError('INPUT_REQUIRED', 'Pipe a JSON object to stdin.');
      const chunks = [];
      let size = 0;
      for await (const chunk of process.stdin) {
        size += chunk.length;
        if (size > 4_100_000) throw new MailError('INPUT_TOO_LARGE', 'Email JSON exceeds the 4.1 MB input limit.');
        chunks.push(chunk);
      }
      try { message = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { throw new MailError('INVALID_JSON', 'Expected one valid JSON object on stdin.'); }
      if (command === 'send') message = validateMessage(message);
    }
    let result;
    if (Object.hasOwn(schemas, command)) result = await inbox(command, message);
    else {
      mailer = createMailer();
      result = command === 'verify' ? await mailer.verify() : await mailer.send(message);
    }
    console.log(JSON.stringify(result));
    if (result.status === 'partial') process.exitCode = 2;
  } catch (error) {
    console.error(JSON.stringify({ error: publicError(error) }));
    process.exitCode = 1;
  } finally {
    mailer?.close();
  }
}
