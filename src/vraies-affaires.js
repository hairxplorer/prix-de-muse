// Vraies affaires arbitrage Rebuy (profil FZ de Steven, 2027-01-01) :
// achat bas (≤ 350 €), gain net ≥ 80 € en bon état, gagnant ou quasi
// neutre même déclassé « correct ». Croisement LOCAL contre le
// catalogue complet data/rebuy-rachats.json (prix exacts par variante,
// rafraîchi par le full scan hebdomadaire) : aucun appel Rebuy par
// passage. Sources : Leboncoin + Vinted depuis le PC, rotation douce,
// backoff sur 403/429. Exclusions Steven : pas de téléphones, pas de
// produits Apple, pas d'écouteurs.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { chercherLeboncoin, chercherVinted } from './marketplaces.js';
import { pauseAleatoire } from './http.js';

export const REGLAGES_DEFAUT = {
  prixMax: 350, gainMinBon: 80, passageMinutes: 20,
  recherchesParPassage: 2, ratioMax: 4.5,
};

const CATEGORIES_EXCLUES = new Set(['mobile', 'apple', 'tablette', 'casques-et-ecouteurs', 'ipod', 'mac-mini']);
const TITRE_EXCLU = /iphone|ipad|macbook|apple|airpods|écouteur|ecouteur|smartphone|téléphone|telephone/i;
// Pour pièces / défauts rédhibitoires : Rebuy refuserait ou déclasserait fort.
const DEFAUT = /pour pièces|pour pieces|hs\b|ne s'allume pas|ne fonctionne pas|écran cassé|ecran casse|mycélium|mycelium|objectif rayé|optique rayée|démonté|demonte|à réparer|a reparer|bloqué icloud|icloud bloqué/i;
const COULEURS = ['noir', 'blanc', 'argent', 'gris', 'bleu', 'rouge', 'vert', 'jaune', 'rose', 'violet', 'orange', 'marron', 'beige', 'or', 'titane', 'anthracite'];

export const normaliser = (s) => String(s ?? '').toLowerCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Familles chassées : terme de recherche + motif de correspondance
// catalogue/annonce. Fautes et titres génériques inclus. Le prix
// plafond de chaque recherche est calculé depuis le catalogue :
// min(350, meilleur rachat bon − gain visé − frais).
export const FAMILLES = [
  { terme: 'canon g7x', motif: /g7 ?x/ },
  { terme: 'canon g7 x', motif: /g7 ?x/ },
  { terme: 'sony rx100', motif: /rx ?100/ },
  { terme: 'lumix fz2000', motif: /fz ?2000/ },
  { terme: 'lumix fz1000', motif: /fz ?1000/ },
  { terme: 'sony rx10', motif: /rx ?10(?!0)/ },
  { terme: 'lumix lx100', motif: /lx ?100/ },
  { terme: 'fujifilm x100', motif: /x ?100(?!0)/ },
  { terme: 'fujifilm x-t4', motif: /x ?t ?4/ },
  { terme: 'fujifilm x-t3', motif: /x ?t ?3/ },
  { terme: 'canon eos r', motif: /eos r/ },
  { terme: 'sony a7', motif: /alpha 7|a7/ },
  { terme: 'nikon z6', motif: /nikon z ?6/ },
  { terme: 'appareil photo bridge', motif: /fz ?1000|fz ?2000|rx ?10(?!0)/ },
  { terme: 'apareil photo', motif: /g7 ?x|rx ?100|fz ?1000|fz ?2000|lx ?100/ },
  { terme: 'appareil photo', motif: /g7 ?x|rx ?100|fz ?1000|fz ?2000|lx ?100|x ?100(?!0)/ },
  { terme: 'je m\'en débarrasse appareil photo', motif: /g7 ?x|rx ?100|fz ?1000|fz ?2000|lx ?100/ },
  { terme: 'cadeau non désiré appareil photo', motif: /g7 ?x|rx ?100|fz ?1000|fz ?2000/ },
  { terme: 'ps5', motif: /playstation 5/ },
  { terme: 'xbox series x', motif: /xbox series x/ },
  { terme: 'steam deck oled', motif: /steam deck oled/ },
  { terme: 'rog ally x', motif: /rog ally x/ },
  { terme: 'legion go', motif: /legion go/ },
  { terme: 'garmin fenix', motif: /fenix/ },
  { terme: 'gopro hero', motif: /gopro hero/ },
];

export function chargerCatalogue(chemin = join(process.cwd(), 'data', 'rebuy-rachats.json')) {
  if (!existsSync(chemin)) return [];
  try {
    const lignes = JSON.parse(readFileSync(chemin, 'utf8'));
    return (Array.isArray(lignes) ? lignes : []).filter((r) =>
      r && r.bon > 0 && !CATEGORIES_EXCLUES.has(r.categorie) && !TITRE_EXCLU.test(r.titre ?? ''));
  } catch { return []; }
}

// Recherches effectives : plafond par famille déduit du catalogue.
// Une famille sans ligne rachetable ≥ gain+plafond bas est sautée.
export function recherchesDepuisCatalogue(catalogue, reglages = REGLAGES_DEFAUT) {
  const recherches = [];
  for (const famille of FAMILLES) {
    const lignes = catalogue.filter((r) => famille.motif.test(normaliser(r.titre)));
    if (!lignes.length) continue;
    const meilleurBon = Math.max(...lignes.map((r) => r.bon));
    const prixMax = Math.min(reglages.prixMax, Math.floor(meilleurBon - reglages.gainMinBon - 12));
    if (prixMax < 50) continue;
    recherches.push({ ...famille, prixMax, meilleurBon });
  }
  return recherches;
}

// Correspondance annonce -> lignes catalogue de la famille, variante
// prudente : couleur différente exclue ; couleur non précisée et
// écarts de rachat importants = on retient le rachat le plus bas et
// on signale « variante à confirmer ».
export function correspondances(offre, catalogue, famille) {
  const titre = normaliser(`${offre.titre} ${offre.description ?? ''}`);
  let lignes = catalogue.filter((r) => famille.motif.test(normaliser(r.titre)));
  // Modèle précis : si l'annonce nomme une génération (mark ii, iii,
  // vii, oled, 1 to...), ne garder que les lignes qui la portent.
  const generations = ['mark ii', 'mark iii', 'mark iv', 'vii', 'vi', 'oled', 'pro', 'ultra', 'sapphire'];
  for (const g of generations) {
    if (titre.includes(g) && lignes.some((r) => normaliser(r.titre).includes(g))) {
      lignes = lignes.filter((r) => normaliser(r.titre).includes(g));
    }
  }
  const couleurAnnonce = COULEURS.find((c) => new RegExp(`\\b${c}\\b`).test(titre));
  if (couleurAnnonce) {
    const memes = lignes.filter((r) => normaliser(`${r.titre} ${r.variante}`).includes(couleurAnnonce));
    if (memes.length) lignes = memes;
  }
  return lignes;
}

export function fraisEstimes(offre) {
  // Leboncoin : service 1,99 € + livraison ~5,98 €. Vinted : protection
  // acheteur ~5 % + port. Envoi vers Rebuy : gratuit.
  return offre.source === 'Vinted' ? Math.round((offre.prix * 0.05 + 4) * 100) / 100 : 7.97;
}

export function evaluerVraieAffaire(offre, catalogue, famille, reglages = REGLAGES_DEFAUT) {
  if (!offre?.titre || !(offre.prix >= 20) || offre.prix > reglages.prixMax) return null;
  if (TITRE_EXCLU.test(offre.titre)) return null;
  if (DEFAUT.test(`${offre.titre} ${offre.description ?? ''}`)) return null;
  // Le modèle doit être nommé dans l'annonce : un titre générique seul
  // ne prouve pas le modèle, pas d'alerte sur une devinette.
  if (!famille.motif.test(normaliser(`${offre.titre} ${offre.description ?? ''}`))) return null;
  const lignes = correspondances(offre, catalogue, famille);
  if (!lignes.length) return null;
  // Ligne prudente : plus bas rachat bon parmi les variantes possibles.
  const ligne = lignes.reduce((a, b) => (b.bon < a.bon ? b : a));
  const total = Math.round((offre.prix + fraisEstimes(offre)) * 100) / 100;
  const gainBon = Math.round((ligne.bon - total) * 100) / 100;
  if (gainBon < reglages.gainMinBon) return null;
  const ratio = Math.round((ligne.bon / total) * 100) / 100;
  if (ratio > reglages.ratioMax) return null; // prix aberrant / appât probable
  const gainCorrect = Math.round(((ligne.correct ?? 0) - total) * 100) / 100;
  const ecartVariantes = Math.max(...lignes.map((r) => r.bon)) - ligne.bon;
  return {
    ligne, total, gainBon, gainCorrect, ratio,
    varianteAConfirmer: lignes.length > 1 && ecartVariantes > 30,
    verdict: gainCorrect >= 0
      ? '🟢 Vraie affaire : gagnante même déclassée correct'
      : gainCorrect >= -30
        ? '🟡 Grosse affaire, quasi neutre si déclassée correct'
        : '🟠 Gain élevé mais perte si déclassée correct : état à prouver',
  };
}

// Boucle arrière-plan : rotation des recherches, 2 par passage,
// Leboncoin + Vinted, pauses longues, backoff 2 h max sur refus.
let boucleLancee = false;
export function demarrerScanVraiesAffaires({ config, memoire, journal = () => {}, envoyer, cheminCatalogue } = {}) {
  if (boucleLancee) return;
  boucleLancee = true;
  const reglages = { ...REGLAGES_DEFAUT, ...(config?.arbitrage?.vraiesAffaires ?? {}) };
  let index = 0;
  (async () => {
    for (;;) {
      try {
        const catalogue = chargerCatalogue(cheminCatalogue);
        if (catalogue.length < 1000) {
          journal(`Vraies affaires : catalogue Rebuy absent/incomplet (${catalogue.length} lignes), nouvel essai dans 1 h (le full scan le construit)`);
          await pauseAleatoire(3600, 3600);
          continue;
        }
        const recherches = recherchesDepuisCatalogue(catalogue, reglages);
        const lot = Array.from({ length: Math.min(reglages.recherchesParPassage, recherches.length) },
          (_, i) => recherches[(index + i) % recherches.length]);
        index = (index + lot.length) % Math.max(1, recherches.length);
        for (const recherche of lot) {
          for (const [nom, chercher] of [['Leboncoin', chercherLeboncoin], ['Vinted', chercherVinted]]) {
            const clePause = `vraies-affaires:${nom.toLowerCase()}`;
            if (memoire?.enPause(clePause)) { journal(`Vraies affaires ${nom} : en pause anti-blocage`); continue; }
            try {
              const annonces = await chercher(recherche.terme, recherche.prixMax);
              let retenues = 0;
              for (const offre of annonces) {
                const evaluation = evaluerVraieAffaire(offre, catalogue, recherche, reglages);
                if (!evaluation || memoire?.dejaVue(offre)) continue;
                retenues++;
                journal(`💯 Vraie affaire +${evaluation.gainBon} € bon / ${evaluation.gainCorrect} € correct : ${offre.titre} à ${offre.prix} € (${nom})`);
                if (envoyer) await envoyer(offre, evaluation);
                memoire?.noter(offre);
              }
              journal(`Vraies affaires ${nom} « ${recherche.terme} » ≤ ${recherche.prixMax} € : ${annonces.length} annonces, ${retenues} retenue(s)`);
              memoire?.noterSucces(clePause);
            } catch (e) {
              const refus = /403|429|503/.test(e.message);
              const pauseMs = refus ? 2 * 3600 * 1000 : 3600 * 1000;
              memoire?.noterEchec(clePause, pauseMs);
              journal(`Vraies affaires ${nom} « ${recherche.terme} » : ${e.message}, pause ${pauseMs / 3600000} h`);
            }
            await pauseAleatoire(20, 40);
          }
        }
      } catch (e) {
        journal(`Vraies affaires : ${e.message}, nouvel essai au prochain passage`);
      }
      await pauseAleatoire(reglages.passageMinutes * 60, reglages.passageMinutes * 60 + 120);
    }
  })();
}
