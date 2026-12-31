// Arbitrage Rebuy : acheter moins cher que le prix de rachat garanti.
// Rebuy n'affiche aucun prix dans ses listes ; la matrice de prix par
// état est embarquée dans la page fiche (recalcul instantané dans le
// questionnaire). On lit les montants embarqués, on trie, et on retient
// l'état prudent (bon état), jamais « comme neuf ».
// Bénéfice net = rachat prudent - prix d'achat - port estimé.
// Si Rebuy déclasse l'état à l'inspection, retour gratuit : risque borné.
import { lireTexte } from './http.js';

const ETATS = ['correct', 'bon', 'tresBon', 'commeNeuf'];

// Extrait les prix de rachat embarqués dans le HTML d'une fiche rebuy.
// Cherche les montants en centimes dans le JSON embarqué (clés price/
// amount/payout...) et les montants en euros affichés. Retourne la
// matrice triée {correct, bon, tresBon, commeNeuf} ou null.
export function parserMatriceRachat(html) {
  const montants = new Set();
  const reCentimes = /"(?:price|amount|payout|offerPrice|buybackPrice|value)"\s*:\s*(\d{3,7})\b/g;
  for (const m of html.matchAll(reCentimes)) {
    const v = Number(m[1]) / 100;
    if (v >= 5 && v <= 5000) montants.add(Math.round(v * 100) / 100);
  }
  const reEuros = /(\d{1,4})[.,](\d{2})\s*€/g;
  for (const m of html.matchAll(reEuros)) {
    const v = Number(`${m[1]}.${m[2]}`);
    if (v >= 5 && v <= 5000) montants.add(v);
  }
  // La matrice d'état : 4 prix croissants proches (correct -> comme neuf,
  // écart total rarement > 2x). On cherche le meilleur quadruplet.
  const tries = [...montants].sort((a, b) => a - b);
  let meilleur = null;
  for (let i = 0; i + 3 < tries.length; i++) {
    const q = tries.slice(i, i + 4);
    if (q[3] / q[0] <= 2.2 && q[1] > q[0] && q[2] > q[1] && q[3] > q[2] && (!meilleur || q[3]/q[0] < meilleur[3]/meilleur[0])) meilleur = q;
  }
  if (!meilleur) return null;
  return Object.fromEntries(ETATS.map((e, i) => [e, meilleur[i]]));
}

// Liens produits d'une page recherche/catégorie rebuy /vendre.
export function parserLiensRebuy(html) {
  const liens = new Set();
  for (const m of html.matchAll(/href="(\/vendre\/[a-z0-9-]+\/[a-z0-9-]+_\d+)"/g)) liens.add(m[1]);
  for (const m of html.matchAll(/"(\/vendre\/[a-z0-9-]+\/[a-z0-9-]+_\d+)"/g)) liens.add(m[1]);
  return [...liens];
}

export function evaluerArbitrage(offre, matrice, { portEstime = 6, beneficeMin = 15, margeMin = 0.2 } = {}) {
  if (!matrice) return null;
  const rachat = matrice.bon; // état prudent
  const benefice = rachat - offre.prix - portEstime;
  if (benefice < beneficeMin || benefice / offre.prix < margeMin) return null;
  return { rachat, benefice: Math.round(benefice * 100) / 100, matrice };
}

// Cherche le modèle sur rebuy, ouvre la première fiche plausible,
// retourne {url, matrice} ou null. Cache 24 h côté appelant.
export async function prixRachatRebuy(modele, journal = () => {}) {
  const recherche = `https://www.rebuy.fr/vendre/rechercher?query=${encodeURIComponent(modele)}`;
  const html = await lireTexte(recherche);
  const liens = parserLiensRebuy(html);
  if (!liens.length) { journal(`Rebuy : aucun produit pour « ${modele} »`); return null; }
  const url = `https://www.rebuy.fr${liens[0]}`;
  const fiche = await lireTexte(url);
  const matrice = parserMatriceRachat(fiche);
  if (!matrice) journal(`Rebuy : matrice illisible sur ${url}`);
  return matrice ? { url, matrice } : null;
}

// Easy Cash bons-plans : produits d'occasion à prix cassé, la source
// qui a donné le Lumix FZ2000 à 119,99 € racheté 254,43 € par Rebuy.
export function parserEasyCash(html) {
  const liens = new Map();
  for (const m of html.matchAll(/href="(https:\/\/bons-plans\.easycash\.fr\/[a-z0-9-]+\/[a-z0-9-]+-(\d{9}))"/g)) {
    if (!liens.has(m[2])) liens.set(m[2], m[1]);
  }
  const offres = [];
  const vus = new Set();
  const re = /"name":"([^"]+)","id":"(\d{9})","brand":"([^"]*)","price":"([0-9.]+)"/g;
  for (const m of html.matchAll(re)) {
    const [, nom, id, , prix] = m;
    if (vus.has(id) || !liens.has(id)) continue;
    vus.add(id);
    offres.push({ titre: nom.replace(/\\u([0-9a-f]{4})/gi, (_, c) => String.fromCharCode(parseInt(c, 16))),
      prix: Number(prix), url: liens.get(id), source: 'Easy Cash bons-plans' });
  }
  return offres;
}

// Barème de marge Rebuy (idée de Steven, 2026-12-30) : le rachat par état
// est un pourcentage du prix de vente Rebuy. Calibré sur GoPro Hero
// (vente 149 € : correct 38,2 %, bon 48,7 %, très bon 59,8 %, comme neuf
// 62,8 %). Estimation marquée comme telle ; à recalibrer par catégorie.
// Barème vérifié sur 15 produits le 2026-12-31 : PAS universel, par catégorie.
// Médianes bon état : photo/Apple/tablette 55-61 %, téléphones 42-61 %,
// consoles 41 %, audio 23-31 %. Plancher prudent = consoles.
export const BAREME_RACHAT = { correct: 0.29, bon: 0.41, tresBon: 0.46, commeNeuf: 0.51 };
export const BAREMES_CATEGORIE = {
  photo: { correct: 0.44, bon: 0.58, tresBon: 0.68, commeNeuf: 0.74 },
  apple: { correct: 0.44, bon: 0.55, tresBon: 0.62, commeNeuf: 0.65 },
  telephone: { correct: 0.31, bon: 0.44, tresBon: 0.58, commeNeuf: 0.60 },
  console: { correct: 0.29, bon: 0.41, tresBon: 0.46, commeNeuf: 0.51 },
  audio: { correct: 0.21, bon: 0.27, tresBon: 0.32, commeNeuf: 0.34 },
};
export function baremePour(titre) {
  const t = String(titre ?? '').toLowerCase();
  if (/canon|nikon|sony a|fujifilm|panasonic|gopro|eos|lumix|rx100/.test(t)) return BAREMES_CATEGORIE.photo;
  if (/iphone|ipad|macbook|apple watch/.test(t)) return BAREMES_CATEGORIE.apple;
  if (/galaxy|pixel|xiaomi|smartphone/.test(t)) return BAREMES_CATEGORIE.telephone;
  if (/ps5|playstation|xbox|nintendo|switch/.test(t)) return BAREMES_CATEGORIE.console;
  if (/airpods|casque|ecouteur|wh-1000|enceinte/.test(t)) return BAREMES_CATEGORIE.audio;
  return BAREME_RACHAT;
}
export function matriceDepuisPrixVente(prixVente, bareme = BAREME_RACHAT) {
  if (!(prixVente > 0)) return null;
  const m = {};
  for (const [etat, ratio] of Object.entries(bareme)) m[etat] = Math.round(prixVente * ratio * 100) / 100;
  m.estimee = true;
  return m;
}

// Nettoie un titre d'offre pour la recherche Rebuy : enlève emojis,
// prix et mentions parasites, et écarte ce que Rebuy ne rachète pas
// (offres bancaires, cartes à collectionner, abonnements...).
// Retourne null si l'offre ne vaut pas une vérification.
const HORS_RACHAT = /souscription|compte bancaire|carte bancaire|abonnement|forfait|pokemon|pokémon|carte à collectionner|congelateur|congélateur|réfrigérateur|refrigerateur|lave-linge|lave-vaisselle|four encastrable|matelas|canapé|canape/i;
export function nettoyerModele(titre) {
  if (!titre || HORS_RACHAT.test(titre)) return null;
  const propre = titre
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}️]/gu, ' ')
    .replace(/\d+[.,]?\d*\s*€/g, ' ')
    .replace(/\b(statt|au lieu de|statt|UVP|RRP)\b/gi, ' ')
    .replace(/\+.*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim();
  return propre.length >= 8 ? propre : null;
}
