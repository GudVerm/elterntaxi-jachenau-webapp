// Prüft die Push-Verschlüsselung (aes128gcm) und die VAPID-Signatur der Edge Function send-notifications
// mit einer unabhängigen Implementierung (http_ece).
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const ece = require('http_ece');

test('Web Push: Verschlüsselung und VAPID', async () => {
  const { encrypt, vapidAuthorization, b64uDecode } = await import('../supabase/functions/send-notifications/webpush.ts');
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const msg = JSON.stringify({ title: 'Lena ist angekommen', body: 'Um 7:42 an der Haltestelle Lenggries, Schule.' });
  const ct = await encrypt(new TextEncoder().encode(msg), ua.getPublicKey().toString('base64url'), auth.toString('base64url'));
  assert.equal(ece.decrypt(Buffer.from(ct), { version: 'aes128gcm', privateKey: ua, authSecret: auth }).toString(), msg);

  const kp = await crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.webcrypto.subtle.exportKey('jwk', kp.privateKey);
  const h = await vapidAuthorization('https://web.push.apple.com/QW1', jwk, 'mailto:admin@example.org');
  const [, t, k] = h.match(/^vapid t=([^,]+), k=(.+)$/);
  const [hd, bd, sg] = t.split('.');
  assert.ok(await crypto.webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, b64uDecode(sg), new TextEncoder().encode(`${hd}.${bd}`)));
  const claims = JSON.parse(Buffer.from(bd, 'base64url'));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.ok(claims.exp - Date.now() / 1000 <= 24 * 3600);
  assert.equal(b64uDecode(k).length, 65);
});
