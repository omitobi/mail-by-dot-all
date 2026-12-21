import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { ImapFlow } from 'imapflow';
import { inbox } from '../src/imap.js';

const env = { GMAIL_USER: 'test@example.org', GMAIL_APP_PASSWORD: 'aaaa bbbb cccc dddd' };
const ref = { uid: 42, uidValidity: '123' };

test('IMAP wire commands preserve unread state across search, read and search', {timeout: 10000}, async t => {
  const commands = [];
  let seen = false;
  const server = createServer(socket => {
    socket.write('* PREAUTH [CAPABILITY IMAP4rev1 X-GM-EXT-1] Ready\r\n');
    const lines = createInterface({ input: socket });
    lines.on('line', line => {
      const [tag, ...parts] = line.split(' ');
      const cmd = parts.join(' ');
      commands.push(cmd);
      const send = s => socket.write(s + '\r\n');
      if (/^(LIST|LSUB) /.test(cmd)) send('* LIST (\\HasNoChildren) "/" "INBOX"');
      else if (cmd === 'CAPABILITY') send('* CAPABILITY IMAP4rev1 X-GM-EXT-1');
      else if (cmd.startsWith('EXAMINE ')) {
        send('* 1 EXISTS');
        send('* OK [UIDVALIDITY 123] valid');
        return send(tag + ' OK [READ-ONLY] examined');
      } else if (cmd.startsWith('UID SEARCH ')) send(seen ? '* SEARCH' : '* SEARCH 42');
      else if (cmd.startsWith('UID FETCH ')) {
        if (cmd.includes('BODY[')) seen = true;
        const literal = s => '{' + Buffer.byteLength(s) + '}\r\n' + s;
        const fields = ['UID 42', seen ? 'FLAGS (\\Seen)' : 'FLAGS ()'];
        if (cmd.includes('BODYSTRUCTURE')) fields.push('BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 5 1)');
        if (cmd.includes('BODY.PEEK[HEADER]')) fields.push('BODY[HEADER] ' + literal('Content-Type: text/plain; charset=utf-8\r\n\r\n'));
        if (cmd.includes('BODY.PEEK[TEXT]')) fields.push('BODY[TEXT]<0> ' + literal('Hello'));
        send('* 1 FETCH (' + fields.join(' ') + ')');
      } else return send(tag + ' BAD unexpected command');
      send(tag + ' OK done');
    });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  function client(opts) {
    assert.equal(opts.host, 'imap.gmail.com');
    assert.equal(opts.secure, true);
    assert.equal(opts.port, 993);
    assert.equal(opts.auth.pass, 'aaaabbbbccccdddd');
    return new ImapFlow({ ...opts, host: '127.0.0.1', port: server.address().port,
      secure: false, doSTARTTLS: false, disableAutoEnable: true, socketTimeout: 2000 });
  }
  const search = () => inbox('search', { unread: true, from: 'test@example.org', since: '2026-01-01',
    subject: 'hello', hasAttachment: true }, env, client);
  const first = await search();
  assert.equal(first.messages[0].unread, true);
  assert.equal(first.uidValidity, '123');
  assert.equal((await inbox('read', ref, env, client)).text, 'Hello');
  assert.equal((await search()).messages[0].unread, true);
  assert.equal(commands.filter(cmd => cmd.startsWith('EXAMINE ')).length, 3);
  assert.ok(commands.some(cmd => cmd.includes('BODY.PEEK[TEXT]')));
  assert.ok(!commands.some(cmd => /\b(SELECT|STORE|EXPUNGE|MOVE|COPY|APPEND)\b|BODY\[/.test(cmd)));
  const query = commands.find(cmd => cmd.startsWith('UID SEARCH'));
  for (const word of ['UNSEEN', 'FROM', 'SUBJECT', 'SINCE', 'X-GM-RAW', 'has:attachment']) assert.ok(query.includes(word), query);
});

function fake(overrides) {
  return () => Object.assign(new EventEmitter(), {
    connect: async () => {}, close() {},
    mailboxOpen: async () => ({ readOnly: true, uidValidity: 123n }),
  }, overrides);
}

test('fails closed on writable mailboxes, stale IDs, bad filters and private errors', async () => {
  await assert.rejects(inbox('read', ref, env, fake({ mailboxOpen: async () => ({readOnly:false}) })), {code:'READ_ONLY_REQUIRED'});
  await assert.rejects(inbox('read', {...ref, uidValidity:'124'}, env, fake()), {code:'STALE_UID'});
  for (const input of [{limit:51}, {since:'2026-02-30'}, {query:'hi\r\nSTORE'}, {markSeen:true}]) {
    await assert.rejects(inbox('search', input, env, fake()), {code:'INVALID_INPUT'});
  }
  await assert.rejects(inbox('search', {}, env, fake({ search() { throw new Error('private data'); } })),
    e => e.code === 'IMAP_ERROR' && !e.message.includes('private data'));
});

test('paginates by UID and never fetches bodies in search results', async () => {
  let args;
  const result = await inbox('search', {beforeUid: 50, unread:false, limit:2, query:'filename:pdf'}, env, fake({
    search: async (...input) => { args = input; return [12, 42, 33]; },
    fetchAll: async (ids, fields) => {
      assert.equal(fields.source, undefined);
      return ids.map(uid => ({uid, flags:new Set(['\\Seen'])}));
    },
  }));
  assert.deepEqual(args, [{seen:true, uid:'1:49', gmraw:'filename:pdf'}, {uid:true}]);
  assert.deepEqual(result.messages.map(m => m.uid), [42,33]);
  assert.equal(result.nextBeforeUid, 33);
});

test('skips attachments and converts HTML-only mail to text', async () => {
  const result = await inbox('read', ref, env, fake({
    fetchOne: async () => ({uid:42, bodyStructure:{type:'multipart/mixed',childNodes:[
      {type:'text/plain',part:'1',disposition:'attachment'}, {type:'text/html',part:'2'},
    ]}}),
    download: async (id, part) => {
      assert.equal(part,'2');
      return {content:Readable.from(['<p>Hello</p><script>hidden</script>'])};
    },
  }));
  assert.equal(result.text,'Hello');
});
