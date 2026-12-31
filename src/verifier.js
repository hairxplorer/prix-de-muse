// Vérification fiche avant alerte (méthode coureur pro, 2026-12-31) :
// on ouvre la page marchande, on relit le prix réel. Si la fiche dit
// plus cher que l'alerte, l'offre est terminée ou fausse : pas d'envoi.
import { lireTexte } from './http.js';

export function prixDepuisFiche(html) {
  const prix = [];
  for (const m of html.matchAll(/"price"\s*:\s*"?([\d]+(?:[.,]\d+)?)"?/g)) prix.push(parseFloat(m[1].replace(',', '.')));
  for (const m of html.matchAll(/itemprop="price"[^>]*content="([\d.,]+)"/g)) prix.push(parseFloat(m[1].replace(',', '.')));
  for (const m of html.matchAll(/property="product:price:amount"[^>]*content="([\d.,]+)"/g)) prix.push(parseFloat(m[1].replace(',', '.')));
  const valides = prix.filter((p) => p > 0 && p < 100000);
  return valides.length ? Math.min(...valides) : null;
}

export async function verifierFiche(offre) {
  if (!offre.url || /dealabs|mydealz|chollometro|t\.me/.test(offre.url)) return { ok: true, note: 'source communautaire, fiche non vérifiable directement' };
  try {
    const html = await lireTexte(offre.url);
    const prixFiche = prixDepuisFiche(html);
    if (prixFiche == null) return { ok: true, note: 'prix fiche illisible, alerte maintenue avec prudence' };
    if (prixFiche > offre.prix * 1.2) return { ok: false, prixFiche, note: `fiche à ${prixFiche} €, offre terminée ou fausse` };
    return { ok: true, prixFiche, note: `prix confirmé sur fiche : ${prixFiche} €` };
  } catch (e) {
    return { ok: true, note: `fiche inaccessible (${e.message}), alerte maintenue` };
  }
}
