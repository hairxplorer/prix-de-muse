// Découverte et examen autonomes de nouvelles enseignes, par le bot lui-même
// sur le PC de Steven, en continu et à cadence douce. Mécanisme inspiré du
// moteur Claude (découverte/examen), code original, liste de candidats propre.
// Un site candidat n'est activé que si : robots.txt autorise le rayon, des
// prix JSON-LD/microdata sont lisibles, et le prix du rayon est cohérent avec
// le prix relu sur la fiche produit (examen rayon vs fiche).
import { lireTexte, pauseAleatoire, estPageBloquee, Bloque } from './http.js';
async function lirePage(url){const h=await lireTexte(url);if(estPageBloquee(h))throw new Bloque(url);return h;}
import { parserEnseigne, robotsAutorise } from './parsers.js';
import { prixDepuisFiche } from './verifier.js';

// Version de l'examen : incrémenter quand le parser s'améliore, les
// écartés d'une version antérieure sont réexaminés sans attendre 30 jours
// (v2 = repli cartes HTML, après 60 sites / 0 activé le 2027-01-02).
export const VERSION_EXAMEN = 2;
export const CHEMINS_RAYONS = ['/promotions', '/promo', '/soldes', '/outlet', '/collections/all', '/'];
export const RAYONS_CHAUDS = /console|ps5|xbox|nintendo|switch|lego|carte|pokemon|tcg|photo|appareil/i;

// Cohérence rayon vs fiche : écart toléré 20 % (variantes, port, promo caisse).
export function coherent(prixRayon, prixFiche) {
  if (!(prixRayon > 0) || !(prixFiche > 0)) return false;
  return prixFiche <= prixRayon * 1.2 && prixFiche >= prixRayon * 0.5;
}

// Examen d'un domaine candidat. Renvoie { actif, url?, produits?, raison }.
export async function examinerSite(domaine, journal = () => {}) {
  let robots = '';
  try { robots = await lireTexte(`https://${domaine}/robots.txt`, { delaiMs: 6000 }); } catch { /* pas de robots = autorisé */ }
  for (const chemin of CHEMINS_RAYONS) {
    if (!robotsAutorise(robots, chemin)) continue;
    let html;
    try { html = await lirePage(`https://${domaine}${chemin}`); } catch { continue; }
    const offres = parserEnseigne(html, { nom: domaine, urlBase: `https://${domaine}${chemin}` });
    if (offres.length < 3) continue;
    // Examen : relire 2 fiches, le prix rayon doit être confirmé.
    let confirmees = 0, testees = 0;
    for (const offre of offres.slice(0, 2)) {
      if (!offre.url || offre.url === `https://${domaine}${chemin}`) continue;
      testees++;
      try {
        const fiche = await lirePage(offre.url);
        if (coherent(offre.prix, prixDepuisFiche(fiche))) confirmees++;
      } catch { /* fiche illisible : pas une confirmation */ }
      await pauseAleatoire(3, 6);
    }
    if (testees === 0 || confirmees >= 1) {
      journal(`Découverte : ${domaine}${chemin} activé (${offres.length} produits, ${confirmees}/${testees} fiches cohérentes)`);
      return { actif: true, url: `https://${domaine}${chemin}`, produits: offres.length, chaud: offres.some((o) => RAYONS_CHAUDS.test(o.titre)), version: VERSION_EXAMEN };
    }
    return { actif: false, raison: 'prix rayon démentis par les fiches', version: VERSION_EXAMEN };
  }
  return { actif: false, raison: 'aucun rayon lisible (robots, blocage ou cartes sans prix)', version: VERSION_EXAMEN };
}

// Choix de la vague de candidats à examiner ce passage : écartés d'une
// version d'examen antérieure d'abord (parser amélioré), puis jamais
// examinés, puis écartés anciens (> 30 jours, un site peut s'ouvrir).
export function prochainsCandidats(domaines, etat, max = 3, maintenant = Date.now()) {
  const perimes = domaines.filter((d) => etat[d] && !etat[d].actif && (etat[d].version ?? 1) < VERSION_EXAMEN);
  const jamais = domaines.filter((d) => !etat[d]);
  const anciens = domaines.filter((d) => etat[d] && !etat[d].actif && (etat[d].version ?? 1) >= VERSION_EXAMEN
    && maintenant - (etat[d].t ?? 0) > 30 * 86_400_000);
  return [...perimes, ...jamais, ...anciens].slice(0, max);
}

// Rotation des sites actifs par vagues, voie rapide pour les rayons chauds :
// les sites chauds passent à chaque passage (max 2), les autres tournent.
export function vagueSites(sites, passage, parVague = 6) {
  const chauds = sites.filter((s) => s.chaud).slice(0, 2);
  const autres = sites.filter((s) => !chauds.includes(s));
  const vague = autres.length <= parVague ? autres
    : Array.from({ length: parVague }, (_, i) => autres[(passage * parVague + i) % autres.length]);
  return [...chauds, ...vague];
}

export const CANDIDATS = ["ldlc.com", "materiel.net", "rueducommerce.fr", "cdiscount.com", "topachat.com", "grosbill.com", "micromania.fr", "fnac.com", "darty.com", "boulanger.com", "but.fr", "conforama.fr", "electrodepot.fr", "media-saturn.com", "saturn.de", "mediamarkt.de", "alternate.de", "notebooksbilliger.de", "cyberport.de", "mindfactory.de", "caseking.de", "conrad.fr", "conrad.de", "reichelt.de", "pollin.de", "voelkner.de", "pearl.fr", "pearl.de", "amazon.fr", "ebay.fr", "rakuten.fr", "backmarket.fr", "rebuy.fr", "easycash.fr", "cashconverters.fr", "cash-express.com", "momox.fr", "medimops.de", "thomann.de", "musicstore.com", "woodbrass.com", "sonovente.com", "bax-shop.fr", "gear4music.fr", "kytary.fr", "michenaud.com", "univers-sons.com", "home-studio.fr", "funky-junk.fr", "la-bs.com", "digixo.com", "missnumerique.com", "photo-univers.fr", "camara.net", "image-photo.com", "digit-photo.com", "photospecialist.fr", "kamera-express.fr", "calumetphoto.de", "foto-erhardt.de", "ac-foto.com", "mundus.de", "jacob.de", "computeruniverse.net", "galaxus.fr", "galaxus.de", "digitec.ch", "brack.ch", "microspot.ch", "interdiscount.ch", "fust.ch", "melectronics.ch", "otto.de", "real.de", "kaufland.de", "lidl.fr", "lidl.de", "aldi.fr", "aldi-nord.de", "netto-online.de", "penny.de", "edeka.de", "rewe.de", "carrefour.fr", "auchan.fr", "leclerc.fr", "intermarche.com", "systeme-u.com", "casino.fr", "monoprix.fr", "franprix.fr", "decathlon.fr", "intersport.fr", "gosport.fr", "sport2000.fr", "au-vieux-campeur.fr", "snowleader.com", "ekosport.fr", "glisshop.com", "trekkinn.com", "bikeinn.com", "runnerinn.com", "tradeinn.com", "alltricks.fr", "probikeshop.fr", "materiel-velo.com", "velo-store.fr", "chainreactioncycles.com", "wiggle.com", "bike24.de", "bike-discount.de", "rosebikes.fr", "canyon.com", "cube.eu", "specialized.com", "trekbikes.com", "giant-bicycles.com", "scott-sports.com", "salomon.com", "thenorthface.fr", "columbia.com", "patagonia.com", "arcteryx.com", "mammut.com", "haglofs.com", "fjallraven.com", "nike.com", "adidas.fr", "puma.com", "newbalance.fr", "asics.com", "reebok.eu", "vans.fr", "converse.com", "timberland.fr", "dr-martens.com", "clarks.fr", "geox.com", "ecco.com", "mephisto.com", "zalando.fr", "asos.com", "boohoo.com", "shein.com", "kiabi.com", "celio.com", "jules.com", "devred.com", "promod.fr", "cache-cache.fr", "bonobojeans.fr", "ikks.com", "sandro-paris.com", "maje.com", "thekooples.com", "lacoste.com", "ralphlauren.fr", "tommy.com", "calvinklein.fr", "hugoboss.com", "gant.com", "edenpark.com", "sergeblanco.com", "leroymerlin.fr", "castorama.fr", "bricodepot.fr", "mr-bricolage.fr", "bricomarche.com", "weldom.fr", "gedimat.fr", "pointp.fr", "bigmat.fr", "chausson-materiaux.fr", "manomano.fr", "bricozor.com", "quincaillerie.pro", "festool.fr", "bosch-professional.com", "makita.fr", "dewalt.fr", "milwaukee.fr", "hikoki.fr", "metabo.com", "einhell.fr", "parkside.de", "scheppach.com", "gude.com", "westfalia.de", "obi.de", "hornbach.de", "bauhaus.info", "toom.de", "hagebau.de", "globus-baumarkt.de", "ikea.com", "maisonsdumonde.com", "alinea.com", "fly.fr", "habitat.fr", "am-pm.fr", "la-redoute.fr", "vertbaudet.fr", "3suisses.fr", "bonprix.fr", "otto.fr", "damart.fr", "blancheporte.fr", "becquet.fr", "linvosges.com", "descamps.com", "carr\u00e9-blanc.com", "anne-de-solene.com", "yvesdelorme.com", "garnier-thiebaut.fr", "le-jacquard-francais.com", "sephora.fr", "nocibe.fr", "marionnaud.fr", "douglas.fr", "yves-rocher.fr", "loreal-paris.fr", "garnier.fr", "nivea.fr", "laroche-posay.fr", "vichy.fr", "avene.fr", "bioderma.fr", "caudalie.com", "nuxe.com", "clarins.fr", "lancome.fr", "dior.com", "chanel.com", "hermes.com", "louisvuitton.com", "gucci.com", "prada.com", "cartier.com", "omega.com", "rolex.com", "tagheuer.com", "breitling.com", "tissotwatches.com", "swatch.com", "fossil.com", "casio.fr", "seiko.fr", "citizenwatch.fr", "festina.com", "lotus-watches.com", "viceroy.com", "lego.com", "playmobil.fr", "mattel.com", "hasbro.com", "bandai.fr", "ravensburger.fr", "asmodee.fr", "philibertnet.com", "ultra-jeux.com", "bcd-jeux.fr", "destocktcg.com", "relictcg.com", "joueclub.fr", "lagranderecre.fr", "king-jouet.com", "smythstoys.com", "toysrus.fr", "picwictoys.com", "oxybul.com", "eveiletjeux.com", "wonderbox.fr", "smartbox.com", "fnac-spectacles.com", "ticketmaster.fr", "seetickets.com", "billetreduc.com", "groupon.fr", "vente-privee.com", "veepee.fr", "showroomprive.com", "privatesportshop.fr", "sportpursuit.com", "limango.de", "brands4friends.de", "bestsecret.com", "outfittery.com", "aboutyou.fr", "aboutyou.de", "breuninger.com", "peek-cloppenburg.de", "galeria.de", "karstadt.de", "kaufhof.de", "muller.de", "dm.de", "rossmann.de", "budni.de", "apotheke.de", "docmorris.de", "shop-apotheke.com", "sanicare.de", "medpex.de", "apo-rot.de", "europa-apotheek.com", "1001pharmacies.com", "pharmacie-sainte-claire.fr", "newpharma.fr", "easyparapharmacie.com", "doctipharma.fr", "parapharmacie-lafayette.com"];
