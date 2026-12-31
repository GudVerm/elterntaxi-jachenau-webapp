// Wetterbild: richtige Szene und passender Spruch zum Wettercode (ohne Browser)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'wetterbild.js'), 'utf8'), ctx);
const cur = (weather_code, temperature_2m = 10, is_day = 1) => ({ weather_code, temperature_2m, is_day });

test('Wettercodes landen in der richtigen Szene', () => {
  const kinds = { sun: [0, 1], cloud: [2, 3, 45, 48], rain: [51, 57, 61, 67, 80, 82, 95, 99], snow: [71, 73, 75, 77, 85, 86] };
  for (const [kind, codes] of Object.entries(kinds)) for (const c of codes) assert.equal(ctx.sceneKind(c), kind, `Code ${c}`);
});

test('Spruch, Temperatur und Nachtbild passen', () => {
  assert.equal(ctx.sceneText(cur(73, -2.4)).temp, '−2 °C');
  assert.equal(ctx.sceneText(cur(0, -0.3)).temp, '0 °C');
  assert.match(ctx.sceneText(cur(95)).title, /Gewitter/);
  assert.match(ctx.sceneText(cur(61)).tip, /Regenjacke/);
  assert.match(ctx.weatherScene(cur(0, 3, 0)), /scene sun night/);
  assert.match(ctx.sceneText(cur(0, 3, 0)).title, /Mond/);
  assert.doesNotMatch(ctx.weatherScene(cur(0)), /night/);
});
