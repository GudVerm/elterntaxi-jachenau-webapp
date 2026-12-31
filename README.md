# Elterntaxi Jachenau

Mitfahrbörse für Eltern in der Jachenau: Ein Elternteil stellt kurzfristig ein, dass es von Haltestelle A nach B fährt
und x Plätze frei hat. Andere Eltern buchen ihre Kinder (oder sich selbst) ein. Ist das Auto voll, verschwindet es aus der Übersicht.

## Funktionen

- **Registrierung** (einmalig) mit echtem Vor- und Nachnamen, E-Mail, Telefonnummer, Passwort und den eigenen Kindern.
- **Admin-Bereich mit Vier-Augen-Prinzip**
  - Neue Eltern/Elterntaxis und neue Kinder werden erst aktiv, wenn **zwei verschiedene Admins** freigegeben haben.
  - Legt ein Admin einen Eintrag selbst an, zählt das als erste Freigabe; ein zweiter Admin muss bestätigen.
  - Niemand kann sich selbst oder die eigenen Kinder freigeben. Eine Ablehnung genügt, um einen Eintrag abzulehnen.
  - Alle Entscheidungen werden mit Admin, Zeitpunkt und Kommentar protokolliert (Tabelle `approvals`).
  - Deaktivieren (Schutzmaßnahme) geht mit einem Admin.
- **Fahrten**: anbieten (Start-/Zielhaltestelle, Abfahrt, freie Plätze, Hinweis; max. 14 Tage im Voraus), einbuchen,
  stornieren, absagen. Überbuchung wird serverseitig in einer Transaktion verhindert.
- **Meine Fahrten**: Fahrer sehen Mitfahrer mit Telefonnummer der Eltern, Mitfahrer sehen die Telefonnummer des Fahrers.
- **Wiederkehrende Fahrten**: z. B. Mo–Fr 7:15 zur Schule. Die einzelnen Termine erscheinen jeweils 14 Tage im Voraus
  und lassen sich einzeln absagen. **Ferienkalender Bayern** (Schulferien und Feiertage bis 2028, Tabelle `holidays`):
  An diesen Tagen fallen regelmäßige Fahrten automatisch aus. Admins pflegen den Kalender unter Admin → Ferien.
- **Absage mit Info**: Wer eine Fahrt absagt, kann einen Grund angeben. Alle Gebuchten werden benachrichtigt und sehen ihn.
- **Abholbestätigung**: Ab 2 Stunden vor der Abfahrt hakt der Fahrer pro Kind „Eingestiegen“ und „Angekommen“ ab,
  die Eltern bekommen jeweils eine Nachricht.
- **Live-Status am Morgen**: Ab 2 Stunden vor der Abfahrt meldet der Fahrer „Bin losgefahren“ oder eine Verspätung (5 bis 30 Minuten).
  Alle Familien, deren Kind noch nicht eingestiegen ist, bekommen eine Nachricht. Unterwegs ist die Fahrt nicht mehr buchbar.
- **Für heute austragen**: Ist ein Kind krank, tragen es die Eltern unter „Meine Fahrten“ mit einem Tipp aus allen heutigen Fahrten
  (und Gesuchen) aus. Der Fahrer wird informiert, der Platz wird frei. Ein Grund wird weder gespeichert noch weitergegeben (Gesundheitsangabe).
- **Feedback**: Der Knopf „Feedback geben“ steht unter jeder Seite. Admins bekommen eine Nachricht und haken Rückmeldungen unter Admin → Feedback ab.
- **Hinweise & Notfallkontakt pro Kind** (z. B. Kindersitz nötig, Allergie): pflegen die Eltern im Profil, sehen kann sie
  nur der Fahrer, bei dem das Kind eingebucht ist.
- **Erlaubte Fahrer pro Kind**: Eltern legen im Profil fest, ob ein Kind bei allen Elterntaxis oder nur bei ausgewählten mitfahren darf.
  Die Datenbank prüft das bei jeder Buchung, auch über Mitfahrgesuche. Schon gebuchte Fahrten bleiben und werden den Eltern angezeigt.
- **Ankunftswarnung**: Fehlt 15 Minuten nach der geplanten Ankunft (Abfahrt + Verspätung + Fahrzeit) das „Angekommen“, bekommen die Eltern
  eine Warnung und der Fahrer eine Erinnerung. Die Fahrzeit wird aus der Strecke geschätzt oder beim Anbieten angegeben. Geprüft wird jede
  Minute per `pg_cron` (Job `elterntaxi-ankunft`).
- **Kindersitz-Abgleich**: Braucht ein Kind einen Sitz, wird der Fahrer bei der Buchung gefragt. Ohne Bestätigung lässt sich „Eingestiegen“
  nicht abhaken; „Nein, keiner da“ meldet es den Eltern.
- **Fahrzeug**: Marke, Farbe und Kennzeichen des Fahrers sehen nur Eltern mit einer Buchung bei ihm.
- **Codewort pro Kind**: sehen nur die Eltern und, solange die Fahrt läuft, der gebuchte Fahrer. Es steht nie in einer Nachricht und nicht im Admin-Bereich.
- **Benachrichtigungen**: in der App (Glocke), als Push aufs Handy und auf Wunsch per E-Mail – bei Buchung, Storno,
  Absage, neuen Fahrten an den eigenen Haltestellen, Abholbestätigung und Freigabe.
- **Als App installierbar (PWA)**: eigenes Symbol auf dem Startbildschirm. Android/Chrome zeigt einen Knopf „App installieren“,
  auf dem iPhone zeigt ein Hinweis mit Pfeil auf den Teilen-Knopf (Apple erlaubt dort keinen Installationsknopf; nötig für Push, ab iOS 16.4).
  Nach dem ersten Start vom Startbildschirm bietet die App an, Push einzuschalten. Weggeklickte Hinweise kommen nicht wieder.
- **Mitfahrgesuche**: Wer kein passendes Auto findet, stellt „Platz suchen“ ein (Strecke, Uhrzeit, Kinder). Elterntaxis an diesen
  Haltestellen bekommen eine Nachricht, sehen das Gesuch in der Übersicht und nehmen die Kinder mit einem Tipp mit – in einer
  passenden eigenen Fahrt oder einer neuen. Die Kinder sind dann direkt eingebucht.
- **Rückfahrt mit einem Klick**: Unter „Meine Fahrten“ legt der Fahrer zu einer Fahrt die Rückfahrt an (Strecke andersrum, Uhrzeit
  vorgeschlagen). Die Eltern der Hinfahrt bekommen Bescheid und buchen ihr Kind mit einem Tipp auch für den Rückweg. Wer keine
  Rückfahrt hat, kommt mit „Rückfahrt suchen“ direkt zu einem ausgefüllten Mitfahrgesuch.
- **Wetterbild für Kinder**: Ganz oben auf „Fahrten“ zeigt ein gezeichnetes Bild das Wetter von jetzt in der Jachenau: Sonne, Wolken,
  Regen oder Schnee mit Gesicht, passendem Tier oder Schneemann und kurzem Spruch, nachts mit schlafendem Mond (`public/wetterbild.js`).
- **Wetter- und Glättehinweis**: Auf „Fahrten“ (und bei Fahrten am selben Tag unter „Meine Fahrten“) steht die Vorhersage für die
  Jachenau zwischen 6 und 9 Uhr – vor 10 Uhr für heute, danach für den nächsten Morgen. Gewarnt wird bei Schnee, gefrierendem
  Regen, Nässe mit Frost (Glättegefahr) und Temperaturen um den Gefrierpunkt. Daten von Open-Meteo, ohne Schlüssel und ohne Kontodaten.
- **Kalender**: Unter „Meine Fahrten“ gibt es eine Wochenansicht mit eigenen Fahrten, Buchungen, Gesuchen, Ferien und auf Wunsch freien
  Plätzen anderer. Mit „Kalender verbinden“ erscheinen die eigenen Fahrten im Handy-Kalender (Abo über eine geheime, abschaltbare Adresse
  oder einmalig als Datei), mit Uhrzeit, Haltestellen und Vornamen, ohne Telefonnummern.
- **Zweites Elternteil**: Das Elternteil, bei dem ein Kind angelegt ist, lädt im Profil per Link ein weiteres Konto ein. Nach der Freigabe
  durch zwei Admins können beide das Kind buchen und austragen und bekommen beide die Nachrichten.
- **Zwei-Faktor-Anmeldung** mit einer Authenticator-App: für den Admin-Bereich Pflicht, für Eltern freiwillig. Die Datenbank prüft das
  bei jedem Aufruf. Handy verloren? Ein anderer Admin setzt sie unter Admin → Eltern zurück. Gibt es keinen zweiten Admin, geht es im
  SQL-Editor: `delete from auth.mfa_factors where user_id = (select id from profiles where email = '…');`
- **Danke sagen**: Nach der Fahrt können Mitfahrer dem Fahrer einmal Danke sagen, auf Wunsch mit ein paar Worten. Nur der Fahrer
  sieht das (Nachricht und Zähler unter „Meine Fahrten“). Bewusst keine Sterne oder öffentlichen Noten.
- **Admin-Übersicht**: offene Freigaben, aktive Nutzer (Fahrt oder Buchung in den letzten 30 Tagen oder demnächst), Elterntaxis,
  Kinder und Fahrten pro Woche (letzte 12 Wochen; eine Fahrt zählt ab einem Mitfahrer).
- **Fahrten-Export**: Admins laden die Fahrten eines Zeitraums als CSV-Datei für Excel herunter – ohne Namen, Kontaktdaten,
  Hinweise oder Absagegründe. Löscht jemand sein Konto, verschwinden auch dessen Fahrten aus Übersicht und Export.
- **Eltern einladen**: Seite `#/einladen` mit Link, WhatsApp-Vorlage, QR-Code und druckbarem Aushang. Der Link führt direkt zur
  Registrierung; die Freigabe durch zwei Admins bleibt.
- **Datenschutz**: Datenschutzerklärung und Impressum (`#/datenschutz`, `#/impressum`), Einwilligung bei der Registrierung
  (mit Zeitpunkt und Fassung gespeichert; ältere oder von Admins angelegte Konten stimmen beim nächsten Öffnen zu) und
  „Konto löschen“ im Profil. **Vor dem Start die Angaben in `public/rechtliches.js` ausfüllen.**
- **Route & Karte**: alle 24 Haltestellen der Buslinie 395 (Lenggries – Jachenau – Niedernach/Einsiedl) auf einer
  OpenStreetMap-Karte, Haltestellen im Gemeindegebiet Jachenau markiert. Daten in `src/stops.js`.

## Technik

- **Oberfläche:** statische Seite (Vanilla JS, Leaflet) in `public/`, veröffentlicht über **GitHub Pages**.
- **Daten, Login, Logik:** **Supabase** (PostgreSQL + Supabase Auth).
  - `supabase/migrations/` – Tabellen, Haltestellen und alle Regeln als Datenbankfunktionen
    (Vier-Augen-Prinzip, Buchen ohne Überbuchung, Sichtbarkeit von Telefonnummern …).
    Alle Tabellen sind per Row Level Security gesperrt; der Browser darf nur diese Funktionen aufrufen.
  - `supabase/functions/calendar/` – Edge Function, die das Kalender-Abo ausliefert.
  - `supabase/functions/admin-create-user/` – Edge Function, mit der ein Admin ein Konto samt Login anlegt.
- `public/api.js` verbindet die Oberfläche mit Supabase, `public/config.js` enthält Projekt-URL und Publishable Key
  (beide öffentlich).

## Veröffentlichen

Jeder Push auf `main` testet die Datenbanklogik und veröffentlicht die Seite automatisch
(`.github/workflows/pages.yml`). Einmalig nötig: im Repo unter *Settings → Pages → Source* „GitHub Actions“ wählen.

Supabase einmalig einrichten:

1. Migration aus `supabase/migrations/` im SQL-Editor ausführen (oder `supabase db push`).
2. Edge Function `admin-create-user` deployen (`supabase functions deploy admin-create-user --no-verify-jwt`)
   und `calendar` (`supabase functions deploy calendar --no-verify-jwt`).
3. *Authentication → URL Configuration*: Site URL = Adresse der GitHub-Pages-Seite.
4. Die ersten zwei Admins: normal registrieren, dann im SQL-Editor
   `update profiles set role = 'admin', status = 'active' where email in ('admin1@…', 'admin2@…');`
   Danach richtet jeder Admin in der App die Zwei-Faktor-Anmeldung ein, erst dann öffnet sich der Admin-Bereich.

### Benachrichtigungen einrichten (einmalig)

1. Edge Function `send-notifications` deployen (`supabase functions deploy send-notifications --no-verify-jwt`).
2. Schlüssel erzeugen und das ausgegebene SQL im SQL-Editor ausführen:
   `node scripts/setup-notifications.js https://<projekt>.supabase.co https://<nutzer>.github.io/<repo>/ kontakt@…`
   Damit funktionieren Push und die Glocke. Die Datenbank stößt die Function über `pg_net` an.
3. Optional E-Mail über ein Gmail-Postfach: dort die Bestätigung in zwei Schritten einschalten und ein
   [App-Passwort](https://myaccount.google.com/apppasswords) erzeugen. Dann in Supabase unter *Edge Functions → Secrets*
   `SMTP_USER` (Gmail-Adresse) und `SMTP_PASS` (App-Passwort) eintragen. Versand über Port 465
   (25 und 587 sind in Edge Functions gesperrt). Gmail erlaubt etwa 500 Mails am Tag.
   Ohne diese Werte gibt es nur Push und die Glocke.

## Lokal ausprobieren

```bash
npm install
npm run build && npm start      # http://localhost:3000 (nutzt die Supabase-Verbindung aus public/config.js)
TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm test   # testet die Datenbanklogik
```

## Vor dem Live-Betrieb

- Name, Anschrift und E-Mail der verantwortlichen Person in `public/rechtliches.js` eintragen (Impressum und Datenschutzerklärung).
  Die Texte sind eine Vorlage nach bestem Wissen, keine Rechtsberatung.
- Supabase-Gratisprojekte pausieren nach 7 Tagen ohne Nutzung; dann im Dashboard wieder starten.
- Für viel Verkehr eigene Kartenkacheln nutzen (die OSM-Kachelserver sind nur für geringe Last gedacht).
