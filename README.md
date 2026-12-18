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

Node.js ≥ 22.13 (eingebautes SQLite, keine nativen Abhängigkeiten), Express, Vanilla-JS-Frontend, Leaflet.
Daten liegen in einer SQLite-Datei (`data/elterntaxi.db`, per `DB_FILE` änderbar).

## Starten

```bash
npm install
# Ersteinrichtung: zwei Admins anlegen (für das Vier-Augen-Prinzip nötig)
npm run create-admin -- "Vorname Nachname" admin1@example.de "+49 170 1234567" "sicheresPasswort1"
npm run create-admin -- "Vorname Nachname" admin2@example.de "+49 170 7654321" "sicheresPasswort2"
# optional zum Testen: Demo-Nutzer, Admins, Kinder und Fahrten anlegen (Passwort überall: test1234)
npm run seed-demo
npm start            # http://localhost:3000
npm test             # automatischer Gesamttest
```

Mit Docker:

```bash
docker build -t elterntaxi .
docker run -d -p 3000:3000 -v elterntaxi-data:/data --name elterntaxi elterntaxi
docker exec elterntaxi npm run create-admin -- "Vorname Nachname" admin1@example.de "+49 170 1234567" "Passwort1"
```

### Umgebungsvariablen

| Variable | Standard | Bedeutung |
|---|---|---|
| `PORT` | 3000 | HTTP-Port |
| `DB_FILE` | `data/elterntaxi.db` | Pfad zur SQLite-Datenbank |
| `SECURE_COOKIES` | – | auf `1` setzen, sobald die App hinter HTTPS läuft |
| `MAX_DAYS_AHEAD` | 14 | wie weit im Voraus Fahrten eingestellt werden dürfen |

## Demo-Daten

`npm run seed-demo` legt Testkonten an (Passwort für alle: `test1234`, erneut ausführbar):

| Konto | Rolle |
|---|---|
| anna@demo.de, bernd@demo.de, clara@demo.de | Admins |
| max@demo.de, paula@demo.de, sepp@demo.de | Eltern/Elterntaxis, freigegeben |
| lisa@demo.de | Elternteil ohne eigenes Auto, freigegeben |
| franz@demo.de (0/2), vroni@demo.de (1/2) | warten auf Freigabe |

Dazu 8 Kinder (2 davon warten auf Freigabe) und 5 Fahrten in den nächsten 2 Tagen, eine davon schon voll.
Vor dem Live-Betrieb die Demo-Daten nicht einspielen bzw. die Datenbankdatei löschen.

## Vor dem Live-Betrieb

- Hinter HTTPS betreiben (z. B. Reverse Proxy mit Let's Encrypt) und `SECURE_COOKIES=1` setzen.
- Datenschutzerklärung und Impressum ergänzen (es werden Namen, E-Mail, Telefonnummern und Kinderdaten gespeichert).
- Regelmäßige Sicherung der Datenbankdatei einrichten.
- Für viel Verkehr eigene Kartenkacheln nutzen (die OSM-Kachelserver sind nur für geringe Last gedacht).
