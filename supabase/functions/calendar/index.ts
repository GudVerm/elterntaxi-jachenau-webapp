// Kalender-Abo: liefert die eigenen Fahrten als Kalenderdatei. Kalender-Apps können sich nicht anmelden,
// deshalb gilt die geheime Adresse (token) aus calendar_on() als Schlüssel. Ohne gültigen token gibt es nichts.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildCalendar } from './ics.ts';

function secretKey(): string {
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (keys) {
    const k = JSON.parse(keys).default;
    if (k) return k;
  }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
}

const plain = (msg: string, status: number) => new Response(msg, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

Deno.serve(async (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return plain('Nur GET.', 405);
  const params = new URL(req.url).searchParams;
  const token = params.get('token') ?? '';
  if (!/^[0-9a-f]{64}$/.test(token)) return plain('Diese Kalender-Adresse gilt nicht.', 404);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc('calendar_feed', { p_token: token });
  if (error) { console.error(error.message); return plain('Gerade nicht erreichbar.', 503); }
  if (!data) return plain('Diese Kalender-Adresse gilt nicht mehr.', 404);
  return new Response(buildCalendar(data, new Date(), params.get('einmalig') === '1'), {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="elterntaxi.ics"', 'Cache-Control': 'private, no-store' },
  });
});
