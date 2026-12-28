// Historique de prix MAISON : construit au fil des passages.
// Chaque relevé (Amazon, Shopify, enseignes) est stocké en JSON local.
// Référence d'un produit = médiane des relevés précédents du même ASIN
// (ou de la même URL), vendeur par vendeur quand il est connu.
// Une chute contre cette médiane vaut preuve 3/3 : c'est un vrai prix passé,
// pas un prix barré que le site peut gonfler.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RACINE } from './config.js';

export function mediane(valeurs) {
  if (!valeurs.length) return null;
  const triees = [...valeurs].sort((a, b) => a - b);
  const milieu = Math.floor(triees.length / 2);
  return triees.length % 2 ? triees[milieu] : (triees[milieu - 1] + triees[milieu]) / 2;
}

export function cleProduit(offre) {
  if (offre.asin) return `asin:${offre.pays ?? ''}:${offre.asin}${offre.vendeur ? `|${offre.vendeur.toLowerCase()}` : ''}`;
  if (offre.url) return `url:${offre.url.split('?')[0]}`;
  return null;
}

export class Historique {
  constructor(dossier = join(RACINE, 'data'), reglages = {}) {
    this.chemin = join(dossier, 'historique.json');
    this.relevesMinimum = reglages.relevesMinimum ?? 3;
    this.conservationMs = (reglages.joursConservation ?? 90) * 86_400_000;
    this.maxParProduit = reglages.relevesMaxParProduit ?? 200;
    try {
      this.produits = existsSync(this.chemin) ? JSON.parse(readFileSync(this.chemin, 'utf8')) : {};
    } catch {
      this.produits = {};
    }
  }

  // Référence avant le passage en cours : médiane des relevés précédents.
  // Renvoie null tant qu'on n'a pas assez de recul (le bot apprend).
  reference(offre) {
    const cle = cleProduit(offre);
    const produit = cle && this.produits[cle];
    if (!produit || produit.releves.length < this.relevesMinimum) return null;
    const prix = produit.releves.map((r) => r.prix).filter((p) => p > 0);
    if (prix.length < this.relevesMinimum) return null;
    return { mediane: mediane(prix), releves: prix.length, plusBas: Math.min(...prix) };
  }

  // Dernier prix connu et son âge : la clé des « nouveaux prix ».
  // Amazon ne trie pas par prix récemment modifié, donc c'est notre
  // historique qui voit la chute entre deux passages.
  dernierReleve(offre) {
    const cle = cleProduit(offre);
    const produit = cle && this.produits[cle];
    if (!produit?.releves?.length) return null;
    return produit.releves[produit.releves.length - 1];
  }

  // Enrichit une offre avec notre historique : si la référence est fiable,
  // elle remplace le prix barré comme « avant » et la preuve passe à 3/3.
  // Une chute de 30 % ou plus depuis le dernier relevé (< 48 h) est
  // marquée chuteRecente, même sans assez de recul pour une médiane.
  enrichir(offre, maintenant = Date.now()) {
    if (!(offre.prix > 0)) return offre;
    const ref = this.reference(offre);
    const dernier = this.dernierReleve(offre);
    const chuteRecente = Boolean(dernier && dernier.prix > 0
      && offre.prix <= dernier.prix * 0.7
      && maintenant - dernier.t < 48 * 3_600_000);
    if (!ref && !chuteRecente) return offre;
    const avant = Math.max(ref?.mediane ?? 0, chuteRecente ? dernier.prix : 0);
    return {
      ...offre,
      avant,
      avantBarre: offre.avant ?? null,
      type: 'historique',
      historique: ref ?? { mediane: dernier.prix, releves: 1, plusBas: dernier.prix },
      ...(chuteRecente && { chuteRecente: true, dernierPrix: dernier.prix, dernierT: dernier.t }),
    };
  }

  noter(offres, maintenant = Date.now()) {
    let modifies = 0;
    for (const offre of offres) {
      const cle = cleProduit(offre);
      if (!cle || !(offre.prix > 0)) continue;
      const produit = this.produits[cle] ?? { titre: offre.titre, releves: [] };
      produit.titre = offre.titre;
      // Un relevé par passage et par prix : on n'écrase pas l'historique
      // avec 50 fois le même prix dans la même heure.
      const dernier = produit.releves[produit.releves.length - 1];
      if (dernier && dernier.prix === offre.prix && maintenant - dernier.t < 3_600_000) continue;
      produit.releves.push({ t: maintenant, prix: offre.prix, ...(offre.vendeur && { vendeur: offre.vendeur }) });
      produit.releves = produit.releves
        .filter((r) => maintenant - r.t < this.conservationMs)
        .slice(-this.maxParProduit);
      this.produits[cle] = produit;
      modifies += 1;
    }
    if (modifies) {
      mkdirSync(dirname(this.chemin), { recursive: true });
      writeFileSync(this.chemin, JSON.stringify(this.produits));
    }
    return modifies;
  }

  get taille() {
    return Object.keys(this.produits).length;
  }
}

// Variante anormalement moins chère que ses sœurs dans le même passage :
// même produit (titre débarrassé de la couleur/taille), prix <= 50 % de la
// médiane des autres variantes. Signal classique d'erreur de prix Amazon.
const baseTitre = (titre) => String(titre ?? '').toLowerCase()
  .replace(/\b(noir|blanc|rouge|bleu|vert|gris|argent|or|rose|jaune|violet|black|white|red|blue|grey|gray|silver|gold)\b/g, '')
  .replace(/\b\d+(?:[.,]\d+)?\s*(?:go|gb|to|tb|ml|l|cm|mm|pouces?|")\b/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 60);

export function marquerVariantesIsolees(offres) {
  const groupes = new Map();
  for (const offre of offres) {
    if (!(offre.prix > 0)) continue;
    const base = baseTitre(offre.titre);
    if (base.length < 15) continue;
    if (!groupes.has(base)) groupes.set(base, []);
    groupes.get(base).push(offre);
  }
  for (const offre of offres) {
    const soeurs = (groupes.get(baseTitre(offre.titre)) ?? []).filter((o) => o !== offre && o.asin !== offre.asin);
    if (soeurs.length < 2) continue;
    const medianeSoeurs = mediane(soeurs.map((o) => o.prix));
    if (medianeSoeurs && offre.prix <= medianeSoeurs * 0.5) {
      offre.varianteIsolee = true;
      if (!offre.historique) offre.avant = Math.max(offre.avant ?? 0, medianeSoeurs);
    }
  }
  return offres;
}
