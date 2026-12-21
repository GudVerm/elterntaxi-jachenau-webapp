// HTML-Vorlage für Benachrichtigungs-Mails im Stil der Webseite (Bergwald-Grün, Sonnengelb, Berge).
// Tabellen und Inline-Styles, damit es auch in Outlook und Gmail gut aussieht.
import { LOGO_PNG, MOUNTAINS_PNG } from './assets.ts';

export type Inline = { cid: string; contentType: string; base64: string; filename: string };
export type Rendered = { html: string; text: string; inline: Inline[] };

const C = { brand: '#1b5a40', brandDark: '#0f3a29', brandLight: '#dcefe4', sun: '#f4b740', sunLight: '#fdf1d6', sunDark: '#7a5200',
  red: '#b42318', redLight: '#fdecea', text: '#16201b', muted: '#56645d', line: '#e1e6e2', bg: '#f5f6f2' };
const FONT = "Figtree, 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif";

// Art der Nachricht -> Etikett und Farbe
const KIND: Record<string, { label: string; fg: string; bg: string; cta: string }> = {
  booking: { label: 'Neue Buchung', fg: C.brandDark, bg: C.brandLight, cta: 'Mitfahrer ansehen' },
  unbooked: { label: 'Storniert', fg: C.red, bg: C.redLight, cta: 'Meine Fahrten öffnen' },
  removed: { label: 'Buchung entfernt', fg: C.red, bg: C.redLight, cta: 'Andere Fahrt suchen' },
  cancelled: { label: 'Fahrt abgesagt', fg: C.red, bg: C.redLight, cta: 'Andere Fahrt suchen' },
  new_ride: { label: 'Neue Fahrt', fg: C.brandDark, bg: C.brandLight, cta: 'Platz buchen' },
  new_series: { label: 'Regelmäßige Fahrt', fg: C.brandDark, bg: C.brandLight, cta: 'Fahrten ansehen' },
  picked_up: { label: 'Eingestiegen', fg: C.sunDark, bg: C.sunLight, cta: 'Fahrt ansehen' },
  arrived: { label: 'Angekommen', fg: C.brandDark, bg: C.brandLight, cta: 'Fahrt ansehen' },
  approved: { label: 'Freigegeben', fg: C.brandDark, bg: C.brandLight, cta: 'Zur App' },
  return_ride: { label: 'Rückfahrt', fg: C.brandDark, bg: C.brandLight, cta: 'Rückfahrt buchen' },
  departed: { label: 'Losgefahren', fg: C.sunDark, bg: C.sunLight, cta: 'Fahrt ansehen' },
  delay: { label: 'Live-Status', fg: C.sunDark, bg: C.sunLight, cta: 'Fahrt ansehen' },
  absent: { label: 'Fährt nicht mit', fg: C.red, bg: C.redLight, cta: 'Meine Fahrten öffnen' },
  no_arrival: { label: 'Ankunft fehlt', fg: C.red, bg: C.redLight, cta: 'Fahrt ansehen' },
  seat: { label: 'Kindersitz', fg: C.sunDark, bg: C.sunLight, cta: 'Fahrt ansehen' },
  pickup: { label: 'Abholung', fg: C.brandDark, bg: C.brandLight, cta: 'Ansehen' },
  feedback: { label: 'Feedback', fg: C.brandDark, bg: C.brandLight, cta: 'Feedback ansehen' },
  thanks: { label: 'Dankeschön', fg: C.sunDark, bg: C.sunLight, cta: 'Meine Fahrten öffnen' },
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function renderEmail(n: { kind: string; title: string; body: string }, link: string, settingsLink: string): Rendered {
  const k = KIND[n.kind] ?? { label: 'Hinweis', fg: C.brandDark, bg: C.brandLight, cta: 'Zur App' };
  // Erste Zeile ist meist "Mo 22.12., 07:15 · Start → Ziel" bzw. ein Satz; jede Zeile wird ein eigener Absatz
  const lines = n.body.split('\n').filter(Boolean);
  const bodyHtml = lines.map((l, i) => {
    const isRide = / · .+ → /.test(l);
    const isReason = /^Grund: /.test(l);
    if (isRide) {
      const [when, route] = l.split(' · ');
      const [from, to] = route.split(' → ');
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border:1px solid ${C.line};border-radius:12px;border-collapse:separate">
        <tr><td style="padding:14px 16px;font-family:${FONT}">
          <div style="font-size:13px;font-weight:700;color:${C.muted};text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">${esc(when)}</div>
          <div style="font-size:16px;color:${C.text};line-height:1.5"><span style="color:${C.brand}">&#9675;</span>&nbsp; ${esc(from)}<br>
          <span style="color:${C.brand}">&#9679;</span>&nbsp; <strong>${esc(to ?? '')}</strong></div></td></tr></table>`;
    }
    if (isReason) {
      return `<p style="margin:0 0 16px;padding:12px 14px;background:${C.redLight};border-radius:10px;font-family:${FONT};font-size:15px;color:${C.red}">
        <strong>Grund:</strong> ${esc(l.slice(7))}</p>`;
    }
    return `<p style="margin:0 0 ${i === lines.length - 1 ? 0 : 12}px;font-family:${FONT};font-size:16px;line-height:1.55;color:${C.text}">${esc(l)}</p>`;
  }).join('');

  const html = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${esc(n.title)}</title></head>
<body style="margin:0;padding:0;background:${C.bg}">
<div style="display:none;max-height:0;overflow:hidden">${esc(lines.join(' – ').slice(0, 140))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;border-collapse:separate;overflow:hidden;box-shadow:0 2px 8px rgba(16,40,28,.08)">
    <tr><td style="background:${C.brand};padding:20px 24px 4px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="padding-right:12px"><img src="cid:logo" width="44" height="44" alt="" style="display:block;border:0;border-radius:10px"></td>
        <td style="font-family:${FONT};line-height:1.1"><div style="font-size:20px;font-weight:800;color:#ffffff">Elterntaxi</div>
          <div style="font-size:12px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:${C.sun}">Jachenau</div></td>
      </tr></table></td></tr>
    <tr><td style="background:${C.brand};padding:0;line-height:0"><img src="cid:berge" width="560" alt="" style="display:block;width:100%;height:auto;border:0"></td></tr>
    <tr><td style="padding:8px 28px 8px">
      <span style="display:inline-block;padding:4px 12px;border-radius:999px;background:${k.bg};color:${k.fg};font-family:${FONT};font-size:12px;font-weight:700">${esc(k.label)}</span>
      <h1 style="margin:12px 0 16px;font-family:${FONT};font-size:24px;line-height:1.25;font-weight:800;color:${C.text}">${esc(n.title)}</h1>
      ${bodyHtml}
    </td></tr>
    ${link ? `<tr><td style="padding:20px 28px 28px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:12px;background:${C.sun}">
        <a href="${esc(link)}" style="display:inline-block;padding:13px 24px;font-family:${FONT};font-size:16px;font-weight:700;color:#3b2800;text-decoration:none;border-radius:12px">${esc(k.cta)} &rarr;</a>
      </td></tr></table></td></tr>` : '<tr><td style="padding:12px"></td></tr>'}
    <tr><td style="padding:16px 28px 22px;border-top:1px solid ${C.line};font-family:${FONT};font-size:12px;line-height:1.5;color:${C.muted}">
      Gemeinsam zur Schule – Mitfahrbörse für Eltern in der Jachenau.<br>
      Du bekommst diese E-Mail, weil du sie in der App eingeschaltet hast.
      ${settingsLink ? `<a href="${esc(settingsLink)}" style="color:${C.brand}">Benachrichtigungen ändern</a>` : 'Ändern unter Profil → Benachrichtigungen.'}
    </td></tr>
  </table>
</td></tr></table></body></html>`;

  const text = `${n.title}\n\n${n.body}\n\n${link ? `${k.cta}: ${link}\n\n` : ''}--\nElterntaxi Jachenau – Mitfahrbörse für Eltern in der Jachenau.\n` +
    `Benachrichtigungen ändern: ${settingsLink || 'in der App unter Profil → Benachrichtigungen'}`;
  return {
    html, text,
    inline: [
      { cid: 'logo', contentType: 'image/png', base64: LOGO_PNG, filename: 'logo.png' },
      { cid: 'berge', contentType: 'image/png', base64: MOUNTAINS_PNG, filename: 'berge.png' },
    ],
  };
}
