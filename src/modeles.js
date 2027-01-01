// Mémoire des prix par modèle normalisé, tous magasins confondus.
const BRUIT = /\b(pour|avec|sans|neuf|occasion|promo|soldes|livraison|gratuit|officiel|garantie|ans|noir|blanc|gris|bleu|rouge|vert|rose|argent|or)\b/g;
const ACCESSOIRE = /^(coque|housse|étui|etui|câble|cable|chargeur|support|protection|film|verre|bracelet|sangle|adaptateur)\b/i;
export function cleModele(titre) {
  const t = String(titre ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (ACCESSOIRE.test(t.trim())) return null;
  const ref = t.match(/\b[a-z]{1,4}-?\d{2,}[a-z0-9-]*\b/)?.[0] ?? '';
  const capacite = t.match(/\b(\d+)\s*(go|to|gb|tb|pouces?|")\b/)?.[0]?.replace(/\s/g, '') ?? '';
  const mots = t.replace(BRUIT, ' ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((m) => m.length > 2 && !/^\d+$/.test(m));
  if (!ref && mots.length < 2) return null;
  if (ref) { const i = mots.findIndex((m) => ref.includes(m)); return [mots[i-1] ?? mots[0], ref, capacite].filter(Boolean).join('|'); }
  return [...mots.slice(0, 4), capacite].filter(Boolean).join('|');
}
export class MemoireModeles {
  constructor(releves = {}) { this.releves = releves; }
  noter(offre, maintenant = Date.now()) {
    const cle = cleModele(offre.titre);
    if (!cle || !(offre.prix > 0)) return;
    (this.releves[cle] ??= []).push({ prix: offre.prix, magasin: offre.source ?? '?', t: maintenant });
    this.releves[cle] = this.releves[cle].filter((r) => maintenant - r.t < 30 * 86_400_000).slice(-60);
  }
  comparer(offre) {
    const cle = cleModele(offre.titre);
    const autres = (this.releves[cle] ?? []).filter((r) => r.magasin !== offre.source);
    if (!autres.length) return { ailleurs: [], mediane: null };
    const parMagasin = new Map();
    for (const r of autres) if (!parMagasin.has(r.magasin) || r.prix < parMagasin.get(r.magasin)) parMagasin.set(r.magasin, r.prix);
    const ailleurs = [...parMagasin].map(([magasin, prix]) => ({ magasin, prix })).sort((a, b) => a.prix - b.prix);
    const prix = ailleurs.map((a) => a.prix).sort((a, b) => a - b);
    return { ailleurs, mediane: prix[Math.floor(prix.length / 2)] };
  }
  anomalie(offre) {
    const { ailleurs, mediane } = this.comparer(offre);
    return ailleurs.length >= 2 && mediane && offre.prix <= mediane / 2 ? { ailleurs, mediane, remise: Math.round((1 - offre.prix / mediane) * 100) } : null;
  }
}
