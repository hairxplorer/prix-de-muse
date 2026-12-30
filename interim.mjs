// Mode dégradé temporaire (2026-12-30) : en attendant l'activation de
// Computer use sur le PC de Steven, le nouveau code tourne ici, sources
// hors Amazon (bloqué depuis un serveur), arbitrage Rebuy uniquement.
// Alertes 💯 seulement, pour ne pas doubler les alertes normales du PC.
import { chargerConfig } from './src/config.js';
import { lireSources } from './src/sources.js';
import { Memoire } from './src/store.js';
import { prixRachatRebuy, evaluerArbitrage } from './src/arbitrage.js';
import { envoyerArbitrage } from './src/notify.js';
import { pause } from './src/http.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const config = chargerConfig();
const memoire = new Memoire(new URL('./data-interim', import.meta.url).pathname, config.oubliHeures);
const journal = (m) => console.log(`[${new Date().toLocaleTimeString('fr-FR')}] ${m}`);
const SOURCES_INTERIM = ['easycash', 'rss', 'telegram', 'shopify'];

function lireJson(chemin, defaut) {
  try { return JSON.parse(readFileSync(chemin, 'utf8')); } catch { return defaut; }
}

async function passage() {
  const offres = await lireSources(config, memoire, journal, SOURCES_INTERIM);
  journal(`${offres.length} offres lues (hors Amazon)`);
  mkdirSync('data', { recursive: true });
  const vus = lireJson('data/interim-vus.json', {});
  const cache = lireJson('data/rebuy-cache.json', {});
  const candidates = offres
    .filter((o) => o.prix >= 30 && o.titre && o.url && !vus[`${o.url}|${o.prix}`])
    .sort((a, b) => (b.avant ? b.avant - b.prix : b.prix) - (a.avant ? a.avant - a.prix : a.prix))
    .slice(0, config.arbitrage.verificationsParPassage ?? 15);
  journal(`${candidates.length} candidates à vérifier chez Rebuy`);
  let alertes = 0;
  for (const offre of candidates) {
    vus[`${offre.url}|${offre.prix}`] = Date.now();
    const modele = offre.titre.replace(/\+.*$/, '').slice(0, 60);
    const cle = modele.toLowerCase();
    let rachat = cache[cle]?.t > Date.now() - 86400000 ? cache[cle].r : null;
    if (!rachat) {
      try { rachat = await prixRachatRebuy(modele, journal); } catch (e) { journal(`Rebuy ${modele} : ${e.message}`); }
      cache[cle] = { t: Date.now(), r: rachat };
      writeFileSync('data/rebuy-cache.json', JSON.stringify(cache));
      await pause(8000);
    }
    const arbitrage = rachat && evaluerArbitrage(offre, rachat.matrice, config.arbitrage);
    if (arbitrage) {
      journal(`💯 +${arbitrage.benefice} € net : ${offre.titre} à ${offre.prix} €, rebuy ${arbitrage.rachat} €`);
      const webhook = config.env.discordWebhooks?.cent || config.env.discordWebhooks?.urgent || config.env.discordWebhook;
      if (webhook) { await envoyerArbitrage(webhook, offre, arbitrage, rachat.url); alertes++; }
    }
  }
  // Purge des vus de plus de 7 jours
  for (const [k, t] of Object.entries(vus)) if (t < Date.now() - 7 * 86400000) delete vus[k];
  writeFileSync('data/interim-vus.json', JSON.stringify(vus));
  journal(`Passage terminé : ${alertes} alerte(s) 💯 envoyée(s)`);
}

if (process.argv.includes('--once')) {
  await passage();
} else {
  journal('Mode dégradé Prix de Muse : passage toutes les 15 minutes, arbitrage Rebuy hors Amazon');
  for (;;) {
    try { await passage(); } catch (e) { journal(`Erreur passage : ${e.message}`); }
    await pause(15 * 60 * 1000);
  }
}
