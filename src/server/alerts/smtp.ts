import { connect as netConnect } from 'node:net';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';

/**
 * A small SMTP client, used only for alert email.
 *
 * One plain-text message to one recipient, so this speaks the minimum of the
 * protocol: EHLO, STARTTLS when the server offers it (or implicit TLS on 465),
 * AUTH LOGIN, MAIL FROM, RCPT TO, DATA. It never logs the password and never
 * puts the credentials in the message.
 */

export interface SmtpMessage {
  host: string;
  port: number;
  user: string;
  pass: string;
  to: string;
  subject: string;
  text: string;
}

interface Reader {
  next(): Promise<string>;
  write(line: string): void;
  upgrade(): Promise<void>;
  close(): void;
}

function reader(socket: TLSSocket | import('node:net').Socket): Reader {
  let buffer = '';
  let pending: ((line: string) => void) | null = null;
  let waiter: Promise<string> | null = null;
  let resolveWaiter: ((line: string) => void) | null = null;

  function push(chunk: string): void {
    buffer += chunk;
    // An SMTP reply ends with "NNN <text>\r\n"; multi-line replies have a dash.
    const match = /^(\d{3}) ([\s\S]*?)\r?\n/.exec(buffer);
    if (!match) return;
    const line = match[0];
    buffer = buffer.slice(line.length);
    if (pending) {
      const resolve = pending;
      pending = null;
      resolve(line.trim());
    } else if (resolveWaiter) {
      const resolve = resolveWaiter;
      resolveWaiter = null;
      waiter = null;
      resolve(line.trim());
    }
  }

  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => push(chunk));

  return {
    next() {
      if (buffer) {
        const match = /^(\d{3}) ([\s\S]*?)\r?\n/.exec(buffer);
        if (match) {
          buffer = buffer.slice(match[0].length);
          return Promise.resolve(match[0].trim());
        }
      }
      if (!waiter) {
        waiter = new Promise<string>((resolve) => {
          resolveWaiter = resolve;
        });
      }
      return waiter;
    },
    write(line) {
      socket.write(`${line}\r\n`);
    },
    async upgrade() {
      // STARTTLS: the caller swaps the socket, so nothing to do here beyond a
      // marker; see connectToServer.
    },
    close() {
      socket.end();
    },
  };
}

function expect(reply: string, codes: number[]): void {
  const code = Number(reply.slice(0, 3));
  if (!codes.includes(code)) throw new Error(`SMTP refused: ${reply}`);
}

async function connectToServer(message: SmtpMessage): Promise<{ socket: TLSSocket; reader: Reader }> {
  const implicitTls = message.port === 465;
  const socket = implicitTls
    ? tlsConnect({ host: message.host, port: message.port, servername: message.host })
    : netConnect({ host: message.host, port: message.port });

  await new Promise<void>((resolve, reject) => {
    socket.once(implicitTls ? 'secureConnect' : 'connect', () => resolve());
    socket.once('error', reject);
  });

  if (implicitTls) {
    const secure = socket as TLSSocket;
    return { socket: secure, reader: reader(secure) };
  }

  const plain = socket as import('node:net').Socket;
  const plainReader = reader(plain);
  expect(await plainReader.next(), [220]);
  plainReader.write(`EHLO cafe-system`);
  const ehlo = await plainReader.next();
  expect(ehlo, [250]);
  if (!/STARTTLS/i.test(ehlo)) throw new Error('SMTP server does not offer STARTTLS');

  plainReader.write('STARTTLS');
  expect(await plainReader.next(), [220]);

  const secure = tlsConnect({ socket: plain, servername: message.host });
  await new Promise<void>((resolve, reject) => {
    secure.once('secureConnect', () => resolve());
    secure.once('error', reject);
  });
  const secureReader = reader(secure);
  secureReader.write('EHLO cafe-system');
  expect(await secureReader.next(), [250]);
  return { socket: secure, reader: secureReader };
}

export async function sendMail(message: SmtpMessage): Promise<void> {
  const { socket, reader: io } = await connectToServer(message);
  try {
    if (message.port !== 465) {
      // Greeting and EHLO were consumed while connecting; the session continues here.
    } else {
      expect(await io.next(), [220]);
      io.write('EHLO cafe-system');
      expect(await io.next(), [250]);
    }

    io.write('AUTH LOGIN');
    expect(await io.next(), [334]);
    io.write(Buffer.from(message.user).toString('base64'));
    expect(await io.next(), [334]);
    io.write(Buffer.from(message.pass).toString('base64'));
    expect(await io.next(), [235]);

    io.write(`MAIL FROM:<${message.user}>`);
    expect(await io.next(), [250]);
    io.write(`RCPT TO:<${message.to}>`);
    expect(await io.next(), [250, 251]);
    io.write('DATA');
    expect(await io.next(), [354]);

    const body = [
      `From: ${message.user}`,
      `To: ${message.to}`,
      `Subject: ${message.subject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      '',
      message.text,
      '.',
    ].join('\r\n');
    io.write(body);
    expect(await io.next(), [250]);
    io.write('QUIT');
  } finally {
    socket.end();
  }
}
