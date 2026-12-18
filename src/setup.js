import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { writeFile } from 'node:fs/promises';
import { readConfig, publicError, MailError } from './mailer.js';

// Run by the user in a private local terminal. This never reads an existing .env.
if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('Run npm run setup yourself in an interactive terminal. Do not enter credentials in chat.');
  process.exitCode = 1;
} else {
  let hidden = false;
  const output = new Writable({ write(chunk, encoding, done) {
    if (!hidden) process.stdout.write(chunk, encoding);
    done();
  } });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  const abort = new AbortController();
  rl.on('SIGINT', () => abort.abort());
  try {
    const user = await rl.question('Gmail address: ', { signal: abort.signal });
    const name = await rl.question('Sender name (optional): ', { signal: abort.signal });
    process.stdout.write('Google app password (input hidden): ');
    hidden = true;
    const pass = await rl.question('', { signal: abort.signal });
    hidden = false;
    process.stdout.write('\n');
    const config = readConfig({ GMAIL_USER: user, GMAIL_FROM_NAME: name, GMAIL_APP_PASSWORD: pass });
    if (/["'`\\]/.test(config.name)) {
      throw new MailError('INVALID_CONFIG', 'For setup, use a sender name without quotes, backslashes, or backticks. You can omit it.');
    }
    const contents = `GMAIL_USER="${config.user}"\nGMAIL_APP_PASSWORD=${config.pass}\nGMAIL_FROM_NAME="${config.name}"\nGMAIL_SMTP_PORT=465\n`;
    try {
      await writeFile(new URL('../.env', import.meta.url), contents, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code === 'EEXIST') throw new MailError('CONFIG_EXISTS', 'A .env file already exists. Edit it privately to update credentials; setup will not read or overwrite it.');
      throw new MailError('SETUP_FAILED', 'Could not save local configuration. Check folder permissions.');
    }
    console.log('Saved private local configuration. Run npm run verify to check authentication without sending an email.');
  } catch (error) {
    if (error.name === 'AbortError') console.error('\nSetup cancelled.');
    else console.error(publicError(error).message);
    process.exitCode = 1;
  } finally {
    hidden = false;
    rl.close();
  }
}
