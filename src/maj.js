// Mise à jour automatique comme le bot de Claude : au lancement, le bot
// télécharge la dernière version du code depuis GitHub public et se
// relance si quelque chose a changé. Aucun secret dans le dépôt :
// le .env local n'est jamais touché.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const BASE = 'https://raw.githubusercontent.com/hairxplorer/prix-de-muse/main/';
const FICHIERS = [
  'config.json', 'package.json', 'LANCER LE SCAN.bat',
  'src/config.js', 'src/engine.js', 'src/history.js', 'src/http.js',
  'src/main.js', 'src/maj.js', 'src/notify.js', 'src/parsers.js',
  'src/sitemap.js', 'src/sources.js', 'src/store.js', 'src/traduire.js',
];
export async function miseAJour(journal = console.log) {
  let changes = 0;
  for (const fichier of FICHIERS) {
    try {
      const reponse = await fetch(BASE + fichier.split('/').map(encodeURIComponent).join('/'),
        { signal: AbortSignal.timeout(10000), headers: { 'cache-control': 'no-cache' } });
      if (!reponse.ok) continue;
      const distant = await reponse.text();
      let local = null;
      try { local = readFileSync(new URL(`../${fichier}`, import.meta.url), 'utf8'); } catch {}
      if (local !== distant) {
        mkdirSync(dirname(new URL(`../${fichier}`, import.meta.url).pathname), { recursive: true });
        writeFileSync(new URL(`../${fichier}`, import.meta.url), distant);
        changes++;
      }
    } catch {}
  }
  if (changes) journal(`Mise à jour : ${changes} fichier(s) récupéré(s) depuis GitHub, relance...`);
  return changes;
}
