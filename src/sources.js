// Sources scrapées en direct, autonomes : aucun service tiers payant,
// ni Keepa ni CamelCamelCamel. Amazon, Dealabs, Telegram, Shopify et
// enseignes génériques, lus depuis l'IP du PC à cadence raisonnable.
// Refus ou captcha = arrêt propre de la source, backoff exponentiel,
// reprise automatique après pause. Aucun contournement.
import { lireTexte, pause, pauseAleatoire, ErreurHttp, Bloque, estPageBloquee } from './http.js';
import { parserRss, parserTelegram, parserShopify, parserAmazon, parserOffresVendeursAmazon, parserEnseigne, robotsAutorise } from './parsers.js';
import { parserSitemap, estIndexSitemap, urlsFraiches } from './sitemap.js';
import { parserEasyCash } from './arbitrage.js';
import { chercherLeboncoin, chercherVinted } from './marketplaces.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const _decouverte = await import('./decouverte.js').catch(() => ({}));

const HEURE = 3_600_000;

export function etatSources(config) {
  const s = config.sources;
  const lignes = [];
  const actif = (nom, ok, detail) => lignes.push({ nom, actif: ok, detail });
  actif('Amazon en direct (scraping)', s.amazon.actif,
    `pays ${s.amazon.pays.join(', ')}, ${s.amazon.pages.length} pages deals/coupons, ${s.amazon.recherches.length} recherches, ${s.amazon.warehouse.length} Warehouse par pays`);
  actif('RSS (Dealabs, mydealz, Chollometro)', s.rss.actif, `${s.rss.flux.length} flux`);
  actif('Telegram public', s.telegram.actif, s.telegram.canaux.map((c) => `@${c}`).join(', '));
  actif('Boutiques Shopify', s.shopify.actif, s.shopify.boutiques.map((b) => b.nom).join(', '));
  actif('Enseignes génériques', s.enseignes.actif && s.enseignes.sites.length > 0,
    s.enseignes.sites.length ? s.enseignes.sites.map((x) => x.nom).join(', ') : 'aucun site dans config.json (sources.enseignes.sites)');
  actif('Surveillance sitemap (pages fraîches)', s.surveillance?.actif,
    `${s.surveillance?.sites?.length ?? 0} sitemaps, lastmod < ${s.surveillance?.fenetreHeures ?? 6} h`);
  actif('Historique de prix maison', true, 'médiane locale des relevés, aucune clé, aucun service tiers');
  return lignes;
}

// Pause après échec : exponentielle (1 h, 2 h, 4 h... max 24 h) sur
// refus/captcha, 1 h sur panne réseau simple.
function pauseApresEchec(memoire, nom, erreur) {
  const refus = erreur instanceof Bloque || (erreur instanceof ErreurHttp && [403, 429, 503].includes(erreur.statut));
  const echecs = (memoire.etat[nom]?.echecs ?? 0) + 1;
  const pauseMs = refus ? Math.min(2 * HEURE, HEURE * 2 ** (echecs - 1)) : HEURE;
  memoire.noterEchec(nom, pauseMs);
  return Math.round(pauseMs / HEURE);
}

async function lirePage(url, options) {
  const html = await lireTexte(url, options);
  if (estPageBloquee(html)) throw new Bloque(url);
  return html;
}

async function sourceAmazon(config, memoire, journal) {
  const reglages = config.sources.amazon;
  const offres = [];
  for (const pays of reglages.pays) {
    const nom = `amazon:${pays}`;
    const jusqua = memoire.enPause(nom);
    if (jusqua) {
      journal(`Amazon ${pays} : en pause jusqu'à ${new Date(jusqua).toLocaleString('fr-FR')} (blocage précédent)`);
      continue;
    }
    const base = `https://www.amazon.${pays}`;
    // Catégories en rotation : on voit beaucoup plus large qu'avec des
    // mots-clés. Amazon n'a pas de tri « prix récemment modifié » :
    // on alterne prix croissant (les erreurs remontent) et dernières
    // arrivées (pages fraîchement mises à jour), et notre historique
    // maison repère les chutes récentes passage après passage.
    const categories = reglages.categories ?? [];
    const parPassage = Math.max(1, reglages.categoriesParPassage ?? 6);
    const passage = Math.floor(Date.now() / ((config.cadencesSecondes?.amazon ?? 900) * 1000));
    const debut = categories.length ? (passage * parPassage) % categories.length : 0;
    const rotation = Array.from({ length: Math.min(parPassage, categories.length) },
      (_, i) => categories[(debut + i) % categories.length]);
    const tri = passage % 2 ? 'date-desc-rank' : 'price-asc-rank';
    const pages = [
      ...(reglages.pages.length ? [reglages.pages[passage % reglages.pages.length]] : []).map((p) => ({ nom: p.nom, url: `${base}${p.chemin}` })),
      ...rotation.map((cat) => ({
        nom: `catégorie ${cat.nom} (${tri === 'date-desc-rank' ? 'dernières arrivées' : 'prix croissant'})`,
        url: `${base}/s?i=${encodeURIComponent(cat.rayon)}${cat.motsCles ? `&k=${encodeURIComponent(cat.motsCles)}` : ''}&s=${tri}`,
      })),
      // Recherche triée par prix croissant : les erreurs remontent en premier.
      ...(pays === 'fr' ? reglages.recherches : []).map((r) => ({
        nom: `recherche « ${r.motsCles} »`,
        url: r.url ?? `${base}/s?k=${encodeURIComponent(r.motsCles)}&s=price-asc-rank`,
      })),
      // Warehouse / seconde main Amazon.
      // Autres vendeurs / occasion des ASIN surveillés (retours Warehouse).
      ...(reglages.asinsSurveilles ?? []).map((a) => ({
        nom: `autres vendeurs ${a.titre ?? a.asin}`,
        url: `${base}/dp/${a.asin}?aod=1`,
        asinSurveille: a,
      })),
      ...Array.from({length: Math.min(reglages.warehouseParPassage ?? 6, reglages.warehouse.length)},
        (_,i)=>reglages.warehouse[(passage*(reglages.warehouseParPassage ?? 6)+i)%reglages.warehouse.length]).map((r) => ({
        nom: `Warehouse « ${r.motsCles} »`,
        url: r.url ?? `${base}/s?k=${encodeURIComponent(r.motsCles)}&i=warehouse-deals&s=price-asc-rank`,
      })),
    ];
    let bloque = false;
    for (const page of pages) {
      try {
        const html = await lirePage(page.url);
        // Amazon répond parfois 202 avec un corps vide aux IP datacenter :
        // c'est un blocage silencieux, on arrête proprement la source.
        if (html.length < 10000) throw new Bloque(page.url);
        const trouvees = page.asinSurveille ? parserOffresVendeursAmazon(html, { asin: page.asinSurveille.asin, pays, titre: page.asinSurveille.titre }) : parserAmazon(html, { pays });
        journal(`Amazon ${pays} ${page.nom} : ${trouvees.length} produits lus`);
        offres.push(...trouvees);
      } catch (e) {
        if (e instanceof ErreurHttp && e.statut === 404) {
          journal(`Amazon ${pays} ${page.nom} : page introuvable (404), sautée`);
          continue;
        }
        const heures = pauseApresEchec(memoire, nom, e);
        journal(`Amazon ${pays} ${page.nom} : ${e.message}. Source arrêtée, reprise dans ${heures} h.`);
        bloque = true;
        break; // arrêt propre : on ne martèle pas un site qui refuse
      }
      await pauseAleatoire(reglages.delaiMinSecondes, reglages.delaiMaxSecondes);
    }
    // Tout chercher, pas seulement une liste : pour les produits chers
    // découverts dans les rayons, on ouvre aussi l'encart autres
    // vendeurs / occasion (retours Warehouse, tiers cassés), en rotation.
    if (!bloque) {
      const vus = new Set();
      const candidats = offres.filter((o)=>o.asin && o.pays===pays && o.prix>=(reglages.autresVendeursPrixMin ?? 80) && !vus.has(o.asin) && vus.add(o.asin));
      const max = reglages.autresVendeursParPassage ?? 12;
      const debutAod = candidats.length ? (passage*max)%candidats.length : 0;
      const lot = Array.from({length: Math.min(max,candidats.length)},(_,i)=>candidats[(debutAod+i)%candidats.length]);
      for (const prod of lot) {
        try {
          const html = await lirePage(`${base}/dp/${prod.asin}?aod=1`);
          if (html.length < 10000) throw new Bloque(prod.asin);
          const autres = parserOffresVendeursAmazon(html,{asin:prod.asin,pays,titre:prod.titre})
            .filter((o)=>o.prix < prod.prix).map((o)=>({...o, avant: prod.prix}));
          if (autres.length) journal(`Amazon ${pays} autres vendeurs ${prod.asin} : ${autres.length} offre(s) sous le prix principal`);
          offres.push(...autres);
        } catch (e) {
          const heures = pauseApresEchec(memoire, nom, e);
          journal(`Amazon ${pays} autres vendeurs : ${e.message}. Source arrêtée, reprise dans ${heures} h.`);
          bloque = true; break;
        }
        await pauseAleatoire(reglages.delaiMinSecondes, reglages.delaiMaxSecondes);
      }
    }
    if (!bloque) memoire.noterSucces(nom);
  }
  return offres;
}

async function sourceRss(config, memoire, journal) {
  const offres = [];
  for (const flux of config.sources.rss.flux.filter((f) => f.actif !== false)) {
    const nom = `rss:${flux.nom}`;
    if (memoire.enPause(nom)) { journal(`${flux.nom} : en pause (backoff)`); continue; }
    try {
      const xml = await lireTexte(flux.url, { entetes: { accept: 'application/rss+xml, application/xml, text/xml' } });
      if (estPageBloquee(xml)) throw new Bloque(flux.url);
      const trouvees = parserRss(xml, { source: flux.nom, erreurSignalee: flux.erreurSignalee, langue: flux.langue });
      journal(`${flux.nom} : ${trouvees.length} offres lues`);
      offres.push(...trouvees);
      memoire.noterSucces(nom);
    } catch (e) {
      const heures = pauseApresEchec(memoire, nom, e);
      journal(`${flux.nom} : échec (${e.message}), pause ${heures} h`);
    }
  }
  return offres;
}

async function sourceTelegram(config, memoire, journal) {
  const offres = [];
  for (const canal of config.sources.telegram.canaux) {
    const nom = `telegram:${canal}`;
    if (memoire.enPause(nom)) { journal(`@${canal} : en pause (backoff)`); continue; }
    try {
      const html = await lirePage(`https://t.me/s/${canal}`);
      const trouvees = parserTelegram(html, { canal });
      journal(`@${canal} : ${trouvees.length} messages avec lien`);
      offres.push(...trouvees);
      memoire.noterSucces(nom);
    } catch (e) {
      const heures = pauseApresEchec(memoire, nom, e);
      journal(`@${canal} : échec (${e.message}), pause ${heures} h`);
    }
    await pauseAleatoire(1, 3);
  }
  return offres;
}

async function sourceShopify(config, memoire, journal) {
  const offres = [];
  for (const boutique of config.sources.shopify.boutiques) {
    const nom = `shopify:${boutique.nom}`;
    if (memoire.enPause(nom)) { journal(`${boutique.nom} : en pause (backoff)`); continue; }
    const base = boutique.url.replace(/\/$/, '');
    try {
      let robots = '';
      try { robots = await lireTexte(`${base}/robots.txt`, { delaiMs: 6000 }); } catch { /* pas de robots.txt lisible */ }
      if (!robotsAutorise(robots, '/products.json')) {
        journal(`${boutique.nom} : robots.txt ferme /products.json, boutique sautée`);
        memoire.noterEchec(nom, 24 * HEURE);
        continue;
      }
      const json = JSON.parse(await lireTexte(`${base}/products.json?limit=250`, { delaiMs: 15000 }));
      const trouvees = parserShopify(json, { nom: boutique.nom, urlBase: base });
      journal(`${boutique.nom} : ${trouvees.length} variantes remisées lues`);
      offres.push(...trouvees);
      memoire.noterSucces(nom);
    } catch (e) {
      const heures = pauseApresEchec(memoire, nom, e);
      journal(`${boutique.nom} : échec (${e.message}), pause ${heures} h`);
    }
    await pauseAleatoire(4, 7); // max ~1 requête / 4 s par site
  }
  return offres;
}

// Enseigne générique : URL de rayon + extraction JSON-LD/microdata.
// Ajouter un site = une entrée { nom, url } dans config.json.
async function sourceEnseignes(config, memoire, journal) {
  const offres = [];
  // Rotation douce : 3 enseignes par passage, pour protéger l'IP.
  // Découverte autonome : le bot examine 3 candidats par passage et active
  // ceux qui passent l'examen rayon vs fiche (data/decouverte.json).
  let etatDec = {}; try { etatDec = JSON.parse(readFileSync('data/decouverte.json', 'utf8')); } catch {}
  if (_decouverte.examinerSite && (config.sources.enseignes.candidats?.length || _decouverte.CANDIDATS?.length)) {
    const _cands = _decouverte.prochainsCandidats(config.sources.enseignes.candidats?.length ? config.sources.enseignes.candidats : _decouverte.CANDIDATS, etatDec, 30);
    // 10 examens en parallèle, domaines différents : rapide sans bourriner un site.
    for (let i = 0; i < _cands.length; i += 10) {
      await Promise.all(_cands.slice(i, i + 10).map(async (domaine) => {
        const r = await _decouverte.examinerSite(domaine, journal).catch((e) => ({ actif: false, raison: e.message }));
        etatDec[domaine] = { ...r, t: Date.now() };
        journal(`Découverte ${domaine} : ${r.actif ? 'activé ' + r.url : 'écarté (' + r.raison + ')'}`);
      }));
    }
    try { mkdirSync('data', { recursive: true }); writeFileSync('data/decouverte.json', JSON.stringify(etatDec)); } catch {}
  }
  const decouverts = Object.entries(etatDec).filter(([, v]) => v.actif).map(([d, v]) => ({ nom: d, url: v.url, chaud: v.chaud }));
  const tousSites = [...config.sources.enseignes.sites, ...decouverts];
  const passageE = Math.floor(Date.now() / ((config.cadencesSecondes?.enseignes ?? 1800) * 1000));
  const sites = _decouverte.vagueSites ? _decouverte.vagueSites(tousSites, passageE, 6) : tousSites.slice(0, 3);
  for (const site of sites) {
    const nom = `enseigne:${site.nom}`;
    if (memoire.enPause(nom)) { journal(`${site.nom} : en pause (backoff)`); continue; }
    try {
      const origine = new URL(site.url).origin;
      let robots = '';
      try { robots = await lireTexte(`${origine}/robots.txt`, { delaiMs: 6000 }); } catch { /* idem */ }
      if (!robotsAutorise(robots, new URL(site.url).pathname)) {
        journal(`${site.nom} : robots.txt ferme ce rayon, site sauté`);
        memoire.noterEchec(nom, 24 * HEURE);
        continue;
      }
      const html = await lirePage(site.url);
      const trouvees = parserEnseigne(html, { nom: site.nom, urlBase: site.url });
      journal(`${site.nom} : ${trouvees.length} produits lus (JSON-LD/microdata)`);
      offres.push(...trouvees);
      memoire.noterSucces(nom);
    } catch (e) {
      const heures = pauseApresEchec(memoire, nom, e);
      journal(`${site.nom} : échec (${e.message}), pause ${heures} h`);
    }
    await pauseAleatoire(4, 8);
  }
  return offres;
}

// Surveillance au-dessus : sitemaps et dates de modification (lastmod).
// On ne visite que les pages produit modifiées depuis le dernier passage.
async function sourceSurveillance(config, memoire, journal) {
  const reglages = config.sources.surveillance;
  const offres = [];
  const fenetreMs = (reglages.fenetreHeures ?? 6) * HEURE;
  for (const site of reglages.sites ?? []) {
    const nom = `sitemap:${site.nom}`;
    if (memoire.enPause(nom)) { journal(`${site.nom} sitemap : en pause (backoff)`); continue; }
    try {
      const etat = memoire.etat[nom] ?? { echecs: 0, vues: {} };
      etat.vues ??= {};
      let xml = await lireTexte(site.sitemap, { delaiMs: 15000, entetes: { accept: 'application/xml' } });
      let entrees = parserSitemap(xml);
      if (estIndexSitemap(xml)) {
        // Index : on suit les sous-sitemaps produits (souvent sans lastmod
        // dans l'index, ce sont les fiches dedans qui portent la date).
        const sous = entrees.filter((e) => /product/i.test(e.loc)).slice(0, 5);
        entrees = [];
        for (const s of sous) {
          entrees.push(...parserSitemap(await lireTexte(s.loc, { delaiMs: 15000 })));
          await pauseAleatoire(2, 4);
        }
      }
      const fraiches = urlsFraiches(entrees, { fenetreMs, vues: etat.vues })
        .filter((e) => /\/products?\//i.test(e.loc))
        .slice(0, reglages.pagesMaxParPassage ?? 20);
      journal(`${site.nom} sitemap : ${entrees.length} URLs, ${fraiches.length} pages fraîches à vérifier`);
      for (const fraiche of fraiches) {
        try {
          const html = await lirePage(fraiche.loc);
          offres.push(...parserEnseigne(html, { nom: `${site.nom} (page fraîche)`, urlBase: fraiche.loc }));
        } catch { /* page fraîche illisible : on passe */ }
        etat.vues[fraiche.loc] = fraiche.lastmod;
        await pauseAleatoire(3, 6);
      }
      // Ménage des versions vues trop anciennes.
      const limite = Date.now() - 7 * 24 * HEURE;
      for (const [url, t] of Object.entries(etat.vues)) if (t < limite) delete etat.vues[url];
      memoire.etat[nom] = etat;
      memoire.noterSucces(nom);
      memoire.sauvegarderEtat();
    } catch (e) {
      const heures = pauseApresEchec(memoire, nom, e);
      journal(`${site.nom} sitemap : échec (${e.message}), pause ${heures} h`);
    }
    await pauseAleatoire(3, 6);
  }
  return offres;
}

async function sourceEasyCash(config, memoire, journal) {
  const reglages = config.sources.easycash;
  const offres = [];
  const passage = Math.floor(Date.now() / ((config.cadencesSecondes?.easycash ?? 1800) * 1000));
  const cats = reglages.categories ?? [];
  const lot = Array.from({length: Math.min(3, cats.length)}, (_,i)=>cats[(passage*3+i)%cats.length]);
  for (const cat of lot) {
    try {
      const html = await lireTexte(`https://bons-plans.easycash.fr/${cat}`);
      const trouvees = parserEasyCash(html);
      journal(`Easy Cash ${cat} : ${trouvees.length} produits lus`);
      offres.push(...trouvees);
    } catch (e) { journal(`Easy Cash ${cat} : échec (${e.message})`); }
    await pauseAleatoire(5, 12);
  }
  return offres;
}

async function sourceMarketplaces(config, memoire, journal) {
  const recherches = config.sources.marketplaces.recherches ?? [];
  const offres = [];
  const passage = Math.floor(Date.now() / ((config.cadencesSecondes?.marketplaces ?? 1800) * 1000));
  const lot = Array.from({length: Math.min(3, recherches.length)}, (_,i)=>recherches[(passage*3+i)%recherches.length]);
  for (const { terme, prixMax } of lot) {
    for (const [nom, chercher] of [['Leboncoin', chercherLeboncoin], ['Vinted', chercherVinted]]) {
      try {
        const trouvees = await chercher(terme, prixMax);
        journal(`${nom} « ${terme} » ≤ ${prixMax} € : ${trouvees.length} annonces`);
        offres.push(...trouvees);
      } catch (e) { journal(`${nom} « ${terme} » : échec (${e.message})`); }
      await pauseAleatoire(15, 30);
    }
  }
  return offres;
}

export const SOURCES = {
  marketplaces: sourceMarketplaces,
  easycash: sourceEasyCash,
  amazon: sourceAmazon,
  rss: sourceRss,
  telegram: sourceTelegram,
  shopify: sourceShopify,
  enseignes: sourceEnseignes,
  surveillance: sourceSurveillance,
};

export async function lireSources(config, memoire, journal, noms = Object.keys(SOURCES)) {
  const actives = noms.filter((nom) => config.sources[nom]?.actif);
  const resultats = await Promise.allSettled(actives.map((nom) => SOURCES[nom](config, memoire, journal)));
  const offres = [];
  resultats.forEach((resultat, i) => {
    if (resultat.status === 'fulfilled') offres.push(...resultat.value);
    else journal(`${actives[i]} : erreur inattendue (${resultat.reason?.message ?? resultat.reason})`);
  });
  return offres;
}
