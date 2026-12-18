// Legt einen Admin direkt (ohne Freigabe) an. Nur für die Ersteinrichtung auf dem Server gedacht:
// Für das Vier-Augen-Prinzip werden mindestens ZWEI Admins benötigt.
//
//   npm run create-admin -- "Vorname Nachname" email@example.de "+49 170 1234567" "Passwort123"
const { db, hashPassword } = require('../src/db');

const [name, email, phone, password] = process.argv.slice(2);
if (!name || !email || !phone || !password || password.length < 8) {
  console.error('Aufruf: npm run create-admin -- "Vorname Nachname" email telefon passwort(min. 8 Zeichen)');
  process.exit(1);
}
const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
if (existing) {
  db.prepare(`UPDATE users SET role = 'admin', status = 'active' WHERE id = ?`).run(existing.id);
  console.log(`Bestehender Nutzer ${email} ist jetzt aktiver Admin.`);
} else {
  db.prepare(`INSERT INTO users (name, email, phone, pw_hash, role, is_driver, status) VALUES (?, ?, ?, ?, 'admin', 1, 'active')`)
    .run(name, email.toLowerCase(), phone, hashPassword(password));
  console.log(`Admin ${name} <${email}> angelegt.`);
}
const n = db.prepare(`SELECT COUNT(*) n FROM users WHERE role = 'admin' AND status = 'active'`).get().n;
if (n < 2) console.log('Hinweis: Für das Vier-Augen-Prinzip wird noch ein zweiter Admin benötigt.');
