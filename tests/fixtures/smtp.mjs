import { once } from 'node:events';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';

function plainText(message) {
  const part = message.split(/\r\n--[^\r\n]+\r\n/).find((block) => /content-type:\s*text\/plain/i.test(block));
  if (!part) return '';
  const [head, ...text] = part.split('\r\n\r\n');
  const body = text.join('\r\n\r\n');
  if (/content-transfer-encoding:\s*base64/i.test(head)) return Buffer.from(body, 'base64').toString();
  if (!/content-transfer-encoding:\s*quoted-printable/i.test(head)) return body;
  const bytes = body
    .replace(/=\r\n/g, '')
    .replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  return Buffer.from(bytes, 'binary').toString();
}

// No relay, real addresses or credentials. Each message lives only in this test.
export async function localMailbox(t, auth, beforeAck) {
  const messages = [];
  const expected = auth && Buffer.from('\0' + auth.user + '\0' + auth.password).toString('base64');
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    let recipient, sender, lines;
    let authenticated = !auth;
    const reply = (line) => socket.write(line + '\r\n');
    reply('220 mailbox.example.test SMTP');
    createInterface({ input: socket, crlfDelay: Infinity }).on('line', async (line) => {
      if (lines) {
        if (line !== '.') return lines.push(line.replace(/^\.\./, '.'));
        const raw = lines.join('\r\n');
        const text = plainText(raw);
        const pdf = raw.split(/\r\n--[^\r\n]+\r\n/).find(block=>/^content-type:\s*application\/pdf/im.test(block));
        messages.push({ sender, recipient, text, code: text.match(/\b\d{8}\b/)?.[0],
          ...(pdf && {pdf:Buffer.from(pdf.split('\r\n\r\n')[1],'base64')}) });
        lines = sender = recipient = undefined;
        if (beforeAck) await beforeAck();
        reply('250 Stored locally');
      } else if (/^(EHLO |HELO )/i.test(line)) {
        if (auth) reply('250-mail.example.test');
        reply(auth ? '250 AUTH PLAIN' : '250 OK');
      } else if (auth && /^AUTH PLAIN /i.test(line)) {
        authenticated = line.slice('AUTH PLAIN '.length) === expected;
        reply(authenticated ? '235 Authenticated' : '535 Login failed');
      } else if (/^MAIL FROM:/i.test(line)) {
        if (!authenticated) return reply('530 Authentication required');
        sender = line.match(/<([^<>]+)>/)?.[1];
        reply('250 OK');
      } else if (/^RCPT TO:/i.test(line)) {
        recipient = line.match(/<([^<>]+@example\.test)>/i)?.[1];
        reply(recipient ? '250 OK' : '550 Invalid recipient');
      } else if (line === 'DATA' && recipient) {
        lines = [];
        reply('354 End with a period');
      } else if (line === 'QUIT') socket.end('221 Bye\r\n');
      else reply('500 Unsupported command');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  Object.assign(process.env, {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(server.address().port),
    SMTP_SECURE: 'false',
    SMTP_FROM: 'test@example.test',
    ...(auth && { SMTP_USER: auth.user, SMTP_PASS: auth.password }),
  });
  return messages;
}
