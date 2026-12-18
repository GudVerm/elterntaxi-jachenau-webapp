// Haltestellen der Buslinie 395 (Lenggries – Jachenau – Niedernach/Einsiedl)
// Koordinaten: © OpenStreetMap-Mitwirkende (ODbL), Reihenfolge laut MVV-Fahrplan Linie 395.
// "jachenau: true" = Haltestelle liegt im Gemeindegebiet Jachenau.
const STOPS = [
  { id: 'lenggries-schule',      name: 'Lenggries, Schule',                 lat: 47.6819971, lon: 11.5819740, jachenau: false },
  { id: 'lenggries-bahnhof',     name: 'Lenggries, Bahnhof',                lat: 47.6802860, lon: 11.5740603, jachenau: false },
  { id: 'hirschbachbruecke',     name: 'Hirschbachbrücke',                  lat: 47.6731755, lon: 11.5814644, jachenau: false },
  { id: 'alpenrose',             name: 'Lenggries, Alpenrose/Wegscheider Str.', lat: 47.6818479, lon: 11.5704371, jachenau: false },
  { id: 'brauneckbahn',          name: 'Lenggries, Brauneckbahn',           lat: 47.6762969, lon: 11.5544942, jachenau: false },
  { id: 'abzw-kotalm',           name: 'Wegscheid, Abzw. Kotalm',           lat: 47.6643162, lon: 11.5754901, jachenau: false },
  { id: 'wegscheid-mitte',       name: 'Wegscheid, Mitte',                  lat: 47.6632129, lon: 11.5773813, jachenau: false },
  { id: 'pfaffensteffl',         name: 'Pfaffensteffl',                     lat: 47.6610271, lon: 11.5791677, jachenau: false },
  { id: 'bretonenbruecke',       name: 'Bretonenbrücke',                    lat: 47.6575923, lon: 11.5807003, jachenau: false },
  { id: 'langeneck',             name: 'Langeneck',                         lat: 47.6505664, lon: 11.5817909, jachenau: false },
  { id: 'leger',                 name: 'Leger',                             lat: 47.6397903, lon: 11.5765936, jachenau: false },
  { id: 'letten',                name: 'Letten',                            lat: 47.6296477, lon: 11.5290050, jachenau: false },
  { id: 'tannern',               name: 'Tannern',                           lat: 47.6278373, lon: 11.5165858, jachenau: true },
  { id: 'orth',                  name: 'Orth',                              lat: 47.6184886, lon: 11.5033078, jachenau: true },
  { id: 'petern',                name: 'Petern',                            lat: 47.6154543, lon: 11.4993558, jachenau: true },
  { id: 'hinterbichl',           name: 'Hinterbichl',                       lat: 47.6103486, lon: 11.4881182, jachenau: true },
  { id: 'hoefen',                name: 'Höfen',                             lat: 47.6076803, lon: 11.4839356, jachenau: true },
  { id: 'baecker',               name: 'Bäcker',                            lat: 47.6041684, lon: 11.4671068, jachenau: true },
  { id: 'wieden',                name: 'Wieden',                            lat: 47.6029445, lon: 11.4513604, jachenau: true },
  { id: 'laich',                 name: 'Laich',                             lat: 47.6045352, lon: 11.4408813, jachenau: true },
  { id: 'jachenau-post',         name: 'Jachenau, Post',                    lat: 47.6058154, lon: 11.4342230, jachenau: true },
  { id: 'jachenau-muehle',       name: 'Jachenau, Mühle',                   lat: 47.5991739, lon: 11.4241671, jachenau: true },
  { id: 'niedernach',            name: 'Niedernach',                        lat: 47.5864504, lon: 11.3949086, jachenau: true },
  { id: 'einsiedl',              name: 'Einsiedl',                          lat: 47.5710232, lon: 11.3047868, jachenau: true },
];

const STOP_IDS = new Set(STOPS.map((s) => s.id));

module.exports = { STOPS, STOP_IDS };
