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
- **Route & Karte**: alle 24 Haltestellen der Buslinie 395 (Lenggries – Jachenau – Niedernach/Einsiedl) auf einer
  OpenStreetMap-Karte, Haltestellen im Gemeindegebiet Jachenau markiert. Daten in `src/stops.js`.

## Technik

- **Oberfläche:** statische Seite (Vanilla JS, Leaflet) in `public/`, veröffentlicht über **GitHub Pages**.
- **Daten, Login, Logik:** **Supabase** (PostgreSQL + Supabase Auth).
  - `supabase/migrations/` – Tabellen, Haltestellen und alle Regeln als Datenbankfunktionen
    (Vier-Augen-Prinzip, Buchen ohne Überbuchung, Sichtbarkeit von Telefonnummern …).
    Alle Tabellen sind per Row Level Security gesperrt; der Browser darf nur diese Funktionen aufrufen.
  - `supabase/functions/admin-create-user/` – Edge Function, mit der ein Admin ein Konto samt Login anlegt.
- `public/api.js` verbindet die Oberfläche mit Supabase, `public/config.js` enthält Projekt-URL und Publishable Key
  (beide öffentlich).

## Veröffentlichen

Jeder Push auf `main` testet die Datenbanklogik und veröffentlicht die Seite automatisch
(`.github/workflows/pages.yml`). Einmalig nötig: im Repo unter *Settings → Pages → Source* „GitHub Actions“ wählen.

Supabase einmalig einrichten:

1. Migration aus `supabase/migrations/` im SQL-Editor ausführen (oder `supabase db push`).
2. Edge Function `admin-create-user` deployen (`supabase functions deploy admin-create-user --no-verify-jwt`).
3. *Authentication → URL Configuration*: Site URL = Adresse der GitHub-Pages-Seite.
4. Die ersten zwei Admins: normal registrieren, dann im SQL-Editor
   `update profiles set role = 'admin', status = 'active' where email in ('admin1@…', 'admin2@…');`

## Lokal ausprobieren

```bash
npm install
npm run build && npm start      # http://localhost:3000 (nutzt die Supabase-Verbindung aus public/config.js)
TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm test   # testet die Datenbanklogik
```

## Vor dem Live-Betrieb

- Datenschutzerklärung und Impressum ergänzen (es werden Namen, E-Mail, Telefonnummern und Kinderdaten gespeichert).
- Supabase-Gratisprojekte pausieren nach 7 Tagen ohne Nutzung; dann im Dashboard wieder starten.
- Für viel Verkehr eigene Kartenkacheln nutzen (die OSM-Kachelserver sind nur für geringe Last gedacht).
