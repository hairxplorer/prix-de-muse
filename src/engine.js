// Moteur anti-bruit : seuils par source, gain minimum, score de preuve.
// C'est ici que se joue la différence avec un scanner de promos à -50 %.
//
// Une offre normalisée : { titre, prix, avant, url, source,
//   type: 'humain' | 'historique' | 'boutique', erreurSignalee?, asin?, marque? }
// - humain     : Dealabs / mydealz / Telegram, des gens ont signalé l'erreur
// - historique : notre médiane maison, l'ancien prix est un vrai prix passé
// - boutique   : Shopify etc., seul le prix barré du site parle

export const PREUVE = { historique: 3, humain: 2, boutique: 1 };

const minuscule = (texte) => String(texte ?? '').toLowerCase();
const contientUn = (titre, mots) => (mots ?? []).find((mot) => mot && titre.includes(minuscule(mot)));

export function remiseDe(prix, avant) {
  if (!(prix > 0) || !(avant > prix)) return 0;
  return (1 - prix / avant) * 100;
}

export function evaluer(offre, config) {
  const seuils = config.seuils;
  const titre = minuscule(offre.titre);
  const remise = remiseDe(offre.prix, offre.avant);
  const gain = offre.avant > offre.prix ? offre.avant - offre.prix : 0;
  // Variante isolée (moitié prix de ses sœurs) : preuve intermédiaire,
  // comparable à un signalement humain.
  const preuve = Math.max(PREUVE[offre.type] ?? 1, offre.varianteIsolee ? 2 : 0, offre.chuteRecente ? 3 : 0);
  const base = { offre, remise, gain, preuve };
  const rejeter = (raison) => ({ ...base, accepte: false, raison });

  if (!(offre.prix > 0) || !(offre.avant > offre.prix)) return rejeter('prix ou ancien prix illisible');
  if (!offre.titre || offre.titre.trim().length < 8) return rejeter('titre vide ou trop court');
  if (/bonne ann|joyeux|feliz|frohes|selection|panier|lot surprise/.test(titre)) return rejeter('page promo ou sélection, pas un produit');
  // Prix aberrant (règle Claude : au-delà de 8x, suspect ; ici 20x sans erreur signalée = rejet)
  if (offre.avant / offre.prix > 8 && !offre.erreurSignalee && !offre.chuteRecente) return rejeter('prix aberrant non prouvé (plus de 8x, probablement un montant de code promo)');
  if (/expiré|expire|terminé|termine|rupture de stock|épuisé/.test(titre)) return rejeter('offre terminée');
  if (offre.type === 'humain' && offre.date && Date.now() - offre.date > (config.ageMaxHeuresHumain ?? 6) * 3_600_000) {
    return rejeter('signalement trop ancien, offre probablement terminée');
  }

  const exclu = contientUn(titre, config.motsExclus);
  if (exclu) return rejeter(`mot exclu : ${exclu}`);

  const favori = contientUn(titre, config.motsClesFavoris);
  const gonfle = contientUn(titre, config.motsCategoriesGonflees);
  let seuil;
  if (favori) seuil = seuils.favori;
  // Chute récente prouvée par notre historique : on alerte dès -30 %,
  // c'est un nouveau prix, il faut le voir avant tout le monde.
  else if (offre.chuteRecente) seuil = seuils.chuteRecente ?? 30;
  else if (offre.varianteIsolee) seuil = seuils.historique;
  else if (gonfle) seuil = seuils.prixGonfles;
  else if (offre.type === 'humain') seuil = seuils.humain;
  else if (offre.type === 'historique') seuil = seuils.historique;
  else seuil = seuils.boutique;
  if (remise < seuil) return rejeter(`remise ${remise.toFixed(0)} % sous le seuil ${seuil} %${gonfle && !favori ? ' (catégorie prix gonflés)' : ''}`);

  // Gain minimum en euros : une erreur à 3 € ne vaut pas une notification,
  // sauf remise quasi totale ou erreur confirmée par des humains.
  const erreurConfirmee = offre.type === 'humain' && offre.erreurSignalee;
  const exceptionGain = (remise >= 90 || erreurConfirmee) && gain >= 10;
  if (gain < seuils.gainMinimumEuros && !exceptionGain && !favori) {
    return rejeter(`gain ${gain.toFixed(2)} € sous le minimum ${seuils.gainMinimumEuros} €`);
  }

  // Prix barré seul, sans marque que des gens cherchent : presque toujours
  // un prix barré inventé. On rejette, même à -80 %.
  const marqueConnue = contientUn(titre, config.marquesCherchees)
    || (offre.marque && contientUn(minuscule(offre.marque), config.marquesCherchees));
  if (preuve === 1 && !marqueConnue && !favori) return rejeter('prix barré seul, marque inconnue');

  const niveau = remise >= seuils.remiseUrgente && gain >= seuils.gainUrgentEuros ? 'urgent'
    : remise >= seuils.remiseForte ? 'fort' : 'normal';
  const score = gain * (remise / 100) * preuve * (offre.chuteRecente ? 2 : 1);
  return { ...base, accepte: true, niveau, score, favori: Boolean(favori) };
}

export function trierParScore(resultats) {
  return [...resultats].sort((a, b) => b.score - a.score);
}
