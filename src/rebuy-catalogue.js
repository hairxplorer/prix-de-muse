// Fichier complet des prix de rachat Rebuy (priorité Steven 2026-12-31) :
// catalogue /vendre entier via sitemaps, matrice par produit, export
// data/rebuy-rachats.json + .csv. Tourne sur le PC, cadence douce,
// reprise où on s'était arrêté. Le barème vérifié sert à estimer les
// fiches non encore lues, étiqueté estimé.
import { lireTexte, pause } from './http.js';
import { parserMatriceRachat, matriceDepuisPrixVente } from './arbitrage.js';
import { parserSitemap, parserPrixVente } from './rebuy-scan.js';
import { gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

export function ratiosProduit(vente, matrice) {
  if (!vente || !matrice) return null;
  const r = {};
  for (const etat of ['correct','bon','tresBon','commeNeuf']) if (matrice[etat]) r[etat] = +(matrice[etat] / vente).toFixed(3);
  return r;
}

export async function construireCatalogue(journal = () => {}, maxFiches = 20) {
  let catalogue = {};
  if (existsSync('data/rebuy-rachats.json')) { try { catalogue = JSON.parse(readFileSync('data/rebuy-rachats.json','utf8')); } catch {} }
  const index = await fetch('https://www.rebuy.fr/fr_categorized_sitemap_index-1.xml.gz', { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' } });
  const sitemaps = parserSitemap(gunzipSync(Buffer.from(await index.arrayBuffer())).toString('utf8')).filter(u => u.includes('green_'));
  let lues = 0;
  for (const sm of sitemaps) {
    if (lues >= maxFiches) break;
    const rep = await fetch(sm, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' } });
    if (!rep.ok) continue;
    const urls = parserSitemap(gunzipSync(Buffer.from(await rep.arrayBuffer())).toString('utf8')).filter(u => u.includes('/vendre/') && !catalogue[u]);
    for (const url of urls.slice(0, maxFiches - lues)) {
      try {
        const html = await lireTexte(url);
        const matrice = parserMatriceRachat(html);
        const vente = parserPrixVente(html);
        catalogue[url] = { titre: url.split('/').pop().replace(/_\d+$/,'').replace(/-/g,' '), vente, matrice, ratios: ratiosProduit(vente, matrice), estimee: !matrice, luLe: new Date().toISOString() };
        lues++;
      } catch (e) { journal(`Catalogue Rebuy échec fiche : ${e.message}`); }
      await pause(8000);
    }
  }
  writeFileSync('data/rebuy-rachats.json', JSON.stringify(catalogue, null, 1));
  const lignes = ['titre;vente;correct;bon;tresBon;commeNeuf;url'];
  for (const [url, p] of Object.entries(catalogue)) lignes.push([p.titre, p.vente ?? '', p.matrice?.correct ?? '', p.matrice?.bon ?? '', p.matrice?.tresBon ?? '', p.matrice?.commeNeuf ?? '', url].join(';'));
  writeFileSync('data/rebuy-rachats.csv', lignes.join('\n'));
  journal(`Catalogue Rebuy : ${Object.keys(catalogue).length} produits au fichier (+${lues} ce passage)`);
  return catalogue;
}
