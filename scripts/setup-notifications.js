// Erzeugt die Schlüssel für Push-Benachrichtigungen und gibt das SQL zum Einrichten aus.
//   node scripts/setup-notifications.js https://<projekt>.supabase.co https://<nutzer>.github.io/<repo>/ admin@example.org
// Das ausgegebene SQL einmalig im Supabase-SQL-Editor ausführen. Es enthält geheime Schlüssel: nicht ins Repo legen.
const crypto = require('node:crypto');

(async () => {
  const [supabaseUrl, appUrl, contact] = process.argv.slice(2);
  if (!supabaseUrl || !appUrl || !contact) {
    console.error('Aufruf: node scripts/setup-notifications.js <Supabase-URL> <App-URL> <Kontakt-E-Mail>');
    process.exit(1);
  }
  const kp = await crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.webcrypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = Buffer.from(await crypto.webcrypto.subtle.exportKey('raw', kp.publicKey)).toString('base64url');
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const rows = {
    notify_url: `${supabaseUrl.replace(/\/$/, '')}/functions/v1/send-notifications`,
    notify_secret: crypto.randomBytes(24).toString('base64url'),
    vapid_public_key: pub,
    vapid_private_jwk: JSON.stringify({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d }),
    vapid_subject: `mailto:${contact}`,
    app_url: appUrl,
  };
  console.log(`insert into private.settings (key, value) values\n${Object.entries(rows).map(([k, v]) => `  (${q(k)}, ${q(v)})`).join(',\n')}\non conflict (key) do update set value = excluded.value;`);
})();
