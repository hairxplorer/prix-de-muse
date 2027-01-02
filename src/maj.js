// Mise à jour automatique comme le bot de Claude : au lancement et
// toutes les 30 minutes, le bot télécharge la dernière version du code
// depuis GitHub public et se relance si quelque chose a changé.
// Aucun secret dans le dépôt : le .env local n'est jamais touché.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://raw.githubusercontent.com/hairxplorer/prix-de-muse/main/';
const FICHIERS = [
  'config.json', 'package.json', 'LANCER LE SCAN.bat',
  'src/config.js', 'src/engine.js', 'src/history.js', 'src/http.js',
  'src/main.js', 'src/maj.js', 'src/arbitrage.js', 'src/prixdefou.js', 'src/marketplaces.js', 'src/rebuy-scan.js', 'src/verifier.js', 'src/rebuy-catalogue.js', 'src/autostart.js', 'src/notify.js', 'src/parsers.js',
  'src/sitemap.js', 'src/sources.js', 'src/store.js', 'src/traduire.js', 'src/rebuy-fullscan.js', 'src/vraies-affaires.js', 'src/modeles.js', 'src/regroupement.js', 'src/decouverte.js', 'src/sportsdirect.js',
];
export async function miseAJour(journal = console.log) {
  let changes = 0;
  for (const fichier of FICHIERS) {
    try {
      const reponse = await fetch(BASE + fichier.split('/').map(encodeURIComponent).join('/'),
        { signal: AbortSignal.timeout(10000), headers: { 'cache-control': 'no-cache' } });
      if (!reponse.ok) continue;
      const distant = await reponse.text();
      const chemin = join(RACINE, fichier);
      let local = null;
      try { local = readFileSync(chemin, 'utf8'); } catch {}
      if (local !== distant) {
        mkdirSync(dirname(chemin), { recursive: true });
        writeFileSync(chemin, distant);
        changes++;
      }
    } catch (e) {
      journal(`Mise à jour ${fichier} : échec (${e.message})`);
    }
  }
  if (changes) journal(`Mise à jour : ${changes} fichier(s) récupéré(s) depuis GitHub, relance...`);
  return changes;
}
