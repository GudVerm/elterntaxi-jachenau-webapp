'use strict';
// Kindgerechtes Wetterbild oben auf „Fahrten“: Sonne, Wolken, Regen oder Schnee mit Gesicht,
// nachts mit Mond. Die Wetterdaten lädt app.js, hier wird nur ausgewählt und gezeichnet.

// Wettercode nach WMO (so liefert ihn Open-Meteo) -> eine von vier Szenen
function sceneKind(code) {
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 51) return 'rain'; // Niesel, Regen, Schauer, Gewitter
  if (code >= 2) return 'cloud'; // bewölkt, Nebel
  return 'sun';
}

const SCENE_TEXT = {
  sun: ['Die Sonne lacht!', 'Der Mond passt auf dich auf!'],
  cloud: ['Die Wolken gehen spazieren!', 'Die Wolken schlafen schon!'],
  rain: ['Plitsch, platsch, es regnet!', 'Plitsch, platsch, es regnet!'],
  snow: ['Juhu, es schneit!', 'Pssst, es schneit!'],
};
const SCENE_TIP = { rain: 'Regenjacke nicht vergessen!', snow: 'Mütze und Handschuhe an!' };

function sceneText(cur) {
  const kind = sceneKind(cur.weather_code);
  const c = cur.weather_code;
  const t = Math.round(cur.temperature_2m);
  let title = SCENE_TEXT[kind][cur.is_day ? 0 : 1];
  if (c === 45 || c === 48) title = 'Huch, alles voller Nebel!';
  if (c >= 95) title = 'Rumpel, pumpel, ein Gewitter!';
  const tip = SCENE_TIP[kind] || (t <= 5 ? 'Zieh dich warm an!' : t >= 25 ? 'Trinkflasche nicht vergessen!' : 'Gute Fahrt!');
  return { kind, title, tip, temp: `${String(t).replace('-', '−')} °C` };
}

const svg = (cls, box, body) => `<svg class="${cls}" viewBox="${box}" aria-hidden="true" focusable="false">${body}</svg>`;

// Freundliches Gesicht um den Punkt (x, y); schlafend mit geschlossenen Augen
const face = (x, y, asleep = false) => `<g fill="none" stroke="#3b2f2a" stroke-width="2.6" stroke-linecap="round">
  ${asleep ? `<path d="M${x - 15} ${y}q4 4 8 0M${x + 7} ${y}q4 4 8 0"/>`
    : `<g class="blink" fill="#3b2f2a" stroke="none"><circle cx="${x - 11}" cy="${y}" r="3.2"/><circle cx="${x + 11}" cy="${y}" r="3.2"/></g>`}
  <path d="M${x - 7} ${y + 8}q7 ${asleep ? 5 : 8} 14 0"/></g>
  <g fill="#ff8f8f" opacity=".65"><circle cx="${x - 19}" cy="${y + 7}" r="4"/><circle cx="${x + 19}" cy="${y + 7}" r="4"/></g>`;

const cloudShape = (fill) => `<path fill="${fill}" d="M32 86a22 22 0 0 1-3-43.8A30 30 0 0 1 86 32a23 23 0 0 1 32 18 18.5 18.5 0 0 1-3 36z"/>`;
const sunFriend = () => svg('friend', '0 0 120 120', `<g class="rays" stroke="#f4a51c" stroke-width="7" stroke-linecap="round">
  ${Array.from({ length: 10 }, (_, i) => `<path d="M60 14V5" transform="rotate(${i * 36} 60 60)"/>`).join('')}</g>
  <circle cx="60" cy="60" r="37" fill="#ffcf3f"/>${face(60, 57)}`);
const moonFriend = () => svg('friend', '0 0 120 120', `<circle cx="60" cy="64" r="37" fill="#ffe9a8"/>
  <g fill="#f3d583"><circle cx="42" cy="88" r="4"/><circle cx="78" cy="90" r="5"/></g>${face(60, 66, true)}
  <path d="M27 48C34 20 62 8 98 26c-8 0-12 4-9 22-18-10-42-10-62 0z" fill="#6d8fe0"/>
  <path d="M26 50c20-11 45-11 66 0" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round"/><circle cx="100" cy="28" r="7" fill="#fff"/>`);
const cloudFriend = (fill, asleep) => svg('friend', '0 0 140 100', cloudShape(fill) + face(72, 57, asleep));

// Begleiter auf der Wiese
const BUDDY = {
  sun: () => svg('buddy', '0 0 90 60', `<g stroke="#2f7d4f" stroke-width="3" stroke-linecap="round"><path d="M16 60V38M42 60V30M68 60V42"/></g>
    ${[[16, 34, '#e2574c'], [42, 26, '#fff'], [68, 38, '#b56bd6']].map(([x, y, c]) => `<g fill="${c}">${[0, 72, 144, 216, 288]
    .map((a) => `<circle cx="${x}" cy="${y - 7}" r="5" transform="rotate(${a} ${x} ${y})"/>`).join('')}</g><circle cx="${x}" cy="${y}" r="4" fill="#f4b740"/>`).join('')}`),
  cloud: () => svg('buddy', '0 0 90 60', `<g stroke="#3b2f2a" stroke-width="5" stroke-linecap="round"><path d="M34 46v11M56 46v11"/></g>
    <g fill="#fff"><circle cx="30" cy="34" r="13"/><circle cx="44" cy="26" r="14"/><circle cx="58" cy="33" r="13"/><circle cx="44" cy="39" r="13"/></g>
    <ellipse cx="70" cy="27" rx="10" ry="12" fill="#4a3d38"/><path d="M61 20l-7 3M78 20l7 3" stroke="#4a3d38" stroke-width="5" stroke-linecap="round"/>
    <g fill="#fff"><circle cx="66.5" cy="25" r="2.6"/><circle cx="73.5" cy="25" r="2.6"/><circle cx="70" cy="15" r="5"/></g>`),
  rain: () => svg('buddy', '0 0 90 60', `<path d="M58 45V12" stroke="#7a5200" stroke-width="3" stroke-linecap="round"/>
    <path d="M22 22C26 4 44 0 54 0s28 4 32 22c-6-5-11-5-16 0-5-5-11-5-16 0-5-5-11-5-16 0-5-5-10-5-16 0z" fill="#e2574c"/>
    <ellipse cx="42" cy="48" rx="19" ry="12" fill="#58b05c"/><circle cx="34" cy="33" r="7" fill="#58b05c"/><circle cx="50" cy="33" r="7" fill="#58b05c"/>
    <circle cx="34" cy="32" r="4" fill="#fff"/><circle cx="50" cy="32" r="4" fill="#fff"/><circle cx="34" cy="32" r="2" fill="#3b2f2a"/><circle cx="50" cy="32" r="2" fill="#3b2f2a"/>
    <path d="M33 45q9 7 18 0" fill="none" stroke="#25602a" stroke-width="2.5" stroke-linecap="round"/><path d="M52 50l8-6" stroke="#58b05c" stroke-width="5" stroke-linecap="round"/>`),
  snow: () => svg('buddy', '0 0 90 60', `<g stroke="#7a5200" stroke-width="2.5" stroke-linecap="round"><path d="M31 38l-14-8M59 38l14-10"/></g>
    <g fill="#fff" stroke="#c3d6e4" stroke-width="1.5"><circle cx="45" cy="45" r="16"/><circle cx="45" cy="22" r="11"/></g>
    <path d="M35 13h20M39 12V2h12v10z" fill="#3b2f2a" stroke="#3b2f2a" stroke-width="2.5" stroke-linecap="round"/>
    <g fill="#3b2f2a"><circle cx="41" cy="20" r="1.7"/><circle cx="49" cy="20" r="1.7"/><circle cx="45" cy="42" r="1.8"/><circle cx="45" cy="50" r="1.8"/></g>
    <path d="M45 23l11 3-11 1z" fill="#f08a24"/><path d="M35 31q10 5 20 0M53 32l3 11" fill="none" stroke="#e2574c" stroke-width="5" stroke-linecap="round"/>`),
};

const taxi = () => svg('taxi', '0 0 120 64', `<path d="M6 50V36q0-6 7-7l12-2 9-15q3-5 9-5h31q6 0 9 5l9 15 14 3q8 2 8 9v11z" fill="#f4b740"/>
  <path d="M37 27l7-12h13v12zM62 15h12l7 12H62z" fill="#e8f6fc"/>
  <g><circle cx="50" cy="23" r="5.5" fill="#f3c7a0"/><path d="M44 22q0-7 6-7t6 7q-6-4-12 0z" fill="#6b3f22"/><circle cx="70" cy="23" r="5.5" fill="#e0a878"/><path d="M64 22q0-7 6-7t6 7q-6-4-12 0z" fill="#2c211c"/>
  <g fill="#3b2f2a"><circle cx="48" cy="23.5" r=".9"/><circle cx="52" cy="23.5" r=".9"/><circle cx="68" cy="23.5" r=".9"/><circle cx="72" cy="23.5" r=".9"/></g></g>
  <path d="M34 27h55M59.5 27v23" stroke="#c98a12" stroke-width="2"/><rect x="50" y="1" width="19" height="7" rx="2" fill="#1b5a40"/>
  <circle cx="110" cy="38" r="3.5" fill="#fff6d8"/><g class="wheel"><circle cx="30" cy="51" r="10" fill="#33302e"/><circle cx="30" cy="51" r="4" fill="#dfe5e1"/></g>
  <g class="wheel"><circle cx="90" cy="51" r="10" fill="#33302e"/><circle cx="90" cy="51" r="4" fill="#dfe5e1"/></g>`);

// Berge und Straße; wird auf jede Breite gezogen
const land = () => `<svg class="land" viewBox="0 0 400 90" preserveAspectRatio="none" aria-hidden="true" focusable="false">
  <path class="far" d="M0 52 60 18l44 28 52-38 66 44 54-30 58 28 66-32v72H0z"/>
  <path class="near" d="M0 52c70-22 130-14 200 0s140 12 200-8v46H0z"/><path class="road" d="M0 74h400v16H0z"/></svg>`;

// Tropfen, Flocken oder Sterne; feste, aber unregelmäßige Folge, damit keine Muster entstehen
const bits = (cls, n) => `<div class="${cls}" aria-hidden="true">${Array.from({ length: n }, (_, i) =>
  `<i style="--x:${((i * 61.8) % 100).toFixed(1)}%;--y:${(i * i * 37 + 11) % 100};--d:${((i * i * 0.737) % 3).toFixed(2)}s"></i>`).join('')}</div>`;

function weatherScene(cur) {
  const { kind, title, tip, temp } = sceneText(cur);
  const night = !cur.is_day;
  const friend = kind === 'sun' ? (night ? moonFriend() : sunFriend())
    : cloudFriend(kind === 'rain' ? '#8fa6b5' : '#ffffff', night && kind !== 'rain');
  // „Leicht bewölkt“: Die Sonne (oder der Mond) schaut hinter der Wolke hervor
  const peek = cur.weather_code === 2 ? `<svg class="peek" viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="28" fill="${night ? '#ffe9a8' : '#ffcf3f'}"/></svg>` : '';
  return `<section class="scene ${kind}${night ? ' night' : ''}" aria-label="Wetter gerade">
    ${night && kind === 'sun' ? bits('stars', 22) : ''}${land()}
    <div class="friend-box ${kind}">${peek}${friend}</div>
    ${BUDDY[kind]()}${taxi()}
    ${kind === 'rain' ? bits('drops', 26) : kind === 'snow' ? bits('flakes', 30) : ''}
    <div class="scene-text"><strong>${title}</strong><span>${temp} in der Jachenau</span><span>${tip}</span></div>
  </section>`;
}
