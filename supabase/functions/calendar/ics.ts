// Baut aus den Fahrten eine Kalenderdatei (iCalendar, RFC 5545).
export type FeedRide = {
  id: number; role: 'driver' | 'passenger'; depart_at: string; status: string; delay_min: number;
  from: string; to: string; lat: number; lon: number; names: string[] | null;
  seats?: number; driver?: string; self?: boolean;
};

const DURATION_MIN = 30; // Die Ankunftszeit kennt die App nicht; der Eintrag dauert eine halbe Stunde.
const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([;,])/g, '\\$1');

// Zeilen dürfen höchstens 75 Byte lang sein, Umlaute zählen doppelt
function fold(line: string): string {
  const enc = new TextEncoder();
  let out = ''; let len = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (len + n > 74) { out += '\r\n '; len = 1; }
    out += ch; len += n;
  }
  return out;
}

function title(r: FeedRide): string {
  const names = [...(r.names ?? []), ...(r.self ? ['ich'] : [])].join(', ');
  const t = r.role === 'driver'
    ? `Elterntaxi: Ich fahre${names ? ` (${names})` : ' (noch niemand gebucht)'}`
    : `Elterntaxi: ${names || 'Mitfahrt'} bei ${r.driver}`;
  return r.status === 'cancelled' ? `ABGESAGT – ${t}` : t;
}

// upcomingOnly: für das einmalige Übernehmen – nur kommende, nicht abgesagte Fahrten
export function buildCalendar(rides: FeedRide[], now: Date, upcomingOnly = false): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Elterntaxi Jachenau//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Elterntaxi Jachenau', 'X-WR-TIMEZONE:Europe/Berlin', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const r of rides) {
    const start = new Date(new Date(r.depart_at).getTime() + (r.delay_min || 0) * 60e3);
    if (upcomingOnly && (r.status === 'cancelled' || start < now)) continue;
    const notes = [`${r.from} → ${r.to}`];
    if (r.delay_min) notes.push(`Etwa ${r.delay_min} Minuten später als geplant.`);
    notes.push('Aktueller Stand und Telefonnummern: in der Elterntaxi-App unter „Meine Fahrten“.');
    lines.push('BEGIN:VEVENT', `UID:fahrt-${r.id}-${r.role}@elterntaxi-jachenau`, `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + DURATION_MIN * 60e3))}`,
      `SUMMARY:${text(title(r))}`, `LOCATION:${text(`Haltestelle ${r.from}`)}`, `GEO:${r.lat};${r.lon}`,
      `DESCRIPTION:${text(notes.join('\n'))}`, `STATUS:${r.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED'}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
