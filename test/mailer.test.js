import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import nodemailer from 'nodemailer';
import { createMailer, readConfig, validateMessage, publicError } from '../src/mailer.js';

const config = { GMAIL_USER: 'sender@example.com', GMAIL_APP_PASSWORD: 'aaaa bbbb cccc dddd' };
const message = { to: 'recipient@example.com', subject: 'Hello', text: 'Hello from a test.' };

test('requires configuration and accepts Google app password spacing', () => {
  assert.throws(() => readConfig({}), { code: 'CONFIG_REQUIRED' });
  assert.equal(readConfig(config).pass, 'aaaabbbbccccdddd');
  assert.throws(() => readConfig({ ...config, GMAIL_SMTP_PORT: '25' }), { code: 'INVALID_CONFIG' });
});

test('requires encrypted SMTP and does not let payload choose sender or read files', async () => {
  for (const port of ['465', '587']) {
    let options, sent;
    const mailer = createMailer({ ...config, GMAIL_SMTP_PORT: port }, opts => {
      options = opts;
      return { sendMail: async mail => {
        sent = mail;
        return { accepted: [message.to], rejected: [], messageId: '<test@example.com>' };
      }, close() {} };
    });
    const result = await mailer.send(message);
    assert.equal(options.host, 'smtp.gmail.com');
    assert.equal(options.secure, port === '465');
    assert.equal(options.requireTLS, true);
    assert.equal(options.tls.rejectUnauthorized, true);
    assert.equal(options.disableFileAccess, true);
    assert.equal(options.disableUrlAccess, true);
    assert.equal(options.logger, false);
    assert.equal(sent.from.address, config.GMAIL_USER);
    assert.equal(result.status, 'accepted');
    for (const extra of [{ from: 'attacker@example.com' }, { attachments: [{ path: '/private/file' }] }, { text: { path: '/private/file' } }]) {
      await assert.rejects(mailer.send({ ...message, ...extra }), { code: 'INVALID_MESSAGE' });
    }
  }
});

test('rejects invalid recipient, header injection, empty body, and too many recipients', () => {
  for (const changes of [
    { to: 'invalid' }, { to: 'a@example.com\r\nBcc: other@example.com' },
    { subject: 'Hello\r\nBcc: other@example.com' }, { text: '' },
    { cc: Array(50).fill('a@example.com') }, { replyTo: 'invalid' },
  ]) assert.throws(() => validateMessage({ ...message, ...changes }), { code: 'INVALID_MESSAGE' });
});

test('verify authenticates without invoking send', async () => {
  let verifications = 0;
  const mailer = createMailer(config, () => ({
    verify: async () => { verifications++; },
    sendMail: () => assert.fail('verify must not send email'), close() {},
  }));
  assert.equal((await mailer.verify()).status, 'connected');
  assert.equal(verifications, 1);
});

test('reports partial acceptance and rejects zero acceptance', async () => {
  const result = { accepted: [message.to], rejected: ['other@example.com'], messageId: 'test' };
  const mailer = createMailer(config, () => ({ sendMail: async () => result, close() {} }));
  assert.equal((await mailer.send(message)).status, 'partial');
  result.accepted = [];
  await assert.rejects(mailer.send(message), { code: 'NO_RECIPIENTS_ACCEPTED' });
});

test('sanitizes SMTP errors without leaking authentication details or retrying', async () => {
  let attempts = 0;
  const error = Object.assign(new Error('private password and SMTP transcript'), { code: 'EAUTH' });
  const mailer = createMailer(config, () => ({ sendMail: async () => { attempts++; throw error; }, close() {} }));
  await assert.rejects(mailer.send(message));
  assert.equal(attempts, 1);
  assert.equal(publicError(error).code, 'SMTP_AUTH_FAILED');
  assert.doesNotMatch(JSON.stringify(publicError(error)), /private password/);
  assert.match(publicError(new Error('private response')).message, /delivery may be unknown/);
});

test('Nodemailer composes MIME with text, HTML, and a private Bcc envelope offline', async () => {
  // The built-in stream transport intentionally preserves Bcc headers. Build
  // MIME without that override, as the SMTP transport does, but never connect.
  const transport = nodemailer.createTransport({
    name: 'offline-mime', version: '1',
    send(mail, callback) {
      mail.message.build((error, buffer) => callback(error, {
        message: buffer, envelope: mail.message.getEnvelope(),
      }));
    },
  });
  const result = await transport.sendMail({
    ...message, from: config.GMAIL_USER, bcc: 'hidden@example.com', html: '<p>Hello</p>',
    disableFileAccess: true, disableUrlAccess: true,
  });
  assert.deepEqual(result.envelope.to, [message.to, 'hidden@example.com']);
  const mime = result.message.toString();
  assert.match(mime, /multipart\/alternative/);
  assert.doesNotMatch(mime, /^Bcc:/m);
  assert.match(mime, /Hello from a test/);
});

test('CLI validates JSON and fails cleanly with no credentials, without loading .env', () => {
  for (const [command, input, code] of [
    ['send', '{invalid private data', 'INVALID_JSON'],
    ['send', JSON.stringify(message), 'CONFIG_REQUIRED'],
    ['verify', '', 'CONFIG_REQUIRED'],
    ['unknown', '', 'USAGE'],
  ]) {
    const result = spawnSync(process.execPath, ['src/cli.js', command], { input, encoding: 'utf8', env: {} });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(JSON.parse(result.stderr).error.code, code);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /private data/);
  }
});

test('setup refuses non-interactive credential entry', () => {
  const result = spawnSync(process.execPath, ['src/setup.js'], { input: '', encoding: 'utf8', env: {} });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /interactive terminal/);
});
