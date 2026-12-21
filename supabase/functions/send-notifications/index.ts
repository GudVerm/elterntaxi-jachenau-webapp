// Verschickt neue Benachrichtigungen als Push (Web Push mit eigenen VAPID-Schlüsseln, kein Fremddienst nötig)
// und – wenn gewünscht und eingerichtet – per E-Mail über Brevo.
// Wird von der Datenbank nach jeder neuen Benachrichtigung angestoßen (Trigger + pg_net).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendWebPush, type PushSub as Sub } from './webpush.ts';

type Item = { id: number; kind: string; title: string; body: string; url: string | null; email: string | null; name: string; subscriptions: Sub[] };

function secretKey(): string {
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (keys) {
    const k = JSON.parse(keys).default;
    if (k) return k;
  }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

async function sendPush(cfg: Record<string, string>, sub: Sub, n: Item): Promise<'ok' | 'gone' | 'error'> {
  try {
    const res = await sendWebPush(sub, { title: n.title, body: n.body, url: n.url ?? './#/meine', tag: `${n.kind}-${n.id}` }, {
      privateJwk: JSON.parse(cfg.vapid_private_jwk),
      subject: cfg.vapid_subject || 'mailto:admin@example.org',
      ttl: 12 * 3600,
      urgency: ['cancelled', 'picked_up', 'arrived', 'removed'].includes(n.kind) ? 'high' : 'normal',
    });
    if (res.status === 404 || res.status === 410) return 'gone';
    if (!res.ok) { console.error('Push', res.status, await res.text()); return 'error'; }
    return 'ok';
  } catch (e) {
    console.error('Push', e);
    return 'error';
  }
}

async function sendMail(cfg: Record<string, string>, n: Item): Promise<boolean> {
  const key = Deno.env.get('BREVO_API_KEY');
  const from = Deno.env.get('MAIL_FROM');
  if (!key || !from || !n.email) return false;
  const link = cfg.app_url ? new URL((n.url ?? './').replace(/^\.\//, ''), cfg.app_url).href : '';
  const text = `${n.body}\n\n${link ? `Zur App: ${link}\n\n` : ''}Diese E-Mail kommt vom Elterntaxi Jachenau. Abbestellen: in der App unter Profil → Benachrichtigungen.`;
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: from, name: Deno.env.get('MAIL_FROM_NAME') ?? 'Elterntaxi Jachenau' },
      to: [{ email: n.email, name: n.name }],
      subject: n.title,
      textContent: text,
      htmlContent: `<p>${escHtml(n.body).replace(/\n/g, '<br>')}</p>${link ? `<p><a href="${escHtml(link)}">Zur App</a></p>` : ''}
        <p style="color:#56645d;font-size:12px">Diese E-Mail kommt vom Elterntaxi Jachenau. Abbestellen: in der App unter Profil → Benachrichtigungen.</p>`,
    }),
  });
  if (!res.ok) { console.error('E-Mail', res.status, await res.text()); return false; }
  return true;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Nur POST.' }, 405);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: cfg, error: cfgErr } = await db.rpc('_notifier_config');
  if (cfgErr) return json({ error: 'Konfiguration nicht lesbar.' }, 500);
  // Nur die eigene Datenbank darf anstoßen
  if (!cfg.notify_secret || req.headers.get('x-notify-secret') !== cfg.notify_secret) return json({ error: 'Nicht erlaubt.' }, 401);

  let pushed = 0, mailed = 0;
  for (let round = 0; round < 5; round++) {
    const { data: items, error } = await db.rpc('_claim_notifications');
    if (error) { console.error(error); return json({ error: 'Abholen fehlgeschlagen.' }, 500); }
    if (!items?.length) break;
    await Promise.all((items as Item[]).map(async (n) => {
      if (cfg.vapid_private_jwk) {
        for (const sub of n.subscriptions) {
          const r = await sendPush(cfg, sub, n);
          if (r === 'gone') await db.rpc('_drop_push_subscription', { p_endpoint: sub.endpoint });
          if (r === 'ok') pushed++;
        }
      }
      if (n.email && await sendMail(cfg, n)) mailed++;
    }));
  }
  return json({ ok: true, pushed, mailed });
});
