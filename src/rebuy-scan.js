// Scan du catalogue Rebuy (idée de Steven, 2026-12-31) : sitemap ->
// fiches /vendre -> matrice de rachat + prix de vente. On cherche les
// anomalies : rachat anormalement haut vs prix de vente (ratio bon état
// > 55 %, ou rachat >= vente = glitch), donc des produits à acheter
// ailleurs au prix du marché et revendre à Rebuy au-dessus.
import { parserMatriceRachat } from './arbitrage.js';

export function parserSitemap(xml) {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
}

export function anomalieRachat(prixVente, matrice) {
  if (!prixVente || !matrice?.bon) return null;
  const ratio = matrice.bon / prixVente;
  if (matrice.bon >= prixVente) return { type: 'glitch', ratio };
  if (ratio > 0.55) return { type: 'rachat-eleve', ratio };
  return null;
}

export function parserPrixVente(html) {
  const m = html.match(/"price"\s*:\s*"?(\d+(?:[.,]\d+)?)"?/) || html.match(/(\d{2,4}[.,]\d{2})\s*€/);
  return m ? Number(m[1].replace(',', '.')) : null;
}

import { lireTexte, pause } from './http.js';
import { gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';

// Scan réel : sitemap catégorie -> fiches /vendre en rotation douce.
// État persisté : data/rebuy-scan.json (curseur + anomalies vues).
const CATEGORIES = ['green_action-cams-1','green_compacts-et-bridges-1','green_photos-et-cameras-1','green_playstation-5-1','green_nintendo-switch-2-1','green_smartwatches-1','green_casques-et-ecouteurs-1','green_tablette-1','green_audio-et-hifi-1','green_enceintes-1'];
export async function scanRebuy(journal = () => {}, maxFiches = 8) {
  let etat = { curseur: 0, vues: {} };
  try { etat = JSON.parse(readFileSync('data/rebuy-scan.json', 'utf8')); } catch {}
  const cat = CATEGORIES[etat.curseur % CATEGORIES.length];
  etat.curseur += 1;
  const anomalies = [];
  try {
    const rep = await fetch(`https://www.rebuy.fr/sitemaps/${cat}.xml.gz`, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' } });
    if (!rep.ok) throw new Error(`sitemap ${rep.status}`);
    const xml = gunzipSync(Buffer.from(await rep.arrayBuffer())).toString('utf8');
    const urls = parserSitemap(xml).filter((u) => u.includes('/vendre/'));
    journal(`Rebuy scan ${cat} : ${urls.length} fiches, ${maxFiches} vérifiées ce passage`);
    const debut = (etat.curseur * maxFiches) % Math.max(1, urls.length);
    for (const url of urls.slice(debut, debut + maxFiches)) {
      try {
        const html = await lireTexte(url);
        const matrice = parserMatriceRachat(html);
        const prixVente = parserPrixVente(html);
        const anomalie = anomalieRachat(prixVente, matrice);
        if (anomalie && !etat.vues[url]) {
          etat.vues[url] = Date.now();
          anomalies.push({ url, matrice, prixVente, ...anomalie, titre: url.split('/').pop().replace(/_\d+$/, '').replace(/-/g, ' ') });
        }
      } catch (e) { journal(`Rebuy fiche échec : ${e.message}`); }
      await pause(8000);
    }
  } catch (e) { journal(`Rebuy scan échec : ${e.message}`); }
  writeFileSync('data/rebuy-scan.json', JSON.stringify(etat));
  return anomalies;
}
