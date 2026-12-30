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
