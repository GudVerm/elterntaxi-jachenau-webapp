// Prüft die Kalenderdatei der Edge Function calendar.
const test = require('node:test');
const assert = require('node:assert');

test('Kalenderdatei: Zeiten, Absage, Verspätung, Zeilenlänge', async () => {
  const { buildCalendar } = await import('../supabase/functions/calendar/ics.ts');
  const base = { status: 'open', delay_min: 0, from: 'Lenggries, Schule', to: 'Höfen', lat: 47.6, lon: 11.5 };
  const rides = [
    { ...base, id: 1, role: 'driver', depart_at: '2026-12-22T06:15:00+00:00', names: ['Lena', 'Tom'], seats: 3 },
    { ...base, id: 2, role: 'passenger', depart_at: '2026-12-22T12:00:00+00:00', delay_min: 10, names: ['Lena'], self: true, driver: 'Max' },
    { ...base, id: 3, role: 'passenger', depart_at: '2026-12-23T12:00:00+00:00', status: 'cancelled', names: ['Lena'], self: false, driver: 'Max' },
    { ...base, id: 4, role: 'driver', depart_at: '2026-12-20T06:15:00+00:00', names: [], seats: 3 },
  ];
  const now = new Date('2026-12-21T20:00:00Z');
  const raw = buildCalendar(rides, now);
  assert.ok(raw.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
  assert.ok(!/[^\r]\n/.test(raw));
  const ics = raw.replace(/\r\n /g, '');
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 4);
  assert.match(ics, /DTSTART:20261222T061500Z\r\nDTEND:20261222T064500Z\r\nSUMMARY:Elterntaxi: Ich fahre \(Lena\\, Tom\)/);
  assert.match(ics, /DTSTART:20261222T121000Z[\s\S]*SUMMARY:Elterntaxi: Lena\\, ich bei Max/);
  assert.match(ics, /SUMMARY:ABGESAGT – Elterntaxi: Lena bei Max[\s\S]*STATUS:CANCELLED/);
  assert.match(ics, /LOCATION:Haltestelle Lenggries\\, Schule/);
  const once = buildCalendar(rides, now, true);
  assert.equal(once.match(/BEGIN:VEVENT/g).length, 2);
});
