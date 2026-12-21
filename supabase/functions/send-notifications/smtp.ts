// Sehr kleiner SMTP-Client für den Versand über ein Postfach (z. B. Gmail mit App-Passwort).
// Nutzt Port 465 mit TLS von Anfang an; Port 25 und 587 sind in Supabase Edge Functions gesperrt.

export type Mail = { from: string; fromName: string; to: string; toName: string; subject: string; text: string; html: string;
  inline?: { cid: string; contentType: string; base64: string; filename: string }[] };
type Conn = { conn: Deno.Conn; buf: string };

const te = new TextEncoder();
const td = new TextDecoder();
const b64 = (s: string) => btoa(String.fromCharCode(...te.encode(s)));
// Kopfzeilen mit Umlauten nach RFC 2047
const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const addr = (name: string, email: string) => `${word(name.replace(/["\r\n]/g, ''))} <${email}>`;
// Lange Base64-Zeilen auf 76 Zeichen umbrechen
const wrap = (s: string) => s.replace(/.{1,76}/g, '$&\r\n');

async function reply(c: Conn): Promise<{ code: number; text: string }> {
  const chunk = new Uint8Array(4096);
  for (;;) {
    // Antwort ist vollständig, wenn die letzte Zeile "NNN " (mit Leerzeichen) beginnt
    const lines = c.buf.split('\r\n');
    const done = lines.findIndex((l) => /^\d{3} /.test(l));
    if (done >= 0) {
      c.buf = lines.slice(done + 1).join('\r\n');
      return { code: Number(lines[done].slice(0, 3)), text: lines.slice(0, done + 1).join('\n') };
    }
    const n = await c.conn.read(chunk);
    if (n === null) throw new Error('SMTP-Verbindung unerwartet beendet.');
    c.buf += td.decode(chunk.subarray(0, n));
  }
}

async function cmd(c: Conn, line: string | null, expect: number): Promise<void> {
  if (line !== null) await c.conn.write(te.encode(line + '\r\n'));
  const r = await reply(c);
  if (r.code !== expect) throw new Error(`SMTP ${r.code}: ${r.text.replace(/\s+/g, ' ').slice(0, 200)}`);
}

export async function sendSmtp(m: Mail, o: { host: string; port: number; user: string; pass: string; caCerts?: string[] }): Promise<void> {
  const conn = await Deno.connectTls({ hostname: o.host, port: o.port, caCerts: o.caCerts });
  const c: Conn = { conn, buf: '' };
  try {
    await cmd(c, null, 220);
    await cmd(c, 'EHLO elterntaxi', 250);
    await cmd(c, `AUTH PLAIN ${b64(`\0${o.user}\0${o.pass}`)}`, 235);
    await cmd(c, `MAIL FROM:<${m.from}>`, 250);
    await cmd(c, `RCPT TO:<${m.to}>`, 250);
    await cmd(c, 'DATA', 354);
    const alt = `a${crypto.randomUUID().replace(/-/g, '')}`;
    const rel = `r${crypto.randomUUID().replace(/-/g, '')}`;
    const htmlPart = ['Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(b64(m.html))];
    const msg = [
      `From: ${addr(m.fromName, m.from)}`,
      `To: ${addr(m.toName, m.to)}`,
      `Subject: ${word(m.subject.replace(/[\r\n]/g, ' '))}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${crypto.randomUUID()}@${m.from.split('@')[1]}>`,
      'Auto-Submitted: auto-generated',
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${alt}"`,
      '',
      `--${alt}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      wrap(b64(m.text)),
      `--${alt}`,
      // HTML zusammen mit den eingebetteten Bildern (cid:…)
      ...(m.inline?.length
        ? [`Content-Type: multipart/related; boundary="${rel}"`, '', `--${rel}`, ...htmlPart,
          ...m.inline.flatMap((f) => [`--${rel}`, `Content-Type: ${f.contentType}; name="${f.filename}"`, 'Content-Transfer-Encoding: base64',
            `Content-ID: <${f.cid}>`, `Content-Disposition: inline; filename="${f.filename}"`, '', wrap(f.base64)]),
          `--${rel}--`]
        : htmlPart),
      `--${alt}--`,
      '.',
    ].join('\r\n');
    await cmd(c, msg, 250);
    await c.conn.write(te.encode('QUIT\r\n')).catch(() => 0);
  } finally {
    try { conn.close(); } catch { /* schon zu */ }
  }
}
