// Admin legt ein Elternteil / Elterntaxi (oder einen weiteren Admin) samt Login an.
// Der anlegende Admin zählt als 1. Freigabe, ein zweiter Admin muss bestätigen (Vier-Augen-Prinzip).
// Ein Login anlegen geht nur mit dem geheimen Schlüssel, deshalb läuft das hier und nicht im Browser.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function secretKey(): string {
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (keys) {
    const k = JSON.parse(keys).default;
    if (k) return k;
  }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
}

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Nur POST.' }, 405);
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Aufrufer prüfen: aktiver Admin mit Zwei-Faktor-Anmeldung (dieselbe Prüfung wie im Admin-Bereich, mit dem Token des Aufrufers)
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: who } = token ? await admin.auth.getUser(token) : { data: { user: null } };
    if (!who?.user) return json({ error: 'Bitte anmelden.' }, 401);
    const caller = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: me, error: denied } = await caller.rpc('admin_check');
    if (denied || !me) return json({ error: denied?.message ?? 'Nur für Admins.' }, 403);

    const body = await req.json().catch(() => ({}));
    const name = str(body.name, 100);
    const email = str(body.email, 200).toLowerCase();
    const phone = str(body.phone, 30);
    const password = typeof body.password === 'string' ? body.password : '';
    if (name.split(/\s+/).length < 2) return json({ error: 'Bitte vollständigen Vor- und Nachnamen angeben.' }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: 'Bitte eine gültige E-Mail-Adresse angeben.' }, 400);
    if (!/^\+?[0-9 ()/-]{6,25}$/.test(phone)) return json({ error: 'Bitte eine gültige Telefonnummer angeben.' }, 400);
    if (password.length < 8) return json({ error: 'Das Passwort muss mindestens 8 Zeichen haben.' }, 400);
    const role = body.role === 'admin' ? 'admin' : 'parent';

    const { data: created, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { name, phone, is_driver: !!body.is_driver },
    });
    if (error || !created?.user) {
      const msg = String(error?.message ?? '');
      if (/already|exists|registered/i.test(msg)) return json({ error: 'Diese E-Mail-Adresse ist bereits registriert.' }, 409);
      // Prüfungen aus der Datenbank (Name, Telefon …) kommen hier als Datenbankfehler an
      return json({ error: 'Bitte Name (Vor- und Nachname), E-Mail und Telefonnummer prüfen.' }, 400);
    }
    const { error: regErr } = await admin.rpc('admin_register_created_user', {
      p_admin: me.id, p_user: created.user.id, p_role: role,
    });
    if (regErr) throw regErr;
    return json({ ok: true, id: created.user.id });
  } catch (e) {
    console.error(e);
    return json({ error: 'Interner Fehler.' }, 500);
  }
});
