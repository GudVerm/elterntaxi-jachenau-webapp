// Baut die statische Seite für GitHub Pages nach dist/: eigene Dateien aus public/ plus Bibliotheken.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
const pkgDir = (name) => path.dirname(require.resolve(`${name}/package.json`, { paths: [root] }));

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });
fs.cpSync(path.join(pkgDir('leaflet'), 'dist'), path.join(out, 'vendor', 'leaflet'), { recursive: true });
fs.mkdirSync(path.join(out, 'vendor', 'figtree'), { recursive: true });
const figtree = pkgDir('@fontsource-variable/figtree');
fs.copyFileSync(path.join(figtree, 'wght.css'), path.join(out, 'vendor', 'figtree', 'wght.css'));
fs.cpSync(path.join(figtree, 'files'), path.join(out, 'vendor', 'figtree', 'files'), {
  recursive: true, filter: (f) => !/\.woff$/.test(f) || /\.woff2$/.test(f),
});
// supabase-js liefert kein package.json-Export, daher über den Hauptpfad suchen
const sbMain = require.resolve('@supabase/supabase-js', { paths: [root] });
const sbUmd = path.join(sbMain.slice(0, sbMain.lastIndexOf(`${path.sep}dist${path.sep}`)), 'dist', 'umd', 'supabase.js');
fs.copyFileSync(sbUmd, path.join(out, 'vendor', 'supabase.js'));

// Optional: Verbindung aus Umgebungsvariablen (z. B. GitHub-Variablen) statt aus public/config.js
if (process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY) {
  fs.writeFileSync(path.join(out, 'config.js'), `window.ELTERNTAXI_CONFIG = ${JSON.stringify({
    supabaseUrl: process.env.SUPABASE_URL, supabaseKey: process.env.SUPABASE_PUBLISHABLE_KEY }, null, 2)};\n`);
}
// Versionsnummer an eigene Dateien hängen, damit Browser nach einem Update nicht alte Dateien aus dem Cache nehmen
const version = (process.env.GITHUB_SHA || Date.now().toString(36)).slice(0, 10);
const indexFile = path.join(out, 'index.html');
fs.writeFileSync(indexFile, fs.readFileSync(indexFile, 'utf8')
  .replace(/(src|href)="((?:vendor\/[^"]+|config|api|app|style)\.(?:js|css))"/g, `$1="$2?v=${version}"`));
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`Seite gebaut: ${path.relative(root, out)}/`);
