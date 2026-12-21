// Web Push nach RFC 8291 (Verschlüsselung aes128gcm) und RFC 8292 (VAPID), nur mit Web Crypto.
// aes128gcm ist die Kodierung, die alle Browser inkl. Safari/iPhone verlangen.

const te = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (t: string): Bytes => new Uint8Array(te.encode(t));

export function b64uDecode(s: string): Bytes {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
export function b64uEncode(buf: ArrayBuffer | Uint8Array): string {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const x of u) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/** Verschlüsselt die Nachricht für ein Abo (p256dh/auth aus PushSubscription.toJSON()). */
export async function encrypt(payload: Uint8Array, p256dh: string, auth: string): Promise<Bytes> {
  const uaPublic = b64uDecode(p256dh);
  const authSecret = b64uDecode(auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(utf8('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

/** VAPID-Kopfzeile: signiertes JWT (ES256) plus öffentlicher Schlüssel. */
export async function vapidAuthorization(endpoint: string, privateJwk: JsonWebKey, subject: string): Promise<string> {
  const pub = concat(new Uint8Array([4]), b64uDecode(privateJwk.x!), b64uDecode(privateJwk.y!));
  const head = b64uEncode(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64uEncode(utf8(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: privateJwk.x, y: privateJwk.y, d: privateJwk.d },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64uEncode(sig)}, k=${b64uEncode(pub)}`;
}

export type PushSub = { endpoint: string; keys: { p256dh: string; auth: string } };

/** Schickt eine Push-Nachricht. Rückgabe: HTTP-Status des Push-Dienstes. */
export async function sendWebPush(sub: PushSub, data: unknown, opts: { privateJwk: JsonWebKey; subject: string; ttl?: number; urgency?: string }): Promise<Response> {
  if (!/^https:\/\//.test(sub.endpoint)) throw new Error('Push-Adresse muss https sein.');
  const body = await encrypt(utf8(JSON.stringify(data)), sub.keys.p256dh, sub.keys.auth);
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(sub.endpoint, opts.privateJwk, opts.subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(opts.ttl ?? 43200),
      Urgency: opts.urgency ?? 'normal',
    },
    body,
  });
}
